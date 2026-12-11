// build5 users (11/12/2026): a customer's own admins manage their users from the portal (Settings, Users).
// Same rules as Detent staff (shared/workspace-users.ts) except changing the primary admin, which stays with Detent.
// Only the primary admin or a customer admin of the named workspace gets in: any other signed-in person, including an
// admin of a different customer, is refused with the same answer as a workspace that does not exist, so one customer
// cannot learn about another. Pilot share-link sessions and Detent staff accounts are refused (staff use Team access).
import {revokePilotEmails,requestUser,randomSecret} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {workspaceUsers,customerRoleFor} from '../../shared/workspace-users.ts';
const deny=(error:string,status=403)=>Response.json({error},{status});
export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return deny('Sign in.',401);
  if(user.pilot_workspace_id)return deny('Pilot access cannot manage users. Sign in with your own account.');
  if(user.role==='admin')return deny('Detent staff manage customer users from the Command Centre (Team access).');
  const body:any=await req.json().catch(()=>({})),service=base44.asServiceRole;
  const workspace=await service.entities.Workspace.get(String(body.workspaceId||'').slice(0,64)).catch(()=>null);
  const role=workspace?customerRoleFor(workspace,user.email):null;
  if(!workspace||(role!=='primary_admin'&&role!=='customer_admin'))return deny('You do not have access to this.');
  if(workspace.customer_state&&workspace.customer_state!=='active')return deny('This customer account is suspended or deleted. Contact Detent.');
  return await workspaceUsers({base44,user,workspace,body,actor:'customer_admin',revokePilotEmails,randomSecret});
 }catch{return Response.json({error:'Users could not be managed. Please retry.'},{status:500});}
}
