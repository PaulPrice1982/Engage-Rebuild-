import {base44} from '@/api/base44Client';

// Build six: a next-step message, shown exactly as the business wrote it (line breaks kept), with each web address as a
// link that opens in a new tab. A click is recorded as next_step_link_clicked (recordBookingLinkClick); nothing about the
// visitor is added to the link.
const URL_PATTERN=/(https?:\/\/[^\s<>"'()]+)/gi;
export function nextStepParts(text){
 const out=[];
 for(const part of String(text||'').split(URL_PATTERN)){
  if(!part)continue;
  if(/^https?:\/\//i.test(part)){
   const trailing=part.match(/[.,!?;:]+$/)?.[0]||'';
   const url=trailing?part.slice(0,-trailing.length):part;
   out.push({link:url});
   if(trailing)out.push({text:trailing});
  }else out.push({text:part});
 }
 return out;
}
export default function NextStepText({text,step=null,workspaceKey='',hostOrigin='',session=()=>({})}){
 const record=url=>{try{const current=session?.()||{};void base44.functions.invoke('recordBookingLinkClick',{key:workspaceKey,hostOrigin,conversationId:current.conversationId,sessionToken:current.sessionToken,event:'next_step_link_clicked',nextStepId:step?.id||'',messageId:step?.messageId||'',url}).catch(()=>{});}catch{}};
 // 6.1.1 page links with cards off: an assistant reply carrying an approved page address (checked on the server,
 // cards.ts withApprovedLinks; voice: show_links) is shown here with no step, so its links open but no click is recorded.
 return <span {...(step?{'data-next-step':''}:{'data-reply-links':''})}>{nextStepParts(text).map((part,index)=>part.link
  ?<a key={index} href={part.link} target="_blank" rel="noopener noreferrer" onClick={step?()=>record(part.link):undefined} className="break-all font-medium underline underline-offset-2 hover:opacity-80">{part.link}<span className="sr-only"> (opens in a new tab)</span></a>
  :<span key={index}>{part.text}</span>)}</span>;
}
