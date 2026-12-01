import {Mic,Square,Loader2,X} from 'lucide-react';
import {useCallback,useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import {createVoiceCapture} from '@/lib/voiceCapture';
import {Button} from '@/components/ui/button';
let cancelActive;
export default function VoiceNoteButton({workspaceId,onText,disabled=false}) {
 const [phase,setPhase]=useState('idle'),[error,setError]=useState('');
 const capture=useRef(null),epoch=useRef(0),timer=useRef(null),callback=useRef(onText);
 callback.current=onText;
 const cancel=useCallback(()=>{epoch.current++;clearTimeout(timer.current);capture.current?.dispose();capture.current=null;setPhase('idle');if(cancelActive===cancel)cancelActive=null;},[]);
 useEffect(()=>{const hide=()=>{if(document.hidden)cancel();};document.addEventListener('visibilitychange',hide);return()=>{document.removeEventListener('visibilitychange',hide);cancel();};},[workspaceId]);
 useEffect(()=>{if(disabled)cancel();},[disabled]);
 const start=async()=>{
  cancelActive?.();cancelActive=cancel;setError('');setPhase('starting');const turn=++epoch.current;
  try{
   const recorder=await createVoiceCapture(async blob=>{
    if(turn!==epoch.current)return;capture.current?.dispose();capture.current=null;clearTimeout(timer.current);setPhase('transcribing');
    try{
     const body=new FormData();body.set('workspaceId',workspaceId);body.set('file',blob,'note.wav');
     const {data}=await base44.functions.invoke('transcribeAdminNote',body);
     if(turn!==epoch.current)return;
     callback.current(data.text);setPhase('idle');if(cancelActive===cancel)cancelActive=null;
    }catch(e){if(turn===epoch.current){setError(e?.message||'Please type or try again.');cancel();}}
   },()=>{if(turn===epoch.current){setError('Please type or try again.');cancel();}});
   if(turn!==epoch.current){recorder.dispose();return;}
   capture.current=recorder;recorder.listen();setPhase('recording');timer.current=setTimeout(()=>{if(turn===epoch.current){if(!recorder.finish()){setError('No speech detected. Try again.');cancel();}}},30000);
  }catch(e){if(turn===epoch.current){setError(e?.name==='NotAllowedError'?'Allow microphone access to record a note.':e?.message||'Voice is unavailable.');cancel();}}
 };
 return <div className="shrink-0 space-y-1"><div className="flex items-center gap-1">
  <Button aria-label={phase==='recording'?'Finish voice note':phase==='transcribing'?'Transcribing voice note':phase==='starting'?'Opening microphone':'Record voice note'} title="Record a short note. Audio is processed by OpenAI. Review the text before saving." type="button" variant="ghost" size="icon" disabled={disabled||phase==='starting'||phase==='transcribing'} onClick={phase==='recording'?()=>{if(!capture.current?.finish()){setError('No speech detected. Try again.');cancel();}}:start}>{phase==='recording'?<Square aria-hidden="true" className="h-4 w-4"/>:['transcribing','starting'].includes(phase)?<Loader2 aria-hidden="true" className="h-4 w-4 animate-spin"/>:<Mic aria-hidden="true" className="h-4 w-4"/>}</Button>
  {phase!=='idle'&&<Button type="button" variant="ghost" size="icon" aria-label="Cancel voice note" title="Cancel voice note" onClick={cancel}><X aria-hidden="true" className="h-4 w-4"/></Button>}
  </div>{phase==='recording'&&<p role="status" className="text-xs text-muted-foreground">Listening. Pause to finish. Audio is processed by OpenAI; review the text before saving.</p>}{error&&<p role="alert" className="text-xs text-destructive">{error}</p>}</div>;
}
