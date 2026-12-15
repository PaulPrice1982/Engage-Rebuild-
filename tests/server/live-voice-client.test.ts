import test from 'node:test';
import assert from 'node:assert/strict';
import {connectLiveVoice} from '../../src/lib/liveVoice.js';
function fixture(){
 const state={stopped:0,paused:0,peer:null,player:null,calls:[],session:{key:'synthetic-key',hostOrigin:'https://example.invalid'},turns:[],errors:[],phases:[],captions:[]};
 const stream={getTracks:()=>[{stop(){state.stopped++;}}],getAudioTracks:()=>[{}]};
 class Peer{
  iceGatheringState='complete';connectionState='connected';localDescription=null;channel={readyState:'open',send(event){state.calls.push(JSON.parse(event));},close(){}};
  constructor(){state.peer=this;}addTrack(){}createDataChannel(){return this.channel;}async createOffer(){return {sdp:'synthetic-offer'};}async setLocalDescription(offer){this.localDescription=offer;}async setRemoteDescription(answer){assert.equal(answer.sdp,'synthetic-answer');}close(){}
 }
 class Player{autoplay=false;srcObject=null;constructor(){state.player=this;}async play(){}pause(){state.paused++;}}
 const invoke=async(name,body)=>{state.calls.push({name,body});return {data:body.action==='start'?{id:'lease',secret:'lease-secret',conversationId:'conversation-a',sessionToken:'chat-secret',sdp:'synthetic-answer'}:body.action==='status'?{turns:[{seq:1,question:'Studio price?',reply:{answer:'Studios start at £18,500.'}}]}:{closed:true}};};
 return {state,deps:{Peer,AudioPlayer:Player,media:{getUserMedia:async()=>stream}},options:{invoke,session:()=>state.session,onSession:data=>{state.session={...state.session,conversationId:data.conversationId,sessionToken:data.sessionToken};},onTurn:turn=>state.turns.push(turn),onState:phase=>state.phases.push(phase),onCaption:(...caption)=>state.captions.push(caption),onError:error=>state.errors.push(error)}};
}

