import {createClientFromRequest} from '../../runtime/client.ts';
import {asRows,pilotSettings,pilotRole,passwordHash,same,randomSecret,digest,pilotPrincipal} from '../../shared/pilot.ts';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),service=base44.asServiceRole,body=await req.json();
 if(body.action==='me'){const user=await pilotPrincipal(base44,body.token);return user?Response.json({user}):Response.json({error:'Pilot access has expired or been revoked.'},{status:401});}
 if(body.action==='logout'){const user=await pilotPrincipal(base44,body.token);if(user)await service.entities.PilotSession.update(user.pilot_session_id,{expires_at:new Date().toISOString()});return Response.json({success:true});}
 const settings=await pilotSettings(base44);
 if(!settings?.enabled)return Response.json({error:'Temporary pilot access is disabled. Use verified account sign-in.'},{status:403});
 const email=String(body.email||'').trim().toLowerCase(),password=String(body.password||'');
 if(!email||email.length>254||password.length<20||password.length>128)return Response.json({error:'Invalid pilot credentials.'},{status:401});
 // v0.7 fix-staff (security review S1): the lock check, password check and failure count for one grant run under one
 // lock, re-reading the grant inside it, so parallel guesses cannot overrun the five-attempt limit.
 const lock=typeof service.entities.PilotGrant.exclusive==='function'?(work:()=>Promise<Response>)=>service.entities.PilotGrant.exclusive('login:'+String(body.workspaceId||'')+':'+email,work):(work:()=>Promise<Response>)=>work();
 return await lock(async()=>{
 const grant=asRows(await service.entities.PilotGrant.filter({workspace_id:String(body.workspaceId||''),email},undefined,1))[0];
 if(!grant||grant.revoked||grant.version!==settings.version||!Number.isFinite(Date.parse(grant.expires_at))||Date.parse(grant.expires_at)<=Date.now())return Response.json({error:'Invalid pilot credentials or expired access.'},{status:401});
 if(Date.parse(grant.locked_until||'')>Date.now())return Response.json({error:'Too many attempts. Try again in 15 minutes or ask Detent to reissue access.'},{status:429});
 if(!same(await passwordHash(password,grant.salt),grant.password_hash)){
 const failures=Date.parse(grant.last_failure_at||'')>Date.now()-900000?(grant.failures||0)+1:1;
 await service.entities.PilotGrant.update(grant.id,{failures,last_failure_at:new Date().toISOString(),locked_until:failures>=5?new Date(Date.now()+900000).toISOString():''});
 return Response.json({error:'Invalid pilot credentials.'},{status:401});}
 const workspace=await service.entities.Workspace.get(grant.workspace_id).catch(()=>null);
 if(!workspace||(workspace.customer_state&&workspace.customer_state!=='active')||(grant.workspace_version||'')!==(workspace.access_version||'')||!pilotRole(workspace,email))return Response.json({error:'Customer access is unavailable.'},{status:403});
 await service.entities.PilotGrant.update(grant.id,{failures:0,locked_until:'',last_login_at:new Date().toISOString()});
 const token=randomSecret(),expires_at=new Date(Math.min(Date.now()+8*3600000,Date.parse(grant.expires_at))).toISOString();
 await service.entities.PilotSession.create({token_digest:await digest(token),grant_id:grant.id,session_version:grant.session_version,version:settings.version,expires_at});
 return Response.json({token,expires_at},{headers:{'Cache-Control':'no-store'}});
 });
 }catch{return Response.json({error:'Pilot sign-in could not be completed.'},{status:500});}
}
