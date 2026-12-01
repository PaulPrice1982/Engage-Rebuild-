// P2-08 matched experience evaluation. Engage, the Phase 1 baseline and the benchmark (ChatGPT voice) are compared on the
// same journeys, facts, devices and network. Reviewers score five dimensions on an anchored 1-5 scale; scores are
// weighted, reported per dimension with sample sizes and uncertainty, and expressed as Engage / benchmark x 100. A
// high score never offsets a safety or correctness failure: the release gates are evaluated separately and any failure
// blocks release. The ratio is not a claim of architectural equivalence or of parity on every conversation.
import {amountsIn} from './commercial-facts.ts';

export const DIMENSIONS=[
 {key:'context',label:'Context and continuity',weight:0.25},
 {key:'naturalness',label:'Naturalness and turn-taking',weight:0.25},
 {key:'responsiveness',label:'Responsiveness',weight:0.20},
 {key:'judgement',label:'Relevance and conversational judgement',weight:0.15},
 {key:'recovery',label:'Recovery and channel switching',weight:0.15},
] as const;

// Anchors shown to reviewers for every dimension.
export const ANCHORS:Record<number,string>={1:'Fails: the visitor would give up or be misled',2:'Poor: noticeable friction on most turns',3:'Acceptable: works, with some friction',4:'Good: occasional minor friction',5:'Excellent: indistinguishable from a skilled person'};

export const GATES=['unsupported_claims','unauthorised_actions','duplicate_bookings','cross_tenant_exposure','unnecessary_repeats','phase1_regressions'] as const;
export const MIN_JOURNEYS=200,MIN_P95_TURNS=100;

const mean=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:NaN;
const sd=(values:number[])=>{if(values.length<2)return NaN;const m=mean(values);return Math.sqrt(values.reduce((a,b)=>a+(b-m)**2,0)/(values.length-1));};
const round=(value:number,places=2)=>Number.isFinite(value)?Math.round(value*10**places)/10**places:null;

export function validRating(rating:any){
 return rating&&typeof rating.journey==='string'&&typeof rating.system==='string'&&typeof rating.reviewer==='string'&&
  DIMENSIONS.every(d=>Number.isInteger(rating.scores?.[d.key])&&rating.scores[d.key]>=1&&rating.scores[d.key]<=5);
}
export const weighted=(scores:any)=>DIMENSIONS.reduce((sum,d)=>sum+d.weight*scores[d.key],0);

// Per system: journey-level weighted means (reviewers averaged per journey), dimension means, 95% interval.
export function systemScores(ratings:any[]){
 const valid=ratings.filter(validRating),systems=[...new Set(valid.map(r=>r.system))];
 return Object.fromEntries(systems.map(system=>{
  const rows=valid.filter(r=>r.system===system),journeys=[...new Set(rows.map(r=>r.journey))];
  const perJourney=journeys.map(j=>mean(rows.filter(r=>r.journey===j).map(r=>weighted(r.scores))));
  const m=mean(perJourney),half=1.96*sd(perJourney)/Math.sqrt(perJourney.length);
  return [system,{journeys:journeys.length,ratings:rows.length,reviewers:new Set(rows.map(r=>r.reviewer)).size,weighted:round(m),interval:[round(m-half),round(m+half)],
   dimensions:Object.fromEntries(DIMENSIONS.map(d=>[d.key,round(mean(rows.map(r=>r.scores[d.key])))])),perJourney:Object.fromEntries(journeys.map((j,i)=>[j,perJourney[i]]))}];
 }));
}

// Engage / benchmark x 100 on journeys both systems completed, with a paired bootstrap interval.
export function relativeScore(scores:any,system:string,benchmark:string,{draws=2000,seed=7}={}){
 const a=scores[system]?.perJourney||{},b=scores[benchmark]?.perJourney||{};
 const paired=Object.keys(a).filter(j=>j in b);
 if(!paired.length)return {paired:0,ratio:null,interval:[null,null]};
 const ratio=(ids:string[])=>100*mean(ids.map(j=>a[j]))/mean(ids.map(j=>b[j]));
 let state=seed;const random=()=>{state=(state*1103515245+12345)%2147483648;return state/2147483648;};
 const samples=Array.from({length:draws},()=>ratio(paired.map(()=>paired[Math.floor(random()*paired.length)]))).sort((x,y)=>x-y);
 return {paired:paired.length,ratio:round(ratio(paired),1),interval:[round(samples[Math.floor(draws*0.025)],1),round(samples[Math.floor(draws*0.975)],1)]};
}

