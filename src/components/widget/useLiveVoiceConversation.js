import {useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import {connectLiveVoice} from '@/lib/liveVoice';
import {MIC_BLOCKED} from './micPrompt.js';
export default function useLiveVoiceConversation(options){
 const latest=useRef(options);latest.current=options;
 const [phase,setPhase]=useState('idle'),[caption,setCaption]=useState('');
 const connection=useRef(null),epoch=useRef(0),starting=useRef(false),lines=useRef([]),abort=useRef(null);
 const stop=()=>{epoch.current++;starting.current=false;abort.current?.abort();connection.current?.close();connection.current=null;setPhase('idle');setCaption('');};
 // CH06: ending voice hands the same conversation back to text with the server's acknowledged state.
 const handover=async()=>{const connection_=connection.current;if(!connection_?.handover){stop();return null;}setPhase('switching');epoch.current++;connection.current=null;starting.current=false;
  let data=null;try{data=await connection_.handover();}finally{setPhase('idle');setCaption('');}
  latest.current.onHandover?.(data);return data;};
 // before: work the widget must finish before the voice session is requested; it runs alongside the connection setup.
 const start=async(before=null)=>{
  if(starting.current||connection.current)return;starting.current=true;setCaption('');lines.current=[];const version=++epoch.current;abort.current=new AbortController();
  try{
   const result=await connectLiveVoice({signal:abort.current.signal,invoke:base44.functions.invoke,session:()=>latest.current.session(),voiceProvider:latest.current.voiceProvider,before,onSession:result=>{if(version===epoch.current)latest.current.onSession(result);},onTurn:turn=>{if(version===epoch.current)latest.current.onTurn(turn);},
    onVisitorSpeech:()=>{if(version===epoch.current)latest.current.onVisitorSpeech?.();},
    onState:value=>{if(version===epoch.current){setPhase(value);if(value==='idle')connection.current=null;}},
    onCaption:(who,text,partial=false,id='')=>{
     if(version!==epoch.current||!text)return;
     if(who==='You')latest.current.onVisitorSpeech?.();
     const rows=lines.current;
     const existing=id?rows.find(row=>row.id===id):partial&&rows.at(-1)?.who===who?rows.at(-1):null;
     if(existing)existing.text=partial?existing.text+text:text;
     else rows.push({id,who,text});
     if(rows.length>12)rows.shift();
     setCaption(rows.map(row=>row.who+': '+row.text).join('\n').slice(-1000));
    },
    // CH07: a recoverable audio warning keeps the healthy connection; a terminal failure ends it through the idle state.
    onError:message=>{if(version===epoch.current)latest.current.onError(message);},
    // v0.7 limits: the two-minute warning and the end of the call's time, shown in the chat.
    onNotice:notice=>{if(version===epoch.current)latest.current.onNotice?.(notice);},
   });
   if(version!==epoch.current){result.close();return;}if(!result.closed)connection.current=result;
  }catch(error){if(version===epoch.current&&error?.response?.data?.voiceBusy&&latest.current.onVoiceBusy){setPhase('idle');latest.current.onVoiceBusy(error.response.data.error);}else if(version===epoch.current){setPhase('idle');latest.current.onError(error?.name==='NotAllowedError'?MIC_BLOCKED:error?.response?.data?.error||error?.message||'Live voice could not start. Please try again or type your question.');}}
  finally{if(version===epoch.current)starting.current=false;}
 };
 useEffect(()=>{
  const hide=()=>{if(document.hidden)stop();},pause=event=>{if(event.source===window.parent&&event.data==='detent:pause')stop();};
  document.addEventListener('visibilitychange',hide);window.addEventListener('pagehide',stop);window.addEventListener('message',pause);
  return ()=>{epoch.current++;abort.current?.abort();connection.current?.close();document.removeEventListener('visibilitychange',hide);window.removeEventListener('pagehide',stop);window.removeEventListener('message',pause);};
 },[options.workspaceKey]);
 return {phase,caption:caption.slice(-500),start,stop,handover,async edit(fields,formVersion){if(!connection.current)throw Error('Start voice again to continue.');await connection.current.edit(fields,formVersion);},async answer(text,formVersion){if(!connection.current)throw Error('Start voice again to continue your request.');await connection.current.answer(text,formVersion);},sendNow(){},interrupt(){}};
}
