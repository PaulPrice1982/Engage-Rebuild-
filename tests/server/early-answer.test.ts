// Speed step 1: a typed turn can show its checked answer before the follow-up question and storage finish. The HTTP
// reply carries only a grounded answer released by the normal checks; the turn still completes and records its full
// result, which the widget collects by resending the same turnId. Turns without an early answer reply as before.
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {withEarlyAnswer,earlyAnswerPayload,turnPushEnabled,pushProbeResponse} from '../../server/shared/early-answer.ts';
import {judgePushProbe,probePush} from '../../scripts/check-push-iis.mjs';
import http from 'node:http';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

test('only a complete early answer with its conversation and session can be sent early',()=>{
 assert.equal(earlyAnswerPayload(null),null);
 assert.equal(earlyAnswerPayload({answer:'Yes.',conversationId:'c1'}),null,'Without the session the widget could not continue');
 assert.equal(earlyAnswerPayload({answer:'  ',conversationId:'c1',sessionToken:'s'}),null);
 assert.deepEqual(earlyAnswerPayload({answer:'Yes, we do.',conversationId:'c1',sessionToken:'s',turnId:'t1',sources:['Services'],text:'ignored'}),
  // Build six: visitors no longer see which knowledge source an answer came from, so the early answer carries none.
  {answer:'Yes, we do.',partial:true,conversationId:'c1',sessionToken:'s',turnId:'t1',grounded:true,answerStatus:'answered'});
});

test('the early reply is sent as soon as the answer is released, and the turn carries on to completion',async()=>{
 let finish:any;const finished=new Promise(resolve=>{finish=resolve;});
 const response=await withEarlyAnswer(async onAnswerReady=>{
  onAnswerReady({answer:'Yes, we do.',conversationId:'c1',sessionToken:'s'});
  await new Promise(resolve=>setTimeout(resolve,20));finish(true);
  return Response.json({answer:'Yes, we do.\n\nWhen is the wedding?'});
 });
 const body=await response.json();
 assert.equal(body.partial,true);assert.equal(body.answer,'Yes, we do.');
 assert.equal(await finished,true,'The rest of the turn still runs');
});

test('a turn with no early answer replies exactly as before, including errors',async()=>{
 const plain=await withEarlyAnswer(async()=>Response.json({answer:'Which service do you mean?',answerStatus:'clarification'}));
 assert.equal((await plain.json()).partial,undefined);
 const invalid=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'x'});return Response.json({answer:'full'});});
 assert.equal((await invalid.json()).answer,'full','An incomplete release never replaces the normal reply');
 await assert.rejects(withEarlyAnswer(async()=>{throw Error('boom');}),/boom/);
});

test('end to end: the chat handler releases the checked answer with its session, then the same turnId returns the full reply',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const turnId='turn-early-0001';
 const early=await withEarlyAnswer(onAnswerReady=>ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId},{onAnswerReady}));
 const first=await early.json();
 assert.equal(first.partial,true,'The answer was sent before the turn finished');assert.equal(first.grounded,true);assert.equal(typeof first.answer,'string');assert.ok(first.answer.length>0);
 assert.ok(first.conversationId&&first.sessionToken,'The widget can continue the conversation');
 // Collect the rest exactly as the widget does: resend the same turnId until the recorded result is ready.
 let full:any=null;
 for(let attempt=0;attempt<40&&!full;attempt++){
  const response=await ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId,conversationId:first.conversationId,sessionToken:first.sessionToken});
  const data=await response.json();
  if(response.status===200)full=data;else{assert.equal(data.pending,true);await new Promise(resolve=>setTimeout(resolve,25));}
 }
 assert.ok(full,'The full reply is recorded and replayed');
 assert.ok(full.answer.startsWith(first.answer),'The full reply begins with the answer already shown');
 assert.ok(full.messageId);
 const visitorMessages=ctx.tables.Message.filter((row:any)=>row.role==='visitor');
 assert.equal(visitorMessages.length,1,'Collecting the rest never creates a second visitor message');
}));

// RC2.1 speed (review F15): the rest of the turn is pushed down the same reply, so the widget need not resend the turn.
const lines=async(response:Response)=>(await response.text()).split('\n').filter(Boolean).map(line=>JSON.parse(line));

test('push: the early answer, then the full reply on the same response the moment the turn finishes',async()=>{
 const response=await withEarlyAnswer(async onAnswerReady=>{
  onAnswerReady({answer:'Yes, we do.',conversationId:'c1',sessionToken:'s'});
  await new Promise(resolve=>setTimeout(resolve,20));
  return Response.json({answer:'Yes, we do.\n\nWhen is the wedding?',messageId:'m1'});
 },{push:true});
 assert.match(response.headers.get('content-type')||'',/ndjson/);
 assert.equal(response.headers.get('x-engage-push'),'1');
 const [first,final,...more]=await lines(response);
 assert.equal(first.partial,true);assert.equal(first.answer,'Yes, we do.');
 assert.deepEqual(final,{final:true,status:200,body:{answer:'Yes, we do.\n\nWhen is the wedding?',messageId:'m1'}});
 assert.equal(more.length,0);
});

