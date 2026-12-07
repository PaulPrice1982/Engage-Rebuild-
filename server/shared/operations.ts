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
import {readTelemetryRows} from './telemetry.ts';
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
// Pure calculation over the rows read for the window, so it can be tested without a database.
export function computeOperations({usage=[],replies=[],workspaces=[],settings,now=new Date(),env=process.env}:{usage?:any[],replies?:any[],workspaces?:any[],settings:CareSettings,now?:Date,env?:any}){
 const o=settings.operations,at=now.getTime(),platform=emptyMetrics(),byWorkspace=new Map<string,any>();
 const providers:any=Object.fromEntries(PROVIDERS.map(p=>[p,{calls:0,failures:0}]));
 const bucket=(id:string)=>{if(!byWorkspace.has(id))byWorkspace.set(id,emptyMetrics());return byWorkspace.get(id);};
 const known=new Set(workspaces.map((w:any)=>w.id));
 for(const row of usage){addUsage(platform,row,at,providers);if(known.has(row.workspace_id))addUsage(bucket(row.workspace_id),row,at);}
 for(const row of replies){addReply(platform,row,o);if(known.has(row.workspace_id))addReply(bucket(row.workspace_id),row,o);}
 finish(platform);for(const m of byWorkspace.values())finish(m);
 const keys=providerKeys(env);
 const providerState=Object.fromEntries(PROVIDERS.map(p=>{const t=providers[p],rate=pct(t.failures,t.calls);const outage=t.calls>=Math.max(5,Math.ceil(o.min_sample/4))&&rate>50;
  return [p,{configured:keys[p],calls:t.calls,failures:t.failures,failure_rate:rate,status:outage?'outage':!keys[p]?'not_configured':'ok'}];}));
 const platformAlerts=[...alertsFor(platform,o),...PROVIDERS.filter(p=>providerState[p].status==='outage').map(p=>'provider_'+p)];
 return {platform:{metrics:platform,providers:providerState,alerts:platformAlerts},
  workspaces:workspaces.map((w:any)=>{const m=byWorkspace.get(w.id)||emptyMetrics();return {workspace_id:w.id,metrics:m,alerts:alertsFor(m,o)};})};
}
// Reads the window's rows, computes, stores one snapshot per scope and emails staff about newly crossed thresholds.
export async function runOperations(service:any,settings:CareSettings,{now=new Date(),notify,env=process.env}:{now?:Date,notify?:(subject:string,lines:string[])=>Promise<void>,env?:any}={}){
 const from=new Date(now.getTime()-settings.operations.window_hours*3600000).toISOString();
 const workspaces=(await readTelemetryRows(service.entities.Workspace,{})).rows.filter((w:any)=>!['archived','deleted'].includes(w.customer_state));
 const usage=(await readTelemetryRows(service.entities.AgentUsage,{created_date:{$gte:from}})).rows;
 const replies=(await readTelemetryRows(service.entities.Message,{role:'agent',created_date:{$gte:from}})).rows.map((m:any)=>({workspace_id:m.workspace_id,turn_trace:m.turn_trace?{channel:m.turn_trace.channel,timings:m.turn_trace.timings}:null}));
 const result=computeOperations({usage,replies,workspaces,settings,now,env});
 const names=Object.fromEntries(workspaces.map((w:any)=>[w.id,w.business_name||w.id]));
 const newly:string[]=[];
 const store=async(scope:string,workspace_id:string,metrics:any,alerts:string[],providers?:any)=>{
  const existing=list(await service.entities.OperationsSnapshot.filter({scope},'-updated_date',1))[0];
  const previous:string[]=existing?.active_alerts||[];
  for(const key of alerts.filter(a=>!previous.includes(a)))newly.push((workspace_id?names[workspace_id]+': ':'Platform: ')+(ALERT_LABELS[key]||key)+' '+describe(key,metrics,providers));
  const point={at:now.toISOString(),error_rate:metrics.error_rate,voice_failure_rate:metrics.voice_failure_rate,slow_reply_rate:metrics.slow_reply_rate};
  const value={scope,workspace_id,window_hours:settings.operations.window_hours,computed_at:now.toISOString(),metrics,providers:providers||{},alerts,active_alerts:alerts,history:[...(existing?.history||[]),point].slice(-48)};
  if(existing)await service.entities.OperationsSnapshot.update(existing.id,value);else await service.entities.OperationsSnapshot.create(value);
 };
 await store('platform','',result.platform.metrics,result.platform.alerts,result.platform.providers);
 for(const row of result.workspaces)await store('workspace:'+row.workspace_id,row.workspace_id,row.metrics,row.alerts);
 if(newly.length&&notify)await notify('Engage operations alert: '+newly.length+' new',[...newly.slice(0,30),'Open Operations in the Command Centre for detail.']).catch(()=>{});
 return {workspaces:result.workspaces.length,alerts:newly.length};
}
function describe(key:string,m:any,providers:any){
 if(key==='error_rate')return '('+m.error_rate+'% of '+m.model_calls+' model calls failed)';
 if(key==='voice_failures')return '('+m.voice_failure_rate+'% of '+m.voice_attempts+' voice attempts failed)';
 if(key==='slow_replies')return '('+m.slow_reply_rate+'% of '+m.timed_replies+' replies were slow)';
 const p=providers?.[key.replace('provider_','')];return p?'('+p.failure_rate+'% of '+p.calls+' recent calls failed)':'';
}
export async function readOperations(service:any,workspaceId=''){
 if(workspaceId)return list(await service.entities.OperationsSnapshot.filter({scope:'workspace:'+workspaceId},'-updated_date',1))[0]||null;
 return list(await service.entities.OperationsSnapshot.filter({},'-updated_date',1000));
}
