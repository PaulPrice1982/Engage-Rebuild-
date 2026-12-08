// v0.7 provider busy: when OpenAI rate limits (429), errors or times out, typed Live retries with a short backoff and
// then gives a calm line with the enquiry form. Never a raw error, never a dead chat, never billed. Synthetic data only;
// Live is simulated (useLiveTurn) and the Realtime socket is a fake, so nothing reaches OpenAI.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {useLiveTurn,useRetrySleep} from '../../server/shared/live-chat.ts';
import {withProviderRetry,classifyFailure,parseRetryAfter,realtimeError,providerError,PROVIDER_BUSY_LINE,PROVIDER_BUSY_RETRY_LINE,PROVIDER_BUSY_SENT_LINE,
 RETRY_TURN_TIMEOUT_MS,MAX_RETRY_AFTER_MS,pause} from '../../server/shared/provider-retry.ts';
import {openTextSession,liveTextTurn,closeLiveTextSessions} from '../../server/shared/live-text.ts';
import {billableReply} from '../../server/shared/billing.ts';

const rateLimited=(retryAfterMs:number|null=null)=>providerError('Live connection refused',{status:429,retryAfterMs});
const timedOut=()=>Error('Live reply timed out');

test('failures are classified; Retry-After is read as seconds or a date; Realtime errors keep their kind',()=>{
 assert.equal(classifyFailure(rateLimited()).kind,'rate_limit');
 assert.equal(classifyFailure(Error('Unexpected server response: 429')).kind,'rate_limit');
 assert.equal(classifyFailure(Error('Unexpected server response: 503')).kind,'provider');
 assert.equal(classifyFailure(Error('Unexpected server response: 401')).retryable,false,'a refused key is not retried');
 assert.equal(classifyFailure(timedOut()).kind,'timeout');
 assert.equal(classifyFailure(Object.assign(Error('Live is busy for this visitor'),{liveBusy:'visitor'})).kind,'local_busy');
 assert.equal(parseRetryAfter('2'),2000);assert.equal(parseRetryAfter('0.5'),500);
 assert.equal(parseRetryAfter(new Date(Date.parse('2026-12-08T01:00:03Z')).toUTCString(),Date.parse('2026-12-08T01:00:00Z')),3000);
 const rt=realtimeError({type:'rate_limit_exceeded',code:'rate_limit_exceeded',message:'Rate limit reached. Please try again in 1.2s.'});
 assert.equal(classifyFailure(rt).kind,'rate_limit');assert.equal(classifyFailure(rt).retryAfterMs,1200);
 assert.equal(classifyFailure(realtimeError({type:'server_error'})).kind,'provider');
});

test('retry policy: two more tries at most, about 4 s of waiting, a short Retry-After honoured, a long one not waited for',async()=>{
 const waits:number[]=[];const sleep=async(ms:number)=>{waits.push(ms);};
 // Recovers on the second try.
 let calls=0;let out=await withProviderRetry(async()=>{if(++calls===1)throw rateLimited();return 'ok';},{sleep});
 assert.equal(out.value,'ok');assert.equal(out.attempts,2);assert.deepEqual(waits,[500]);
 // Gives up after three tries; the waits stay within the budget.
 waits.length=0;calls=0;out=await withProviderRetry(async()=>{calls++;throw rateLimited();},{sleep});
 assert.equal(out.value,null);assert.equal(calls,3);assert.deepEqual(waits,[500,1500]);assert.ok(waits.reduce((a,b)=>a+b,0)<=4000);
 // A short Retry-After is waited for exactly.
 waits.length=0;calls=0;out=await withProviderRetry(async()=>{if(++calls===1)throw rateLimited(2000);return 'ok';},{sleep});
 assert.equal(out.value,'ok');assert.deepEqual(waits,[2000]);
 // A Retry-After longer than the visitor should wait: no wait, straight to the calm line.
 waits.length=0;calls=0;out=await withProviderRetry(async()=>{calls++;throw rateLimited(MAX_RETRY_AFTER_MS+1000);},{sleep});
 assert.equal(out.value,null);assert.equal(calls,1);assert.deepEqual(waits,[]);
 // A refused key is not retried; a timeout is retried once only.
 calls=0;out=await withProviderRetry(async()=>{calls++;throw Error('Unexpected server response: 401');},{sleep});assert.equal(calls,1);
 calls=0;out=await withProviderRetry(async()=>{calls++;throw timedOut();},{sleep});assert.equal(calls,2);assert.equal(out.value,null);
});

