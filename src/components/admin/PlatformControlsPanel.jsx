import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {formatDate} from '@/lib/format';
import {PlatformSwitchCard} from '@/components/AssistantSwitch';

// Detent only. What this environment allows (ENGAGE_CAPABILITIES), provider readiness, the server switches that
// affect speed, and the queue of customer upgrade and credit requests. Read-only: the environment is changed in the
// deployment settings, and each customer's features are switched on under the customer's AI & voice section.
const NAMES={guided_handoff:'Guided handoff',voice_forms:'Spoken request forms',live_voice:'Live voice',elevenlabs:'ElevenLabs voices',platform_guardrails:'Platform guardrails',conversation_examples:'Conversation examples',
 conversation_web_v1:'Conversation Web',native_voice_v1:'Continuous voice (pilot)',native_claims_v1:'One voice from start to finish (pilot)',small_talk_v1:'Small talk',streaming_answers_v1:'Streamed answers (reporting only; STREAM_ANSWERS switches streaming)',commerce_v1:'Shop and payments'};
const on=value=>value?'On':'Off';

export default function PlatformControlsPanel(){
 const [platform,setPlatform]=useState(null),[requests,setRequests]=useState(null),[error,setError]=useState('');
 useEffect(()=>{let current=true;
  base44.functions.invoke('manageStaffControls',{action:'platform'}).then(({data})=>{if(current)setPlatform(data);}).catch(err=>{if(current)setError(err?.response?.data?.error||'Platform settings could not be loaded.');});
  base44.functions.invoke('manageStaffControls',{action:'requests'}).then(({data})=>{if(current)setRequests(data.requests||[]);}).catch(()=>{if(current)setRequests([]);});
  return()=>{current=false;};},[]);
 // The platform kill switch loads on its own, so it is there even when the rest of this panel cannot load.
 if(error||!platform)return <section className="grid gap-5 lg:grid-cols-2" aria-label="Platform settings"><PlatformSwitchCard/>{error?<p role="alert" className="text-sm text-destructive">{error}</p>:<p className="text-sm text-muted-foreground">Loading platform settings…</p>}</section>;
 const open=(requests||[]).filter(item=>item.status!=='closed'&&item.status!=='resolved');
 return <section className="grid gap-5 lg:grid-cols-2" aria-label="Platform settings">
  {/* Spec v3.2 C1: the whole-platform kill switch comes first, so it can be found quickly. */}
  <PlatformSwitchCard/>
  <article className="rounded-lg border p-5"><h3 className="font-semibold">Features allowed in this environment</h3>
   <p className="mt-1 text-xs text-muted-foreground">{platform.configured?'Set by ENGAGE_CAPABILITIES. Setting it replaces the defaults, so list every feature this environment needs.':'ENGAGE_CAPABILITIES is not set, so the built-in defaults for this address apply.'} Customer features also need switching on for each customer under AI & voice.</p>
   {(platform.warnings||[]).map(text=><p key={text} role="alert" className="mt-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">{text}</p>)}
   {platform.production&&<p className="mt-2 text-xs text-muted-foreground">Production setting: <code className="break-all">ENGAGE_CAPABILITIES={platform.production.join(',')}</code>. Proactive messages, Live conversations and Detent Actions are not environment features: they are off for every customer until switched on for that customer under AI &amp; voice.</p>}
   <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">{platform.capabilities.map(item=><li key={item.key} className="flex items-center justify-between gap-2 rounded border px-3 py-1.5"><span>{NAMES[item.key]||item.key}{item.tenant?<span className="text-xs text-muted-foreground"> · per customer</span>:''}</span><span className={item.enabled?'text-emerald-700':'text-muted-foreground'}>{on(item.enabled)}</span></li>)}</ul>
  </article>
  <article className="rounded-lg border p-5"><h3 className="font-semibold">Speed and providers</h3>
   <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
    {[['OpenAI key',on(platform.providers.openai)],['ElevenLabs key',on(platform.providers.elevenlabs)],['Kept answers',on(platform.switches.answer_cache)],['Answer likely questions in advance',platform.switches.answer_warm?'On, up to '+platform.switches.answer_warm_limit+' questions':'Off'],
     ['Pre-recorded wording',on(platform.switches.speech_cache)],['One-voice claim checking',platform.switches.native_claims_verify==='transcript'?'Transcript only':'Audio and transcript'],['Live voice sessions (platform)',platform.switches.live_voice_max_sessions],['Voice tuning override',on(platform.switches.voice_tuning)]]
     .map(([label,value])=><div key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>)}
   </dl>
  </article>
  <article className="rounded-lg border p-5 lg:col-span-2"><h3 className="font-semibold">Upgrade and credit requests</h3>
   {requests===null?<p className="mt-2 text-sm text-muted-foreground">Loading…</p>:!requests.length?<p className="mt-2 text-sm text-muted-foreground">No requests yet.</p>:
    <div className="mt-3 overflow-x-auto"><table className="w-full min-w-[520px] text-sm"><thead><tr className="border-b text-left text-xs text-muted-foreground"><th className="py-2 pr-3 font-medium">Customer</th><th className="py-2 pr-3 font-medium">Request</th><th className="py-2 pr-3 font-medium">Status</th><th className="py-2 font-medium">Received</th></tr></thead>
     <tbody>{requests.slice(0,50).map(item=><tr key={item.id} className="border-b last:border-0"><td className="py-2 pr-3"><a className="underline" href={'/admin/customers/'+encodeURIComponent(item.workspace_id)}>{item.business_name||item.workspace_id}</a></td><td className="py-2 pr-3">{item.kind==='upgrade'?'Plan upgrade':'Extra credit'}</td><td className="py-2 pr-3">{item.status}</td><td className="py-2">{formatDate(item.created_date,{})}</td></tr>)}</tbody></table>
     <p className="mt-2 text-xs text-muted-foreground">{open.length} open. Each customer's requests are also under their Usage & data section.</p></div>}
  </article>
 </section>;
}
