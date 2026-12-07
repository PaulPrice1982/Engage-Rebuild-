import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser,asRows,pilotSettings,pilotRole,passwordHash,randomSecret} from '../../shared/pilot.ts';
import {auditStaff} from '../../shared/staff-governance.ts';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const body=await req.json(),service=base44.asServiceRole,action=body.action||'status';let settings=await pilotSettings(base44);
 if(action==='toggle'){
 if(typeof body.enabled!=='boolean')return Response.json({error:'Choose enabled or disabled.'},{status:400});
 const values={name:'pilot',enabled:body.enabled,version:randomSecret()};
 const wasEnabled=settings?.enabled===true;
 settings=settings?await service.entities.PilotSettings.update(settings.id,values):await service.entities.PilotSettings.create(values);
 await auditStaff(service,user,{action:'platform.pilot_toggled',before:{enabled:wasEnabled},after:{enabled:body.enabled}});
 return Response.json({enabled:body.enabled,notice:body.enabled?'Pilot access enabled. Issue credentials individually.':'Pilot access disabled. All previous credentials and sessions are invalidated.'});}
 const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Workspace not found.'},{status:404});
 if(action==='status'){
 const grants=asRows(await service.entities.PilotGrant.filter({workspace_id:workspace.id},undefined,150));
 return Response.json({enabled:settings?.enabled===true,grants:grants.map(g=>({email:g.email,expires_at:g.expires_at,active:settings?.enabled===true&&!g.revoked&&(g.workspace_version||'')===(workspace.access_version||'')&&g.version===settings.version&&Date.parse(g.expires_at)>Date.now(),locked:Date.parse(g.locked_until||'')>Date.now()}))});}
 const email=String(body.email||'').trim().toLowerCase();
 if(!pilotRole(workspace,email))return Response.json({error:'Assign this email a customer role in Users first.'},{status:400});
 const existing=asRows(await service.entities.PilotGrant.filter({workspace_id:workspace.id,email},undefined,1))[0];
 if(action==='revoke'){
 if(existing){await service.entities.PilotGrant.update(existing.id,{revoked:true,session_version:randomSecret()});await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.pilot_revoked',before:{email,revoked:!!existing.revoked},after:{email,revoked:true}});}
 return Response.json({notice:'Temporary access revoked.'});}
 if(action!=='issue'||!settings?.enabled||(workspace.customer_state&&workspace.customer_state!=='active'))return Response.json({error:'Enable pilot access before issuing credentials.'},{status:400});
 // v0.7: a deactivated customer user cannot be given pilot access until reactivated.
 const account=asRows(await Promise.resolve(service.entities.AuthAccount?.filter?.({email},undefined,1)).catch(()=>[])||[])[0];
 if(account?.disabled)return Response.json({error:'This user is deactivated. Reactivate them in Team access first.'},{status:400});
 const days=Number(body.days||7);if(!Number.isInteger(days)||days<1||days>30)return Response.json({error:'Choose an expiry between 1 and 30 days.'},{status:400});
 const password=randomSecret(),salt=randomSecret(),expires_at=new Date(Date.now()+days*86400000).toISOString();
 const values={workspace_id:workspace.id,workspace_version:workspace.access_version||'',email,salt,password_hash:await passwordHash(password,salt),version:settings.version,session_version:randomSecret(),expires_at,revoked:false,failures:0,locked_until:'',last_failure_at:'',issued_by:user.email};
 if(existing)await service.entities.PilotGrant.update(existing.id,values);else await service.entities.PilotGrant.create(values);
 await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.pilot_issued',after:{email,expires_at}});
 return Response.json({password,email,expires_at,workspaceId:workspace.id,notice:'Copy this temporary password now. It cannot be retrieved again. Reissuing invalidates previous sessions.'},{headers:{'Cache-Control':'no-store'}});
 }catch{return Response.json({error:'Pilot access could not be updated.'},{status:500});}
}
