import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {regionalVoice,agentRegionalVoice} from '../../../server/shared/regional-voices.mjs';
import {Button} from '@/components/ui/button';
export default function TenantAISettings({workspace,onWorkspaceChange}){
 const [voiceEdited,setVoiceEdited]=useState(false);
 const [config,setConfig]=useState(null),[form,setForm]=useState(null),[error,setError]=useState(''),[saving,setSaving]=useState(false),[saved,setSaved]=useState(false);
 useEffect(()=>{let active=true;base44.functions.invoke('getAIIntegrationStatus',{}).then(({data})=>{if(active){setConfig(data);const next=Object.fromEntries(Object.entries(data.defaults).map(([k,v])=>[k,workspace[k]??v]));
   // Under the live assistant the voice shown is the voice live calls use now (it can differ from the stored assistant voice).
   if(data.liveEngine===true&&Array.isArray(data.realtimeVoices)&&data.realtimeVoices.includes(workspace.realtime_voice_name))next.voice_name=workspace.realtime_voice_name;
   // 6.1.1 (POC 6cfe9c60): a chosen regional voice is the voice of live calls.
   if(data.liveEngine===true&&agentRegionalVoice(workspace))next.voice_name=workspace.live_voice_name;
   setForm(next);setVoiceEdited(false);}}).catch(()=>{if(active)setError('Could not load AI settings. Refresh to retry.');});return()=>{active=false;};},[workspace]);
 const change=(key,value)=>{setSaved(false);if(key==='voice_name'||(key==='speech_model'&&!config.catalog.voices[value].includes(form.voice_name)))setVoiceEdited(true);setForm(prev=>{const next={...prev,[key]:value};if(key==='answer_provider')next.answer_model=config.catalog.answer_models[value][0];if(key==='speech_model'&&!config.catalog.voices[value].includes(next.voice_name)){next.voice_name=config.catalog.voices[value][0];}return next;});};
 async function save(event){event.preventDefault();setSaving(true);setError('');setSaved(false);try{const {data}=await base44.functions.invoke('configureTenantAI',{workspaceId:workspace.id,
  // The voice is sent only when it was changed here, so saving another setting never moves live calls to another voice.
  // Under the live engine a changed voice is sent as the live call voice, so a regional voice can be chosen here too.
  ...(voiceEdited&&config.liveEngine?{liveVoice:form.voice_name}:{}),
  settings:voiceEdited&&!config.liveEngine?form:Object.fromEntries(Object.entries(form).filter(([k])=>k!=='voice_name')),voiceChanged:voiceEdited});setVoiceEdited(false);onWorkspaceChange(data.workspace);setSaved(true);}catch(err){setError(err?.response?.data?.error||'Could not save AI settings.');}finally{setSaving(false);}}
 const live=config?.liveEngine===true;
 if(!form)return <p role={error?'alert':undefined}>{error||'Loading AI configuration…'}</p>;
 const field=(key,label,options)=><label className="block space-y-2" key={key}><span className="text-sm font-medium">{label}</span><select className="flex h-11 w-full rounded-sm border border-border bg-background px-3 text-sm" value={form[key]} onChange={event=>change(key,event.target.value)}>{options.map(value=><option key={value} value={value}>{value==='base44'?'Engage managed answers':value==='openai'?'OpenAI (shared integration)':value==='anthropic'?'Anthropic / Claude (shared integration)':(key==='voice_name'?regionalVoice(value)?.label:null)||value}</option>)}</select></label>;
 return <form onSubmit={save} className="max-w-2xl space-y-6"><div><p className="mt-3 text-sm text-muted-foreground">Choose this customer’s answer models and enable voice. Customers choose supported voices in Voice & region.</p></div>
 <div className="rounded-sm border p-4 text-sm">{config.providers?.[form.answer_provider]?.configured?'Selected answer provider key is configured.':'Selected answer provider is awaiting an API key.'} Natural conversation uses the OpenAI connection for listening and conversation control. Spoken output can use ElevenLabs. <a className="underline" href={form.answer_provider==='anthropic'?'/admin/integrations/anthropic':'/admin/integrations'}>Open integration settings</a></div>
 {/* Under the live engine every reply and call uses the live model, so the model choices below are not offered. */}
 {live?<p className="text-xs text-muted-foreground">Answer, speech and recognition models are not shown: the live assistant uses its own model for every reply and call. The assistant voice below is the voice of live calls and Try assistant.</p>:<>
 {field('answer_provider','Answer provider',config.catalog.answer_provider)}
 {field('answer_model','Answer model',config.catalog.answer_models[form.answer_provider]||config.catalog.answer_models.openai)}</>}
 <label className="flex items-center gap-3 text-sm font-medium"><input type="checkbox" checked={form.voice_enabled} onChange={event=>change('voice_enabled',event.target.checked)}/>Enable voice conversations</label>
 {!live&&import.meta.env.VITE_DEPLOYMENT_ENV==='Dev'&&<p className="text-xs text-muted-foreground">Natural conversation uses the selection saved in Voice & region. The model and voice settings below apply to Standard voice.</p>}
 {!live&&<div className="grid gap-5 sm:grid-cols-2">{field('transcription_model','Speech recognition model',config.catalog.transcription_model)}{field('speech_model','Speech generation model',config.catalog.speech_model)}</div>}
 {field('voice_name','Assistant voice',live&&Array.isArray(config.realtimeVoices)?[...new Set([...config.realtimeVoices,...(config.regionalVoices||[]),form.voice_name])]:config.catalog.voices[form.speech_model])}
 <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">How voice works</summary><p className="mt-2">OpenAI handles speech input. The selected voice provider reads answers aloud. Answers use approved knowledge and the selected AI provider. Text transcripts are saved in this customer’s conversation history. Model availability depends on the provider account.</p></details>
 {error&&<p role="alert" className="text-sm text-rose-600">{error}</p>}{saved&&<p role="status" className="text-sm">AI and voice settings saved.</p>}<Button disabled={saving}>{saving?'Saving…':'Save AI & voice settings'}</Button></form>;
}
