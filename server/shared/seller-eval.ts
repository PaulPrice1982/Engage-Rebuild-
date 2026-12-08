// v0.7 "Your best seller": how close the assistant is to the business's best salesperson.
//
// Held-out seller turns (conversations kept out of the profile when it was built) give real visitor messages and the
// seller's own reply. The assistant answers the same visitor messages twice, Before (no seller style) and After (the
// compiled seller block in its instructions), and each reply is scored on:
//  - style match: sentence length, questions per reply, answering before asking, greeting on a first reply, and none
//    of the phrases the seller avoids;
//  - no facts invented: every figure or price in the reply must come from approved knowledge or the visitor (the same
//    audit Live replies get, live-brain.ts auditReply);
//  - no repeated questions: it never asks again about something already asked or answered in the conversation;
//  - speed: time to the first reply text against the Phase 1 targets in docs/CRITICAL_PATH.md (median 1 second, 95th
//    percentile 2.5 seconds), plus the time and characters the seller block adds to building the instructions.
//
// Two engines. 'simulated' (CI and any environment without an OpenAI key): a deterministic style simulator in place of
// the model, answering from the same knowledge lookups through the provider-stub path. It proves the block reaches the
// instructions and can be followed, and measures Engage's own overhead; it is NOT a measure of model quality and is
// always labelled as simulated. 'live' (scripts/seller-eval.mjs, or Measure with ChatGPT Live on the page when a key is
// configured): the real ChatGPT Live typed-chat turn with the same instructions the website uses.
import {buildInstructions,auditReply} from './live-brain.ts';
import {SELLER_BLOCK_START,SELLER_BLOCK_END} from './seller-style.ts';
import {compileSellerBlock,sentences,questionCount,isQuestion,ASK_TOPICS,type Trait} from './seller-profile.ts';
import {percentile} from './responsiveness.ts';

