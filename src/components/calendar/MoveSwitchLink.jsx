import {Link} from 'react-router-dom';

// The words "Moving bookings" in the reason Move booking is hidden ("Move booking is switched off for this workspace.
// An owner or admin can switch it on in Calendar, under Moving bookings."), made a link to the switch (QA 15/12/2026).
// Only an owner or admin can change the switch, so only they get the link (canChange); everyone else sees plain text.
// On Calendar (onCalendar) the card is on the same page: the link scrolls it into view and puts focus on the switch.
// From Leads it opens Calendar (?section=calendar, keeping the workspace and any other query) with the card's anchor,
// and Calendar does the same once it has loaded (focusMoveSwitch, called from CalendarPanel).
export const MOVE_SWITCH_ANCHOR='calendar-moving-bookings';

// Scrolls the Moving bookings card into view and moves focus to its switch. False when the card is not on the page.
export function focusMoveSwitch(){
 if(typeof document==='undefined')return false;
 const card=document.getElementById(MOVE_SWITCH_ANCHOR);if(!card)return false;
 card.scrollIntoView?.({behavior:'smooth',block:'center'});
 const control=card.querySelector('[role="switch"]');
 if(control instanceof HTMLElement)control.focus({preventScroll:true});
 return true;
}

// The Calendar address for the card, from the current query (so ?workspace= and the staff path are kept).
export function moveSwitchSearch(search){
 const params=new URLSearchParams(search||'');
 for(const key of ['lead','add'])params.delete(key);
 params.set('section','calendar');
 return '?'+params.toString();
}

/** @param {{canChange:boolean,onCalendar?:boolean,onGo?:()=>void,children?:any}} props */
export default function MoveSwitchLink({canChange,onCalendar=false,onGo=undefined,children='Moving bookings'}){
 if(!canChange)return <span>{children}</span>;
 const className='font-medium underline underline-offset-2';
 if(onCalendar)return <a href={'#'+MOVE_SWITCH_ANCHOR} className={className} data-move-switch-link="" onClick={event=>{event.preventDefault();if(onGo)onGo();else focusMoveSwitch();}}>{children}</a>;
 const here=typeof window==='undefined'?{pathname:'/portal',search:''}:window.location;
 return <Link to={{pathname:here.pathname,search:moveSwitchSearch(here.search),hash:'#'+MOVE_SWITCH_ANCHOR}} className={className} data-move-switch-link="">{children}</Link>;
}
