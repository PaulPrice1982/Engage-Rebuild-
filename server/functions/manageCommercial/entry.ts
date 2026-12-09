import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {auditStaff,changedFields,requireStaffRole} from '../../shared/staff-governance.ts';
import {retentionMissing} from '../../runtime/retention.ts';
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),service=client.asServiceRole;
 if(body.action==='platformRequests'){if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});return Response.json({requests:await service.entities.CommercialRequest.filter({},'-created_date',200)});}
 const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});const ws=auth.workspace;
 if(body.action==='get')return Response.json({workspace:ws,requests:await service.entities.CommercialRequest.filter({workspace_id:ws.id},'-created_date',50),alerts:user.role==='admin'?await service.entities.UsageAlert.filter({workspace_id:ws.id},'-created_date',50):[],retentionOff:user.role==='admin'?retentionMissing():[],canClearHold:user.role==='admin'&&!requireStaffRole(user,'owner')});
 if(body.action==='request'){
  if(!['upgrade','credits'].includes(body.kind))return Response.json({error:'Choose an upgrade or credits.'},{status:400});
  const open=await service.entities.CommercialRequest.filter({workspace_id:ws.id,kind:body.kind,status:'new'},'id',1);if(open.length)return Response.json({item:open[0],existing:true});
  const item=await service.entities.CommercialRequest.create({workspace_id:ws.id,kind:body.kind,details:String(body.details||'').trim().slice(0,1500),status:'new',submitted_by:user.email});return Response.json({item});
 }
 if(user.role!=='admin')return Response.json({error:'Detent staff manage allowances and retention exceptions.'},{status:403});
 if(body.action==='requestStatus'){
  const item=await service.entities.CommercialRequest.get(String(body.id));if(item.workspace_id!==ws.id)return Response.json({error:'Request not found.'},{status:404});
  if(!['new','contacted','completed','closed'].includes(body.status))return Response.json({error:'Choose a valid status.'},{status:400});
  const updated=await service.entities.CommercialRequest.update(item.id,{status:body.status});
  await auditStaff(service,user,{workspaceId:ws.id,action:'customer.commercial_request_status',before:{request:item.id,kind:item.kind,status:item.status||'new'},after:{request:item.id,kind:item.kind,status:body.status}});
  return Response.json({item:updated});
 }
 if(body.action==='save'){
  const raw=body.settings||{},allowance=Number(raw.monthly_token_allowance||0),days=Number(raw.conversation_retention_days||30);
  if(!Number.isSafeInteger(allowance)||allowance<0||!Number.isInteger(days)||days<1||days>30)return Response.json({error:'Use a non-negative token allowance and retention between 1 and 30 days.'},{status:400});
  const changes:any={monthly_token_allowance:allowance,conversation_retention_days:days,retention_enabled:typeof raw.retention_enabled==='boolean'?raw.retention_enabled:ws.retention_enabled!==false,legal_hold:raw.legal_hold===true,legal_hold_reason:String(raw.legal_hold_reason||'').trim().slice(0,1000)};
  if(changes.legal_hold&&!changes.legal_hold_reason)return Response.json({error:'Record a reason for the legal hold.'},{status:400});
  // v0.7 fix-staff (review finding 11): lifting a legal hold lets the purge erase an archived customer, which is an
  // owner-only outcome, so only a platform owner can lift one, with a reason, and it is audited on its own.
  const lifting=ws.legal_hold===true&&changes.legal_hold===false,liftReason=String(raw.legal_hold_lift_reason||body.reason||'').trim().slice(0,1000);
  if(lifting){const denied=requireStaffRole(user,'owner');if(denied)return Response.json({error:'Only a platform owner can lift a legal hold. Ask a platform owner.'},{status:403});
   if(liftReason.length<5)return Response.json({error:'Say why the legal hold is being lifted.'},{status:400});changes.legal_hold_reason='';}
  for(const key of ['upgrade_url','credits_url']){const value=String(raw[key]||'').trim();if(value){try{const url=new URL(value);if(url.protocol!=='https:'||url.username||url.password)throw Error();}catch{return Response.json({error:'Checkout links must use HTTPS without credentials.'},{status:400});}}changes[key]=value;}
  if(raw.pre_agent_baseline){const baseline=raw.pre_agent_baseline,from=Date.parse(baseline.from),to=Date.parse(baseline.to);if(!Number.isFinite(from)||!Number.isFinite(to)||to<=from||to>Date.now())return Response.json({error:'Use a completed baseline period with a start before its end.'},{status:400});const result:any={from:new Date(from).toISOString(),to:new Date(to).toISOString(),source:String(baseline.source||'').trim().slice(0,500)};if(!result.source)return Response.json({error:'Record where the verified baseline figures came from.'},{status:400});for(const key of ['conversations','leads','bookings']){const value=Number(baseline[key]);if(!Number.isSafeInteger(value)||value<0)return Response.json({error:'Baseline counts must be non-negative whole numbers.'},{status:400});result[key]=value;}changes.pre_agent_baseline=result;}
  const workspace=await service.entities.Workspace.update(ws.id,changes);
  if(lifting)await auditStaff(service,user,{workspaceId:ws.id,action:'customer.legal_hold_lifted',before:{legal_hold:true,legal_hold_reason:ws.legal_hold_reason||''},after:{legal_hold:false},reason:liftReason});
  const diff=changedFields(ws,changes,Object.keys(changes));if(diff.changed.length)await auditStaff(service,user,{workspaceId:ws.id,action:'customer.usage_settings_saved',before:diff.before,after:diff.after,reason:changes.legal_hold?changes.legal_hold_reason:''});
  return Response.json({workspace});
 }
 return Response.json({error:'Unknown action.'},{status:400});
}catch{return Response.json({error:'Usage settings could not be updated.'},{status:500});}}
