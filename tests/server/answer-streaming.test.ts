import assert from 'node:assert/strict';
import test from 'node:test';
// The product's deadline timers (AbortSignal.timeout, settle and wait timers) are deliberately unref'd so they never hold a
// server or worker open. With nothing else running, Node 22's test runner then sees an empty event loop while a test
// still awaits such a deadline and cancels it and every later test in this file (Node 24 does not). One ref'd timer keeps
// the loop alive for this file's tests only; every deadline is still measured as before.
const keepAlive=setInterval(()=>{},1000);test.after(()=>clearInterval(keepAlive));
import {createFieldExtractor,readServerEvents,streamEvidence} from '../../server/shared/ai-stream.ts';
import {completeSentences,createSentenceRelease,nextBoundary,remainderAfter} from '../../server/shared/sentence-release.ts';
import {speechSegments} from '../../server/shared/speech-segments.ts';
import {whileOpen} from './helpers/open-handle.ts';

// Synthetic data only. No network: fetch is replaced by a fake that serves a scripted event stream.

const ANSWER={
 domain:'related',
 service_excerpt_id:'E1',
 contact_excerpt_id:'',
 draft_answer:'Our made-to-order gowns start from £1,800.00. This excludes VAT. Fittings take place at 9.30am, e.g. on Saturdays.',
 brief_answer:'Gowns start from £1,800.00, excluding VAT.',
 next_question:'',
 request_understood:true,
 needs_clarification:false,
 clarification_kind:'request',
 supported:true,
 evidence:[{excerpt_id:'E1',draft_answer:'nested, never reported'}],
};

function chunked(text:string,size:number){const out:string[]=[];for(let i=0;i<text.length;i+=size)out.push(text.slice(i,i+size));return out;}

function openAIEvents(answer:any,{usage={input_tokens:120,output_tokens:60},status='completed',deltaSize=5,terminal=true}:any={}){
 const json=JSON.stringify(answer);
 const events=chunked(json,deltaSize).map(delta=>({type:'response.output_text.delta',delta}));
 if(terminal)events.push({type:`response.${status==='completed'?'completed':'incomplete'}`,response:{status,usage,output:[{content:[{type:'output_text',text:json}]}]}} as any);
 return events.map(event=>`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

function anthropicEvents(answer:any,{stop='end_turn',deltaSize=4}:any={}){
 const json=JSON.stringify(answer);
 const events:any[]=[{type:'message_start',message:{usage:{input_tokens:90,output_tokens:1,cache_read_input_tokens:10,cache_creation_input_tokens:0}}},{type:'content_block_start',index:0,content_block:{type:'text',text:''}},{type:'ping'}];
 for(const text of chunked(json,deltaSize))events.push({type:'content_block_delta',index:0,delta:{type:'text_delta',text}});
 events.push({type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:stop},usage:{output_tokens:70}},{type:'message_stop'});
 return events.map(event=>`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

// Serves the SSE text in byte chunks of `byteSize` (so multi-byte characters such as £ are split), honours abort.
function installFetch(sse:string,{byteSize=11,stallAfter=Infinity,reject=false,status=200}:any={}){
 const original=globalThis.fetch;
 const calls:any[]=[];
 globalThis.fetch=(async(url:string,options:any)=>{
  calls.push({url,body:JSON.parse(options.body),headers:options.headers});
  if(reject)throw new TypeError('fetch failed');
  const bytes=new TextEncoder().encode(sse);
  let offset=0,sent=0;
  const signal:AbortSignal|undefined=options.signal;
  const body=new ReadableStream<Uint8Array>({
   start(controller){signal?.addEventListener('abort',()=>{try{controller.error(signal.reason);}catch{}},{once:true});},
   async pull(controller){
    await new Promise(resolve=>setTimeout(resolve,0));
    if(signal?.aborted)return;
    // A stalled connection stays open (a ref'd handle, as a real socket is) until the request is aborted.
    if(sent>=stallAfter){await (signal?whileOpen(new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))):new Promise(()=>{}));return;}
    if(offset>=bytes.length){controller.close();return;}
    controller.enqueue(bytes.slice(offset,offset+byteSize));offset+=byteSize;sent++;
   },
  });
  return new Response(body,{status,headers:{'Content-Type':'text/event-stream'}});
 }) as any;
 return {calls,restore:()=>{globalThis.fetch=original;}};
}