// CH05 (spec 14.13): this test previously asserted that playback stopped only when the backend advanced its
// audio generation. Visitor speech now stops playback locally at once, then the backend generation follows.
test('application playback ignores provider audio, stops locally on visitor speech and follows backend generations',async()=>{
 const {state,deps,options}=fixture(),clips=[];let interrupts=0,closed=0,generation=1;const original=options.invoke;
 options.invoke=async(name,body)=>{if(body.action==='start'){const result=await original(name,body);result.data.voiceProvider='elevenlabs';return result;}if(body.action==='status')return {data:{turns:[],audioGeneration:generation,audioClips:generation===1?[{seq:1,generation:1,audio:'SUQz',text:'Trusted application answer'}]:[],voiceState:generation===2?'thinking':null}};return {data:{turns:[]}};};
 deps.createClipPlayer=callbacks=>({enqueue:clip=>{clips.push(clip);callbacks.onStart(clip.text);},interrupt(){interrupts++;},close(){closed++;}});
 const connection=await connectLiveVoice(options,deps);state.peer.ontrack({streams:[{}]});state.peer.channel.onmessage({data:JSON.stringify({type:'session.output_transcript.delta',delta:'Unheard provider filler'})});assert.equal(state.captions.length,0);
 await new Promise(resolve=>setTimeout(resolve,550));assert.equal(clips.length,1);assert.deepEqual(state.captions,[['Assistant','Trusted application answer']]);
 state.peer.channel.onmessage({data:JSON.stringify({type:'session.input_transcript.delta',delta:'Actually'})});assert.equal(interrupts,2,'Visitor speech stops playback immediately, without waiting for a status poll');generation=2;await new Promise(resolve=>setTimeout(resolve,550));assert.equal(interrupts,3);assert.equal(state.phases.at(-1),'thinking');connection.close();assert.equal(closed,1);
});
test('ElevenLabs captures and transcribes the microphone locally, then plays Engage speech without WebRTC/OpenAI',async()=>{
 const calls=[],phases=[],turns=[],captions=[];let onRecording,playing=0,listening=0,paused=0;const options={voiceProvider:'elevenlabs',invoke:async(name,body)=>{calls.push({name,body});if(name==='transcribeVoice')return {data:{text:'We have had an offer accepted on a house.'}};if(body.action==='start')return {data:{id:'eleven-lease',secret:'secret',conversationId:'c',sessionToken:'t',voiceProvider:'elevenlabs',maxDurationMs:900000}};if(body.action==='status')return {data:{turns:[{seq:1,question:'We have had an offer accepted on a house.',reply:{answer:'I can help with your house move.'}}],audioGeneration:0,audioClips:[{seq:1,generation:0,audio:'SUQz',text:'I can help with your house move.'}]}};return {data:{turns:[]}};},session:()=>({key:'workspace',hostOrigin:'https://example.invalid'}),onSession(){},onTurn:turn=>turns.push(turn),onState:state=>phases.push(state),onCaption:(...row)=>captions.push(row),onError:error=>assert.fail(error)};
 const connection=await connectLiveVoice(options,{createVoiceCapture:async callback=>{onRecording=callback;return {listen(){listening++;},pause(){paused++;},interrupt(){},play:async()=>{playing++;},dispose(){}};}});assert.equal(calls.some(call=>call.body?.sdp),false);assert.equal(calls.some(call=>call.name==='manageLiveVoice'&&call.body.action==='ready'),true);
 await onRecording(new Blob(['audio'],{type:'audio/wav'}));assert.equal(calls.some(call=>call.name==='transcribeVoice'),true);assert.equal(calls.find(call=>call.body?.action==='transcript').body.message,'We have had an offer accepted on a house.');await new Promise(resolve=>setTimeout(resolve,10));assert.equal(turns.length,1);assert.equal(playing,1);assert.equal(captions.some(row=>row[0]==='You'&&row[1]==='We have had an offer accepted on a house.'),true);assert.ok(paused>0&&listening>0);connection.close();
});
test('live browser suppresses unverified provider output and releases microphone on end',async()=>{
 const {state,deps,options}=fixture(),connection=await connectLiveVoice(options,deps);
 state.peer.channel.onmessage({data:JSON.stringify({type:'session.started'})});state.peer.channel.onmessage({data:JSON.stringify({type:'session.input_transcript.delta',delta:'Hello'})});state.peer.channel.onmessage({data:JSON.stringify({type:'session.output_transcript.delta',delta:'Hi there'})});
 assert.deepEqual(state.phases,['starting','listening']);assert.deepEqual(state.captions,[['You','Hello',true]]);
 assert.equal(state.calls[0].body.action,'start');assert.equal(state.calls[0].body.sdp,'synthetic-offer');
 connection.close();connection.close();assert.equal(state.stopped,1);assert.equal(state.paused,1);assert.equal(connection.closed,true);
 assert.equal(state.calls.filter(c=>c.type==='session.close').length,1);assert.equal(state.calls.find(c=>c.body?.action==='stop').body.sessionToken,'chat-secret');
});
test('ending while connection creation is pending immediately stops audio and later closes the lease',async()=>{
 const {state,deps,options}=fixture(),abort=new AbortController();let finish;
 options.invoke=async(name,body)=>{state.calls.push({name,body});return body.action==='start'?new Promise(resolve=>{finish=resolve;}):{data:{closed:true}};};
 const pending=connectLiveVoice({...options,signal:abort.signal},deps);await new Promise(resolve=>setImmediate(resolve));abort.abort();assert.equal(state.stopped,1);
 finish({data:{id:'lease',secret:'secret',conversationId:'c',sessionToken:'token',sdp:'synthetic-answer'}});const result=await pending;
 assert.equal(result.closed,true);assert.equal(state.calls.at(-1).body.action,'stop');assert.equal(state.calls.at(-1).body.sessionToken,'token');
});
test('Realtime browser keeps its provider and chat lease for opening, interruption and review',async()=>{
 const {state,deps,options}=fixture(),original=options.invoke;
 let interruptions=0;
 options.voiceProvider='openai-realtime';options.onVisitorSpeech=()=>interruptions++;
 options.invoke=async(name,body)=>{
  const result=await original(name,body);
  if(body.action==='start')result.data.voiceProvider='openai-realtime';
  return result;
 };
 const connection=await connectLiveVoice(options,deps);
 const emit=type=>state.peer.channel.onmessage({data:JSON.stringify({type})});
 emit('session.created');emit('output_audio_buffer.started');emit('input_audio_buffer.speech_started');
 assert.equal(interruptions,1);
 assert.deepEqual(state.phases.slice(-2),['speaking','listening']);
 await connection.answer('Hold on',7);
 connection.close();
 const actions=state.calls.map(call=>call.body);
 assert.deepEqual(actions.map(body=>body.action),['start','ready','answer','stop']);
 assert.ok(actions.every(body=>body.voiceProvider==='openai-realtime'));
 assert.ok(actions.slice(1).every(body=>body.sessionToken==='chat-secret'));
 assert.equal(state.stopped,1);
});

