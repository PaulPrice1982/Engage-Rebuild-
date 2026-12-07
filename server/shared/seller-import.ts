// v0.7 "Your best seller": reading the uploads and the background job that builds (or measures) the seller profile.
//
// The request (manageSellerProfile, action 'upload') only checks file types and sizes, saves the files with a
// 'seller_profile' background job and answers at once. The worker reads the files with the same readers the journeys
// import uses (spreadsheets of scripts, Word, text, subtitles), splits emails and letters from conversations, works out
// which speaker is the seller (the name the business gave, or the business role in the transcript), keeps some
// conversations back to measure against, builds the DRAFT profile (seller-profile.ts) and scores it with the simulated
// evaluation (seller-eval.ts). Nothing reaches the website until the business publishes. The uploaded files are deleted
// when the job completes; only anonymised example lines and counts are kept.
//
// Audio recordings are not supported yet: Engage's only transcription path is for short single-speaker voice notes and
// cannot tell the seller from the visitor in a call. Upload a transcript of the call instead.
import mammoth from 'mammoth';
import {readFile} from 'node:fs/promises';
import {atomic} from '../runtime/store.ts';
import {decodeText,parseTranscript,LIMITS,BATCH_LIMITS} from './transcript-import.ts';
import {readConversationFiles,approvedContext} from './journey-import.ts';
import {jobFilePath} from './jobs.ts';
import {extractSellerProfile,anonymise,type SellerConversation} from './seller-profile.ts';
import {runSellerEvaluation,simulatedTurn,type EvalCase} from './seller-eval.ts';
import {liveTextTurn} from './live-text.ts';
import {providerStubEnabled} from './provider-stub.ts';

export const SELLER_FORMATS=['txt','md','eml','docx','xlsx','srt','vtt'];
export const AUDIO_FORMATS=['mp3','m4a','wav','ogg','webm','mp4','aac','flac'];
export const AUDIO_MESSAGE='Audio recordings are not supported yet. Upload a transcript of the call instead (text, Word or a spreadsheet).';
export const MAX_EVAL_CASES=20;
const safe=(message:string)=>Object.assign(Error(message),{safe:true});
const extension=(name:string)=>String(name||'').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]||'';
// Speaker labels that are roles, not people (so they are not treated as names to remove).
const ROLE=/^(?:agent|assistant|advisor|adviser|staff|rep|representative|consultant|sales|salesperson|seller|support|reception|receptionist|team|host|business|bot|ai|stylist|boutique|shop|store|owner|manager|customer|visitor|caller|client|prospect|user|guest|buyer|patient|enquirer|lead|bride|groom|fianc[eé]e?|couple|shopper|bridal|senior|speaker)\b/i;

// Cheap checks in the request: type and size only.
export function checkSellerFiles(files:any[]){
 if(!Array.isArray(files)||!files.length)return {error:'Choose at least one file.',status:400};
 if(files.length>BATCH_LIMITS.files)return {error:'Choose at most '+BATCH_LIMITS.files+' files at once.',status:413};
 const decoded:{name:string,format:string,bytes:Buffer}[]=[];let total=0;
 for(const file of files){
  const name=String(file?.fileName||'a file').slice(0,120),format=extension(name);
  if(AUDIO_FORMATS.includes(format))return {error:AUDIO_MESSAGE,status:400};
  if(!SELLER_FORMATS.includes(format))return {error:'Upload chat or call transcripts, emails or notes as .txt, .eml, .docx, .xlsx, .srt or .vtt ('+name.slice(0,60)+' is not one).',status:400};
  const encoded=String(file?.contentBase64||'');if(!encoded||encoded.length>Math.ceil(LIMITS.bytes*4/3)+8)return {error:name.slice(0,60)+' is empty or larger than 2 MB.',status:413};
  const bytes=Buffer.from(encoded,'base64');if(bytes.length>LIMITS.bytes)return {error:name.slice(0,60)+' is larger than 2 MB.',status:413};
  total+=bytes.length;if(total>BATCH_LIMITS.bytes)return {error:'The files together are larger than 8 MB. Upload them in smaller groups.',status:413};
  decoded.push({name,format,bytes});
 }
 return {decoded};
}

