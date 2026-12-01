import {EventEmitter} from 'node:events';
import {realtimeVoiceSample} from '../../server/runtime/realtime-voice-sample.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import {bridalDemoKey,bridalRealtimeAvailable,bridalLiveProvider} from '../../server/shared/speech-engine.ts';
import {LIVE_VOICE_ORIGIN,createLiveVoiceController} from '../../server/shared/live-voice.ts';
import {createRealtimeSpeech,openBridalRealtime,createRealtimeTranscriptRouter} from '../../server/runtime/bridal-realtime.ts';

test('GPT-Realtime-2 option is restricted to the public Bridal demo on Dev',()=>{
 const priorOrigin=process.env.PUBLIC_ORIGIN,priorKey=process.env.OPENAI_API_KEY;
 const bridal={key:bridalDemoKey,hostOrigin:LIVE_VOICE_ORIGIN,testHarness:false};
 try{
  process.env.PUBLIC_ORIGIN=LIVE_VOICE_ORIGIN;
  process.env.OPENAI_API_KEY='test-key';
  assert.equal(bridalRealtimeAvailable(bridal),true);
  for(const selected of ['openai-realtime','elevenlabs-speech-engine'])assert.equal(bridalLiveProvider({bridal_voice_provider:selected},bridal),selected);
  assert.equal(bridalRealtimeAvailable({...bridal,key:'other-customer'}),false);
  assert.equal(bridalRealtimeAvailable({...bridal,hostOrigin:'https://other.example'}),false);
  assert.equal(bridalRealtimeAvailable({...bridal,testHarness:true}),false);
  delete process.env.OPENAI_API_KEY;
  assert.equal(bridalRealtimeAvailable(bridal),false);
  process.env.OPENAI_API_KEY='test-key';
  process.env.PUBLIC_ORIGIN='https://live.example';
  assert.equal(bridalRealtimeAvailable(bridal),false);
 }finally{
  if(priorOrigin===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=priorOrigin;
  if(priorKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=priorKey;
 }
});

test('Realtime preview requests the chosen voice and returns a playable mono sample',async()=>{
 class SampleSocket extends EventEmitter{
  constructor(){super();queueMicrotask(()=>this.emit('message',JSON.stringify({type:'session.created'})));}
  send(raw){const {response}=JSON.parse(raw);assert.equal(response.audio.output.voice,'cedar');
   this.emit('message',JSON.stringify({type:'response.output_audio.delta',delta:Buffer.from([0,0,1,0]).toString('base64')}));
   this.emit('message',JSON.stringify({type:'response.done',response:{status:'completed'}}));
  }
  close(){this.emit('close');}
 }
 const wav=Buffer.from(await realtimeVoiceSample('cedar','Hello','test',SampleSocket as any),'base64');
 assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.readUInt32LE(24),24000);
 assert.equal(wav.readUInt32LE(40),4);
});
test('Realtime call configuration disables automatic answers and enables interruption',async()=>{
 const requests=[];
 const call=await openBridalRealtime('v=0\r\n','test-key',async (url,options)=>{
  requests.push(url);
  if(url.endsWith('/calls')){
   const session=JSON.parse(options.body.get('session'));
   assert.equal(session.model,'gpt-realtime-2');
   assert.equal(session.audio.output.voice,'cedar');
   assert.equal(session.audio.input.turn_detection.create_response,false);
   assert.equal(session.audio.input.turn_detection.interrupt_response,true);
   assert.deepEqual(session.tools,[]);
   return new Response('v=0\r\n',{headers:{location:'/v1/realtime/calls/rtc_test'}});
  }
  return new Response(null,{status:204});
 },'cedar');
 assert.match(call.url,/\?call_id=rtc_test$/);
 await call.hangup();
 assert.match(requests[1],/\/rtc_test\/hangup$/);
});

test('Realtime reads the trusted booking review with its exact time and supports cancelling speech',()=>{
 const events=[];
 const voice=createRealtimeSpeech({send:event=>events.push(event),onState:()=>{},onAudioError:assert.fail});
 voice.reply({answer:'Let’s review.',bd:{voiceForm:{phase:'review',kind:'appointment',fields:[],timeLabel:'Thursday 3 December at 2:30 pm'}}});
 assert.equal(events[0].type,'response.create');
 assert.match(events[0].response.input[0].content[0].text,/Thursday 3 December at 2:30 pm/);
 assert.deepEqual(events[0].response.tools,[]);
 voice.interrupt();
 assert.deepEqual(events.slice(1).map(event=>event.type),['response.cancel','output_audio_buffer.clear']);
 voice.reply({answer:'Of course. Take your time.',bd:{voiceForm:{phase:'review',kind:'appointment',timeLabel:'Thursday 3 December at 2:30 pm'}}},'Hold on.');
 assert.equal(events.at(-1).response.input[0].content[0].text,'Of course. Take your time.');
});

test('Realtime interruption invalidates pending consent and routes the latest final transcript once',async()=>{
 let release,consentCommitted=false,started;
 const confirmed=new Promise(resolve=>{started=resolve;});
 const wait=new Promise(resolve=>{release=resolve;});
 const turns=[];
 const controller=createLiveVoiceController({
  initialRequestForm:true,send:()=>{},onQuestion:()=>{},onTurn:turn=>turns.push(turn),onError:assert.fail,
  async ask(question,control){
   if(question==='Yes'){started();await wait;consentCommitted=control.isCurrent();}
   return {answer:'The review is still open.'};
  },
 });
 const router=createRealtimeTranscriptRouter({controller,onSpeech:()=>{},onFailure:assert.fail});
 const route=event=>router.handle(event);
 const final=(id,transcript)=>({type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript});
 route({type:'input_audio_buffer.speech_started',item_id:'first'});
 route(final('first','Yes'));
 await confirmed;
 route({type:'input_audio_buffer.speech_started',item_id:'second'});
 route(final('second','Hold on'));
 route(final('second','Hold on'));
 route(final('first','Yes'));
 release();
 await controller.drain();
 assert.equal(consentCommitted,false);
 assert.equal(turns[0].interrupted,true);
 assert.equal(turns.length,2);
 assert.equal(turns[1].question,'Hold on');
});

test('overlapping Realtime transcripts retain the service and are delivered once in speech order',()=>{
 const turns=[];
 let interruptions=0;
 const router=createRealtimeTranscriptRouter({controller:{interrupt(){interruptions++;},transcript:text=>turns.push(text)},onSpeech:()=>{},onFailure:assert.fail});
 const speech=(phase,id)=>router.handle({type:'input_audio_buffer.speech_'+phase,item_id:id});
 const complete=(id,text)=>router.handle({type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript:text});
 speech('started','first');
 speech('stopped','first');
 speech('started','second');
 speech('stopped','second');
 complete('second','What times do you have?');
 assert.deepEqual(turns,[]);
 complete('first','I would like a bridal try-on appointment.');
 complete('first','I would like a bridal try-on appointment.');
 assert.deepEqual(turns,['I would like a bridal try-on appointment.\nWhat times do you have?']);
 assert.equal(interruptions,2);
 router.close();
});

test('missing transcription cannot turn compound speech into consent',async()=>{
 const turns=[];
 let failed;
 const reported=new Promise(resolve=>{failed=resolve;});
 const keepAlive=setTimeout(()=>{},1000);
 const router=createRealtimeTranscriptRouter({controller:{interrupt(){},transcript:text=>turns.push(text)},onSpeech:()=>{},onFailure:failed,transcriptTimeoutMs:5});
 try{
  router.handle({type:'input_audio_buffer.speech_started',item_id:'first'});
  router.handle({type:'input_audio_buffer.speech_stopped',item_id:'first'});
  router.handle({type:'input_audio_buffer.speech_started',item_id:'second'});
  router.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'second',transcript:'Yes.'});
  await reported;
  assert.deepEqual(turns,[]);
 }finally{clearTimeout(keepAlive);router.close();}
});