test('microphone denial never contacts the provider or leaves a session active',async()=>{
 const {state,deps,options}=fixture();deps.media.getUserMedia=async()=>{throw Object.assign(Error('Denied'),{name:'NotAllowedError'});};
 await assert.rejects(connectLiveVoice(options,deps),{name:'NotAllowedError'});assert.equal(state.calls.length,0);assert.equal(state.phases.at(-1),'idle');
});

test('a tapped request answer uses the active voice connection without stopping audio',async()=>{
 const {state,deps,options}=fixture();let replies=0;
 options.invoke=async(name,body)=>{state.calls.push({name,body});if(body.action==='start')return {data:{id:'lease',secret:'lease-secret',conversationId:'conversation-a',sessionToken:'chat-secret',sdp:'synthetic-answer'}};if(body.action==='answer'){replies++;return {data:{turns:[{seq:replies,question:body.message,reply:{answer:'Please check your name.'}}]}};}return {data:{turns:[]}};};
 const connection=await connectLiveVoice(options,deps);
 await connection.answer('Option 1',7);
 assert.equal(connection.closed,false);assert.equal(state.stopped,0);assert.equal(state.paused,0);
 assert.equal(state.calls.filter(c=>c.body?.action==='stop'||c.type==='session.close').length,0);
 assert.equal(state.turns.length,1);assert.equal(state.turns[0].question,'Option 1');assert.equal(state.calls.find(c=>c.body?.action==='answer').body.formVersion,7);
 assert.equal(state.calls.find(c=>c.body?.action==='answer').body.sessionToken,'chat-secret');
 await connection.answer('Yes');assert.equal(state.turns.length,2);
 connection.close();
});

test('the browser initiates the agent opening when audio is connected and sends it only once',async()=>{const {state,deps,options}=fixture();const connection=await connectLiveVoice(options,deps);assert.equal(state.calls.filter(call=>call.body?.action==='ready').length,0,'audio opening must wait for provider startup');state.peer.channel.onmessage({data:JSON.stringify({type:'session.started'})});assert.equal(state.calls.filter(call=>call.body?.action==='ready').length,1);assert.equal(state.calls.find(call=>call.body?.action==='ready').body.sessionToken,'chat-secret');state.peer.channel.onopen();assert.equal(state.calls.filter(call=>call.body?.action==='ready').length,1);connection.close();});
test('manual screen editing preserves the voice connection and sends the displayed form version',async()=>{const {state,deps,options}=fixture();options.invoke=async(name,body)=>{state.calls.push({name,body});return {data:body.action==='start'?{id:'lease',secret:'secret',conversationId:'c',sessionToken:'token',sdp:'synthetic-answer'}:body.action==='edit'?{turns:[{seq:1,question:'Updated details',reply:{answer:'Updated summary'}}]}:{turns:[]}};};const connection=await connectLiveVoice(options,deps);await connection.edit({email:'updated@example.invalid'},9);assert.equal(state.stopped,0);assert.equal(connection.closed,false);assert.equal(state.calls.find(call=>call.body?.action==='edit').body.formVersion,9);assert.equal(state.turns.length,1);connection.close();});

