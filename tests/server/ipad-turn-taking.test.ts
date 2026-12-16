// v0.13 iPad voice turn-taking: the assistant kept waiting after the visitor stopped. iPadOS Safari reports a
// Macintosh user agent, room noise lifted by automatic gain looked like speech, one empty speech fragment discarded the
// whole turn, and a short "yes" was dropped as a backchannel while a clip with no playback report still counted as
// playing. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyAudioDevice,describeDevice,isIPad} from '../../src/lib/turnTaking.js';
import {deviceProfile,deviceClass,turnDetection,noiseReductionFor,expectsReply,createTurnGate,SPEAKER_SILENCE_MS} from '../../server/shared/turn-taking.ts';
import {voiceTuning} from '../../server/shared/voice-tuning.ts';
import {openBridalRealtime,createRealtimeTranscriptRouter} from '../../server/runtime/bridal-realtime.ts';
import {issueClip,clipStillPlaying,clipDurationMs,CLIP_FINISH_GRACE_MS} from '../../server/shared/voice-delivery.ts';
import {speechThreshold,createNoiseFloor,turnShouldEnd,blockLevel,createVoiceCapture,MIN_THRESHOLD,MAX_THRESHOLD,END_SILENCE_MS,CALIBRATION_MS} from '../../src/lib/voiceCapture.js';

const IPAD_UA='Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

test('an iPad that reports a Macintosh user agent is detected and gets the loudspeaker class',async()=>{
 assert.equal(isIPad({userAgent:IPAD_UA,maxTouchPoints:5}),true);
 assert.equal(isIPad({userAgent:IPAD_UA,maxTouchPoints:0}),false,'A Mac has no touch points');
 assert.equal(isIPad({userAgent:'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'}),true);
 assert.equal(classifyAudioDevice({tablet:true,mobile:true,input:'iPad Microphone',output:'iPad Speaker'}),'speakerphone');
 assert.equal(classifyAudioDevice({tablet:true,input:'AirPods Pro',output:'AirPods Pro'}),'bluetooth_headset','A headset on an iPad is still a headset');
 assert.equal(classifyAudioDevice({tablet:true,input:'Wired Headset Microphone',output:'Wired Headphones'}),'wired_headset');
 assert.equal(classifyAudioDevice({input:'MacBook Pro Microphone',output:'MacBook Pro Speakers'}),'desktop','A Mac stays a computer');
 const ipad=await describeDevice({navigator:{userAgent:IPAD_UA,maxTouchPoints:5,mediaDevices:{enumerateDevices:async()=>[]}}});
 assert.deepEqual(ipad,{form:'mobile',output:'speaker',class:'speakerphone'});
 const mac=await describeDevice({navigator:{userAgent:IPAD_UA,maxTouchPoints:0,mediaDevices:{enumerateDevices:async()=>[]}}});
 assert.equal(mac.form,'desktop');assert.notEqual(mac.class,'speakerphone');
});

test('the iPad loudspeaker profile uses silence endpointing and far-field noise reduction',async()=>{
 const device={form:'mobile',output:'speaker',class:'speakerphone'};
 assert.equal(deviceProfile(device),'speakerphone');
 const tuning=voiceTuning({},{},deviceClass(device));
 const detection:any=turnDetection(deviceProfile(device),{tuning});
 assert.equal(detection.type,'server_vad');assert.equal(detection.eagerness,undefined,'No semantic_vad eagerness auto');
 assert.ok(detection.silence_duration_ms>=900&&detection.silence_duration_ms<=1000,String(detection.silence_duration_ms));
 assert.equal(turnDetection('speakerphone').silence_duration_ms,SPEAKER_SILENCE_MS);
 assert.deepEqual(noiseReductionFor('speakerphone'),{type:'far_field'});
 assert.deepEqual(noiseReductionFor('mobile'),{type:'far_field'});
 assert.deepEqual(noiseReductionFor('desktop'),{type:'far_field'});
 assert.deepEqual(noiseReductionFor('headset'),{type:'near_field'},'near_field only for headsets');
 // The noise reduction reaches the Realtime session.
 for(const [profile,expected] of [['speakerphone','far_field'],['headset','near_field']]){
  let session:any=null;
  await openBridalRealtime('v=0 offer','synthetic-key',(async(_url:string,init:any)=>{session=JSON.parse(init.body.get('session'));return new Response('v=0 answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_synthetic'}});}) as any,'marin',null,noiseReductionFor(profile));
  assert.equal(session.audio.input.noise_reduction.type,expected);
 }
});