function fakeService(){const rows:any[]=[];return {rows,service:{entities:{AgentUsage:{create:async(row:any)=>{rows.push(row);return row;}}}}};}
const REQUEST={prompt:'Synthetic prompt',response_json_schema:{type:'object',properties:{draft_answer:{type:'string'},brief_answer:{type:'string'}}},timeoutMs:5_000};
process.env.OPENAI_API_KEY='test-openai-key';
process.env.ANTHROPIC_API_KEY='test-anthropic-key';

// ---------------------------------------------------------------- field extraction

test('field extraction survives every two-way split and single-character chunks', () => {
 const doc=JSON.stringify({...ANSWER,draft_answer:'Say \"yes\" \\ now.\nPrice: £ and 😀 done.'}).replace('£','\\u00a3').replace('\u{1F600}','\\ud83d\\ude00');
 const expected=JSON.parse(doc);
 const run=(parts:string[])=>{
  const seen:Record<string,string[]>={};const done:Record<string,boolean>={};
  const extractor=createFieldExtractor(['draft_answer','brief_answer'],(name,text,isDone)=>{(seen[name]??=[]).push(text);if(isDone)done[name]=true;});
  for(const part of parts)extractor.push(part);
  for(const name of ['draft_answer','brief_answer']){
   assert.equal(extractor.value(name),expected[name]);
   assert.equal(done[name],true);
   // Every report is a prefix of the final value, grows monotonically and never ends in half a surrogate pair.
   let previous='';
   for(const text of seen[name]){
    assert.ok(expected[name].startsWith(text),`${name} report is a prefix`);
    assert.ok(text.length>=previous.length);
    const last=text.charCodeAt(text.length-1);
    assert.ok(!(last>=0xd800&&last<=0xdbff),'no lone high surrogate');
    previous=text;
   }
  }
  return seen;
 };
 run([...doc]);
 for(let i=0;i<=doc.length;i++)run([doc.slice(0,i),doc.slice(i)]);
 run(chunked(doc,3));
});

test('field extraction decodes escapes and unicode split across chunks', () => {
 const doc='{"draft_answer":"From \\u00a31,800.00 \\"inc\\" \\ud83d\\ude00\\tend","brief_answer":"x"}';
 const parts=['{"draft_ans','wer":"From \\','u00','a31,800.00 \\','"inc\\" \\ud83d','\\ude00\\','tend","brief_answer":"x"}'];
 const extractor=createFieldExtractor(['draft_answer'],()=>{});
 for(const part of parts)extractor.push(part);
 assert.equal(extractor.value('draft_answer'),'From £1,800.00 "inc" \u{1F600}\tend');
 assert.equal(extractor.done('draft_answer'),true);
 assert.equal(extractor.value('brief_answer'),'','unwatched fields are not reported');
});

test('field extraction ignores nested keys and keys that only look like watched names', () => {
 const reports:string[]=[];
 const extractor=createFieldExtractor(['draft_answer'],(name,text)=>reports.push(name+'='+text));
 extractor.push('{"meta":{"draft_answer":"nested"},"list":["draft_answer","x"],"note":"draft_answer","draft_\\"answer":"no","draft_answer":"yes"}');
 assert.deepEqual(reports.filter(r=>r.endsWith('=yes')),['draft_answer=yes']);
 assert.ok(!reports.some(r=>/nested|=no$|=x$/.test(r)));
});

test('server events are read across byte splits and CRLF framing', async () => {
 const text='event: a\r\ndata: {"type":"a","v":"£1"}\r\n\r\ndata: {"type":"b",\ndata: "v":2}\n\ndata: [DONE]\n\n';
 const bytes=new TextEncoder().encode(text);
 let i=0;
 const body=new ReadableStream<Uint8Array>({pull(c){if(i>=bytes.length)c.close();else{c.enqueue(bytes.slice(i,i+3));i+=3;}}});
 const events:any[]=[];for await(const event of readServerEvents(body))events.push(event);
 assert.deepEqual(events,[{type:'a',v:'£1'},{type:'b',v:2}]);
});

// ---------------------------------------------------------------- sentence boundaries

