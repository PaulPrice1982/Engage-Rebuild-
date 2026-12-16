import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Switch} from '@/components/ui/switch';

// Build 6.1 (2026.12.16v0.16): Conversation behaviour for live voice, under Voice on Voice & region. Saved through
// manageVoiceConversation. The business's owner and admins can change it (and Detent staff); other users see it
// read-only. Reset to recommended restores the tuned settings every business uses unless it changes them. Changes
// apply to the next voice call. MCP servers: Detent staff switch them on per business; even then they are Coming soon.
const MODE_LABELS={recommended:'Recommended (chosen by device)',server_vad:'Pause based (server VAD)',semantic_vad:'Meaning based (semantic VAD)'};
const EAGER_LABELS={low:'Low: waits longest',medium:'Medium',high:'High: answers soonest',auto:'Automatic'};

export default function VoiceConversationSettings({workspace}){
 const [data,setData]=useState(null),[form,setForm]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const apply=next=>{setData(next);setForm({...next.settings,idle_seconds:next.settings.idle_timeout_ms?String(next.settings.idle_timeout_ms/1000):''});};
 useEffect(()=>{
  let active=true;setData(null);setError('');
  base44.functions.invoke('manageVoiceConversation',{workspaceId:workspace.id,action:'get'}).then(({data})=>{if(active)apply(data);})
   .catch(()=>{if(active)setError('Conversation behaviour could not be loaded. Reload to retry.');});
  return()=>{active=false;};
 },[workspace.id]);
 if(!data||!form)return <p role={error?'alert':'status'} className="text-sm">{error||'Loading conversation behaviour…'}</p>;
 const readOnly=!data.canEdit||busy,limits=data.limits;
 const set=(key,value)=>{setNotice('');setForm(current=>({...current,[key]:value}));};
 const serverVad=form.mode!=='semantic_vad',semanticVad=form.mode!=='server_vad';
 const call=async(action,extra={})=>{
  setBusy(true);setError('');setNotice('');
  try{const {data:next}=await base44.functions.invoke('manageVoiceConversation',{workspaceId:workspace.id,action,...extra});apply(next);setNotice(action==='reset'?'Recommended settings restored. They apply from the next voice call.':'Saved. The changes apply from the next voice call.');}
  catch(e){setError(e?.response?.data?.error||'The change could not be saved. Please retry.');}
  finally{setBusy(false);}
 };
 const save=event=>{event.preventDefault();
  const idle=String(form.idle_seconds??'').trim();
  call('save',{settings:{mode:form.mode,threshold:Number(form.threshold),prefix_padding_ms:Number(form.prefix_padding_ms),silence_duration_ms:Number(form.silence_duration_ms),
   eagerness:form.eagerness,idle_timeout_ms:idle?Number(idle)*1000:null,functions_off:form.functions_off}});};
 const number=(key,label,help,limit,{scale=1,unit='',disabled=false}={})=><label className="block space-y-1 text-sm" key={key}>
  <span className="font-medium">{label}</span>
  <input type="number" name={key} inputMode="decimal" className="h-11 w-full rounded-md border bg-background px-3" value={form[key]??''} disabled={readOnly||disabled}
   min={limit.min/scale} max={limit.max/scale} step={limit.step/scale} onChange={e=>set(key,e.target.value)} aria-describedby={'vc-'+key+'-help'}/>
  <span id={'vc-'+key+'-help'} className="block text-xs text-muted-foreground">{help} Between {limit.min/scale} and {limit.max/scale}{unit}.</span>
 </label>;
 const toggle=(key,on)=>set('functions_off',on?form.functions_off.filter(item=>item!==key):[...form.functions_off,key]);
 return <form onSubmit={save} className="max-w-3xl space-y-4 rounded-md border p-4" aria-label="Conversation behaviour" data-voice-conversation="">
  <div className="space-y-1">
   <h3 className="font-medium">Conversation behaviour</h3>
   <p className="text-xs text-muted-foreground">How the assistant listens and takes turns in a live voice call. The recommended settings are tuned for phones, tablets and computers; change them only if visitors are cut off or wait too long. Changes apply from the next voice call.</p>
   {!data.canEdit&&<p role="status" className="text-xs">Only the account owner or an admin can change these settings.</p>}
  </div>
  <div className="flex min-h-11 items-start gap-3 text-sm">
   <Switch id="vc-auto" checked={true} disabled={true} aria-describedby="vc-auto-help"/>
   <span><strong>Automatic turn detection</strong><br/><span id="vc-auto-help" className="text-muted-foreground">On. The assistant notices when the visitor has finished speaking. It stays on because the website widget has no press-to-talk button.</span></span>
  </div>
  <label className="block space-y-1 text-sm">
   <span className="font-medium">Turn detection type</span>
   <select name="mode" value={form.mode} disabled={readOnly} onChange={e=>set('mode',e.target.value)} className="h-11 w-full rounded-md border bg-background px-3" aria-describedby="vc-mode-help">
    {data.modes.map(value=><option key={value} value={value}>{MODE_LABELS[value]||value}</option>)}
   </select>
   <span id="vc-mode-help" className="block text-xs text-muted-foreground">Recommended uses pause based detection on loudspeakers (phones, tablets and computers) and meaning based detection on headsets. Pause based waits for a set silence. Meaning based listens for a finished sentence. On Recommended, a phone on its own speaker ignores taps, scrolling and short noises, and stops talking only when the visitor really speaks; it uses threshold 0.8 and 400 ms padding unless you set your own.</span>
  </label>
  <div className="grid gap-4 sm:grid-cols-2">
   {number('threshold','Threshold','How loud speech must be to count. Raise it in a noisy room.',limits.threshold,{disabled:!serverVad})}
   {number('prefix_padding_ms','Prefix padding (ms)','Audio kept from just before the visitor starts speaking, so the first word is not lost.',limits.prefix_padding_ms,{unit:' ms',disabled:!serverVad})}
   {number('silence_duration_ms','Silence duration (ms)','How long a pause ends the visitor\'s turn. Shorter answers sooner but can cut people off.',limits.silence_duration_ms,{unit:' ms',disabled:!serverVad})}
   {number('idle_seconds','Idle timeout (seconds)','Off by default. If the visitor says nothing for this long after a reply, the assistant speaks again to check they are still there, without waiting for them; it is off by default because the recommended pacing and holding lines are tuned without it. Leave empty for off. Works with pause based detection only.',limits.idle_timeout_ms,{scale:1000,unit:' seconds',disabled:!serverVad})}
   <label className="block space-y-1 text-sm">
    <span className="font-medium">Eagerness</span>
    <select name="eagerness" value={form.eagerness} disabled={readOnly||!semanticVad} onChange={e=>set('eagerness',e.target.value)} className="h-11 w-full rounded-md border bg-background px-3" aria-describedby="vc-eager-help">
     {data.eagerness.map(value=><option key={value} value={value}>{EAGER_LABELS[value]||value}</option>)}
    </select>
    <span id="vc-eager-help" className="block text-xs text-muted-foreground">For meaning based detection: how quickly the assistant replies once the visitor seems to have finished.</span>
   </label>
  </div>
  <fieldset className="space-y-2" aria-describedby="vc-functions-help">
   <legend className="font-medium text-sm">Tools and functions</legend>
   <p id="vc-functions-help" className="text-xs text-muted-foreground">What the voice assistant can do during a call. A function only runs when it is also set up for your business.</p>
   {data.functions.map(item=>{const on=!form.functions_off.includes(item.key);return <label key={item.key} className="flex min-h-11 items-start gap-3 text-sm" data-voice-function={item.key}>
    <Switch checked={on} disabled={readOnly||item.locked} aria-label={item.label} onCheckedChange={next=>toggle(item.key,next===true)}/>
    <span><strong>{item.label}</strong><br/><span className="text-muted-foreground">{item.help}{item.booking?(data.moveBookings?' Moving a confirmed booking stays with your team (Let your team move bookings is on, on Calendar).':' Moving bookings is switched off on Calendar.'):''}</span>{item.warning&&<span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300" data-function-warning={item.key}>Warning: {item.warning}</span>}</span>
   </label>;})}
  </fieldset>
  <section className="space-y-1 rounded-md border p-3" aria-label="MCP servers" data-mcp-servers={data.mcp.allowed?'allowed':'gated'}>
   <h4 className="font-medium text-sm">MCP servers</h4>
   <p className="text-xs text-muted-foreground">{data.mcp.message}</p>
   {data.mcp.allowed&&<Button type="button" variant="outline" disabled={true}>Add MCP server (coming soon)</Button>}
   {data.staff&&<label className="flex min-h-11 items-start gap-3 text-sm" data-mcp-gate="">
    <Switch checked={data.mcp.allowed} disabled={busy} aria-label="MCP servers allowed" onCheckedChange={next=>call('set_mcp_gate',{allowed:next===true})}/>
    <span><strong>MCP servers allowed</strong> (Detent staff only)<br/><span className="text-muted-foreground">Off for every business until you switch it on. Each change is recorded in the staff audit log.</span></span>
   </label>}
  </section>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
  {data.canEdit&&<div className="flex flex-wrap gap-2">
   <Button disabled={busy}>{busy?'Saving…':'Save conversation behaviour'}</Button>
   <Button type="button" variant="outline" disabled={busy||!data.customised} onClick={()=>call('reset')}>Reset to recommended</Button>
  </div>}
 </form>;
}
