// Next build, change 1: one voice from start to finish (native_claims_v1). The live model voices approved claims in
// the conversation's own voice, and every sentence is checked against the approved words before it plays. Any
// mismatch, error or unrenderable sentence falls back to the exact engine. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {canonicalTokens,spokenMatches,nativeRenderable,plausibleDuration,pcmToWav,checkedRender,nativeClaimSpeech,realtimeRenderer,verifyMode,newNativeClaimStats,PCM_RATE} from '../../server/shared/native-claims.ts';
import {withSpeechCache,speechCacheKey,memorySpeechStore,prewarmSpeech,speechVoice,audioFormat} from '../../server/shared/speech-cache.ts';
import {tenantCapability} from '../../server/shared/capabilities.ts';
import {startLiveVoice,findLiveVoice} from '../../server/runtime/live-voice.ts';

const pcm=(seconds:number)=>Buffer.alloc(Math.round(seconds*PCM_RATE)*2);

test('approved words and their spoken forms agree, figure for figure',()=>{
 const same:[string,string][]=[
  ['Studios start from £18,000 excluding VAT.','Studios start from eighteen thousand pounds excluding VAT'],
  ['A survey costs £18.50.','A survey costs eighteen pounds fifty.'],
  ['We open at 9:30am on Friday 5th June.','We open at nine thirty a.m. on Friday the fifth of June.'],
  ['Deposits are 10% of the price.','Deposits are ten per cent of the price.'],
  ['Delivery is £250 within 2,500 metres.','Delivery is two hundred and fifty pounds within two thousand five hundred metres.'],
  ['Installation takes 3 to 5 days.','Installation takes three to five days.'],
  ['We close at 5pm.','We close at five p.m.'],
 ];
 for(const [approved,heard] of same)assert.ok(spokenMatches(approved,heard),approved+' / '+heard);
 const different:[string,string][]=[
  ['Studios start from £18,000 excluding VAT.','Studios start from nineteen thousand pounds excluding VAT'],
  ['Studios start from £18,000 excluding VAT.','Studios start from eighteen thousand pounds including VAT'],
  ['Studios start from £18,000 excluding VAT.','Studios start from eighteen thousand pounds'],
  ['Studios start from £18,000 excluding VAT.','Studios start from eighteen thousand pounds excluding VAT, guaranteed'],
  ['Planning permission is needed.','Planning permission is not needed.'],
  ['We open at 9:30am.','We open at nine a.m.'],
  ['We open at 9:30am.','We open at 9:30pm.'],
  ['A survey costs £18.50.','A survey costs eighteen pounds.'],
  ['Hello.',''],
 ];
 for(const [approved,heard] of different)assert.ok(!spokenMatches(approved,heard),approved+' / '+heard);
 assert.deepEqual(canonicalTokens('nine thirty'),['9','30'],'A time is two numbers, not 39');
 assert.deepEqual(canonicalTokens('twenty five'),['25']);
});

test('emails, web addresses and over-long text always use the exact engine; audio length must fit the words',()=>{
 assert.equal(nativeRenderable('Email hello@example.invalid for a quote.'),false);
 assert.equal(nativeRenderable('See www.example.invalid for details.'),false);
 assert.equal(nativeRenderable('x'.repeat(601)),false);
 assert.equal(nativeRenderable('Studios start from £18,000 excluding VAT.'),true);
 assert.equal(plausibleDuration('Studios start from £18,000 excluding VAT.',pcm(3).length),true);
 assert.equal(plausibleDuration('Studios start from £18,000 excluding VAT.',pcm(12).length),false,'Room for extra words is not allowed');
 assert.equal(plausibleDuration('Hello.',pcm(0.1).length),false);
 const wav=pcmToWav(pcm(1));
 assert.equal(wav.toString('ascii',0,4),'RIFF');assert.equal(wav.toString('ascii',8,12),'WAVE');assert.equal(wav.readUInt32LE(24),PCM_RATE);assert.equal(wav.length,44+PCM_RATE*2);
});

const CLAIM='Studios start from £18,000 excluding VAT.',SAID='Studios start from eighteen thousand pounds excluding VAT.';
function harness({transcript=SAID,heard=SAID,fail=false}:any={}){
 const exact:string[]=[],renders:string[]=[],checks:number[]=[];
 const speak=nativeClaimSpeech({
  render:async(text:string)=>{renders.push(text);if(fail)throw Error('provider down');return {pcm:pcm(2.5),transcript};},
  transcribe:async(wav:Buffer)=>{checks.push(wav.length);return heard;},
  fallback:async(text:string)=>{exact.push(text);return {audio:Buffer.from('mp3').toString('base64'),mimeType:'audio/mpeg'};},
 });
 return {speak,exact,renders,checks};
}

