// P2-01 native continuous voice. The native model voices only turn-taking replies; anything carrying a business
// claim, a figure, contact or booking details is voiced word for word by the exact adapter. One renderer owns each
// reply, native replies count in heard-state, a native failure falls back without losing the reply, and the native
// layer can never take an action. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {rendererFor,createVoiceCoordinator,NATIVE_PROVIDER_MATRIX} from '../../server/shared/native-voice.ts';
import {deliverySummary} from '../../server/shared/voice-capacity.ts';
import {startLiveVoice} from '../../server/runtime/live-voice.ts';
import {nativeVoiceAvailable} from '../../server/shared/speech-engine.ts';

const ask=(wording:string,key='need')=>({bd:{question:{key,wording}}});
const cases:[string,any,string][]= [
 ['a grounded answer',{answer:'Garden offices take about three weeks to install.',grounded:true,answerStatus:'answered'},'strict'],
 ['a price, even in a clarification',{answer:'Did you mean the £18,000 studio?',answerStatus:'clarification'},'strict'],
 ['missing evidence',{answer:'I don’t have that information.',answerStatus:'no_retrieved_evidence'},'strict'],
 ['an out-of-scope reply',{answer:'I can only help with questions about this business.',answerStatus:'out_of_scope'},'strict'],
 ['booking details read back',{answer:'Please check these details.',answerStatus:'request_form',bd:{voiceForm:{phase:'review',fields:[]}}},'strict'],
 ['a completed booking',{answer:'Your callback is booked.',answerStatus:'request_form',bd:{voiceForm:{phase:'complete',receipt:{status:'Scheduled'}}}},'strict'],
 ['an email address',{answer:'Is that jo@example.invalid?',answerStatus:'request_form'},'strict'],
 ['a clarifying question',{answer:'Which service do you mean?',answerStatus:'clarification'},'native'],
 ['a request-form question',{answer:'',answerStatus:'request_form',...ask('What is the best name to use?','name')},'native'],
 ['a handoff offer',{answer:'Would you like someone from the team to call you?',answerStatus:'handoff'},'native'],
];
for(const [label,reply,expected] of cases)test('P2-01 renderer for '+label+' is '+expected,()=>assert.equal(rendererFor(reply).renderer,expected,rendererFor(reply).reason));

test('the provider matrix records that native speech cannot guarantee exact words and is not yet verified',()=>{
 const matrix=NATIVE_PROVIDER_MATRIX['gpt-realtime-2'];
 assert.equal(matrix.exact_wording,false);assert.equal(matrix.pre_playback_transcript,false);assert.equal(matrix.tools,'disabled');assert.equal(matrix.verified,null);
});

function rig(){
 const log:string[]=[],issued=new Map(),unheard:string[]=[],fallbacks:string[]=[];
 const native={speak:(text:string)=>log.push('native.speak:'+text),interrupt:()=>log.push('native.interrupt')};
 const strict={speakText:(text:string,meta:any)=>log.push('strict.speak:'+text+(meta?.questionKey?' ['+meta.questionKey+']':'')),interrupt:()=>log.push('strict.interrupt')};
 const coordinator=createVoiceCoordinator({native,strict,issued,onUnheard:(key:string)=>unheard.push(key),onFallback:(reason:string)=>fallbacks.push(reason)});
 return {log,issued,unheard,fallbacks,coordinator};
}

test('exactly one renderer owns each reply and the other is silenced first',()=>{
 const {log,coordinator}=rig();
 coordinator.reply({answer:'Which service do you mean?',answerStatus:'clarification'});
 assert.deepEqual(log,['strict.interrupt','native.speak:Which service do you mean?']);assert.equal(coordinator.owner,'native');
 log.length=0;
 coordinator.reply({answer:'Studios start from £18,000 excluding VAT.',grounded:true,answerStatus:'answered',...ask('When would you like it installed?','timeframe')});
 assert.deepEqual(log,['native.interrupt','strict.speak:Studios start from £18,000 excluding VAT. When would you like it installed? [timeframe]']);
 assert.equal(coordinator.owner,'strict');
 log.length=0;coordinator.opening('Hello, I’m the Synthetic Garden Rooms assistant.');
 assert.deepEqual(log,['native.interrupt','strict.speak:Hello, I’m the Synthetic Garden Rooms assistant.'],'The business opening is exact wording');
});

test('a native question counts as asked only when its audio finished; a cut-off one is re-askable',()=>{
 const {issued,unheard,coordinator}=rig();
 coordinator.reply({answer:'',answerStatus:'request_form',...ask('What is the best name to use?','name')});
 coordinator.event({type:'output_audio_buffer.started'});coordinator.event({type:'output_audio_buffer.stopped'});
 assert.deepEqual(unheard,[]);
 coordinator.reply({answer:'',answerStatus:'request_form',...ask('And your email address?','email')});
 coordinator.event({type:'output_audio_buffer.cleared'});
 assert.deepEqual(unheard,['email']);
 assert.deepEqual(deliverySummary(issued),{segments_issued:2,segments_played:1,segments_interrupted:1,segments_unplayed:0,segments_unreported:0,played_ms:0});
 coordinator.event({type:'output_audio_buffer.stopped'});
 assert.deepEqual(deliverySummary(issued).segments_played,1,'A late event cannot mark an interrupted reply as heard');
});

test('a failed native reply falls back to the exact adapter with the same words and question',()=>{
 const {log,issued,fallbacks,coordinator}=rig();
 coordinator.reply({answer:'',answerStatus:'request_form',...ask('What is the best name to use?','name')});
 log.length=0;
 coordinator.event({type:'response.done',response:{status:'failed'}});
 assert.deepEqual(fallbacks,['native_failed']);
 assert.deepEqual(log,['native.interrupt','strict.speak:What is the best name to use? [name]']);
 assert.equal([...issued.values()][0].status,'unplayed');assert.equal(coordinator.owner,'strict');
});

