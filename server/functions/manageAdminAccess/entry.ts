import {createClientFromRequest} from '../../runtime/client.ts';
import {rows,secret,passwordHash} from '../../shared/admin-auth.ts';
import {requestUser} from '../../shared/pilot.ts';
export default async function(req){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  // Super admins manage super admins: a verified administrator account or an issued Detent admin session both qualify.
  if(!user)return Response.json({error:'Sign in with your super admin account.'},{status:401});
  if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
  const body=await req.json(),service=base44.asServiceRole;
  if(body.action==='list')return Response.json({items:rows(await service.entities.AdminCredential.filter({scope:'detent_admin'},'-created_date',100)).map(g=>({id:g.id,email:g.email,full_name:g.full_name,expires_at:g.expires_at,revoked:g.revoked,last_login_at:g.last_login_at,issued_by:g.issued_by,issued_at:g.issued_at,is_self:g.id===user.admin_credential_id}))},{headers:{'Cache-Control':'no-store'}});
  const email=String(body.email||'').trim().toLowerCase();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254)return Response.json({error:'Enter a valid email address.'},{status:400});
  const existing=rows(await service.entities.AdminCredential.filter({email,scope:'detent_admin'},undefined,1))[0];
  if(body.action==='revoke'){
   if(!existing)return Response.json({error:'That super admin no longer has access.'},{status:404});
   if(existing.id===user.admin_credential_id)return Response.json({error:'You cannot revoke your own access. Ask another super admin.'},{status:400});
   await service.entities.AdminCredential.update(existing.id,{revoked:true,session_version:secret(),revoked_by:user.email,revoked_at:new Date().toISOString()});
   return Response.json({ok:true,email:existing.email});
  }
  if(body.action!=='issue')return Response.json({error:'Unsupported action.'},{status:400});
  if(existing&&existing.id===user.admin_credential_id)return Response.json({error:'You cannot reissue your own password. Ask another super admin.'},{status:400});
  const days=Number(body.days||30);if(!Number.isInteger(days)||days<1||days>30)return Response.json({error:'Choose 1 to 30 days.'},{status:400});
  const password=body.password===undefined?secret():String(body.password);
  if(password.length<16||password.length>128)return Response.json({error:'Use a password of 16 to 128 characters.'},{status:400});
  const salt=secret(),expires_at=new Date(Date.now()+days*86400000).toISOString();
  const values={email,full_name:String(body.fullName||'').trim().slice(0,120)||existing?.full_name||email,scope:'detent_admin',salt,password_hash:await passwordHash(password,salt),session_version:secret(),expires_at,revoked:false,failures:0,locked_until:'',last_failure_at:'',issued_by:user.email,issued_at:new Date().toISOString()};
  if(existing)await service.entities.AdminCredential.update(existing.id,values);else await service.entities.AdminCredential.create(values);
  return Response.json({email,full_name:values.full_name,password,expires_at},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Super admin access could not be updated.'},{status:500});}
}