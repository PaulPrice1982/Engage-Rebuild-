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

// Auditor S1 (v0.24): the widget tells the server when a cued holding clip actually starts, so it is counted as heard.
test('S1: a cued holding clip that starts is reported with its cue; one that fails is not reported as started',async()=>{
 const played=[];const c=localClips({statuses:[HOLDING,{holdingCue:{seq:3,n:1}}],holdingPlayer:holdingStub(played)});
 const connection=await connectLiveVoice(c.options,c.deps);
 try{c.state.peer.channel.onmessage({data:JSON.stringify({type:'session.created'})});await tick(700);
  assert.equal(played.length,1);
  const started=c.statusCalls().filter(call=>call.body.holdingStarted!==undefined);
  assert.equal(started.length,1,'Reported once');assert.equal(started[0].body.holdingStarted,3,'With the cue it answers');
 }finally{connection.close();}
 const p2=[];const f=localClips({statuses:[HOLDING,{holdingCue:{seq:1,n:0}}],holdingPlayer:holdingStub(p2,true)});
 const failing=await connectLiveVoice(f.options,f.deps);
 try{f.state.peer.channel.onmessage({data:JSON.stringify({type:'session.created'})});await tick(700);
  assert.equal(f.statusCalls().some(call=>call.body.holdingStarted!==undefined),false,'A clip that never started is not counted');
  assert.ok(f.statusCalls().some(call=>call.body.holdingFailed===true),'It is reported as failed instead');
 }finally{failing.close();}
});

// Build 6.1 sequencing (16/12/2026): an instant reply finishes before anything else is heard, and the rotating holding
// lines never repeat or overlap within one wait, and never play once the answer has begun. Timer-driven; synthetic audio.
const queued=(queue:any[])=>new Proxy([] as any[],{get:(target,key)=>typeof key==='string'&&/^\d+$/.test(key)?queue.shift():(target as any)[key]});
test('6.1 sequencing: an instant reply clip is never cut or talked over by the assistant\'s own audio; it plays to the end first',async()=>{
 let interrupts=0,active=false,cb:any=null,current:any=null;
 const player=(callbacks:any)=>{cb=callbacks;return {enqueue(clip:any){current=clip;active=true;callbacks.onStart(clip.text,clip);},interrupt(){interrupts++;const was=active;active=false;return was;},get playing(){return active;},close(){active=false;}};};
 const end=()=>{active=false;cb.onReceipt({seq:current.seq,generation:current.generation,status:'played',playedMs:900});cb.onEnd();};
 const c=localClips({statuses:[{audioClips:[{seq:1,generation:0,audio:'SUQz',text:'We open at nine.',kind:'instant'}]}],holdingPlayer:holdingStub([]),clipPlayer:player});
 const connection=await connectLiveVoice(c.options,c.deps);
 try{
  const emit=(type:string)=>c.state.peer.channel.onmessage({data:JSON.stringify({type})});
  emit('session.created');await tick(450);
  assert.equal(active,true,'The instant reply is playing');
  emit('output_audio_buffer.started');
  assert.equal(interrupts,0,'The assistant\'s audio starting does not cut the instant reply');
  assert.equal(c.state.player.muted,true,'The assistant\'s audio stays muted while the instant reply plays');
  end();
  assert.equal(c.state.player.muted,true,'Audio that began during the instant reply stays muted after it (it is out of date)');
  emit('output_audio_buffer.stopped');
  assert.equal(c.state.player.muted,false,'The next reply is heard normally');
  // Any other clip is still replaced by the assistant's own audio (P2-01).
  cb.onStart('Exact wording.',{seq:9});active=true;emit('output_audio_buffer.started');
  assert.equal(interrupts,1,'A non-instant clip is stopped as before');
 }finally{connection.close();}
});

