import {createHash,createHmac} from 'node:crypto';
import {appendFile,mkdir,readFile} from 'node:fs/promises';
import path from 'node:path';
// Staff audit log (v0.7). One shared writer for every Detent staff or customer-admin change that matters
// commercially or operationally: kill switch, plan and price changes, company record edits, user access,
// lifecycle actions. Events are hash-chained (each hash covers the previous hash and this event), so a
// removed or edited row breaks verifyStaffAudit. Never put a credential, token or card detail in detail.
// by (build5 users): who acted when that is not plain from the actor, 'customer_admin' or 'detent_staff'. Kept inside
// detail, so the hashed fields and the table are unchanged; an event without it reads exactly as before.
export type StaffAuditInput={workspaceId?:string;actor:string;action:string;before?:unknown;after?:unknown;reason?:string;by?:string};
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
export const auditHash=(prev:string,event:Record<string,unknown>)=>createHash('sha256').update(prev+'|'+canonical(event)).digest('hex');
// v0.7 fix-staff (review finding 13): when STAFF_AUDIT_KEY is set (32+ characters, held in the service environment, never
// in the database) new events are marked keyed and hashed with HMAC-SHA-256, so someone who can only write to the
// database cannot forge a keyed event that verifies. Events written before the key existed keep their plain hash.
export const auditKey=()=>{const key=String(process.env.STAFF_AUDIT_KEY||'');return key.length>=32?key:'';};
export const keyedAuditHash=(key:string,prev:string,event:Record<string,unknown>)=>createHmac('sha256',key).update(prev+'|'+canonical(event)).digest('hex');
// v0.7 ops: reading the chain head and writing the next event happen under one lock. Without it two writers (two API
// processes, an API and the worker, or two requests in one process) could both read the same head and both write an
// event naming it, forking the chain so verifyStaffAudit reports it broken. The real store's lock (store.ts
// exclusive) holds across every process until the event is committed; a store without one (a test double) is
// serialised in this process.
export const STAFF_AUDIT_LOCK='staff-audit-chain';
let localChain:Promise<unknown>=Promise.resolve();
function chainLock<T>(events:any,work:()=>Promise<T>):Promise<T>{
 if(typeof events?.exclusive==='function')return events.exclusive(STAFF_AUDIT_LOCK,work);
 const run=localChain.then(work,work);localChain=run.catch(()=>undefined);return run;
}
// The head is the newest event no other recent event names as its previous one. Reading a window rather than only the
// newest row keeps the right head when two events carry the same timestamp.
export function chainHead(recent:Array<Record<string,any>>){
 const named=new Set(recent.map(row=>String(row.prev_hash||'')));
 return recent.find(row=>!named.has(String(row.hash||'')))||recent[0];
}
// v0.7 audit order: each event's time is strictly after the previous event's (both under the chain lock), so two staff
// actions in the same millisecond still read in the order they happened. The time is part of the hashed event.
export function nextAuditAt(previousAt:any,now=Date.now()){const prev=Date.parse(String(previousAt||''));return new Date(Number.isFinite(prev)&&prev>=now?prev+1:now).toISOString();}
// Order for reading (timeline, customer record): by event time, and for events saved with the same time before the
// rule above, by the chain itself (an event comes after the one its prev_hash names). Newest first unless asc.
export function auditOrder(rows:any[],{asc=false}:{asc?:boolean}={}){
 const time=(row:any)=>String(row?.at||row?.created_date||'');
 const sorted=[...rows].sort((a,b)=>time(a).localeCompare(time(b)));
 const out:any[]=[];
 for(let i=0;i<sorted.length;){let j=i+1;while(j<sorted.length&&time(sorted[j])===time(sorted[i]))j++;
  const group=sorted.slice(i,j);
  if(group.length>1){const hashes=new Set(group.map(row=>String(row.hash||'')));const placed:any[]=[];let next=group.filter(row=>!hashes.has(String(row.prev_hash||'')));
   while(next.length){placed.push(...next);const done=new Set(next.map(row=>String(row.hash||'')));next=group.filter(row=>!placed.includes(row)&&done.has(String(row.prev_hash||'')));}
   out.push(...placed,...group.filter(row=>!placed.includes(row)));}
  else out.push(group[0]);
  i=j;}
 return asc?out:out.reverse();
}
export async function recordStaffAudit(service:any,input:StaffAuditInput){
 const events=service.entities.StaffAuditEvent;
 return chainLock(events,async()=>{
  const previous=chainHead((await events.list('-created_date',20).catch(()=>[]))||[]);
  const prev_hash=String(previous?.hash||'');
  const key=auditKey();
  const event:Record<string,unknown>={workspace_id:String(input.workspaceId||''),actor:String(input.actor||''),action:String(input.action||''),detail:JSON.stringify({before:input.before??null,after:input.after??null,...(input.by?{by:String(input.by)}:{})}),reason:String(input.reason||'').slice(0,1000),at:nextAuditAt(previous?.at),prev_hash,...(key?{keyed:true}:{})};
  return events.create({...event,hash:key?keyedAuditHash(key,prev_hash,event):auditHash(prev_hash,event)});
 });
}
// Walks the chain oldest first. Returns the first broken event, or ok.
// A keyed event can only be checked with the key: without it verification stops there and says why.
export function verifyStaffAudit(events:Array<Record<string,any>>,{key=auditKey()}:{key?:string}={}){
 let prev='';
 for(const row of events){
  const {workspace_id,actor,action,detail,reason,at,prev_hash}=row,keyed=row.keyed===true;
  const event={workspace_id,actor,action,detail,reason,at,prev_hash,...(keyed?{keyed:true}:{})};
  if(keyed&&!key)return {ok:false,brokenAt:row.id,checked:events.indexOf(row),reason:'key_missing'};
  if(prev_hash!==prev||(keyed?keyedAuditHash(key,prev,event):auditHash(prev,event))!==row.hash)return {ok:false,brokenAt:row.id,checked:events.indexOf(row)};
  prev=row.hash;
 }
 return {ok:true,checked:events.length};
}

