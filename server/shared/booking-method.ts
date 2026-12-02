// How a visitor books (v0.10). Each business chooses, and can vary by step in its own conversation flow:
//  - calendar: the assistant offers real times from the business's connected calendar (only when it is live);
//  - callback_request: the assistant collects the visitor's details in the chat and the team confirms a time;
//  - booking_link: after the same qualification, the assistant gives a "Book" button that opens the business's own
//    booking page (for example its existing online diary or website form) in a new tab. The click is recorded as an
//    outcome. Only https addresses are accepted; nothing about the visitor is added to the address.
export const BOOKING_METHODS=['calendar','callback_request','booking_link'] as const;
export const DEFAULT_LINK_LABEL='Book your appointment';

export function bookingLinkUrl(value:any){
 const text=String(value??'').trim();
 if(!text||text.length>500)return '';
 try{const url=new URL(text);return url.protocol==='https:'&&!url.username&&!url.password&&url.hostname.includes('.')?url.toString():'';}catch{return '';}
}
export const bookingLinkLabel=(value:any)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,60)||DEFAULT_LINK_LABEL;

// The method that applies to this turn: a step's own outcome (from the business's conversation flow) wins over the
// business-wide setting. A calendar method falls back to the callback form while the calendar is not live, and a link
// method falls back to the callback form when no valid link is set, so a visitor is never left without a way to book.
export function bookingMethod(meta:any,{stepOutcome='',calendarLive=false}:{stepOutcome?:string,calendarLive?:boolean}={}){
 const chosen=BOOKING_METHODS.includes(stepOutcome as any)?stepOutcome:BOOKING_METHODS.includes(meta?.booking_mode)?meta.booking_mode:'callback_request';
 if(chosen==='booking_link'){const url=bookingLinkUrl(meta?.booking_link_url);return url?{method:'booking_link',url,label:bookingLinkLabel(meta?.booking_link_label)}:{method:'callback_request'};}
 if(chosen==='calendar')return calendarLive?{method:'calendar'}:{method:'callback_request'};
 return {method:'callback_request'};
}
export const LINK_REPLY='You can choose a time that suits you using the button below.';
