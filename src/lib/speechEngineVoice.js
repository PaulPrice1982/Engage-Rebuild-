import {Conversation} from '@elevenlabs/client';
import {createVoiceClipPlayer} from './voiceClipPlayer.js';

export async function connectSpeechEngine({invoke,session,onSession,onTurn,onState,onCaption,onVisitorSpeech,onError,signal}) {
  let connection,lease,lastSeq=0,pollTimer,limitTimer,closed=false,polling=false,failures=0,mode='listening';
  let audioAfter=0,welcomePlaying=false,allowWelcome=true;
  const welcome=createVoiceClipPlayer({
    onStart:text=>{welcomePlaying=true;onCaption('Assistant',text);onState('speaking');},
    onEnd:()=>{welcomePlaying=false;if(!closed)onState(mode);},
    onError:()=>{welcomePlaying=false;if(!closed)onState(mode);},
  });
  function stopWelcome(){
    allowWelcome=false;
    if(!welcomePlaying)return;
    welcomePlaying=false;
    welcome.interrupt();
  }
  const request=async(action,fields={})=>{
    const {data}=await invoke('manageLiveVoice',{action,...session(),...lease,after:lastSeq,audioAfter,...fields});
    if(data.error)throw Error(data.error);
    return data;
  };
  function close() {
    if(closed)return;
    closed=true;
    clearInterval(pollTimer);
    clearTimeout(limitTimer);
    signal?.removeEventListener('abort',close);
    welcome.close();
    connection?.endSession().catch(()=>{});
    if(lease)void request('stop').catch(()=>{});
    onState('idle');
  }
  const fail=message=>{if(!closed){close();onError(message);}};
  const receive=data=>{
    if(closed)return;
    for(const turn of data.turns||[]){
      if(turn.seq<=lastSeq)continue;
      lastSeq=turn.seq;
      onTurn(turn);
    }
    if(data.closed){fail('Voice ended. You can continue in this chat or start voice again.');return;}
    if(data.voiceState==='thinking'||data.turns?.length)stopWelcome();
    if(allowWelcome){
      const clip=data.audioClips?.find(item=>item.seq>audioAfter);
      if(clip){audioAfter=clip.seq;welcome.enqueue(clip);}
    }
    if(welcomePlaying)return;
    if(mode!=='speaking'&&data.voiceState==='thinking')onState('thinking');
    else onState(mode);
  };
  const poll=async()=>{
    if(closed||polling)return;
    polling=true;
    try{receive(await request('status'));failures=0;}
    catch(error){
      if([400,401,403,404,410].includes(error?.response?.status)||++failures>=3){
        fail(error?.response?.data?.error||'Voice lost its connection to Engage. You can keep typing here.');
      }
    }finally{polling=false;}
  };
  const submit=async(action,fields)=>{
    if(closed||!lease)throw Error('Start voice again to continue.');
    receive(await request(action,fields));
  };
  const api={close,get closed(){return closed;},
    edit:(fieldEdits,formVersion)=>submit('edit',{fieldEdits,formVersion}),
    answer:(message,formVersion)=>submit('answer',{message,formVersion}),
  };
  signal?.addEventListener('abort',close,{once:true});
  try{
    if(signal?.aborted){close();return api;}
    onState('starting');
    const result=await request('start');
    if(closed){
      await request('stop',{id:result.id,secret:result.secret,conversationId:result.conversationId,sessionToken:result.sessionToken}).catch(()=>{});
      return api;
    }
    lease={id:result.id,secret:result.secret};
    onSession(result);
    if(result.voiceProvider!=='elevenlabs-speech-engine'||!result.conversationToken)throw Error('The Bridal voice configuration changed. Refresh to reconnect.');
    connection=await Conversation.startSession({
      conversationToken:result.conversationToken,connectionType:'webrtc',
      onConnect:()=>{if(!closed)onState('listening');},
      onModeChange:({mode:next})=>{mode=next;if(next==='speaking')stopWelcome();if(!closed&&!welcomePlaying)onState(mode);},
      onVadScore:({vadScore})=>{if(!closed&&allowWelcome&&vadScore>=0.8){stopWelcome();onState(mode);}},
      onInterruption:()=>{if(!closed){stopWelcome();onVisitorSpeech?.();}},
      onMessage:({role,message})=>{if(!closed&&role==='user'&&message){stopWelcome();onCaption('You',message);}},
      onDisconnect:()=>fail('Voice disconnected. You can continue in this chat or start voice again.'),
    });
    if(closed){await connection.endSession().catch(()=>{});return api;}
    pollTimer=setInterval(poll,500);
    limitTimer=setTimeout(()=>fail('Voice reached its session limit. You can continue in the same chat.'),result.maxDurationMs);
    void poll();
    return api;
  }catch(error){close();throw error;}
}