test('6.1 sequencing: holding lines in one wait play one at a time, never repeat, stop once the answer has begun, and start again in a new wait',async()=>{
 const queue:any[]=[HOLDING],played:any[]=[];let playing=false;
 const ending=(callbacks:any)=>{let active=false;return {enqueue(clip:any){assert.equal(playing,false,'Never two holding lines at once');played.push(clip);active=true;playing=true;callbacks.onStart();setTimeout(()=>{if(active){active=false;playing=false;callbacks.onEnd();}},20);},
  interrupt(){const was=active;active=false;playing=false;return was;},get playing(){return active;},close(){active=false;}};};
 const c=localClips({statuses:queued(queue),holdingPlayer:ending});
 const connection=await connectLiveVoice(c.options,c.deps);
 try{
  const emit=(type:string)=>c.state.peer.channel.onmessage({data:JSON.stringify({type})});
  emit('session.created');await tick(400);
  emit('input_audio_buffer.speech_started');emit('input_audio_buffer.speech_stopped');
  queue.push({holdingCue:{seq:1,n:0}});await tick(400);
  assert.equal(played.length,1,'The first holding line of the wait plays');
  queue.push({holdingCue:{seq:2,n:1}});await tick(400);
  assert.equal(played.length,2,'The next line of the rotation follows once the first has ended');
  queue.push({holdingCue:{seq:3,n:0}});await tick(400);
  assert.equal(played.length,2,'A line already heard in this wait is never repeated');
  // A new wait: lines may be heard again.
  emit('input_audio_buffer.speech_started');emit('input_audio_buffer.speech_stopped');
  queue.push({holdingCue:{seq:4,n:0}});await tick(400);
  assert.equal(played.length,3,'The next wait has its own lines');
  // The answer begins (and even ends) in a wait: no holding line after it.
  emit('input_audio_buffer.speech_started');emit('input_audio_buffer.speech_stopped');
  emit('output_audio_buffer.started');emit('output_audio_buffer.stopped');
  queue.push({holdingCue:{seq:5,n:1}});await tick(400);
  assert.equal(played.length,3,'No holding line once the answer has begun');
  // A reply clip that has arrived counts as the answer too.
  emit('input_audio_buffer.speech_started');emit('input_audio_buffer.speech_stopped');
  queue.push({audioClips:[{seq:5,generation:0,audio:'SUQz',text:'Yes, we do.'}],holdingCue:{seq:6,n:0}});await tick(400);
  assert.equal(played.length,3,'No holding line with or after a reply clip');
 }finally{connection.close();}
});

