// Fast first words: a synthetic, repeatable timing of the chat answer path. It runs the real chatWithAgent handler on
// the in-memory test service with fixed, simulated delays for each database call and each model call, and reports
// when a grounded answer is released to the voice layer (the first useful words) and when the whole reply returns.
// It measures the code path, not a live system: no provider, network or SQL Server time is included.
//
//   node --import tsx scripts/measure-first-words.ts [--entry <path to a chatWithAgent entry.ts>] [--runs 20]
//
// --entry lets an earlier version of the handler (for example one written out with git show) be timed the same way.
// Synthetic data only.
import {memoryService} from '../tests/server/helpers/memory-service.ts';
import {loadSource} from '../tests/server/helpers/load-source.ts';
import * as bd from '../server/shared/bd.ts';
import * as platformGuardrails from '../server/shared/platform-guardrails.mjs';
import * as guardrails from '../server/shared/guardrails.ts';
import {memoryAnswerStore,answerCacheIdle} from '../server/shared/answer-cache.ts';

const DELAYS={database:10,answer:1200,verification:300,extraction:900,followUp:600};
const args=process.argv.slice(2),option=(name:string,fallback:string)=>{const index=args.indexOf(name);return index>=0?args[index+1]:fallback;};
const entry=option('--entry','server/functions/chatWithAgent/entry.ts'),runs=Number(option('--runs','20'));
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const PASSAGE='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey.';

async function setup(){
 const workspace={id:'ws-measure',owner_email:'owner@example.invalid',status:'active',business_name:'Synthetic Garden Rooms',embed_key:'measure-key',access_mode:'public',access_version:'1'};
 const questions=bd.defaultBank().map(q=>bd.rowFor(workspace,q,1,'published','owner@example.invalid'));
 const {service:raw,tables}=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'cfg-1',workspace_id:workspace.id,version:1,status:'published',goal:'qualify_and_book',booking_mode:'callback_request'}],
  BDQuestion:questions.map((q,i)=>({id:'q-'+i,...q})),KnowledgeSource:[{id:'source-1',workspace_id:workspace.id,title:'Services',approved:true,status:'ready',approved_at:'2026-11-30T09:00:00.000Z'}]});
 // Every database call waits DELAYS.database.
 const entities=new Proxy({},{get:(_t,name:string)=>{const table=raw.entities[name];return new Proxy(table,{get:(t,method:string)=>typeof t[method]==='function'?async(...a:any[])=>{await sleep(DELAYS.database);return t[method](...a);}:t[method]});}});
 const service={entities};
 const generateEvidence=async(_s:any,_w:any,request:any)=>{
  const properties=request.response_json_schema?.properties||{};
  if(properties.domain){await sleep(DELAYS.answer);return {domain:'related',service_excerpt_id:'E1',supported:true,evidence:[{excerpt_id:'E1'}],draft_answer:'We design and install insulated garden offices.',request_understood:true,needs_clarification:false};}
  if(properties.intent){await sleep(DELAYS.extraction);return {intent:'need_stated',answers:[]};}
  if(properties.question){await sleep(DELAYS.followUp);return {question:'What would you mainly like the garden room for?'};}
  return null;
 };
 const client={asServiceRole:service,auth:{me:async()=>null}};
 const {default:chat}=await loadSource(entry,{
  '../../runtime/client.ts':{createClientFromRequest:()=>client},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({error:'not staff'}),findWorkspaceByKey:async()=>structuredClone(workspace)},
  '../../shared/guardrails.ts':{...guardrails,widgetAccess:async()=>true},
  '../../shared/callback-config.ts':{callbackSnapshot:async()=>({})},'../../shared/pilot.ts':{requestUser:async()=>null},
  '../../shared/knowledge.ts':{alternateKnowledgeQuery:()=>'',customerEvidencePassages:()=>[{excerpt_id:'E1',chunk_id:'chunk-1',quote:PASSAGE}]},
  '../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>{await sleep(DELAYS.database);return {hasSources:true,indexStatus:'reused',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Services',content:PASSAGE}]};}},
  '../../shared/ai.ts':{generateEvidence},
  '../../shared/response-quality.ts':{...(await import('../server/shared/response-quality.ts')),renderApprovedReply:async()=>{await sleep(DELAYS.verification);return {method:'paraphrase',answer:'Yes, we design and install insulated garden offices.'};}},
  '../../shared/platform-guardrails.mjs':{platformGuardrails:{active:async()=>platformGuardrails.DEFAULT_GUARDRAILS}},
 });
 // The handler allows 20 visitor messages a minute; age earlier messages so repeated runs are not rate limited.
 const age=()=>{for(const row of tables.Message||[])row.created_date=new Date(Date.parse(row.created_date)-120_000).toISOString();};
 return {chat,workspace,age};
}

async function turn(chat:any,options:any,age:()=>void){
 const started=performance.now();let released:number|null=null;
 const response=await chat(new Request('https://api.example.invalid/api/functions/chatWithAgent',{method:'POST',headers:{'content-type':'application/json'},
  body:JSON.stringify({key:'measure-key',hostOrigin:'https://synthetic.example.invalid',message:'Do you install garden offices?',inputMode:'voice'})}),{...options,onAnswerReady:()=>{released??=performance.now()-started;}});
 const total=performance.now()-started;const data=await response.json();await answerCacheIdle();age();
 if(response.status!==200||data.grounded!==true)throw Error('Measurement turn failed with status '+response.status+'.');
 return {released,total};
}
const median=(values:number[])=>{const sorted=[...values].sort((a,b)=>a-b);return sorted.length?Math.round(sorted[Math.floor((sorted.length-1)/2)]):null;};

const previous=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage.example.invalid';
try{
 const {chat,age}=await setup();
 const series=()=>({released:[] as number[],total:[] as number[]}),add=(into:any,result:any)=>{if(result.released!==null)into.released.push(result.released);into.total.push(result.total);};
 const off=series(),miss=series(),hit=series();
 for(let i=0;i<runs;i++){
  add(off,await turn(chat,{},age));
  const store=memoryAnswerStore();
  add(miss,await turn(chat,{answerCache:store},age));
  add(hit,await turn(chat,{answerCache:store},age));
 }
 const report=(item:any)=>({first_words_median_ms:median(item.released),reply_median_ms:median(item.total)});
 // An entry without an answer cache ignores the answerCache option, so its 'cache_hit' row is a generated answer too.
 console.log(JSON.stringify({entry,runs,delays_ms:DELAYS,cache_off:report(off),cache_miss:report(miss),cache_hit:report(hit)},null,1));
}finally{if(previous===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=previous;}