test('a claim that matches is played in the live voice; any mismatch or error falls back to the exact engine',async()=>{
 const ok=harness();
 const played=await ok.speak(CLAIM);
 assert.equal(played.mimeType,'audio/wav');assert.deepEqual(ok.exact,[]);assert.equal(ok.checks.length,1,'Audio is transcribed independently by default');
 assert.equal(ok.speak.stats.validated,1);
 for(const scenario of [{transcript:'Studios start from nineteen thousand pounds excluding VAT.'},{heard:'Studios start from eighteen thousand pounds including VAT.'},{fail:true}]){
  const run=harness(scenario);
  const result=await run.speak(CLAIM);
  assert.equal(result.mimeType,'audio/mpeg','Exact engine used');assert.deepEqual(run.exact,[CLAIM]);
  assert.equal(run.speak.stats.fallbacks,1);
 }
 const email=harness();await email.speak('Email hello@example.invalid for a quote.');
 assert.deepEqual(email.renders,[],'Never rendered natively');assert.equal(email.speak.stats.exact,1);
});

test('without an independent transcriber the audio mode refuses to play native audio; transcript mode is opt-in',async()=>{
 const render=async()=>({pcm:pcm(2.5),transcript:SAID});
 assert.equal(await checkedRender(CLAIM,{render,verify:'audio'}),null);
 assert.equal((await checkedRender(CLAIM,{render,verify:'transcript'}))?.mimeType,'audio/wav');
 assert.equal(verifyMode({}),'audio');assert.equal(verifyMode({},{NATIVE_CLAIMS_VERIFY:'transcript'}),'transcript');assert.equal(verifyMode({native_claims_verify:'other'},{}),'audio');
});

test('an interruption aborts the render and is not turned into a fallback',async()=>{
 const exact:string[]=[];const controller=new AbortController();
 const speak=nativeClaimSpeech({render:(_text:string,signal?:AbortSignal)=>new Promise((_resolve,reject)=>signal?.addEventListener('abort',()=>reject(signal.reason))),transcribe:async()=>SAID,fallback:async(text:string)=>{exact.push(text);return {};}});
 const pending=speak(CLAIM,controller.signal);controller.abort(Error('interrupted'));
 await assert.rejects(pending);assert.deepEqual(exact,[]);
});

class FakeSocket extends EventEmitter{
 static last:any;sent:any[]=[];url:string;options:any;
 constructor(url:string,options:any){super();this.url=url;this.options=options;FakeSocket.last=this;queueMicrotask(()=>this.emit('open'));}
 send(raw:string){const event=JSON.parse(raw);this.sent.push(event);if(event.type==='response.create')queueMicrotask(()=>this.reply());}
 reply(){for(const event of [{type:'response.created',response:{id:'resp_1'}},{type:'response.output_audio.delta',response_id:'resp_1',delta:pcm(1).toString('base64')},{type:'response.output_audio_transcript.delta',response_id:'resp_1',delta:'Studios start from '},
  {type:'response.output_audio_transcript.delta',response_id:'resp_1',delta:'eighteen thousand pounds excluding VAT.'},{type:'response.done',response:{id:'resp_1',status:'completed'}}])this.emit('message',Buffer.from(JSON.stringify(event)));}
 close(){this.emit('close');}
}

test('the renderer asks the live model, out of band and without tools, to read the sentence in the session voice',async()=>{
 const renderer=realtimeRenderer({apiKey:'server-test-key',voice:'marin',model:'gpt-realtime-2',Socket:FakeSocket});
 const result=await renderer.render(CLAIM);
 assert.equal(result.pcm.length,PCM_RATE*2);assert.equal(result.transcript,SAID);
 const socket=FakeSocket.last,[session,create]=socket.sent;
 assert.equal(session.type,'session.update');assert.equal(session.session.audio.output.voice,'marin');assert.deepEqual(session.session.tools,[]);assert.equal(session.session.audio.input.turn_detection,null);
 assert.equal(create.type,'response.create');assert.equal(create.response.conversation,'none');assert.deepEqual(create.response.tools,[]);
 assert.ok(JSON.stringify(create).includes(CLAIM));assert.match(socket.url,/model=gpt-realtime-2/);
 assert.ok(!JSON.stringify(socket.sent).includes('server-test-key'),'The key is only in the connection header');
 renderer.close();
 await assert.rejects(renderer.render(CLAIM),/closed/);
});

test('a renderer that does not answer in time is cancelled',async()=>{
 class Silent extends FakeSocket{reply(){}}
 const renderer=realtimeRenderer({apiKey:'k',voice:'marin',model:'gpt-realtime-2',Socket:Silent,timeoutMs:30});
 await assert.rejects(renderer.render(CLAIM),/timed out/);
 assert.ok(Silent.last.sent.some((event:any)=>event.type==='response.cancel'));
 renderer.close();
});

