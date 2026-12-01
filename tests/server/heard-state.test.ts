// P2-04 heard-state and cancellation in the live voice runtime: delivery is recorded per response from receipts
// only, a cut-off read-back reaches the form as "interrupted", and an action outcome whose reply was cut off is
// spoken with the next reply. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {issueClip,applyReceipts,settledResponses,deliveryPatch,reviewDeliveryFrom,confirmationPending,STALE_GRACE_MS} from '../../server/shared/voice-delivery.ts';
import {speechSegments} from '../../server/shared/speech-segments.ts';
import {startLiveVoice,findLiveVoice} from '../../server/runtime/live-voice.ts';

const clip=(seq:number,segment:number,segments:number,extra:any={})=>({seq,generation:1,response:1,segment,segments,...extra});

test('P2-04 a response is recorded as heard only from played receipts; queued or generated segments never count',()=>{
 const issued=new Map();
 for(let i=0;i<3;i++)issueClip(issued,clip(i+1,i,3));
 applyReceipts(issued,[{seq:1,generation:1,status:'played'}]);
 assert.deepEqual(settledResponses(issued,1),[],'Not settled while segments are still waiting for receipts');
 applyReceipts(issued,[{seq:2,generation:1,status:'interrupted'},{seq:3,generation:1,status:'unplayed'}]);
 const [record]=settledResponses(issued,1);
 assert.deepEqual([record.status,record.segments,record.heard_segments],['partial',3,1]);
 assert.deepEqual(settledResponses(issued,1),[],'Each response is recorded once');
});

test('P2-04 a qualification is heard with its claim or not at all',()=>{
 const segments=speechSegments('Studios start from £18,000. This excludes VAT and groundworks. We install across Surrey and Sussex.');
 assert.ok(segments.some(segment=>/£18,000/.test(segment)&&/excludes VAT/.test(segment)),'The price and its qualification share a segment');
 const issued=new Map();segments.forEach((text,i)=>issueClip(issued,clip(i+1,i,segments.length)));
 applyReceipts(issued,[{seq:1,generation:1,status:'interrupted'}]);
 const now=Date.now()+STALE_GRACE_MS+1;
 const [record]=settledResponses(issued,2,now);
 assert.equal(record.heard_segments,0,'A cut-off price segment is not heard, so neither is a claim without its condition');
});

test('P2-04 segments of an interrupted reply that were never sent count as not heard, after a short grace for late receipts',()=>{
 const issued=new Map();issueClip(issued,clip(1,0,3));
 assert.deepEqual(settledResponses(issued,2),[],'A receipt may still be in flight');
 applyReceipts(issued,[{seq:1,generation:1,status:'played'}]);
 const [record]=settledResponses(issued,2);
 assert.deepEqual([record.status,record.heard_segments],['partial',1],'Segments never sent after the interruption are not heard');
});

test('P2-04 a read-back is heard only when all of its segments played, and only for the version it described',()=>{
 const issued=new Map();
 issueClip(issued,clip(1,0,2,{confirmation:7}));issueClip(issued,clip(2,1,2,{confirmation:7}));
 assert.equal(confirmationPending(issued),true);
 assert.deepEqual(reviewDeliveryFrom(issued),{version:7,status:'interrupted'},'Not yet heard');
 applyReceipts(issued,[{seq:1,generation:1,status:'played'},{seq:2,generation:1,status:'played'}]);
 assert.deepEqual(reviewDeliveryFrom(issued),{version:7,status:'played'});
 const patch=deliveryPatch({voice_delivery:[]},settledResponses(issued,1));
 assert.deepEqual({version:patch.review_delivery.version,status:patch.review_delivery.status},{version:7,status:'played'});
 assert.equal(patch.voice_delivery.length,1);
 issueClip(issued,{seq:3,generation:2,response:2,segment:0,segments:1,confirmation:8});
 applyReceipts(issued,[{seq:3,generation:2,status:'interrupted'}]);
 assert.deepEqual(reviewDeliveryFrom(issued),{version:8,status:'interrupted'},'The latest read-back decides');
 assert.equal(deliveryPatch({voice_delivery:Array.from({length:40},()=>({}))},settledResponses(issued,2)).voice_delivery.length,40,'Bounded');
});

