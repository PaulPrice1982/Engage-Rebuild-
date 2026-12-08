import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// Detent only. Every server setting for this customer that previously had no screen: feature switches, limits,
// live voice, one-voice checking, voice tuning, Conversation Web publishing rule, kept answers and pre-recording.
// The server validates and clamps every value (manageStaffControls).
const NUMBER_FIELDS=[
 ['daily_message_limit','Visitor messages per day','Default 500.'],
 ['minute_message_limit','Visitor messages per minute','Default 20. Each visitor is also limited on their own.'],
 ['live_voice_session_limit','Live voice sessions at once','Default 2, maximum 10.'],
 ['price_max_age_days','Price age limit (days)','0 means no limit. When set, prices older than this are not quoted.'],
 ['credit_tokens','Credit tokens','Extra model tokens on top of the monthly allowance.'],
];
const TUNING_LABELS={confirm_ms:'Interruption confirm (ms)',spelling_wait_ms:'Spelling wait (ms)',progress_delay_ms:'Holding reply after (ms)',speaker_silence_ms:'End of speech silence (ms)',spelling_silence_ms:'Spelling silence (ms)'};
const CLASS_LABELS={mobile:'Mobile',desktop:'Laptop or desktop',wired_headset:'Wired headset',bluetooth_headset:'Bluetooth headset',speakerphone:'Speakerphone'};

