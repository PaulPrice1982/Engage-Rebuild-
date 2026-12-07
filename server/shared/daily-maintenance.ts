import {list,activeSources} from './website-workflow.ts';
import {clientTopics,scanConversations} from './learning.ts';
import {contentHash} from './website-workflow.ts';
import {scanRows} from './scan-rows.ts';
export const DAY_MS=86400000;
export const dueDaily=(stamp,now)=>!Number.isFinite(Date.parse(stamp||''))||Date.parse(stamp)<=now.getTime()-DAY_MS;
export async function allRows(entity,filter,sort='id'){
 if(sort==='id')return scanRows(entity,filter,{pageSize:500});// v0.7 scale: key paging (shared/scan-rows.ts)
 const rows=[];for(let skip=0;;skip+=500){const batch=list(await entity.filter(filter,sort,500,skip));rows.push(...batch);if(batch.length<500)return rows;}
}
export function refreshCandidates(sources){
 const active=activeSources(sources),byUrl=new Map();
 for(const source of [...sources.filter(s=>!s.replaces_source_id),...active])if(source.type==='website'&&!source.archived&&source.status==='ready'&&source.source_url)byUrl.set(source.source_url,source);
 return [...byUrl.values()];
}
export async function runDailyMaintenance({service,readPage,commitWebsite,analyse,generate,lock,now=new Date(),log=()=>{}}){
 const workspaces=await allRows(service.entities.Workspace,{customer_state:{$nin:['deleted','archived','suspended']}});
 const report={checked:0,changed:0,failed:0,learning:0,sectors:0};
 for(const workspace of workspaces){
  if(workspace.sector_learning_opt_in===undefined){await service.entities.Workspace.update(workspace.id,{sector_learning_opt_in:true});workspace.sector_learning_opt_in=true;}
  const sources=await allRows(service.entities.KnowledgeSource,{workspace_id:workspace.id,type:'website'});
  for(const candidate of refreshCandidates(sources).filter(source=>dueDaily(source.last_checked_at,now))){
   // Network work is outside SQL locks, so a slow public website cannot block chat.
   let page,error='';try{page=await readPage(candidate.source_url);}catch{error='Daily refresh could not read this public page. Existing approved knowledge is retained.';}
   await lock(workspace.id,async()=>{
    const ws=await service.entities.Workspace.get(workspace.id);
    const source=await service.entities.KnowledgeSource.get(candidate.id).catch(()=>null);
    if(['deleted','archived','suspended'].includes(ws.customer_state)||!source||source.archived||source.workspace_id!==ws.id||!dueDaily(source.last_checked_at,now))return;
    report.checked++;
    if(error){await service.entities.KnowledgeSource.update(source.id,{last_checked_at:now.toISOString(),refresh_error:error});report.failed++;return;}
    const result=await commitWebsite(ws,source,page,now.toISOString());
    if(result.status>=400){report.failed++;return;}
    const data=await result.json();if(data.status==='changed')report.changed++;
   }).catch(async()=>{report.failed++;log('website_refresh_failed',workspace.id);await lock(workspace.id,async()=>{const source=await service.entities.KnowledgeSource.get(candidate.id).catch(()=>null);if(source&&!source.archived)await service.entities.KnowledgeSource.update(source.id,{last_checked_at:now.toISOString(),refresh_error:'Daily refresh failed while saving. Existing approved knowledge is retained.'});}).catch(()=>{});});
  }
  await lock('daily-learning:'+workspace.id,async()=>{
   const ws=await service.entities.Workspace.get(workspace.id);
   if(['deleted','archived','suspended'].includes(ws.customer_state)||!dueDaily(ws.learning_checked_at,now))return;
   let error='';try{
    const scan=await scanConversations(service,ws.id);
    const hash=await contentHash(JSON.stringify({topics:clientTopics(scan),unanswered:scan.unanswered,conversations:scan.conversations}));
    if(hash!==ws.learning_signal_hash&&scan.conversations){const result=await analyse(ws);if(result.status>=500)throw Error();if(result.ok)report.learning++;}
    await service.entities.Workspace.update(ws.id,{learning_signal_hash:hash});
   }catch{error='Daily improvement analysis failed. Existing guidance is unchanged.';}
   await service.entities.Workspace.update(ws.id,{learning_checked_at:now.toISOString(),learning_error:error});
  }).catch(()=>log('learning_check_failed',workspace.id));
 }
 const sectors=[...new Set(workspaces.filter(w=>w.sector_learning_opt_in===true&&w.sector).map(w=>w.sector))];
 for(const sector of sectors)await lock('daily-sector:'+sector,async()=>{
  const leader=workspaces.find(w=>w.sector===sector&&w.sector_learning_opt_in===true);
  const ws=await service.entities.Workspace.get(leader.id);
  if(!dueDaily(ws.sector_checked_at,now))return;
  let error='';try{const result=await generate(sector);if(result.status>=500)throw Error();if(result.ok)report.sectors++;}catch{error='Daily shared learning failed. Published guidance is unchanged.';}
  await service.entities.Workspace.update(ws.id,{sector_checked_at:now.toISOString(),sector_learning_error:error});
 }).catch(()=>log('sector_check_failed',sector));
 return report;
}
