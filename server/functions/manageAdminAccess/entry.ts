import {createClientFromRequest} from '../../runtime/client.ts';
import {rows,secret,passwordHash,activeCredential} from '../../shared/admin-auth.ts';
import {requestUser} from '../../shared/pilot.ts';
import {requireStaffRole,auditStaff,storedStaffRole,STAFF_ROLES} from '../../shared/staff-governance.ts';
// v0.7: every member of staff sees who has access and their role; only a platform owner issues, revokes or changes a
// role (Revenue Office: the owner manages staff). A credential with no role is an administrator unless its email is in ENGAGE_PLATFORM_OWNERS. The last owner cannot
// be removed or demoted, and nobody changes their own access. Every change is in the staff audit log, never the password.
// Distinct owner emails. The caller is always counted: only an owner reaches the changes that check this.
async function ownerCount(service,user){
 const owners=new Set([String(user?.email||'').toLowerCase()].filter(Boolean));
 for(const g of rows(await service.entities.AdminCredential.filter({scope:'detent_admin'},'-created_date',200)))if(activeCredential(g)&&storedStaffRole(g.staff_role,g.email)==='owner')owners.add(String(g.email).toLowerCase());
 for(const a of rows(await Promise.resolve(service.entities.AuthAccount?.filter?.({role:'admin'},undefined,200)).catch(()=>[])||[]))if(!a.disabled&&a.verified!==false&&storedStaffRole(a.staff_role,a.email)==='owner')owners.add(String(a.email).toLowerCase());
 return owners.size;
}
export default async function(req){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  // Super admins manage super admins: a verified administrator account or an issued Detent admin session both qualify.
  if(!user)return Response.json({error:'Sign in with your super admin account.'},{status:401});
  if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
  const body=await req.json(),service=base44.asServiceRole;
  // v0.7 staff e2e: staff who sign in with their own verified account (role admin), not an issued password, are listed
  // too, so an owner can see them and change their role. A disabled or unverified account is not staff access.
  const accounts=async()=>rows(await Promise.resolve(service.entities.AuthAccount?.filter?.({role:'admin'},'-created_date',200)).catch(()=>[])||[])
   .filter((a:any)=>!a.disabled&&a.verified!==false)
   .map((a:any)=>({id:a.id,email:a.email,full_name:a.full_name||'',staff_role:storedStaffRole(a.staff_role,a.email),last_login_at:a.last_login_at||'',is_self:!user.admin_credential_id&&a.id===user.id}));
  if(body.action==='list')return Response.json({accounts:await accounts(),items:rows(await service.entities.AdminCredential.filter({scope:'detent_admin'},'-created_date',100)).map(g=>({id:g.id,email:g.email,full_name:g.full_name,expires_at:g.expires_at,revoked:g.revoked,last_login_at:g.last_login_at,issued_by:g.issued_by,issued_at:g.issued_at,staff_role:storedStaffRole(g.staff_role),is_self:g.id===user.admin_credential_id})),viewer_role:user.staff_role==='administrator'?'administrator':'owner'},{headers:{'Cache-Control':'no-store'}});
  const denied=requireStaffRole(user,'owner');if(denied)return denied;
  const email=String(body.email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return Response.json({error:'Enter a valid email address.'},{status:400});
  const role=body.staffRole===undefined?undefined:String(body.staffRole);
  if(role!==undefined&&!(STAFF_ROLES as readonly string[]).includes(role))return Response.json({error:'Choose Platform owner or Administrator.'},{status:400});
  // v0.7 staff e2e: role change for staff who sign in with their own account. Owner only (checked above), never your own
  // role, never the last owner, ends their sessions so the new role applies at once, and is in the staff audit log.
  if(body.action==='setRole'&&body.kind==='account'){
   const account=rows(await service.entities.AuthAccount.filter({email,role:'admin'},undefined,1))[0];
   if(!account||account.disabled||account.verified===false)return Response.json({error:'That member of staff no longer has access.'},{status:404});
   if(role===undefined)return Response.json({error:'Choose Platform owner or Administrator.'},{status:400});
   if(!user.admin_credential_id&&account.id===user.id)return Response.json({error:'You cannot change your own role. Ask another platform owner.'},{status:400});
   const current=storedStaffRole(account.staff_role,account.email);
   if(current===role)return Response.json({ok:true,email:account.email,staff_role:role});
   if(current==='owner'&&role!=='owner'&&await ownerCount(service,user)<=1)return Response.json({error:'This is the last platform owner. Make someone else an owner first.'},{status:409});
   await service.entities.AuthAccount.update(account.id,{staff_role:role,session_version:secret()});
   await auditStaff(service,user,{action:'staff.role_changed',before:{email:account.email,staff_role:current,sign_in:'own account'},after:{email:account.email,staff_role:role,sign_in:'own account'},reason:body.reason});
   return Response.json({ok:true,email:account.email,staff_role:role});
  }
  const existing=rows(await service.entities.AdminCredential.filter({email,scope:'detent_admin'},undefined,1))[0];
  const wasOwner=!!existing&&activeCredential(existing)&&storedStaffRole(existing.staff_role,existing.email)==='owner';
  if(body.action==='revoke'){
   if(!existing)return Response.json({error:'That super admin no longer has access.'},{status:404});
   if(existing.id===user.admin_credential_id)return Response.json({error:'You cannot revoke your own access. Ask another super admin.'},{status:400});
   if(wasOwner&&await ownerCount(service,user)<=1)return Response.json({error:'This is the last platform owner. Make someone else an owner first.'},{status:409});
   await service.entities.AdminCredential.update(existing.id,{revoked:true,session_version:secret(),revoked_by:user.email,revoked_at:new Date().toISOString()});
   await auditStaff(service,user,{action:'staff.access_revoked',before:{email:existing.email,staff_role:storedStaffRole(existing.staff_role,existing.email),revoked:!!existing.revoked},after:{email:existing.email,revoked:true},reason:body.reason});
   return Response.json({ok:true,email:existing.email});
  }
  if(body.action==='setRole'){
   if(!existing)return Response.json({error:'That super admin no longer has access.'},{status:404});
   if(role===undefined)return Response.json({error:'Choose Platform owner or Administrator.'},{status:400});
   if(existing.id===user.admin_credential_id)return Response.json({error:'You cannot change your own role. Ask another platform owner.'},{status:400});
   const current=storedStaffRole(existing.staff_role,existing.email);
   if(current===role)return Response.json({ok:true,email:existing.email,staff_role:role});
   if(wasOwner&&role!=='owner'&&await ownerCount(service,user)<=1)return Response.json({error:'This is the last platform owner. Make someone else an owner first.'},{status:409});
   // A role change ends the person's current sessions so the new role applies at once.
   await service.entities.AdminCredential.update(existing.id,{staff_role:role,session_version:secret()});
   await auditStaff(service,user,{action:'staff.role_changed',before:{email:existing.email,staff_role:current},after:{email:existing.email,staff_role:role},reason:body.reason});
   return Response.json({ok:true,email:existing.email,staff_role:role});
  }
  if(body.action!=='issue')return Response.json({error:'Unsupported action.'},{status:400});
  if(existing&&existing.id===user.admin_credential_id)return Response.json({error:'You cannot reissue your own password. Ask another super admin.'},{status:400});
  const days=Number(body.days||30);if(!Number.isInteger(days)||days<1||days>30)return Response.json({error:'Choose 1 to 30 days.'},{status:400});
  const password=body.password===undefined?secret():String(body.password);
  if(password.length<16||password.length>128)return Response.json({error:'Use a password of 16 to 128 characters.'},{status:400});
  // New staff are administrators unless an owner chooses Platform owner; a reissued password keeps the existing role.
  const staff_role=role||(existing?storedStaffRole(existing.staff_role,existing.email):'administrator');
  if(wasOwner&&staff_role!=='owner'&&await ownerCount(service,user)<=1)return Response.json({error:'This is the last platform owner. Make someone else an owner first.'},{status:409});
  const salt=secret(),expires_at=new Date(Date.now()+days*86400000).toISOString();
  const values={email,full_name:String(body.fullName||'').trim().slice(0,120)||existing?.full_name||email,scope:'detent_admin',staff_role,salt,password_hash:await passwordHash(password,salt),session_version:secret(),expires_at,revoked:false,failures:0,locked_until:'',last_failure_at:'',issued_by:user.email,issued_at:new Date().toISOString()};
  if(existing)await service.entities.AdminCredential.update(existing.id,values);else await service.entities.AdminCredential.create(values);
  await auditStaff(service,user,{action:'staff.access_issued',before:existing?{email,staff_role:storedStaffRole(existing.staff_role,existing.email),revoked:!!existing.revoked,expires_at:existing.expires_at||''}:null,after:{email,full_name:values.full_name,staff_role,expires_at}});
  return Response.json({email,full_name:values.full_name,staff_role,password,expires_at},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Super admin access could not be updated.'},{status:500});}
}
