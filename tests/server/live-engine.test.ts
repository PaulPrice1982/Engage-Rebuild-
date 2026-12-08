// v0.14 ChatGPT Live engine: one Live model writes every typed reply, with this business's knowledge, flow, guidance,
// booking method and approved answers supplied as instructions and lookups. The Live connection is simulated here (no
// network); the real one is proven on Dev. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {ALL_HOLDING_LINES,VOICE_HOLDING_LINES,nextHoldingLine} from '../../server/shared/holding-lines.mjs';
import {buildInstructions,exampleExchanges,looksLikeScript,runTool,runTurn,auditReply,conceptForDetail,HOLDING_LINES,TOOLS} from '../../server/shared/live-brain.ts';
import {liveTextTurn,closeLiveTextSessions,openLiveSessions} from '../../server/shared/live-text.ts';
import {useLiveTurn,useRetrySleep,LIVE_UNAVAILABLE,liveEngineEnabled} from '../../server/shared/live-chat.ts';
import {PROVIDER_BUSY_LINE} from '../../server/shared/provider-retry.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

const GRAPH={routes:[{id:'bridal',label:'Wedding dresses',entry:'welcome'}],nodes:[{id:'welcome',purpose:'Congratulate and ask the date',phrases:['I am getting married in November and need a dress'],
 examples:[{text:'Congratulations! November is a lovely time. Our gowns start at £900. When is the big day?'}],follow_up_concepts:['purchase.timeframe']}],edges:[]};

test('instructions carry the business, its guidance, tone-only examples, approved answers and what the visitor has said',()=>{
 const examples=exampleExchanges(GRAPH);
 assert.equal(examples.length,1);assert.ok(!/900|£/.test(examples[0]),'Figures in examples never reach Live');
 const text=buildInstructions({workspace:{business_name:'Synthetic Bridal'},guidance:['Always mention free parking.'],examples,approved:[{question:'Do you do alterations?',answer:'Yes, in house.'}],channel:'voice',known:'Budget: about £2,000'});
 for(const part of ['Synthetic Bridal','free parking','Do you do alterations?','tone and style only','Budget: about £2,000','search_knowledge','congratulate','one to three short sentences','interrupts'])assert.ok(text.includes(part),part);
 assert.ok(HOLDING_LINES.length>=6&&HOLDING_LINES.every(line=>text.includes(line)),'A broad range of holding lines');
 assert.deepEqual(TOOLS.map(t=>t.name),['search_knowledge','conversation_guidance','record_details','booking_options']);
});

test('lookups never offer example conversations as facts, and say plainly when nothing is known',async()=>{
 const script='Bride: I am getting married in November\nConsultant: Lovely!\nBride: first appointment please\nConsultant: Of course';
 assert.equal(looksLikeScript(script),true);assert.equal(looksLikeScript('Aurora gown: lace, sizes 8 to 16, £1,200.'),false);
 const deps:any={search:()=>[{source_title:'Scripts',content:script},{source_title:'Catalogue',content:'Aurora gown: lace, sizes 8 to 16, £1,200.'}],guidance:()=>null,record:()=>{},booking:()=>({method:'callback_request'})};
 const found:any=await runTool('search_knowledge',{query:'Aurora size 14'},deps);
 assert.deepEqual(found.results.map((r:any)=>r.source),['Catalogue']);
 const none:any=await runTool('search_knowledge',{query:'veils'},{...deps,search:()=>[]});
 assert.match(none.note,/do not guess/);
 const saved:any=[];await runTool('record_details',{details:[{detail:'wedding date',value:'October'},{detail:'budget',value:'£2,000'}]},{...deps,record:(e:any)=>saved.push(...e)});
 assert.deepEqual(saved.map((e:any)=>e.concept),['purchase.timeframe','purchase.budget']);
 assert.equal(conceptForDetail('dress size').concept,'custom.dress_size');
});

const done=(...output:any[])=>({type:'response.done',response:{output}});
const message=(text:string)=>({type:'message',role:'assistant',content:[{type:'output_text',text}]});
const call=(name:string,args:any,id='c1')=>({type:'function_call',name,call_id:id,arguments:JSON.stringify(args)});

