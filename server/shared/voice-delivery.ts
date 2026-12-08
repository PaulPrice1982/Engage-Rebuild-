// CH05 delivery receipts. The browser reports which issued clips actually played and which were cut off or
// dropped. A question counts as asked only when the clip carrying it finished playing; if it was
// interrupted or never played, it is un-marked so the next turn can ask it again instead of treating it as
// heard. Receipts are accepted only for clips this voice session issued.
import {readState,setQuestionStatus} from './conversation-state.ts';
export const RECEIPT_STATUSES=['played','interrupted','unplayed'];
export const ISSUED_LIMIT=120;

// v0.13: a clip whose playback report has not arrived is treated as finished at its expected end plus this grace.
// Before, a lost or late report (common on iPad Safari) left the clip "issued", so the assistant counted as still
// speaking and the visitor's "yes" was dropped as a backchannel.
export const CLIP_FINISH_GRACE_MS=300;
// Spoken length of a clip. A duration from the speech engine is used when there is one; otherwise it is estimated from
// the words at a steady British speaking rate (about 15 characters a second), never less than 600 ms.
export function clipDurationMs(clip:any){
 const given=Number(clip?.durationMs);
 if(Number.isFinite(given)&&given>0)return Math.min(given,120000);
 return Math.max(600,Math.round(String(clip?.text||'').length*67));
}
export function issueClip(issued:Map<number,any>,clip:any,now=Date.now()){
 // Clips of one reply play one after another, so a clip starts when the previous one in the same generation ends.
 const previous=[...issued.values()].filter((item:any)=>item.generation===clip.generation&&Number.isFinite(item.expected_end_at)).at(-1);
 const start=Math.max(now,previous?.expected_end_at||0),expected=start+clipDurationMs(clip);
 issued.set(clip.seq,{generation:clip.generation,response:clip.response,segment:clip.segment,segments:clip.segments,question:clip.question||'',status:'issued',issued_at:now,expected_end_at:expected,...(Number.isInteger(clip.confirmation)?{confirmation:clip.confirmation}:{}),...(clip.progress?{progress:true}:{})});
 while(issued.size>ISSUED_LIMIT)issued.delete(issued.keys().next().value);
}
// Whether an issued clip may still be playing: no playback report yet, and not past its expected end plus the grace.
export const clipStillPlaying=(clip:any,now=Date.now())=>clip?.status==='issued'&&!(Number.isFinite(clip.expected_end_at)&&now>clip.expected_end_at+CLIP_FINISH_GRACE_MS);

// Apply browser receipts to the issued clips. Returns the question keys that were not heard.
export function applyReceipts(issued:Map<number,any>,receipts:any){
 const unheard:string[]=[],heard:string[]=[];
 for(const receipt of (Array.isArray(receipts)?receipts:[]).slice(0,50)){
  const clip=issued.get(Number(receipt?.seq));
  if(!clip||clip.generation!==Number(receipt.generation)||!RECEIPT_STATUSES.includes(receipt.status)||clip.status!=='issued')continue;
  clip.status=receipt.status;
  if(Number.isFinite(Number(receipt.playedMs)))clip.played_ms=Math.max(0,Math.min(600000,Number(receipt.playedMs)));
  if(clip.question)(receipt.status==='played'?heard:unheard).push(clip.question);
 }
 return {heard,unheard:unheard.filter(key=>!heard.includes(key))};
}

// The Conversation fields to change when a delivered question was not heard.
export function unheardQuestionPatch(conversation:any,key:string,at=new Date().toISOString()){
 const asked=(Array.isArray(conversation?.bd_asked_keys)?conversation.bd_asked_keys:[]).filter((item:string)=>item!==key);
 const state=readState(conversation);
 const record=[...state.questions].reverse().find((question:any)=>question.key===key);
 const nextState=record?setQuestionStatus(state,record.concept,'interrupted',{at}):state;
 return {bd_asked_keys:asked,...(conversation?.bd_pending_question?.key===key?{bd_pending_question:null}:{}),...(record?{conversation_state:nextState}:{})};
}