// ---------- anchors (review finding 13) ----------
// A keyed chain still cannot show that its newest events were deleted (truncation), or catch someone who also holds
// the key. So the head of the chain (its hash and how many events lead to it) is written regularly to places a database
// writer cannot reach: an append-only file outside the database (STAFF_AUDIT_ANCHOR_FILE, or staff-audit-anchors.jsonl
// next to the privacy erasure ledger), the application log, and once a day an email to STAFF_AUDIT_ANCHOR_EMAIL.
// Verify then checks every anchor: the event at that position must still carry that hash.
export function anchorFile(){
 const explicit=String(process.env.STAFF_AUDIT_ANCHOR_FILE||'').trim();if(explicit)return path.resolve(explicit);
 const ledger=String(process.env.PRIVACY_ERASURE_LEDGER||'').trim();return ledger?path.join(path.dirname(path.resolve(ledger)),'staff-audit-anchors.jsonl'):'';
}
export async function readAnchors(file=anchorFile()){
 if(!file)return [];
 let text='';try{text=await readFile(file,'utf8');}catch(error:any){if(error?.code==='ENOENT')return [];throw error;}
 return text.split('\n').filter(Boolean).map(line=>{try{return JSON.parse(line);}catch{return null;}}).filter((row:any)=>row&&Number.isInteger(row.count)&&typeof row.head_hash==='string');
}
// ordered: events in chain order (chainOrder). Returns the first anchor the log no longer matches, if any.
export function checkAnchors(ordered:Array<Record<string,any>>,anchors:any[]){
 for(const anchor of anchors){
  if(anchor.count===0)continue;
  const row=ordered[anchor.count-1];
  if(!row||String(row.hash||'')!==anchor.head_hash)return {ok:false,checked:anchors.length,failed:{at:anchor.at,count:anchor.count,missing:!row}};
 }
 return {ok:true,checked:anchors.length};
}
// Writes one anchor. ordered: every event in chain order. send: the email sender (integrations.Core.SendEmail).
export async function anchorStaffAudit({ordered,now=new Date(),file=anchorFile(),log=(line:string)=>console.log(line),send=null,to=String(process.env.STAFF_AUDIT_ANCHOR_EMAIL||''),previous=null}:{ordered:any[],now?:Date,file?:string,log?:(line:string)=>void,send?:any,to?:string,previous?:any[]|null}){
 const head=ordered[ordered.length-1],verified=verifyStaffAudit(ordered);
 const anchor={at:now.toISOString(),count:ordered.length,head_hash:String(head?.hash||''),head_id:String(head?.id||''),chain_ok:verified.ok,emailed:false};
 const known=previous??await readAnchors(file).catch(()=>[]),last=known[known.length-1];
 const recipients=to.split(',').map(item=>item.trim()).filter(item=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(item));
 const emailedToday=known.some((row:any)=>row.emailed&&String(row.at).slice(0,10)===anchor.at.slice(0,10));
 if(send&&recipients.length&&!emailedToday){
  try{for(const recipient of recipients)await send({log:{template:'staff_audit_anchor',category:'alert'},to:recipient,subject:(process.env.PUBLIC_ORIGIN?.includes('engage-dev')?'[Dev] ':'')+'Engage staff audit checkpoint '+anchor.at.slice(8,10)+'/'+anchor.at.slice(5,7)+'/'+anchor.at.slice(0,4),
   body:'Daily checkpoint of the Engage staff audit log. Keep this email: it lets Detent show the log has not been changed since.\n\nEvents: '+anchor.count+'\nLatest event hash: '+anchor.head_hash+'\nTaken at: '+anchor.at+' (UTC)\nChain check: '+(anchor.chain_ok?'intact':'BROKEN. Tell the platform owner.')+'\n\nNo action is needed unless the chain check says broken.'});anchor.emailed=true;}
  catch{log(JSON.stringify({event:'staff_audit_anchor_email_failed',at:anchor.at}));}
 }
 if(file&&(!last||last.head_hash!==anchor.head_hash||last.count!==anchor.count||anchor.emailed)){await mkdir(path.dirname(file),{recursive:true});await appendFile(file,JSON.stringify(anchor)+'\n',{encoding:'utf8',flush:true});}
 log(JSON.stringify({event:'staff_audit_anchor',...anchor}));
 return anchor;
}
