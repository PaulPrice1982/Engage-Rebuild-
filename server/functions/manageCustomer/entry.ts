import {createClientFromRequest} from '../../runtime/client.ts';
import {randomSecret,requestUser} from '../../shared/pilot.ts';
import {requireStaffRole,auditStaff} from '../../shared/staff-governance.ts';
// v0.7: suspending needs a reason (at least 5 characters, as in Revenue Office); archiving is for platform owners;
// every lifecycle action is written to the staff audit log with its reason.
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const denied=requireStaffRole(user);if(denied)return denied;
 const body=await req.json(),service=base44.asServiceRole,workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Customer not found.'},{status:404});
 const state=workspace.customer_state||'active',action=body.action,stamp=new Date().toISOString(),reason=String(body.reason||'').trim().slice(0,1000);let changes,notice,audit;
 if(action==='suspend'&&state==='active'){
 if(reason.length<5)return Response.json({error:'Say why the customer is being suspended. The reason is recorded in the audit log.'},{status:400});
 audit='customer.suspended';
 changes={customer_state:'suspended',status:'paused',previous_agent_status:workspace.status==='active'?'active':'paused',access_version:randomSecret(),suspended_at:stamp,suspended_by:user.email,suspended_reason:reason};
 notice='Customer suspended. Customer access and the assistant are blocked.';}
 else if(action==='reactivate'&&state==='suspended'){
 audit='customer.reactivated';
 changes={customer_state:'active',status:workspace.previous_agent_status==='active'?'active':'paused'};
 notice='Customer reactivated. Reissue any pilot credentials; previous pilot sessions stay invalid.';}
 else if(['archive','delete'].includes(action)&&!['archived','deleted'].includes(state)){
 const ownerOnly=requireStaffRole(user,'owner');if(ownerOnly)return ownerOnly;
 audit='customer.archived';
 if(body.confirmName!==workspace.business_name)return Response.json({error:'Type the exact customer name to confirm archiving.'},{status:400});
 changes={customer_state:'archived',archived_at:stamp,purge_after:new Date(Date.now()+30*86400000).toISOString(),status:'paused',access_version:randomSecret(),embed_key:'kb_'+randomSecret().slice(0,32),archived_by:user.email};
 notice='Customer archived. Access is revoked. Customer data is scheduled for deletion in 30 days; restore before that date to cancel deletion.';}
 else if(action==='restore'&&['archived','deleted'].includes(state)){
 audit='customer.restored';
 changes={customer_state:'active',status:'paused',purge_after:'',archived_at:'',restored_at:stamp,restored_by:user.email};
 notice='Customer restored with its assistant paused. Review settings, issue new pilot credentials if needed and install the new embed code before activating.';}
 else return Response.json({error:'This action is not available for the customer’s current state.'},{status:409});
 const tracked=['customer_state','status','purge_after','suspended_reason'],before=Object.fromEntries(tracked.map(key=>[key,workspace[key]??null]));
 await service.entities.Workspace.update(workspace.id,changes);
 await auditStaff(service,user,{workspaceId:workspace.id,action:audit,before,after:Object.fromEntries(tracked.map(key=>[key,key in changes?changes[key]:workspace[key]??null])),reason});
 return Response.json({workspace:{...workspace,...changes},notice});
 }catch{return Response.json({error:'Customer could not be updated. Please retry.'},{status:500});}
}