async function liveVoice(ask:(question:string,control:any)=>Promise<any>,spoken:string[],deliveries:any[][]=[]){
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();queueMicrotask(()=>this.emit('open'));}send(raw:string){const e=JSON.parse(raw);if(e.type==='session.close')queueMicrotask(()=>this.emit('close'));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const workspaceId='heard-tenant-'+Math.random().toString(36).slice(2);
 const started:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'synthetic-offer',key:'public-key',sessionToken:'chat-secret'},
  {apiKey:'server-test-key',workspace:{id:workspaceId,assistant_behaviour:{}}},{id:'conversation-heard',message_count:1},{
  Socket:FakeSocket,ask,unheard:async()=>{},delivery:async(records:any[])=>{deliveries.push(records);},prefetch:async()=>{},
  applicationSpeech:async(text:string)=>{spoken.push(text);return {audio:'AAAA',mimeType:'audio/mpeg'};},
  fetch:async()=>Response.json({session:{id:'live_synthetic'},transport:{sdp:'synthetic-answer'}})});
 return findLiveVoice(started.id,started.secret,workspaceId,'conversation-heard');
}

test('P2-04 end to end: a cut-off read-back reaches the form as interrupted, and delivery is recorded',async()=>{
 const controls:any[]=[],spoken:string[]=[],deliveries:any[][]=[];
 const review={answer:'Please check these details: Alex Example, alex@example.invalid. Shall I send this request?',answerStatus:'request_form',bd:{voiceForm:{active:true,phase:'review',version:7,fields:[]}}};
 const entry:any=await liveVoice(async(question,control)=>{controls.push(control);return question==='Book a callback'?review:{answer:'Before I send anything, here are the details again.',answerStatus:'request_form'};},spoken,deliveries);
 try{
  await entry.controller.transcript('Book a callback');await entry.speech.drain();
  const reviewClips=entry.audio.filter((c:any)=>c.confirmation===7);
  assert.ok(reviewClips.length>=1,'The read-back is tagged with the form version it describes');
  await entry.receive(reviewClips.map((c:any,i:number)=>({seq:c.seq,generation:c.generation,status:i===0?'interrupted':'unplayed',playedMs:300})));
  await entry.controller.transcript('Yes, please send it.');
  assert.deepEqual(controls.at(-1).reviewDelivery,{version:7,status:'interrupted'},'The form is told the read-back was not heard in full');
  assert.equal(deliveries.flat().some((record:any)=>record.confirmation===7&&record.status!=='played'),true,'The cut-off read-back is recorded on the conversation');
 }finally{entry.close();}
});

test('P2-04 an action outcome whose reply was cut off is spoken with the next reply, not lost',async()=>{
 const spoken:string[]=[];let release:()=>void=()=>{};const held=new Promise<void>(resolve=>{release=resolve;});
 const entry:any=await liveVoice(async(question)=>{
  if(question.endsWith('Yes, please send it.')){await held;return {answer:'Your callback request has been saved.',answerStatus:'request_form',actionResult:{status:'succeeded'},bd:{voiceForm:{active:false,phase:'complete'}}};}
  return {answer:'The team will call you at the time you chose.',answerStatus:'clarification'};
 },spoken);
 try{
  const first=entry.controller.transcript('Yes, please send it.');
  await new Promise(resolve=>setTimeout(resolve,10));
  const second=entry.controller.transcript('What happens next?');
  release();await first;await second;await entry.speech.drain();
  const turns=entry.turns;
  assert.equal(turns.length,2);assert.equal(turns[0].interrupted,true,'The submission reply was cut off by the next question');
  assert.match(turns[1].reply.answer,/^Your callback request has been saved\. /,'The outcome leads the next reply');
  assert.ok(spoken.join(' ').includes('Your callback request has been saved.'),'And it is spoken');
 }finally{entry.close();}
});