test('email and phone spelling uses a fixed silence, not semantic eagerness low',()=>{
 for(const profile of ['desktop','mobile','headset','speakerphone']){
  const detection:any=turnDetection(profile,{spelling:true,tuning:{spelling_silence_ms:1500}});
  assert.equal(detection.type,'server_vad',profile);assert.equal(detection.silence_duration_ms,1500);assert.equal(detection.eagerness,undefined);
 }
});

test('an empty speech fragment is left out instead of discarding the whole turn',()=>{
 const turns:string[]=[];let failures=0;
 const router=createRealtimeTranscriptRouter({controller:{interrupt(){},transcript:(text:string)=>{turns.push(text);return Promise.resolve();}},onSpeech:()=>{},onFailure:()=>failures++});
 const say=(id:string,transcript:string)=>{router.handle({type:'input_audio_buffer.speech_started',item_id:id});router.handle({type:'input_audio_buffer.speech_stopped',item_id:id});};
 say('a','');say('b','');
 router.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'b',transcript:'Yes, Friday morning suits me.'});
 router.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'a',transcript:'  '});
 assert.deepEqual(turns,['Yes, Friday morning suits me.']);assert.equal(failures,0);
 // Noise alone is not a turn and is not reported as a failure.
 say('c','');router.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'c',transcript:''});
 assert.equal(turns.length,1);assert.equal(failures,0);
 // A transcription that failed means real words were lost: the compound turn is still refused, never reduced to "yes".
 say('d','');say('e','');
 router.handle({type:'conversation.item.input_audio_transcription.failed',item_id:'d'});
 router.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'e',transcript:'Yes.'});
 assert.equal(turns.length,1);assert.equal(failures,1);
 router.close();
});

test('a short "yes" answers a question even while the assistant is still speaking',()=>{
 assert.equal(expectsReply({text:'Shall I send your request?'}),true);
 assert.equal(expectsReply({text:'Is that correct?"'}),true);
 assert.equal(expectsReply({text:'We open at nine.'}),false);
 assert.equal(expectsReply({text:'Please check your details.',form:{active:true,phase:'review'}}),true,'A read-back awaiting confirmation');
 assert.equal(expectsReply({text:'Thanks.',form:{active:true,phase:'field'}}),false);
 assert.equal(expectsReply({text:'Saved.',form:{active:false,phase:'complete'}}),false);
 const delivered:string[]=[];let asking=true;
 const gate=createTurnGate({deliver:(text:string)=>delivered.push(text),assistantSpeaking:()=>true,expectsReply:()=>asking});
 for(const said of ['yes','okay','sure','Yeah.'])assert.equal(gate.transcript(said),'delivered',said);
 assert.equal(gate.transcript('mm-hm'),'dropped','A non-committal sound is never an answer');
 asking=false;
 assert.equal(gate.transcript('okay'),'dropped','Without a question, "okay" while the assistant speaks is a backchannel');
 assert.deepEqual(delivered,['yes','okay','sure','Yeah.']);
});

