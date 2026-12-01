import {revokePilotEmails,requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
const emailOf=value=>String(value||'').trim().toLowerCase();
const list=value=>Array.isArray(value)?value:value?.items||[];
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const body=await req.json(),service=base44.asServiceRole;
 const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Workspace not found.'},{status:404});
 const action=body.action||'list',email=emailOf(body.email),owner=emailOf(workspace.owner_email);
 let admins=[...new Set((workspace.admin_emails||[]).map(emailOf))].filter(e=>e!==owner);
 let members=[...new Set((workspace.member_emails||[]).map(emailOf))].filter(e=>e!==owner&&!admins.includes(e));
 if(action!=='list'){
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return Response.json({error:'Enter a valid email address.'},{status:400});
 const exists=email===owner||admins.includes(email)||members.includes(email);
 if(action==='invite'){
 if(!exists)return Response.json({error:'Add this user to the workspace first.'},{status:400});
 const registered=list(await service.entities.User.filter({email},undefined,1))[0];
 if(registered)return Response.json({notice:'This email already has an account. Ask them to sign in; their workspace access is ready.'});
 await base44.users.inviteUser(email,'user');
 return Response.json({notice:'Invitation sent. The recipient must register or sign in using this email.'});
 }
 if(action==='transfer'){
 if(email===owner)return Response.json({error:'This is already the primary admin.'},{status:400});
 await revokePilotEmails(base44,workspace.id,[owner]);
 const updated={owner_email:email,admin_emails:admins.filter(e=>e!==email),member_emails:members.filter(e=>e!==email)};
 await service.entities.Workspace.update(workspace.id,updated);
 return Response.json({workspace:{...workspace,...updated},notice:'Primary admin changed. The previous primary admin no longer has customer access unless separately assigned a role.'});
 }
 if(email===owner)return Response.json({error:'Transfer primary admin ownership before changing or removing this user.'},{status:400});
 if(!['add','update','remove'].includes(action))return Response.json({error:'Unsupported user action.'},{status:400});
 if(action==='add'&&exists)return Response.json({error:'This user already has workspace access. Change their role in the list.'},{status:409});
 if(action!=='add'&&!exists)return Response.json({error:'This user no longer has workspace access. Refresh the list.'},{status:404});
 if(action!=='remove'&&!['customer_admin','agent_user'].includes(body.role))return Response.json({error:'Choose a customer role.'},{status:400});
 admins=admins.filter(e=>e!==email);members=members.filter(e=>e!==email);
 if(action!=='remove')(body.role==='customer_admin'?admins:members).push(email);
 if(admins.length>20||members.length>100)return Response.json({error:'This workspace supports up to 20 additional admins and 100 agent users.'},{status:400});
 if(action==='remove')await revokePilotEmails(base44,workspace.id,[email]);
 const changes={admin_emails:admins,member_emails:members};
 await service.entities.Workspace.update(workspace.id,changes);
 return Response.json({workspace:{...workspace,...changes},notice:action==='remove'?'Workspace access removed.':'Workspace access saved. No invitation email has been sent.'});
 }
 const assignments=[{email:owner,role:'primary_admin'},...admins.map(email=>({email,role:'customer_admin'})),...members.map(email=>({email,role:'agent_user'}))];
 const accounts=list(await service.entities.User.filter({email:{$in:assignments.map(item=>item.email)}},undefined,200));
 const users=assignments.map(assignment=>{const account=accounts.find(item=>emailOf(item.email)===assignment.email);return {...assignment,name:account?.full_name||'',account_status:account?'Registered':'Not registered'};});
 return Response.json({users});
 }catch{return Response.json({error:'Users could not be managed. Please retry.'},{status:500});}
}