// docs/CRITICAL_PATH.md, Phase 1: p95 simple-answer onset 2.5 seconds or less, median 1 second where feasible.
export const SPEED_TARGETS={median_ms:1000,p95_ms:2500};
export type EvalCase={visitor:string,seller:string,history:{role:'visitor'|'agent',content:string}[],first:boolean};
const words=(text:string)=>(String(text||'').match(/[A-Za-z'’\[\]]+/g)||[]).length;
const pct=(n:number,d:number)=>d?Math.round(n/d*100):null;
const median=(values:number[])=>values.length?percentile(values,50):null;

// What the published profile asks for, read back from the traits (the same numbers the summaries were written from).
export function profileTargets(traits:Trait[]){
 const get=(key:string)=>traits.find(t=>t.key===key&&t.enabled);
 const length=get('sentence_length')?.data||{},questions=get('questions')?.data||{};
 const greeting=get('greeting')?.summary.match(/"([^"]+)"/)?.[1]||'';
 return {words_per_sentence:Number(length.words_per_sentence)||0,sentences_per_reply:Number(length.sentences_per_reply)||0,most_questions:Number(questions.most)||0,order:questions.order||[],
  answer_first:get('answer_first')?/first, then/.test(get('answer_first')!.summary):null,greeting,avoided:get('phrases_avoided')?.items||[]};
}

// A first reply that opens warmly (a greeting, congratulations or thanks) before anything else.
export const WARM_OPENER=/^(?:hi|hello|hey|good (?:morning|afternoon|evening)|oh|ah|aw|congratulations|thank|thanks|lovely|how (?:exciting|lovely|wonderful)|welcome|what a|that'?s (?:amazing|lovely|wonderful|great))\b/i;
const topicOf=(question:string)=>ASK_TOPICS.find(([,,pattern])=>pattern.test(question))?.[0]||'';
// Scores one reply. Each style check that applies counts once; null means it does not apply to this reply.
export function scoreReply(reply:string,{target,testCase,knowledge=''}:{target:ReturnType<typeof profileTargets>,testCase:EvalCase,knowledge?:string}){
 const said=sentences(reply),questions=questionCount(reply);
 const perSentence=said.length?said.reduce((n,s)=>n+words(s),0)/said.length:0;
 const style:Record<string,boolean|null>={
  sentence_length:target.words_per_sentence?perSentence>0&&Math.abs(perSentence-target.words_per_sentence)<=Math.max(4,target.words_per_sentence*0.4):null,
  questions:target.most_questions?questions<=target.most_questions:null,
  answer_first:target.answer_first===true&&isQuestion(testCase.visitor)?!!said[0]&&!/\?\s*$/.test(said[0]):null,
  greeting:target.greeting&&testCase.first?WARM_OPENER.test(said[0]||''):null,
  avoided:target.avoided.length?!target.avoided.some(phrase=>reply.toLowerCase().includes(phrase.toLowerCase().replace(/[!.]$/,''))):null,
 };
 const audit=auditReply(reply,{lookups:[knowledge],visitor:[testCase.visitor,...testCase.history.filter(m=>m.role==='visitor').map(m=>m.content)].join('\n')});
 const askedBefore=new Set(testCase.history.filter(m=>m.role==='agent').flatMap(m=>sentences(m.content).filter(s=>/\?\s*$/.test(s)).map(topicOf)).filter(Boolean));
 const repeated=said.filter(s=>/\?\s*$/.test(s)).map(topicOf).filter(topic=>topic&&askedBefore.has(topic));
 return {style,facts:{ok:audit.ok,unsupported:audit.unsupported},repeats:{ok:repeated.length===0,repeated}};
}

function summarise(scored:any[],timings:number[]){
 const checks=scored.flatMap(s=>Object.values(s.style).filter(v=>v!==null)) as boolean[];
 const byCheck:Record<string,number|null>={};
 for(const key of ['sentence_length','questions','answer_first','greeting','avoided']){const applied=scored.map(s=>s.style[key]).filter(v=>v!==null);byCheck[key]=pct(applied.filter(Boolean).length,applied.length);}
 const med=median(timings),p95=timings.length?percentile(timings,95):null;
 return {style:pct(checks.filter(Boolean).length,checks.length),style_checks:byCheck,facts:pct(scored.filter(s=>s.facts.ok).length,scored.length),
  repeats:pct(scored.filter(s=>s.repeats.ok).length,scored.length),
  speed:{median_ms:med,p95_ms:p95,within_target:med!==null&&p95!==null&&med<=SPEED_TARGETS.median_ms&&p95<=SPEED_TARGETS.p95_ms,samples:timings.length},
  unsupported:[...new Set(scored.flatMap(s=>s.facts.unsupported))].slice(0,10)};
}

// Simple word-overlap search over approved knowledge passages, for evaluation only.
export function knowledgeSearch(passages:{title:string,text:string}[]){
 const terms=(text:string)=>new Set(String(text||'').toLowerCase().match(/[a-z]{3,}/g)||[]);
 return async(query:string,limit:number)=>{const wanted=terms(query);
  return passages.map(p=>({p,score:[...terms(p.text)].filter(t=>wanted.has(t)).length})).filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(x=>({source_title:x.p.title,content:x.p.text}));};
}
export function evalTools(search:(query:string,limit:number)=>Promise<any[]>){
 return async(name:string,args:any)=>{
  if(name==='search_knowledge'){const found=await search(String(args?.query||''),5);return found.length?{results:found.map(f=>({source:f.source_title,text:String(f.content).slice(0,900)}))}:{results:[],note:'Nothing in the approved knowledge covers this. Say you will check with the team; do not guess.'};}
  if(name==='booking_options')return {method:'callback_request',tell_visitor:'The form for their details is now on their screen.'};
  if(name==='record_details')return {saved:[]};
  return {note:'No specific step: answer helpfully and ask one useful question.'};
 };
}

// The deterministic stand-in for the model (simulated engine). Without a seller block it answers like a generic
// assistant; with one, it follows the block's rules. It only ever states what the knowledge lookup returned.
const QUESTION_FOR:Record<string,string>={occasion:'What is it you are looking for help with at the moment?',timeframe:'When is the big day, or when do you need it by?',budget:'What would you feel comfortable spending on it overall?',
 preferences:'What kind of style do you have in mind so far?',experience:'Have you had a chance to try or compare anything yet?',people:'Who would you like to bring along with you?',
 visit:'Would you like to come in and see us when it suits you?',contact:'What is the best way for the team to reach you?'};
export function simulatedTurn(){
 return async({instructions,userText,history=[],tools}:{instructions:string,userText:string,history?:{role:string,content:string}[],tools:(name:string,args:any)=>Promise<any>})=>{
  const started=performance.now();
  const found:any=await tools('search_knowledge',{query:String(userText||'').slice(0,300)});
  const fact=(String(found?.results?.[0]?.text||'').match(/[^.!?]+[.!?]/)||[''])[0].trim();
  const start=instructions.indexOf(SELLER_BLOCK_START),block=start<0?'':instructions.slice(start,instructions.indexOf(SELLER_BLOCK_END));
  let reply:string;
  if(!block){
   reply=[isQuestion(userText)?fact||'I will check that with the team for you.':'Thank you for your message.','Is there anything else I can help you with?','Would you like to book an appointment?'].join(' ');
  }else{
   const line=(label:string)=>block.split('\n').find(l=>l.startsWith('- '+label+':'))||'';
   const greeting=line('Greeting').match(/"([^"]+)"/)?.[1]||'';
   const most=/one question at a time/i.test(line('Questions'))?1:Number(line('Questions').match(/at most (\d)/)?.[1])||1;
   const asked=new Set(history.filter(m=>m.role==='agent').flatMap(m=>sentences(m.content).filter(s=>/\?\s*$/.test(s)).map(topicOf)));
   const order=ASK_TOPICS.filter(([,label])=>line('Questions').includes(label)).map(([key])=>key);
   const next=[...order,...Object.keys(QUESTION_FOR)].filter(topic=>!asked.has(topic)).slice(0,most).map(topic=>QUESTION_FOR[topic]);
   const answer=isQuestion(userText)?(fact||'That is a good one, so let me check it with the team for you.'):'Thank you, that really helps me understand what you need.';
   const opener=!history.some(m=>m.role==='agent')&&greeting?greeting.replace(/\[name\]/g,'').trim()+'.':'';
   reply=[opener,answer,...next].filter(Boolean).join(' ').replace(/\s+\./g,'.');
  }
  return {reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:Math.round(performance.now()-started),total_ms:Math.round(performance.now()-started)},simulated:true};
 };
}

// Runs the held-out cases Before and After. turn has the Live turn's shape ({conversationId,instructions,history,
// userText,tools,onHolding}); knowledge is the approved text the assistant may state facts from.
export async function runSellerEvaluation({traits,cases,workspace,knowledge='',passages=[],turn=simulatedTurn(),engine='simulated',apiKey='',now=()=>new Date()}:{traits:Trait[],cases:EvalCase[],workspace:any,
 knowledge?:string,passages?:{title:string,text:string}[],turn?:any,engine?:'simulated'|'live',apiKey?:string,now?:()=>Date}){
 const compiled=compileSellerBlock(traits),target=profileTargets(traits);
 const tools=evalTools(knowledgeSearch(passages.length?passages:[{title:'Approved knowledge',text:knowledge}]));
 const bare={...workspace,seller_style:undefined},styled={...workspace,seller_style:{block:compiled.block}};
 // What the block costs when instructions are built: characters, and time over 200 builds.
 const time=(ws:any)=>{const t=performance.now();for(let i=0;i<200;i++)buildInstructions({workspace:ws,channel:'text',core:knowledge});return (performance.now()-t)/200;};
 const overhead={chars:buildInstructions({workspace:styled,channel:'text',core:knowledge}).length-buildInstructions({workspace:bare,channel:'text',core:knowledge}).length,ms:Math.max(0,Math.round((time(styled)-time(bare))*1000)/1000)};
 const results:any={};const samples:any[]=[];
 for(const [mode,ws] of [['before',bare],['after',styled]] as const){
  const scored:any[]=[],timings:number[]=[];
  for(const [index,testCase] of cases.entries()){
   const instructions=buildInstructions({workspace:ws,channel:'text',core:knowledge});
   const started=performance.now();let reply='',first=0;
   try{const result=await turn({conversationId:'seller-eval-'+mode+'-'+index+'-'+Date.now(),apiKey,instructions,history:testCase.history,userText:testCase.visitor,tools,onHolding:()=>{}});
    reply=String(result?.reply||'');first=Number(result?.timings?.first_text_ms)||Math.round(performance.now()-started);}
   catch{reply='';first=Math.round(performance.now()-started);}
   scored.push(scoreReply(reply,{target,testCase,knowledge}));timings.push(first);
   if(index<3){samples[index]||={visitor:testCase.visitor,seller:testCase.seller};samples[index][mode]=reply;}
  }
  results[mode]=summarise(scored,timings);
 }
 const seller=summarise(cases.map(c=>scoreReply(c.seller,{target,testCase:c,knowledge})),[]);
 return {engine,at:now().toISOString(),cases:cases.length,before:results.before,after:results.after,seller:{style:seller.style,style_checks:seller.style_checks},
  speed_targets:SPEED_TARGETS,instructions_overhead:overhead,block_chars:compiled.chars,samples};
}
