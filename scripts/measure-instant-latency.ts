// RC2.1 speed: server time of the instant path (a reply served from a pre-answered question), measured on the real
// chat handler with the in-memory store and a stub model (tests/server/helpers/chat-fixture.ts). It times, per turn,
// the moment the reply is released to the widget or voice layer (onAnswerReady, what the visitor sees or hears first)
// and the whole request. Database and network time are NOT included: the in-memory store answers at once, so on a real
// host add the evidence reads (two queries and the adopted-guidance query, issued together) and the network.
//   node --import tsx scripts/measure-instant-latency.ts [runs]
// Synthetic data only.
import {fixture,withNonGuidedOrigin} from '../tests/server/helpers/chat-fixture.ts';
import {memoryAnswerStore,answerCacheIdle,readEvidence} from '../server/shared/answer-cache.ts';
import {warmCandidates} from '../server/shared/instant-match.ts';
import {collectWarmQuestions} from '../server/shared/answer-warm.ts';
import {BRIDAL_PHRASES} from './measure-instant-hits.ts';

const runs=Math.max(10,Number(process.argv[2])||200);
// Exact: the pre-answered wording. Near: a reworded question that the matcher maps to one (both before and after RC2.1).
const EXACT=['Do you do alterations?','What are your opening hours?','Do you sell veils?','Is there parking?'];
const NEAR=['do you offer alterations','how do i cancel my booking','Where are you located?','Is there a fee for an appointment?'];

const p=(values:number[],q:number)=>{const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.ceil(q*sorted.length)-1)];};
const round=(n:number)=>Math.round(n*10)/10;

await withNonGuidedOrigin(async()=>{
 const web={nodes:[{id:'n1',phrases:BRIDAL_PHRASES}],routes:[]};
 const ctx=await fixture({configExtra:{conversation_web:web}}),store=memoryAnswerStore();
 // Warm every pre-answered question on both channels, as publishing does.
 for(const question of BRIDAL_PHRASES)for(const inputMode of ['text','voice'])await (await ctx.post(ctx.chat,{message:question,inputMode},{answerCache:store,warm:true})).json();
 await answerCacheIdle();
 // The fixture loads the handler from a data: URL, where its lazy import of answer-warm.ts cannot resolve, so the
 // pre-answered list is loaded here into the same per-process cache the handler reads (warmCandidates).
 const workspace=ctx.tables.Workspace[0],evidence=await readEvidence(ctx.service,workspace.id);
 await warmCandidates(workspace.id,evidence.fingerprint,()=>collectWarmQuestions(ctx.service,workspace));
 const results:Record<string,{ready:number[],total:number[],delivery:Record<string,number>}>={};
 for(const [label,list] of [['exact',EXACT],['near',NEAR]] as const)for(const inputMode of ['text','voice']){
  const row=results[label+'/'+inputMode]={ready:[],total:[],delivery:{}};
  for(let i=0;i<runs+20;i++){
   const message=list[i%list.length];let readyAt=0;const started=performance.now();
   const response=await ctx.post(ctx.chat,{message,inputMode},{answerCache:store,onAnswerReady:()=>{readyAt||=performance.now();}});
   await response.json();const total=performance.now()-started;await answerCacheIdle();
   if(i<20)continue;// warm-up runs (module loading, JIT)
   const trace=ctx.tables.Message.filter((m:any)=>m.role==='agent'&&m.turn_trace).at(-1)?.turn_trace;
   row.delivery[trace?.delivery||'none']=(row.delivery[trace?.delivery||'none']||0)+1;
   row.ready.push(readyAt?readyAt-started:total);row.total.push(total);
  }
 }
 for(const [name,row] of Object.entries(results))console.log(JSON.stringify({path:name,runs:row.ready.length,delivery:row.delivery,readyP50:round(p(row.ready,0.5)),readyP95:round(p(row.ready,0.95)),totalP50:round(p(row.total,0.5)),totalP95:round(p(row.total,0.95))}));
});