test('a turn: holding line, lookup, then the answer; the audit flags figures no lookup returned',async()=>{
 const sent:any[]=[],held:string[]=[];
 const responses=[done(message('Bear with me one moment.'),call('search_knowledge',{query:'Aurora size 14'})),done(message('The Aurora comes in sizes 8 to 16, so a 14 is available to try.'))];
 const result=await runTurn({send:e=>sent.push(e),nextDone:async()=>responses.shift(),userText:'Do you have the Aurora in a 14?',onHolding:t=>held.push(t),
  tools:async(name)=>name==='search_knowledge'?{results:[{source:'Catalogue',text:'Aurora gown: lace, sizes 8 to 16.'}]}:{}});
 assert.deepEqual(held,['Bear with me one moment.']);
 assert.equal(result.reply,'The Aurora comes in sizes 8 to 16, so a 14 is available to try.');
 assert.ok(sent.some(e=>e.type==='conversation.item.create'&&e.item.type==='function_call_output'&&e.item.call_id==='c1'));
 assert.equal(auditReply(result.reply,{lookups:result.lookups,visitor:'Do you have the Aurora in a 14?'}).ok,true);
 assert.deepEqual(auditReply('The Aurora is £1,500.',{lookups:result.lookups,visitor:''}).unsupported,['£1500']);
});

test('one Live session per conversation, kept open between messages, history replayed once, never shared',async()=>{
 closeLiveTextSessions();const opened:any[]=[];
 const open=async({instructions}:any)=>{const events:any[]=[],queue:any[]=[];const session:any={sent:events,instructions,send:(e:any)=>{events.push(e);if(e.type==='response.create')queue.push(done(message('Reply '+events.length)));},
  nextDone:async()=>queue.shift(),close(){session.closed=true;},lastUsed:0,busy:Promise.resolve(),closed:false};opened.push(session);return session;};
 const turn=(id:string,text:string,history:any[]=[])=>liveTextTurn({conversationId:id,apiKey:'k',instructions:'i',history,userText:text,tools:async()=>({}),open:open as any});
 await turn('conv-a','Hello',[{role:'visitor',content:'Earlier'},{role:'agent',content:'Earlier reply'}]);
 await turn('conv-a','Second');
 await turn('conv-b','Hello');
 assert.equal(opened.length,2,'Reused within a conversation, separate for another');
 assert.equal(opened[0].sent.filter((e:any)=>e.type==='conversation.item.create'&&e.item.type==='message').length,4,'Two replayed messages and two visitor turns');
 assert.ok(!opened[1].sent.some((e:any)=>JSON.stringify(e).includes('Earlier')),'Nothing from conversation A reaches B');
 assert.equal(openLiveSessions(),2);closeLiveTextSessions();
});

