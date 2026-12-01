import {adminPrincipal,passwordHash} from './admin-auth.ts';
export {passwordHash};
export const asRows=value=>Array.isArray(value)?value:value?.items||[];
export const hex=bytes=>[...bytes].map(b=>b.toString(16).padStart(2,'0')).join('');
export const randomSecret=()=>hex(crypto.getRandomValues(new Uint8Array(32)));
export async function digest(value){return hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))));}
export function same(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;}
export async function pilotSettings(base44){return asRows(await base44.asServiceRole.entities.PilotSettings.filter({name:'pilot'},undefined,1))[0]||null;}
export function pilotRole(workspace,email){const clean=String(email||'').toLowerCase();if(workspace.owner_email?.toLowerCase()===clean||(workspace.admin_emails||[]).some(e=>String(e).toLowerCase()===clean))return 'customer_admin';if((workspace.member_emails||[]).some(e=>String(e).toLowerCase()===clean))return 'agent_user';return null;}
export async function pilotPrincipal(base44,token){
 if(!/^[a-f0-9]{64}$/.test(String(token||'')))return null;
 const service=base44.asServiceRole,settings=await pilotSettings(base44);
 if(!settings?.enabled)return null;
 const session=asRows(await service.entities.PilotSession.filter({token_digest:await digest(token)},undefined,1))[0];
 if(!session||Date.parse(session.expires_at)<=Date.now()||!Number.isFinite(Date.parse(session.expires_at))||session.version!==settings.version)return null;
 const grant=await service.entities.PilotGrant.get(session.grant_id).catch(()=>null);
 if(!grant||grant.revoked||grant.version!==settings.version||grant.session_version!==session.session_version||!Number.isFinite(Date.parse(grant.expires_at))||Date.parse(grant.expires_at)<=Date.now())return null;
 const workspace=await service.entities.Workspace.get(grant.workspace_id).catch(()=>null),role=workspace&&pilotRole(workspace,grant.email);
 if(!workspace||(workspace.customer_state&&workspace.customer_state!=='active')||(grant.workspace_version||'')!==(workspace.access_version||'')||!role)return null;
 return {id:'pilot:'+grant.id,email:grant.email,full_name:grant.email,role:'user',pilot_workspace_id:workspace.id,pilot_role:role,pilot_session_id:session.id,pilot_expires_at:session.expires_at};
}
export async function requestUser(base44,req,providedToken=undefined){
 let adminToken=req.headers.get('x-detent-admin');
 if(!adminToken&&req.method!=='GET'){try{const copy=req.clone();adminToken=(req.headers.get('content-type')||'').includes('multipart/form-data')?(await copy.formData()).get('_adminSession'):(await copy.json())._adminSession;}catch{}}
 if(adminToken)return adminPrincipal(base44,String(adminToken));
 const header=req.headers.get('x-detent-pilot');
 let token=providedToken||header;
 if(!token&&req.method!=='GET'){try{const copy=req.clone();token=(req.headers.get('content-type')||'').includes('multipart/form-data')?(await copy.formData()).get('_pilotSession'):(await copy.json())._pilotSession;}catch{}}
 if(token)return pilotPrincipal(base44,String(token));
 return base44.auth.me().catch(()=>null);
}

export async function revokePilotEmails(base44,workspaceId,emails){
 if(!emails.length)return;
 const grants=asRows(await base44.asServiceRole.entities.PilotGrant.filter({workspace_id:workspaceId,email:{$in:emails}},undefined,150));
 for(const grant of grants)await base44.asServiceRole.entities.PilotGrant.update(grant.id,{revoked:true,session_version:randomSecret()});
}