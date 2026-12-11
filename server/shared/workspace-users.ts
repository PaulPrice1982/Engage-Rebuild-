// build5 users (11/12/2026): one set of rules for managing a customer's users, used by two endpoints.
//  - functions/manageWorkspaceUsers: Detent staff in the Command Centre (Team access). Unchanged powers.
//  - functions/manageTenantUsers: the customer's own admins in the portal (Users). Same actions except changing the
//    primary admin, which stays with Detent: the primary admin is the contractual and billing contact, and a customer
//    admin must not be able to take a business's account from its owner. Pilot share links stay staff-only too (they
//    are issued from the Command Centre and are not part of this module). Nothing here touches plans or billing.
// Customer admins act only on the workspace they are an admin of (the endpoint checks that before calling here), never
// raise anyone above their own role, never change someone ranked above them, and never remove, demote or deactivate the
// last active admin. Every change is written to the staff audit log with who did it (by: customer_admin or
// detent_staff), when, and the before and after; customer admins read their own part of it with action 'history'.
import {auditStaff,auditLabel} from './staff-governance.ts';
import {workspaceInvitationState,accountInvitationState,blocksState,inviteRowState,rowWorkspace,INVITATION_DAYS} from './invitations.ts';

export type UsersActor='detent_staff'|'customer_admin';
export const RANK:Record<string,number>={primary_admin:3,customer_admin:2,agent_user:1};
export const STAFF_ONLY_USER_ACTIONS=['transfer'];
// build5 fix U-2: resending is limited per email and per business, for customer admins and staff alike.
export const INVITE_COOLDOWN_MS=60_000,INVITES_PER_DAY=10;
export const USER_AUDIT_ACTIONS=['customer.user_added','customer.user_role_changed','customer.user_removed','customer.owner_transferred','customer.user_invited','customer.invitation_withdrawn','customer.user_deactivated','customer.user_reactivated'];
const emailOf=(value:any)=>String(value||'').trim().toLowerCase();
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const later=(a:any,b:any)=>(!a?b:!b?a:Date.parse(a)>=Date.parse(b)?a:b)||'';
const json=(body:any,status=200)=>Response.json(body,{status});
const VALID_EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// The customer role an email holds in a workspace, or null.
export function customerRoleFor(workspace:any,email:any){
 const clean=emailOf(email);if(!clean)return null;
 if(clean===emailOf(workspace?.owner_email))return 'primary_admin';
 if((workspace?.admin_emails||[]).some((item:any)=>emailOf(item)===clean))return 'customer_admin';
 if((workspace?.member_emails||[]).some((item:any)=>emailOf(item)===clean))return 'agent_user';
 return null;
}
// The account rows behind the users (last sign-in, deactivated, invited). The real store reads AuthAccount; a store
// without it falls back to the public User view, which has no sign-in history.
async function accountsFor(service:any,emails:string[]){
 if(!emails.length)return [];
 const raw=service.entities.AuthAccount;
 if(typeof raw?.filter==='function')return rows(await raw.filter({email:{$in:emails}},undefined,200));
 return rows(await service.entities.User.filter({email:{$in:emails}},undefined,200));
}
// Every invitation link sent to these emails (all businesses). A store without AuthChallenge (a narrow test double) has none.
async function inviteRowsFor(service:any,emails:string[]){
 const links=service.entities.AuthChallenge;
 if(!emails.length||typeof links?.filter!=='function')return [];
 return rows(await links.filter({email:{$in:emails},purpose:'invite'},undefined,500)).filter((row:any)=>row&&row.purpose==='invite');
}
const rowsOf=(all:any[],email:string)=>all.filter((row:any)=>emailOf(row.email)===email);
function accountStatus(account:any,state:string){
 if(!account)return 'Not registered';
 if(account.disabled)return 'Deactivated';
 if(state==='pending')return 'Invited';
 if(state==='expired')return 'Invitation expired';
 if(state==='withdrawn')return 'Invitation withdrawn';
 return account.verified===false?'Not registered':'Registered';
}
const detailOf=(text:any)=>{try{return JSON.parse(String(text||'null'))||{};}catch{return {};}};