// Build 6.1.1: phones. A tap, a scroll or noise does nothing on a phone; sustained voice over the answer stops it at once.
import {createTouchGuard,createVoiceCheck,realWords as clientRealWords,createVoiceDebug,createMicLevel} from '../../src/lib/phoneVoice.js';
import {realWords as serverRealWords} from '../../server/shared/phone-voice.ts';
test('6.1.1 touch guard: a touch, a scroll and the 300 ms after it count as touching; the microphone is never muted',()=>{
 let clock=0;const listeners={};const target={addEventListener(name,fn){listeners[name]=fn;},removeEventListener(name){delete listeners[name];}};
 const guard=createTouchGuard({target,now:()=>clock});
 assert.equal(guard.active(),false);
 listeners.touchstart();clock=2900;assert.equal(guard.active(),true,'finger down');listeners.touchmove();clock=5000;assert.equal(guard.active(),true,'finger down and moving, however long (v0.101: a still finger goes stale after 3 s)');
 listeners.touchend();clock=5299;assert.equal(guard.active(),true);clock=5300;assert.equal(guard.active(),false,'300 ms after');
 listeners.scroll();clock=5500;assert.equal(guard.active(),true,'momentum scrolling');clock=5900;assert.equal(guard.active(),false);
 listeners.pointerdown({pointerType:'mouse'});assert.equal(guard.active(),false,'a mouse is not a touch');
 listeners.pointerdown({pointerType:'touch'});assert.equal(guard.active(),true);listeners.pointerup({pointerType:'touch'});clock=6300;assert.equal(guard.active(),false);
 guard.dispose();assert.deepEqual(Object.keys(listeners),[]);
});
test('6.1.1 voice check: sustained voice confirms; a tap, or voice under a touch or scroll, does not',()=>{
 const run=({levels,touching=()=>false})=>{let frames=null,i=0,confirmed=0,ignored='';
  const check=createVoiceCheck({level:()=>levels(i++),guard:{active:()=>touching(i)},onConfirm:()=>confirmed++,onIgnore:reason=>{ignored=reason;},schedule:fn=>{frames=fn;return 1;},cancel:()=>{frames=null;}});
  for(let n=0;n<10;n++)check.idle();check.start();while(frames)frames();return {confirmed,ignored,last:check.last};};
 assert.equal(run({levels:n=>n>=10?0.12:0.003}).confirmed,1,'voice for 300 ms');
 const tap=run({levels:n=>n>=10&&n<13?0.5:0.003});assert.equal(tap.confirmed,0);assert.equal(tap.ignored,'short');
 const scroll=run({levels:n=>n>=10?0.12:0.003,touching:()=>true});assert.equal(scroll.confirmed,0);assert.equal(scroll.ignored,'touch','rustle under a finger is ignored');
 assert.equal(run({levels:n=>n>=10?0.01:0.003}).confirmed,0,'quiet room noise is under the level');
});
test('6.1.1 the browser and the server agree on what real words are',()=>{
 for(const text of ['','.','[tapping]','(coughs)','Mm.','mm-hm','Um, uh','Yes','Thank you.','Do you have it in ivory?','Ah','hmm hello'])assert.equal(clientRealWords(text),serverRealWords(text),JSON.stringify(text));
});
test('6.1.1 the debug readout is off unless the page asks for it, and holds no words',()=>{
 assert.equal(createVoiceDebug({enabled:false}).enabled,false);
 const appended=[];const doc={createElement:()=>({style:{},setAttribute(){},textContent:''}),querySelector:()=>null,body:{appendChild:el=>appended.push(el)}};
 const debug=createVoiceDebug({enabled:true,document:doc,now:()=>1500});debug.log('speech started');assert.equal(appended.length,1);assert.match(appended[0].textContent,/speech started/);
});
function phoneFixture({playing=true,level=()=>0.15,touching=false}={}){
 const {state,deps,options}=fixture(),original=options.invoke;
 options.voiceProvider='openai-realtime';
 options.invoke=async(name,body)=>{if(body.action==='status'&&body.voiceConfirmed!==true)return {data:{turns:[]}};const result=await original(name,body);if(body.action==='start'){result.data.voiceProvider='openai-realtime';result.data.confirmSpeech=true;}return result;};
 const listeners={};
 deps.createMicLevel=()=>({level,dispose(){}});
 deps.createTouchGuard=()=>({active:()=>touching,dispose(){}});
 deps.createVoiceDebug=()=>({enabled:false,log(){},close(){}});
 deps.formFactorOf=()=>'phone';
 const send=event=>state.peer.channel.onmessage({data:JSON.stringify(event)});
 return {state,deps,options,send,listeners,playing,confirmations:()=>state.calls.filter(c=>c.body?.voiceConfirmed===true).length};
}
test('6.1.1 phone: a tap while the assistant speaks changes nothing; sustained voice mutes the answer at once and tells the server',async()=>{
 const p=phoneFixture({level:()=>0.002});
 const connection=await connectLiveVoice(p.options,p.deps);
 const start=p.state.calls.find(c=>c.body?.action==='start');assert.equal(start.body.device.formFactor,'phone');
 p.send({type:'session.created'});p.send({type:'output_audio_buffer.started'});
 const phases=p.state.phases.length;
 p.send({type:'input_audio_buffer.speech_started'});await tick(1000);
 assert.equal(p.confirmations(),0,'a tap: nothing sent');assert.equal(p.state.player.muted,false,'the answer keeps playing');
 assert.deepEqual(p.state.phases.slice(phases),[],'no "listening" for a tap');
 p.send({type:'input_audio_buffer.speech_stopped'});
 p.send({type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'(tapping)'});
 assert.equal(p.state.captions.some(c=>c[0]==='You'),false,'no caption for noise');
 connection.close();
});
test('6.1.1 phone: voice over the answer stops it at once; under a touch it does not; words get a caption',async()=>{
 const p=phoneFixture();
 const connection=await connectLiveVoice(p.options,p.deps);
 p.send({type:'session.created'});p.send({type:'output_audio_buffer.started'});
 p.send({type:'input_audio_buffer.speech_started'});await tick(600);
 assert.equal(p.confirmations(),1,'the server is told');assert.equal(p.state.player.muted,true,'silenced here at once');
 assert.equal(p.state.phases.at(-1),'listening');
 p.send({type:'output_audio_buffer.cleared'});assert.equal(p.state.player.muted,false,'ready for the reply');
 p.send({type:'conversation.item.input_audio_transcription.completed',item_id:'i2',transcript:'What about a size 16?'});
 assert.ok(p.state.captions.some(c=>c[0]==='You'&&c[1]==='What about a size 16?'));
 connection.close();
 const t=phoneFixture({touching:true});const c2=await connectLiveVoice(t.options,t.deps);
 t.send({type:'session.created'});t.send({type:'output_audio_buffer.started'});t.send({type:'input_audio_buffer.speech_started'});await tick(1000);
 assert.equal(t.confirmations(),0,'scrolling while the assistant talks is not an interruption');assert.equal(t.state.player.muted,false);
 c2.close();
});
test('6.1.1 v0.101 (audit): a lost touch end cannot latch the guard; leaving the page ends a touch; the check uses the shared audio context',()=>{
 let clock=0;const listeners={};const target={addEventListener(name,fn){listeners[name]=fn;},removeEventListener(){}};
 const guard=createTouchGuard({target,now:()=>clock});
 listeners.touchstart();clock=2000;assert.equal(guard.active(),true);clock=3001;assert.equal(guard.active(),false,'no touch event for 3 s: stale');
 listeners.touchmove();assert.equal(guard.active(),true);listeners.pagehide();clock=3400;assert.equal(guard.active(),false,'pagehide ends it');
 listeners.touchstart();listeners.blur();clock=3800;assert.equal(guard.active(),false,'blur ends it');
 let made=0;const nodes=[];const shared={state:'running',createMediaStreamSource:()=>{const n={connect(){},disconnect(){nodes.push('source');}};return n;},createAnalyser:()=>({fftSize:0,connect(){},disconnect(){nodes.push('analyser');},getFloatTimeDomainData(d){d.fill(0.1);}}),close(){made=-1;}};
 const meter=createMicLevel({},{sharedAudioContext:()=>{made++;return shared;}});
 assert.equal(made,1);assert.equal(meter.state,'running');assert.ok(Math.abs(meter.level()-0.1)<1e-6);
 meter.dispose();assert.deepEqual(nodes,['source','analyser']);assert.equal(made,1,'the shared context is not closed');
});

