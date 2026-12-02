// Recommendations 2, 3, 4 and 5 towards the matched experience bar: a checked answer is released before the turn
// finishes, a claim-free acknowledgement fills the wait, voice answers are short and speakable, and listening timings are
// bounded settings with conservative suggestions from real sessions. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {acknowledgementFor,ACKNOWLEDGEMENTS} from '../../server/shared/acknowledgements.ts';
import {createVoiceCoordinator} from '../../server/shared/native-voice.ts';
import {createApplicationVoiceOutput} from '../../server/shared/eleven-voice-output.ts';
import {voiceTuning,tuningSuggestions,TUNING_LIMITS} from '../../server/shared/voice-tuning.ts';
import {turnDetection} from '../../server/shared/turn-taking.ts';
import {VOICE_MAX_SENTENCES} from '../../server/shared/voice-style.ts';
import {renderTuningReport} from '../../scripts/voice-tuning-report.mjs';
import {readFileSync} from 'node:fs';

test('Rec 4: voice answers are asked to be short and speakable, with a lower sentence limit; text is unchanged',()=>withNonGuidedOrigin(async()=>{
 const limits:number[]=[];
 const ctx=await fixture({render:async(input:any)=>{limits.push(input.maxSentences);return {method:'paraphrase',answer:'Yes, we design and install insulated garden offices.'};}});
 const voice=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',inputMode:'voice'})).json();
 assert.match(ctx.answerPrompts.at(-1),/VOICE: this answer will be spoken/);
 await ctx.post(ctx.chat,{message:'Do you install garden offices?',inputMode:'text'});
 assert.doesNotMatch(ctx.answerPrompts.at(-1),/VOICE:/);
 assert.deepEqual(limits,[VOICE_MAX_SENTENCES,7]);
 assert.equal(voice.grounded,true,'The same evidence rules apply');
}));

test('Rec 2: a checked grounded answer is released before the turn finishes; other replies are not',()=>withNonGuidedOrigin(async()=>{
 const released:any[]=[];
 const ctx=await fixture();
 const data=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'},{onAnswerReady:(early:any)=>released.push(early)})).json();
 assert.equal(released.length,1);
 assert.ok(data.answer.replace(/\s+/g,' ').startsWith(released[0].text.replace(/\s+/g,' ')),'The released text is the start of the final answer');
 const none:any[]=[];
 const other=await fixture({answerResult:{domain:'outside',request_understood:true,needs_clarification:false,supported:false,evidence:[],draft_answer:''}});
 await other.post(other.chat,{message:'What is the capital of France?'},{onAnswerReady:(early:any)=>none.push(early)});
 await other.post(other.chat,{message:'Thanks!'},{onAnswerReady:(early:any)=>none.push(early)});
 assert.deepEqual(none,[],'Ungrounded, out-of-scope and small-talk replies are never released early');
}));

test('Rec 2: the speech adapter speaks a released answer once, then only what follows; a different final reply replaces it',async()=>{
 const spoken:string[]=[];let generationSeen=0;
 const out=createApplicationVoiceOutput({speak:async(text:string)=>{spoken.push(text);return {audio:'AAAA',mimeType:'audio/mpeg'};},onAudio:(clip:any)=>{generationSeen=clip.generation;},onError:()=>{}});
 const send=(answer:string,followUp='')=>{out.handle({type:'session.thinking.append',content:JSON.stringify({answerParts:1,followUp})});out.handle({type:'session.commentary.append',content:JSON.stringify({approvedAnswer:answer})});};
 out.release('Yes, we install insulated garden offices.');
 out.reply({bd:{question:{key:'need',wording:'What would you use it for?'}}});
 send('Yes, we install insulated garden offices.','What would you use it for?');
 await out.drain();
 assert.deepEqual(spoken,['Yes, we install insulated garden offices.','What would you use it for?'],'No repetition; only the follow-up is added');
 const before=out.generation;out.release('Studios start from £18,000 excluding VAT.');
 out.reply({});send('Sorry, I cannot confirm that price.');await out.drain();
 assert.ok(out.generation>before,'A different final reply stops the early audio');
 assert.equal(spoken.at(-1),'Sorry, I cannot confirm that price.');void generationSeen;
});

test('Rec 3: acknowledgements are claim-free, fit the intent, rotate, and are skipped where they would be wrong',()=>{
 for(const phrases of Object.values(ACKNOWLEDGEMENTS))for(const phrase of phrases)assert.doesNotMatch(phrase,/\d|£|%/);
 assert.match(acknowledgementFor('How much is the 3x4 studio?'),/price/);
 assert.notEqual(acknowledgementFor('How much is the 3x4 studio?',{recent:['Sure, let me check the price.']}),'Sure, let me check the price.');
 for(const said of ['mm-hm','yes','give me a moment','Actually, Friday','what time','Should I sue my builder?'])assert.equal(acknowledgementFor(said),'',said);
 assert.equal(acknowledgementFor('What sizes do you do?',{formActive:true}),'','Not during a request form');
});