test('a clip with no playback report counts as finished at its expected end plus 300 ms',()=>{
 const issued=new Map<number,any>();
 const text='Would you like me to book that for you?';
 issueClip(issued,{seq:1,generation:1,response:1,segment:0,segments:2,text},10_000);
 issueClip(issued,{seq:2,generation:1,response:1,segment:1,segments:2,text:'Thanks.'},10_100);
 const first=issued.get(1),second=issued.get(2);
 assert.equal(first.expected_end_at,10_000+clipDurationMs({text}));
 assert.equal(second.expected_end_at,first.expected_end_at+clipDurationMs({text:'Thanks.'}),'Clips of one reply play one after another');
 assert.equal(clipStillPlaying(first,first.expected_end_at+CLIP_FINISH_GRACE_MS),true);
 assert.equal(clipStillPlaying(first,first.expected_end_at+CLIP_FINISH_GRACE_MS+1),false);
 first.status='played';assert.equal(clipStillPlaying(first,10_001),false,'A playback report always wins');
 assert.equal(clipDurationMs({text:'',durationMs:2500}),2500,'A reported duration is used when there is one');
 assert.equal(clipDurationMs({text:'Hi'}),600);
 assert.equal(clipStillPlaying({status:'issued'},Date.now()),true,'An older clip without an expected end keeps the old rule');
});

test('voice capture: the speech threshold follows the measured noise floor within safe limits',()=>{
 assert.equal(speechThreshold(0),MIN_THRESHOLD);
 assert.equal(speechThreshold(0.004),MIN_THRESHOLD,'Never below the old fixed level');
 assert.ok(Math.abs(speechThreshold(0.02)-0.06)<1e-9,'About three times the floor');
 assert.equal(speechThreshold(0.08),MAX_THRESHOLD,'Capped so speech is always heard');
 assert.equal(blockLevel(new Float32Array(4).fill(0.5)),0.5);
 const floor=createNoiseFloor();
 assert.equal(floor.threshold(),MIN_THRESHOLD,'The old level applies until the room has been measured');
 // iPad automatic gain: room noise at 0.03, above the old fixed 0.018.
 for(let ms=0;ms<CALIBRATION_MS;ms+=100)floor.observe(0.03+(ms===200?0.05:0),100);
 assert.equal(floor.ready,true);assert.equal(floor.floor,0.03,'The quietest block is the floor, so early speech does not raise it');
 assert.ok(Math.abs(floor.threshold()-0.09)<1e-9);
 assert.ok(0.03<floor.threshold(),'Room noise no longer counts as speech');
 floor.observe(0.01,100,{speaking:true});assert.equal(floor.floor,0.03,'Not adjusted while the visitor speaks');
 floor.observe(0.01,100);assert.equal(floor.floor,0.01,'A quieter room lowers the floor');
 assert.equal(turnShouldEnd({now:2000,lastSound:2000-END_SILENCE_MS,seconds:2}),false);
 assert.equal(turnShouldEnd({now:2001,lastSound:2000-END_SILENCE_MS,seconds:2}),true,'The turn ends 900 ms after the last loud block');
 assert.equal(turnShouldEnd({now:0,lastSound:0,seconds:25}),true);
});

test('voice capture ends the turn in iPad room noise and resumes a context Safari suspends',async()=>{
 const saved={navigator:Object.getOwnPropertyDescriptor(globalThis,'navigator'),performance:Object.getOwnPropertyDescriptor(globalThis,'performance'),window:(globalThis as any).window};
 let processor:any,clock=0,resumed=0;const turns:any[]=[],listeners:Record<string,()=>void>={};
 const context:any={sampleRate:16000,state:'running',destination:{},async resume(){resumed++;this.state='running';},
  addEventListener:(name:string,fn:()=>void)=>{listeners[name]=fn;},removeEventListener:(name:string)=>{delete listeners[name];},
  createMediaStreamSource:()=>({connect(){},disconnect(){}}),createScriptProcessor:()=>(processor={connect(){},disconnect(){},onaudioprocess:null}),
  createGain:()=>({gain:{value:1},connect(){},disconnect(){}})};
 try{
  Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[{stop(){}}]})}}});
  Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>clock}});
  (globalThis as any).window={AudioContext:function(){}};
  const capture=await createVoiceCapture((blob:any)=>turns.push(blob),(error:any)=>{throw error;},undefined,{context});
  const frame=(value:number)=>{processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(2048).fill(value)}});clock+=128;};
  // The room is measured first: steady noise at 0.03 (above the old fixed 0.018).
  for(let i=0;i<4;i++)frame(0.03);
  capture.listen();
  for(let i=0;i<6;i++)frame(0.2);
  for(let i=0;i<8;i++)frame(0.03);
  assert.equal(turns.length,1,'The turn ends about 900 ms after the visitor stops, despite the room noise');
  context.state='suspended';listeners.statechange?.();
  assert.equal(resumed>=2,true,'A suspended context is resumed');
  capture.dispose();
  assert.equal(listeners.statechange,undefined,'The listener is removed when voice stops');
 }finally{
  if(saved.navigator)Object.defineProperty(globalThis,'navigator',saved.navigator);else delete (globalThis as any).navigator;
  if(saved.performance)Object.defineProperty(globalThis,'performance',saved.performance);
  if(saved.window===undefined)delete (globalThis as any).window;else (globalThis as any).window=saved.window;
 }
});

