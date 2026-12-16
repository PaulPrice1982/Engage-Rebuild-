// 6.1.1: matching on meaning, after the strict match. The order a visitor's message is answered in is unchanged:
// instant replies, then the Conversation Web, then approved knowledge. What changes is how a message reaches the first
// two. The strict match (instant-match.ts) runs first, as before, and costs nothing. Only when it finds nothing is the
// visitor's message compared by meaning with every live instant reply question and alias and every published
// Conversation Web trigger and alias, using OpenAI embeddings through the platform's existing OpenAI client (ai.ts).
//
//  - The saved questions are embedded once per workspace and kept in memory, keyed on a fingerprint of the questions
//    themselves (and the model), so editing, adding or removing a reply or publishing the web refreshes them. That
//    work runs in the background and never holds up a visitor; until it is done the strict match alone applies.
//  - Each turn embeds only the visitor's message (and the same message is not embedded twice in a row).
//  - The closest question is used only when its score is at least MEANING_THRESHOLD, it is at least MEANING_MARGIN
//    ahead of the closest question with a different answer, and every safeguard in instant-match.ts meaningGuard
//    passes (question only, digits, negation, facts, names, extra or missing topic). A near-tie is never resolved by
//    guessing: the message goes on to knowledge, because a wrong answer is worse than looking it up.
//  - When an instant reply and a Conversation Web step share the closest question, the instant reply wins.
//  - Embeddings unavailable (no key, ENGAGE_MEANING_MATCH=off, an error, or no answer within the timeout, 250 ms by default):
//    the result is null and behaviour is exactly as in 6.1 (strict only). Failures are logged by ai.ts with status,
//    code, model and request id only. The key, the visitor's words and the saved questions are never logged.
// Threshold, margin and timeout can be changed on the server without a code change: ENGAGE_MEANING_THRESHOLD,
// ENGAGE_MEANING_MARGIN, ENGAGE_MEANING_TIMEOUT_MS. scripts/measure-instant-hits.ts --meaning measures them.
import {createHash} from 'node:crypto';
import {normaliseQuestion} from './answer-cache.ts';
import {meaningEligible,meaningGuard,topicWords,onWarmCandidatesCleared} from './instant-match.ts';

export const MEANING_MODEL='text-embedding-3-small';
const number=(value:any,fallback:number,low:number,high:number)=>{const n=Number(value);return value!==undefined&&value!==''&&Number.isFinite(n)&&n>=low&&n<=high?n:fallback;};
// Untuned at go-live (6.1.1): strict defaults, threshold 0.82 and margin 0.08, chosen for precision until they are
// tuned against real embeddings. To tune, on a machine with the key:
//   OPENAI_API_KEY=... node --import tsx scripts/measure-instant-hits.ts --meaning
// then set ENGAGE_MEANING_THRESHOLD and ENGAGE_MEANING_MARGIN on the server (no code change needed).
export const MEANING_DEFAULTS={threshold:0.82,margin:0.08,timeoutMs:250};
export function meaningSettings(env:any=process.env){
 return {threshold:number(env.ENGAGE_MEANING_THRESHOLD,MEANING_DEFAULTS.threshold,0.3,0.99),margin:number(env.ENGAGE_MEANING_MARGIN,MEANING_DEFAULTS.margin,0,0.5),
  timeoutMs:number(env.ENGAGE_MEANING_TIMEOUT_MS,MEANING_DEFAULTS.timeoutMs,50,5000)};
}

