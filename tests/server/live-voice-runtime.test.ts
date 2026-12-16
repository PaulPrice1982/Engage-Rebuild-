import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {startLiveVoice,findLiveVoice} from '../../server/runtime/live-voice.ts';
import {dbContext} from '../../server/runtime/store.ts';

test('ElevenLabs voice session uses no OpenAI live socket and handles recognized speech through Engage',async()=>{
 const contexts=[],questions=[];const result=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{key:'public-key',sessionToken:'chat-secret'},{workspace:{id:'eleven-tenant',assistant_behaviour:{opening:'Welcome to the boutique. What are you looking for?'},voice_provider:'elevenlabs',elevenlabs_model:'eleven_flash_v2_5'}},{id:'eleven-conversation'},{Socket:assert.fail,fetch:assert.fail,validateElevenVoice:async()=>{},elevenSpeech:async(text)=>{contexts.push(dbContext.getStore());return {audio:'SUQz',mimeType:'audio/mpeg'};},recordSpeechUsage:async()=>contexts.push(dbContext.getStore()),ask:async question=>{questions.push(question);return {answer:'I can help with your house move.',bd:{state:'answer'}};}});
 assert.equal(result.voiceProvider,'elevenlabs');assert.equal(result.sdp,undefined);const entry=findLiveVoice(result.id,result.secret,'eleven-tenant','eleven-conversation');
 dbContext.run({transaction:'synthetic-completed-request'},()=>entry.controller.ready());await entry.speech.drain();assert.deepEqual(contexts,[undefined,undefined]);assert.equal(entry.audio.length,1);assert.match(entry.audio[0].text,/I am an AI assistant\. Welcome to the boutique\. What are you looking for/);
 await entry.controller.transcript('We have had an offer accepted on a house.');await entry.speech.drain();assert.deepEqual(questions,['We have had an offer accepted on a house.']);assert.equal(entry.turns.length,1);assert.equal(entry.audio.length,1);assert.match(entry.audio.at(-1).text,/help with your house move/);entry.close();assert.equal(entry.audio.length,0);
});
// 6.1.1, ported from POC 6cfe9c60 (Tom Haslett): a chosen regional voice speaks the call and the checked application audio.
test('regional calls use GPT-Live for the visitor and the checked application audio',async()=>{
 const oldKey=process.env.OPENAI_API_KEY,oldEngine=process.env.LIVE_ENGINE;
 process.env.OPENAI_API_KEY='synthetic';process.env.LIVE_ENGINE='on';
 let posted,entry,speaker;
 class Sideband extends EventEmitter{
  readyState=1;
  constructor(url){super();assert.match(url,/\/live\/sessions\/live_regional\/attach$/);queueMicrotask(()=>this.emit('open'));}
  send(raw){if(JSON.parse(raw).type==='session.close')queueMicrotask(()=>this.emit('close'));}
  terminate(){this.readyState=3;this.emit('close');}
 }
 try{
  const result=await startLiveVoice(new Request('https://example.test/api/functions/manageLiveVoice'),{sdp:'offer'},{
   workspace:{id:'regional',voice_provider:'elevenlabs',live_voice_name:'luciernaga',live_voice_model:'gpt-live-1.1',assistant_behaviour:{}},apiKey:'synthetic'
  },{id:'conversation'},{
   Socket:Sideband,fetch:async(url,options)=>{assert.equal(url,'https://api.openai.com/v1/live/sessions');posted=JSON.parse(options.body);
    return Response.json({session:{id:'live_regional'},transport:{sdp:'answer'}});},
   regionalVoiceSpeech:(_service,workspace,voice)=>async()=>{speaker=[workspace.id,voice];return {audio:'fixture',mimeType:'audio/wav'};}
  });
  assert.equal(posted.session.audio.output.voice,'luciernaga');assert.equal(posted.session.model,'gpt-live-1.1');
  assert.equal(result.voiceProvider,'openai-gpt-live');assert.equal(result.sdp,'answer');
  entry=findLiveVoice(result.id,result.secret,'regional','conversation');
  entry.controller.ready();await entry.speech.drain();
  assert.deepEqual(speaker,['regional','luciernaga']);assert.equal(entry.audio[0].mimeType,'audio/wav');
 }finally{
  entry?.close();
  if(oldKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;
  if(oldEngine===undefined)delete process.env.LIVE_ENGINE;else process.env.LIVE_ENGINE=oldEngine;
 }
});

test('managed live session keeps the provider key server-side, delegates once and isolates its lease',async()=>{
 let socket,posted;const sent=[],questions=[];
 class FakeSocket extends EventEmitter{
  readyState=1;
  constructor(url,options){super();socket=this;assert.equal(url,'wss://api.openai.com/v1/live/sessions/live_synthetic/attach');assert.equal(options.headers.Authorization,'Bearer server-test-key');queueMicrotask(()=>this.emit('open'));}
  send(raw){const event=JSON.parse(raw);sent.push(event);if(event.type==='session.close')queueMicrotask(()=>this.emit('close'));}
  close(){this.readyState=3;this.emit('close');}terminate(){this.close();}
 }
 const result=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'synthetic-offer',key:'public-key',sessionToken:'chat-secret'},{apiKey:'server-test-key',workspace:{id:'a',assistant_behaviour:{}}},{id:'conversation-a'},{
  Socket:FakeSocket,fetch:async(url,options)=>{assert.equal(url,'https://api.openai.com/v1/live/sessions');posted=JSON.parse(options.body);return Response.json({session:{id:'live_synthetic'},transport:{sdp:'synthetic-answer'}});},
  ask:async question=>{questions.push(question);return {answer:'Studios start at £18,500.',conversationId:'conversation-a'};},
 });
 assert.equal(result.maxDurationMs,1200000);/* v0.7 limits: the default call length is 20 minutes (voice-capacity.ts), no longer 15 */assert.equal(result.sdp,'synthetic-answer');assert.ok(result.secret);assert.doesNotMatch(JSON.stringify(result),/server-test-key|live_synthetic/);
 assert.equal(posted.session.store,false);assert.deepEqual(posted.session.client.data_channel.allowed_client_events,['session.close']);
 assert.equal(findLiveVoice(result.id,'wrong','a','conversation-a'),null);assert.equal(findLiveVoice(result.id,result.secret,'b','conversation-a'),null);assert.equal(findLiveVoice(result.id,result.secret,'a','foreign'),null);
 const entry=findLiveVoice(result.id,result.secret,'a','conversation-a');
 socket.emit('message',Buffer.from(JSON.stringify({type:'session.input_transcript.delta',event_id:'i1',delta:'Studio price?'})));
 socket.emit('message',Buffer.from(JSON.stringify({type:'session.delegation.created',event_id:'e1',delegation:{id:'d1',target:'client'}})));
 await entry.controller.drain();assert.deepEqual(questions,['Studio price?']);assert.equal(entry.turns.length,1);assert.equal(entry.turns[0].reply.answer,'Studios start at £18,500.');assert.match(sent.find(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).content,/18,500/);
 entry.close();assert.equal(entry.closed,true);assert.equal(sent.filter(e=>e.type==='session.close').length,1);
});