// Build 6.1.1: phone, tablet or desktop. Only a phone gets the phone voice profile; tablets and computers stay as 6.1.
import {formFactorOf} from '../../src/lib/turnTaking.js';
test('6.1.1 the browser tells a phone from a tablet and a computer, including iPadOS and "Request desktop website"',()=>{
 const IPHONE_SAFARI='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
 const IPHONE_CHROME='Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
 const ANDROID_PHONE='Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
 const ANDROID_TABLET='Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
 const WINDOWS='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
 const cases:[string,any,any,string][]=[
  ['iPhone Safari',{userAgent:IPHONE_SAFARI,maxTouchPoints:5},{width:393,height:852},'phone'],
  ['iPhone Chrome',{userAgent:IPHONE_CHROME,maxTouchPoints:5},{width:430,height:932},'phone'],
  ['iPhone, Request desktop website',{userAgent:IPAD_UA,maxTouchPoints:5},{width:390,height:844},'phone'],
  ['Android phone Chrome',{userAgent:ANDROID_PHONE,maxTouchPoints:5,userAgentData:{mobile:true}},{width:412,height:915},'phone'],
  ['Android phone, desktop site',{userAgent:'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',maxTouchPoints:5},{width:412,height:915},'phone'],
  ['iPad Safari (Macintosh user agent)',{userAgent:IPAD_UA,maxTouchPoints:5},{width:820,height:1180},'tablet'],
  ['iPad mini',{userAgent:IPAD_UA,maxTouchPoints:5},{width:744,height:1133},'tablet'],
  ['iPad, older user agent',{userAgent:'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)',maxTouchPoints:5},{width:810,height:1080},'tablet'],
  ['Android tablet Chrome',{userAgent:ANDROID_TABLET,maxTouchPoints:10,userAgentData:{mobile:false}},{width:800,height:1280},'tablet'],
  ['Android tablet Firefox',{userAgent:'Mozilla/5.0 (Android 14; Tablet; rv:133.0) Gecko/133.0 Firefox/133.0',maxTouchPoints:10},{width:800,height:1280},'tablet'],
  ['Android tablet Samsung Internet',{userAgent:'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Safari/537.36',maxTouchPoints:10},{width:800,height:1280},'tablet'],
  ['Android tablet saying Mobile but client hints not mobile',{userAgent:ANDROID_PHONE,maxTouchPoints:10,userAgentData:{mobile:false}},{width:800,height:1280},'tablet'],
  ['Android phone Firefox',{userAgent:'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',maxTouchPoints:5},{width:412,height:915},'phone'],
  ['Android phone Samsung Internet',{userAgent:'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36',maxTouchPoints:5},{width:384,height:832},'phone'],
  ['Mac',{userAgent:IPAD_UA,maxTouchPoints:0},{width:1512,height:982},'desktop'],
  ['Windows touch laptop',{userAgent:WINDOWS,maxTouchPoints:10},{width:1280,height:800},'desktop'],
  ['Windows',{userAgent:WINDOWS,maxTouchPoints:0},{width:1920,height:1080},'desktop'],
  ['no screen size',{userAgent:IPHONE_SAFARI,maxTouchPoints:5},undefined,'phone'],
 ];
 for(const [name,nav,screen,expected] of cases)assert.equal(formFactorOf(nav,screen),expected,name);
});