test('push: the early line reaches the reader before the turn has finished',async()=>{
 let finish:any;const gate=new Promise(resolve=>{finish=resolve;});
 const response=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'Yes.',conversationId:'c1',sessionToken:'s'});await gate;return Response.json({answer:'Yes. More?'});},{push:true});
 const reader=response.body!.getReader();
 const {value}=await reader.read();
 assert.equal(JSON.parse(new TextDecoder().decode(value).trim()).partial,true,'Readable while the turn is still running');
 finish(true);
 let rest='';for(;;){const chunk=await reader.read();if(chunk.done)break;rest+=new TextDecoder().decode(chunk.value);}
 assert.equal(JSON.parse(rest.trim()).body.answer,'Yes. More?');
});

test('push: a superseded turn is pushed as its 409 outcome; a failed, server-error or over-long turn ends without a final line',async()=>{
 const superseded=await lines(await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'Yes.',conversationId:'c1',sessionToken:'s'});return Response.json({error:'A newer message in this conversation replaced this reply.',superseded:true},{status:409});},{push:true}));
 assert.equal(superseded[1].status,409);assert.equal(superseded[1].body.superseded,true);
 const failed=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'Yes.',conversationId:'c1',sessionToken:'s'});await new Promise(resolve=>setTimeout(resolve,5));throw Error('boom');},{push:true});
 assert.equal((await lines(failed)).length,1,'The widget collects the outcome by resending the turn');
 const serverError=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'Yes.',conversationId:'c1',sessionToken:'s'});return Response.json({error:'x'},{status:500});},{push:true});
 assert.equal((await lines(serverError)).length,1);
 const slow=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'Yes.',conversationId:'c1',sessionToken:'s'});await new Promise(resolve=>setTimeout(resolve,200));return Response.json({answer:'late'});},{push:true,limitMs:20});
 assert.equal((await lines(slow)).length,1,'A turn longer than the limit is left to the resend loop');
});

test('push: turns with no early answer, and push not asked for, reply exactly as before; pushing is off unless ENGAGE_TURN_PUSH=on',async()=>{
 const plain=await withEarlyAnswer(async()=>Response.json({answer:'Which service do you mean?'}),{push:true});
 assert.match(plain.headers.get('content-type')||'',/application\/json/);assert.equal((await plain.json()).answer,'Which service do you mean?');
 const unpushed=await withEarlyAnswer(async onAnswerReady=>{onAnswerReady({answer:'Yes.',conversationId:'c1',sessionToken:'s'});return Response.json({answer:'Yes. More?'});});
 assert.equal((await unpushed.json()).partial,true);
 // Audit H-RC21-2: off unless deploy has proved IIS passes lines on (scripts/Enable-PushedReplies.ps1).
 assert.equal(turnPushEnabled({}),false,'Off by default');assert.equal(turnPushEnabled({ENGAGE_TURN_PUSH:'off'}),false);assert.equal(turnPushEnabled({ENGAGE_TURN_PUSH:' ON '}),true);assert.equal(turnPushEnabled({ENGAGE_TURN_PUSH:'yes'}),false);
});

test('end to end, pushed: the chat handler sends the checked answer, then the recorded full reply on the same response, with no resend',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const turnId='turn-push-0001';
 const response=await withEarlyAnswer(onAnswerReady=>ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId},{onAnswerReady}),{push:true});
 const [first,final]=await lines(response);
 assert.equal(first.partial,true);assert.equal(first.grounded,true);
 assert.equal(final.final,true);assert.equal(final.status,200);
 assert.ok(final.body.answer.startsWith(first.answer),'The full reply begins with the answer already shown');
 assert.ok(final.body.messageId);assert.equal(final.body.partial,undefined);
 // The pushed reply is the one a resend would have collected.
 const replay=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',turnId,conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.equal(replay.answer,final.body.answer);assert.equal(replay.messageId,final.body.messageId);
 assert.equal(ctx.tables.Message.filter((row:any)=>row.role==='visitor').length,1);
}));

// Audit H-RC21-2: deploy proves that IIS passes the lines on before switching pushing on.
test('push probe: the two lines arrive apart from a direct server, and together through a buffering proxy',async()=>{
 const direct=http.createServer(async(_req,res)=>{const response=pushProbeResponse(700);res.writeHead(200,Object.fromEntries(response.headers));const reader=response.body!.getReader();for(;;){const {done,value}=await reader.read();if(done)break;res.write(Buffer.from(value));}res.end();});
 const buffering=http.createServer(async(_req,res)=>{const response=pushProbeResponse(700);const text=await response.text();res.writeHead(200,{'content-type':'application/x-ndjson'});res.end(text);});
 await Promise.all([new Promise<void>(r=>direct.listen(0,'127.0.0.1',()=>r())),new Promise<void>(r=>buffering.listen(0,'127.0.0.1',()=>r()))]);
 try{
  const url=(server:http.Server)=>'http://127.0.0.1:'+(server.address() as any).port;
  const streamed=await probePush({url:url(direct)});
  assert.equal(streamed.lines,2);assert.equal(streamed.streaming,true,'Lines written apart arrive apart');
  const held=await probePush({url:url(buffering)});
  assert.equal(held.lines,2);assert.equal(held.streaming,false,'A buffering proxy is detected, so pushing stays off');
 }finally{direct.close();buffering.close();}
 assert.equal(judgePushProbe({lines:1,firstMs:5,lastMs:5}),false);assert.equal(judgePushProbe({lines:2,firstMs:5,lastMs:900}),true);assert.equal(judgePushProbe({lines:2,firstMs:5,lastMs:300}),false);
});
