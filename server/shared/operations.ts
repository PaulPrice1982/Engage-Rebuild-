// v0.7 staff console (item 22): the platform operations view. Computed in the background (runtime/customer-care.ts),
// never on a visitor's request. For each customer and for the platform, over the last window (24 hours by default):
//  - error rate: model calls whose provider status was a failure (failed, incomplete, refusal, cut short) out of all
//    model calls recorded in AgentUsage;
//  - voice failures: voice sessions that never closed (still 'open' two hours after they started) and ElevenLabs
//    speech or transcription requests that did not complete, out of all voice sessions and requests;
//  - response-time breaches: assistant replies whose recorded turn timing (turn_trace, the same data as the
//    responsiveness dashboard) was over the slow-reply threshold, out of all timed replies;
//  - provider outages: a provider whose key is not configured (the existing readiness check), or whose recent calls
//    failed at more than half the rate across the platform.
// Thresholds and alert addresses are the owner-tunable settings in shared/customer-care-settings.ts. Staff are emailed
// once when a threshold is first crossed, and again only after it has cleared.
import {forEachPage} from './scan-rows.ts';
import type {CareSettings} from './customer-care-settings.ts';
export const MODEL_FAILURE_STATUSES=['failed','incomplete','error','refusal','max_tokens','cancelled'];
export const VOICE_SESSION_OPERATIONS=['live_session','natural_session','live_voice_session'];
export const PROVIDERS=['openai','anthropic','elevenlabs'] as const;
const pct=(part:number,whole:number)=>whole?Math.round(part/whole*1000)/10:0;
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
export function emptyMetrics(){return {model_calls:0,model_errors:0,error_rate:0,voice_attempts:0,voice_failures:0,voice_failure_rate:0,timed_replies:0,slow_replies:0,slow_reply_rate:0};}
export function providerKeys(env:any=process.env){return {openai:!!env.OPENAI_API_KEY,anthropic:!!env.ANTHROPIC_API_KEY,elevenlabs:!!env.ELEVENLABS_API_KEY};}
// Adds one usage row to a metrics bucket and, for the platform, to the provider tally.
function addUsage(m:any,row:any,now:number,providers?:any){
 if(row.operation==='model'){
  m.model_calls++;const failed=MODEL_FAILURE_STATUSES.includes(String(row.status||'').toLowerCase());if(failed)m.model_errors++;
  if(providers&&providers[row.provider]){providers[row.provider].calls++;if(failed)providers[row.provider].failures++;}
  return;
 }
 if(VOICE_SESSION_OPERATIONS.includes(row.operation)){m.voice_attempts++;if(row.status==='open'&&now-Date.parse(row.created_date)>2*3600000)m.voice_failures++;return;}
 if(row.provider==='elevenlabs'&&['speech','speech_recognition'].includes(row.operation)){
  m.voice_attempts++;const failed=row.status&&row.status!=='completed';if(failed)m.voice_failures++;
  if(providers){providers.elevenlabs.calls++;if(failed)providers.elevenlabs.failures++;}
 }
}
function addReply(m:any,row:any,o:CareSettings['operations']){
 const trace=row.turn_trace;if(!trace?.timings)return;
 const voice=trace.channel==='voice',ms=Number(voice?trace.timings.answer_ready_ms:(trace.timings.total_ms??trace.timings.answer_ready_ms));
 if(!Number.isFinite(ms)||ms<=0)return;
 m.timed_replies++;if(ms>(voice?o.slow_voice_ms:o.slow_reply_ms))m.slow_replies++;
}
function finish(m:any){m.error_rate=pct(m.model_errors,m.model_calls);m.voice_failure_rate=pct(m.voice_failures,m.voice_attempts);m.slow_reply_rate=pct(m.slow_replies,m.timed_replies);return m;}
// Which thresholds a metrics bucket is over. A threshold needs at least min_sample events before it can fire.
export function alertsFor(m:any,o:CareSettings['operations']){
 const out:string[]=[];
 if(m.model_calls>=o.min_sample&&m.error_rate>=o.error_rate_percent)out.push('error_rate');
 if(m.voice_attempts>=o.min_sample&&m.voice_failure_rate>=o.voice_failure_percent)out.push('voice_failures');
 if(m.timed_replies>=o.min_sample&&m.slow_reply_rate>=o.slow_reply_percent)out.push('slow_replies');
 return out;
}
export const ALERT_LABELS:Record<string,string>={error_rate:'Error rate',voice_failures:'Voice failures',slow_replies:'Response-time breaches',provider_openai:'OpenAI outage',provider_anthropic:'Claude outage',provider_elevenlabs:'ElevenLabs outage'};
// Pure calculation over the rows read for the window, so it can be tested without a database. v0.7 scale: rows are
// added a page at a time (operationsTally), so the hourly run holds only the per-customer totals, never the rows.
export function operationsTally({workspaces=[],settings,now=new Date(),env=process.env}:{workspaces?:any[],settings:CareSettings,now?:Date,env?:any}){
 const o=settings.operations,at=now.getTime(),platform=emptyMetrics(),byWorkspace=new Map<string,any>();
 const providers:any=Object.fromEntries(PROVIDERS.map(p=>[p,{calls:0,failures:0}]));
 const bucket=(id:string)=>{if(!byWorkspace.has(id))byWorkspace.set(id,emptyMetrics());return byWorkspace.get(id);};
 const known=new Set(workspaces.map((w:any)=>w.id));
 return {
  usage(row:any){addUsage(platform,row,at,providers);if(known.has(row.workspace_id))addUsage(bucket(row.workspace_id),row,at);},
  reply(row:any){addReply(platform,row,o);if(known.has(row.workspace_id))addReply(bucket(row.workspace_id),row,o);},
  result(){
   finish(platform);for(const m of byWorkspace.values())finish(m);
   const keys=providerKeys(env);
   const providerState=Object.fromEntries(PROVIDERS.map(p=>{const t=providers[p],rate=pct(t.failures,t.calls);const outage=t.calls>=Math.max(5,Math.ceil(o.min_sample/4))&&rate>50;
    return [p,{configured:keys[p],calls:t.calls,failures:t.failures,failure_rate:rate,status:outage?'outage':!keys[p]?'not_configured':'ok'}];}));
   const platformAlerts=[...alertsFor(platform,o),...PROVIDERS.filter(p=>providerState[p].status==='outage').map(p=>'provider_'+p)];
   return {platform:{metrics:platform,providers:providerState,alerts:platformAlerts},
    workspaces:workspaces.map((w:any)=>{const m=byWorkspace.get(w.id)||emptyMetrics();return {workspace_id:w.id,metrics:m,alerts:alertsFor(m,o)};})};
  },
 };
}
export function computeOperations({usage=[],replies=[],workspaces=[],settings,now=new Date(),env=process.env}:{usage?:any[],replies?:any[],workspaces?:any[],settings:CareSettings,now?:Date,env?:any}){
 const tally=operationsTally({workspaces,settings,now,env});
 for(const row of usage)tally.usage(row);
 for(const row of replies)tally.reply(row);
 return tally.result();
}
const USAGE_FIELDS=['workspace_id','operation','status','provider'];
const SNAPSHOT_BATCH=200;
// Reads the window's rows, computes, stores one snapshot per scope and emails staff about newly crossed thresholds.
// v0.7 scale: every read is paged (shared/scan-rows.ts forEachPage) with only the fields used, in created-date order
// on the created_date index, with no row ceiling (the earlier run read at most 50,000 rows of each kind into memory and
// silently left the rest out). Existing snapshots are read 200 customers at a time by scope (an indexed lookup,
// database/022) instead of one lookup per customer.
export async function runOperations(service:any,settings:CareSettings,{now=new Date(),notify,env=process.env,pageSize=1000}:{now?:Date,notify?:(subject:string,lines:string[])=>Promise<void>,env?:any,pageSize?:number}={}){
 const from=new Date(now.getTime()-settings.operations.window_hours*3600000).toISOString();
 const workspaces:any[]=[];
 await forEachPage(service.entities.Workspace,{},rows=>{for(const w of rows)if(!['archived','deleted'].includes(w.customer_state))workspaces.push({id:w.id,business_name:w.business_name});},{fields:['business_name','customer_state'],pageSize});
 const tally=operationsTally({workspaces,settings,now,env});
 const read:any={};
 read.usage=(await forEachPage(service.entities.AgentUsage,{created_date:{$gte:from}},rows=>{for(const row of rows)tally.usage(row);},{fields:USAGE_FIELDS,order:'created_date',pageSize})).rows;
 read.replies=(await forEachPage(service.entities.Message,{role:'agent',created_date:{$gte:from}},rows=>{for(const row of rows)tally.reply(row);},{order:'created_date',pageSize})).rows;// whole rows: turn_trace is not a declared Message field
 const result=tally.result();
 const names=Object.fromEntries(workspaces.map((w:any)=>[w.id,w.business_name||w.id]));
 const newly:string[]=[];
 const store=async(scope:string,workspace_id:string,metrics:any,alerts:string[],providers:any,existing:any)=>{
  const previous:string[]=existing?.active_alerts||[];
  for(const key of alerts.filter(a=>!previous.includes(a)))newly.push((workspace_id?names[workspace_id]+': ':'Platform: ')+(ALERT_LABELS[key]||key)+' '+describe(key,metrics,providers));
  const point={at:now.toISOString(),error_rate:metrics.error_rate,voice_failure_rate:metrics.voice_failure_rate,slow_reply_rate:metrics.slow_reply_rate};
  const value={scope,workspace_id,window_hours:settings.operations.window_hours,computed_at:now.toISOString(),metrics,providers:providers||{},alerts,active_alerts:alerts,history:[...(existing?.history||[]),point].slice(-48)};
  if(existing)await service.entities.OperationsSnapshot.update(existing.id,value);else await service.entities.OperationsSnapshot.create(value);
 };
 const latest=(rows:any[])=>{const out=new Map<string,any>();for(const row of rows){const held=out.get(row.scope);if(!held||String(row.updated_date||row.created_date)>String(held.updated_date||held.created_date))out.set(row.scope,row);}return out;};
 const platformRow=latest(list(await service.entities.OperationsSnapshot.filter({scope:'platform'},'-updated_date',1))).get('platform');
 await store('platform','',result.platform.metrics,result.platform.alerts,result.platform.providers,platformRow);
 for(let i=0;i<result.workspaces.length;i+=SNAPSHOT_BATCH){
  const batch=result.workspaces.slice(i,i+SNAPSHOT_BATCH),scopes=batch.map(row=>'workspace:'+row.workspace_id);
  const existing=latest(list(await service.entities.OperationsSnapshot.filter({scope:{$in:scopes}},'-updated_date',SNAPSHOT_BATCH*4)));
  for(const row of batch)await store('workspace:'+row.workspace_id,row.workspace_id,row.metrics,row.alerts,undefined,existing.get('workspace:'+row.workspace_id));
 }
 if(newly.length&&notify)await notify('Engage operations alert: '+newly.length+' new',[...newly.slice(0,30),'Open Operations in the Command Centre for detail.']).catch(()=>{});
 return {workspaces:result.workspaces.length,alerts:newly.length,rows:read};
}
function describe(key:string,m:any,providers:any){
 if(key==='error_rate')return '('+m.error_rate+'% of '+m.model_calls+' model calls failed)';
 if(key==='voice_failures')return '('+m.voice_failure_rate+'% of '+m.voice_attempts+' voice attempts failed)';
 if(key==='slow_replies')return '('+m.slow_reply_rate+'% of '+m.timed_replies+' replies were slow)';
 const p=providers?.[key.replace('provider_','')];return p?'('+p.failure_rate+'% of '+p.calls+' recent calls failed)':'';
}
// v0.7 scale: the staff view reads the platform snapshot by its scope and every customer's latest figures without the
// history (paged, no ceiling). It read the newest 1,000 snapshots before, so with more than about 1,000 customers the
// platform row (written first in each run) and some customers dropped out of the page.
export async function readOperations(service:any,workspaceId=''){
 if(workspaceId)return list(await service.entities.OperationsSnapshot.filter({scope:'workspace:'+workspaceId},'-updated_date',1))[0]||null;
 const platform=list(await service.entities.OperationsSnapshot.filter({scope:'platform'},'-updated_date',1))[0];
 const customers=new Map<string,any>();
 await forEachPage(service.entities.OperationsSnapshot,{},rows=>{for(const row of rows){if(row.scope==='platform')continue;const held=customers.get(row.scope);if(!held||String(row.computed_at||'')>String(held.computed_at||'')){const {history:_history,...rest}=row;customers.set(row.scope,rest);}}},
  {fields:['scope','workspace_id','window_hours','computed_at','metrics','alerts','active_alerts']});
 return [...(platform?[platform]:[]),...customers.values()];
}
