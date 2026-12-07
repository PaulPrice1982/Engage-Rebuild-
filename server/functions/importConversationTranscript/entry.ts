// CH09: quarantined transcript import. Only an authorised workspace owner, administrator or Detent admin can
// import. The original file is never stored: only its checksum and the redacted turns. The workspace's
// automatic knowledge approval setting has no effect here, and nothing becomes live: proposals are merged
// only into the draft Conversation Web, against the draft revision the reviewer saw.
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {formatOf,checksum,parseConversations,splitConversations,redactTurns,proposeChanges,applyChangeSet,LIMITS,BATCH_LIMITS} from '../../shared/transcript-import.ts';
import {generationPlan,generateConversations,toTranscript} from '../../shared/conversation-generator.ts';
import {generateEvidence} from '../../shared/ai.ts';
import {approvedContext,readConversationFiles} from '../../shared/journey-import.ts';
import {enqueueUpload} from '../../shared/jobs.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {listImports,saveImport,deleteImport,draftGraph,saveDraftGraph,expiry} from '../../shared/transcript-store.ts';
import {tenantCapability} from '../../shared/capabilities.ts';

const fail=(error:string,status:number)=>Response.json({error},{status});
const summary=(job:any)=>({id:job.id,revision:job.revision,status:job.status,file_name:job.file_name,format:job.format,purpose:job.purpose,checksum:job.checksum,created_at:job.created_at,created_by:job.created_by,expires_at:job.expires_at,
 conversations:job.conversations||1,generated:job.generated===true,flags:job.flags,redaction:job.redaction,turns:job.turns,proposal:job.proposal,merged_items:job.merged_items||[]});

// Checks each uploaded file's type and size (cheap checks only) and decodes it from base64.
function decodeFiles(body:any){
 const files=Array.isArray(body.files)&&body.files.length?body.files:[{fileName:body.fileName,contentBase64:body.contentBase64}];
 if(files.length>BATCH_LIMITS.files)return {error:'Choose at most '+BATCH_LIMITS.files+' transcripts at once.',status:413};
 const decoded:{name:string,format:string,bytes:Buffer}[]=[];let total=0;
 for(const file of files){
  const format=formatOf(file?.fileName);if(!format)return {error:'Upload .txt, .srt, .vtt, .docx, .xlsx, .xls or .csv transcripts ('+String(file?.fileName||'a file').slice(0,60)+' is not one).',status:400};
  const encoded=String(file?.contentBase64||'');if(!encoded||encoded.length>Math.ceil(LIMITS.bytes*4/3)+8)return {error:String(file?.fileName||'A transcript').slice(0,60)+' is empty or larger than 2 MB.',status:413};
  const bytes=Buffer.from(encoded,'base64');if(bytes.length>LIMITS.bytes)return {error:String(file?.fileName||'A transcript').slice(0,60)+' is larger than 2 MB.',status:413};
  total+=bytes.length;if(total>BATCH_LIMITS.bytes)return {error:'The transcripts together are larger than 8 MB. Import them in smaller groups.',status:413};
  decoded.push({name:String(file.fileName).slice(0,120),format,bytes});
 }
 return {decoded};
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
  // Spec v3.2 D2: build step-by-step journeys from uploaded conversations. The files are checked and saved with a
  // background job, and the answer comes back at once; the worker adds the journeys to the draft (see journey-import.ts).
  if(body.action==='buildJourneys'){
   const files=decodeFiles(body);if('error' in files)return fail(String(files.error),Number(files.status));
   const percent=Number(body.rarePercent);
   // v0.7 uploads: the page sends a request id, so a double click or a resend returns the same job; the same files
   // while a job holding them is still running also return that job.
   const {job,duplicate,same_content}=await enqueueUpload({workspace,user,type:'journey_import',requestId:String(body.requestId||'').slice(0,80),repeat:body.repeat===true,
    files:files.decoded.map(file=>({name:file.name,format:file.format,bytes:file.bytes})),payload:{rare_percent:Number.isFinite(percent)&&percent>=1&&percent<=50?Math.round(percent):10}});
   // Detent staff uploading for a customer is recorded in the staff audit log.
   if(user?.role==='admin'&&!duplicate)await recordStaffAudit(service,{workspaceId:workspace.id,actor:email,action:'conversation_journeys_upload',after:{job:job.id,files:files.decoded.length},reason:'Conversations uploaded to build draft journeys'}).catch(()=>{});
   return Response.json({job,duplicate,same_content:!!same_content},{status:202});
  }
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
    const files=decodeFiles(body);if('error' in files)return fail(String(files.error),Number(files.status));
    const decoded=files.decoded;
    const digest=checksum(Buffer.concat(decoded.map(item=>item.bytes)));
    // The same file (or the same batch) is the same job unless a new revision is asked for explicitly.
    const previous=imports.filter(item=>item.checksum===digest).sort((a,b)=>b.revision-a.revision)[0];
    if(previous&&body.newRevision!==true)return Response.json({import:summary(previous),duplicate:true,draft:draftGraph(record)});
    const read=await readConversationFiles(decoded);if('error' in read)return fail(String(read.error),Number(read.status));
    const {texts,topics,subtitle}=read;
    const format=decoded.length===1?(['docx','xlsx','xls','csv'].includes(decoded[0].format)?'txt':decoded[0].format):(subtitle&&decoded.every(item=>item.format===decoded[0].format)?decoded[0].format:'txt');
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
