import {storedStaffRole} from './staff-governance.ts';
export const rows=value=>Array.isArray(value)?value:value?.items||[];
export const secret=()=>[...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');
const hex=value=>[...new Uint8Array(value)].map(n=>n.toString(16).padStart(2,'0')).join('');
export async function tokenHash(value){return hex(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));}
// Shared password KDF for issued admin and pilot credentials. The hosted runtime rejects PBKDF2 iteration counts above 100000, so this is the strongest cost it accepts.
export const passwordHashIterations=100000;
export async function passwordHash(password,salt){
 const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
 return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:new TextEncoder().encode(salt),iterations:passwordHashIterations},key,256));
}
export function equalHash(a,b){if(typeof a!=='string'||typeof b!=='string'||a.length!==b.length)return false;let n=0;for(let i=0;i<a.length;i++)n|=a.charCodeAt(i)^b.charCodeAt(i);return n===0;}
export function activeCredential(credential){
 return credential?.scope==='detent_admin'&&credential?.revoked===false&&Number.isFinite(Date.parse(credential.expires_at))&&Date.parse(credential.expires_at)>Date.now();
}
export async function adminPrincipal(base44,token){
 if(!/^[a-f0-9]{64}$/.test(String(token||'')))return null;
 const service=base44.asServiceRole;
 const session=rows(await service.entities.AdminSession.filter({token_digest:await tokenHash(token)},undefined,1))[0];
 if(!session||!Number.isFinite(Date.parse(session.expires_at))||Date.parse(session.expires_at)<=Date.now())return null;
 const credential=await service.entities.AdminCredential.get(session.credential_id).catch(()=>null);
 if(!activeCredential(credential)||credential.session_version!==session.session_version)return null;
 return {id:'detent-admin:'+credential.id,email:credential.email,full_name:credential.full_name||credential.email,
  // v0.7 fix-staff: a credential with no staff_role is an administrator unless it is a configured platform owner.
  role:'admin',staff_role:storedStaffRole(credential.staff_role,credential.email),auth_method:'detent_admin_password',admin_credential_id:credential.id,admin_session_id:session.id,expires_at:session.expires_at};
}