test('sentence boundaries are UK-aware', () => {
 assert.deepEqual(completeSentences('Gowns start from £1,800.00. Fittings run from 9.30am, e.g. on Saturdays. Ask Mr. Smith or Dr. Patel... they know. Version 2.5 is live! Is it ready? Yes.'),[
  'Gowns start from £1,800.00.',
  'Fittings run from 9.30am, e.g. on Saturdays.',
  'Ask Mr. Smith or Dr. Patel... they know.',
  'Version 2.5 is live!',
  'Is it ready?',
  'Yes.',
 ]);
 assert.deepEqual(completeSentences('We open at 9 a.m. Monday to Friday. Call approx. ten minutes early. See room No. 5 today. Plan B. Then go.'),[
  'We open at 9 a.m. Monday to Friday.',
  'Call approx. ten minutes early.',
  'See room No. 5 today.',
  'Plan B. Then go.',
 ]);
 assert.deepEqual(completeSentences('First line\nSecond line. Done “quoted.” Next'),['First line','Second line.','Done “quoted.”','Next']);
});

test('a boundary is never taken before the next character arrives', () => {
 assert.equal(nextBoundary('Gowns cost £1,800.',0),-1);
 assert.equal(nextBoundary('Gowns cost £1,800. ',0),-1);
 assert.equal(nextBoundary('Gowns cost £1,800.00 each. N',0),'Gowns cost £1,800.00 each.'.length);
 assert.equal(nextBoundary('We open at 9.',0),-1);
});

test('released units match speech-segments qualifier grouping', async () => {
 const text='Our gowns start from £1,800. This excludes VAT. Fittings are private and last an hour. Book online whenever suits you.';
 const units:string[]=[];
 const release=createSentenceRelease({check:()=>true,onRelease:unit=>units.push(unit)});
 for(let i=1;i<=text.length;i++)await release.update(text.slice(0,i));
 assert.deepEqual(units,['Our gowns start from £1,800. This excludes VAT.','Fittings are private and last an hour.'],'price waits for its condition; last sentence waits for finish');
 await release.finish();
 assert.deepEqual(units,['Our gowns start from £1,800. This excludes VAT.','Fittings are private and last an hour.','Book online whenever suits you.']);
 assert.equal(units.join(' '),speechSegments(text,1).join(' '));
 assert.equal(release.releasedText(),text);
 assert.equal(remainderAfter(release.releasedText(),text),'');
});

test('the first sentence is released while the model is still writing', async () => {
 let t=0;
 const units:string[]=[];
 const release=createSentenceRelease({check:()=>true,onRelease:unit=>units.push(unit),now:()=>t});
 t=40;await release.update('Yes, we offer private fittings');
 assert.equal(release.stats().first_release_ms,null);
 t=120;await release.update('Yes, we offer private fittings. Appoint');
 assert.deepEqual(units,['Yes, we offer private fittings.']);
 assert.deepEqual(release.stats(),{released:1,held:0,first_release_ms:120,halted:false,halt_reason:''});
});

// ---------------------------------------------------------------- failing check halts release

test('a failing sentence halts all further release', async () => {
 const units:string[]=[];const halts:string[]=[];const checked:string[]=[];
 const release=createSentenceRelease({
  check:unit=>{checked.push(unit);return unit.includes('free parking')?{ok:false,reason:'ungrounded'}:true;},
  onRelease:unit=>units.push(unit),onHalt:(reason,unit)=>halts.push(reason+': '+unit),
 });
 await release.update('Fittings are private. We have free parking. Book online today. Ask us anything. ');
 await release.finish('Fittings are private. We have free parking. Book online today. Ask us anything. Thanks.');
 assert.deepEqual(units,['Fittings are private.']);
 assert.deepEqual(halts,['ungrounded: We have free parking.']);
 assert.ok(!checked.includes('Ask us anything.'),'nothing after the failure is even checked');
 const stats=release.stats();
 assert.equal(stats.halted,true);assert.equal(stats.halt_reason,'ungrounded');assert.equal(stats.released,1);assert.equal(stats.held,2,'the failed unit and the one queued behind it');
 assert.equal(remainderAfter(release.releasedText(),'Fittings are private. A different answer.'),'A different answer.');
 assert.equal(remainderAfter(release.releasedText(),'Something else entirely.'),null);
});