test('the wait between tries holds the turn open, and an aborted turn clears it at once and is not retried',async()=>{
 // A real wait completes (its timer is referenced, so a runner cannot end the turn while it waits).
 const started=Date.now();await pause(30);assert.ok(Date.now()-started>=25);
 // Aborting clears the wait straight away.
 const control=new AbortController();const waiting=pause(5000,control.signal);const at=Date.now();
 setTimeout(()=>control.abort(),10);await assert.rejects(waiting);assert.ok(Date.now()-at<1000,'cleared on abort, not left running');
 // An aborted turn stops retrying.
 const stop=new AbortController();let calls=0;
 const out=await withProviderRetry(async()=>{calls++;stop.abort();throw rateLimited();},{signal:stop.signal});
 assert.equal(out.value,null);assert.equal(calls,1);
});

// The Realtime connection itself: a refused handshake and mid-session failures carry their status.
class RefusingSocket extends EventEmitter{
 static status=429;static retryAfter='2';
 constructor(){super();setTimeout(()=>this.emit('unexpected-response',{},{statusCode:RefusingSocket.status,headers:{'retry-after':RefusingSocket.retryAfter}}),1);}
 send(){} close(){this.emit('close');} terminate(){}
}
class FailingSocket extends EventEmitter{
 static mode:'error'|'failed'='error';
 constructor(){super();setTimeout(()=>this.emit('open'),1);}
 send(raw:string){const e=JSON.parse(raw);if(e.type!=='response.create')return;
  setImmediate(()=>this.emit('message',Buffer.from(JSON.stringify(FailingSocket.mode==='error'
   ?{type:'error',error:{type:'rate_limit_exceeded',code:'rate_limit_exceeded',message:'Rate limit reached. Please try again in 0.8s.'}}
   :{type:'response.done',response:{status:'failed',status_details:{type:'failed',error:{type:'rate_limit_exceeded',code:'rate_limit_exceeded'}},output:[]}}))));}
 close(){this.emit('close');}
}
test('the Live text connection reports a refused handshake, a Realtime error and a failed response as provider errors',async()=>{
 await assert.rejects(openTextSession({apiKey:'k',instructions:'i',Socket:RefusingSocket}),(e:any)=>{const f=classifyFailure(e);return f.kind==='rate_limit'&&f.retryAfterMs===2000;});
 for(const mode of ['error','failed'] as const){
  FailingSocket.mode=mode;closeLiveTextSessions();
  await assert.rejects(liveTextTurn({conversationId:'pb-'+mode,apiKey:'k',instructions:'i',userText:'hi',tools:async()=>({}),open:(args:any)=>openTextSession({...args,Socket:FailingSocket})}),
   (e:any)=>classifyFailure(e).kind==='rate_limit',mode);
 }
 closeLiveTextSessions();
});

// Typed chat end to end: the real chat handler, state and store, with the Live call simulated.
async function withLive(reply:(args:any,n:number)=>any,work:(ctx:any,calls:any[],waits:number[])=>Promise<void>,options:any={}){
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 const calls:any[]=[],waits:number[]=[];
 try{
  await withNonGuidedOrigin(async()=>{
   const ctx=await fixture(options);
   useRetrySleep(async(ms:number)=>{waits.push(ms);});
   useLiveTurn(async(args:any)=>{calls.push(args);const out=await reply(args,calls.length);return {calls:[],lookups:[],timings:{first_text_ms:5,total_ms:10},reply:out};});
   await work(ctx,calls,waits);
  });
 }finally{useLiveTurn(null);useRetrySleep(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}
const send=async(ctx:any,message:string,previous?:any)=>{const response=await ctx.post(ctx.chat,{message,...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})});
 const body=await response.json();return {status:response.status,body};};
const lastAgent=(ctx:any)=>ctx.tables.Message.filter((m:any)=>m.role==='agent').at(-1);