// v0.102 (re-audit): a "Thank you" the server drops as noise is not captioned on a phone; any tap during the call resumes audio.
import {phoneCaption,likelyHallucination as clientHallucination,resumeAudioOnTap,HALLUCINATION_MIN_MS as CLIENT_HALLUCINATION_MS} from '../../src/lib/phoneVoice.js';
import {likelyHallucination as serverHallucination,confirmedSpeech as serverConfirmed,HALLUCINATION_MIN_MS as SERVER_HALLUCINATION_MS} from '../../server/shared/phone-voice.ts';
test('6.1.1 v0.102 (re-audit): the phone caption follows the server noise rule; a tap during the call resumes the shared audio',async()=>{
 assert.equal(CLIENT_HALLUCINATION_MS,SERVER_HALLUCINATION_MS);
 const samples=['Thank you.','you','Thanks for watching!','Bye-bye.','Okay.','Yes','No','Thank you, that is lovely','(tapping)','What about a size 16?','so','The','Oh'];
 for(const text of samples){assert.equal(clientHallucination(text),serverHallucination(text),text);
  for(const ms of [null,400,900])for(const voiceConfirmed of [false,true])
   if(serverHallucination(text))assert.equal(phoneCaption(text,{ms,voiceConfirmed}),serverConfirmed(text,ms,{voiceConfirmed}),text+' '+ms+' '+voiceConfirmed);}
 const listeners={};let unlocked=0;const target={addEventListener(name,fn){listeners[name]=fn;},removeEventListener(name){delete listeners[name];}};
 const dispose=resumeAudioOnTap({target,unlock:()=>{unlocked++;}});
 listeners.pointerdown();listeners.touchend();assert.equal(unlocked,2,'every tap resumes it');
 dispose();assert.deepEqual(Object.keys(listeners),[],'removed when the call ends');
 // Wired into a phone call: set up with the call, removed on close; a quick TV "Thank you" gets no caption.
 const p=phoneFixture({level:()=>0.002});let wired=0,removed=0;p.deps.resumeAudioOnTap=()=>{wired++;return ()=>{removed++;};};
 const connection=await connectLiveVoice(p.options,p.deps);assert.equal(wired,1);
 p.send({type:'session.created'});p.send({type:'input_audio_buffer.speech_started'});p.send({type:'input_audio_buffer.speech_stopped'});
 p.send({type:'conversation.item.input_audio_transcription.completed',item_id:'tv',transcript:'Thank you.'});
 assert.equal(p.state.captions.some(c=>c[0]==='You'),false,'no caption for a TV "Thank you"');
 p.send({type:'input_audio_buffer.speech_started'});p.send({type:'input_audio_buffer.speech_stopped'});
 p.send({type:'conversation.item.input_audio_transcription.completed',item_id:'ok',transcript:'Okay.'});
 assert.ok(p.state.captions.some(c=>c[0]==='You'&&c[1]==='Okay.'),'a quick "okay" is still captioned');
 connection.close();assert.equal(removed,1);
});