test('the speech cache files validated live audio under its own voice and never files an exact-engine fallback there',async()=>{
 const workspace={id:'tenant-a',realtime_voice_name:'marin'};
 const native=speechVoice(workspace,{realtime:true,nativeClaims:true})!,exact=speechVoice(workspace,{realtime:true})!;
 assert.equal(native.provider,'openai-realtime');assert.notEqual(speechCacheKey('tenant-a',native,CLAIM),speechCacheKey('tenant-a',exact,CLAIM));
 assert.deepEqual(audioFormat('openai-realtime'),{extension:'.wav',mimeType:'audio/wav'});
 const store=memorySpeechStore();
 const fallback=withSpeechCache(async()=>({audio:Buffer.from('mp3').toString('base64'),mimeType:'audio/mpeg'}),{store,workspace:'tenant-a',...native,allowed:new Set([CLAIM])});
 await fallback(CLAIM);assert.deepEqual(await store.list('tenant-a'),[],'A fallback is not stored as native audio');
 const validated=withSpeechCache(async()=>({audio:pcmToWav(pcm(2)).toString('base64'),mimeType:'audio/wav'}),{store,workspace:'tenant-a',...native,allowed:new Set([CLAIM])});
 await validated(CLAIM);
 assert.deepEqual(await store.list('tenant-a'),[speechCacheKey('tenant-a',native,CLAIM)+'.wav']);
 const again=await validated(CLAIM);assert.equal(again.mimeType,'audio/wav');assert.equal(validated.stats.hits,1);
 // A prewarm stores checked recordings and records a failed check as a failure, storing nothing for it.
 const report=await prewarmSpeech({store:memorySpeechStore(),workspace:'tenant-a',texts:[CLAIM,'Which size do you need?'],voices:[{...native,synthesise:async(text:string)=>{if(text!==CLAIM)throw Error('mismatch');return {audio:pcmToWav(pcm(2)).toString('base64'),mimeType:'audio/wav'};}}]});
 assert.equal(report.synthesised,1);assert.equal(report.failed,1);
});

test('native_claims_v1 is off unless the environment allows it and the workspace opts in',()=>{
 const env={ENGAGE_CAPABILITIES:'native_voice_v1,native_claims_v1'};
 assert.equal(tenantCapability({capabilities:['native_voice_v1']},'native_claims_v1',env),false);
 assert.equal(tenantCapability({capabilities:['native_voice_v1','native_claims_v1']},'native_claims_v1',{ENGAGE_CAPABILITIES:'native_voice_v1'}),false);
 assert.equal(tenantCapability({capabilities:['native_voice_v1','native_claims_v1']},'native_claims_v1',env),true);
});

async function liveSession({heard}:{heard:string}){
 const previous=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES='native_voice_v1,native_claims_v1';
 let socket:any;const exact:string[]=[],renders:string[]=[];
 class ProviderSocket extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(){}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const workspace={id:'claims-tenant',realtime_voice_name:'marin',assistant_behaviour:{},capabilities:['native_voice_v1','native_claims_v1']};
 const entry:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 synthetic-offer',key:'public-key',sessionToken:'chat-secret',voiceProvider:'openai-realtime'},
  {apiKey:'server-test-key',workspace},{id:'conversation-claims',message_count:1},{
  Socket:ProviderSocket,speechCacheStore:memorySpeechStore(),unheard:async()=>{},prefetch:async()=>{},
  ask:async()=>({answer:CLAIM,answerStatus:'answered',grounded:true,sources:[{id:'s1'}]}),
  claimRenderer:{render:async(text:string)=>{renders.push(text);return {pcm:pcm(2.5),transcript:SAID};},close(){}},
  claimTranscriber:async()=>heard,
  applicationSpeech:async(text:string)=>{exact.push(text);return {audio:'AAAA',mimeType:'audio/mpeg'};},
  fetch:async()=>new Response('v=0 synthetic-answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_synthetic'}})});
 const live=findLiveVoice(entry.id,entry.secret,'claims-tenant','conversation-claims');
 for(const event of [{type:'input_audio_buffer.speech_started',item_id:'i1'},{type:'input_audio_buffer.speech_stopped',item_id:'i1'},{type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'How much is a studio?'}])socket.emit('message',Buffer.from(JSON.stringify(event)));
 await new Promise(resolve=>setTimeout(resolve,40));await live.speech.drain();
 if(previous===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=previous;
 return {live,exact,renders};
}

test('end to end: a checked claim plays in the live voice, and a failed check plays the exact engine instead',async()=>{
 const good=await liveSession({heard:SAID});
 try{
  assert.deepEqual(good.renders,[CLAIM]);assert.deepEqual(good.exact,[],'No exact engine call');
  const clip=good.live.audio.find((item:any)=>item.mimeType==='audio/wav');assert.ok(clip,'A WAV clip from the live voice was issued');
  assert.equal(good.live.nativeClaimStats.validated,1);
 }finally{good.live.close();}
 const bad=await liveSession({heard:'Studios start from nineteen thousand pounds excluding VAT.'});
 try{
  assert.deepEqual(bad.exact,[CLAIM],'The exact engine voices it');
  assert.ok(!bad.live.audio.some((item:any)=>item.mimeType==='audio/wav'),'The unchecked audio is never issued');
  assert.equal(bad.live.nativeClaimStats.fallbacks,1);
 }finally{bad.live.close();}
});

test('stats start at zero',()=>assert.deepEqual(newNativeClaimStats(),{validated:0,mismatches:0,errors:0,fallbacks:0,exact:0}));
