import {runRetentionMaintenance} from './retention.ts';
import {entities,atomic} from './store.ts';
import {integrations} from './integrations.ts';
import {fetchWebsite} from '../shared/website.ts';
import {storeWebsitePage} from '../shared/website-refresh.ts';
import {sendUsageAlerts} from '../shared/usage-alerts.ts';
import {allRows} from '../shared/daily-maintenance.ts';
import {runDailyMaintenance} from '../shared/daily-maintenance.ts';
import {analyseWorkspace} from '../functions/manageLearning/entry.ts';
import {generateSectorDrafts} from '../functions/manageSectorLearning/entry.ts';
export function startDailyMaintenance(){
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)return ()=>{};
 const service={entities:entities('daily-maintenance'),integrations},client={asServiceRole:service};
 const jobs=[
  ['website_and_learning',()=>runDailyMaintenance({service,readPage:fetchWebsite,lock:atomic,commitWebsite:(ws,source,page,now)=>storeWebsitePage(client,ws,source,page,now),analyse:ws=>analyseWorkspace(service,ws,'daily-maintenance'),generate:sector=>generateSectorDrafts(service,sector,'daily-maintenance'),log:(event,id)=>console.error(JSON.stringify({event,id}))})],
  ['retention',()=>runRetentionMaintenance()],
  ['usage_alerts',async()=>sendUsageAlerts({service,workspaces:await allRows(service.entities.Workspace,{}),lock:atomic,send:integrations.Core.SendEmail})],
 ];
 const stops=jobs.map(([name,work])=>{let running=false,stopped=false;const tick=async()=>{if(running||stopped)return;running=true;try{const result=await work();console.log(JSON.stringify({event:'maintenance_complete',job:name,result}));}catch{console.error(JSON.stringify({event:'maintenance_failed',job:name}));}finally{running=false;}};const timer=setInterval(tick,15*60*1000),first=setTimeout(tick,30000);timer.unref();first.unref();return()=>{stopped=true;clearInterval(timer);clearTimeout(first);};});
 return()=>stops.forEach(stop=>stop());
}