test('6.1.1 v0.103 (re-audit E): when the server ignores the stop after repeated resumes, the phone unmutes and the answer plays on',async()=>{
 const p=phoneFixture();const original=p.options.invoke;
 p.options.invoke=async(name,body)=>{if(body.action==='status'&&body.voiceConfirmed===true){p.state.calls.push({name,body});return {data:{turns:[],voiceStopIgnored:true}};}return original(name,body);};
 const connection=await connectLiveVoice(p.options,p.deps);
 p.send({type:'session.created'});p.send({type:'output_audio_buffer.started'});
 p.send({type:'input_audio_buffer.speech_started'});await tick(600);
 assert.equal(p.confirmations(),1);
 assert.equal(p.state.player.muted,false,'unmuted again: the answer plays on');assert.equal(p.state.phases.at(-1),'speaking');
 connection.close();
});

// v0.122: a regional (GPT-Live) call. GPT-Live does its own listening, so the server's phone profile never reaches it and
// the start reply carries no confirm flag. On a phone the browser still decides: a tap, a scroll, a short noise or a
// transcribed filler does not stop the reply; sustained voice outside a touch, or real words, does. Elsewhere as before.
function regionalFixture({formFactor='phone',level=()=>0.15,touching=false}={}){
 const {state,deps,options}=fixture(),original=options.invoke;let interrupts=0,onSpeech=null,onsetStarts=0;
 options.voiceProvider='openai-gpt-live';
 options.invoke=async(name,body)=>{if(body.action==='start'){const result=await original(name,body);result.data.voiceProvider='openai-gpt-live';return result;}
  if(body.action==='status')return {data:{turns:[],audioGeneration:1,audioClips:[{seq:1,generation:1,audio:'SUQz',text:'Our veils start at £150.'}]}};return {data:{turns:[]}};};
 deps.createClipPlayer=callbacks=>({enqueue:clip=>callbacks.onStart(clip.text),interrupt(){interrupts++;return true;},close(){}});
 deps.createSpeechOnset=(_stream,callbacks)=>{onSpeech=callbacks.onSpeech;return {start(){onsetStarts++;},stop(){},dispose(){},supported:true};};
 deps.createMicLevel=()=>({level,dispose(){},state:'running'});
 deps.createTouchGuard=()=>({active:()=>touching,dispose(){}});
 deps.formFactorOf=()=>formFactor;
 const send=event=>state.peer.channel.onmessage({data:JSON.stringify(event)});
 return {state,deps,options,send,speech:()=>onSpeech(),interrupts:()=>interrupts,onsetStarts:()=>onsetStarts};
}
test('v0.122 regional voice on a phone: a tap, a short noise or a filler leaves the reply playing; sustained voice or words stop it',async()=>{
 const p=regionalFixture({level:()=>0.002});
 const connection=await connectLiveVoice(p.options,p.deps);
 try{
  assert.equal(p.state.calls.find(c=>c.body?.action==='start').body.device.formFactor,'phone');
  await tick(550);const starts=p.onsetStarts(),before=p.interrupts();assert.ok(starts>=1,'the reply is playing and listened over');
  p.speech();await tick(1100);
  assert.equal(p.interrupts(),before,'a short or quiet sound is not an interruption');assert.ok(p.onsetStarts()>starts,'listening again for the visitor');
  p.send({type:'session.input_transcript.delta',delta:'(tapping)'});p.send({type:'session.input_transcript.delta',delta:'Mm.'});
  assert.equal(p.interrupts(),before,'a transcribed tap or filler does not stop it');
  p.send({type:'session.input_transcript.delta',delta:'Actually'});assert.equal(p.interrupts(),before+1,'words stop it at once');
 }finally{connection.close();}
 const v=regionalFixture();const c2=await connectLiveVoice(v.options,v.deps);
 try{await tick(550);const before=v.interrupts();v.speech();await tick(600);assert.equal(v.interrupts(),before+1,'sustained voice over the reply stops it without waiting for words');}
 finally{c2.close();}
 const t=regionalFixture({touching:true});const c3=await connectLiveVoice(t.options,t.deps);
 try{await tick(550);const before=t.interrupts();t.speech();await tick(1100);assert.equal(t.interrupts(),before,'voice-level sound under a touch or scroll is not an interruption');}
 finally{c3.close();}
});
test('v0.122 regional voice on a tablet or computer: unchanged, the first sound over the reply stops it',async()=>{
 const p=regionalFixture({formFactor:'tablet'});
 const connection=await connectLiveVoice(p.options,p.deps);
 try{await tick(550);const before=p.interrupts();
  p.speech();assert.equal(p.interrupts(),before+1);
  p.send({type:'session.input_transcript.delta',delta:'Mm.'});assert.equal(p.interrupts(),before+2,'any transcript stops it, as before');}
 finally{connection.close();}
});
