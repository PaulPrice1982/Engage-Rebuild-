// RC2.1 speed: a synthetic, repeatable timing of the server's part of a Live voice turn that needs a knowledge lookup.
// It runs the real Live voice brain (server/runtime/live-brain-voice.ts) against a simulated OpenAI Realtime side
// connection with stated delays for OpenAI (tool call, end of response, visitor transcript), the database (saving the
// visitor's words, the knowledge revision read) and the knowledge index. It reports the time from Live's response.done
// (the lookup request) to the server sending response.create (Live may answer), which is the only part of the voice
// path the server holds up; the rest is OpenAI and the visitor's network. Synthetic data only; no network, no key.
//
//   node --import tsx scripts/measure-live-voice.ts [--runs 200] [--seed 7]
//
// "before" runs the brain without prefetch (the 6ca4297 behaviour: transcript wait, then save, then lookup, in turn);
// "after" passes prefetch and the lookup memo, as server/runtime/live-voice.ts does with LIVE_VOICE_PREFETCH on.
import {createLiveVoiceBrain,createLookupMemo} from '../server/runtime/live-brain-voice.ts';
import {runTool} from '../server/shared/live-brain.ts';

const args=process.argv.slice(2),option=(name:string,fallback:string)=>{const i=args.indexOf(name);return i>=0?args[i+1]:fallback;};
const runs=Number(option('--runs','200'));let seed=Number(option('--seed','7'));
const rand=()=>{seed=(seed*1103515245+12345)%2147483648;return seed/2147483648;};
const between=(lo:number,hi:number)=>lo+(hi-lo)*rand();
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

// Delays in milliseconds, each drawn uniformly from its range per turn. OpenAI ranges are assumptions to be replaced by
// the Dev measurement (docs/VOICE-MANUAL-TEST.md); database ranges are typical Azure SQL single-row reads and writes.
export const SCENARIO={
 toolCallMs:[250,500],        // end of speech to Live's lookup arguments being complete (function_call_arguments.done)
 holdingLineMs:[300,700],     // further time until response.done when Live also says a holding line before the lookup
 transcriptMs:[300,1100],     // end of speech to the visitor's transcript (gpt-4o-mini-transcribe), from OpenAI
 saveVisitorMs:[25,90],       // Message.create for the visitor's words
 revisionReadMs:[8,30],       // knowledge revision read before each search (knowledge-search.ts cache check)
 searchCpuMs:[2,8],           // in-memory search over the cached index
 coldIndexMs:[250,600],       // first lookup of a call when the index is not yet loaded (sources and chunks read, built)
};
const pick=(range:number[])=>between(range[0],range[1]);

async function turn({prefetch,cold,holding}:{prefetch:boolean,cold:boolean,holding:boolean}){
 let indexReady=!cold;let indexLoad:Promise<void>|null=null;
 const loadIndex=()=>indexLoad||=sleep(pick(SCENARIO.coldIndexMs)).then(()=>{indexReady=true;});
 // The call opened a little earlier: with prefetch on, the index is being loaded from the moment the call opened.
 if(prefetch&&cold)void loadIndex();
 const rawSearch=async(query:string,limit:number)=>{if(!indexReady)await loadIndex();await sleep(pick(SCENARIO.revisionReadMs)+pick(SCENARIO.searchCpuMs));return [{source_title:'Services',content:'Synthetic answer for '+query}].slice(0,limit);};
 const search=prefetch?createLookupMemo(rawSearch):rawSearch;
 let doneAt=0,createAt=0,heardAt=0;
 const brain=createLiveVoiceBrain({
  send:(event:any)=>{if(event.type==='response.create'&&!createAt)createAt=performance.now();},
  tools:(name:string,a:any)=>runTool(name,a,{search,guidance:()=>null,record:()=>null,booking:()=>null}),
  saveVisitor:async()=>{await sleep(pick(SCENARIO.saveVisitorMs));return {id:'m1'};},
  saveAgent:async()=>({}),onTurn:()=>{},
  ...(prefetch?{prefetch:(name:string,a:any)=>{void runTool(name,a,{search,guidance:()=>null,record:()=>null,booking:()=>null}).catch(()=>{});}}:{}),
 });
 const call={type:'function_call',name:'search_knowledge',call_id:'c1',arguments:'{"query":"How long does installation take"}'};
 const toolAt=pick(SCENARIO.toolCallMs),endAt=toolAt+(holding?pick(SCENARIO.holdingLineMs):40),transcriptAt=pick(SCENARIO.transcriptMs);
 const start=performance.now();
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'input_audio_buffer.committed'});
 const events=[
  {at:transcriptAt,event:{type:'conversation.item.input_audio_transcription.completed',transcript:'How long does installation take?'}},
  {at:toolAt,event:{type:'response.function_call_arguments.done',name:call.name,call_id:call.call_id,arguments:call.arguments}},
  {at:endAt,event:{type:'response.done',response:{status:'completed',output:[...(holding?[{type:'message',content:[{transcript:'Let me just check that for you.'}]}]:[]),call]}},done:true},
 ];
 const handled=events.map(item=>sleep(item.at).then(()=>{const t=performance.now();if(item.done)doneAt=t;if(item.event.type.endsWith('transcription.completed'))heardAt=t;return brain.handle(item.event);}));
 await Promise.all(handled);
 brain.close();
 // own: the server's own time, from the later of the lookup request and the visitor's transcript (both from OpenAI).
 return {server:createAt-doneAt,own:createAt-Math.max(doneAt,heardAt),fromSpeechEnd:createAt-start};
}

const pct=(values:number[],p:number)=>{const s=[...values].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.max(0,Math.ceil(p/100*s.length)-1))];};
async function series(label:string,options:{cold:boolean,holding:boolean}){
 const out:any={label};
 for(const prefetch of [false,true]){
  const server:number[]=[],own:number[]=[],total:number[]=[];
  // Turns are independent (each has its own brain and clock), so they run 25 at a time.
  for(let i=0;i<runs;i+=25){const batch=await Promise.all(Array.from({length:Math.min(25,runs-i)},()=>turn({...options,prefetch})));for(const r of batch){server.push(r.server);own.push(r.own);total.push(r.fromSpeechEnd);}}
  out[prefetch?'after':'before']={own_p50:Math.round(pct(own,50)),own_p95:Math.round(pct(own,95)),server_p50:Math.round(pct(server,50)),server_p95:Math.round(pct(server,95)),to_answer_request_p95:Math.round(pct(total,95))};
 }
 return out;
}

const rows=[];
for(const [label,options] of [['Warm index, no holding line',{cold:false,holding:false}],['Warm index, holding line first',{cold:false,holding:true}],['First lookup of the call (cold index), no holding line',{cold:true,holding:false}]] as const)rows.push(await series(label,options));
console.log(JSON.stringify({runs,scenario:SCENARIO,node:process.version,rows},null,1));