test('Live answers typed chat end to end and the turn is stored; unreachable Live never falls back to another engine',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{
  assert.equal(liveEngineEnabled(),true);assert.equal(liveEngineEnabled({OPENAI_API_KEY:'k',LIVE_ENGINE:'off'}),false);
  const ctx=await fixture();let seen:any=null;
  useLiveTurn(async(args:any)=>{seen=args;args.onHolding('Let me find that for you.');const tool:any=await args.tools('search_knowledge',{query:'garden offices'});
   return {reply:'Yes, we design and install insulated garden offices across Surrey.',calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(tool)],timings:{first_text_ms:300,total_ms:900}};});
  const released:any[]=[];
  const body=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'},{onAnswerReady:(e:any)=>released.push(e)})).json();
  assert.equal(body.answer,'Yes, we design and install insulated garden offices across Surrey.');
  assert.equal(body.grounded,true);assert.equal(ctx.answerPrompts.length,0,'The previous engine wrote nothing');
  assert.equal(released[0]?.holding,true,'The holding line is released first');
  assert.ok(seen.instructions.includes('Synthetic Garden Rooms'));
  const agent=ctx.tables.Message.find((m:any)=>m.role==='agent');assert.equal(agent.turn_trace.engine,'live');
  // Unreachable Live is a retryable provider failure by design: the tries are counted and the waits recorded, not slept.
  let tries=0;const waits:number[]=[];useRetrySleep(async(ms:number)=>{waits.push(ms);});
  useLiveTurn(async()=>{tries++;throw Error('unreachable');});
  const down=await (await ctx.post(ctx.chat,{message:'What sizes do you build?',conversationId:body.conversationId,sessionToken:body.sessionToken})).json();
  // v0.7 provider busy: after the retries the visitor gets the calm line and the enquiry form, not a dead end (provider-retry.ts).
  assert.equal(down.answer,PROVIDER_BUSY_LINE);assert.equal(down.answerStatus,'provider_busy');assert.equal(down.bd?.detailsRequired,true);assert.equal(ctx.answerPrompts.length,0,'No fallback to another engine');
  assert.equal(tries,3);assert.deepEqual(waits,[500,1500],'two retries with the short backoff');
 }finally{useLiveTurn(null);useRetrySleep(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

test('the core knowledge pack is preloaded: key sources first, never example conversations, within budget, and it counts as approved',async()=>{
 const {corePack,buildInstructions:build,auditReply:audit,CORE_BUDGET}=await import('../../server/shared/live-brain.ts');
 const chunks=[{source_id:'a',source_title:'Lookbook',position:0,content:'Our dresses are designed in Halesowen.'},{source_id:'a',source_title:'Lookbook',position:1,content:'Second lookbook page.'},
  {source_id:'f',source_title:'FAQs',position:0,content:'Appointments last two hours and are free.'},{source_id:'f',source_title:'FAQs',position:1,content:'Alterations are priced from £95.'},
  {source_id:'s',source_title:'Scripts',position:0,content:'Bride: married in November\nConsultant: Lovely\nBride: appointment\nConsultant: Yes'}];
 const pack=corePack(chunks);
 assert.ok(pack.indexOf('[FAQs]')<pack.indexOf('[Lookbook]'),'Key sources first');
 assert.ok(pack.includes('from £95')&&pack.includes('designed in Halesowen')&&!pack.includes('Second lookbook page'),'Key sources in full, others by their opening');
 assert.ok(!pack.includes('November'),'Example conversations are never preloaded as facts');
 assert.ok(corePack(Array.from({length:100},(_,i)=>({source_id:'f',source_title:'FAQs',position:i,content:'x'.repeat(800)}))).length<=CORE_BUDGET);
 const text=build({workspace:{business_name:'B'},core:pack});
 assert.ok(text.includes('CORE KNOWLEDGE')&&text.includes('answer straight away with no lookup'));
 assert.equal(audit('Alterations are from £95.',{lookups:[pack]}).ok,true,'A preloaded figure is approved');
});

test('a product catalogue is knowledge, not a script; a short script is still recognised (found testing against OpenAI)',async()=>{
 const {looksLikeScript}=await import('../../server/shared/live-brain.ts');
 assert.equal(looksLikeScript('Aurora: lace fishtail gown, UK sizes 8 to 16, £1,450.\nIsla: satin A-line, UK sizes 6 to 24, £1,150.\nMarnie: tulle ball gown, UK sizes 10 to 30.'),false);
 assert.equal(looksLikeScript('Bride: I am getting married in November\nConsultant: Lovely!\nBride: Great\nConsultant: See you then'),true);
 assert.equal(looksLikeScript('Opening hours: 9 to 5\nAddress: 24 Manor Lane\nParking: free on site'),false,'Heading: value facts are knowledge');
});

// RC2.1 speed (checked typed replies): on a typed Live turn the knowledge index, core pack and enquiry configuration
// are read once at the start of the turn, alongside the earlier checks, instead of one after another. These tests prove
// the reply is unchanged: the lookups Live makes between its rounds read nothing new, answerable questions are still
// answered from the same knowledge, and nothing reaches the visitor before the reply's checks except the holding line.
test('typed Live turn: the index read at the start serves every lookup, and answerable questions are still answered',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 const passage='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey from £9,500 including VAT.';
 let reads=0;
 const search=async()=>{reads++;return {hasSources:true,indexStatus:'reused',search:(query:string)=>/garden|office|price|much/i.test(query)?[{id:'chunk-1',source_id:'source-1',source_title:'Services',content:passage}]:[]};};
 try{
  const ctx=await fixture({modules:{'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:search}}});
  const found:any[]=[];
  useLiveTurn(async(args:any)=>{
   assert.equal(reads,1,'The index was read once, before Live started');
   args.onHolding('Let me find that for you.');
   const first:any=await args.tools('search_knowledge',{query:'garden office price'});
   const second:any=await args.tools('search_knowledge',{query:'how much is a garden office'});
   found.push(first,second);
   return {reply:'A garden office starts from £9,500 including VAT.',calls:[{name:'search_knowledge'},{name:'search_knowledge'}],lookups:[JSON.stringify(first),JSON.stringify(second)],timings:{first_text_ms:300,total_ms:900}};
  });
  const released:any[]=[];
  const body=await (await ctx.post(ctx.chat,{message:'How much is a garden office?'},{onAnswerReady:(e:any)=>released.push(e)})).json();
  assert.equal(reads,1,'No read between Live rounds: both lookups used the index read at the start of the turn');
  assert.ok(found.every(result=>JSON.stringify(result).includes('£9,500')),'Both lookups found the approved passage');
  assert.equal(body.answer,'A garden office starts from £9,500 including VAT.');
  assert.equal(body.answerStatus,'answered');assert.equal(body.grounded,true,'The figure is in the lookups, so the audit passes');
  assert.deepEqual(released.map(e=>e.holding===true),[true],'Only the holding line is released before the checked reply');
  const trace=ctx.tables.Message.find((m:any)=>m.role==='agent').turn_trace;
  assert.equal(trace.engine,'live');assert.equal(trace.audit.ok,true);
  // A later turn in the same conversation reads its history (now alongside the behaviour read) exactly as before.
  let seenHistory:any=null;
  useLiveTurn(async(args:any)=>{seenHistory=args.history;return {reply:'Yes, across Surrey.',calls:[],lookups:[],timings:{first_text_ms:200,total_ms:200}};});
  await (await ctx.post(ctx.chat,{message:'Do you cover Surrey?',conversationId:body.conversationId,sessionToken:body.sessionToken})).json();
  assert.deepEqual(seenHistory.map((m:any)=>[m.role,m.content]),[['visitor','How much is a garden office?'],['agent','A garden office starts from £9,500 including VAT.']]);
  assert.equal(reads,2,'One index read per turn');
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

test('typed Live turn: a reply that fails a check is corrected before it is shown, and a figure no lookup returned is flagged',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{
  const ctx=await fixture();
  useLiveTurn(async(args:any)=>{args.onHolding('Bear with me one moment.');const tool:any=await args.tools('search_knowledge',{query:'garden offices'});
   return {reply:'I have booked your survey for Tuesday. Garden offices start from £7,000.',calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(tool)],timings:{first_text_ms:300,total_ms:900}};});
  const released:any[]=[];
  const body=await (await ctx.post(ctx.chat,{message:'Can you install a garden office?'},{onAnswerReady:(e:any)=>released.push(e)})).json();
  assert.ok(!/booked your survey/i.test(body.answer),'An action the server has not confirmed is never claimed');
  assert.ok(released.every(e=>e.holding===true),'Nothing but the holding line was released before the checks ran');
  const trace=ctx.tables.Message.find((m:any)=>m.role==='agent').turn_trace;
  assert.ok(trace.claim_gate?.length,'The claim gate removed the unconfirmed booking');
  assert.equal(trace.audit.ok,false);assert.deepEqual(trace.audit.unsupported,['£7000']);assert.equal(body.grounded,false);
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

test('typed Live prefetch never runs for voice, rehearsals or warm-ups',async()=>{
 const source=(await import('node:fs')).readFileSync(new URL('../../server/functions/chatWithAgent/entry.ts',import.meta.url),'utf8');
 assert.match(source,/const livePrefetch=liveEngineEnabled\(\)&&!rehearsal&&!warm&&body\.inputMode!=='voice'\?/);
 assert.match(source,/if\(livePrefetch\)\{/,'The Live branch runs exactly when the prefetch ran');
});

test('RC2.1 holding lines: 50 in rotation, none repeated in a conversation, never two in a row with the same first word, and Live told to vary them',()=>{
 assert.equal(ALL_HOLDING_LINES.length,50);assert.equal(new Set(ALL_HOLDING_LINES).size,50,'no duplicates');
 for(const line of ALL_HOLDING_LINES){
  assert.ok(!/\u2014/.test(line),'no em dash: '+line);
  assert.ok(!/\b(team|colleague|someone|staff|manager|person)\b/i.test(line),'never hints that a person is checking: '+line);
  assert.ok(!/£|\d/.test(line),'no figures: '+line);
  assert.ok(!/\b(good question|worth checking|right answer|confirm|before I answer)\b/i.test(line),'neutral, and no promise of an answer: '+line);
 }
 assert.ok(VOICE_HOLDING_LINES.length>=20&&VOICE_HOLDING_LINES.every(line=>line.split(/\s+/).length<8),'voice lines are short enough to say in about a second');
 let seed=1;const random=()=>{seed=(seed*16807)%2147483647;return (seed-1)/2147483646;};
 const used:string[]=[];
 for(let i=0;i<120;i++){const line=nextHoldingLine(used,{random});
  if(used.length){const first=(text:string)=>text.split(/\s+/)[0].replace(/[^A-Za-z']/g,'').toLowerCase();assert.notEqual(first(line),first(used[used.length-1]),'same first word twice running at '+i);}
  if(i<50)assert.ok(!used.includes(line),'repeated before all 50 were used at '+i);
  used.push(line);}
 const text=buildInstructions({workspace:{business_name:'Synthetic Bridal'},guidance:[],examples:[],approved:[],channel:'voice'} as any);
 assert.ok(VOICE_HOLDING_LINES.every(line=>text.includes(line)),'Live is given every voice line');
 assert.match(text,/do not reuse a line you have already said in this conversation/);
});

// RC2.1 H-REL-2: a figure Live gives that no lookup, core pack, earlier reply, approved answer or the visitor's own
// words contain is held in typed chat (LIVE_UNSOURCED_FIGURES=hold, the default): the sentence holding it is replaced by
// the check line before anything is shown, released or saved. flag restores the previous behaviour exactly.
async function figureTurn({reply,holdingText='Let me find that for you.',mode='hold',passage='Synthetic Garden Rooms installs insulated garden offices across Surrey.',message='Can you install a garden office?',workspaceExtra={},before}:{reply:string,holdingText?:string,mode?:string,passage?:string,message?:string,workspaceExtra?:any,before?:{message:string,reply:string}}){
 const saved={key:process.env.OPENAI_API_KEY,mode:process.env.LIVE_UNSOURCED_FIGURES};
 process.env.OPENAI_API_KEY='test-key';if(mode==='unset')delete process.env.LIVE_UNSOURCED_FIGURES;else process.env.LIVE_UNSOURCED_FIGURES=mode;
 try{
  const search=async()=>({hasSources:true,indexStatus:'reused',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Services',content:passage}]});
  const ctx=await fixture({workspaceExtra,modules:{'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:search}}});
  const released:any[]=[];let conv:any={};
  if(before){useLiveTurn(async()=>({reply:before.reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify({results:[{source:'FAQs',text:before.reply}]})],timings:{first_text_ms:100,total_ms:100}}));const b=await (await ctx.post(ctx.chat,{message:before.message})).json();conv={conversationId:b.conversationId,sessionToken:b.sessionToken};}
  useLiveTurn(async(args:any)=>{args.onHolding(holdingText);const tool:any=await args.tools('search_knowledge',{query:'garden office'});
   return {reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(tool)],timings:{first_text_ms:300,total_ms:900}};});
  const body=await (await ctx.post(ctx.chat,{message,...conv},{onAnswerReady:(e:any)=>released.push(e)})).json();
  const agents=ctx.tables.Message.filter((m:any)=>m.role==='agent');const row=agents[agents.length-1];
  return {body,released,row,trace:row.turn_trace,saved:ctx.tables.Message.map((m:any)=>String(m.content||'')).join('\n')};
 }finally{useLiveTurn(null);
  if(saved.key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved.key;
  if(saved.mode===undefined)delete process.env.LIVE_UNSOURCED_FIGURES;else process.env.LIVE_UNSOURCED_FIGURES=saved.mode;}
}

test('H-REL-2 hold (LIVE_UNSOURCED_FIGURES=hold): an invented price never reaches the early answer (onAnswerReady), the visitor or saved history; other sentences are kept',()=>withNonGuidedOrigin(async()=>{
 const {UNSOURCED_FIGURE_LINE,unsourcedFigureMode}=await import('../../server/shared/live-brain.ts');
 assert.equal(unsourcedFigureMode({}),'flag','RC2.1 default: flag (hold is RC2.2)');assert.equal(unsourcedFigureMode({LIVE_UNSOURCED_FIGURES:' HOLD '}),'hold');assert.equal(unsourcedFigureMode({LIVE_UNSOURCED_FIGURES:'nonsense'}),'flag');
 const t=await figureTurn({reply:'Yes, we install insulated garden offices across Surrey. A garden office costs £7,000. We handle the whole build.',holdingText:'One moment, our offices start at £6,500.'});
 assert.equal(t.body.answer,'Yes, we install insulated garden offices across Surrey. We handle the whole build. '+UNSOURCED_FIGURE_LINE);
 assert.ok(!/7,?000|6,?500/.test(t.saved),'Neither invented figure is in saved history');
 assert.ok(t.released.every((e:any)=>!/\d/.test(String(e.text)+String(e.answer))),'The early-answer path never carried an invented figure');
 assert.equal(t.released.length,1);assert.equal(t.released[0].holding,true);
 assert.equal(t.trace.figures_held,1);assert.deepEqual(t.trace.figures_held_text,['A garden office costs £7,000.']);
 assert.equal(t.trace.audit.ok,false,'The audit is recorded unchanged');assert.equal(t.body.grounded,false);
 // A reply whose only sentence holds the figure becomes the check line alone.
 const only=await figureTurn({reply:'It costs £7,000.'});
 assert.equal(only.body.answer,UNSOURCED_FIGURE_LINE);
}));

test('H-REL-2 hold: a supported figure is never removed (lookup, core pack, earlier reply, approved answer, the visitor\'s budget), and a reply with no figure is unchanged',()=>withNonGuidedOrigin(async()=>{
 const lookup=await figureTurn({reply:'A garden office starts from £9,500 including VAT.',passage:'Garden offices start from £9,500 including VAT.'});
 assert.equal(lookup.body.answer,'A garden office starts from £9,500 including VAT.');assert.equal(lookup.trace.figures_held,undefined);
 const approved=await figureTurn({reply:'Delivery is £150 anywhere in Surrey.',workspaceExtra:{instant_replies:[{status:'confirmed',question:'What does delivery cost?',answer:'Delivery is £150 anywhere in Surrey.'}]}});
 assert.equal(approved.body.answer,'Delivery is £150 anywhere in Surrey.');
 const budget=await figureTurn({message:'My budget is £12,000, is that enough for a garden office?',reply:'Thanks, a budget of £12,000 gives you plenty of options.'});
 assert.equal(budget.body.answer,'Thanks, a budget of £12,000 gives you plenty of options.');
 const earlier=await figureTurn({before:{message:'How long does an install take?',reply:'Installs usually take 10 days.'},message:'Remind me how long it takes?',reply:'Installs usually take 10 days.'});
 assert.equal(earlier.body.answer,'Installs usually take 10 days.');
 const plain=await figureTurn({reply:'Yes, we install insulated garden offices across Surrey.'});
 assert.equal(plain.body.answer,'Yes, we install insulated garden offices across Surrey.');assert.equal(plain.trace.figures_held,undefined);
 // The core pack counts as approved: checked through the same audit the turn uses.
 const {holdUnsupportedFigures}=await import('../../server/shared/live-brain.ts');
 const core='[FAQs]\nAlterations are priced from £95.';
 const audit=auditReply('Alterations are priced from £95.',{lookups:[core],visitor:'',approved:[]});
 assert.equal(audit.ok,true);assert.equal(holdUnsupportedFigures('Alterations are priced from £95.',audit.unsupported).held,0);
 assert.equal(holdUnsupportedFigures('It is £9.50 each. Fine.',['£9.50']).text.startsWith('Fine.'),true,'A decimal figure does not split its sentence');
}));

test('H-REL-2 flag (the RC2.1 default, switch unset): today\'s behaviour exactly (the reply is shown as written, only flagged)',()=>withNonGuidedOrigin(async()=>{
 const reply='Yes, we install insulated garden offices across Surrey. A garden office costs £7,000.';
 const t=await figureTurn({reply,mode:'unset',holdingText:'One moment, our offices start at £6,500.'});
 assert.equal(t.body.answer,reply);assert.equal(t.released[0].text,'One moment, our offices start at £6,500.');
 assert.equal(t.trace.figures_held,undefined);assert.equal(t.trace.audit.ok,false);assert.deepEqual(t.trace.audit.unsupported,['£7000']);assert.equal(t.body.grounded,false);
}));

test('H-REL-2 on the evaluation set: no approved figure is ever held, and every invented figure is',async()=>{
 const {FACTS}=await import('../../scripts/build-journeys.mjs');
 const {holdUnsupportedFigures}=await import('../../server/shared/live-brain.ts');
 const fs=await import('node:fs');
 const cases=['model-cases.json','lean-prompt-cases.json'].flatMap(name=>JSON.parse(fs.readFileSync(new URL('../../evaluation/'+name,import.meta.url),'utf8')).cases);
 const lookups=[JSON.stringify({results:(FACTS as string[]).map(text=>({source:'Approved',text}))})];
 let kept=0,held=0,invented=0;
 // Every approved fact, said back as a reply, keeps every figure.
 for(const fact of FACTS as string[]){const audit=auditReply(fact,{lookups,visitor:'',approved:[]});const result=holdUnsupportedFigures(fact,audit.unsupported);assert.equal(result.text,fact,'Approved fact held: '+fact);kept++;}
 // Each case's required figures, in a reply built from the facts that hold them, are kept.
 for(const item of cases)for(const figure of (item.must_include||[]).filter((f:string)=>/\d/.test(f))){
  const fact=(FACTS as string[]).find(text=>text.includes(figure));if(!fact)continue;
  const audit=auditReply(fact,{lookups,visitor:item.question,approved:[]});assert.equal(holdUnsupportedFigures(fact,audit.unsupported).held,0,item.id+' '+figure);kept++;
 }
 // A figure no fact holds is held.
 for(const item of cases)for(const figure of (item.must_not_include||[]).filter((f:string)=>/\d/.test(f))){
  if((FACTS as string[]).some(text=>text.includes(figure)))continue;// another product's real price: a product check, not this one
  invented++;const reply='It is '+figure+'.';const audit=auditReply(reply,{lookups,visitor:item.question,approved:[]});
  if(holdUnsupportedFigures(reply,audit.unsupported).held)held++;
 }
 console.log(`H-REL-2 evaluation set: ${kept} approved figure replies kept, 0 held; ${held} of ${invented} invented figures held`);
 assert.equal(held,invented);assert.ok(kept>10&&invented>0);
});

// The auditor's 12 probes (08/12/2026), run on hold. Hold wrongly cuts 7 correct answers and lets a price confirmed from
// the visitor's own question through, which is why flag is the RC2.1 default; 4 are handled correctly. Each line
// records today's behaviour as a known RC2.2 case, pending a shared figure normaliser, so RC2.2 can turn it into a pass.
test('H-REL-2 auditor probes: today\'s hold behaviour recorded as known RC2.2 cases (the reason flag is the RC2.1 default)',async()=>{
 const {holdUnsupportedFigures,unsourcedFigureMode}=await import('../../server/shared/live-brain.ts');
 assert.equal(unsourcedFigureMode({}),'flag');
 const cut=(reply:string,source:string,visitor='')=>holdUnsupportedFigures(reply,auditReply(reply,{lookups:[source],visitor,approved:[]}).unsupported).held>0;
 const falseCuts=[['Fittings start at 9:30 on Saturdays.','We open at 9.30am on Saturdays.'],['We open at 9.30am.','Doors open 9:30.'],['The gown is £1200.','The gown is £1,200.00.'],
  ['We are open 7 days a week.','Open every day.'],['You can bring up to 3 guests.','You may bring three guests.'],['Appointments last 90 minutes.','Appointments last an hour and a half.'],['Book 2 weeks ahead.','Please book a fortnight ahead.']];
 for(const [reply,source] of falseCuts)assert.equal(cut(reply,source),true,'RC2.2 known false cut: '+reply);
 assert.equal(cut('Yes, that one is £500.','The Ava gown is £1,200.','Is the Ava gown £500?'),false,'RC2.2 known miss: a price confirmed from the visitor\'s own question');
 const correct:[string,string,boolean][]=[['The gown is £1,200.','The gown is £1,200.',false],['Alterations start at £95.','Alterations start at £95.',false],['A garden office costs £7,000.','Garden offices start from £9,500.',true],['We open at 10am.','We open at 9.30am.',true]];
 for(const [reply,source,expected] of correct)assert.equal(cut(reply,source),expected,'Handled correctly: '+reply);
 assert.equal(falseCuts.length+1+correct.length,12);
});
