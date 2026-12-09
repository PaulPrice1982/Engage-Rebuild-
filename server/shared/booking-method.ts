// How a visitor books (v0.10). Each business chooses, and can vary by step in its own conversation flow:
//  - calendar: the assistant offers real times from the business's connected calendar (only when it is live);
//  - callback_request: the assistant collects the visitor's details in the chat and the team confirms a time;
//  - booking_link: after the same qualification, the assistant gives a "Book" button that opens the business's own
//    booking page (for example its existing online diary or website form) in a new tab. The click is recorded as an
//    outcome. Only https addresses are accepted; nothing about the visitor is added to the address.
export const BOOKING_METHODS=['calendar','callback_request','booking_link'] as const;
export const DEFAULT_LINK_LABEL='Book your appointment';

// Booking options (09/12/2026): a host that cannot be a public booking page. Equivalent to the catalogue's privateHost:
// an IPv4 or IPv6 literal in any notation (2130706433 and 0x7f.1 both mean 127.0.0.1), localhost, a name ending in a
// dot, a single-label name, or a name only used inside a private network (.local, .internal, .localhost, .lan).
// The browser check in src/components/calendar/AppointmentHandling.jsx (linkProblem) mirrors it.
const PRIVATE_SUFFIXES=['.local','.internal','.localhost','.lan','.home.arpa'];
export function privateBookingHost(hostname:any){
 const host=String(hostname??'').trim().toLowerCase();
 if(!host||host.endsWith('.'))return true;
 if(host.startsWith('[')||host.includes(':'))return true;
 const labels=host.split('.');
 if(labels.length<2||labels.some(label=>!label))return true;
 if(/^(0x[0-9a-f]*|[0-9]+)$/i.test(labels[labels.length-1]))return true;
 if(labels.every(label=>/^(0x[0-9a-f]*|[0-9]+)$/i.test(label)))return true;
 return host==='localhost'||PRIVATE_SUFFIXES.some(suffix=>host.endsWith(suffix));
}
export function bookingLinkUrl(value:any){
 const text=String(value??'').trim();
 if(!text||text.length>500)return '';
 try{const url=new URL(text);return url.protocol==='https:'&&!url.username&&!url.password&&!privateBookingHost(url.hostname)?url.toString():'';}catch{return '';}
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
// Voice (09/12/2026): a caller cannot click, and a web address read aloud is no use to anyone. The assistant says the
// button is in the chat on their screen; the widget shows the same Book button as in typed chat. The address itself is
// never spoken, spelt out or put in the model's words.
export const VOICE_LINK_LINE='I\'ve put a booking button in the chat on your screen. Tap or click it to choose a time that suits you on our booking page.';
export const VOICE_LINK_RULE='This business books appointments through its own booking page. When booking_options gives the booking link, say that you have put a booking button in the chat on their screen for them to tap or click. Never read out, spell out or describe the web address, and do not ask for their name, email address or phone number: the booking page takes them.';