async function run(ctx:{base44:any,user:any,workspace:any,body:any,actor:UsersActor,revokePilotEmails:(b:any,w:string,e:string[])=>Promise<any>,randomSecret:()=>string}){
 const {base44,user,workspace,body,actor,revokePilotEmails,randomSecret}=ctx,service=base44.asServiceRole,customer=actor==='customer_admin';
 const action=String(body.action||'list'),email=emailOf(body.email),owner=emailOf(workspace.owner_email),me=emailOf(user?.email);
 let admins=[...new Set((workspace.admin_emails||[]).map(emailOf))].filter((e:any)=>e&&e!==owner) as string[];
 let members=[...new Set((workspace.member_emails||[]).map(emailOf))].filter((e:any)=>e&&e!==owner&&!admins.includes(e)) as string[];
 const roleOf=(value:string)=>value&&value===owner?'primary_admin':admins.includes(value)?'customer_admin':members.includes(value)?'agent_user':null;
 const myRole=customer?roleOf(me):null;
 if(customer&&!(myRole==='primary_admin'||myRole==='customer_admin'))return json({error:'You do not have access to this.'},403);
 const audit=(name:string,before:any,after:any,reason='')=>auditStaff(service,user,{workspaceId:workspace.id,action:name,before,after,reason,by:actor});
 const now=()=>new Date().toISOString();

 if(action==='history'){
  const events=service.entities.StaffAuditEvent;
  if(typeof events?.filter!=='function')return json({items:[]});
  const found=rows(await events.filter({workspace_id:workspace.id,action:{$in:USER_AUDIT_ACTIONS}},{sort:'-created_date',limit:100}));
  const items=found.map((event:any)=>{
   const detail=detailOf(event.detail),by=detail.by==='customer_admin'?'customer_admin':'detent_staff';
   // Customers see who in their own business acted; a Detent staff member shows as Detent, and staff reasons stay internal.
   return {id:event.id,at:event.at||event.created_date,action:event.action,label:auditLabel(event.action),by,
    actor:customer&&by==='detent_staff'?'Detent staff':event.actor,before:detail.before??null,after:detail.after??null,reason:customer&&by==='detent_staff'?'':event.reason||''};
  }).sort((a:any,b:any)=>String(b.at).localeCompare(String(a.at)));
  return json({items});
 }

 if(action==='list'){
  const assignments=[...(owner?[{email:owner,role:'primary_admin'}]:[]),...admins.map(email=>({email,role:'customer_admin'})),...members.map(email=>({email,role:'agent_user'}))];
  const accounts=await accountsFor(service,assignments.map(item=>item.email)),links=await inviteRowsFor(service,assignments.map(item=>item.email));
  const grants=rows(await Promise.resolve(service.entities.PilotGrant?.filter?.({workspace_id:workspace.id},undefined,150)).catch(()=>[])||[]);
  const users=assignments.map(assignment=>{
   const account=accounts.find((item:any)=>emailOf(item.email)===assignment.email);
   const pilot=grants.filter((grant:any)=>emailOf(grant.email)===assignment.email).reduce((at:any,grant:any)=>later(at,grant.last_login_at),'');
   const mine=rowsOf(links,assignment.email),invitation=workspaceInvitationState(account,mine,workspace.id);
   const open=mine.filter((row:any)=>rowWorkspace(row,account)===workspace.id&&inviteRowState(row)==='open').map((row:any)=>Date.parse(row.expires_at)).filter(Number.isFinite);
   const expires=open.length?Math.max(...open):(invitation==='pending'&&!mine.length?Date.parse(account?.invite_expires_at||''):NaN);
   return {...assignment,name:account?.full_name||'',account_status:accountStatus(account,invitation),last_login_at:later(account?.last_login_at||'',pilot),deactivated:!!account?.disabled,
    invitation,invitation_expires_at:invitation==='pending'&&Number.isFinite(expires)?new Date(expires).toISOString():'',you:customer&&assignment.email===me};
  });
  return json({users,actor,my_role:myRole,invitation_days:INVITATION_DAYS,can_transfer:!customer});
 }

 if(customer&&STAFF_ONLY_USER_ACTIONS.includes(action))return json({error:'Only Detent can change the primary admin. Raise a support request if this needs to change.'},403);
 if(!VALID_EMAIL.test(email)||email.length>254)return json({error:'Enter a valid email address.'},400);
 const exists=!!roleOf(email),target=roleOf(email);
 if(customer&&target&&RANK[target]>RANK[myRole!])return json({error:'You cannot change a user whose role is higher than yours.'},403);
 if(customer&&body.role&&RANK[String(body.role)]!==undefined&&RANK[String(body.role)]>RANK[myRole!])return json({error:'You cannot give anyone a role higher than your own.'},403);
 // The admins left once this change is made: the primary admin and the customer admins whose accounts are not
 // deactivated. A change that would leave none is refused, whoever makes it.
 const lastAdmin=async(leaving:string)=>{
  const remaining=[owner,...admins].filter(e=>e&&e!==leaving);
  if(!remaining.length)return true;
  const accounts=await accountsFor(service,remaining);
  return !remaining.some(e=>!accounts.find((a:any)=>emailOf(a.email)===e)?.disabled);
 };
 const LAST_ADMIN='This is the last active admin for this workspace. Make someone else an admin first.';

 if(action==='invite'){
  if(!exists)return json({error:'Add this user to the workspace first.'},400);
  const registered=(await accountsFor(service,[email]))[0];
  if(registered?.disabled)return json({error:'This user is deactivated. Reactivate them before sending an invitation.'},409);
  // An invited account that never finished registering can be sent a fresh invitation (the old link stops working).
  if(registered&&!(registered.invited&&registered.verified===false))return json({notice:'This email already has an account. Ask them to sign in; their workspace access is ready.'});
  const mine=(await inviteRowsFor(service,[email])).filter((row:any)=>rowWorkspace(row,registered)===workspace.id),sent=mine.map((row:any)=>Date.parse(row.sent_at||row.created_date||'')).filter(Number.isFinite),at=Date.now();
  if(sent.some((t:number)=>at-t<INVITE_COOLDOWN_MS))return json({error:'An invitation was sent to this address less than a minute ago. Wait a minute before sending another.'},429);
  if(sent.filter((t:number)=>at-t<86_400_000).length>=INVITES_PER_DAY)return json({error:'This address has been sent '+INVITES_PER_DAY+' invitations from this workspace in the last 24 hours. Try again tomorrow.'},429);
  const stateBefore=registered?workspaceInvitationState(registered,mine,workspace.id):'none';
  const result=await base44.users.inviteUser(email,'user',{workspaceId:workspace.id,invitedBy:me,businessName:workspace.business_name});
  const before=registered?{email,invitation:stateBefore}:null;
  // build5 fix U-4: "resent" is judged for this business only. A first invitation from this business is not a resend,
  // even when another business has already invited the same person (whose link keeps working).
  const resent=stateBefore!=='none';
  await audit('customer.user_invited',resent?before:null,{email,resent,invitation:'pending',expires_at:result?.expires_at||''});
  return json({notice:(resent?'Invitation sent again. The earlier invitation link no longer works.':'Invitation sent. The recipient follows the link in the email to set their password, then signs in with this email.')+' The link lasts '+INVITATION_DAYS+' days.'});
 }

 if(action==='withdraw'){
  if(!exists)return json({error:'This user no longer has workspace access. Refresh the list.'},404);
  const account=(await accountsFor(service,[email]))[0],all=await inviteRowsFor(service,[email]),state=workspaceInvitationState(account,all,workspace.id);
  if(state==='none')return json({error:'There is no open invitation for this user.'},400);
  if(state==='withdrawn')return json({notice:'This invitation was already withdrawn.'});
  const links=service.entities.AuthChallenge;
  if(!account?.id||typeof links?.update!=='function')return json({error:'This invitation cannot be withdrawn here. Remove their access instead.'},400);
  // build5 fix U-1: only this business's links are withdrawn. An invitation from another business stays open, and the
  // account itself is not marked, so that business's invitation keeps working.
  const at=now(),after:any[]=[];
  for(const row of all){if(rowWorkspace(row,account)===workspace.id&&!row.used_at&&!row.withdrawn_at){await links.update(row.id,{withdrawn_at:at});after.push({...row,withdrawn_at:at});}else after.push(row);}
  if(!all.length)await service.entities.AuthAccount.update(account.id,{invite_withdrawn_at:at,invite_withdrawn_by:me});// an invitation sent before links carried a business
  // With no business's invitation left open, any half-finished sign-up (email code, reset link) is cleared too.
  if(blocksState(accountInvitationState({...account,invite_withdrawn_at:all.length?account.invite_withdrawn_at:at},after)))for(const purpose of ['reset','verify'])for(const row of rows(await links.filter({email,purpose},undefined,100)))await links.delete(row.id);
  await audit('customer.invitation_withdrawn',{email,invitation:state},{email,invitation:'withdrawn'},String(body.reason||'').trim().slice(0,1000));
  return json({notice:'Invitation withdrawn. The link in the email no longer works. They are still listed: remove their access as well if they should not join.'});
 }

 if(action==='deactivate'||action==='reactivate'){
  if(!exists)return json({error:'This user no longer has workspace access. Refresh the list.'},404);
  const account=(await accountsFor(service,[email]))[0];
  if(!account?.id||typeof service.entities.AuthAccount?.update!=='function')return json({error:'This person has no account yet. Remove their access instead.'},400);
  if(account.role==='admin')return json({error:'Detent staff accounts are managed in Admin access.'},400);
  if(action==='deactivate'){
   if(email===owner)return json({error:customer?'The primary admin cannot be deactivated here. Raise a support request if this needs to change.':'Transfer primary admin ownership before deactivating this user.'},400);
   if(customer&&email===me)return json({error:'You cannot deactivate your own account. Ask another admin.'},400);
   if(account.disabled)return json({notice:'This user is already deactivated.'});
   if(target==='customer_admin'&&await lastAdmin(email))return json({error:LAST_ADMIN},409);
   const reason=String(body.reason||'').trim().slice(0,1000);
   // An account is shared by every customer it belongs to, so it is only deactivated when this is its only customer.
   const others=[...rows(await service.entities.Workspace.filter({owner_email:email},undefined,20)),...rows(await service.entities.Workspace.filter({admin_emails:{$in:[email]}},undefined,20)),...rows(await service.entities.Workspace.filter({member_emails:{$in:[email]}},undefined,20))]
    .filter((ws:any)=>ws.id!==workspace.id&&!['archived','deleted'].includes(ws.customer_state||'active'));
   if(others.length)return json({error:customer?'This person also uses Detent Engage for another business. Remove their access here instead, so their other access is kept.':'This person also has access to '+others[0].business_name+'. Remove their access here instead, so their other access is kept.'},409);
   await service.entities.AuthAccount.update(account.id,{disabled:true,session_version:randomSecret(),deactivated_at:now(),deactivated_by:me,deactivated_by_type:actor,deactivated_workspace_id:workspace.id});
   await revokePilotEmails(base44,workspace.id,[email]);
   await audit('customer.user_deactivated',{email,active:true},{email,active:false},reason);
   return json({notice:'User deactivated. They are signed out and cannot sign in until reactivated. Their access and history are kept.'});
  }
  if(!account.disabled)return json({notice:'This user is already active.'});
  // A customer admin can undo only a deactivation made by their own business's admins; one made by Detent stays with Detent.
  if(customer&&!(account.deactivated_by_type==='customer_admin'&&account.deactivated_workspace_id===workspace.id))return json({error:'This user was deactivated by Detent. Raise a support request to have them reactivated.'},403);
  await service.entities.AuthAccount.update(account.id,{disabled:false,failures:0,locked_until:'',reactivated_at:now(),reactivated_by:me,reactivated_by_type:actor});
  await audit('customer.user_reactivated',{email,active:false},{email,active:true},String(body.reason||'').trim().slice(0,1000));
  return json({notice:customer?'User reactivated. They can sign in again.':'User reactivated. They can sign in again. Reissue pilot access if they used it.'});
 }

 if(action==='transfer'){
  if(email===owner)return json({error:'This is already the primary admin.'},400);
  await revokePilotEmails(base44,workspace.id,[owner]);
  const updated={owner_email:email,admin_emails:admins.filter(e=>e!==email),member_emails:members.filter(e=>e!==email)};
  await service.entities.Workspace.update(workspace.id,updated);
  await audit('customer.owner_transferred',{owner_email:owner},{owner_email:email});
  return json({workspace:{...workspace,...updated},notice:'Primary admin changed. The previous primary admin no longer has customer access unless separately assigned a role.'});
 }

 if(email===owner)return json({error:customer?'The primary admin cannot be changed or removed here. Raise a support request if this needs to change.':'Transfer primary admin ownership before changing or removing this user.'},400);
 if(!['add','update','remove'].includes(action))return json({error:'Unsupported user action.'},400);
 if(action==='add'&&exists)return json({error:'This user already has workspace access. Change their role in the list.'},409);
 if(action!=='add'&&!exists)return json({error:'This user no longer has workspace access. Refresh the list.'},404);
 if(action!=='remove'&&!['customer_admin','agent_user'].includes(body.role))return json({error:'Choose a customer role.'},400);
 const previousRole=roleOf(email);
 if(previousRole==='customer_admin'&&(action==='remove'||body.role!=='customer_admin')&&await lastAdmin(email))return json({error:LAST_ADMIN},409);
 if(action==='update'&&previousRole===body.role)return json({notice:'No change: this user already has that role.'});
 admins=admins.filter(e=>e!==email);members=members.filter(e=>e!==email);
 if(action!=='remove')(body.role==='customer_admin'?admins:members).push(email);
 if(admins.length>20||members.length>100)return json({error:'This workspace supports up to 20 additional admins and 100 agent users.'},400);
 if(action==='remove')await revokePilotEmails(base44,workspace.id,[email]);
 const changes={admin_emails:admins,member_emails:members};
 await service.entities.Workspace.update(workspace.id,changes);
 await audit(action==='add'?'customer.user_added':action==='remove'?'customer.user_removed':'customer.user_role_changed',previousRole?{email,role:previousRole}:null,action==='remove'?null:{email,role:body.role},String(body.reason||'').trim().slice(0,1000));
 // A customer admin gets back only the lists that changed, never the whole workspace record (which holds keys).
 return json({...(customer?{changes}:{workspace:{...workspace,...changes}}),notice:action==='remove'?'Workspace access removed.':'Workspace access saved. No invitation email has been sent.'});
}