test('429 on every try: a calm line and the enquiry form, recorded as provider_busy and never billed',()=>withLive(()=>{throw rateLimited();},async(ctx,calls,waits)=>{
 const {status,body}=await send(ctx,'Do you have the Aurora gown in ivory?');
 assert.equal(status,200,'never a raw error');
 assert.equal(body.answer,PROVIDER_BUSY_LINE);assert.equal(body.answerStatus,'provider_busy');
 assert.equal(calls.length,3,'two retries');assert.deepEqual(waits,[500,1500]);
 assert.equal(body.bd?.detailsRequired,true);assert.equal(body.bd?.enquiryOnly,true,'the enquiry form opens');
 // The random session token and record ids are hex and can contain "429" by chance (a flaky failure), so they are left
 // out; every other field the visitor receives is still checked.
 const {sessionToken:_token,conversationId:_conversation,messageId:_message,questionMessageId:_question,...visible}=body as any;
 assert.doesNotMatch(JSON.stringify(visible),/429|rate.?limit|Live connection/i,'no provider detail reaches the visitor');
 const message=lastAgent(ctx);
 assert.equal(message.content,PROVIDER_BUSY_LINE);assert.equal(message.turn_trace.answer_status,'provider_busy');assert.equal(message.turn_trace.delivery,'provider_busy');
 assert.deepEqual(message.turn_trace.provider.failures,['rate_limit','rate_limit','rate_limit']);
 assert.equal(billableReply(message),false,'never billed');
 const conversation=ctx.tables.Conversation[0];
 assert.ok(conversation.live_booking_at,'the form the visitor sends is accepted as one the server offered');
 assert.ok(!conversation.bd_pending_question,'the busy line is not recorded as a question the visitor owes an answer to');
}));

test('recovery on retry: a 429 then an answer, and a timeout then an answer with less time on the second try',async()=>{
 await withLive((_a,n)=>{if(n===1)throw rateLimited(1000);return 'Yes, the Aurora comes in ivory.';},async(ctx,calls,waits)=>{
  const {status,body}=await send(ctx,'Do you have the Aurora gown in ivory?');
  assert.equal(status,200);assert.equal(body.answer,'Yes, the Aurora comes in ivory.');assert.equal(body.answerStatus,'answered');
  assert.equal(calls.length,2);assert.deepEqual(waits,[1000],'the short Retry-After is honoured');
  const trace=lastAgent(ctx).turn_trace;assert.equal(trace.provider.recovered,true);assert.deepEqual(trace.provider.failures,['rate_limit']);
  assert.equal(billableReply(lastAgent(ctx)),true,'a real answer after a retry is a normal reply');
 });
 await withLive((_a,n)=>{if(n===1)throw timedOut();return 'Yes, we do.';},async(ctx,calls)=>{
  const {body}=await send(ctx,'Do you do alterations?');
  assert.equal(body.answer,'Yes, we do.');
  assert.equal(calls[0].turnTimeoutMs,undefined);assert.equal(calls[1].turnTimeoutMs,RETRY_TURN_TIMEOUT_MS,'the retry gets less time');
 });
 await withLive(()=>{throw timedOut();},async(ctx,calls)=>{
  const {status,body}=await send(ctx,'Do you do alterations?');
  assert.equal(status,200);assert.equal(body.answerStatus,'provider_busy');assert.equal(calls.length,2,'a timeout is retried once');
 });
});

test('no form for a visitor under 18, after stop or in answer-only mode; a visitor who sent the form is told the team has it',async()=>{
 for(const patch of [{safeguarding:{category:'minor'}},{visitor_control:{request:'stop'}}]){
  await withLive((_a,n)=>{if(n===1)return 'Hello.';throw rateLimited();},async ctx=>{
   const first=await send(ctx,'Hello');
   Object.assign(ctx.tables.Conversation[0],patch);
   const {status,body}=await send(ctx,'Do you have veils?',first.body);
   assert.equal(status,200);assert.equal(body.answer,PROVIDER_BUSY_RETRY_LINE);assert.ok(!body.bd?.detailsRequired,JSON.stringify(patch));
  });
 }
 await withLive((_a,n)=>{if(n===1)return 'Hello.';throw rateLimited();},async ctx=>{
  const first=await send(ctx,'Hello');
  ctx.tables.Conversation[0].live_form={kind:'appointment',status:'sent',fields:[]};
  const {body}=await send(ctx,'Are you open on Sunday?',first.body);
  assert.equal(body.answer,PROVIDER_BUSY_SENT_LINE);assert.ok(!body.bd?.detailsRequired);
 });
});
