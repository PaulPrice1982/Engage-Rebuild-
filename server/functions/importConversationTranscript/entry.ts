// CH09: quarantined transcript import. Only an authorised workspace owner, administrator or Detent admin can
// import. The original file is never stored: only its checksum and the redacted turns. The workspace's
// automatic knowledge approval setting has no effect here, and nothing becomes live: proposals are merged
// only into the draft Conversation Web, against the draft revision the reviewer saw.
import mammoth from 'mammoth';
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {formatOf,decodeText,checksum,parseConversations,splitConversations,redactTurns,proposeChanges,applyChangeSet,LIMITS,BATCH_LIMITS} from '../../shared/transcript-import.ts';
import {generationPlan,generateConversations,toTranscript} from '../../shared/conversation-generator.ts';
import {generateEvidence} from '../../shared/ai.ts';
import {workbookConversations} from '../../shared/workbook-scripts.ts';
import {listImports,saveImport,deleteImport,draftGraph,saveDraftGraph,expiry} from '../../shared/transcript-store.ts';
import {activeSources} from '../../shared/website-workflow.ts';
import {tenantCapability} from '../../shared/capabilities.ts';

const fail=(error:string,status:number)=>Response.json({error},{status});
const summary=(job:any)=>({id:job.id,revision:job.revision,status:job.status,file_name:job.file_name,format:job.format,purpose:job.purpose,checksum:job.checksum,created_at:job.created_at,created_by:job.created_by,expires_at:job.expires_at,
 conversations:job.conversations||1,generated:job.generated===true,flags:job.flags,redaction:job.redaction,turns:job.turns,proposal:job.proposal,merged_items:job.merged_items||[]});

async function approvedContext(service:any,workspaceId:string){
 const sources=activeSources(await service.entities.KnowledgeSource.filter({workspace_id:workspaceId},'-created_date',500));
 const ids=sources.map((s:any)=>s.id);
 const chunks=ids.length?await service.entities.KnowledgeChunk.filter({workspace_id:workspaceId,source_id:{$in:ids}},'position',5000):[];
 const bySource=sources.map((s:any)=>({id:s.id,title:String(s.title||'Approved knowledge'),text:[String(s.content||''),...chunks.filter((c:any)=>c.source_id===s.id).map((c:any)=>String(c.content||''))].join('\n').trim()}));
 return {sourceIds:new Set<string>(ids),text:[...sources.map((s:any)=>String(s.content||'')),...chunks.map((c:any)=>String(c.content||''))].join('\n'),bySource};
}

