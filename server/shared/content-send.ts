// v0.7 handoff stream: send the visitor approved content, or a summary of the conversation, by email.
//
// Only items in the workspace's approved Content list can be sent (re-checked at the moment of sending). The assistant
// offers, gets an explicit yes, asks for an email address only when it does not already have one (and not in chat at
// all while an on-screen form is collecting it), sends from the business through the existing SMTP sender with the
// business name and a footer line, records the send on the lead and in the conversation, and limits sends per visitor.
// A send never implies marketing permission.
import {entity,atomic} from '../runtime/store.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {readState,currentContacts} from './conversation-state.ts';
import {fail} from '../runtime/errors.ts';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import path from 'node:path';
import {randomBytes} from 'node:crypto';

export const LIMIT_PER_DAY=3;
export const LIMIT_PER_CONVERSATION=3;
// v0.7 security review: the visitor key is chosen by the browser, so sends are also capped by what the server knows:
// each email address gets at most 3 a day from a workspace, and a workspace sends at most 50 a day in total.
export const LIMIT_PER_RECIPIENT_PER_DAY=3,LIMIT_PER_WORKSPACE_PER_DAY=50;
export const MAX_PDF_BYTES=10*1024*1024;
const clean=(value:any,max=200)=>String(value??'').trim().slice(0,max);
const EMAIL=/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const AFFIRM=/^(?:y|yes|yeah|yep|sure|ok|okay|please|please do|go ahead|send it|email it|yes please)\b/i;
const DECLINE=/^(?:no|nope|not now|no thanks|no thank you|maybe later|never mind|don['’]?t)\b/i;
export const SUMMARY_REQUEST=/\b(?:email|e-mail|send)\b.{0,40}\b(?:summary|transcript|copy of (?:this|the|our) (?:chat|conversation))\b|\b(?:summary|transcript)\b.{0,30}\b(?:by email|emailed|to my email)\b/i;
export const CONTENT_REQUEST=/\b(?:email|e-mail|send)\b.{0,30}\b(?:me|over|it|that|this|a|the|your)\b|\b(?:brochure|guide|leaflet|price list|pdf|case stud(?:y|ies)|white ?paper|factsheet|fact sheet)\b/i;

// ---------------------------------------------------------------- content list

export function normaliseItem(input:any){
 const title=clean(input.title,120),description=clean(input.description,500),url=clean(input.url,600);
 if(!title)fail(400,'Enter a title.');
 if(url&&!/^https:\/\/[^\s/$.?#][^\s]*$/i.test(url))fail(400,'Enter a web address starting with https://');
 const tags=[...new Set<string>((Array.isArray(input.tags)?input.tags:String(input.tags||'').split(',')).map((t:any)=>clean(t,40).toLowerCase()).filter(Boolean))].slice(0,20);
 return {title,description,url,tags,active:input.active!==false};
}
export async function storePdf(name:string,bytes:Buffer){
 if(!bytes?.length||bytes.length>MAX_PDF_BYTES)fail(400,'Upload a PDF of up to 10 MB.');
 if(bytes.subarray(0,5).toString('latin1')!=='%PDF-')fail(400,'Only PDF files can be uploaded.');
 const key=randomBytes(24).toString('hex')+'.pdf',dir=path.resolve(process.env.STORAGE_PATH||'var/uploads');
 await mkdir(dir,{recursive:true});await writeFile(path.join(dir,key),bytes,{flag:'wx'});
 return {file_uri:'local-private:'+key,file_name:clean(name,120).replace(/[^\w .()-]/g,'_')||'document.pdf',file_size:bytes.length};
}
async function readPdf(uri:string){
 const key=String(uri||'').replace(/^local-private:/,'');if(!/^[a-f0-9]{48}\.pdf$/.test(key))return null;
 return readFile(path.join(path.resolve(process.env.STORAGE_PATH||'var/uploads'),key)).catch(()=>null);
}
// The chat path reads the list through a 30 second cache, so a visitor's reply costs no extra query on most turns. Saving
// content clears it in this process; sending always re-reads the item, so a switched-off item is never sent.
const cache=new Map<string,{at:number,items:any[]}>();
export const forgetContentCache=(workspaceId:string)=>{cache.delete(workspaceId);};
export async function activeItems(workspaceId:string){
 const hit=cache.get(workspaceId);if(hit&&hit.at>Date.now()-30000)return hit.items;
 const items=(await entity('ContentItem').filter({workspace_id:workspaceId},'title',200)).filter((r:any)=>r.active!==false&&(r.url||r.file_uri));
 if(cache.size>2000)cache.clear();cache.set(workspaceId,{at:Date.now(),items});return items;
}

// Pure: the approved item the visitor's words point to, or null. A tag or a title word of four letters or more counts.
export function matchItem(items:any[],text:string){
 const value=' '+String(text||'').toLowerCase().replace(/[^a-z0-9£ ]+/g,' ')+' ';
 let best:any=null,score=0;
 for(const item of items){
  let s=0;
  for(const tag of item.tags||[])if(value.includes(' '+String(tag).toLowerCase()+' '))s+=3;
  if(value.includes(' '+item.title.toLowerCase()+' '))s+=5;
  for(const word of item.title.toLowerCase().split(/\W+/))if(word.length>=4&&value.includes(' '+word+' '))s+=1;
  if(s>score){score=s;best=item;}
 }
 return score>=2?best:null;
}

// ---------------------------------------------------------------- sending

const visitorKeyOf=(conversation:any)=>clean(conversation.visitor_id||conversation.id,128);
export async function withinLimit(workspaceId:string,conversation:any,now=Date.now(),recipient=''){
 const since=new Date(now-86400000).toISOString();
 const byVisitor=await entity('ContentSend').count({workspace_id:workspaceId,visitor_key:visitorKeyOf(conversation),status:'sent',created_date:{$gte:since}});
 const byConversation=await entity('ContentSend').count({workspace_id:workspaceId,conversation_id:conversation.id,status:'sent'});
 if(byVisitor>=LIMIT_PER_DAY||byConversation>=LIMIT_PER_CONVERSATION)return false;
 if(recipient&&await entity('ContentSend').count({workspace_id:workspaceId,recipient,status:'sent',created_date:{$gte:since}})>=LIMIT_PER_RECIPIENT_PER_DAY)return false;
 return await entity('ContentSend').count({workspace_id:workspaceId,status:'sent',created_date:{$gte:since}})<LIMIT_PER_WORKSPACE_PER_DAY;
}
export function footer(business:string){
 return '\n\n--\nSent by '+business+' because you asked for this in a chat on our website. This is a one-off email: it does not sign you up to marketing. To ask '+business+' not to email you again, reply with the word UNSUBSCRIBE.';
}
export async function conversationSummary(workspace:any,conversation:any){
 const rows=await entity('Message').filter({workspace_id:workspace.id,conversation_id:conversation.id},'created_date',200);
 const business=clean(workspace.business_name||'The assistant',120);
 const lines=rows.filter((m:any)=>m.content&&!m.live_notice).slice(-30).map((m:any)=>(m.role==='visitor'?'You':m.live_author||business)+': '+clean(m.content,400).replace(/\s+/g,' '));
 return lines.join('\n\n');
}
// Sends one approved item (or the summary) after consent. Never sends anything that is not in the approved list.
export async function sendToVisitor({workspace,conversation,offer,email,now=new Date()}:any){
 const recipient=clean(email,254).toLowerCase();if(!EMAIL.test(recipient)||recipient.match(EMAIL)![0]!==recipient)fail(400,'Enter a valid email address.');
 return atomic('content-send:'+workspace.id+':'+visitorKeyOf(conversation),async()=>{
  if(!await withinLimit(workspace.id,conversation,now.getTime(),recipient))return {sent:false,reason:'limit'};
  const business=clean(workspace.business_name||'our team',120);
  let subject='',body='',attachments:any=undefined,title='',contentId='';
  if(offer.kind==='summary'){title='Summary of your conversation';subject='Your conversation with '+business;body='Hello,\n\nHere is a summary of your conversation with '+business+', as you asked.\n\n'+await conversationSummary(workspace,conversation);}
  else{
   const item=await entity('ContentItem').get(String(offer.content_id||'')).catch(()=>null);
   if(!item||item.workspace_id!==workspace.id||item.active===false||!(item.url||item.file_uri))return {sent:false,reason:'not_approved'};
   title=item.title;contentId=item.id;subject=item.title+' from '+business;
   body='Hello,\n\nAs you asked, here is '+item.title+' from '+business+'.'+(item.description?'\n\n'+item.description:'')+(item.url?'\n\n'+item.url:'')+(item.file_uri?'\n\nThe document is attached.':'');
   if(item.file_uri){const bytes=await readPdf(item.file_uri);if(!bytes)return {sent:false,reason:'file_missing'};attachments=[{filename:item.file_name||'document.pdf',content:bytes,contentType:'application/pdf'}];}
  }
  let ok=false;try{await sendEmail({to:recipient,subject,body:body+footer(business),...(attachments?{attachments}:{})});ok=true;}catch{ok=false;}
  const send=await entity('ContentSend').create({workspace_id:workspace.id,conversation_id:conversation.id,lead_id:conversation.lead_id||'',content_id:contentId,kind:offer.kind==='summary'?'summary':'content',title,recipient,visitor_key:visitorKeyOf(conversation),status:ok?'sent':'failed',consent_text:clean(offer.consent_text||'',300),sent_at:now.toISOString()});
  const detail=(ok?'Emailed ':'Email failed: ')+title+' to the visitor with their consent.';
  if(conversation.lead_id)await entity('LeadActivity').create({workspace_id:workspace.id,owner_email:workspace.owner_email,lead_id:conversation.lead_id,actor:'assistant',action:ok?'Content emailed':'Content email failed',detail,at:now.toISOString()});
  for(const id of conversation.callback_request_ids||[])await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:id,action:detail,actor_id:'assistant'});
  return {sent:ok,reason:ok?'':'smtp',send};
 });
}

// ---------------------------------------------------------------- chat entry point

const formCollecting=(conversation:any)=>conversation.voice_form?.active===true||['details_required','review','finding_time'].includes(conversation.bd_state);
const mask=(email:string)=>email.replace(/^(.)[^@]*(@.*)$/,'$1***$2');
async function deliver(workspace:any,conversation:any,offer:any,email:string,now:Date){
 const result=await sendToVisitor({workspace,conversation,offer,email,now});
 await entity('Conversation').update(conversation.id,{content_offer:null});
 const what=offer.kind==='summary'?'a summary of our conversation':offer.title;
 if(result.sent)return {reply:'Done. I’ve emailed '+what+' to '+mask(email)+'. That’s a one-off email and doesn’t sign you up to anything.',state:{status:'sent'}};
 if(result.reason==='limit')return {reply:'I’ve already sent as many emails as I can for now, so I can’t send another one. The team can help if you need anything else.',state:{status:'limit'}};
 return {reply:'Sorry, I couldn’t send that email just now. Please try again later, or ask the team directly.',state:{status:'failed'}};
}
// Returns null (not a content turn), {suffix} (an offer added to the normal answer) or {reply,state}.
export async function contentEmailTurn({workspace,conversation,visitorText,now=new Date()}:any){
 // v0.7 live: consent belongs to the offer the visitor has just seen. An offer made more than one visitor message ago
 // (or never shown) is not answered by a later, unrelated "yes".
 const revision=Number(conversation.input_revision),stale=(o:any)=>o?.stage==='offered'&&Number.isFinite(revision)&&Number.isFinite(Number(o.revision))&&revision>Number(o.revision)+1;
 const offer=stale(conversation.content_offer)?null:conversation.content_offer,text=String(visitorText||'').trim();
 const at=Number.isFinite(revision)?{revision}:{};
 const known=currentContacts(readState(conversation)).email||'';
 if(offer?.stage==='offered'){
  if(DECLINE.test(text)){await entity('Conversation').update(conversation.id,{content_offer:null});return {reply:'No problem.',state:{status:'declined'}};}
  if(!AFFIRM.test(text)){await entity('Conversation').update(conversation.id,{content_offer:null});return null;}
  const consented={...offer,consent_text:text};
  const typed=text.match(EMAIL)?.[0]||'';
  if(typed||known)return deliver(workspace,conversation,consented,typed||known,now);
  if(formCollecting(conversation)){await entity('Conversation').update(conversation.id,{content_offer:{...consented,stage:'awaiting_form'}});return {reply:'Thanks. Once you’ve added your email address in the form on screen, I’ll send it.',state:{status:'awaiting_form'}};}
  await entity('Conversation').update(conversation.id,{content_offer:{...consented,stage:'need_email'}});
  return {reply:'What email address should I send it to?',state:{status:'need_email'}};
 }
 if(offer?.stage==='need_email'){
  const typed=text.match(EMAIL)?.[0]||'';
  if(typed)return deliver(workspace,conversation,offer,typed,now);
  if(DECLINE.test(text)){await entity('Conversation').update(conversation.id,{content_offer:null});return {reply:'No problem, I won’t send it.',state:{status:'declined'}};}
  await entity('Conversation').update(conversation.id,{content_offer:null});return null;
 }
 if(offer?.stage==='awaiting_form'){if(known)return deliver(workspace,conversation,offer,known,now);return null;}
 if(SUMMARY_REQUEST.test(text)){
  await entity('Conversation').update(conversation.id,{content_offer:{kind:'summary',title:'Summary of your conversation',stage:'offered',...at}});
  return {reply:'I can email you a summary of our conversation. Would you like me to send it?',state:{status:'offered',actions:['Yes, email it','No thanks']}};
 }
 const items=await activeItems(workspace.id);if(!items.length)return null;
 const item=matchItem(items,text);if(!item)return null;
 const offered=Array.isArray(conversation.content_offered_ids)?conversation.content_offered_ids:[];
 const describe=item.title+(item.description?' ('+clean(item.description,160)+')':'');
 const record={content_offer:{kind:'content',content_id:item.id,title:item.title,stage:'offered',...at},content_offered_ids:[...new Set([...offered,item.id])].slice(-20)};
 if(CONTENT_REQUEST.test(text)){await entity('Conversation').update(conversation.id,record);return {reply:'I can email you '+describe+'. Would you like me to send it?',state:{status:'offered',actions:['Yes, email it','No thanks']}};}
 // Relevant but not asked for: offered once, after the normal answer. v0.7 live: nothing is written before the reply;
 // the caller saves `record` with the reply, and only when the offer was actually shown.
 if(offered.includes(item.id))return null;
 return {suffix:'I can also email you '+describe+' if that would help. Would you like me to send it?',record,state:{status:'offered',actions:['Yes, email it','No thanks']}};
}
