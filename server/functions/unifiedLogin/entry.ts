import {createClientFromRequest} from '../../runtime/client.ts';
import {authAction,passwordMatches} from '../../runtime/auth.ts';
import adminLogin from '../adminPasswordLogin/entry.ts';
import pilotLogin from '../pilotLogin/entry.ts';
import {passwordHash,equalHash,rows} from '../../shared/admin-auth.ts';
import {HttpError} from '../../runtime/errors.ts';
// v0.7 fix-staff (security review S2): account sign-in reports a refusal (a locked account, 429) by throwing HttpError.
// It used to reach the catch-all below and became 503 "could not be completed", so an owner whose account was locked
// kept retrying and stayed locked. A refusal now keeps its status and wording; 503 is only for real faults.
const refusal=(error:any)=>error instanceof HttpError&&error.status<500?Response.json({error:error.message},{status:error.status}):null;
const settle=async(run:()=>Promise<Response>)=>{try{return await run();}catch(error){const response=refusal(error);if(response)return response;throw error;}};
export default async function(req:Request){
 try{
  const body=await req.json(),email=String(body.email||'').trim().toLowerCase(),password=String(body.password||'');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!password||password.length>128)return Response.json({error:'Invalid email or password.'},{status:401});
  const service=createClientFromRequest(req).asServiceRole;
  const account=rows(await service.entities.AuthAccount.filter({email},undefined,1))[0];
  const admin=rows(await service.entities.AdminCredential.filter({email,scope:'detent_admin'},undefined,1))[0];
  const grants=rows(await service.entities.PilotGrant.filter({email,...(body.workspaceId?{workspace_id:String(body.workspaceId)}:{})},undefined,20));
  const request=(workspaceId?:string)=>new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify({email,password,...(workspaceId?{workspaceId}: {})})});
  const methods:any[]=[];
  if(admin)methods.push({kind:'admin',matches:equalHash(await passwordHash(password,admin.salt),admin.password_hash),run:()=>adminLogin(request())});
  // A locked account's password is not checked here at all; account sign-in refuses it with the 15-minute wording.
  if(account)methods.push({kind:'account',matches:Date.parse(account.locked_until||'')>Date.now()?false:await passwordMatches(password,account.password_hash),run:()=>authAction('login',request())});
  for(const grant of grants)methods.push({kind:'customer',matches:equalHash(await passwordHash(password,grant.salt),grant.password_hash),run:()=>pilotLogin(request(grant.workspace_id))});
  const matching=methods.filter(method=>method.matches);
  let chosen=matching[0];
  if(chosen?.kind==='customer'&&matching.filter(m=>m.kind==='customer').length>1)return Response.json({error:'Use your customer login link to select the workspace.'},{status:401});
  if(!chosen){
   let limited=false;for(const method of methods){const response=await settle(method.run);if(response.status===429)limited=true;}
   if(!methods.length)await passwordHash(password,'unknown-unified-login');
   return Response.json({error:limited?'Too many attempts. Try again in 15 minutes.':'Invalid email or password.'},{status:limited?429:401});
  }
  const response=await settle(chosen.run),data=await response.json();
  if(!response.ok)return Response.json({error:response.status===429?'Too many attempts. Try again in 15 minutes.':'Invalid email or password, or access has expired.'},{status:response.status>=500?503:response.status===429?429:401});
  return Response.json({kind:chosen.kind,...(chosen.kind==='account'?{role:data.user?.role}:{token:data.token}),expires_at:data.expires_at},{headers:{'Cache-Control':'no-store',...(response.headers.get('set-cookie')?{'Set-Cookie':response.headers.get('set-cookie')!}:{})}});
 }catch(error){return refusal(error)||Response.json({error:'Sign-in could not be completed. Please try again.'},{status:503});}
}
