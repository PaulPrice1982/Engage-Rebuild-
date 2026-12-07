import {createHash} from 'node:crypto';
// Staff audit log (v0.7). One shared writer for every Detent staff or customer-admin change that matters
// commercially or operationally: kill switch, plan and price changes, company record edits, user access,
// lifecycle actions. Events are hash-chained (each hash covers the previous hash and this event), so a
// removed or edited row breaks verifyStaffAudit. Never put a credential, token or card detail in detail.
export type StaffAuditInput={workspaceId?:string;actor:string;action:string;before?:unknown;after?:unknown;reason?:string};
const canonical=(value:unknown):string=>JSON.stringify(value,(_key,item)=>item&&typeof item==='object'&&!Array.isArray(item)?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
export const auditHash=(prev:string,event:Record<string,unknown>)=>createHash('sha256').update(prev+'|'+canonical(event)).digest('hex');
export async function recordStaffAudit(service:any,input:StaffAuditInput){
 const previous=(await service.entities.StaffAuditEvent.list('-created_date',1).catch(()=>[]))?.[0];
 const prev_hash=String(previous?.hash||'');
 const event={workspace_id:String(input.workspaceId||''),actor:String(input.actor||''),action:String(input.action||''),detail:JSON.stringify({before:input.before??null,after:input.after??null}),reason:String(input.reason||'').slice(0,1000),at:new Date().toISOString(),prev_hash};
 return service.entities.StaffAuditEvent.create({...event,hash:auditHash(prev_hash,event)});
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
