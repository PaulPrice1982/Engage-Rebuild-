// v0.7 Proactive messages (console: Growth > Proactive messages). The signed-in business owner or admin lists, adds,
// edits, turns on or off, and deletes the messages the assistant shows on their website, and sees impressions, opens,
// replies and leads per A/B variant. Only the calling workspace's records are read or changed. Every change is written
// to the staff audit log (shared/staff-audit.ts). Message text is never logged.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {featureEntitled,notEntitledResponse} from '../../shared/entitlements.ts';
import {activeConfig} from '../../shared/bd.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {PROACTIVE_LIMITS,PROACTIVE_TEMPLATES,CONDITION_TYPES,OPERATOR_LABELS,VALUE_LABELS,TOKENS,CONFIG_BUDGET_BYTES,
 validateMessage,fromTemplate,journeyRoutes,statsByMessage,emptyStats,buildProactiveConfig,configBytes,clearProactiveCache} from '../../shared/proactive.ts';

const list=(value:any)=>Array.isArray(value)?value:value?.items||[];
const audited=(row:any)=>row?{name:row.name,enabled:row.enabled===true,priority:row.priority,conditions:(row.conditions||[]).length,ab_test:row.ab_test===true}:null;

async function state(service:any,workspace:any){
 const [rows,stats,config]=await Promise.all([
  service.entities.ProactiveMessage.filter({workspace_id:workspace.id},'priority',PROACTIVE_LIMITS.messages*2).then(list),
  service.entities.ProactiveStat.filter({workspace_id:workspace.id},'-created_date',PROACTIVE_LIMITS.messages*4).then(list),
  activeConfig(service,workspace.id,0).catch(()=>null),
 ]);
 const counts=statsByMessage(stats);
 const messages=rows.sort((a:any,b:any)=>(Number(a.priority)||10)-(Number(b.priority)||10)||String(a.created_date||'').localeCompare(String(b.created_date||'')))
  .map((row:any)=>({...row,stats:counts[row.id]||emptyStats()}));
 const live=buildProactiveConfig({workspace:{...workspace,status:'active',customer_state:'active'},messages:rows});
 return {messages,templates:PROACTIVE_TEMPLATES,conditions:CONDITION_TYPES,operators:OPERATOR_LABELS,values:VALUE_LABELS,tokens:TOKENS,limits:PROACTIVE_LIMITS,
  routes:journeyRoutes(config),websiteUrl:String(workspace.website_url||''),businessName:String(workspace.business_name||''),
  configBytes:live?configBytes(live):0,configBudget:CONFIG_BUDGET_BYTES};
}

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in to manage proactive messages.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  const auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  // v0.7 day-one gating: only for customers Detent staff have given Proactive messages (shared/entitlements.ts).
  if(!featureEntitled(auth.workspace,'proactive_v1'))return notEntitledResponse('proactive_v1');
  const service=base44.asServiceRole,workspace=auth.workspace,actor=String(user.email||''),now=new Date().toISOString();
  const done=async(message:string)=>{clearProactiveCache(workspace.id);return Response.json({...await state(service,workspace),message});};

  if(body.action==='list')return Response.json(await state(service,workspace));
  if(body.action==='template'){
   const draft=fromTemplate(String(body.key||''));
   return draft?Response.json({draft}):Response.json({error:'Choose a template from the list.'},{status:400});
  }

  const existing=body.id?await service.entities.ProactiveMessage.get(String(body.id)).catch(()=>null):null;
  if(body.id&&(!existing||existing.workspace_id!==workspace.id))return Response.json({error:'That message no longer exists. Refresh the page.'},{status:404});
  if(existing&&body.expectedRevision!==undefined&&Number(body.expectedRevision)!==(Number(existing.revision)||0))
   return Response.json({error:'Someone else changed this message. Refresh the page to see the latest version.'},{status:409});

  if(body.action==='save'){
   const routes=journeyRoutes(await activeConfig(service,workspace.id,0).catch(()=>null));
   const checked=validateMessage(body.message,{routes});
   if(checked.error)return Response.json({error:checked.error},{status:400});
   const fields={...checked.message,updated_by:actor,updated_at:now};
   if(existing){
    await service.entities.ProactiveMessage.update(existing.id,{...fields,revision:(Number(existing.revision)||0)+1});
    await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'proactive_message.update',before:audited(existing),after:audited(fields)});
    return done('Your message is saved.'+(fields.enabled?' It starts showing on your website within a minute.':''));
   }
   const count=list(await service.entities.ProactiveMessage.filter({workspace_id:workspace.id},'-created_date',PROACTIVE_LIMITS.messages+1)).length;
   if(count>=PROACTIVE_LIMITS.messages)return Response.json({error:'You can have up to '+PROACTIVE_LIMITS.messages+' proactive messages. Delete one you no longer use first.'},{status:400});
   await service.entities.ProactiveMessage.create({...fields,workspace_id:workspace.id,revision:1});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'proactive_message.create',after:audited(fields)});
   return done('Your message is added.'+(fields.enabled?' It starts showing on your website within a minute.':' Turn it on when you are ready.'));
  }
  if(!existing)return Response.json({error:body.action==='toggle'||body.action==='delete'?'Choose a message.':'Unknown action.'},{status:400});
  if(body.action==='toggle'){
   const enabled=body.enabled===true;
   await service.entities.ProactiveMessage.update(existing.id,{enabled,revision:(Number(existing.revision)||0)+1,updated_by:actor,updated_at:now});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:enabled?'proactive_message.on':'proactive_message.off',before:audited(existing),after:audited({...existing,enabled})});
   return done(enabled?'Message turned on. It starts showing on your website within a minute.':'Message turned off.');
  }
  if(body.action==='delete'){
   await service.entities.ProactiveMessage.delete(existing.id);
   for(const row of list(await service.entities.ProactiveStat.filter({workspace_id:workspace.id,message_id:existing.id},'-created_date',10)))await service.entities.ProactiveStat.delete(row.id);
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'proactive_message.delete',before:audited(existing)});
   return done('Message deleted.');
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch{return Response.json({error:'Proactive messages could not be updated right now. Please try again.'},{status:500});}
}
