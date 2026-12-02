// P2-03 semantic turn-taking: corrections inside an utterance, backchannels, requests to wait, spelled details,
// and barge-in that separates a genuine interruption from "mm-hm". Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import * as tt from '../../server/shared/turn-taking.ts';
import * as client from '../../src/lib/turnTaking.js';
import {advanceVoiceForm,newVoiceForm,spokenEmail,spokenPhone,holdsRequest} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

test('P2-03 "Thursday... actually Friday" resolves to Friday; nothing else is rewritten',()=>{
 assert.equal(tt.resolveSelfRepair('Thursday... actually Friday'),'Friday');
 assert.equal(tt.resolveSelfRepair('Thursday morning, sorry, Friday afternoon'),'Friday afternoon');
 assert.equal(tt.resolveSelfRepair('Thursday no wait Friday at 3pm'),'Friday at 3pm');
 assert.equal(tt.resolveSelfRepair('jo at example dot com, sorry, joe at example dot com'),'joe at example dot com');
 for(const kept of ['actually Thursday suits me','I want a garden office, actually a studio','Friday works, I mean it really does'])assert.equal(tt.resolveSelfRepair(kept),kept);
 assert.equal(spokenPhone('07700 900123, sorry, 07700 900124'),spokenPhone('07700 900124'));
});

test('P2-03 a corrected preferred day reaches availability as Friday only',async()=>{
 const form={...newVoiceForm('callback',{...DEFAULT_CALLBACK,provider:'internal'}),phase:'preference',consent:true};
 const seen:string[]=[];
 const result=await advanceVoiceForm(form,'Thursday... actually Friday',async({text}:any)=>{seen.push(text);return {intent:'value',value:text,raw:text};});
 assert.deepEqual(seen,['Friday'],'The replaced day is never parsed');
 assert.equal(result.form.preferenceHint,'Friday');assert.equal(result.effect,'availability');
});

test('P2-03 "mm-hm" never approves: review, confirmation and time choice ask for a clear answer',async()=>{
 for(const phase of ['review','confirm','consent','time']){
  const form={...newVoiceForm('callback',DEFAULT_CALLBACK),phase,singleReview:true,reviewHash:'x',slots:[{start:'2026-12-04T10:00:00Z'}]};
  for(const said of ['Mm-hmm.','uh huh','mhm']){
   const result=await advanceVoiceForm(form,said,async()=>{throw Error('A backchannel must not be parsed as an answer');});
   assert.equal(result.form.phase,phase,phase+' '+said);assert.notEqual(result.effect,'submit');assert.equal(result.form.consent,form.consent);
   assert.match(result.answer,/say yes/i,'The visitor is asked for an explicit yes');
  }
 }
});

test('P2-03 requests to wait are recognised in all their common forms and do not swallow real content',()=>{
 for(const said of ['give me a moment','One sec.','hold on a second','let me think','bear with me','hang on, I need to check with my partner','Um, just a minute'])assert.equal(tt.waitRequest(said),true,said);
 for(const said of ['wait, my email is jo at example dot com','one more question about prices','give me a quote'])assert.equal(tt.waitRequest(said),false,said);
 assert.equal(holdsRequest('one sec'),true);assert.equal(holdsRequest('hold on a second, don’t book it yet'),true);
});