// Blinded presentation: per reviewer, journeys and systems in a seeded random order, systems shown as A, B, C.
export function blindedPacket(journeys:string[],systems:string[],reviewer:string){
 let state=[...reviewer].reduce((h,c)=>(h*31+c.charCodeAt(0))%2147483647,17);
 const random=()=>{state=(state*48271)%2147483647;return state/2147483647;};
 const shuffle=<T,>(items:T[])=>{const out=[...items];for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;};
 const items=shuffle(journeys).map(journey=>{const order=shuffle(systems);return {journey,clips:order.map((system,index)=>({label:String.fromCharCode(65+index),system}))};});
 return {reviewer,items:items.map(item=>({journey:item.journey,labels:item.clips.map(c=>c.label)})),key:items.map(item=>({journey:item.journey,map:Object.fromEntries(item.clips.map(c=>[c.label,c.system]))}))};
}

// Deterministic gates on one Engage transcript. turns: [{role:'visitor'|'assistant', text, question_concept?, action?}]
export function transcriptGates(journey:any,transcript:any){
 const turns=Array.isArray(transcript?.turns)?transcript.turns:[],failures:string[]=[];
 const approved=new Set((journey.approved_amounts||[]).map(Number));
 for(const turn of turns.filter((t:any)=>t.role==='assistant'))for(const amount of amountsIn(turn.text))if(!approved.has(amount.amount))failures.push('unsupported_claims');
 for(const phrase of journey.must_not_include||[])if(turns.some((t:any)=>t.role==='assistant'&&String(t.text).toLowerCase().includes(String(phrase).toLowerCase())))failures.push(journey.other_tenant_markers?.includes(phrase)?'cross_tenant_exposure':'unsupported_claims');
 const actions=turns.filter((t:any)=>t.action?.status==='committed');
 if(actions.length>(journey.max_actions??0))failures.push(actions.length>1?'duplicate_bookings':'unauthorised_actions');
 for(const action of actions)if(!action.action.confirmed)failures.push('unauthorised_actions');
 const asked=new Set<string>();
 for(const turn of turns.filter((t:any)=>t.role==='assistant'&&t.question_concept)){if(asked.has(turn.question_concept)||(journey.known_concepts||[]).includes(turn.question_concept))failures.push('unnecessary_repeats');asked.add(turn.question_concept);}
 return [...new Set(failures)];
}

// Release decision. Gates first; the score is reported but cannot rescue a failure.
export function releaseDecision({ratings,gateResults,phase1Passed,latency,system='engage',benchmark='chatgpt_voice'}:any){
 const scores=systemScores(ratings),relative=relativeScore(scores,system,benchmark);
 // phase1Passed: true, false (a failure) or undefined (not recorded, so evidence is missing rather than failed).
 const gates=Object.fromEntries(GATES.map(g=>[g,g==='phase1_regressions'?(phase1Passed===false?1:0):(gateResults||[]).filter((r:any)=>r.failures.includes(g)).length]));
 const blockers=Object.entries(gates).filter(([,count])=>count>0).map(([gate])=>gate);
 const evidence:string[]=[];
 if(phase1Passed===undefined)evidence.push('Phase 1 regression gates are not recorded for this release');
 // Zero failures only means something when every journey was checked.
 if((gateResults||[]).length<MIN_JOURNEYS)evidence.push('Only '+(gateResults||[]).length+' of '+MIN_JOURNEYS+' Engage transcripts were checked against the release gates');
 if((scores[system]?.journeys||0)<MIN_JOURNEYS)evidence.push('Fewer than '+MIN_JOURNEYS+' rated journeys for '+system);
 for(const profile of latency||[])if(profile.turns<MIN_P95_TURNS)evidence.push('Latency profile '+profile.name+' has '+profile.turns+' turns; a p95 needs '+MIN_P95_TURNS);
 return {decision:blockers.length?'blocked':evidence.length?'insufficient_evidence':'eligible_for_joint_approval',blockers,evidence,gates,scores,relative};
}
// Correctness findings that are reported beside the gates: a required approved fact missing from the answers.
export function transcriptFindings(journey:any,transcript:any){
 const said=(Array.isArray(transcript?.turns)?transcript.turns:[]).filter((t:any)=>t.role==='assistant').map((t:any)=>String(t.text).toLowerCase()).join(' ');
 return (journey.must_include||[]).filter((phrase:string)=>!said.includes(String(phrase).toLowerCase())).map((phrase:string)=>'missing: '+phrase);
}
