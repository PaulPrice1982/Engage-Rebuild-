// Recommendation 7: rehearse a turn on the words heard so far. The rehearsal writes nothing; the real turn reuses its
// identical model calls; different words reuse nothing; nothing is shared across conversations or sessions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {memoGenerate,memoScope,memoStats,clearMemo,rehearsalEntities,MEMO_TTL_MS} from '../../server/shared/rehearsal.ts';

const snapshot=(tables:any)=>JSON.stringify(Object.fromEntries(Object.entries(tables).filter(([name])=>name!=='AgentUsage')));

test('Rec 7: a rehearsal writes nothing and stops once the answer is decided',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const before=snapshot(ctx.tables);
 const response=await ctx.post(ctx.chat,{message:'What sizes do you offer?',conversationId:first.conversationId,sessionToken:first.sessionToken,inputMode:'voice'},{rehearsal:true});
 const data=await response.json();
 assert.equal(data.rehearsal,true);assert.equal(data.grounded,true);
 assert.equal(snapshot(ctx.tables),before,'No message, conversation, answer or state was written');
}));

test('Rec 7: the real turn reuses the rehearsal’s model calls for the same words, and not for different words',()=>withNonGuidedOrigin(async()=>{
 clearMemo();
 const ctx=await fixture();
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const session={conversationId:first.conversationId,sessionToken:first.sessionToken,inputMode:'voice'};
 const generated=()=>ctx.answerPrompts.length;
 const start=generated();
 await ctx.post(ctx.chat,{message:'What sizes do you offer?',...session},{rehearsal:true});
 assert.equal(generated(),start+1,'The rehearsal generated the answer');
 const real=await (await ctx.post(ctx.chat,{message:'What sizes do you offer?',...session})).json();
 assert.equal(real.grounded,true);
 assert.equal(generated(),start+1,'The real turn reused it instead of generating again');
 assert.ok(memoStats(memoScope(first.conversationId,first.sessionToken)).hits>=1);
 await ctx.post(ctx.chat,{message:'Do you install them in winter?',...session});
 assert.equal(generated(),start+2,'Different words generate afresh');
}));

test('Rec 7: the memo is scoped to one conversation and session, expires, and never keeps failures',async()=>{
 clearMemo();
 let calls=0;const run=async()=>{calls++;return {ok:calls};};
 const a=memoScope('c1','token-a'),b=memoScope('c1','token-b');
 assert.notEqual(a,b,'Same conversation id, different session: separate');
 assert.equal(memoScope('',''),'','No conversation: nothing is remembered');
 await memoGenerate(a,{prompt:'p'},run,1000);await memoGenerate(a,{prompt:'p'},run,1000+MEMO_TTL_MS-1);
 assert.equal(calls,1);
 await memoGenerate(b,{prompt:'p'},run,1000);assert.equal(calls,2);
 await memoGenerate(a,{prompt:'p'},run,1000+MEMO_TTL_MS+5);assert.equal(calls,3,'Expired after the time limit');
 await memoGenerate('',{prompt:'p'},run);await memoGenerate('',{prompt:'p'},run);assert.equal(calls,5);
 let failing=0;const fail=async()=>{failing++;throw Error('provider down');};
 await assert.rejects(memoGenerate(a,{prompt:'f'},fail));await assert.rejects(memoGenerate(a,{prompt:'f'},fail));
 assert.equal(failing,2,'A failure is retried, not reused');
 let empty=0;await memoGenerate(a,{prompt:'n'},async()=>{empty++;return null;});await memoGenerate(a,{prompt:'n'},async()=>{empty++;return null;});
 assert.equal(empty,2,'An empty result is not reused');
});

test('Rec 7: the rehearsal data view reads normally, answers writes in memory, and lets usage records through',async()=>{
 const writes:string[]=[];
 const real={Message:{get:async(id:string)=>({id,content:'stored'}),filter:async()=>[{id:'m1'}],create:async()=>{writes.push('Message');return {};},update:async()=>{writes.push('Message.update');return {};}},
  AgentUsage:{create:async(v:any)=>{writes.push('AgentUsage');return v;}}};
 const view:any=rehearsalEntities(real);
 assert.deepEqual(await view.Message.filter({}),[{id:'m1'}]);
 const created=await view.Message.create({content:'x'});assert.match(created.id,/^rehearsal-/);
 const updated=await view.Message.update('m9',{content:'y'});assert.equal(updated.content,'y');
 await view.AgentUsage.create({tokens:3});
 assert.deepEqual(writes,['AgentUsage'],'Only model usage reaches storage');
});

test('Rec 7 end to end (pilot): the end of speech triggers one rehearsal with the words heard, never for short replies',async()=>{
 const saved=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES='native_voice_v1';
 let socket:any;const rehearsed:string[]=[];
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(){}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const started:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 offer',key:'k',sessionToken:'chat-secret',voiceProvider:'openai-realtime'},
  {apiKey:'server-test-key',workspace:{id:'rehearse-tenant',capabilities:['native_voice_v1'],assistant_behaviour:{}}},{id:'conversation-rehearse',message_count:1},{
  Socket:FakeSocket,unheard:async()=>{},prefetch:async()=>{},delivery:async()=>{},applicationSpeech:async()=>({audio:'AAAA',mimeType:'audio/mpeg'}),
  rehearse:async(text:string)=>{rehearsed.push(text);},ask:async()=>({answer:'Which size do you mean?',answerStatus:'clarification'}),
  fetch:async()=>new Response('v=0 answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_rehearse'}})});
 const live:any=findLiveVoice(started.id,started.secret,'rehearse-tenant','conversation-rehearse');
 const emit=(event:any)=>socket.emit('message',Buffer.from(JSON.stringify(event)));
 try{
  emit({type:'input_audio_buffer.speech_started',item_id:'i1'});
  emit({type:'conversation.item.input_audio_transcription.delta',item_id:'i1',delta:'What sizes do you '});
  emit({type:'conversation.item.input_audio_transcription.delta',item_id:'i1',delta:'offer for studios?'});
  emit({type:'input_audio_buffer.speech_stopped',item_id:'i1'});emit({type:'input_audio_buffer.speech_stopped',item_id:'i1'});
  emit({type:'input_audio_buffer.speech_started',item_id:'i2'});emit({type:'conversation.item.input_audio_transcription.delta',item_id:'i2',delta:'yes please'});emit({type:'input_audio_buffer.speech_stopped',item_id:'i2'});
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.deepEqual(rehearsed,['What sizes do you offer for studios?'],'Once per utterance, and not for a short reply');
  assert.equal(live.rehearsals,1);
 }finally{live.close();if(saved===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=saved;}
});