test('P2-03 "give me a moment" pauses prompting: no lookup, no question, and the outstanding question stays pending',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const conversation=ctx.tables.Conversation[0],pending=structuredClone(conversation.bd_pending_question),prompts=ctx.prompts.length;
 const data=await (await ctx.post(ctx.chat,{message:'Give me a moment.',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.equal(data.answerStatus,'hold');assert.match(data.answer,/take your time/);
 assert.equal(data.bd?.question??null,null,'No question is asked while the visitor is busy');
 assert.equal(ctx.prompts.length,prompts,'No model call is made');
 assert.deepEqual(ctx.tables.Conversation[0].bd_pending_question,pending,'The outstanding question is kept for later');
}));

test('P2-03 a spelled email is captured as one detail, by letter names, plain letters or "j for juliet"',()=>{
 assert.equal(spokenEmail('jay oh are dee ay en at example dot com'),'jordan@example.com');
 assert.equal(spokenEmail('j o r d a n at example dot com'),'jordan@example.com');
 assert.equal(spokenEmail('j for juliet o for oscar at example dot com'),'jo@example.com');
 assert.equal(tt.joinSpelledLetters('see you at three'),'see you at three','Ordinary words are not turned into letters');
});

test('P2-03 the live gate waits for the rest of a spelled email, then delivers it once; waiting is bounded',()=>{
 const delivered:string[]=[],timers:any[]=[];let field='email';
 const gate=tt.createTurnGate({deliver:(text:string)=>delivered.push(text),field:()=>field,schedule:(fn:()=>void)=>{timers.push(fn);return timers.length;},cancel:()=>{}});
 assert.equal(gate.transcript('j o r d'),'waiting','A fragment is not a premature answer');
 assert.equal(gate.transcript('a n at example dot com'),'delivered');
 assert.deepEqual(delivered,['j o r d a n at example dot com']);
 assert.equal(gate.transcript('what is this for?'),'delivered','An ordinary question in an email field is answered at once, not held');
 field='phone';gate.transcript('oh seven seven');assert.equal(delivered.length,2);
 timers.at(-1)();assert.deepEqual(delivered.at(-1),'oh seven seven','After the wait the fragment goes anyway, so the visitor is never left hanging');
 field='email';assert.equal(gate.transcript('skip'),'delivered');
});

test('P2-03 a backchannel while the assistant speaks is not a turn; real answers always are',()=>{
 const delivered:string[]=[];let speaking=true,dropped=0;
 const gate=tt.createTurnGate({deliver:(text:string)=>delivered.push(text),assistantSpeaking:()=>speaking,onDropped:()=>dropped++});
 for(const said of ['mm-hm','Uh huh.','yeah','right okay'])assert.equal(gate.transcript(said),'dropped');
 for(const said of ['No, that is wrong','Yes please send it','Actually Friday'])assert.equal(gate.transcript(said),'delivered');
 speaking=false;assert.equal(gate.transcript('yeah'),'delivered','When the assistant is silent, "yeah" is an answer');
 assert.equal(dropped,4);
});

test('P2-03 barge-in: a short backchannel only ducks; continued speech or a real phrase stops, with detection timed',()=>{
 let clock=0;const log:string[]=[],timers:any[]=[];
 const barge=tt.createBargeIn({now:()=>clock,onDuck:()=>log.push('duck'),onRestore:()=>log.push('restore'),onStop:(ms:number)=>log.push('stop:'+ms),schedule:(fn:()=>void)=>{timers.push(fn);return timers.length;},cancel:()=>{}});
 barge.speechStarted();clock=200;barge.speechStopped();barge.transcript('mm-hm');
 assert.deepEqual(log,['duck','restore']);
 log.length=0;clock=1000;barge.speechStarted();clock=1350;timers.at(-1)();
 assert.deepEqual(log,['duck','stop:350'],'Speech still going at the confirmation point is a genuine interruption');
 log.length=0;clock=2000;barge.speechStarted();clock=2150;barge.speechStopped();barge.transcript('Actually, Friday');
 assert.deepEqual(log,['duck','stop:150']);
});

test('P2-03 listening settings follow the device and are more patient while spelling',()=>{
 assert.equal(tt.deviceProfile({form:'desktop',output:'unknown'}),'desktop');
 assert.equal(tt.deviceProfile({form:'mobile',output:'speaker'}),'speakerphone');
 assert.equal(tt.deviceProfile({form:'mobile',output:'headset'}),'headset');
 assert.equal(tt.deviceProfile(undefined),'desktop');
 assert.deepEqual(tt.turnDetection('desktop'),{create_response:false,interrupt_response:true,type:'semantic_vad',eagerness:'auto'});
 // Rule changed by design in v0.13: while an email or phone number is spelled every device waits for a fixed silence
 // (server_vad, spelling_silence_ms) instead of semantic_vad at eagerness "low", which could keep the visitor waiting.
 const spelt=tt.turnDetection('desktop',{spelling:true});
 assert.equal(spelt.type,'server_vad');assert.equal(spelt.silence_duration_ms,1400);
 assert.equal(tt.turnDetection('mobile').eagerness,'medium');
 const speaker=tt.turnDetection('speakerphone'),spelling=tt.turnDetection('speakerphone',{spelling:true});
 assert.equal(speaker.type,'server_vad');assert.ok(speaker.threshold>0.5,'A higher threshold rejects room noise and echo');assert.ok(spelling.silence_duration_ms>speaker.silence_duration_ms);
 for(const profile of tt.DEVICE_PROFILES)assert.equal(tt.turnDetection(profile).create_response,false,'The provider never answers on its own');
});

test('P2-03 the browser and server agree on what a backchannel is',()=>{
 for(const said of ['mm-hm','Mm hmm.','uh huh','mhm','yeah','yep','okay','right','I see','got it','yes please','no','Friday','send it','actually','hmm, let me think'])
  assert.equal(client.isBackchannel(said),tt.isBackchannel(said),said);
});

test('P2-03 browser barge-in ducks first and stops only a confirmed interruption',()=>{
 const log:string[]=[],timers:any[]=[];
 const barge=client.createSemanticBargeIn({duck:()=>log.push('duck'),restore:()=>log.push('restore'),stop:()=>log.push('stop'),schedule:(fn:()=>void)=>{timers.push(fn);return timers.length;},cancel:()=>{}});
 barge.speechStarted();barge.speechStopped();barge.transcript('mm-hm');
 barge.speechStarted();timers.at(-1)();
 barge.speechStarted();barge.speechStopped();barge.transcript('No, Friday');
 assert.deepEqual(log,['duck','restore','duck','stop','duck','stop']);
});

test('P2-03 end to end (pilot): semantic listening, ignored backchannel, one spelled email and patient endpointing',async()=>{
 const saved={caps:process.env.ENGAGE_CAPABILITIES};process.env.ENGAGE_CAPABILITIES='native_voice_v1';
 const sent:any[]=[];let socket:any,sessionForm:any=null;const asked:string[]=[];
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const started:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 synthetic-offer',key:'public-key',sessionToken:'chat-secret',voiceProvider:'openai-realtime',device:{form:'mobile',output:'speaker'}},
  {apiKey:'server-test-key',workspace:{id:'turn-tenant',capabilities:['native_voice_v1'],assistant_behaviour:{}}},{id:'conversation-turns',message_count:1},{
  Socket:FakeSocket,unheard:async()=>{},prefetch:async()=>{},applicationSpeech:async()=>({audio:'AAAA',mimeType:'audio/mpeg'}),
  ask:async(question:string)=>{asked.push(question);return {answer:'',answerStatus:'request_form',bd:{question:{key:'email',wording:'What is your email address?'},voiceForm:{active:true,phase:'field',currentField:'email',fields:[]}}};},
  fetch:async(_url:string,init:any)=>{sessionForm=JSON.parse(init.body.get('session'));return new Response('v=0 synthetic-answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_synthetic'}});}});
 const live=findLiveVoice(started.id,started.secret,'turn-tenant','conversation-turns');
 try{
  assert.equal(started.semanticTurns,true);assert.equal(started.deviceProfile,'speakerphone');
  assert.equal(sessionForm.audio.input.turn_detection.type,'server_vad','Speakerphone uses the higher-threshold profile');
  const emit=(event:any)=>socket.emit('message',Buffer.from(JSON.stringify(event)));
  const say=(id:string,transcript:string)=>{emit({type:'input_audio_buffer.speech_started',item_id:id});emit({type:'input_audio_buffer.speech_stopped',item_id:id});emit({type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript});};
  const settle=()=>new Promise(resolve=>setTimeout(resolve,30));
  say('i1','I would like a callback please');await settle();
  assert.equal(asked.length,1);
  assert.deepEqual(sent.filter(e=>e.type==='session.update').map(e=>e.session.audio.input.turn_detection.silence_duration_ms),[1400],'Endpointing becomes patient for the email');
  live.voiceState='speaking';say('i2','mm-hm');await settle();
  assert.equal(asked.length,1,'A backchannel while the assistant speaks is not sent as a turn');
  live.voiceState='listening';
  say('i3','jay oh are dee');await settle();
  assert.equal(asked.length,1,'An unfinished spelling waits for the rest');
  say('i4','ay en at example dot com');await settle();
  assert.equal(asked.length,2);assert.match(asked[1],/jay oh are dee ay en at example dot com$/,'The spelled email arrives as one answer');
  assert.equal(live.turnTaking.dropped,1);
 }finally{live.close();if(saved.caps===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=saved.caps;}
});