// An email (headers such as From: and Subject:) or a letter: the body only, without quoted replies or the signature block.
export const looksLikeEmail=(text:string)=>/^(?:from|to|subject|sent|date):\s/im.test(text)&&/^subject:\s/im.test(text);
export function emailBodies(text:string){
 return String(text||'').split(/\n(?=from:\s)/i).map(part=>{
  const lines=part.split('\n');let i=0;while(i<lines.length&&(/^(?:from|to|cc|bcc|subject|sent|date|reply-to|content-type|mime-version):/i.test(lines[i])||!lines[i].trim()))i++;
  const body=[];for(const line of lines.slice(i)){if(/^\s*>/.test(line)||/^-{2,}\s*original message/i.test(line)||/^on .+ wrote:$/i.test(line.trim()))break;body.push(line);}
  return body.join('\n').trim();
 }).filter(body=>body.length>=20);
}
const speakerLines=(text:string)=>text.split('\n').filter(line=>/^\s*(?:\[[0-9:.,]+\]\s*)?[A-Za-z][A-Za-z .'-]{0,40}?\s*:\s+\S/.test(line)).length;

// Marks each turn as the seller's or the visitor's. sellerName (optional) is the speaker label of the best salesperson.
export function sellerTurns(turns:any[],sellerName=''){
 const wanted=String(sellerName||'').trim().toLowerCase();
 const labels=[...new Set(turns.map(t=>String(t.label||'')).filter(Boolean))];
 if(wanted){
  const match=(label:string)=>{const low=label.toLowerCase();return low===wanted||low.split(/\s+/).includes(wanted)||low.includes(wanted);};
  if(!labels.some(match))return {turns:[],by:'name'};
  return {turns:turns.map(t=>({role:match(String(t.label||''))?'seller':'visitor',text:t.text})),by:'name'};
 }
 if(turns.some(t=>t.speaker==='agent'))return {turns:turns.map(t=>({role:t.speaker==='agent'?'seller':'visitor',text:t.text})),by:'role'};
 // No business role in the labels: the visitor usually opens, so the second speaker is taken as the seller.
 const second=labels[1];
 return {turns:turns.map(t=>({role:second&&t.label===second?'seller':'visitor',text:t.text})),by:'second_speaker'};
}

// Reads saved files into conversations (seller or visitor turns) and writings (emails, letters, notes by the seller).
export async function readSellerFiles(decoded:{name:string,format:string,bytes:Buffer}[],{sellerName=''}:{sellerName?:string}={}){
 const conversationTexts:{text:string,format:string}[]=[],writings:string[]=[];
 for(const item of decoded){
  if(['xlsx','srt','vtt'].includes(item.format)){
   const read=await readConversationFiles([item]);if('error' in read)return {error:String(read.error)};
   // Scripts first; a workbook of instant replies only is still the business's own wording.
   const scripts=read.texts.filter((_,i)=>read.kinds[i]==='script');
   for(const text of scripts.length?scripts:read.texts)conversationTexts.push({text,format:item.format==='xlsx'?'txt':item.format});
   continue;
  }
  let text:string;
  try{text=item.format==='docx'?String((await mammoth.extractRawText({buffer:item.bytes})).value||'').replace(/\r\n?/g,'\n'):decodeText(new Uint8Array(item.bytes));}
  catch(error:any){return {error:error?.status?String(error.message):item.name.slice(0,60)+' could not be read. Check the file and try again.'};}
  if(item.format==='eml'||looksLikeEmail(text)){writings.push(...emailBodies(text));continue;}
  if(speakerLines(text)<2){if(text.trim().length>=20)writings.push(text.trim());continue;}
  const read=await readConversationFiles([{name:item.name,format:'txt',bytes:Buffer.from(text)}]);if('error' in read)return {error:String(read.error)};
  for(const t of read.texts)conversationTexts.push({text:t,format:'txt'});
 }
 const names=new Set<string>();if(sellerName&&!ROLE.test(sellerName))names.add(sellerName);
 const conversations:SellerConversation[]=[];const by=new Set<string>();
 for(const {text,format} of conversationTexts.slice(0,BATCH_LIMITS.conversations)){
  const parsed=parseTranscript(text,format);
  for(const t of parsed.turns)if(t.label&&!ROLE.test(t.label))names.add(t.label);
  const marked=sellerTurns(parsed.turns,sellerName);by.add(marked.by);
  if(marked.turns.some((t:any)=>t.role==='seller'))conversations.push({turns:marked.turns as any});
 }
 if(sellerName&&!conversations.length&&!writings.length)return {error:'No turns by "'+String(sellerName).slice(0,40)+'" were found. Check the name matches the speaker in your files, for example "Sarah:" or "Consultant:".'};
 if(!conversations.length&&!writings.length)return {error:'Nothing from your best seller was found. Use one "Speaker: words" line per turn in conversations, or upload emails they wrote.'};
 return {conversations,writings,names:[...names],identified:[...by].join(',')||'emails'};
}

// Every fifth conversation (or the last one, with fewer than five) is kept out of the profile and used to measure it.
export function holdOut(conversations:SellerConversation[]){
 if(conversations.length<2)return {training:conversations,held:conversations,held_out:false};
 const held=conversations.length<5?[conversations.at(-1)!]:conversations.filter((_,i)=>i%5===4);
 return {training:conversations.filter(c=>!held.includes(c)),held,held_out:true};
}
export function evalCases(conversations:SellerConversation[],names:string[]=[]):EvalCase[]{
 const cases:EvalCase[]=[];
 for(const c of conversations){
  const turns=c.turns.map(t=>({role:t.role,text:anonymise(t.text,names)}));
  turns.forEach((t,i)=>{
   if(t.role!=='visitor'||turns[i+1]?.role!=='seller'||cases.length>=MAX_EVAL_CASES)return;
   const history=turns.slice(0,i).map(h=>({role:(h.role==='seller'?'agent':'visitor') as 'agent'|'visitor',content:h.text}));
   cases.push({visitor:t.text,seller:turns[i+1].text,history,first:!history.some(h=>h.role==='agent')});
  });
 }
 return cases;
}

// Approved knowledge for measuring: the facts the assistant may state, and passages for its lookups.
async function evalKnowledge(service:any,workspaceId:string){
 const approved=await approvedContext(service,workspaceId).catch(()=>({text:'',bySource:[] as any[]}));
 return {knowledge:String(approved.text||'').slice(0,14000),passages:(approved.bySource||[]).flatMap((s:any)=>String(s.text||'').split(/\n{2,}/).filter((p:string)=>p.trim()).map((p:string)=>({title:s.title,text:p.slice(0,1200)}))).slice(0,400)};
}
// The real ChatGPT Live turn when an OpenAI key is configured (and the load-test stub is off); otherwise simulated.
export const liveAvailable=(env:any=process.env)=>!!env.OPENAI_API_KEY&&!providerStubEnabled(env)&&String(env.LIVE_ENGINE||'').toLowerCase()!=='off';
export async function measure(service:any,workspace:any,row:any,{engine='simulated'}:{engine?:'simulated'|'live'}={}){
 const {knowledge,passages}=await evalKnowledge(service,workspace.id);
 const live=engine==='live'&&liveAvailable();
 return runSellerEvaluation({traits:row.traits||[],cases:row.eval_cases||[],workspace,knowledge,passages,engine:live?'live':'simulated',apiKey:live?String(process.env.OPENAI_API_KEY):'',turn:live?liveTextTurn:simulatedTurn()});
}

// The worker side of a 'seller_profile' job: payload.mode is 'build' (files) or 'evaluate' (measure the draft).
export async function runSellerJob(service:any,workspace:any,job:any,context:any){
 const email=String(job.requested_by||'');
 const rows=()=>service.entities.SellerProfile.filter({workspace_id:workspace.id},'-created_date',1);
 if(job.payload?.mode==='evaluate'){
  await context.step('measuring',{done:0,total:2});
  const row=(await rows())[0];
  if(!row?.traits?.length||!row?.eval_cases?.length)throw safe('Upload examples of your best seller first, so there is something to measure.');
  const evaluation=await measure(service,workspace,row,{engine:'live'});
  await atomic('seller-profile:'+workspace.id,async()=>{const fresh=(await rows())[0];if(fresh)await service.entities.SellerProfile.update(fresh.id,{evaluation:{...evaluation,revision:fresh.revision}});});
  return {counts:{cases:evaluation.cases},engine:evaluation.engine,after:evaluation.after};
 }
 const files=Array.isArray(job.files)?job.files:[];
 await context.step('reading',{done:0,total:files.length+2});
 const decoded:{name:string,format:string,bytes:Buffer}[]=[];
 for(const file of files){
  const bytes=await readFile(jobFilePath(job,file.index)).catch(()=>null);
  if(!bytes)throw safe('This file could not be processed. Upload it again.');
  decoded.push({name:String(file.name||'examples'),format:String(file.format||extension(file.name)),bytes});
 }
 const sellerName=String(job.payload?.seller_name||'').slice(0,60);
 const read=await readSellerFiles(decoded,{sellerName});
 if('error' in read)throw safe(String(read.error));
 if(context.cancelled())return {counts:{traits:0}};
 await context.step('learning the style',{done:files.length,total:files.length+2});
 const split=holdOut(read.conversations);
 const profile=extractSellerProfile({conversations:split.training,writings:read.writings},{names:read.names});
 const cases=evalCases(split.held,read.names);
 const counts={files:files.length,...profile.counts,held_out:split.held_out?split.held.length:0,eval_cases:cases.length,seller_identified_by:read.identified};
 const saved=await atomic('seller-profile:'+workspace.id,async()=>{
  const existing=(await rows())[0];
  const fields={status:'draft',traits:profile.traits,source_counts:counts,eval_cases:cases,seller_name:sellerName,updated_by:email,job_id:job.id,evaluation:null};
  return existing?service.entities.SellerProfile.update(existing.id,{...fields,revision:(Number(existing.revision)||0)+1})
   :service.entities.SellerProfile.create({workspace_id:workspace.id,...fields,revision:1,published_revision:0});
 });
 await context.step('measuring',{done:files.length+1,total:files.length+2});
 // The simulated measure is deterministic and makes no model call, so every new draft shows scores at once.
 const evaluation=cases.length?await measure(service,workspace,saved,{engine:'simulated'}):null;
 if(evaluation)await atomic('seller-profile:'+workspace.id,async()=>{const fresh=(await rows())[0];if(fresh&&fresh.revision===saved.revision)await service.entities.SellerProfile.update(fresh.id,{evaluation:{...evaluation,revision:saved.revision}});});
 return {counts:{...counts,traits:profile.traits.filter(t=>t.enabled).length},revision:saved.revision};
}