test('a provider connection ending explains how to resume instead of silently ending the conversation',async()=>{const {state,deps,options}=fixture();const connection=await connectLiveVoice(options,deps);state.peer.channel.onmessage({data:JSON.stringify({type:'session.closed'})});assert.equal(connection.closed,true);assert.match(state.errors.at(-1),/conversation is still open/);assert.equal(state.session.conversationId,'conversation-a');assert.equal(state.session.sessionToken,'chat-secret');});


test('a transient mobile status failure keeps audio and the active form alive, but loss of access ends it',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const {state,deps,options}=fixture();const original=options.invoke;let statusCalls=0,forbidden=false;
 options.invoke=async(name,body)=>{if(body.action!=='status')return original(name,body);statusCalls++;if(forbidden)throw {response:{status:403,data:{error:'Access ended.'}}};if(statusCalls===1)throw Error('Temporary mobile network error');return {data:{turns:[]}};};
 const connection=await connectLiveVoice(options,deps);
 t.mock.timers.tick(1000);await new Promise(resolve=>setImmediate(resolve));assert.equal(connection.closed,false);assert.equal(state.stopped,0);assert.equal(state.errors.length,0);
 t.mock.timers.tick(1000);await new Promise(resolve=>setImmediate(resolve));assert.equal(statusCalls,2);assert.equal(connection.closed,false);
 forbidden=true;t.mock.timers.tick(1000);await new Promise(resolve=>setImmediate(resolve));assert.equal(connection.closed,true);assert.equal(state.errors.at(-1),'Access ended.');
});

test('repeated status failures are bounded and explain that the saved conversation can resume',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});const {state,deps,options}=fixture();const original=options.invoke;
 options.invoke=(name,body)=>body.action==='status'?Promise.reject(Error('Network unavailable')):original(name,body);
 const connection=await connectLiveVoice(options,deps);
 for(let i=0;i<2;i++){t.mock.timers.tick(1000);await new Promise(resolve=>setImmediate(resolve));assert.equal(connection.closed,false);}
 t.mock.timers.tick(1000);await new Promise(resolve=>setImmediate(resolve));assert.equal(connection.closed,true);assert.match(state.errors.at(-1),/conversation is saved/);
});

