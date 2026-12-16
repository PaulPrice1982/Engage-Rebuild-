import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import VoicePreview from './VoicePreview';
import {regionalVoice} from '../../server/shared/regional-voices.mjs';

const locales=['en-GB','en-US','en-AU','en-IE','fr-FR','de-DE','es-ES','it-IT','pt-PT','pt-BR','nl-NL','ar-SA','hi-IN','zh-CN','zh-TW','ja-JP','ko-KR'];
const zones=['Europe/London',...Intl.supportedValuesOf('timeZone').filter(zone=>zone!=='Europe/London')];

export default function TenantPreferences({workspace,onWorkspaceChange,adminMode=false}){
 const [data,setData]=useState(null),[form,setForm]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[saved,setSaved]=useState(false);
 useEffect(()=>{
  let active=true;
  setData(null);
  base44.functions.invoke('configureTenantPreferences',{workspaceId:workspace.id,action:'get'}).then(({data})=>{
   if(active){setData(data);setForm(data.settings);}
  }).catch(()=>{if(active)setError('Settings could not be loaded. Reload to retry.');});
  return()=>{active=false;};
 },[workspace.id]);
 const set=(key,value)=>{
  setSaved(false);
  setForm(current=>({...current,[key]:value,...(key==='speech_model'?{voice_name:data.catalog.voices[value][0]}:{})}));
 };
 const select=(key,label,values)=><label className="block space-y-2 text-sm" key={key}>
  <span>{label}</span>
  <select value={form[key]} onChange={e=>set(key,e.target.value)} className="h-11 w-full rounded-md border bg-background px-3">
   {values.map(item=><option key={typeof item==='string'?item:item.value} value={typeof item==='string'?item:item.value}>{item.label||item}</option>)}
  </select>
 </label>;
 async function save(event){
  event.preventDefault();setBusy(true);setError('');
  try{
   const {data:next}=await base44.functions.invoke('configureTenantPreferences',{workspaceId:workspace.id,action:'save',settings:form});
   onWorkspaceChange?.({...workspace,...next.workspace});setData(next);setForm(next.settings);setSaved(true);
  }catch(err){setError(err?.response?.data?.error||'Settings could not be saved.');}
  finally{setBusy(false);}
 }
 if(!data)return <p role={error?'alert':'status'}>{error||'Loading settings…'}</p>;
 const detailed=adminMode&&!!data.catalog.liveModels;
 const voices=data.catalog.voiceChoices||[];
 const voiceOptions=voices.some(item=>item.value===form.voice)?voices:[{value:form.voice||'',label:form.voice?'Current voice':'Choose a voice'},...voices];
 const withPreview=(picker,settings,ready)=><div className="flex items-start gap-2">
  <div className="min-w-0 flex-1">{picker}</div>
  <div className="pt-7"><VoicePreview key={workspace.id+JSON.stringify(settings)} workspaceId={workspace.id} settings={settings} disabled={!ready}/></div>
 </div>;
 return <form onSubmit={save} className="max-w-3xl space-y-6">
  {/* First-look review 08/12: the page title already says Voice & region, so no second heading here. */}
  <section className="space-y-3 rounded-md border p-4" aria-label="Voice">
   <h3 className="font-medium">Voice</h3>
   {data.catalog.realtimeVoices&&select('bridal_voice_provider','Live conversation provider',[{value:'openai-realtime',label:'OpenAI GPT-Realtime-2'},{value:'elevenlabs-speech-engine',label:'ElevenLabs Speech Engine'}])}
   {data.catalog.realtimeVoices&&withPreview(select('realtime_voice_name','GPT-Realtime-2 voice',data.catalog.realtimeVoices),{realtime_voice_name:form.realtime_voice_name},!!form.realtime_voice_name)}
   {detailed?<>
    {/* ElevenLabs is offered only where the server says it can run (Dev, live engine off). */}
    {data.catalog.elevenlabs&&select('voice_provider','Speech provider',[{value:'openai',label:'OpenAI'},{value:'elevenlabs',label:'ElevenLabs'}])}
    {data.catalog.elevenlabs&&form.voice_provider==='elevenlabs'?<>
     {data.catalog.elevenlabs.error&&<p role="status">{data.catalog.elevenlabs.error}</p>}
     {select('elevenlabs_model','Speech model',data.catalog.elevenlabs.models)}
     {withPreview(select('elevenlabs_voice_id','Voice',[{value:'',label:'Choose a voice'},...data.catalog.elevenlabs.voices]),{voice_provider:'elevenlabs',elevenlabs_model:form.elevenlabs_model,elevenlabs_voice_id:form.elevenlabs_voice_id},data.catalog.elevenlabs.voices.some(item=>item.value===form.elevenlabs_voice_id))}
    </>:<div className="grid gap-4 sm:grid-cols-2">
     {/* 09/12 fix: this is the voice of every live call (Try assistant and the website); an older saved voice stays listed. */}
     {/* 6.1.1 (POC 6cfe9c60): under the live engine the list includes the regional voices, with labels and Test voice. */}
     {data.liveEngine?withPreview(select('live_voice_name','Natural voice (live calls and Try assistant)',data.catalog.liveVoices.map(value=>regionalVoice(value)||value)),
      {voice:form.live_voice_name},data.catalog.liveVoices.includes(form.live_voice_name)):
      select('live_voice_name','Natural voice (live calls and Try assistant)',data.catalog.liveVoices.includes(form.live_voice_name)?data.catalog.liveVoices:[form.live_voice_name,...data.catalog.liveVoices])}
     {/* Under the live engine every call uses the live model and the natural voice, so these are not offered. */}
     {!data.liveEngine&&<>{select('speech_model','Speech model',data.catalog.speechModels)}
     {withPreview(select('voice_name','Standard voice',data.catalog.voices[form.speech_model]),{voice_provider:'openai',speech_model:form.speech_model,voice_name:form.voice_name},!!form.voice_name)}
     {select('transcription_model','Speech recognition',data.catalog.transcriptionModels)}</>}
    </div>}
   </>:<>{withPreview(select('voice','Assistant voice',voiceOptions),{voice:form.voice},voices.some(item=>item.value===form.voice))}{!voices.length&&<p role="status" className="text-sm text-muted-foreground">No alternative voices are available right now.</p>}</>}
   <p className="text-xs text-muted-foreground">Start a new voice session after changing the voice.</p>
  </section>
  <section className="space-y-3 rounded-md border p-4" aria-label="Region">
   <h3 className="font-medium">Region</h3>
   <div className="grid gap-5 sm:grid-cols-2">
    {select('regional_locale','Regional locale',locales.includes(form.regional_locale)?locales:[...locales,form.regional_locale])}
    {select('display_timezone','Display timezone',zones.includes(form.display_timezone)?zones:[form.display_timezone,...zones])}
    {select('date_format','Date format',[{value:'day_month_year',label:'Day / month / year'},{value:'month_day_year',label:'Month / day / year'},{value:'year_month_day',label:'Year / month / day'}])}
    {select('time_format','Time format',[{value:'12',label:'12 hour · 2.30pm'},{value:'24',label:'24 hour · 14:30'}])}
   </div>
   <p className="text-xs text-muted-foreground">Regional locale and date format change how numbers and dates appear in this Command Centre. The time format is also used by the assistant and in booking confirmation emails. Display timezone sets the days used in reports and charges; booking times use the timezone set on Calendar. The assistant speaks with a British accent unless you choose a regional voice, which keeps its own accent.</p>
  </section>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {saved&&<p role="status" className="text-sm">Settings saved.</p>}
  <Button disabled={busy}>{busy?'Saving…':'Save settings'}</Button>
 </form>;
}
