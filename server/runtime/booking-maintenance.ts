// v0.7 booking reliability: every two minutes one process (shared lease) reconciles unconfirmed calendar reservations,
// sends handover emails that never went out, settles interrupted booking moves, and checks each connected diary (shared/calendar-reconcile.ts).
// ENGAGE_BOOKING_MAINTENANCE=off switches the schedule off (the rollback switch); staff Recover and Resend still work.
import {onlyOne} from './coordination.ts';
import {bookingMaintenance} from '../shared/calendar-reconcile.ts';
export function startBookingMaintenance(){
 if(String(process.env.ENGAGE_BOOKING_MAINTENANCE||'on').toLowerCase()==='off')return ()=>{};
 let running=false;
 const run=async()=>{if(running)return;running=true;try{const {ran,result}=await onlyOne('booking-maintenance',5*60_000,()=>bookingMaintenance());
  if(ran&&result&&(result.reconcile.checked||result.reconcile.alerted||result.handovers.requeued||result.handovers.stalled||result.handovers.extra_rounds||result.handovers.alerted||result.calendars.reconnect_needed||result.moves.finished||result.moves.reverted||result.moves.errors||result.errors))console.log(JSON.stringify({event:'booking_maintenance',...result}));}
  catch{console.error(JSON.stringify({event:'booking_maintenance_failed'}));}finally{running=false;}};
 const first=setTimeout(run,60_000),timer=setInterval(run,2*60_000);first.unref?.();timer.unref?.();
 return ()=>{clearTimeout(first);clearInterval(timer);};
}
