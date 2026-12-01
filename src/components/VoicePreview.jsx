import {useEffect,useRef,useState} from 'react';
import {Volume2} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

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
    const {data}=await base44.functions.invoke('configureTenantPreferences',{workspaceId,action:'preview',settings});
    if(!active.current)return;
    if(!['audio/mpeg','audio/wav'].includes(data?.mimeType)||!data.audio)throw Error('No playable audio returned.');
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
