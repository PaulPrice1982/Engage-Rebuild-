// Spec v3.2 D2: the background job that turns uploaded conversations into step-by-step Conversation Web journeys.
//
// The request (importConversationTranscript, action 'buildJourneys') only checks the files' type and size, saves them
// with the job and answers at once, so a large spreadsheet never blocks the console. A worker then reads the files,
// removes personal details, builds one journey per conversation type (journey-builder.ts) and adds the journeys to the
// DRAFT Conversation Web under the draft lock. The result is a draft only: each new journey shows as "Not published"
// in the Conversation Web list and nothing reaches visitors until someone reviews and publishes it with the usual checks.
// The redacted import is kept (TranscriptImport) with its review items, so facts and promises the conversations
// mention appear in the Upload and go checklist and an unresolved conflicting figure still blocks publication.
// The original files are deleted when the job completes; only their checksum and the redacted turns are kept.
import mammoth from 'mammoth';
import {checkZipLimits} from './xlsx-lite.ts';
import {readFile} from 'node:fs/promises';
import {atomic} from '../runtime/store.ts';
import {decodeText,checksum,parseConversations,splitConversations,redactTurns,proposeChanges,applyChangeSet,LIMITS,BATCH_LIMITS} from './transcript-import.ts';
import {workbookConversations} from './workbook-scripts.ts';
import {listImports,saveImport,draftGraph,saveDraftGraph,expiry} from './transcript-store.ts';
import {activeSources} from './website-workflow.ts';
import {validateGraph} from './conversation-web.ts';
import {buildJourneys,mergeJourneys,typeFromText,rareShareFrom} from './journey-builder.ts';
import {jobFilePath} from './jobs.ts';

const safe=(message:string)=>Object.assign(Error(message),{safe:true});

// Approved knowledge for this workspace: the only place facts may come from.
export async function approvedContext(service:any,workspaceId:string){
 const sources=activeSources(await service.entities.KnowledgeSource.filter({workspace_id:workspaceId},'-created_date',500));
 const ids=sources.map((s:any)=>s.id);
 const chunks=ids.length?await service.entities.KnowledgeChunk.filter({workspace_id:workspaceId,source_id:{$in:ids}},'position',5000):[];
 const bySource=sources.map((s:any)=>({id:s.id,title:String(s.title||'Approved knowledge'),text:[String(s.content||''),...chunks.filter((c:any)=>c.source_id===s.id).map((c:any)=>String(c.content||''))].join('\n').trim()}));
 return {sourceIds:new Set<string>(ids),text:[...sources.map((s:any)=>String(s.content||'')),...chunks.map((c:any)=>String(c.content||''))].join('\n'),bySource};
}

// Reads uploaded conversation files into conversation texts. Each text carries a topic (instant-reply rows), a
// conversation type (a spreadsheet's type column or a "Type:" line) and whether it is a script or an instant reply.
// Errors are plain-language messages with a status, safe to show.
export async function readConversationFiles(decoded:{name:string,format:string,bytes:Buffer}[]){
 const texts:string[]=[],topics:string[]=[],types:string[]=[],kinds:string[]=[];let subtitle=false;
 const fail=(message:string,status=400)=>({error:message,status});
 for(const item of decoded){
  // Spreadsheets: .xlsx, legacy .xls (v0.7) and .csv files with the same columns.
  if(['xlsx','xls','csv'].includes(item.format)){
   let workbook:any;
   try{workbook=workbookConversations(item.bytes,item.format);}
   catch(error:any){return fail(error?.status?error.message:item.name.slice(0,60)+' could not be read. Save it as .xlsx and try again.',error?.status||400);}
   if(!workbook.report.scripts&&!workbook.report.replies)return fail(item.name.slice(0,60)+' has no sheet of conversation turns (ID, Character, Dialogue columns) or instant replies (example and response columns).');
   texts.push(...workbook.texts);topics.push(...workbook.topics);types.push(...workbook.types);kinds.push(...workbook.kinds);
   continue;
  }
  let text:string;
  try{text=item.format==='docx'?(checkZipLimits(Buffer.from(item.bytes)),String((await mammoth.extractRawText({buffer:item.bytes})).value||'')):decodeText(new Uint8Array(item.bytes));}
  catch(error:any){return fail(error?.status?error.message:item.name.slice(0,60)+' could not be read. Check the file and try again.',error?.status||400);}
  if(['srt','vtt'].includes(item.format)){texts.push(text);topics.push('');types.push('');kinds.push('script');subtitle=true;}
  else for(const part of splitConversations(text)){const typed=typeFromText(part);texts.push(typed.text);topics.push('');types.push(typed.type);kinds.push('script');}
 }
 const characters=texts.reduce((sum,text)=>sum+text.length,0);
 if(characters>(texts.length>1?BATCH_LIMITS.characters:LIMITS.characters))return fail(texts.length>1?'The transcripts together are longer than 1,000,000 characters.':'The transcript is longer than 200,000 characters.',413);
 return {texts,topics,types,kinds,subtitle};
}

