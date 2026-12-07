// v0.7 staff console (item 14): customer health. A red, amber or green score per customer with the reasons, worked
// out once a day in the background (runtime/customer-care.ts) from signals available now. It never runs on a
// visitor's request and never changes the customer's lifecycle stage: a red score only raises an "At risk" suggestion
// that staff act on or dismiss.
//
// The signal list is pluggable: registerHealthSignal() adds one (the billing work adds overage and failed payments
// this way) and its weight is set in Platform settings, Health and alerts. A signal that has nothing to say about a
// customer returns null and is left out of that customer's score, so missing data never counts as bad health.
import {readCareSettings,type CareSettings} from './customer-care-settings.ts';
import {scanRows} from './scan-rows.ts';
import {shardOf} from '../runtime/coordination.ts';
export type HealthContext={workspace:any,now:Date,settings:CareSettings,counts:Record<string,number>,operations:any,support:{open:number,breached:number},lastContactAt:string};
export type SignalResult={score:number,detail:string}|null;
export type HealthSignal={key:string,label:string,evaluate:(ctx:HealthContext)=>SignalResult};
const day=86400000;
const clamp=(n:number)=>Math.max(0,Math.min(1,n));
// Ratio of the last 30 days to the average of the 60 days before. 1 or above is healthy; a halving scores 0.
const trend=(current:number,previous:number)=>{if(previous<=0)return current>0?{score:1,ratio:null}:null;const ratio=current/previous;return {score:clamp((ratio-0.5)/0.5),ratio};};
const pctText=(ratio:number)=>Math.round(Math.abs(ratio-1)*100)+'%';
export const HEALTH_SIGNALS:HealthSignal[]=[
 {key:'usage_trend',label:'Usage trend',evaluate:({counts})=>{const t=trend(counts.conversations_30,counts.conversations_prev_avg);if(!t)return null;
  return {score:t.score,detail:t.ratio===null?'Conversations started this month after none before.':t.ratio>=1?'Conversations are up '+pctText(t.ratio)+' on the previous two months.':'Conversations are down '+pctText(t.ratio)+' on the previous two months.'};}},
 {key:'quality',label:'Conversation quality',evaluate:({counts})=>{if(counts.replies_30<10)return null;const rate=counts.grounded_30/counts.replies_30;
  return {score:clamp((rate-0.4)/0.4),detail:Math.round(rate*100)+'% of replies in the last 30 days were grounded in approved knowledge.'};}},
 {key:'responsiveness',label:'Responsiveness',evaluate:({operations,settings})=>{const m=operations?.metrics;if(!m||m.timed_replies<settings.operations.min_sample)return null;
  return {score:clamp(1-m.slow_reply_rate/(settings.operations.slow_reply_percent*2)),detail:m.slow_reply_rate+'% of recent replies were slower than the response-time threshold.'};}},
 {key:'lead_trend',label:'Lead volume trend',evaluate:({counts})=>{const t=trend(counts.leads_30,counts.leads_prev_avg);if(!t)return null;
  return {score:t.score,detail:t.ratio===null?'Leads arrived this month after none before.':t.ratio>=1?'Leads are up '+pctText(t.ratio)+' on the previous two months.':'Leads are down '+pctText(t.ratio)+' on the previous two months.'};}},
 {key:'errors',label:'Errors and voice failures',evaluate:({operations,settings})=>{const m=operations?.metrics;if(!m||(m.model_calls+m.voice_attempts)<settings.operations.min_sample)return null;
  const worst=Math.max(m.error_rate/settings.operations.error_rate_percent,m.voice_failure_rate/settings.operations.voice_failure_percent);
  return {score:clamp(1-worst/2),detail:'Error rate '+m.error_rate+'%, voice failures '+m.voice_failure_rate+'% in the latest operations window.'};}},
 {key:'support',label:'Open support items',evaluate:({support})=>{if(!support.open)return {score:1,detail:'No open support requests.'};
  return {score:clamp(1-support.open*0.2-support.breached*0.4),detail:support.open+' open support request'+(support.open===1?'':'s')+(support.breached?', '+support.breached+' past its SLA':'')+'.'};}},
 {key:'staff_contact',label:'Last staff contact',evaluate:({lastContactAt,now,settings,workspace})=>{const since=lastContactAt||workspace.created_date;if(!since)return null;const days=Math.floor((now.getTime()-Date.parse(since))/day);const limit=settings.health.contact_days;
  return {score:clamp(1-(days-limit)/limit),detail:lastContactAt?'Last staff contact '+days+' day'+(days===1?'':'s')+' ago.':'No staff contact recorded since the customer was added '+days+' days ago.'};}},
];
export function registerHealthSignal(signal:HealthSignal){const i=HEALTH_SIGNALS.findIndex(s=>s.key===signal.key);if(i>=0)HEALTH_SIGNALS[i]=signal;else HEALTH_SIGNALS.push(signal);}
// Weighted average of the applicable signals, 0 to 100, with the reasons: the signals that pulled the score down most.
export function scoreHealth(ctx:HealthContext,signals:HealthSignal[]=HEALTH_SIGNALS){
 const weights=ctx.settings.health.weights,results:any[]=[];
 for(const signal of signals){const weight=Number(weights[signal.key]??0);if(!(weight>0))continue;let result:SignalResult=null;try{result=signal.evaluate(ctx);}catch{result=null;}
  if(result)results.push({key:signal.key,label:signal.label,weight,score:Math.round(clamp(result.score)*100),detail:result.detail});}
 const total=results.reduce((n,r)=>n+r.weight,0);
 const score=total?Math.round(results.reduce((n,r)=>n+r.score*r.weight,0)/total):null;
 const rating=score===null?'unknown':score<ctx.settings.health.red_below?'red':score<ctx.settings.health.amber_below?'amber':'green';
 const reasons=results.filter(r=>r.score<60).sort((a,b)=>(100-b.score)*b.weight-(100-a.score)*a.weight).slice(0,4).map(r=>r.label+': '+r.detail);
 return {score,rating,reasons:reasons.length?reasons:score===null?['Not enough activity yet to score this customer.']:['No signal is pulling the score down.'],signals:results};
}
const count=async(entity:any,filter:any)=>{if(typeof entity.count==='function')return Number(await entity.count(filter))||0;let n=0;for(let skip=0;skip<50000;skip+=1000){const rows=await entity.filter(filter,'id',1000,skip);const items=Array.isArray(rows)?rows:rows?.items||[];n+=items.length;if(items.length<1000)break;}return n;};
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
export async function healthContext(service:any,workspace:any,settings:CareSettings,now=new Date()):Promise<HealthContext>{
 const iso=(days:number)=>new Date(now.getTime()-days*day).toISOString(),e=service.entities,w=workspace.id;
 const [conversations_30,conversations_prev,leads_30,leads_prev,replies_30,grounded_30]=await Promise.all([
  count(e.Conversation,{workspace_id:w,created_date:{$gte:iso(30)}}),count(e.Conversation,{workspace_id:w,created_date:{$gte:iso(90),$lt:iso(30)}}),
  count(e.LeadRequest,{workspace_id:w,created_date:{$gte:iso(30)}}),count(e.LeadRequest,{workspace_id:w,created_date:{$gte:iso(90),$lt:iso(30)}}),
  count(e.Message,{workspace_id:w,role:'agent',created_date:{$gte:iso(30)}}),count(e.Message,{workspace_id:w,role:'agent',grounded:true,created_date:{$gte:iso(30)}}),
 ]);
 const operations=list(await e.OperationsSnapshot.filter({scope:'workspace:'+w},'-updated_date',1).catch(()=>[]))[0]||null;
 const open=list(await e.SupportRequest.filter({workspace_id:w,status:{$in:['open','answered']}},'id',500).catch(()=>[]));
 // Last staff contact: the latest staff audit event for this customer, staff support reply or logged email to them.
 const audit=list(await e.StaffAuditEvent.filter({workspace_id:w},'-created_date',1).catch(()=>[]))[0];
 const email=list(await e.CommunicationLog.filter({workspace_id:w,status:'sent'},'-created_date',1).catch(()=>[]))[0];
 const staffReplies=list(await e.SupportRequest.filter({workspace_id:w},'-updated_date',20).catch(()=>[])).flatMap((r:any)=>(r.messages||[]).filter((m:any)=>m.role==='staff').map((m:any)=>m.at));
 const lastContactAt=[audit?.at||audit?.created_date,email?.sent_at||email?.created_date,...staffReplies].filter(Boolean).sort().pop()||'';
 return {workspace,now,settings,operations,lastContactAt,support:{open:open.length,breached:open.filter((r:any)=>r.first_response_breached_at&&!r.first_response_at||r.resolution_breached_at).length},
  counts:{conversations_30,conversations_prev_avg:conversations_prev/2,leads_30,leads_prev_avg:leads_prev/2,replies_30,grounded_30}};
}
const dayKey=(now:Date)=>now.toISOString().slice(0,10);
// Recomputes every current customer once per UTC day (force recomputes today again). The "At risk" suggestion is on
// while the rating is red, unless staff dismissed it after the customer last turned red.
// v0.7 scale: shard/shards limits a run to one share of the customers (runtime/coordination.ts runShards), and the
// existing scores are read in one key-paged pass instead of one query per customer.
export async function runHealth(service:any,{now=new Date(),force=false,settings,shard=0,shards=1}:{now?:Date,force?:boolean,settings?:CareSettings,shard?:number,shards?:number}={}){
 const config=settings||await readCareSettings(service),today=dayKey(now);let computed=0;
 const workspaces:any[]=(await scanRows(service.entities.Workspace,{},{cap:50000})).filter((w:any)=>shardOf(w.id,shards)===shard);
 const latest=new Map<string,any>();
 for(const row of await scanRows(service.entities.CustomerHealth,{}))if(!latest.has(row.workspace_id)||String(row.updated_date||'')>String(latest.get(row.workspace_id).updated_date||''))latest.set(row.workspace_id,row);
 for(const workspace of workspaces.filter(w=>!['archived','deleted'].includes(w.customer_state))){
  const existing=latest.get(workspace.id);
  if(existing?.computed_day===today&&!force)continue;
  const result=scoreHealth(await healthContext(service,workspace,config,now));
  const turnedRed=result.rating==='red'&&existing?.rating!=='red';
  const dismissed=!turnedRed&&!!existing?.suggestion_dismissed_at;
  const history=[...(existing?.history||[]).filter((h:any)=>h.day!==today),{day:today,score:result.score,rating:result.rating}].slice(-90);
  const value={workspace_id:workspace.id,score:result.score??-1,rating:result.rating,reasons:result.reasons,signals:result.signals,computed_at:now.toISOString(),computed_day:today,history,
   at_risk_suggested:result.rating==='red'&&!dismissed,suggestion_dismissed_at:turnedRed?'':existing?.suggestion_dismissed_at||'',suggestion_dismissed_by:turnedRed?'':existing?.suggestion_dismissed_by||''};
  if(existing)await service.entities.CustomerHealth.update(existing.id,value);else await service.entities.CustomerHealth.create(value);
  computed++;
 }
 return {computed};
}
export function publicHealth(row:any){
 if(!row)return null;
 return {score:Number(row.score)>=0?row.score:null,rating:row.rating||'unknown',reasons:row.reasons||[],signals:row.signals||[],computed_at:row.computed_at,history:row.history||[],at_risk_suggested:row.at_risk_suggested===true,suggestion_dismissed_at:row.suggestion_dismissed_at||'',suggestion_dismissed_by:row.suggestion_dismissed_by||''};
}