test('a failed speech clip shows the checked text and keeps the voice connection available',async t=>{
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const {state,deps,options}=fixture(),original=options.invoke;let calls=0;
 options.invoke=(name,body)=>body.action!=='status'?original(name,body):Promise.resolve({data:{
  audioGeneration:1,audioClips:[],audioError:++calls<=2?'Audio could not play.':'',
  turns:[{seq:1,question:'How much is it?',reply:{answer:'The price is £2,900.'}}],
 }});
 const connection=await connectLiveVoice(options,deps);
 for(let i=0;i<3;i++){t.mock.timers.tick(500);await new Promise(resolve=>setImmediate(resolve));}
 assert.equal(connection.closed,false);
 assert.deepEqual(state.errors,['Audio could not play.']);
 assert.equal(state.turns.length,1);
 assert.equal(state.turns[0].reply.answer,'The price is £2,900.');
 connection.close();
});
test('P2-01 a native session plays exact clips with the native audio muted, and native speech supersedes a queued clip',async()=>{
 const {state,deps,options}=fixture(),original=options.invoke;let starts=0,interrupts=0,callbacks=null;
 options.voiceProvider='openai-realtime';
 options.invoke=async(name,body)=>{if(body.action==='start'){const result=await original(name,body);result.data.voiceProvider='openai-realtime';return result;}
  if(body.action==='status')return {data:{turns:[],audioGeneration:0,audioClips:[{seq:1,generation:0,audio:'SUQz',text:'Studios start from £18,000 excluding VAT.'}]}};return {data:{turns:[]}};};
 deps.createClipPlayer=cb=>{callbacks=cb;return {enqueue:clip=>{starts++;cb.onStart(clip.text);},interrupt(){interrupts++;return true;},close(){}};};
 const connection=await connectLiveVoice(options,deps);
 state.peer.ontrack({streams:[{}]});assert.equal(state.player.muted,false,'Native audio is audible by default');
 await new Promise(resolve=>setTimeout(resolve,400));
 assert.equal(starts,1,'The exact clip is played in a native session');
 assert.equal(state.player.muted,true,'Native audio is muted while the exact clip plays');
 assert.deepEqual(state.captions.at(-1),['Assistant','Studios start from £18,000 excluding VAT.']);
 callbacks.onEnd();assert.equal(state.player.muted,false,'Native audio returns when the clip ends');
 const emit=type=>state.peer.channel.onmessage({data:JSON.stringify({type})});
 const before=interrupts;emit('output_audio_buffer.started');
 assert.equal(interrupts,before+1,'Native speech starting stops any exact clip still queued');
 emit('input_audio_buffer.speech_started');
 assert.equal(interrupts,before+2,'Visitor speech stops exact playback locally at once');
 connection.close();
});
test('P2-03 a pilot session ducks playback on visitor speech, restores it after "mm-hm" and stops it for a real interruption',async()=>{
 const {state,deps,options}=fixture(),original=options.invoke;const log=[];let startBody=null;
 options.voiceProvider='openai-realtime';
 options.invoke=async(name,body)=>{if(body.action==='start'){startBody=body;const result=await original(name,body);result.data.voiceProvider='openai-realtime';result.data.semanticTurns=true;return result;}return {data:{turns:[],audioGeneration:0,audioClips:[]}};};
 deps.describeDevice=async()=>({form:'mobile',output:'speaker'});
 deps.createClipPlayer=()=>({enqueue(){},duck(){log.push('duck');return true;},restore(){log.push('restore');},interrupt(){log.push('stop');return true;},close(){}});
 const connection=await connectLiveVoice(options,deps);
 try{
 // P2-07: the device description now also carries optional-feature support flags, so only its profile fields are compared.
 assert.deepEqual({form:startBody.device.form,output:startBody.device.output},{form:'mobile',output:'speaker'},'The device profile is sent for listening settings');
 const emit=event=>state.peer.channel.onmessage({data:JSON.stringify(event)});
 emit({type:'input_audio_buffer.speech_started',item_id:'a'});emit({type:'input_audio_buffer.speech_stopped',item_id:'a'});
 emit({type:'conversation.item.input_audio_transcription.completed',item_id:'a',transcript:'mm-hm'});
 assert.deepEqual(log,['duck','restore']);
 emit({type:'input_audio_buffer.speech_started',item_id:'b'});await new Promise(resolve=>setTimeout(resolve,400));
 assert.deepEqual(log,['duck','restore','duck','stop'],'Speech still going after the confirmation window stops playback');
 }finally{connection.close();}
});

