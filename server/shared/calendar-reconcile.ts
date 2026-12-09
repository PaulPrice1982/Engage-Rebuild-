// v0.7 booking reliability: the background checks behind bookings and handovers, run every two minutes by one process
// at a time (runtime/booking-maintenance.ts). Each runs per workspace, with workspace_id in every query.
//  H1  A reservation whose calendar result is "unknown" (the provider timed out, was throttled or failed after the
//      request was saved) is reconciled automatically: recoverCallback looks for the event by its transactionId and
//      books it only if it is not there, on the existing backoff (3 minutes, doubling, up to an hour, five attempts).
//      When the attempts run out, or the time passes first, the business is emailed once and the request stays in
//      Leads as "Needs follow-up" for the team to check with the visitor. A time that has passed is never booked.
//  H2  Each connected diary is checked (shared/calendar-health.ts).
//  M8  A booking move whose process stopped part way (claimed but not settled) is finished or undone, and its emails
//      are sent if they never started (shared/booking-move.ts settleInterruptedMoves).
//  M6  A handover email that never went out is sent: one never queued, or whose job was lost, or stuck "sending" after
//      a restart, or waiting on a retry that never ran. A recipient left "sending" by a stopped attempt is sent again
//      (a possible duplicate is better than a lead the team never hears about). Once the handover's own retries are
//      spent, two more rounds are tried an hour apart; after that the business and Detent staff are alerted once,
//      and Leads shows it as failed with a Resend button.
import {entity,atomic,dbContext} from '../runtime/store.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {recoverCallback} from './callback-service.ts';
import {slotLabel} from './calendar.ts';
import {checkCalendarHealth} from './calendar-health.ts';
import {queueHandover,BACKOFF_MS,notifyCancellation,CANCEL_MAX_ATTEMPTS} from './handover.ts';

export const RECONCILE_LIMIT=5;
export const HANDOVER_GRACE_MS=10*60_000;// a handover younger than this is left to its own job
export const HANDOVER_STALL_MS=15*60_000;// "sending" this long means the attempt stopped
export const HANDOVER_EXTRA_ROUNDS=2;
export const HANDOVER_EXTRA_GAP_MS=60*60_000;
export const HANDOVER_WINDOW_MS=3*86400_000;
// Requests saved before this release never had a handover job; they are not emailed now (no burst of old leads).
export const neverSentSince=()=>process.env.HANDOVER_SWEEP_SINCE||'2026-12-08T00:00:00.000Z';
const nowIso=()=>new Date().toISOString();
const clean=(value:any,max=120)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
const recipientsFor=(workspace:any)=>[...new Set([workspace?.owner_email,...(Array.isArray(workspace?.admin_emails)?workspace.admin_emails:[])].map(v=>String(v||'').trim().toLowerCase()).filter(v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)))];
const leadsLink=(workspaceId:string,source:string,id:string)=>(process.env.PUBLIC_ORIGIN||'')+'/portal?workspace='+encodeURIComponent(workspaceId)+'&section=leads&lead='+encodeURIComponent(source+':'+id);

async function alertBusiness(workspace:any,subject:string,lines:string[],{send,template,relatedId}:{send:(m:any)=>Promise<any>,template:string,relatedId:string}){
 let sent=0;
 for(const to of recipientsFor(workspace)){try{await send({to,subject,body:lines.join('\n\n'),log:{workspace_id:workspace.id,template,category:'alert',related_id:relatedId}});sent++;}catch{/* recorded in the communications log */}}
 return sent;
}
async function staffAlert(subject:string,lines:string[],relatedId:string,send:(m:any)=>Promise<any>){
 try{
  const {readCareSettings}=await import('./customer-care-settings.ts');
  const settings=await readCareSettings({entities:{PilotSettings:entity('PilotSettings')}});
  for(const to of settings.alert_emails||[])await send({to,subject:(process.env.PUBLIC_ORIGIN?.includes('engage-dev')?'[Dev] ':'')+subject,body:lines.join('\n\n'),log:{template:'staff_alert',category:'staff_alert',related_id:relatedId}}).catch(()=>{});
 }catch{/* never blocks the sweep */}
}

// ---------------------------------------------------------------- H1: unknown reservations