// The worker side of a 'journey_import' job. context is runCheckpointedJob's (step, cancelled, payload).
export async function runJourneyImport(service:any,workspace:any,job:any,context:any){
 const files=Array.isArray(job.files)?job.files:[];
 const total=files.length+2;
 await context.step('reading',{done:0,total});
 const decoded:{name:string,format:string,bytes:Buffer}[]=[];
 for(const file of files){
  const bytes=await readFile(jobFilePath(job,file.index)).catch(()=>null);
  if(!bytes)throw safe('This file could not be processed. Upload it again.');
  decoded.push({name:String(file.name||'conversations'),format:String(file.format||''),bytes});
 }
 const read=await readConversationFiles(decoded);
 if('error' in read)throw safe(String(read.error));
 const parsed=parseConversations(read.texts,'txt',{topics:read.topics});
 if(!parsed.turns.length)throw safe('No conversation turns were found. Use one "Speaker: words" line per turn, for example "Customer:" and "Consultant:".');
 const redacted=redactTurns(parsed.turns);
 await context.step('building journeys',{done:files.length,total});
 const approved=await approvedContext(service,workspace.id);
 if(context.cancelled())return {counts:{journeys:0},journeys:[],skipped:[]};
 const email=String(job.requested_by||'');
 const rareShare=rareShareFrom(job.payload?.rare_percent);
 const digest=checksum(Buffer.concat(decoded.map(item=>item.bytes)));
 // Only script conversations make journeys; instant-reply rows stay single steps (their own topics).
 const scriptNumbers=new Set(read.kinds.map((kind,index)=>kind==='script'?index+1:0).filter(Boolean));
 const scriptTurns=redacted.turns.filter((turn:any)=>scriptNumbers.has(Number(turn.conversation)||1));
 return atomic('conversation-web-draft:'+workspace.id,async()=>{
  const {record,imports}=await listImports(service,workspace,email);
  const current=draftGraph(record);
  const journeys=buildJourneys(scriptTurns,{types:read.types,rareShare,approvedText:approved.text,existing:current.graph});
  const merged=mergeJourneys(current.graph,journeys);
  let graph=merged.graph;
  // Instant-reply rows are adopted as before: one step per named enquiry, with its example statements.
  const proposal=proposeChanges(redacted.turns,{graph,approvedText:approved.text});
  const replyItems=proposal.items.filter((item:any)=>['add_route','extend_node'].includes(item.kind)&&String(item.node||'').startsWith('reply-'));
  let replyMerged:string[]=[];
  if(replyItems.length){const applied=applyChangeSet(graph,replyItems,{sourceIds:approved.sourceIds});if(applied.valid){graph=applied.graph;replyMerged=replyItems.map((item:any)=>item.id);}}
  // The draft must not gain a problem it did not have; problems the business is still fixing are left alone.
  const before=new Set(current.graph?validateGraph(current.graph,{sourceIds:approved.sourceIds}).errors:[]);
  const introduced=validateGraph(graph,{sourceIds:approved.sourceIds}).errors.filter(error=>!before.has(error));
  if(introduced.length)throw safe('The journeys could not be added to your draft: '+introduced[0]);
  const journeyItems=merged.added.map((entry:any)=>({id:'journey_'+entry.id,kind:'add_journey',label:entry.label,route:entry.id,steps:entry.steps,arrows:entry.arrows,branches:entry.branches,conversations:entry.conversations,needs_facts:entry.needs_facts,merged_into_existing:entry.merged}));
  const previous=imports.filter(item=>item.checksum===digest).sort((a,b)=>b.revision-a.revision)[0];
  const revision=(previous?.revision||0)+1;
  const changed=merged.added.length>0||replyMerged.length>0;
  const saved={id:'import-'+digest.slice(0,12)+'-'+revision,revision,status:changed?'merged':'proposed',file_name:(decoded.length===1?decoded[0].name:decoded.length+' files').slice(0,120),format:'txt',
   purpose:'journeys',checksum:digest,created_at:new Date().toISOString(),created_by:email,expires_at:expiry(),conversations:parsed.conversations||1,generated:false,flags:parsed.flags,
   redaction:{counts:redacted.report,turns:redacted.byTurn},turns:redacted.turns,proposal:{...proposal,items:[...journeyItems,...proposal.items]},merged_items:[...journeyItems.map((item:any)=>item.id),...replyMerged],
   journeys:{rare_percent:Math.round(rareShare*100),skipped:merged.skipped}};
  await saveImport(service,record,saved);
  if(changed){
   await saveDraftGraph(service,record,graph,current.revision+1);
   // Like any edit, this invalidates an earlier approval of the draft.
   await service.entities.BDConfigVersion.update(record.id,{conversation_web_edited_by:email,conversation_web_approval:null});
  }
  return {counts:{conversations:parsed.conversations||1,journeys:merged.added.length,steps:merged.added.reduce((n:number,j:any)=>n+j.steps,0),skipped:merged.skipped.length},
   journeys:merged.added,skipped:merged.skipped,import_id:saved.id,revision:changed?current.revision+1:current.revision};
 });
}
