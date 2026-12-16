import {regionalVoice} from '../../../server/shared/regional-voices.mjs';
import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// Detent only. Every server setting for this customer that previously had no screen: feature switches, limits,
// live voice, one-voice checking, voice tuning, Conversation Web publishing rule, kept answers and pre-recording.
// The server validates and clamps every value (manageStaffControls).
// v0.7 limits: the message numbers are alerts, never stops. The visitor limit is the only one that slows anybody down.
const NUMBER_FIELDS=[
 ['daily_message_limit','Daily message allowance (alert)','Default 500. An alert, not a stop: the customer is emailed at 80% and 100%, and it shows in their Command Centre and here.'],
 ['minute_message_limit','Busy minute alert','Default 20 messages in a minute across all visitors. An alert, not a stop.'],
 ['conversation_message_alert','Long conversation alert','Default 60 messages in one conversation. An alert, not a stop: the conversation is flagged.'],
 ['visitor_minute_limit','Messages a minute from one visitor','Default 30. The only limit that slows anybody down: a visitor sending faster than this sees a polite message and the enquiry form. Each network address is also limited to 1,000 a minute.'],
 ['voice_alert_calls','Voice calls at once: alert','Default 800 (80% of the 1,000 a customer is designed for). An alert, not a stop.'],
 ['voice_hard_cap','Voice calls at once: hard cap','Default 0, meaning no cap. Set only if this customer asks for one: callers past it are offered typed chat.'],
 ['voice_call_minutes','Voice call length (minutes)','Default 20, from 5 to 120. The visitor is warned two minutes before the end and can carry on in typed chat.'],
 ['price_max_age_days','Price age limit (days)','0 means no limit. When set, prices older than this are not quoted.'],
 ['credit_tokens','Credit tokens','Extra model tokens on top of the monthly allowance.'],
];
export const USAGE_ALERT_LABELS={daily_messages:'Daily message allowance reached',message_rate:'Busy minute',conversation_length:'Long conversation',visitor_abuse:'A visitor was slowed down',voice_platform_capacity:'Every platform voice line was in use (add a serving process or raise LIVE_VOICE_MAX_SESSIONS)',voice_calls:'Voice calls reached the alert level',voice_platform_alert:'Platform voice at 70% of capacity',typed_connections:'Typed conversations reached the alert level'};
// Under the live engine these are never read, so they are hidden rather than shown as if they worked.
const OLDER_ENGINE_FEATURES=['native_voice_v1','native_claims_v1','small_talk_v1'];
const OLDER_ENGINE_LIMITS=['price_max_age_days','credit_tokens'];
const TUNING_LABELS={confirm_ms:'Interruption confirm (ms)',spelling_wait_ms:'Spelling wait (ms)',progress_delay_ms:'Holding reply after (ms)',speaker_silence_ms:'End of speech silence (ms)',spelling_silence_ms:'Spelling silence (ms)'};
const CLASS_LABELS={mobile:'Mobile',desktop:'Laptop or desktop',wired_headset:'Wired headset',bluetooth_headset:'Bluetooth headset',speakerphone:'Speakerphone'};

// Release gate for retailer go-live: whether the live checks (scripts/commerce-live-check.mjs) have passed for each
// connector, from deploy/commerce-live-checks.json. A warning, not a block; switching on is recorded in the audit log.
export function LiveChecks({checks}){
 if(!checks)return <span className="mt-1 block text-xs text-muted-foreground" aria-label="Live checks">Live checks: the record could not be read.</span>;
 return <span className="mt-1 block space-y-1 text-xs" aria-label="Live checks">
  {checks.connectors.map(c=><span key={c.connector} className={'block '+(c.passed?'text-emerald-800':'text-amber-800')}>{c.label}{c.in_use?' (chosen by this customer)':''}: {c.passed?'live checks passed on '+c.date+' ('+(c.connector==='shopify'?c.store:c.account)+'), recorded by '+c.recorded_by+'.':'live checks not passed. '+c.problem}</span>)}
  {checks.warning&&<span role="note" className="block rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-amber-900">{checks.warning}</span>}
 </span>;
}