test('a checker that throws, or text that diverges, also halts', async () => {
 const thrown=createSentenceRelease({check:()=>{throw new Error('boom');},onRelease:()=>assert.fail('must not release')});
 await thrown.update('One sentence. Two');
 assert.equal(thrown.stats().halt_reason,'check_error');
 const units:string[]=[];
 const diverged=createSentenceRelease({check:()=>true,onRelease:unit=>units.push(unit)});
 await diverged.update('Hello there');
 await diverged.update('Different text. More');
 assert.equal(diverged.stats().halt_reason,'diverged');assert.deepEqual(units,[]);
});

test('asynchronous checks keep sentence order', async () => {
 const units:string[]=[];
 const release=createSentenceRelease({check:async unit=>{await new Promise(r=>setTimeout(r,unit.startsWith('One')?15:1));return true;},onRelease:unit=>units.push(unit)});
 release.update('One is slow. Two is quick. Three');
 await release.finish();
 assert.deepEqual(units,['One is slow.','Two is quick.','Three']);
});

// ---------------------------------------------------------------- streaming, usage, fallback, abort

test('OpenAI stream reports growing fields, records usage once and returns the parsed answer', async () => {
 const fake=installFetch(openAIEvents(ANSWER));
 const {rows,service}=fakeService();
 const reports:string[]=[];const units:string[]=[];
 const release=createSentenceRelease({check:()=>true,onRelease:unit=>units.push(unit)});
 try{
  const result=await streamEvidence(service,{id:'w1',answer_provider:'openai'},REQUEST,{channel:'voice',fallback:async()=>assert.fail('no fallback'),
   onField:(name,text,done)=>{reports.push(name);if(name==='draft_answer'){if(done)release.finish(text);else release.update(text);}}});
  await release.settled();
  assert.deepEqual(result,ANSWER);
  assert.equal(fake.calls.length,1);
  assert.equal(fake.calls[0].url,'https://api.openai.com/v1/responses');
  assert.equal(fake.calls[0].body.stream,true);
  assert.equal(fake.calls[0].body.text.format.schema.additionalProperties,false);
  assert.ok(!JSON.stringify(fake.calls[0].body).includes('test-openai-key'),'credentials stay out of the prompt and body');
  assert.ok(reports.filter(n=>n==='draft_answer').length>3,'draft answer reported incrementally');
  assert.deepEqual(units,['Our made-to-order gowns start from £1,800.00. This excludes VAT.','Fittings take place at 9.30am, e.g. on Saturdays.']);
  assert.equal(rows.length,1);
  assert.deepEqual({provider:rows[0].provider,model:rows[0].model,channel:rows[0].channel,status:rows[0].status,input:rows[0].input_tokens,output:rows[0].output_tokens},{provider:'openai',model:'gpt-4.1-mini',channel:'voice',status:'completed',input:120,output:60});
 }finally{fake.restore();}
});

// v0.7: ChatGPT (OpenAI) is the only answer engine; a workspace saved with Claude streams from OpenAI with the default model.
test('a workspace saved with Claude streams its answer from OpenAI with the default model, never Anthropic', async () => {
 const fake=installFetch(openAIEvents(ANSWER),{byteSize:7});
 const {rows,service}=fakeService();
 try{
  const result=await streamEvidence(service,{id:'w1',answer_provider:'anthropic',answer_model:'claude-haiku-5-5'},REQUEST,{fallback:async()=>assert.fail('no fallback')});
  assert.deepEqual(result,ANSWER);
  assert.equal(fake.calls.length,1);
  assert.equal(fake.calls[0].url,'https://api.openai.com/v1/responses');
  assert.equal(fake.calls[0].body.model,'gpt-4.1-mini');
  assert.equal(rows.length,1);
 }finally{fake.restore();}
});

test('a broken stream falls back to the non-streamed path and usage is still recorded once', async () => {
 const sse=openAIEvents(ANSWER,{terminal:false});
 const fake=installFetch(sse.slice(0,Math.floor(sse.length*0.6)));
 const {rows,service}=fakeService();
 const fallbacks:any[]=[];const calls:any[]=[];
 try{
  const result=await streamEvidence(service,{id:'w1',answer_provider:'openai'},REQUEST,{
   onField:()=>{},onFallback:info=>fallbacks.push(info),
   fallback:async(s:any,w:any,request:any,channel:any,cancel:any)=>{calls.push({request,channel,cancel});await s.entities.AgentUsage.create({provider:'openai',status:'completed'});return {...ANSWER,brief_answer:'fallback'};},
  });
  assert.equal(result.brief_answer,'fallback');
  assert.equal(calls.length,1);
  assert.ok(calls[0].request.timeoutMs<=5_000&&calls[0].request.timeoutMs>=1_000,'fallback gets the remaining time, not a fresh budget');
  assert.equal(fallbacks.length,1);assert.equal(fallbacks[0].emitted,true);
  assert.equal(rows.length,1,'the broken stream recorded nothing; only the fallback call did');
 }finally{fake.restore();}
});

