// RC2.1 speed: critical path of a typed new question on the Live engine (the engine every typed turn uses when an
// OpenAI key is set). Runs the real chat handler on the in-memory store from the tests, with:
//  - every database call delayed by DB_MS (default 6 ms), standing in for a SQL Server round trip;
//  - the knowledge search delayed by one database call per use (the revision read a warm index still makes);
//  - Live simulated as two model rounds: FIRST_MS to the holding line and search call, then ANSWER_MS to the reply,
//    each with +/-20% jitter from a fixed seed (the provider stub's defaults: 450 ms and 650 ms).
// Prints the median and p95 of the server time to a completed turn, the Live time and the time outside Live, and how
// many database calls ran before Live started and between its two rounds. No network, no key, synthetic data only.
// Usage: node --import tsx scripts/bench-typed-path.ts [runs]
import {fixture,withNonGuidedOrigin} from '../tests/server/helpers/chat-fixture.ts';
import {useLiveTurn} from '../server/shared/live-chat.ts';
import {clearLiveCore} from '../server/shared/live-core.ts';

const RUNS=Number(process.argv[2]||40),DB_MS=Number(process.env.DB_MS||6),FIRST_MS=Number(process.env.FIRST_MS||450),ANSWER_MS=Number(process.env.ANSWER_MS||650);
let seed=42;const random=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
const jitter=(ms:number)=>Math.round(ms*(0.8+0.4*random()));
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const pct=(values:number[],p:number)=>{const s=[...values].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.max(0,Math.ceil(p/100*s.length)-1))];};

let dbCalls=0;
function slowDatabase(service:any){
 const base=service.entities;
 service.entities=new Proxy({},{get(_t,name:string){const entity=base[name];return new Proxy(entity,{get(target,method:string){const fn=target[method];
  return typeof fn==='function'?async(...args:any[])=>{dbCalls++;if(process.env.TRACE_DB)console.log("db",name+"."+method,Math.round(performance.now()));await wait(DB_MS);return fn(...args);}:fn;}});}});
}

await withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='bench-placeholder';
 const search=async()=>{dbCalls++;await wait(DB_MS);return {hasSources:true,indexStatus:'reused',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Services',content:'Synthetic Garden Rooms designs and installs insulated garden offices across Surrey from £9,500 including VAT.'}]};};
 const ctx:any=await fixture({modules:{'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:search}}});
 slowDatabase(ctx.service);
 let mark:any={};
 useLiveTurn(async(args:any)=>{
  mark.liveStart=performance.now();mark.dbBeforeLive=dbCalls;
  await wait(jitter(FIRST_MS));
  args.onHolding('Let me find that for you.');
  const before=dbCalls,started=performance.now();
  const found:any=await args.tools('search_knowledge',{query:'garden office price'});
  mark.toolMs=performance.now()-started;mark.dbInTool=dbCalls-before;
  await wait(jitter(ANSWER_MS));
  mark.liveEnd=performance.now();
  return {reply:'A garden office starts from £9,500 including VAT.',calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:FIRST_MS,total_ms:Math.round(mark.liveEnd-mark.liveStart)}};
 });
 const rows:any[]=[];
 try{
  for(let i=0;i<RUNS+3;i++){
   if(i%10===0)clearLiveCore();// a cold core pack now and then, as after its two-minute cache expires
   const first=await (await ctx.post(ctx.chat,{message:'Hello there'})).json();
   mark={};dbCalls=0;
   const started=performance.now();
   const response=await ctx.post(ctx.chat,{message:'How much is a garden office?',conversationId:first.conversationId,sessionToken:first.sessionToken});
   const ended=performance.now();await response.json();
   if(i<3)continue;// warm-up
   const live=mark.liveEnd-mark.liveStart;
   rows.push({total:ended-started,beforeLive:mark.liveStart-started,live,afterLive:ended-mark.liveEnd,outside:ended-started-live,tool:mark.toolMs,dbBeforeLive:mark.dbBeforeLive,dbInTool:mark.dbInTool,dbAll:dbCalls});
  }
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
 const col=(key:string)=>rows.map(r=>r[key]);
 const line=(label:string,key:string)=>console.log(label.padEnd(34)+'median '+String(Math.round(pct(col(key),50))).padStart(5)+' ms   p95 '+String(Math.round(pct(col(key),95))).padStart(5)+' ms');
 console.log(`Typed new question with a price, Live engine: ${rows.length} runs, DB ${DB_MS} ms per call, Live rounds ${FIRST_MS} + ${ANSWER_MS} ms (+/-20%)`);
 line('Server time to completed turn','total');line('  before Live starts','beforeLive');line('  Live (two model rounds + lookup)','live');line('    lookup between the rounds','tool');line('  after Live (checks and saves)','afterLive');line('Time outside Live','outside');
 console.log('Database calls before Live: median '+pct(col('dbBeforeLive'),50)+'; inside the lookup: '+pct(col('dbInTool'),50)+'; whole turn: '+pct(col('dbAll'),50));
});
