// Checked early release of a streamed answer (speed plan step 2). Wired by streamed-answer.ts behind a switch: see
// docs/STREAMING_ANSWERS.md.
//
// Feed it the answer text as it grows (update) and once more when the field is complete (finish). It cuts the text
// into COMPLETE sentences only, passes each unit to an injected checker, and releases the unit only if the checker
// approves. The first unit that fails (or a checker that throws) halts release for the rest of the answer: nothing
// after it is ever released, and the caller falls back to the full-answer path.
//
// Boundaries follow speech-segments.ts conventions and are UK-aware: "£1,800.00", "9.30am", "e.g.", "Mr.", "No. 5",
// decimals and ellipses never end a sentence. A boundary is only accepted once the next non-space character has
// arrived, so a price still being streamed ("£1,800." then "00") is never cut. A sentence with a price or
// percentage is held until the following sentence is known, and a qualifying sentence (VAT, exclusions,
// conditions, short follow-ons) is joined to it, so a price is never shown or spoken without its condition.
import {MONEY,qualifiesPrevious} from './speech-segments.ts';

// Superset of the speech-segments list, plus times and single initials.
const ABBREVIATION=/(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|St|Ltd|Co|Inc|No|Nos|approx|incl|excl|e\.g|i\.e|etc|vs|a\.m|p\.m|[A-Z])\.$/i;
const BOUNDARY=/[.!?]+["”’)\]]*(?=\s)|\n/g;

export type CheckVerdict=boolean|{ok:boolean;reason?:string};
export type SentenceCheck=(unit:string,context:{index:number;released:readonly string[];text:string})=>CheckVerdict|Promise<CheckVerdict>;
export type SentenceReleaseStats={released:number;held:number;first_release_ms:number|null;halted:boolean;halt_reason:string};

// Index just past the next sentence boundary at or after `from`, or -1 when none is certain yet.
export function nextBoundary(text:string,from:number){
 BOUNDARY.lastIndex=from;
 let match:RegExpExecArray|null;
 while((match=BOUNDARY.exec(text))){
  const end=match.index+match[0].length;
  const rest=text.slice(end);
  const next=rest.search(/\S/);
  if(next<0)return -1; // the following character has not arrived yet
  if(match[0]==='\n'){if(text.slice(from,match.index).trim())return end;continue;}
  const mark=match[0].replace(/["”’)\]]+$/,'');
  const candidate=text.slice(from,match.index+mark.length);
  const following=rest.slice(next);
  if(/\.\./.test(mark))continue; // ellipsis
  if(mark.endsWith('.')){
   if(ABBREVIATION.test(candidate.trimEnd()))continue;
   if(/\d\.$/.test(candidate)&&/^\d/.test(following))continue; // numbered or split figures
   if(/^[a-z]/.test(following))continue; // "approx. ten", "Ltd. and": not a new sentence
  }
  return end;
 }
 return -1;
}

// Split finished text into sentences with the same rules (used by tests and by callers that need a dry run).
export function completeSentences(text:string){
 const out:string[]=[];let start=0;
 for(;;){const end=nextBoundary(text,start);if(end<0)break;const s=text.slice(start,end).trim();if(s)out.push(s);start=end;}
 const tail=text.slice(start).trim();if(tail)out.push(tail);
 return out;
}

const normalise=(text:string)=>String(text||'').replace(/\s+/g,' ').trim();

// What remains of the final checked answer after the words already released. Null when the final answer does not
// begin with the released words: the caller must then treat the early release as superseded (see the doc).
export function remainderAfter(released:string,finalText:string){
 const head=normalise(released),full=normalise(finalText);
 if(!head)return full;
 if(full===head)return '';
 return full.startsWith(head+' ')?full.slice(head.length+1):null;
}

export function createSentenceRelease({check,onRelease,onHalt,signal,now=()=>performance.now(),holdPrices=true}:{
 check:SentenceCheck;
 onRelease:(unit:string,info:{index:number;at_ms:number})=>void;
 onHalt?:(reason:string,unit:string)=>void;
 signal?:AbortSignal;
 now?:()=>number;
 holdPrices?:boolean;
}){
 const startedAt=now();
 const released:string[]=[];
 let text='',cursor=0,pending:string|null=null,queued=0,halted=false,haltReason='',finished=false,firstReleaseMs:number|null=null;
 let chain:Promise<void>=Promise.resolve();

 const halt=(reason:string,unit='')=>{
  if(halted)return;
  halted=true;haltReason=reason;
  try{onHalt?.(reason,unit);}catch{}
 };
 signal?.addEventListener('abort',()=>halt('aborted'),{once:true});
 if(signal?.aborted)halt('aborted');

 const submit=(unit:string)=>{
  queued++;
  const index=queued-1;
  chain=chain.then(async()=>{
   if(halted)return;
   let verdict:CheckVerdict;
   try{verdict=await check(unit,{index,released,text});}catch{verdict={ok:false,reason:'check_error'};}
   const ok=typeof verdict==='boolean'?verdict:verdict?.ok===true;
   if(halted)return; // aborted while the check ran
   if(!ok){halt(typeof verdict==='object'&&verdict?.reason?verdict.reason:'check_failed',unit);return;}
   released.push(unit);
   const at=now()-startedAt;
   if(firstReleaseMs===null)firstReleaseMs=Math.round(at);
   try{onRelease(unit,{index,at_ms:Math.round(at)});}catch{}
  });
 };

 const accept=(sentence:string)=>{
  if(pending!==null){
   if(qualifiesPrevious(pending,sentence)){pending+=' '+sentence;return;}
   submit(pending);pending=null;
  }
  if(holdPrices&&MONEY.test(sentence))pending=sentence;
  else submit(sentence);
 };

 const scan=(final:boolean)=>{
  for(;;){
   const end=nextBoundary(text,cursor);
   if(end<0)break;
   const sentence=text.slice(cursor,end).trim();
   cursor=end;
   if(sentence)accept(sentence);
  }
  if(final){
   const tail=text.slice(cursor).trim();
   cursor=text.length;
   if(tail)accept(tail);
   if(pending!==null){submit(pending);pending=null;}
  }
 };

 const advance=(next:string,final:boolean)=>{
  if(halted||finished)return chain;
  next=String(next??'');
  if(!next.startsWith(text)){halt('diverged');return chain;}
  text=next;
  if(final)finished=true;
  scan(final);
  return chain;
 };

 return {
  // The whole answer text so far (onField from streamEvidence reports exactly this).
  update:(textSoFar:string)=>advance(textSoFar,false),
  // The field is complete: release the last sentence and any held price unit.
  finish:(finalText:string=text)=>advance(finalText,true),
  // Stop releasing, for example when the stream falls back to the non-streamed path.
  halt:(reason='stopped')=>halt(reason),
  settled:()=>chain,
  releasedText:()=>released.join(' '),
  stats:():SentenceReleaseStats=>({
   released:released.length,
   held:queued-released.length+(pending!==null?1:0),
   first_release_ms:firstReleaseMs,
   halted,
   halt_reason:haltReason,
  }),
 };
}