type Embed=(texts:string[],signal:AbortSignal)=>Promise<number[][]>;
let embedder:Embed|null=null;
// Tests (and the measurement script) supply their own embedder; null restores the OpenAI one.
export function useMeaningEmbedder(fn:Embed|null){embedder=fn;clearMeaningIndex();}
// Under the node test runner (NODE_TEST_CONTEXT) the OpenAI embedder is never used, so a test that sets a placeholder
// key for Live never reaches the network; a test that wants the meaning match installs its own embedder.
export const meaningAvailable=(env:any=process.env)=>String(env.ENGAGE_MEANING_MATCH||'').toLowerCase()!=='off'&&(!!embedder||(!!env.OPENAI_API_KEY&&!env.NODE_TEST_CONTEXT));
async function openAIEmbed(texts:string[],signal:AbortSignal){
 const {openAI}=await import('./ai.ts');
 const response=await openAI('embeddings',{method:'POST',body:JSON.stringify({model:MEANING_MODEL,input:texts}),signal});
 const body:any=await response.json();
 const rows=Array.isArray(body?.data)?[...body.data].sort((a:any,b:any)=>a.index-b.index):[];
 if(rows.length!==texts.length)throw new Error('Embedding count mismatch');
 return rows.map((row:any)=>row.embedding as number[]);
}
const embed=(texts:string[],signal:AbortSignal)=>(embedder||openAIEmbed)(texts,signal);

function unit(vector:number[]){
 const out=Float32Array.from(vector);let sum=0;for(const v of out)sum+=v*v;
 const length=Math.sqrt(sum)||1;for(let i=0;i<out.length;i++)out[i]/=length;return out;
}
const dot=(a:Float32Array,b:Float32Array)=>{let s=0;const n=Math.min(a.length,b.length);for(let i=0;i<n;i++)s+=a[i]*b[i];return s;};
const clean=(text:any)=>String(text??'').replace(/\s+/g,' ').trim();

// Vectors by text, shared by every workspace (the same wording has the same vector). Capped; oldest first out.
const VECTOR_LIMIT=20000;
const vectors=new Map<string,Float32Array>();
const keep=(text:string,vector:Float32Array)=>{vectors.delete(text);vectors.set(text,vector);while(vectors.size>VECTOR_LIMIT)vectors.delete(vectors.keys().next().value as string);};

// Per workspace: the fingerprint of the phrases last indexed, and the build under way. A failed build waits a minute.
const indexes=new Map<string,{fingerprint:string,ready:boolean,building:Promise<void>|null,failedAt:number}>();
const INDEX_LIMIT=2000,RETRY_MS=60_000,BATCH=256,BUILD_TIMEOUT_MS=20_000;
export function clearMeaningIndex(){indexes.clear();vectors.clear();}
onWarmCandidatesCleared(clearMeaningIndex);
export const meaningFingerprint=(phrases:string[])=>createHash('sha256').update(MEANING_MODEL+'\n'+[...new Set(phrases)].sort().join('\n')).digest('hex');

// Starts (or reuses) the background embedding of a workspace's phrases. Returns true when every phrase has a vector.
export function primeMeaningIndex(workspaceId:string,phrases:string[],now=Date.now()){
 if(!workspaceId||!meaningAvailable())return false;
 const list=[...new Set(phrases.map(clean).filter(Boolean))];
 if(!list.length)return false;
 const fingerprint=meaningFingerprint(list);
 const held=indexes.get(workspaceId);
 if(held?.fingerprint===fingerprint){
  if(held.ready&&list.every(p=>vectors.has(p)))return true;
  if(held.building||now-held.failedAt<RETRY_MS)return false;
 }
 const entry={fingerprint,ready:false,building:null as Promise<void>|null,failedAt:0};
 indexes.delete(workspaceId);indexes.set(workspaceId,entry);
 while(indexes.size>INDEX_LIMIT)indexes.delete(indexes.keys().next().value as string);
 entry.building=(async()=>{
  const missing=list.filter(p=>!vectors.has(p));
  for(let at=0;at<missing.length;at+=BATCH){
   const batch=missing.slice(at,at+BATCH);
   const rows=await embed(batch,AbortSignal.timeout(BUILD_TIMEOUT_MS));
   batch.forEach((p,i)=>keep(p,unit(rows[i])));
  }
  entry.ready=true;
 })().catch(()=>{entry.failedAt=Date.now();}).finally(()=>{entry.building=null;});
 return false;
}
export const meaningIndexBuilding=(workspaceId:string)=>indexes.get(workspaceId)?.building||null;

