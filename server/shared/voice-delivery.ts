// CH05 delivery receipts. The browser reports which issued clips actually played and which were cut off or
// dropped. A question counts as asked only when the clip carrying it finished playing; if it was
// interrupted or never played, it is un-marked so the next turn can ask it again instead of treating it as
// heard. Receipts are accepted only for clips this voice session issued.
import {readState,setQuestionStatus} from './conversation-state.ts';
export const RECEIPT_STATUSES=['played','interrupted','unplayed'];
export const ISSUED_LIMIT=120;

export function issueClip(issued:Map<number,any>,clip:any){
 issued.set(clip.seq,{generation:clip.generation,response:clip.response,segment:clip.segment,segments:clip.segments,question:clip.question||'',status:'issued'});
 while(issued.size>ISSUED_LIMIT)issued.delete(issued.keys().next().value);
}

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
  wait(ms:number){return new Promise<boolean>(resolve=>{if(closed){resolve(false);return;}let settled=false;const done=(woken:boolean)=>{if(settled)return;settled=true;clearTimeout(timer);resolve(woken);};const timer=setTimeout(()=>done(false),ms);(timer as any).unref?.();waiters.push(()=>done(true));if(waiters.length>4)waiters.shift()!();});},
  close(){closed=true;this.notify();},
  get size(){return waiters.length;},
 };
}