test('connection errors, provider errors and invalid output all fall back', async () => {
 for(const [label,options,sse] of [
  ['network',{reject:true},''],
  ['http 500',{status:500},''],
  ['error event',{},'data: {"type":"error","message":"overloaded"}\n\n'],
  ['incomplete',{},openAIEvents(ANSWER,{status:'incomplete'})],
  ['invalid json',{},`data: ${JSON.stringify({type:'response.completed',response:{status:'completed',usage:{input_tokens:5,output_tokens:2},output:[{content:[{type:'output_text',text:'{"draft'}]}]}})}\n\n`],
 ] as const){
  const fake=installFetch(sse,options);
  const {rows,service}=fakeService();
  let fell=0;
  try{
   const result=await streamEvidence(service,{id:'w1',answer_provider:'openai'},REQUEST,{fallback:async()=>{fell++;return {ok:label};}});
   assert.deepEqual(result,{ok:label},label);
   assert.equal(fell,1,label);
   assert.equal(rows.length,label==='incomplete'||label==='invalid json'?1:0,label+': usage only when the provider reported it');
  }finally{fake.restore();}
 }
});

test('a cancelled turn aborts the stream without falling back', async () => {
 const fake=installFetch(openAIEvents(ANSWER),{stallAfter:3});
 const {rows,service}=fakeService();
 const controller=new AbortController();
 let fell=0;
 const release=createSentenceRelease({check:()=>true,onRelease:()=>{},signal:controller.signal});
 try{
  const pending=streamEvidence(service,{id:'w1',answer_provider:'openai'},REQUEST,{signal:controller.signal,fallback:async()=>{fell++;return {};}});
  setTimeout(()=>controller.abort(new DOMException('Visitor moved on','AbortError')),20);
  await assert.rejects(pending,(error:any)=>error.name==='AbortError');
  assert.equal(fell,0);assert.equal(rows.length,0);
  assert.equal(release.stats().halt_reason,'aborted');
  await release.update('Too late. Really');
  assert.equal(release.stats().released,0);
 }finally{fake.restore();}
 const already=new AbortController();already.abort();
 await assert.rejects(streamEvidence(service,{id:'w1'},REQUEST,{signal:already.signal}));
});

test('an expired deadline ends the stream without a second attempt', async () => {
 const fake=installFetch(openAIEvents(ANSWER),{stallAfter:2});
 const {service}=fakeService();
 let fell=0;
 try{
  await assert.rejects(streamEvidence(service,{id:'w1',answer_provider:'openai'},{...REQUEST,timeoutMs:60},{fallback:async()=>{fell++;return {};}}),(error:any)=>error.name==='TimeoutError');
  assert.equal(fell,0);
 }finally{fake.restore();}
});

// v0.7 (85d5309, pin answers to ChatGPT): there is no longer a provider without streaming. tenantAI reads every saved
// provider as OpenAI, so a workspace saved with another provider streams from OpenAI and never takes the non-streamed
// path. This test pinned the removed behaviour (it failed on every v0.7 branch under Node 24) and now checks the new one.
test('a workspace saved with any other provider streams from OpenAI, not the non-streamed path', async () => {
 const fake=installFetch(openAIEvents(ANSWER),{byteSize:7});
 const {rows,service}=fakeService();
 let used=0;
 try{
  const result=await streamEvidence(service,{id:'w1',answer_provider:'custom'},REQUEST,{channel:'text',fallback:async()=>{used++;return {direct:true};}});
  assert.deepEqual(result,ANSWER);
  assert.equal(used,0,'the non-streamed path is not used');
  assert.equal(fake.calls.length,1);
  assert.equal(fake.calls[0].url,'https://api.openai.com/v1/responses');
  assert.equal(rows.length,1);
 }finally{fake.restore();}
});