export async function reconcileWorkspace(workspace:any,{now=Date.now(),recover=recoverCallback,send=sendEmail}:{now?:number,recover?:(id:string)=>Promise<any>,send?:(m:any)=>Promise<any>}={}){
 const out={checked:0,reserved:0,released:0,still_unknown:0,alerted:0,errors:0};
 const rows=await entity('CallbackRequest').filter({workspace_id:workspace.id,reservation_state:{$in:['unknown','processing']}},'created_date',200);
 for(const row of rows){
  if(Date.parse(row.processing_until||'')>now)continue;// a booking or recovery is running now
  const passed=!(Date.parse(row.start||'')>now),spent=(Number(row.attempts)||0)>=RECONCILE_LIMIT;
  if(passed||spent){
   if(!row.reconcile_alerted_at){
    const claimed=await atomic('callback-create',async()=>{const fresh=await entity('CallbackRequest').get(row.id);if(fresh.reconcile_alerted_at||!['unknown','processing'].includes(fresh.reservation_state))return null;
     const updated=await entity('CallbackRequest').update(fresh.id,{reconcile_alerted_at:nowIso(),status:'Needs follow-up',failure_reason:passed?'The calendar result could not be confirmed before the time passed. Check the diary and contact the visitor.':'The calendar result could not be confirmed after '+RECONCILE_LIMIT+' attempts. Check the diary and contact the visitor.'});
     await entity('CallbackActivity').create({workspace_id:fresh.workspace_id,request_id:fresh.id,action:'Calendar check stopped; the business was alerted',actor_id:'system',detail:''});return updated;});
    if(claimed){
     const when=row.start?slotLabel(row.start,row.timezone||'Europe/London',row.config?.time_format)+' (UK time)':'the requested time';
     const kind=row.appointment_kind==='appointment'?'appointment':'callback';
     await alertBusiness(workspace,'Check a '+kind+' booking: '+clean(workspace.business_name||'your website',80)+' (ref '+String(row.id).slice(-8).toUpperCase()+')',[
      'A '+kind+' for '+when+' was requested on your website, but the diary did not confirm whether it was booked, and the automatic checks have stopped.',
      'The visitor was told the time is not yet confirmed. Please check your diary and contact them to confirm or arrange a time.',
      'Open the request in Leads: '+leadsLink(workspace.id,'callback',row.id)],{send,template:'booking_unconfirmed',relatedId:row.id});
     console.warn(JSON.stringify({event:'callback_reconciliation_exhausted',requestId:row.id,workspaceId:workspace.id,passed}));
     out.alerted++;
    }
   }
   continue;
  }
  if(Date.parse(row.next_attempt_at||'')>now)continue;
  out.checked++;
  try{
   const after=await recover(row.id);
   if(after?.reservation_state==='reserved')out.reserved++;else if(after?.reservation_state==='none')out.released++;else out.still_unknown++;
  }catch{out.errors++;}
 }
 return out;
}

// ---------------------------------------------------------------- M6: handover emails that never went out