export default function StaffControlsPanel({workspace,onChange}){
 const [data,setData]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[tuningClass,setTuningClass]=useState('');
 const load=()=>base44.functions.invoke('manageStaffControls',{action:'get',workspaceId:workspace.id}).then(({data})=>{setData(data);setDraft({...data.settings,capabilities:data.features.filter(f=>f.enabled).map(f=>f.key)});}).catch(err=>setError(err?.response?.data?.error||'Staff controls could not be loaded.'));
 useEffect(()=>{setData(null);setError('');load();},[workspace.id]);
 if(error&&!data)return <section className="mt-5 rounded-lg border p-4"><p role="alert" className="text-sm text-destructive">{error}</p></section>;
 if(!data||!draft)return <section className="mt-5 rounded-lg border p-4"><p className="text-sm text-muted-foreground">Loading staff controls…</p></section>;
 const run=async(body,done)=>{setBusy(true);setError('');setMessage('');try{const {data:result}=await base44.functions.invoke('manageStaffControls',{workspaceId:workspace.id,...body});done?.(result);}catch(err){setError(err?.response?.data?.error||'The change could not be saved.');}finally{setBusy(false);}};
 const save=()=>run({action:'save',values:{capabilities:draft.capabilities,native_claims_verify:draft.native_claims_verify,realtime_voice_name:draft.realtime_voice_name,daily_message_limit:draft.daily_message_limit,minute_message_limit:draft.minute_message_limit,
  voice_hard_cap:draft.voice_hard_cap,voice_alert_calls:draft.voice_alert_calls,conversation_message_alert:draft.conversation_message_alert,visitor_minute_limit:draft.visitor_minute_limit,voice_call_minutes:draft.voice_call_minutes,price_max_age_days:draft.price_max_age_days,credit_tokens:draft.credit_tokens,voice_tuning:draft.voice_tuning,conversation_web_separation:draft.conversation_web_separation}},
  result=>{setData(d=>({...result,commerceLiveChecks:result.commerceLiveChecks??d?.commerceLiveChecks}));setDraft({...result.settings,capabilities:result.features.filter(f=>f.enabled).map(f=>f.key)});onChange?.(result.workspace);setMessage('Saved. The customer sees the change on their next page load.'+(result.warning?' Warning: '+result.warning+' This was recorded in the staff audit log.':''));});
 const toggle=key=>setDraft(d=>({...d,capabilities:d.capabilities.includes(key)?d.capabilities.filter(item=>item!==key&&!(key==='native_voice_v1'&&item==='native_claims_v1')):[...d.capabilities,key]}));
 const tuning=draft.voice_tuning||{},section=tuningClass?(tuning.classes?.[tuningClass]||{}):tuning;
 const setTuning=(key,value)=>setDraft(d=>{const current=d.voice_tuning||{};const target=tuningClass?{...(current.classes?.[tuningClass]||{}),[key]:value}:{...current,[key]:value};
  return {...d,voice_tuning:tuningClass?{...current,classes:{...(current.classes||{}),[tuningClass]:target}}:{...target,...(current.classes?{classes:current.classes}:{})}};});
 const has=key=>draft.capabilities.includes(key);
 const live=data.liveEngine===true;
 return <section className="mt-5 space-y-5 rounded-lg border p-4" aria-label="Detent staff controls">
  <div><h3 className="font-semibold">Detent staff controls</h3><p className="mt-1 text-xs text-muted-foreground">Settings the customer cannot see or change. A feature runs only when it is on here and allowed in this environment. Plan features (Proactive messages, Live conversations, Detent Actions, Shop and payments) are off for every customer until ticked here; while off the customer does not see them at all. Every change is recorded in the staff audit log.</p></div>
  <fieldset><legend className="text-sm font-medium">Features</legend><ul className="mt-2 space-y-2">{data.features.filter(feature=>!(live&&OLDER_ENGINE_FEATURES.includes(feature.key))).map(feature=>{const disabled=busy||(feature.requires&&!has(feature.requires));return <li key={feature.key} className="flex items-start gap-3">
   <input id={'feature-'+feature.key} type="checkbox" className="mt-1" checked={has(feature.key)} disabled={disabled} onChange={()=>toggle(feature.key)}/>
   <label htmlFor={'feature-'+feature.key} className="text-sm"><span className="font-medium">{feature.label}</span> <span className={'ml-1 rounded-full px-2 py-0.5 text-xs '+(feature.environment?'bg-emerald-50 text-emerald-800':'bg-muted text-muted-foreground')}>{feature.entitlement?(feature.environment?'Plan feature: off unless ticked':'Plan feature: not allowed in this environment'):feature.environment?'Allowed in this environment':'Not allowed in this environment'}</span>
    <span className="block text-xs text-muted-foreground">{feature.detail}{feature.requires?' Needs '+data.features.find(f=>f.key===feature.requires)?.label+'.':''}</span>
    {feature.key==='commerce_v1'&&<LiveChecks checks={data.commerceLiveChecks}/>}</label></li>;})}</ul></fieldset>
  {(live||has('native_voice_v1'))&&<fieldset className="grid gap-3 sm:grid-cols-2"><legend className="text-sm font-medium">Live voice</legend>
   <label className="grid gap-1 text-sm">Live voice<select aria-label="Live voice" className="rounded-md border bg-background px-3 py-2" value={draft.realtime_voice_name} onChange={e=>setDraft({...draft,realtime_voice_name:e.target.value})}>{data.options.voices.map(voice=><option key={voice} value={voice}>{regionalVoice(voice)?.label||voice}</option>)}</select></label>
   {!live&&has('native_claims_v1')&&<label className="grid gap-1 text-sm">Claim checking<select aria-label="Claim checking" className="rounded-md border bg-background px-3 py-2" value={draft.native_claims_verify} onChange={e=>setDraft({...draft,native_claims_verify:e.target.value})}><option value="audio">Audio and transcript (safest, default)</option><option value="transcript">Transcript only (faster, not yet proven)</option></select></label>}
  </fieldset>}
  <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="text-sm font-medium">Limits</legend>{NUMBER_FIELDS.filter(([key])=>!(live&&OLDER_ENGINE_LIMITS.includes(key))).map(([key,label,help])=><label key={key} className="grid gap-1 text-sm">{label}<input type="number" min="0" aria-label={label} className="rounded-md border bg-background px-3 py-2" value={draft[key]??''} onChange={e=>setDraft({...draft,[key]:e.target.value})}/><span className="text-xs text-muted-foreground">{help}{Array.isArray(data.options?.limits?.[key])?' Maximum '+Number(data.options.limits[key][1]).toLocaleString('en-GB')+'.':''}</span></label>)}
   <p className="text-xs text-muted-foreground sm:col-span-2">Voice calls at once across the whole platform: {Number(data.settings.platform_voice_sessions).toLocaleString('en-GB')}, the measured capacity per server process times the number of processes (ENGAGE_VOICE_PER_PROCESS, ENGAGE_SERVING_PROCESSES; LIVE_VOICE_MAX_SESSIONS overrides). Staff are alerted at {Number(data.settings.platform_voice_alert).toLocaleString('en-GB')}.</p>
   {data.usage&&<div className="sm:col-span-2 rounded-md border p-3 text-sm" aria-label="Message usage today">
    <p><span className="font-medium">Today (UTC):</span> {Number(data.usage.used).toLocaleString('en-GB')} of {Number(data.usage.allowance).toLocaleString('en-GB')} visitor messages ({data.usage.percent}%).</p>
    {data.usage.alerts?.length?<ul className="mt-1 list-disc pl-5 text-xs">{data.usage.alerts.map(alert=><li key={alert.kind+alert.threshold}>{USAGE_ALERT_LABELS[alert.kind]||alert.kind}{alert.kind==='daily_messages'?' '+alert.threshold+'%':''}{alert.status==='failed'?' (email not delivered)':''}</li>)}</ul>:<p className="mt-1 text-xs text-muted-foreground">No usage alerts today.</p>}
   </div>}</fieldset>
  {live?<p className="text-xs text-muted-foreground">Voice tuning, kept answers and claim checking are not shown: the live assistant sets these itself.</p>:<fieldset><legend className="text-sm font-medium">Voice tuning</legend><p className="text-xs text-muted-foreground">Blank uses the default. Values are kept within safe limits. Use the Voice tuning report from Dev recordings before changing these.</p>
   <label className="mt-2 flex items-center gap-2 text-sm">Device<select aria-label="Tuning device" className="rounded-md border bg-background px-3 py-2" value={tuningClass} onChange={e=>setTuningClass(e.target.value)}><option value="">All devices</option>{data.options.device_classes.map(cls=><option key={cls} value={cls}>{CLASS_LABELS[cls]||cls}</option>)}</select></label>
   <div className="mt-2 grid gap-3 sm:grid-cols-3">{Object.entries(data.options.tuning_limits).map(([key,[min,max,fallback]])=><label key={key} className="grid gap-1 text-sm">{TUNING_LABELS[key]||key}<input type="number" min={min} max={max} aria-label={TUNING_LABELS[key]||key} placeholder={String(fallback)} className="rounded-md border bg-background px-3 py-2" value={section[key]??''} onChange={e=>setTuning(key,e.target.value===''?'':Number(e.target.value))}/><span className="text-xs text-muted-foreground">{min} to {max}</span></label>)}</div></fieldset>}
  {has('conversation_web_v1')&&<fieldset className="space-y-2"><legend className="text-sm font-medium">Conversation Web</legend>
   {has('conversation_web_v1')&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.conversation_web_separation} onChange={e=>setDraft({...draft,conversation_web_separation:e.target.checked})}/>The person who publishes must be different from the person who edited</label>}
  </fieldset>}
  <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={save}>{busy?'Saving…':'Save staff controls'}</Button>
   {!live&&<><Button size="sm" variant="outline" disabled={busy} onClick={()=>run({action:'refresh'},r=>setMessage(r.message))}>Refresh likely answers and recordings</Button>
   <Button size="sm" variant="outline" disabled={busy} onClick={()=>run({action:'clearAnswers'},r=>{setMessage(r.message);load();})}>Clear kept answers ({data.keptAnswers})</Button></>}</div>
  {message&&<p role="status" className="text-sm text-muted-foreground">{message}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </section>;
}
