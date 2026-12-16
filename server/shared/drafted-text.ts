// 2026.12.16v0.86 (answer-order audit, blocker): provenance for wording the system drafted, so that saving it unchanged
// does not make it the business's own (conversation-web-authoring.ts stampOwnerVariants).
//
// Two kinds of system-drafted wording can reach a Conversation Web save as new text:
//  - Build with AI (manageConversationWeb draft_flow): nothing is saved when it drafts, so the server remembers a digest
//    of each drafted text for the business, for at least 24 hours (rememberDrafted / wasDrafted). The digests go in the
//    shared RateCounter table (coordination.ts), so every serving process sees them; if that store cannot be reached,
//    this process's memory still holds them. Only a SHA-256 digest of the wording is kept, never the wording.
//  - Suggestions from visitors' conversations (ConversationProposal: a gap suggestion's proposed answer, and the wording
//    of a suggested flow), unless the business wrote or edited that answer itself (answer_origin business, business_edit).
//
// Wording is compared exactly (trimmed): change one character and it is the business's own.
import {createHash} from 'node:crypto';
import {counterHit,counterValue} from '../runtime/coordination.ts';

const DAY=24*60*60*1000;
const SCOPE='cw:drafted';
const LOCAL_MAX=20_000;
const local=new Map<string,number>();

export const draftedKey=(text:any)=>createHash('sha256').update(String(text??'').trim()).digest('hex');
const slot=(workspaceId:string,text:any)=>String(workspaceId)+'\n'+draftedKey(text);

// Every non-empty `text` string in a drafted flow (its preferred response and follow-on steps).
export function draftedTexts(value:any,out:string[]=[],depth=0):string[]{
 if(depth>6||!value||typeof value!=='object')return out;
 if(Array.isArray(value)){for(const item of value)draftedTexts(item,out,depth+1);return out;}
 for(const [key,item] of Object.entries(value)){
  if(['text','proposed_answer','answer','response'].includes(key)&&typeof item==='string'&&item.trim())out.push(item);
  else if(key==='example_responses'&&Array.isArray(item)){for(const one of item)if(typeof one==='string'&&one.trim())out.push(one);else draftedTexts(one,out,depth+1);}
  else if(item&&typeof item==='object')draftedTexts(item,out,depth+1);
 }
 return out;
}

export async function rememberDrafted(workspaceId:string,texts:string[],now=Date.now()){
 for(const text of [...new Set(texts.map(t=>String(t||'').trim()).filter(Boolean))]){
  const key=slot(workspaceId,text);
  if(local.size>=LOCAL_MAX)local.clear();
  local.set(key,now);
  try{await counterHit(SCOPE,key,{windowMs:DAY,limit:1_000_000,now});}catch{/* this process's memory still holds it */}
 }
}

export async function wasDrafted(workspaceId:string,text:string,now=Date.now()){
 const key=slot(workspaceId,text);
 const at=local.get(key);if(at!==undefined&&now-at<=2*DAY)return true;
 try{
  // The window is fixed, so the previous window is read too: a text is remembered for 24 to 48 hours.
  if(await counterValue(SCOPE,key,{windowMs:DAY,now})>0)return true;
  if(await counterValue(SCOPE,key,{windowMs:DAY,now:now-DAY})>0)return true;
 }catch{/* fall back to memory, above */}
 return false;
}

// Wording that came from suggestions (gap suggestions and suggested flows), as digests. The business's own answers to a
// suggestion (answer_origin business or business_edit) are left out: those are its own words.
export async function suggestedTextKeys(service:any,workspaceId:string){
 const rows=await service.entities.ConversationProposal.filter({workspace_id:workspaceId},'-created_date',2000).catch(()=>[]);
 const keys=new Set<string>();
 for(const row of Array.isArray(rows)?rows:Array.isArray(rows?.items)?rows.items:[]){
  const own=['business','business_edit'].includes(String(row?.answer_origin||''));
  const {proposed_answer:answer,...rest}=row||{};
  if(!own&&typeof answer==='string'&&answer.trim())keys.add(draftedKey(answer));
  for(const text of draftedTexts(rest))keys.add(draftedKey(text));
 }
 return keys;
}

// The new wording in a save that the system drafted: a set of the exact texts, for stampOwnerVariants.
export async function systemDraftedTexts(service:any,workspaceId:string,texts:string[]){
 const out=new Set<string>();if(!texts.length)return out;
 const suggested=await suggestedTextKeys(service,workspaceId);
 for(const text of texts)if(suggested.has(draftedKey(text))||await wasDrafted(workspaceId,text))out.add(text);
 return out;
}
