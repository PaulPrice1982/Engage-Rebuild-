// Detent staff: a customer's users, from the Command Centre (Team access). The rules live in shared/workspace-users.ts,
// shared with the customer admins' own endpoint (functions/manageTenantUsers); staff alone can change the primary admin.
import {revokePilotEmails,requestUser,randomSecret} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {requireStaffRole} from '../../shared/staff-governance.ts';
import {workspaceUsers} from '../../shared/workspace-users.ts';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const denied=requireStaffRole(user);if(denied)return denied;
 const body=await req.json(),service=base44.asServiceRole;
 const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Workspace not found.'},{status:404});
 return await workspaceUsers({base44,user,workspace,body,actor:'detent_staff',revokePilotEmails,randomSecret});
 }catch{return Response.json({error:'Users could not be managed. Please retry.'},{status:500});}
}
