import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {elevenLabsEnabled} from '../../shared/elevenlabs.ts';
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),service=client.asServiceRole,admin=body.platform===true;
 if(admin&&user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 if(!admin){const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});}
 if(body.action==='list'){
  const items=await service.entities.IntegrationCatalog.filter(admin?{}:{published:true},'name',500);
  const suggestions=await service.entities.IntegrationSuggestion.filter(admin?{}:{workspace_id:String(body.workspaceId)},'-created_date',100);
  return Response.json({items,suggestions});
 }
 if(body.action==='suggest'&&!admin){
  const name=String(body.name||'').trim(),reason=String(body.reason||'').trim(),url=String(body.websiteUrl||'').trim();
  if(!name||name.length>120||reason.length>1500||url.length>500)return Response.json({error:'Enter an integration name and keep the request within the field limits.'},{status:400});
  if(url){try{if(new URL(url).protocol!=='https:')throw Error();}catch{return Response.json({error:'Use an HTTPS website address.'},{status:400});}}
  const recent=await service.entities.IntegrationSuggestion.filter({workspace_id:String(body.workspaceId),created_date:{$gte:new Date(Date.now()-3600000).toISOString()}},'id',11);
  if(recent.length>=10)return Response.json({error:'Please wait before sending another suggestion.'},{status:429});
  const item=await service.entities.IntegrationSuggestion.create({workspace_id:String(body.workspaceId),name,reason,website_url:url,status:'new',submitted_by:user.email});return Response.json({item});
 }
 if(user.role!=='admin'||!admin)return Response.json({error:'Detent staff manage marketplace listings.'},{status:403});
 if(body.action==='save'){
  const raw=body.item||{},name=String(raw.name||'').trim(),description=String(raw.description||'').trim();
  if(!name||name.length>120||!description||description.length>1200||!['available','planned'].includes(raw.availability)||!['calendar','information','voice'].includes(raw.connection_type))return Response.json({error:'Check the connector name, description and availability.'},{status:400});
  // Available listings may only open an implemented in-product connection journey.
  const existing=raw.id?await service.entities.IntegrationCatalog.get(String(raw.id)).catch(()=>null):null;
  const implementedVoice=existing?.key==='elevenlabs-voice'&&elevenLabsEnabled();
  if(raw.connection_type==='voice'&&!implementedVoice||raw.availability==='available'&&!['calendar','voice'].includes(raw.connection_type))return Response.json({error:'Only implemented calendar or voice connectors can be marked available.'},{status:400});
  const changes={name,description,category:String(raw.category||'Other').slice(0,80),availability:raw.availability,connection_type:raw.connection_type,published:raw.published===true,updated_by:user.email};
  const item=raw.id?await service.entities.IntegrationCatalog.update(String(raw.id),changes):await service.entities.IntegrationCatalog.create(changes);return Response.json({item});
 }
 if(body.action==='suggestionStatus'){
  if(!['new','reviewing','planned','available','closed'].includes(body.status))return Response.json({error:'Choose a request status.'},{status:400});
  return Response.json({item:await service.entities.IntegrationSuggestion.update(String(body.id),{status:body.status})});
 }
 return Response.json({error:'Unknown action.'},{status:400});
}catch{return Response.json({error:'Connections could not be updated.'},{status:500});}}