// Lets a status request wait for the next clip, turn or error instead of polling. Bounded to four waiters.
export function createWaiter(){
 let waiters:Array<()=>void>=[],closed=false;
 return {
  notify(){const waiting=waiters;waiters=[];for(const resolve of waiting)resolve();},
  wait(ms:number){return new Promise<boolean>(resolve=>{if(closed){resolve(false);return;}let settled=false;const done=(woken:boolean)=>{if(settled)return;settled=true;clearTimeout(timer);resolve(woken);};const timer=setTimeout(()=>done(false),ms);/* v0.7 limits: bounded and awaited, so not unreferenced */waiters.push(()=>done(true));if(waiters.length>4)waiters.shift()!();});},
  close(){closed=true;this.notify();},
  get size(){return waiters.length;},
 };
}

// P2-04 semantic delivery. A response is settled once every one of its segments has a final receipt. Its record says
// how many segments were heard in full, so a claim cut off before its qualification is visible, and whether a
// booking read-back (confirmation, tagged with the form version it described) was heard in full. Queued or merely
// generated segments never count: only a played receipt does.
export const DELIVERY_LIMIT=40;
// currentGeneration: segments of an older generation were cut off or never sent, so they count as not heard.
// A receipt can still be in flight just after an interruption, so an old segment without one waits STALE_GRACE_MS.
export const STALE_GRACE_MS=4000;
export function settledResponses(issued:Map<number,any>,currentGeneration=Number.MAX_SAFE_INTEGER,now=Date.now()){
 const groups=new Map<string,any[]>();
 for(const clip of issued.values()){if(clip.progress||clip.recorded)continue;const key=clip.generation+':'+clip.response;(groups.get(key)||groups.set(key,[]).get(key)!).push(clip);}
 const records:any[]=[];
 for(const clips of groups.values()){
  const total=Number(clips[0].segments)||clips.length,stale=clips[0].generation<currentGeneration&&clips.every(clip=>clip.status!=='issued'||now-(clip.issued_at||0)>STALE_GRACE_MS);
  if(!stale&&(clips.length<total||clips.some(clip=>clip.status==='issued')))continue;
  const ordered=[...clips].sort((a,b)=>a.segment-b.segment);let played=ordered.findIndex((clip,index)=>clip.segment!==index||clip.status!=='played');
  if(played===-1&&ordered.length<total)played=ordered.length;
  const heard=played===-1?total:played;
  for(const clip of clips)clip.recorded=true;
  records.push({response:clips[0].response,segments:total,heard_segments:heard,status:heard===total?'played':heard?'partial':'unplayed',
   ...(clips.some(clip=>clip.question)?{question:clips.find(clip=>clip.question).question}:{}),
   ...(Number.isInteger(clips[0].confirmation)?{confirmation:clips[0].confirmation}:{}),at:new Date().toISOString()});
 }
 return records;
}
// Pending read-back segments: a confirmation still waiting for its receipts.
export const confirmationPending=(issued:Map<number,any>,now=Date.now())=>[...issued.values()].some(clip=>Number.isInteger(clip.confirmation)&&clip.status==='issued'&&now-(clip.issued_at||0)<=STALE_GRACE_MS);

// The latest read-back this session issued and whether every one of its segments was heard. Evidence from this
// process is authoritative for the live session; a segment without a played receipt is not heard.
export function reviewDeliveryFrom(issued:Map<number,any>){
 const reviews=[...issued.values()].filter(clip=>Number.isInteger(clip.confirmation));
 if(!reviews.length)return null;
 const last=reviews.reduce((a,b)=>b.generation>a.generation||(b.generation===a.generation&&b.response>a.response)?b:a);
 const clips=reviews.filter(clip=>clip.generation===last.generation&&clip.response===last.response);
 const heard=clips.length>=(Number(last.segments)||1)&&clips.every(clip=>clip.status==='played');
 return {version:last.confirmation,status:heard?'played':'interrupted'};
}

// Conversation fields for settled responses. review_delivery is what the voice form checks before it sends anything.
export function deliveryPatch(conversation:any,records:any[]){
 if(!records.length)return {};
 const review=[...records].reverse().find(record=>Number.isInteger(record.confirmation));
 return {voice_delivery:[...(Array.isArray(conversation?.voice_delivery)?conversation.voice_delivery:[]),...records].slice(-DELIVERY_LIMIT),
  ...(review?{review_delivery:{version:review.confirmation,status:review.status==='played'?'played':'interrupted',at:review.at}}:{})};
}
