import {createClientFromRequest} from '../../runtime/client.ts';
import {rows,secret,tokenHash,passwordHash,equalHash,activeCredential,adminPrincipal} from '../../shared/admin-auth.ts';
export default async function(req){
 try{
  const base44=createClientFromRequest(req),service=base44.asServiceRole,body=await req.json();
  if(body.action==='me'||body.action==='logout'){
   const user=await adminPrincipal(base44,body.token);
   if(!user)return Response.json({error:'Admin session expired or revoked.'},{status:401});
   if(body.action==='logout'){await service.entities.AdminSession.update(user.admin_session_id,{expires_at:new Date().toISOString()});return Response.json({ok:true});}
   return Response.json({user},{headers:{'Cache-Control':'no-store'}});
  }
  const email=String(body.email||'').trim().toLowerCase(),password=String(body.password||'');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||password.length<16||password.length>128)return Response.json({error:'Invalid administrator credentials.'},{status:401});
  // v0.7 fix-staff (security review S1): one credential's lock check, password check and failure count run under one
  // lock (the store's cross-process lock), re-reading the credential inside it, so parallel guesses cannot overrun five.
  const lock=typeof service.entities.AdminCredential.exclusive==='function'?(work:()=>Promise<Response>)=>service.entities.AdminCredential.exclusive('login:'+email,work):(work:()=>Promise<Response>)=>work();
  return await lock(async()=>{
  const grant=rows(await service.entities.AdminCredential.filter({email,scope:'detent_admin'},undefined,1))[0];
  if(!activeCredential(grant)){await passwordHash(password,'invalid-admin-credential');return Response.json({error:'Invalid administrator credentials or expired access.'},{status:401});}
  if(Date.parse(grant.locked_until||'')>Date.now())return Response.json({error:'Too many attempts. Retry in 15 minutes or ask Tom to reissue access.'},{status:429});
  if(!equalHash(await passwordHash(password,grant.salt),grant.password_hash)){
   const failures=Date.parse(grant.last_failure_at||'')>Date.now()-900000?(grant.failures||0)+1:1;
   await service.entities.AdminCredential.update(grant.id,{failures,last_failure_at:new Date().toISOString(),locked_until:failures>=5?new Date(Date.now()+900000).toISOString():''});
   return Response.json({error:'Invalid administrator credentials.'},{status:401});
  }
  await service.entities.AdminCredential.update(grant.id,{failures:0,locked_until:'',last_login_at:new Date().toISOString()});
  const token=secret(),expires_at=new Date(Math.min(Date.now()+8*3600000,Date.parse(grant.expires_at))).toISOString();
  await service.entities.AdminSession.create({credential_id:grant.id,token_digest:await tokenHash(token),session_version:grant.session_version,expires_at});
  return Response.json({token,expires_at},{headers:{'Cache-Control':'no-store'}});
  });
 }catch{return Response.json({error:'Administrator sign-in could not be completed.'},{status:500});}
}