// Build six speed (2026.12.15): pre-recorded holding lines and instant reply clips played in the browser, and what
// happens when one cannot play. Synthetic audio only.
function localClips({statuses,holdingPlayer,clipPlayer}){
 const {state,deps,options}=fixture(),events=[],attrs={};let status=0;
 options.voiceProvider='openai-realtime';
 options.invoke=async(name,body)=>{state.calls.push({name,body});
  if(body.action==='start')return {data:{id:'lease',secret:'lease-secret',conversationId:'conversation-a',sessionToken:'chat-secret',sdp:'synthetic-answer',voiceProvider:'openai-realtime'}};
  if(body.action==='status'&&body.waitMs!==undefined){const data=statuses[status++]||{};return {data:{turns:[],audioGeneration:0,audioClips:[],...data}};}
  return {data:{turns:[]}};};
 deps.document={documentElement:{setAttribute(name,value){attrs[name]=value;},removeAttribute(name){delete attrs[name];}}};
 deps.eventTarget={dispatchEvent(event){events.push(event);return true;}};
 deps.CustomEvent=class{constructor(type,init){this.type=type;this.detail=init?.detail;}};
 deps.createHoldingPlayer=callbacks=>holdingPlayer(callbacks);
 if(clipPlayer)deps.createClipPlayer=callbacks=>clipPlayer(callbacks);
 const statusCalls=()=>state.calls.filter(call=>call.body?.action==='status');
 const clipEvents=()=>events.filter(event=>event.type==='detent:voice-clip').map(event=>event.detail);
 return {state,deps,options,attrs,statusCalls,clipEvents};
}
const holdingStub=(log,fail=false)=>callbacks=>{let active=false;return {
 enqueue(clip){log.push(clip);if(fail){callbacks.onError('could not play');return;}active=true;callbacks.onStart();},
 interrupt(){const was=active;active=false;return was;},get playing(){return active;},close(){active=false;}};};
const tick=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const HOLDING={holdingClips:[{n:0,audio:'SUQz',mimeType:'audio/mpeg'},{n:1,audio:'SUQz',mimeType:'audio/mpeg'}]};

test('build six speed: a holding clip plays on its cue and stops at once when the visitor speaks; the hooks show both',async()=>{
 const played=[];const c=localClips({statuses:[HOLDING,{holdingCue:{seq:1,n:1}}],holdingPlayer:holdingStub(played)});
 const connection=await connectLiveVoice(c.options,c.deps);
 c.state.peer.channel.onmessage({data:JSON.stringify({type:'session.created'})});
 await tick(700);
 assert.equal(played.length,1,'The cued clip played');assert.equal(c.attrs['data-voice-clip'],'holding');
 assert.ok(c.statusCalls().some(call=>call.body.holdingLoaded===true),'The browser tells the server it holds the clips');
 c.state.peer.channel.onmessage({data:JSON.stringify({type:'input_audio_buffer.speech_started'})});
 assert.equal(c.attrs['data-voice-clip'],undefined,'Cut off at once');
 assert.deepEqual(c.clipEvents().map(e=>[e.kind,e.state,e.reason]),[['holding','start',''],['holding','interrupted','visitor']]);
 assert.equal(c.attrs['data-voice-state'],'ready');
 connection.close();assert.equal(c.attrs['data-voice-state'],'idle');
});

test('build six speed: a holding clip is never played over the visitor or the assistant\'s own voice',async()=>{
 const played=[];const c=localClips({statuses:[HOLDING,{},{holdingCue:{seq:1,n:0}},{},{holdingCue:{seq:2,n:1}}],holdingPlayer:holdingStub(played)});
 const connection=await connectLiveVoice(c.options,c.deps);
 const emit=type=>c.state.peer.channel.onmessage({data:JSON.stringify({type})});
 emit('session.created');emit('input_audio_buffer.speech_started');
 await tick(900);assert.equal(played.length,0,'Not while the visitor is speaking');
 emit('input_audio_buffer.speech_stopped');emit('output_audio_buffer.started');
 await tick(700);assert.equal(played.length,0,'Not while Live is speaking');
 connection.close();
});

test('build six speed: a holding clip that cannot play is reported at once, never retried, and clips stop for the call',async()=>{
 const played=[];const c=localClips({statuses:[HOLDING,{holdingCue:{seq:1,n:0}},{holdingCue:{seq:2,n:1}}],holdingPlayer:holdingStub(played,true)});
 const connection=await connectLiveVoice(c.options,c.deps);
 c.state.peer.channel.onmessage({data:JSON.stringify({type:'session.created'})});
 await tick(1100);
 assert.equal(played.length,1,'The failed clip is not tried again, and later cues are ignored');
 const failed=c.statusCalls().filter(call=>call.body.holdingFailed===true);
 assert.ok(failed.length>=1,'The server is told');assert.equal(failed[0].body.holdingLoaded,false);
 assert.ok(c.clipEvents().some(e=>e.kind==='holding'&&e.state==='interrupted'&&e.reason==='failed'));
 assert.deepEqual(c.state.errors,[],'No error is shown to the visitor: Live says the line instead');
 assert.equal(connection.closed,false,'The call carries on');
 connection.close();
});

