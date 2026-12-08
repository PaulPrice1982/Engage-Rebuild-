// v0.7 staff console: the staff audit log (Command Centre, Governance, Audit log, and each customer's Audit page).
// Detent staff only. Read-only: the log is written by the staff actions themselves (shared/staff-audit.ts).
//
// Actions:
//  list    events newest first, filtered by customer, actor, action and date (from and to are YYYY-MM-DD, UK time is
//          not applied: the dates are whole UTC days)
//  verify  walks the whole hash chain oldest first and reports the first event that does not match
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {verifyStaffAudit,readAnchors,checkAnchors,anchorFile,auditKey,auditOrder} from '../../shared/staff-audit.ts';
import {requireStaffRole,AUDIT_ACTION_LABELS,auditLabel,chainOrder} from '../../shared/staff-governance.ts';
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const DAY=/^\d{4}-\d{2}-\d{2}$/;
export function auditFilter(body:any){
 const filter:any={};
 if(body.workspaceId)filter.workspace_id=String(body.workspaceId).slice(0,64);
 const actor=String(body.actor||'').trim().toLowerCase().slice(0,254);if(actor)filter.actor={$regex:actor};
 const action=String(body.actionName||'').trim().slice(0,80);if(action)filter.action=action.endsWith('.')?{$regex:action}:action;
 const at:any={};
 if(body.from){if(!DAY.test(String(body.from)))throw Object.assign(new Error('Use a valid start date.'),{status:400});at.$gte=String(body.from)+'T00:00:00.000Z';}
 if(body.to){if(!DAY.test(String(body.to)))throw Object.assign(new Error('Use a valid end date.'),{status:400});at.$lte=String(body.to)+'T23:59:59.999Z';}
 if(at.$gte&&at.$lte&&at.$gte>at.$lte)throw Object.assign(new Error('The start date must be on or before the end date.'),{status:400});
 if(Object.keys(at).length)filter.at=at;
 return filter;
}
const detail=(text:any)=>{try{return JSON.parse(String(text||'null'));}catch{return null;}};
export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  const denied=requireStaffRole(user);if(denied)return denied;
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole;
  if(body.action==='verify'){
   const events:any[]=[];
   for(let skip=0;skip<200_000;skip+=1000){const page=rows(await service.entities.StaffAuditEvent.filter({},{sort:'created_date',limit:1000,skip}));events.push(...page);if(page.length<1000)break;}
   const ordered=chainOrder(events),result=verifyStaffAudit(ordered);
   // v0.7 fix-staff (review finding 13): the chain is also checked against the checkpoints written outside the database.
   const anchors=await readAnchors().catch(()=>null),anchorCheck=anchors?checkAnchors(ordered,anchors):{ok:false,checked:0,unreadable:true};
   return Response.json({...result,ok:result.ok&&anchorCheck.ok,chain_ok:result.ok,anchors:{...anchorCheck,configured:!!anchorFile()},keyed:!!auditKey(),verified_at:new Date().toISOString(),brokenEvent:result.ok?null:events.find(event=>event.id===result.brokenAt)||null});
  }
  if(body.action!=='list')return Response.json({error:'Unknown action.'},{status:400});
  const limit=Math.min(200,Math.max(1,Math.floor(Number(body.limit))||50)),skip=Math.max(0,Math.floor(Number(body.skip))||0);
  // Newest first by event time, ties in chain order (two actions in the same millisecond keep their real order).
  const items=auditOrder(rows(await service.entities.StaffAuditEvent.filter(auditFilter(body),{sort:'-created_date',limit:limit+1,skip})));
  const ids=[...new Set(items.map((item:any)=>item.workspace_id).filter(Boolean))];
  const names=new Map(ids.length?rows(await service.entities.Workspace.filter({id:{$in:ids}},'-created_date',ids.length)).map((ws:any)=>[ws.id,ws.business_name]):[]);
  return Response.json({items:items.slice(0,limit).map((item:any)=>({id:item.id,at:item.at||item.created_date,workspace_id:item.workspace_id||'',customer:names.get(item.workspace_id)||'',actor:item.actor,action:item.action,label:auditLabel(item.action),reason:item.reason||'',detail:detail(item.detail),hash:String(item.hash||'').slice(0,12)})),
   more:items.length>limit,actions:Object.entries(AUDIT_ACTION_LABELS).map(([value,label])=>({value,label}))});
 }catch(error){
  const status=(error as any)?.status===400?400:500;
  return Response.json({error:status===400?(error as Error).message:'The audit log could not be loaded. Please try again.'},{status});
 }
}