export default function StaffControlsPanel({workspace,onChange}){
 const [data,setData]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[tuningClass,setTuningClass]=useState('');
 const load=()=>base44.functions.invoke('manageStaffControls',{action:'get',workspaceId:workspace.id}).then(({data})=>{setData(data);setDraft({...data.settings,capabilities:data.features.filter(f=>f.enabled).map(f=>f.key)});}).catch(err=>setError(err?.response?.data?.error||'Staff controls could not be loaded.'));
 useEffect(()=>{setData(null);setError('');load();},[workspace.id]);
 if(error&&!data)return <section className="mt-5 rounded-lg border p-4"><p role="alert" className="text-sm text-destructive">{error}</p></section>;
 if(!data||!draft)return <section className="mt-5 rounded-lg border p-4"><p className="text-sm text-muted-foreground">Loading staff controls…</p></section>;
 const run=async(body,done)=>{setBusy(true);setError('');setMessage('');try{const {data:result}=await base44.functions.invoke('manageStaffControls',{workspaceId:workspace.id,...body});done?.(result);}catch(err){setError(err?.response?.data?.error||'The change could not be saved.');}finally{setBusy(false);}};
 const save=()=>run({action:'save',values:{capabilities:draft.capabilities,native_claims_verify:draft.native_claims_verify,realtime_voice_name:draft.realtime_voice_name,daily_message_limit:draft.daily_message_limit,minute_message_limit:draft.minute_message_limit,
  live_voice_session_limit:draft.live_voice_session_limit,price_max_age_days:draft.price_max_age_days,credit_tokens:draft.credit_tokens,voice_tuning:draft.voice_tuning,conversation_web_separation:draft.conversation_web_separation}},
  result=>{setData(result);setDraft({...result.settings,capabilities:result.features.filter(f=>f.enabled).map(f=>f.key)});onChange?.(result.workspace);setMessage('Saved. The customer sees the change on their next page load.');});
 const toggle=key=>setDraft(d=>({...d,capabilities:d.capabilities.includes(key)?d.capabilities.filter(item=>item!==key&&!(key==='native_voice_v1'&&item==='native_claims_v1')):[...d.capabilities,key]}));
 const tuning=draft.voice_tuning||{},section=tuningClass?(tuning.classes?.[tuningClass]||{}):tuning;
 const setTuning=(key,value)=>setDraft(d=>{const current=d.voice_tuning||{};const target=tuningClass?{...(current.classes?.[tuningClass]||{}),[key]:value}:{...current,[key]:value};
  return {...d,voice_tuning:tuningClass?{...current,classes:{...(current.classes||{}),[tuningClass]:target}}:{...target,...(current.classes?{classes:current.classes}:{})}};});
 const has=key=>draft.capabilities.includes(key);
 return <section className="mt-5 space-y-5 rounded-lg border p-4" aria-label="Detent staff controls">
  <div><h3 className="font-semibold">Detent staff controls</h3><p className="mt-1 text-xs text-muted-foreground">Settings the customer cannot see or change. A feature runs only when it is on here and allowed in this environment. Plan features (Proactive messages, Live conversations, Detent Actions, Shop and payments) are off for every customer until ticked here; while off the customer does not see them at all. Every change is recorded in the staff audit log.</p></div>
  <fieldset><legend className="text-sm font-medium">Features</legend><ul className="mt-2 space-y-2">{data.features.map(feature=>{const disabled=busy||(feature.requires&&!has(feature.requires));return <li key={feature.key} className="flex items-start gap-3">
   <input id={'feature-'+feature.key} type="checkbox" className="mt-1" checked={has(feature.key)} disabled={disabled} onChange={()=>toggle(feature.key)}/>
   <label htmlFor={'feature-'+feature.key} className="text-sm"><span className="font-medium">{feature.label}</span> <span className={'ml-1 rounded-full px-2 py-0.5 text-xs '+(feature.environment?'bg-emerald-50 text-emerald-800':'bg-muted text-muted-foreground')}>{feature.entitlement?(feature.environment?'Plan feature: off unless ticked':'Plan feature: not allowed in this environment'):feature.environment?'Allowed in this environment':'Not allowed in this environment'}</span>
    <span className="block text-xs text-muted-foreground">{feature.detail}{feature.requires?' Needs '+data.features.find(f=>f.key===feature.requires)?.label+'.':''}</span></label></li>;})}</ul></fieldset>
  {has('native_voice_v1')&&<fieldset className="grid gap-3 sm:grid-cols-2"><legend className="text-sm font-medium">Live voice</legend>
   <label className="grid gap-1 text-sm">Live voice<select aria-label="Live voice" className="rounded-md border bg-background px-3 py-2" value={draft.realtime_voice_name} onChange={e=>setDraft({...draft,realtime_voice_name:e.target.value})}>{data.options.voices.map(voice=><option key={voice} value={voice}>{voice}</option>)}</select></label>
   {has('native_claims_v1')&&<label className="grid gap-1 text-sm">Claim checking<select aria-label="Claim checking" className="rounded-md border bg-background px-3 py-2" value={draft.native_claims_verify} onChange={e=>setDraft({...draft,native_claims_verify:e.target.value})}><option value="audio">Audio and transcript (safest, default)</option><option value="transcript">Transcript only (faster, not yet proven)</option></select></label>}
  </fieldset>}
  <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="text-sm font-medium">Limits</legend>{NUMBER_FIELDS.map(([key,label,help])=><label key={key} className="grid gap-1 text-sm">{label}<input type="number" min="0" aria-label={label} className="rounded-md border bg-background px-3 py-2" value={draft[key]??''} onChange={e=>setDraft({...draft,[key]:e.target.value})}/><span className="text-xs text-muted-foreground">{help}{Array.isArray(data.options?.limits?.[key])?' Maximum '+Number(data.options.limits[key][1]).toLocaleString('en-GB')+'.':''}</span></label>)}
   <p className="text-xs text-muted-foreground sm:col-span-2">Live voice sessions across the whole platform: {data.settings.platform_voice_sessions}.</p></fieldset>
  <fieldset><legend className="text-sm font-medium">Voice tuning</legend><p className="text-xs text-muted-foreground">Blank uses the default. Values are kept within safe limits. Use the Voice tuning report from Dev recordings before changing these.</p>
   <label className="mt-2 flex items-center gap-2 text-sm">Device<select aria-label="Tuning device" className="rounded-md border bg-background px-3 py-2" value={tuningClass} onChange={e=>setTuningClass(e.target.value)}><option value="">All devices</option>{data.options.device_classes.map(cls=><option key={cls} value={cls}>{CLASS_LABELS[cls]||cls}</option>)}</select></label>
   <div className="mt-2 grid gap-3 sm:grid-cols-3">{Object.entries(data.options.tuning_limits).map(([key,[min,max,fallback]])=><label key={key} className="grid gap-1 text-sm">{TUNING_LABELS[key]||key}<input type="number" min={min} max={max} aria-label={TUNING_LABELS[key]||key} placeholder={String(fallback)} className="rounded-md border bg-background px-3 py-2" value={section[key]??''} onChange={e=>setTuning(key,e.target.value===''?'':Number(e.target.value))}/><span className="text-xs text-muted-foreground">{min} to {max}</span></label>)}</div></fieldset>
  {has('conversation_web_v1')&&<fieldset className="space-y-2"><legend className="text-sm font-medium">Conversation Web</legend>
   {has('conversation_web_v1')&&<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.conversation_web_separation} onChange={e=>setDraft({...draft,conversation_web_separation:e.target.checked})}/>The person who publishes must be different from the person who edited</label>}
  </fieldset>}
  <div className="flex flex-wrap gap-2"><Button size="sm" disabled={busy} onClick={save}>{busy?'Saving…':'Save staff controls'}</Button>
   <Button size="sm" variant="outline" disabled={busy} onClick={()=>run({action:'refresh'},r=>setMessage(r.message))}>Refresh likely answers and recordings</Button>
   <Button size="sm" variant="outline" disabled={busy} onClick={()=>run({action:'clearAnswers'},r=>{setMessage(r.message);load();})}>Clear kept answers ({data.keptAnswers})</Button></div>
  {message&&<p role="status" className="text-sm text-muted-foreground">{message}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </section>;
}