test('build six speed: holding clips that arrive unusable are reported as failed, and a cue for a missing clip too',async()=>{
 let c=localClips({statuses:[{holdingClips:[{n:0,audio:''},{n:'x',audio:'SUQz'}]}],holdingPlayer:holdingStub([])});
 let connection=await connectLiveVoice(c.options,c.deps);await tick(450);
 assert.ok(c.statusCalls().some(call=>call.body.holdingFailed===true));assert.equal(connection.closed,false);connection.close();
 const played=[];c=localClips({statuses:[HOLDING,{holdingCue:{seq:1,n:7}}],holdingPlayer:holdingStub(played)});
 connection=await connectLiveVoice(c.options,c.deps);await tick(700);
 assert.equal(played.length,0);assert.ok(c.statusCalls().some(call=>call.body.holdingFailed===true),'A cue the browser cannot play is reported');connection.close();
});

test('build six speed: an instant reply clip that fails to play is reported as failed (the server has Live say it); other clip failures still show an error',async()=>{
 const failing=callbacks=>({enqueue(clip){callbacks.onReceipt({seq:clip.seq,generation:clip.generation,status:'unplayed',playedMs:0});callbacks.onError('The spoken audio was invalid. Your conversation is saved.');},interrupt(){return false;},close(){}});
 let c=localClips({statuses:[{audioClips:[{seq:1,generation:0,audio:'SUQz',text:'We open at nine.',kind:'instant'}]}],holdingPlayer:holdingStub([]),clipPlayer:failing});
 let connection=await connectLiveVoice(c.options,c.deps);await tick(450);
 const receipts=c.statusCalls().flatMap(call=>call.body.receipts||[]);
 assert.deepEqual(receipts.map(r=>[r.seq,r.status,r.failed]),[[1,'unplayed',true]],'Sent at once, marked as a failure (not an interruption)');
 assert.deepEqual(c.state.errors,[]);connection.close();
 c=localClips({statuses:[{audioClips:[{seq:1,generation:0,audio:'SUQz',text:'Exact wording.'}]}],holdingPlayer:holdingStub([]),clipPlayer:failing});
 connection=await connectLiveVoice(c.options,c.deps);await tick(450);
 assert.deepEqual(c.state.errors,['The spoken audio was invalid. Your conversation is saved.']);connection.close();
});

test('build six speed: a visitor who talks over an instant reply clip is reported as an interruption, not a failure',async()=>{
 let receipt;const interrupting=callbacks=>{let active=false,current;return {enqueue(clip){current=clip;active=true;callbacks.onStart(clip.text);},
  interrupt(){if(!active)return false;active=false;callbacks.onReceipt({seq:current.seq,generation:current.generation,status:'interrupted',playedMs:300});return true;},get playing(){return active;},close(){}};};
 const c=localClips({statuses:[{audioClips:[{seq:1,generation:0,audio:'SUQz',text:'We open at nine.',kind:'instant'}]}],holdingPlayer:holdingStub([]),clipPlayer:interrupting});
 const connection=await connectLiveVoice(c.options,c.deps);await tick(450);
 c.state.peer.channel.onmessage({data:JSON.stringify({type:'input_audio_buffer.speech_started'})});
 assert.ok(c.clipEvents().some(e=>e.kind==='reply'&&e.state==='interrupted'&&e.reason==='visitor'));
 await tick(400);receipt=c.statusCalls().flatMap(call=>call.body.receipts||[])[0];
 assert.equal(receipt.status,'interrupted');assert.equal(receipt.failed,undefined);
 connection.close();
});