test('Rec 3: the coordinator speaks an acknowledgement natively, refuses a figure, and the reply replaces it',()=>{
 const log:string[]=[];
 const c=createVoiceCoordinator({native:{speak:(t:string)=>log.push('native:'+t),interrupt:()=>log.push('native.stop')},strict:{speakText:(t:string)=>log.push('exact:'+t),interrupt:()=>log.push('exact.stop')},issued:new Map()});
 assert.equal(c.acknowledge('One moment, £18,000.'),false,'A figure is never spoken as an acknowledgement');
 assert.equal(c.acknowledge('Sure, one moment.'),true);
 c.reply({answer:'Which size do you mean?',answerStatus:'clarification'});
 assert.deepEqual(log,['native:Sure, one moment.','exact.stop','native.stop','native:Which size do you mean?']);
 assert.equal(c.acknowledgements,1);
 log.length=0;c.early('Studios start from £18,000 excluding VAT.');
 c.reply({answer:'Studios start from £18,000 excluding VAT.',grounded:true,answerStatus:'answered',bd:{question:{key:'size',wording:'Which size suits you?'}}});
 assert.deepEqual(log.filter(e=>e.startsWith('exact:')),['exact:Studios start from £18,000 excluding VAT.','exact:Which size suits you?'],'Rec 2 in native sessions: only the remainder follows the early answer');
});

test('Rec 3 end to end (pilot): an acknowledgement is spoken natively before the checked answer',async()=>{
 const saved=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES='native_voice_v1';
 const sent:any[]=[];let socket:any;
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const started:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 offer',key:'k',sessionToken:'chat-secret',voiceProvider:'openai-realtime',device:{form:'desktop'}},
  {apiKey:'server-test-key',workspace:{id:'ack-tenant',capabilities:['native_voice_v1'],assistant_behaviour:{},voice_tuning:{confirm_ms:300}}},{id:'conversation-ack',message_count:1},{
  Socket:FakeSocket,unheard:async()=>{},prefetch:async()=>{},delivery:async()=>{},applicationSpeech:async()=>({audio:'AAAA',mimeType:'audio/mpeg'}),
  ask:async()=>({answer:'Studios start from £18,000 excluding VAT.',grounded:true,answerStatus:'answered',sources:[{id:'s'}]}),
  fetch:async()=>new Response('v=0 answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_ack'}})});
 const live:any=findLiveVoice(started.id,started.secret,'ack-tenant','conversation-ack');
 try{
  assert.deepEqual(started.tuning,{confirm_ms:300},'Rec 5: the workspace interruption window reaches the browser');
  for(const event of [{type:'input_audio_buffer.speech_started',item_id:'i1'},{type:'input_audio_buffer.speech_stopped',item_id:'i1'},{type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'How much is the 3x4 studio?'}])socket.emit('message',Buffer.from(JSON.stringify(event)));
  await new Promise(resolve=>setTimeout(resolve,40));
  const nativeText=sent.filter(e=>e.type==='response.create').map(e=>e.response.input[0].content[0].text);
  assert.deepEqual(nativeText,['Sure, let me check the price.'],'Only the acknowledgement is spoken natively');
  assert.equal(live.coordinator.acknowledgements,1);
 }finally{live.close();if(saved===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=saved;}
});

test('Rec 5: timings are settings, clamped to safe limits, with the business override winning',()=>{
 assert.deepEqual(voiceTuning({},{}),{confirm_ms:350,spelling_wait_ms:2500,progress_delay_ms:800,speaker_silence_ms:900,spelling_silence_ms:1400});
 const tuned=voiceTuning({voice_tuning:{confirm_ms:5,eagerness:'high'}},{VOICE_TUNING:'{"confirm_ms":400,"spelling_wait_ms":99999}'});
 assert.deepEqual([tuned.confirm_ms,tuned.spelling_wait_ms,tuned.eagerness],[TUNING_LIMITS.confirm_ms[0],TUNING_LIMITS.spelling_wait_ms[1],'high'],'Business override wins; every value is clamped');
 assert.equal(voiceTuning({},{VOICE_TUNING:'not json'}).confirm_ms,350,'A bad setting falls back safely');
 assert.equal(turnDetection('speakerphone',{tuning:{speaker_silence_ms:1100}}).silence_duration_ms,1100);
 assert.equal(turnDetection('desktop',{tuning:{eagerness:'medium'}}).eagerness,'medium');
 // Rule changed by design in v0.13: spelling no longer uses semantic_vad at eagerness "low" (which left visitors waiting
 // after the last letter) but a fixed, longer silence (spelling_silence_ms). A business eagerness override still
 // cannot make spelling impatient.
 const spelt=turnDetection('desktop',{spelling:true,tuning:{eagerness:'high',spelling_silence_ms:1600}});
 assert.equal(spelt.type,'server_vad','Spelling stays patient');assert.equal(spelt.silence_duration_ms,1600);assert.equal(spelt.eagerness,undefined);
});

test('Rec 5: suggestions need enough sessions and stay conservative; the report is generated from the records',()=>{
 const rows=(n:number,extra:any)=>Array.from({length:n},()=>({device_profile:'desktop',barge_in_detection_ms:[350],voice_timing:{useful_p50_ms:2800},...extra}));
 assert.match(tuningSuggestions(rows(5,{backchannels_ignored:0}))[0].suggestions[0],/Too few sessions/);
 const quiet=tuningSuggestions(rows(25,{backchannels_ignored:0}))[0].suggestions.join(' ');
 assert.match(quiet,/try confirm_ms 300/);assert.match(quiet,/speed, not listening/);
 assert.match(tuningSuggestions(rows(25,{backchannels_ignored:3}))[0].suggestions.join(' '),/keep confirm_ms at 350/);
 assert.equal(readFileSync(new URL('../../docs/VOICE_TUNING_REPORT.md',import.meta.url),'utf8').replace(/\r\n/g,'\n'),renderTuningReport([]),'Run node --import tsx scripts/voice-tuning-report.mjs');
});