// build5 fix U-3: every change runs under one lock per workspace and re-reads the workspace inside it, so two admins
// acting at once never write back a stale copy of the user lists (which could bring back a removed user), and the audit
// is written from the lists actually saved. The real store's atomic() holds across processes (inside a request that
// already holds the workspace transaction it runs at once); a store without it (a test double) is serialised here.
const localLocks=new Map<string,Promise<unknown>>();
function localLock<T>(key:string,work:()=>Promise<T>):Promise<T>{const prev=localLocks.get(key)||Promise.resolve();const next=prev.then(work,work);const tail=next.catch(()=>undefined);localLocks.set(key,tail);tail.then(()=>{if(localLocks.get(key)===tail)localLocks.delete(key);});return next;}
export async function workspaceUsers(ctx:{base44:any,user:any,workspace:any,body:any,actor:UsersActor,revokePilotEmails:(b:any,w:string,e:string[])=>Promise<any>,randomSecret:()=>string}){
 const action=String(ctx.body?.action||'list');
 if(action==='list'||action==='history')return run(ctx);
 const service=ctx.base44.asServiceRole,key='workspace-users:'+ctx.workspace.id;
 const work=async()=>{const fresh=await service.entities.Workspace.get(ctx.workspace.id).catch(()=>null);if(!fresh)return json({error:'Workspace not found.'},404);return run({...ctx,workspace:fresh});};
 return typeof service.atomic==='function'?service.atomic(key,work):localLock(key,work);
}