// Build six speed v0.21: browser-led holding (opt-in on the server with LIVE_VOICE_BROWSER_HOLDING_MS). The widget starts
// the line itself on speech_stopped, after the delay it was sent, in the server's rotation order.
const LED={holdingClips:[{n:0,audio:'QUFB',mimeType:'audio/mpeg'},{n:1,audio:'QkJC',mimeType:'audio/mpeg'},{n:2,audio:'Q0ND',mimeType:'audio/mpeg'}],holdingOrder:[2,0,1,1,2,0],holdingAfterMs:60};
const ledCall=async(statuses,player)=>{const c=localClips({statuses,holdingPlayer:player});const connection=await connectLiveVoice(c.options,c.deps);
 const emit=type=>c.state.peer.channel.onmessage({data:JSON.stringify({type})});emit('session.created');await tick(450);return {c,connection,emit};};

test('build six speed v0.21: browser-led: the line starts on speech_stopped after the delay, in the rotation order, and the server is told',async()=>{
 const played=[];const {c,connection,emit}=await ledCall([LED],holdingStub(played));
 try{
 emit('input_audio_buffer.speech_stopped');await tick(20);assert.equal(played.length,0,'Not before the delay');
 await tick(80);assert.deepEqual(played.map(p=>p.audio),['Q0ND'],'First in the order');
 assert.ok(c.statusCalls().some(call=>call.body.holdingPlayed===true&&call.body.holdingLed===true),'The server hears it started, from a widget that leads');
 for(const want of ['QUFB','QkJC','QkJC']){emit('input_audio_buffer.speech_started');emit('input_audio_buffer.speech_stopped');await tick(100);assert.equal(played.at(-1).audio,want);}
 assert.equal(c.attrs['data-voice-clip'],'holding');
 }finally{connection.close();}
});

test('build six speed v0.21: browser-led: nothing starts if the visitor speaks again, Live or a reply clip is heard, or the server says stop',async()=>{
 let played=[];let r=await ledCall([LED],holdingStub(played));
 r.emit('input_audio_buffer.speech_stopped');r.emit('input_audio_buffer.speech_started');await tick(100);
 assert.equal(played.length,0,'The visitor carried on');
 r.emit('input_audio_buffer.speech_stopped');r.emit('output_audio_buffer.started');await tick(100);
 assert.equal(played.length,0,'Live answered first');r.connection.close();
 // A stop cue from the server reaches the widget before the (here long) delay ends: the pending line is cancelled.
 played=[];const statuses:any[]=[{...LED,holdingAfterMs:1500}];r=await ledCall(statuses,holdingStub(played));
 try{r.emit('input_audio_buffer.speech_stopped');for(let i=1;i<60;i++)if(!statuses[i])statuses[i]={holdingCue:{seq:1,n:-1}};
 await tick(1800);assert.equal(played.length,0,'The server stopped it');}finally{r.connection.close();}
});

test('build six speed v0.21: browser-led: a clip that fails is reported once and never led again; without an order the server cues as before',async()=>{
 const played=[];const {c,connection,emit}=await ledCall([LED],holdingStub(played,true));
 emit('input_audio_buffer.speech_stopped');await tick(100);
 assert.equal(played.length,1);assert.ok(c.statusCalls().some(call=>call.body.holdingFailed===true),'The server is told (Live says the line)');
 emit('input_audio_buffer.speech_started');emit('input_audio_buffer.speech_stopped');await tick(100);
 assert.equal(played.length,1,'Not tried again');assert.equal(connection.closed,false,'The call carries on');
 assert.deepEqual(c.state.errors,[]);connection.close();
 // No order sent (the default): the widget does not lead and plays only on the server's cue.
 const p2=[];const r=await ledCall([HOLDING,{holdingCue:{seq:1,n:0}}],holdingStub(p2));
 assert.equal(r.c.statusCalls().some(call=>call.body.holdingLed===true),false,'It does not claim to lead');
 r.emit('input_audio_buffer.speech_stopped');await tick(300);assert.equal(p2.length,1,'The cue alone played it');r.connection.close();
});
