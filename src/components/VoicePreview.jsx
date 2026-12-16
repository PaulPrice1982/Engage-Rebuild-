import {useEffect,useRef,useState} from 'react';
import {Volume2} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// 2026.12.16 voice speed: the sample for a voice is fetched as soon as the voice is chosen (this component is mounted
// again for every choice) and kept for the page's lifetime, so Test voice plays at once and a voice chosen again is
// never fetched twice. A failed fetch is forgotten, so pressing Test voice tries again and shows the error.
const samples=new Map();
const MAX_SAMPLES=24;
export function fetchVoiceSample(workspaceId,settings,invoke=base44.functions.invoke){
 const key=workspaceId+'\n'+JSON.stringify(settings);
 if(samples.has(key)){const held=samples.get(key);samples.delete(key);samples.set(key,held);return held;}
 const request=invoke('configureTenantPreferences',{workspaceId,action:'preview',settings}).then(({data})=>{
  if(!['audio/mpeg','audio/wav'].includes(data?.mimeType)||!data.audio)throw Error('No playable audio returned.');
  return data;
 });
 request.catch(()=>{if(samples.get(key)===request)samples.delete(key);});
 samples.set(key,request);
 while(samples.size>MAX_SAMPLES)samples.delete(samples.keys().next().value);
 return request;
}

export default function VoicePreview({workspaceId,settings,disabled=false}){
 const audio=useRef(null),active=useRef(false),pending=useRef(false);
 const [state,setState]=useState('idle'),[error,setError]=useState(''),[sample,setSample]=useState('');
 useEffect(()=>{
  active.current=true;
  return ()=>{
   active.current=false;
   const clip=audio.current;
   if(clip){clip.onended=null;clip.onerror=null;clip.pause();}
  };
 },[]);
 // Fetch the chosen voice's sample in the background; errors are shown only when Test voice is pressed.
 useEffect(()=>{if(!disabled&&workspaceId)fetchVoiceSample(workspaceId,settings).catch(()=>{});},[]);

 async function play(){
  if(pending.current)return;
  if(state==='playing'){
   audio.current.pause();
   audio.current.currentTime=0;
   setState('idle');
   return;
  }
  pending.current=true;
  setState('loading');
  setError('');
  try{
   if(!audio.current){
    const data=await fetchVoiceSample(workspaceId,settings);
    if(!active.current)return;
    const clip=new Audio('data:'+data.mimeType+';base64,'+data.audio);
    clip.onended=()=>{if(active.current)setState('idle');};
    clip.onerror=()=>{if(active.current){audio.current=null;setState('idle');setError('The sample couldn’t be played. Try again.');}};
    audio.current=clip;
    setSample(data.sample||'');
   }
   try{
    const clip=audio.current;
    setState('playing');
    await clip.play();
   }catch(error){
    if(!active.current)return;
    if(error.name!=='NotAllowedError')audio.current=null;
    setState('idle');
    setError(error.name==='NotAllowedError'?'Select Test voice again to play the sample.':'The sample couldn’t be played. Try again.');
   }
  }catch(error){
   if(active.current){setState('idle');setError(error?.response?.data?.error||'The voice sample is unavailable. Try again.');}
  }finally{pending.current=false;}
 }

 return <div>
  <Button type="button" variant="outline" className="h-11" onClick={play} disabled={disabled||state==='loading'}>
   <Volume2 aria-hidden="true"/>{state==='loading'?'Loading sample…':state==='playing'?'Stop sample':'Test voice'}
  </Button>
  {error&&<p role="alert" className="mt-1 max-w-32 text-xs text-destructive">{error}</p>}
  {sample&&<p className="mt-1 max-w-32 text-xs text-muted-foreground sm:max-w-44">{sample}</p>}
 </div>;
}