test('the native layer cannot take an action: tool calls are dropped and counted',()=>{
 const {log,coordinator}=rig();
 coordinator.reply({answer:'Which service do you mean?',answerStatus:'clarification'});log.length=0;
 coordinator.event({type:'response.function_call_arguments.done',name:'book_callback',arguments:'{}'});
 coordinator.event({type:'response.output_item.added',item:{type:'function_call',name:'book_callback'}});
 assert.equal(coordinator.blockedToolCalls,2);assert.deepEqual(log,[]);
});

test('interrupting stops both renderers and later events from the old reply change nothing',()=>{
 const {log,issued,coordinator}=rig();
 coordinator.reply({answer:'Which service do you mean?',answerStatus:'clarification'});log.length=0;
 coordinator.interrupt();
 assert.deepEqual(log,['native.interrupt','strict.interrupt']);assert.equal(coordinator.owner,'');
 coordinator.event({type:'response.done',response:{status:'failed'}});
 assert.deepEqual(log,['native.interrupt','strict.interrupt'],'No fallback for a reply that was already interrupted');
 assert.equal([...issued.values()][0].status,'interrupted');
});

test('native voice is a tenant pilot: off unless the environment allows it and the workspace opts in',()=>{
 const saved={caps:process.env.ENGAGE_CAPABILITIES,key:process.env.OPENAI_API_KEY};
 try{
  process.env.OPENAI_API_KEY='server-test-key';
  const ws={capabilities:['native_voice_v1']};
  delete process.env.ENGAGE_CAPABILITIES;assert.equal(nativeVoiceAvailable(ws,{}),false,'Not in the legacy Dev default');
  process.env.ENGAGE_CAPABILITIES='native_voice_v1';
  assert.equal(nativeVoiceAvailable(ws,{}),true);
  assert.equal(nativeVoiceAvailable({capabilities:[]},{}),false);
  assert.equal(nativeVoiceAvailable(ws,{testHarness:true}),false);
  delete process.env.OPENAI_API_KEY;assert.equal(nativeVoiceAvailable(ws,{}),false);
 }finally{for(const [name,value] of [['ENGAGE_CAPABILITIES',saved.caps],['OPENAI_API_KEY',saved.key]])if(value===undefined)delete process.env[name];else process.env[name]=value;}
});

test('P2-01 end to end: a native session voices a priced answer exactly and lets the native model ask the clarifying question',async()=>{
 const sent:any[]=[];let socket:any;
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const replies:any={'How much is a studio?':{answer:'Studios start from £18,000 excluding VAT.',grounded:true,answerStatus:'answered',sources:[{id:'source-1'}]},'Can you fit one?':{answer:'Which size of room do you mean?',answerStatus:'clarification'}};
 const spoken:string[]=[];let prefetches=0;
 const entry:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 synthetic-offer',key:'public-key',sessionToken:'chat-secret',voiceProvider:'openai-realtime'},
  {apiKey:'server-test-key',workspace:{id:'native-tenant',realtime_voice_name:'marin',assistant_behaviour:{}}},{id:'conversation-native',message_count:1},{
  Socket:FakeSocket,unheard:async()=>{},prefetch:async()=>{prefetches++;},ask:async(question:string)=>replies[question.split('\n').at(-1)]||{answer:'Sorry?',answerStatus:'clarification'},
  applicationSpeech:async(text:string)=>{spoken.push(text);return {audio:'AAAA',mimeType:'audio/mpeg'};},
  fetch:async()=>new Response('v=0 synthetic-answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_synthetic'}})});
 const {findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const live=findLiveVoice(entry.id,entry.secret,'native-tenant','conversation-native');
 try{
  const say=(id:string,transcript:string)=>{for(const event of [{type:'input_audio_buffer.speech_started',item_id:id},{type:'conversation.item.input_audio_transcription.delta',item_id:id,delta:transcript},{type:'input_audio_buffer.speech_stopped',item_id:id},{type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript}])socket.emit('message',Buffer.from(JSON.stringify(event)));};
  const settle=()=>new Promise(resolve=>setTimeout(resolve,30));
  say('item-1','How much is a studio?');await settle();await live.speech.drain();
  const nativeText=()=>sent.filter(e=>e.type==='response.create').map(e=>e.response.input[0].content[0].text);
  assert.deepEqual(spoken,['Studios start from £18,000 excluding VAT.'],'The price is voiced word for word by the exact adapter');
  assert.ok(!nativeText().some(text=>/18,000/.test(text)),'The native model is never given the priced claim');
  assert.equal(live.audio.at(-1).text,'Studios start from £18,000 excluding VAT.');
  say('item-2','Can you fit one?');await settle();
  assert.deepEqual(nativeText().at(-1),'Which size of room do you mean?','The clarifying question is voiced natively');
  assert.equal(spoken.length,1,'No exact clip is made for a native reply');
  assert.ok(sent.every(e=>!e.response||(Array.isArray(e.response.tools)&&e.response.tools.length===0&&e.response.tool_choice==='none')),'Native responses carry no tools');
  assert.deepEqual(live.coordinator.decisions.map((d:any)=>d.renderer),['strict','native']);
  // P2-02: partial speech warmed retrieval once per turn, and both turns were timed from the provider's speech end.
  assert.equal(prefetches,2);
  assert.deepEqual(live.timing.turns.map((t:any)=>t.speech_end_source),['provider_vad','provider_vad']);
  assert.ok(live.timing.turns.every((t:any)=>Number.isInteger(t.transcript_to_reply_ms)));
 }finally{live.close();}
});