const HANDOVER_KINDS=[['CallbackRequest','callback'],['LeadRequest','enquiry']] as const;
export async function sweepHandovers(workspace:any,{now=Date.now(),queue=queueHandover,send=sendEmail}:{now?:number,queue?:typeof queueHandover,send?:(m:any)=>Promise<any>}={}){
 const out={requeued:0,stalled:0,extra_rounds:0,alerted:0,cancellations:0};
 const since=new Date(now-HANDOVER_WINDOW_MS).toISOString();
 for(const [kind,source] of HANDOVER_KINDS){
  const rows=await entity(kind).filter({workspace_id:workspace.id,created_date:{$gte:since}},'-created_date',500).catch(()=>[]);
  for(const row of rows){
   if(Date.parse(row.created_date||'')>now-HANDOVER_GRACE_MS)continue;
   // A plain browsing enquiry with no contact details is never handed over (shared/handover.ts).
   if(kind==='LeadRequest'&&!row.email&&!row.phone)continue;
   const email=row.handover?.email||{},state=String(email.state||'');
   if(['sent','covered','no_recipient','notice_sent'].includes(state))continue;
   const lastAt=Math.max(Date.parse(row.updated_date||'')||0,...(email.attempts||[]).map((a:any)=>Date.parse(a.at||'')||0));
   let reason='',patch:((h:any)=>any)|null=null;
   // Only requests a visitor sent are handed over (a booking staff add on the Calendar page is not).
   const visitorSent=kind==='CallbackRequest'?row.source==='widget':['enquiry','bd'].includes(String(row.source||''));
   if(!state||state==='queued'){if(visitorSent&&lastAt<now-HANDOVER_GRACE_MS&&String(row.created_date||'')>=neverSentSince())reason='never_sent';}
   else if(state==='sending'){if(lastAt<now-HANDOVER_STALL_MS){reason='stalled';patch=h=>({email:{...h.email,state:'retrying',recipients:(h.email?.recipients||[]).map((r:any)=>['sending','unconfirmed'].includes(r.state)?{...r,state:'pending'}:r)}});}}
   else if(state==='retrying'){if(Date.parse(email.next_attempt_at||'')<now-HANDOVER_GRACE_MS)reason='retry_lost';}
   else if(state==='failed'){
    const rounds=Number(email.extra_rounds)||0;
    if(rounds<HANDOVER_EXTRA_ROUNDS){if(lastAt<now-HANDOVER_EXTRA_GAP_MS){reason='extra_round';patch=h=>({email:{...h.email,state:'retrying',extra_rounds:rounds+1,failures:BACKOFF_MS.length,
     recipients:(h.email?.recipients||[]).map((r:any)=>['failed','sending','unconfirmed'].includes(r.state)?{...r,state:'pending'}:r)}});}}
    else if(!email.alerted_at){
     const claimed=await atomic('handover:'+kind+':'+row.id,async()=>{const fresh=await entity(kind).get(row.id);const h=fresh.handover||{};if(h.email?.alerted_at||h.email?.state!=='failed')return false;await entity(kind).update(row.id,{handover:{...h,email:{...h.email,alerted_at:nowIso()}}});return true;});
     if(claimed){
      const ref=String(row.id).slice(-8).toUpperCase();
      const lines=['A handover email for a new '+(kind==='CallbackRequest'?(row.appointment_kind==='appointment'?'appointment':'callback'):'enquiry')+' on your website could not be delivered, after repeated attempts over several hours.',
       'The visitor’s details are safe in Leads. Please open the request and contact them, then use Resend if you still want the email.','Open the request in Leads: '+leadsLink(workspace.id,source,row.id)];
      await alertBusiness(workspace,'A handover email could not be sent: '+clean(workspace.business_name||'your website',80)+' (ref '+ref+')',lines,{send,template:'handover_failed',relatedId:row.id});
      await staffAlert(clean(workspace.business_name||workspace.id,80)+': handover email failed (ref '+ref+')',['A handover email could not be delivered after every retry. The customer has been alerted and the request shows as failed in their Leads.'],workspace.id,send);
      console.error(JSON.stringify({event:'handover_email_failed_alert',workspaceId:workspace.id,kind,id:row.id}));
      out.alerted++;
     }
    }
   }
   if(!reason)continue;
   if(patch){const change=patch;await atomic('handover:'+kind+':'+row.id,async()=>{const fresh=await entity(kind).get(row.id);const h=fresh.handover||{};await entity(kind).update(row.id,{handover:{...h,...change(h)}});});}
   await queue({workspaceId:workspace.id,kind,id:row.id,requestId:'handover:'+kind+':'+row.id+':sweep:'+reason+':'+Math.floor(now/60_000)});
   if(reason==='stalled')out.stalled++;else if(reason==='extra_round')out.extra_rounds++;else out.requeued++;
  }
 }
 // v0.7 handover L5 safety net: a booking cancelled by any route (including one that did not queue the update) whose
 // team was emailed gets its cancellation update; a failed one is tried again up to CANCEL_MAX_ATTEMPTS times. A
 // 'sending' state is never retried here (it may have arrived), so the update is never sent twice.
 const cancelled=await entity('CallbackRequest').filter({workspace_id:workspace.id,status:'Cancelled',updated_date:{$gte:since}},'-updated_date',200).catch(()=>[]);
 const service={entities:new Proxy({},{get:(_t,name:string)=>entity(name)})};
 for(const row of cancelled){
  const c=row.handover?.cancellation||{};
  if(row.handover?.email?.state!=='sent')continue;
  if(c.state&&!(c.state==='failed'&&(Number(c.attempts)||0)<CANCEL_MAX_ATTEMPTS))continue;
  const result:any=await notifyCancellation(service,{workspaceId:workspace.id,id:row.id,by:c.by||'calendar',send}).catch(()=>null);
  if(result?.state)out.cancellations++;
 }
 return out;
}

// ---------------------------------------------------------------- one run over every active workspace

export async function bookingMaintenance({now=Date.now(),send=sendEmail,probe=true}:{now?:number,send?:(m:any)=>Promise<any>,probe?:boolean}={}){
 const total={workspaces:0,reconcile:{checked:0,reserved:0,released:0,still_unknown:0,alerted:0,errors:0},handovers:{requeued:0,stalled:0,extra_rounds:0,alerted:0},calendars:{reconnect_needed:0},moves:{checked:0,finished:0,reverted:0,errors:0},errors:0};
 // Interrupted booking moves (shared/booking-move.ts), loaded on use so this module keeps its imports.
 const {settleInterruptedMoves}=await import('./booking-move.ts');
 const workspaces=await dbContext.exit(()=>entity('Workspace').filter({status:'active'},'created_date',2000));
 for(const workspace of workspaces){
  if(workspace.customer_state&&!['active','onboarding'].includes(workspace.customer_state))continue;
  total.workspaces++;
  try{
   const r=await reconcileWorkspace(workspace,{now,send});for(const k of Object.keys(r))(total.reconcile as any)[k]+=(r as any)[k];
   const h=await sweepHandovers(workspace,{now,send});for(const k of Object.keys(h))(total.handovers as any)[k]+=(h as any)[k];
   const m=await settleInterruptedMoves(workspace,{now});for(const k of Object.keys(m))(total.moves as any)[k]+=(m as any)[k];
   const c=await checkCalendarHealth(workspace,{probe,now,send});if(c?.state==='reconnect_needed')total.calendars.reconnect_needed++;
  }catch{total.errors++;}
 }
 return total;
}
