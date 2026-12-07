// v0.7 handoff stream: console access for the workspace's team. authorizeWorkspace admits the owner, admins and Detent
// staff; live conversations are also answered by members (agent users), so they are admitted here too.
import {authorizeWorkspace} from './access.ts';
import {requestUser} from './pilot.ts';
import {recordStaffAudit} from './staff-audit.ts';
import {entities} from '../runtime/store.ts';
import {fail} from '../runtime/errors.ts';
export async function teamContext(client:any,req:Request,workspaceId:any,{members=false}:{members?:boolean}={}){
 const user=await requestUser(client,req);if(!user)fail(401,'Sign in to continue.');
 const auth=await authorizeWorkspace(client,user,workspaceId);
 if(!auth.error)return {user,workspace:auth.workspace,staff:user.role==='admin',admin:true};
 // v0.7 security review: a pilot session stays pinned to its own workspace on the members path too.
 if(members&&auth.status===403&&(!user.pilot_workspace_id||user.pilot_workspace_id===String(workspaceId))){
  const workspace=await client.asServiceRole.entities.Workspace.get(String(workspaceId)).catch(()=>null);
  const email=String(user.email||'').toLowerCase();
  if(workspace&&(!workspace.customer_state||workspace.customer_state==='active')&&(workspace.member_emails||[]).map((v:any)=>String(v).toLowerCase()).includes(email))return {user,workspace,staff:false,admin:false};
 }
 fail(auth.status||403,auth.error||'Forbidden');
}
// Every settings change made from these pages is recorded in the staff audit log (credentials are never part of it).
export const audit=(user:any,workspaceId:string,action:string,before:any,after:any,reason='')=>recordStaffAudit({entities:entities(String(user?.email||'system'))},{workspaceId,actor:String(user?.email||''),action,before,after,reason}).catch(()=>{console.warn(JSON.stringify({event:'staff_audit_failed',action}));});