// One per turn: the visitor's message, within the time allowed. null on timeout or error. A request already under way
// for the same words (started early by startMeaningMessage) is shared.
const pending=new Map<string,Promise<Float32Array|null>>();
function messageVector(text:string,timeoutMs:number){
 const held=vectors.get('?'+text);if(held)return Promise.resolve(held);
 const running=pending.get(text);if(running)return running;
 const run=(async()=>{
  const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{
   const rows=await Promise.race([embed([text],controller.signal),new Promise<null>(resolve=>controller.signal.addEventListener('abort',()=>resolve(null),{once:true}))]);
   if(!rows||!rows[0])return null;
   const vector=unit(rows[0]);keep('?'+text,vector);return vector;
  }catch{return null;}
  finally{clearTimeout(timer);}
 })();
 pending.set(text,run);void run.finally(()=>{if(pending.get(text)===run)pending.delete(text);});
 while(pending.size>500)pending.delete(pending.keys().next().value as string);
 return run;
}
// Starts embedding the visitor's message as soon as it is known, so the wait after a strict miss is short.
export function startMeaningMessage(message:string,settings=meaningSettings()){
 const text=clean(message);
 if(meaningAvailable()&&meaningEligible(text))void messageVector(text,settings.timeoutMs);
}

// A candidate: a saved question or alias, where it comes from, what answer it leads to (target), and that target's
// wording (every question, alias and the answer) for the extra-topic check.
export type MeaningCandidate={phrase:string,source:'instant'|'web',target:string,wording:string[]};
export type MeaningHit={phrase:string,source:'instant'|'web',target:string,score:number,margin:number};

// Pure: picks the meaning match from scored candidates, or returns why none was taken. Exported for tests and the
// measurement script.
export function chooseMeaning(message:string,scored:{candidate:MeaningCandidate,score:number}[],{context=new Set<string>(),threshold,margin}:
 {context?:Set<string>,threshold:number,margin:number}):{hit:MeaningHit|null,reason:string}{
 if(!scored.length)return {hit:null,reason:'no_candidates'};
 // Best score per target (a reply's aliases are one answer, not rivals).
 const byTarget=new Map<string,{candidate:MeaningCandidate,score:number}>();
 for(const item of scored){const held=byTarget.get(item.candidate.target);if(!held||item.score>held.score)byTarget.set(item.candidate.target,item);}
 const ranked=[...byTarget.values()].sort((a,b)=>b.score-a.score);
 // A target that holds the same question as another (an imported instant reply that is also a web step) is the same
 // answer, not a rival.
 const keys=(c:MeaningCandidate)=>new Set(c.wording.slice(0,-1).map(normaliseQuestion).filter(Boolean));
 const sameAs=(a:MeaningCandidate,b:MeaningCandidate)=>{if(a.target===b.target)return true;const ka=keys(a);return [...keys(b)].some(k=>ka.has(k));};
 let lead=ranked[0];
 // Audit M4: an instant reply within the margin of a better Conversation Web score is preferred, rather than the near
 // tie going to knowledge (the stated order: instant replies first). The web steps it overrules are not its rivals.
 const overruled=new Set<any>();
 if(lead.candidate.source==='web'){
  const instant=ranked.find(item=>item.candidate.source==='instant');
  if(instant&&instant.score>=threshold&&lead.score-instant.score<margin){for(const item of ranked){if(item===instant)break;overruled.add(item);}lead=instant;}
 }
 if(lead.score<threshold)return {hit:null,reason:'below_threshold'};
 const rival=ranked.find(item=>!overruled.has(item)&&!sameAs(lead.candidate,item.candidate));
 const gap=rival?lead.score-rival.score:1;
 if(gap<margin)return {hit:null,reason:'ambiguous'};
 const twins=ranked.filter(item=>sameAs(lead.candidate,item.candidate)&&Math.abs(lead.score-item.score)<margin);
 const chosen=twins.find(item=>item.candidate.source==='instant')||lead;
 // The checks use every target's question wording, never its answer (audit M1): an answer that mentions bridesmaids in
 // passing must not let "How much are your bridesmaid dresses?" take the dress price reply. shared: how many targets
 // use each word, which tells answers apart; covered: the chosen target's own questions and aliases.
 const shared=new Map<string,number>();
 for(const item of ranked){const words=new Set<string>();for(const p of item.candidate.wording.slice(0,-1))for(const w of topicWords(p,context))words.add(w);for(const w of words)shared.set(w,(shared.get(w)||0)+1);}
 const covered=new Set<string>();for(const text of chosen.candidate.wording.slice(0,-1))for(const w of topicWords(text,context))covered.add(w);
 // Each of the chosen target's phrases is checked, closest first; the first that passes every check is used.
 const phrases=scored.filter(item=>item.candidate.target===chosen.candidate.target).sort((a,b)=>b.score-a.score).map(item=>item.candidate.phrase);
 let phrase='',refused='';
 for(const candidate of phrases){const why=meaningGuard(message,candidate,{context,covered,shared});if(!why){phrase=candidate;break;}if(!refused)refused=why;}
 if(!phrase)return {hit:null,reason:refused};
 return {hit:{phrase,source:chosen.candidate.source,target:chosen.candidate.target,score:Math.round(chosen.score*1000)/1000,margin:Math.round(gap*1000)/1000},reason:''};
}