// Turns conversation text into a reviewable import: parse speakers per conversation, redact personal details, propose
// routes and phrases, and check every consultant reply against approved knowledge (figures, unconfirmed promises,
// [PLACEHOLDER] facts). Used for uploads, batches and generated conversations alike.
async function buildJob({service,workspace,record,email,texts,topics=[],format,name,purpose,digest,previous,generated=false}:any){
 const parsed=parseConversations(texts,format,{topics});
 if(!parsed.turns.length)return {error:'No conversation turns were found. Use one "Speaker: words" line per turn, for example "Customer:" and "Consultant:".'};
 const redacted=redactTurns(parsed.turns);
 const approved=await approvedContext(service,workspace.id);
 const proposal=proposeChanges(redacted.turns,{graph:draftGraph(record).graph,approvedText:approved.text});
 const job={id:'import-'+digest.slice(0,12)+'-'+((previous?.revision||0)+1),revision:(previous?.revision||0)+1,status:'proposed',file_name:String(name).slice(0,120),format,
  purpose:String(purpose||'workflow_design').slice(0,80),checksum:digest,created_at:new Date().toISOString(),created_by:email,expires_at:expiry(),
  conversations:parsed.conversations||1,generated,flags:parsed.flags,redaction:{counts:redacted.report,turns:redacted.byTurn},turns:redacted.turns,proposal,merged_items:[]};
 await saveImport(service,record,job);
 return {job};
}

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body=await req.json().catch(()=>({}));
  const user=await requestUser(client,req),auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return fail(auth.error,auth.status);
  const workspace=auth.workspace,email=String(user?.email||'');
  if(!tenantCapability(workspace,'conversation_web_v1'))return fail('The Conversation Web is not enabled for this business.',404);
  let generatedTexts:string[]|null=null,generatedReport:any=null;
  if(body.action==='generate'){
   // Write example conversations from approved knowledge first (model calls, outside the draft lock), then save them as
   // one import for review. Internal: the client cannot pass the generated text in directly.
   const approved=await approvedContext(service,workspace.id);
   const plan=generationPlan(approved.bySource,body.count);
   if(!plan.length)return fail('Approve some knowledge first (products, services, brochures or FAQs). Conversations are written only from approved knowledge.',400);
   const {conversations,failed}=await generateConversations({plan,businessName:String(workspace.business_name||''),tone:String(body.tone||''),generate:request=>generateEvidence(service,workspace,request)});
   const text=toTranscript(conversations);
   if(!text)return fail('No conversations could be written just now. Nothing was changed; try again.',502);
   generatedTexts=splitConversations(text);generatedReport={requested:plan.reduce((n,item)=>n+item.count,0),written:conversations.length,failed};
  }
  return await atomic('conversation-web-draft:'+workspace.id,async()=>{
   const {record,imports}=await listImports(service,workspace,email);
   if(body.action==='list')return Response.json({imports:imports.map(summary),draft:draftGraph(record)});
   if(body.action==='get'){const job=imports.find(item=>item.id===body.importId);return job?Response.json({import:summary(job),draft:draftGraph(record)}):fail('That import has expired or does not exist.',404);}
   if(body.action==='delete'){await deleteImport(service,record,String(body.importId||''));return Response.json({deleted:true});}
   if(body.action==='import'){
    // One file, or a batch: several files and/or one file holding many conversations (separated by ---, a heading or
    // 'Conversation 12'). A batch is ONE import, so it is reviewed together and never pushes out earlier imports.
    const files=Array.isArray(body.files)&&body.files.length?body.files:[{fileName:body.fileName,contentBase64:body.contentBase64}];
    if(files.length>BATCH_LIMITS.files)return fail('Choose at most '+BATCH_LIMITS.files+' transcripts at once.',413);
    const decoded:{name:string,format:string,bytes:Buffer}[]=[];let total=0;
    for(const file of files){
     const format=formatOf(file?.fileName);if(!format)return fail('Upload .txt, .srt, .vtt, .docx or .xlsx transcripts ('+String(file?.fileName||'a file').slice(0,60)+' is not one).',400);
     const encoded=String(file?.contentBase64||'');if(!encoded||encoded.length>Math.ceil(LIMITS.bytes*4/3)+8)return fail(String(file?.fileName||'A transcript').slice(0,60)+' is empty or larger than 2 MB.',413);
     const bytes=Buffer.from(encoded,'base64');if(bytes.length>LIMITS.bytes)return fail(String(file?.fileName||'A transcript').slice(0,60)+' is larger than 2 MB.',413);
     total+=bytes.length;if(total>BATCH_LIMITS.bytes)return fail('The transcripts together are larger than 8 MB. Import them in smaller groups.',413);
     decoded.push({name:String(file.fileName),format,bytes});
    }
    const digest=checksum(Buffer.concat(decoded.map(item=>item.bytes)));
    // The same file (or the same batch) is the same job unless a new revision is asked for explicitly.
    const previous=imports.filter(item=>item.checksum===digest).sort((a,b)=>b.revision-a.revision)[0];
    if(previous&&body.newRevision!==true)return Response.json({import:summary(previous),duplicate:true,draft:draftGraph(record)});
    const texts:string[]=[],topics:string[]=[];let subtitle=false;let workbook:any=null;
    for(const item of decoded){
     if(item.format==='xlsx'){
      try{const result=workbookConversations(item.bytes);workbook=result.report;texts.push(...result.texts);topics.push(...result.topics);}
      catch(error:any){return fail(error?.status?error.message:item.name.slice(0,60)+' could not be read. Save it as .xlsx and try again.',error?.status||400);}
      if(!workbook.scripts&&!workbook.replies)return fail(item.name.slice(0,60)+' has no sheet of conversation turns (ID, Character, Dialogue columns) or instant replies (example and response columns).',400);
      continue;
     }
     let text:string;
     try{text=item.format==='docx'?String((await mammoth.extractRawText({buffer:item.bytes})).value||''):decodeText(new Uint8Array(item.bytes));}
     catch(error:any){return fail(error?.status?error.message:item.name.slice(0,60)+' could not be read. Check the file and try again.',error?.status||400);}
     if(['srt','vtt'].includes(item.format)){texts.push(text);topics.push('');subtitle=true;}else for(const part of splitConversations(text)){texts.push(part);topics.push('');}
    }
    const characters=texts.reduce((sum,text)=>sum+text.length,0);
    if(characters>(texts.length>1?BATCH_LIMITS.characters:LIMITS.characters))return fail(texts.length>1?'The transcripts together are longer than 1,000,000 characters.':'The transcript is longer than 200,000 characters.',413);
    const format=decoded.length===1?(['docx','xlsx'].includes(decoded[0].format)?'txt':decoded[0].format):(subtitle&&decoded.every(item=>item.format===decoded[0].format)?decoded[0].format:'txt');
    const name=decoded.length===1?decoded[0].name:decoded.length+' transcripts';
    const result=await buildJob({service,workspace,record,email,texts,topics,format,name,purpose:body.purpose,digest,previous});
    if(result.error)return fail(result.error,400);
    return Response.json({import:summary(result.job),draft:draftGraph(record)});
   }
   if(generatedTexts){
    // Second half of 'generate' (below): the conversations were written outside the draft lock.
    const result=await buildJob({service,workspace,record,email,texts:generatedTexts,format:'txt',name:'Generated from your approved knowledge',purpose:'generated_from_knowledge',digest:checksum(Buffer.from(generatedTexts.join('\n---\n'))),previous:null,generated:true});
    if(result.error)return fail(result.error,400);
    return Response.json({import:summary(result.job),draft:draftGraph(record),generated:generatedReport});
   }
   if(body.action==='merge'){
    const job=imports.find(item=>item.id===body.importId);if(!job)return fail('That import has expired or does not exist.',404);
    const current=draftGraph(record);
    if(!Number.isInteger(body.expectedRevision)||body.expectedRevision!==current.revision)return fail('The draft Conversation Web changed since you reviewed it. Reload and review the change set again.',409);
    const ids=new Set((Array.isArray(body.itemIds)?body.itemIds:[]).map(String));
    const accepted=job.proposal.items.filter((item:any)=>ids.has(item.id)&&!job.merged_items.includes(item.id));
    if(!accepted.length)return fail('Choose at least one proposed change that has not been merged.',400);
    const approved=await approvedContext(service,workspace.id);
    const result=applyChangeSet(current.graph,accepted,{sourceIds:approved.sourceIds});
    if(!result.valid)return Response.json({error:'The merged draft would not be valid.',errors:result.errors},{status:422});
    await saveDraftGraph(service,record,result.graph,current.revision+1);
    await saveImport(service,record,{...job,status:'merged',merged_items:[...job.merged_items,...accepted.map((item:any)=>item.id)]});
    return Response.json({merged:accepted.map((item:any)=>item.id),draft:{graph:result.graph,revision:current.revision+1}});
   }
   return fail('Unknown transcript action.',400);
  });
 }catch{return fail('The transcript could not be imported. Nothing was published; try again.',500);}
}
