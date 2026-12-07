import {revokePilotEmails,requestUser,randomSecret} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {requireStaffRole,auditStaff} from '../../shared/staff-governance.ts';
const emailOf=value=>String(value||'').trim().toLowerCase();
const list=value=>Array.isArray(value)?value:value?.items||[];
// v0.7: the account rows behind the users (last sign-in, deactivated, invited). The real store reads AuthAccount;
// a store without it falls back to the public User view, which has no sign-in history.
async function accountsFor(service,emails){
 if(!emails.length)return [];
 const raw=service.entities.AuthAccount;
 if(typeof raw?.filter==='function')return list(await raw.filter({email:{$in:emails}},undefined,200));
 return list(await service.entities.User.filter({email:{$in:emails}},undefined,200));
}
const later=(a,b)=>(!a?b:!b?a:Date.parse(a)>=Date.parse(b)?a:b)||'';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const denied=requireStaffRole(user);if(denied)return denied;
 const body=await req.json(),service=base44.asServiceRole;
 const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Workspace not found.'},{status:404});
 const action=body.action||'list',email=emailOf(body.email),owner=emailOf(workspace.owner_email);
 let admins=[...new Set((workspace.admin_emails||[]).map(emailOf))].filter(e=>e!==owner);
 let members=[...new Set((workspace.member_emails||[]).map(emailOf))].filter(e=>e!==owner&&!admins.includes(e));
 const roleOf=value=>value===owner?'primary_admin':admins.includes(value)?'customer_admin':members.includes(value)?'agent_user':null;
 const audit=(name,before,after,reason='')=>auditStaff(service,user,{workspaceId:workspace.id,action:name,before,after,reason});
 if(action!=='list'){
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return Response.json({error:'Enter a valid email address.'},{status:400});
 const exists=email===owner||admins.includes(email)||members.includes(email);
 if(action==='invite'){
 if(!exists)return Response.json({error:'Add this user to the workspace first.'},{status:400});
 const registered=(await accountsFor(service,[email]))[0];
 if(registered?.disabled)return Response.json({error:'This user is deactivated. Reactivate them before sending an invitation.'},{status:409});
 // An invited account that never finished registering can be sent a fresh invitation (the old link stops working).
 if(registered&&!(registered.invited&&registered.verified===false))return Response.json({notice:'This email already has an account. Ask them to sign in; their workspace access is ready.'});
 await base44.users.inviteUser(email,'user');
 await audit('customer.user_invited',null,{email,resent:!!registered});
 return Response.json({notice:registered?'Invitation sent again. The earlier invitation link no longer works.':'Invitation sent. The recipient follows the link in the email to set their password, then signs in with this email.'});
 }
 if(action==='deactivate'||action==='reactivate'){
 if(!exists)return Response.json({error:'This user no longer has workspace access. Refresh the list.'},{status:404});
 const account=(await accountsFor(service,[email]))[0];
 if(!account?.id||typeof service.entities.AuthAccount?.update!=='function')return Response.json({error:'This person has no account yet. Remove their access instead.'},{status:400});
 if(account.role==='admin')return Response.json({error:'Detent staff accounts are managed in Admin access.'},{status:400});
 if(action==='deactivate'){
 if(email===owner)return Response.json({error:'Transfer primary admin ownership before deactivating this user.'},{status:400});
 if(account.disabled)return Response.json({notice:'This user is already deactivated.'});
 const reason=String(body.reason||'').trim().slice(0,1000);
 // An account is shared by every customer it belongs to, so it is only deactivated when this is its only customer.
 const others=[...list(await service.entities.Workspace.filter({owner_email:email},undefined,20)),...list(await service.entities.Workspace.filter({admin_emails:{$in:[email]}},undefined,20)),...list(await service.entities.Workspace.filter({member_emails:{$in:[email]}},undefined,20))]
  .filter(ws=>ws.id!==workspace.id&&!['archived','deleted'].includes(ws.customer_state||'active'));
 if(others.length)return Response.json({error:'This person also has access to '+others[0].business_name+'. Remove their access here instead, so their other access is kept.'},{status:409});
 await service.entities.AuthAccount.update(account.id,{disabled:true,session_version:randomSecret(),deactivated_at:new Date().toISOString(),deactivated_by:user.email,deactivated_workspace_id:workspace.id});
 await revokePilotEmails(base44,workspace.id,[email]);
 await audit('customer.user_deactivated',{email,active:true},{email,active:false},reason);
 return Response.json({notice:'User deactivated. They are signed out and cannot sign in until reactivated. Their access and history are kept.'});
 }
 if(!account.disabled)return Response.json({notice:'This user is already active.'});
 await service.entities.AuthAccount.update(account.id,{disabled:false,failures:0,locked_until:'',reactivated_at:new Date().toISOString(),reactivated_by:user.email});
 await audit('customer.user_reactivated',{email,active:false},{email,active:true});
 return Response.json({notice:'User reactivated. They can sign in again. Reissue pilot access if they used it.'});
 }
 if(action==='transfer'){
 if(email===owner)return Response.json({error:'This is already the primary admin.'},{status:400});
 await revokePilotEmails(base44,workspace.id,[owner]);
 const updated={owner_email:email,admin_emails:admins.filter(e=>e!==email),member_emails:members.filter(e=>e!==email)};
 await service.entities.Workspace.update(workspace.id,updated);
 await audit('customer.owner_transferred',{owner_email:owner},{owner_email:email});
 return Response.json({workspace:{...workspace,...updated},notice:'Primary admin changed. The previous primary admin no longer has customer access unless separately assigned a role.'});
 }
 if(email===owner)return Response.json({error:'Transfer primary admin ownership before changing or removing this user.'},{status:400});
 if(!['add','update','remove'].includes(action))return Response.json({error:'Unsupported user action.'},{status:400});
 if(action==='add'&&exists)return Response.json({error:'This user already has workspace access. Change their role in the list.'},{status:409});
 if(action!=='add'&&!exists)return Response.json({error:'This user no longer has workspace access. Refresh the list.'},{status:404});
 if(action!=='remove'&&!['customer_admin','agent_user'].includes(body.role))return Response.json({error:'Choose a customer role.'},{status:400});
 const previousRole=roleOf(email);
 admins=admins.filter(e=>e!==email);members=members.filter(e=>e!==email);
 if(action!=='remove')(body.role==='customer_admin'?admins:members).push(email);
 if(admins.length>20||members.length>100)return Response.json({error:'This workspace supports up to 20 additional admins and 100 agent users.'},{status:400});
 if(action==='remove')await revokePilotEmails(base44,workspace.id,[email]);
 const changes={admin_emails:admins,member_emails:members};
 await service.entities.Workspace.update(workspace.id,changes);
 await audit(action==='add'?'customer.user_added':action==='remove'?'customer.user_removed':'customer.user_role_changed',previousRole?{email,role:previousRole}:null,action==='remove'?null:{email,role:body.role});
 return Response.json({workspace:{...workspace,...changes},notice:action==='remove'?'Workspace access removed.':'Workspace access saved. No invitation email has been sent.'});
 }
 const assignments=[{email:owner,role:'primary_admin'},...admins.map(email=>({email,role:'customer_admin'})),...members.map(email=>({email,role:'agent_user'}))];
 const accounts=await accountsFor(service,assignments.map(item=>item.email));
 const grants=list(await Promise.resolve(service.entities.PilotGrant?.filter?.({workspace_id:workspace.id},undefined,150)).catch(()=>[])||[]);
 const users=assignments.map(assignment=>{
  const account=accounts.find(item=>emailOf(item.email)===assignment.email);
  const pilot=grants.filter(grant=>emailOf(grant.email)===assignment.email).reduce((at,grant)=>later(at,grant.last_login_at),'');
  const status=!account?'Not registered':account.disabled?'Deactivated':account.invited&&account.verified===false?'Invited':'Registered';
  return {...assignment,name:account?.full_name||'',account_status:status,last_login_at:later(account?.last_login_at||'',pilot),deactivated:!!account?.disabled};
 });
 return Response.json({users});
 }catch{return Response.json({error:'Users could not be managed. Please retry.'},{status:500});}
}
