import {createHash} from 'node:crypto';
// Staff audit log (v0.7). One shared writer for every Detent staff or customer-admin change that matters
// commercially or operationally: kill switch, plan and price changes, company record edits, user access,
// lifecycle actions. Events are hash-chained (each hash covers the previous hash and this event), so a
// removed or edited row breaks verifyStaffAudit. Never put a credential, token or card detail in detail.
export type StaffAuditInput={workspaceId?:string;actor:string;action:string;before?:unknown;after?:unknown;reason?:string};
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
export const auditHash=(prev:string,event:Record<string,unknown>)=>createHash('sha256').update(prev+'|'+canonical(event)).digest('hex');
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
export async function recordStaffAudit(service:any,input:StaffAuditInput){
 const events=service.entities.StaffAuditEvent;
 return chainLock(events,async()=>{
  const previous=chainHead((await events.list('-created_date',20).catch(()=>[]))||[]);
  const prev_hash=String(previous?.hash||'');
  const event={workspace_id:String(input.workspaceId||''),actor:String(input.actor||''),action:String(input.action||''),detail:JSON.stringify({before:input.before??null,after:input.after??null}),reason:String(input.reason||'').slice(0,1000),at:new Date().toISOString(),prev_hash};
  return events.create({...event,hash:auditHash(prev_hash,event)});
 });
}
// Walks the chain oldest first. Returns the first broken event, or ok.
export function verifyStaffAudit(events:Array<Record<string,any>>){
 let prev='';
 for(const row of events){
  const {workspace_id,actor,action,detail,reason,at,prev_hash}=row;
  if(prev_hash!==prev||auditHash(prev,{workspace_id,actor,action,detail,reason,at,prev_hash})!==row.hash)return {ok:false,brokenAt:row.id,checked:events.indexOf(row)};
  prev=row.hash;
 }
 return {ok:true,checked:events.length};
}