// The meaning match for one message, or null (no match, not ready, unavailable, or too slow). Never throws.
export async function findMeaning({workspaceId,message,candidates,context=new Set<string>(),settings=meaningSettings()}:
 {workspaceId:string,message:string,candidates:MeaningCandidate[],context?:Set<string>,settings?:{threshold:number,margin:number,timeoutMs:number}}):Promise<MeaningHit|null>{
 try{
  const text=clean(message);
  if(!meaningAvailable()||!meaningEligible(text)||!candidates.length)return null;
  const ready=primeMeaningIndex(workspaceId,candidates.map(c=>c.phrase));
  const vector=await messageVector(text,settings.timeoutMs);
  if(!vector||!(ready||primeMeaningIndex(workspaceId,candidates.map(c=>c.phrase))))return null;
  const scored=candidates.map(candidate=>{const v=vectors.get(clean(candidate.phrase));return v?{candidate,score:dot(vector,v)}:null;}).filter(Boolean) as {candidate:MeaningCandidate,score:number}[];
  return chooseMeaning(text,scored,{context,threshold:settings.threshold,margin:settings.margin}).hit;
 }catch{return null;}
}

// The candidates for a workspace: its live instant replies (reviewed, with an answer, not removed) and the published
// Conversation Web's answer steps (web-answer.ts webTriggerSteps).
export function meaningCandidates(replies:any[],webSteps:{node:any,phrases:string[]}[]=[]):MeaningCandidate[]{
 const out:MeaningCandidate[]=[];
 for(const reply of Array.isArray(replies)?replies:[]){
  const phrases=[reply?.question,...(Array.isArray(reply?.aliases)?reply.aliases:[])].map(clean).filter(Boolean);
  const wording=[...phrases,clean(reply?.answer)];
  for(const phrase of phrases)out.push({phrase,source:'instant',target:'instant:'+normaliseQuestion(reply.question),wording});
 }
 for(const step of Array.isArray(webSteps)?webSteps:[]){
  const phrases=(step.phrases||[]).map(clean).filter(Boolean);
  const answers=(Array.isArray(step.node?.variants)?step.node.variants:[]).map((v:any)=>clean(v?.text)).concat((Array.isArray(step.node?.examples)?step.node.examples:[]).map((e:any)=>clean(e?.text))).filter(Boolean);
  const wording=[...phrases,answers.join(' ')];
  for(const phrase of phrases)out.push({phrase,source:'web',target:'web:'+String(step.node?.id||''),wording});
 }
 return out;
}
