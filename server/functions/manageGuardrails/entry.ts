import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {DEFAULT_GUARDRAILS,guardrailsEnabled,platformGuardrails} from '../../shared/platform-guardrails.mjs';

export default async function(req){
 if(!guardrailsEnabled())return Response.json({error:'Guardrails settings are available in Engage Dev only.'},{status:404});
 try{
  const user=await requestUser(createClientFromRequest(req),req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  if(user.disabled||user.role!=='admin'||user.pilot_workspace_id)return Response.json({error:'Super admin access required.'},{status:403});
  const body=await req.json().catch(()=>({}));
  if(body.action==='get'){
   const record=await platformGuardrails.read();
   return Response.json({...record,defaults:DEFAULT_GUARDRAILS,policies:{scope:record.settings.scopePolicy,response:record.settings.responsePolicy}});
  }
  if(body.action==='save')return Response.json(await platformGuardrails.save(body.settings,body.revision,user.email||user.id));
  return Response.json({error:'Choose a valid guardrails action.'},{status:400});
 }catch(error){
  const status=[400,404,409].includes(error.status)?error.status:503;
  return Response.json({error:status===503?'Guardrails settings are unavailable. Try again shortly.':error.message},{status});
 }
}
