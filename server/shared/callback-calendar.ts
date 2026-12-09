import {callbackCalendarToken} from '../runtime/oauth.ts';
import {atomic,entity,dbContext} from '../runtime/store.ts';
import {zoneParts,normaliseHours,slotLabel} from './calendar.ts';
import {hash} from './callback-schema.ts';
import {fail} from '../runtime/errors.ts';
export async function blockedTimes(workspaceId:string){
 if(!workspaceId)return [];const rows=await entity('CalendarException').filter({workspace_id:workspaceId,scope:'callback',active:true},'start_utc',10000);if(rows.length===10000)throw Error('Unavailable time requires review.');return rows.map(row=>({id:row.id,start:row.start_utc,end:row.end_utc,note:row.note||'',allDay:row.all_day===true}));
}
const GOOGLE='https://www.googleapis.com/calendar/v3';
const GRAPH='https://graph.microsoft.com/v1.0';
export const overlaps=(a:any,b:any)=>Date.parse(a.start)<Date.parse(b.end)&&Date.parse(b.start)<Date.parse(a.end);
// v0.7 booking reliability (H1): a throttled (429) or unavailable (5xx) provider is retried with backoff, honouring
// Retry-After. Reads and deletes retry on both. A create (POST) retries only on 429, which the provider sends before it
// does anything; a 5xx or a timeout on a create may already have made the event, so it is left to reconciliation, which
// looks for the event by its transactionId first. A wait longer than RETRY.maxWaitMs is not taken on the visitor's
// request: the error carries retryAfterMs and the reconciliation schedule waits at least that long.
export const RETRY={attempts:3,baseMs:400,maxWaitMs:4000};
export function retryAfterMs(value:any,now=Date.now()){
 const text=String(value??'').trim();if(!text)return null;
 if(/^\d+$/.test(text))return Number(text)*1000;
 const at=Date.parse(text);return Number.isFinite(at)?Math.max(0,at-now):null;
}
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
export async function call(token:string,url:string,options:any={},{sleep=pause}:{sleep?:(ms:number)=>Promise<any>}={}){
 const method=String(options.method||'GET').toUpperCase();
 for(let attempt=1;;attempt++){
  let response:Response;
  try{response=await fetch(url,{...options,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'outlook.timezone="UTC"',...options.headers},signal:AbortSignal.timeout(20000)});}
  catch{
   if(method!=='POST'&&attempt<RETRY.attempts){await sleep(RETRY.baseMs*2**(attempt-1));continue;}
   throw Object.assign(new Error('Calendar provider request failed.'),{providerStatus:0});
  }
  if(response.ok)return response.status===204?{}:response.json() as Promise<any>;
  const wait=retryAfterMs(response.headers.get('retry-after'));
  const retryable=response.status===429||(response.status>=500&&response.status!==501&&method!=='POST');
  if(retryable&&attempt<RETRY.attempts){const delay=wait??RETRY.baseMs*2**(attempt-1);if(delay<=RETRY.maxWaitMs){await response.body?.cancel().catch(()=>{});await sleep(delay);continue;}}
  throw Object.assign(new Error('Calendar provider request failed.'),{providerStatus:response.status,...(wait!=null?{retryAfterMs:wait}:{})});
 }
}
const graphTime=(v:any)=>{const raw=String(v?.dateTime||'');const iso=/Z$|[+-]\d\d:\d\d$/.test(raw)?raw:raw+'Z';if(!Number.isFinite(Date.parse(iso)))throw Error('Calendar returned an invalid time.');return new Date(iso).toISOString();};
export function reservationResult(event:any,provider:string){if(event?.status==='cancelled'||event?.isCancelled)return {...event,cancelled:true};const start=provider==='google-calendar'?event?.start?.dateTime:graphTime(event?.start),end=provider==='google-calendar'?event?.end?.dateTime:graphTime(event?.end);if(!event?.id||!Number.isFinite(Date.parse(start))||!Number.isFinite(Date.parse(end)))throw Error('Calendar reservation could not be verified.');return {id:event.id,start_utc:new Date(start).toISOString(),end_utc:new Date(end).toISOString()};}
// What the diary owner sees on the event: the appointment type (or Appointment, or Callback) and the visitor's name, for
// example "Bridal appointment: Amelia Rose". No email address, phone number or answers are written to the event, which
// is private, has no attendees and sends no invitation; the full details stay in Engage behind the reference.
export function eventText(request:any){
 const type=String(request?.answers?.appointment_type||request?.service_label||(request?.appointment_kind==='appointment'?'Appointment':'Callback')).replace(/\s+/g,' ').trim().slice(0,60)||'Callback';
 const name=String(request?.name||'').replace(/\s+/g,' ').trim().slice(0,100);
 const callback=request?.appointment_kind!=='appointment'&&!request?.answers?.appointment_type&&!request?.service_label;
 return {subject:name?type+': '+name:type,description:'Engage reference '+request.id+'. '+(callback?'This is a callback reservation, not a meeting invitation. ':'')+'Contact details are in Engage.'};
}
export function eventIdentity(id:string){return hash('engage-callback:'+id).slice(0,40);}
// staff:true (v0.7 booking reliability, M7) is a signed-in team member managing an existing booking, for example
// cancelling it: it works while the workspace is paused, as the kill switch never stops staff managing bookings. If the
// diary owner has since lost access, the error carries hostRevoked so the caller can record the cancellation and ask
// the team to remove the diary event by hand.
// probe:true is the publish-time check of a calendar set-up. An internal calendar may be published while the
// workspace is still paused (onboarding finishes paused, and the customer switches the assistant on later); bookings
// themselves (probe false) still need an active workspace.
export async function calendarClient(config:any,{probe=false,staff=false}:{probe?:boolean,staff?:boolean}={}){
 if(config.provider==='internal'){
  const workspaceId=config.host_workspace_id;
  // v0.7 handoff stream: a team calendar person without their own connected calendar has an internal calendar of their own, 'internal:<workspace>:<person>'.
  const host=String(config.host_account_id||'');if(!workspaceId||!(host==='internal:'+workspaceId||/^internal:[^:]+:[A-Za-z0-9_-]{1,64}$/.test(host)&&host.startsWith('internal:'+workspaceId+':')))throw Error('Internal calendar is not configured.');
  const ws=await entity('Workspace').get(workspaceId);if((ws.status!=='active'&&!((probe||staff)&&ws.status==='paused'))||(!staff&&ws.customer_state&&ws.customer_state!=='active'))throw Error('Calendar is unavailable.');
  const rows=async()=>{const list=await entity('CallbackRequest').filter({workspace_id:workspaceId,host_account_id:host},undefined,10000);if(list.length===10000)throw Error('Calendar capacity requires review.');return list;};
  const event=(row:any)=>row.internal_reserved&&row.status!=='Cancelled'?{id:'internal:'+row.id,start_utc:row.start,end_utc:row.reserved_end}:null;
  return {
   busy:async(start:string,end:string)=>(await rows()).filter(r=>r.status!=='Cancelled'&&r.internal_reserved&&overlaps({start,end},{start:r.start,end:r.reserved_end})).map(r=>({start:r.start,end:r.reserved_end})),
   find:async(request:any)=>{const row=await entity('CallbackRequest').get(request.id);if(row.workspace_id!==workspaceId)throw Error('Booking unavailable.');return event(row);},
   reserve:async(request:any)=>atomic('callback-create',async()=>{const row=await entity('CallbackRequest').get(request.id);if(row.workspace_id!==workspaceId)throw Error('Booking unavailable.');if(event(row))return event(row);if(row.reservation_state!=='processing')throw Error('Reservation is no longer active.');const occupied=(await rows()).filter(r=>r.id!==row.id&&['processing','unknown','reserved','cancelling'].includes(r.reservation_state));if(occupied.some(r=>overlaps({start:row.start,end:row.reserved_end},{start:r.start,end:r.reserved_end})))fail(409,'This time is already reserved.');return event(await entity('CallbackRequest').update(row.id,{internal_reserved:true}));}),
   cancel:async(request:any)=>{const row=await entity('CallbackRequest').get(request.id);if(row.workspace_id!==workspaceId)throw Error('Booking unavailable.');await entity('CallbackRequest').update(row.id,{internal_reserved:false});},
  };
 }

 if(config.host_workspace_id){const ws=await entity('Workspace').get(config.host_workspace_id).catch(()=>null),host=await entity('AuthAccount').get(config.host_account_id).catch(()=>null);if(!ws||(ws.status!=='active'&&!(staff&&ws.status==='paused'))||!host||host.disabled||(![ws.owner_email,...(ws.admin_emails||[])].map(v=>String(v).toLowerCase()).includes(String(host.email).toLowerCase())&&host.role!=='admin'))throw Object.assign(Error('Callback host access was revoked.'),{hostRevoked:!!ws});}
 const token=await dbContext.run(undefined,()=>atomic('callback-token:'+config.host_account_id+':'+config.provider,()=>callbackCalendarToken(config.host_account_id,config.provider)));
 return {
  busy:async(start:string,end:string)=>{
   if(config.provider==='google-calendar'){
    const data=await call(token,GOOGLE+'/freeBusy',{method:'POST',body:JSON.stringify({timeMin:start,timeMax:end,timeZone:'UTC',items:[{id:'primary'}]})});
    const calendar=data.calendars?.primary;if(!calendar||calendar.errors?.length||!Array.isArray(calendar.busy))throw Error('Calendar availability is unavailable.');return calendar.busy;
   }
   let url=GRAPH+'/me/calendarView?'+new URLSearchParams({startDateTime:start,endDateTime:end,'$top':'1000','$select':'id,start,end,isCancelled,showAs,transactionId'}),rows:any[]=[];
   for(let page=0;url&&page<10;page++){if(!url.startsWith(GRAPH+'/'))throw Error('Invalid calendar page.');const data=await call(token,url);if(!Array.isArray(data.value))throw Error('Invalid calendar availability.');rows.push(...data.value);url=data['@odata.nextLink'];}
   if(url)throw Error('Calendar range is too large.');
   return rows.filter(e=>!e.isCancelled&&e.showAs!=='free').map(e=>({start:graphTime(e.start),end:graphTime(e.end)}));
  },
  find:async(request:any)=>{
   const identity=eventIdentity(request.id);
   if(config.provider==='google-calendar'){try{return reservationResult(await call(token,GOOGLE+'/calendars/primary/events/'+identity),config.provider);}catch(e:any){if(e.providerStatus===404)return null;throw e;}}
   // v0.7 booking reliability (L1): the event is matched by its transactionId, or, where a tenant's calendarView does not
   // return transactionId, by the Engage reference written at the start of its body (bodyPreview).
   let url=GRAPH+'/me/calendarView?'+new URLSearchParams({startDateTime:request.start,endDateTime:request.reserved_end,'$top':'1000','$select':'id,transactionId,isCancelled,start,end,bodyPreview'});
   const reference='Engage reference '+request.id+'.';
   for(let page=0;url&&page<10;page++){if(!url.startsWith(GRAPH+'/'))throw Error('Invalid calendar page.');const data=await call(token,url);const event=data.value?.find((e:any)=>e.transactionId===identity||(!e.transactionId&&String(e.bodyPreview||'').startsWith(reference)));if(event)return reservationResult(event,config.provider);url=data['@odata.nextLink'];}if(url)throw Error('Calendar recovery could not finish.');return null;
  },
  reserve:async(request:any)=>{
   const identity=eventIdentity(request.id),{subject,description}=eventText(request);
   if(config.provider==='google-calendar')return reservationResult(await call(token,GOOGLE+'/calendars/primary/events?sendUpdates=none',{method:'POST',body:JSON.stringify({id:identity,summary:subject,description,start:{dateTime:request.start},end:{dateTime:request.reserved_end},transparency:'opaque',visibility:'private',extendedProperties:{private:{engageCallback:request.id}}})}),config.provider);
   return reservationResult(await call(token,GRAPH+'/me/events',{method:'POST',body:JSON.stringify({transactionId:identity,subject,body:{contentType:'text',content:description},start:{dateTime:request.start,timeZone:'UTC'},end:{dateTime:request.reserved_end,timeZone:'UTC'},showAs:'busy',sensitivity:'private',isOnlineMeeting:false})}),config.provider);
  },
  // Moving a booking (booking-move.ts): the event keeps its identity and moves to the new start and end. PATCH is
  // safe to repeat, so a lost answer is retried like a read.
  move:async(request:any)=>{
   if(config.provider==='google-calendar')return reservationResult(await call(token,GOOGLE+'/calendars/primary/events/'+encodeURIComponent(request.event_id)+'?sendUpdates=none',{method:'PATCH',body:JSON.stringify({start:{dateTime:request.start},end:{dateTime:request.reserved_end}})}),config.provider);
   return reservationResult(await call(token,GRAPH+'/me/events/'+encodeURIComponent(request.event_id),{method:'PATCH',body:JSON.stringify({start:{dateTime:request.start,timeZone:'UTC'},end:{dateTime:request.reserved_end,timeZone:'UTC'}})}),config.provider);
  },
  cancel:async(request:any)=>{try{await call(token,config.provider==='google-calendar'?GOOGLE+'/calendars/primary/events/'+encodeURIComponent(request.event_id)+'?sendUpdates=none':GRAPH+'/me/events/'+encodeURIComponent(request.event_id),{method:'DELETE'});}catch(e:any){if(![404,410].includes(e.providerStatus))throw e;}}
 };
}
// Walk UTC instants then test local wall time; nonexistent DST times can never be offered.
export function candidateSlots(config:any,now=Date.now()){
 const windows=normaliseHours(config.hours),step=15*60000,first=Math.ceil((now+config.notice_hours*3600000)/step)*step,last=now+config.horizon_days*86400000,slots:any[]=[];
 for(let stamp=first;stamp<last;stamp+=step){const p=zoneParts(new Date(stamp),config.timezone);const end=stamp+(config.duration+config.buffer)*60000;const endP=zoneParts(new Date(end),config.timezone);
  if(endP.date!==p.date||endP.minutes!==p.minutes+config.duration+config.buffer)continue;
  if(!windows.some(w=>w.weekday===p.weekday&&p.minutes>=w.start&&endP.minutes<=w.end))continue;
  slots.push({start:new Date(stamp).toISOString(),end:new Date(stamp+config.duration*60000).toISOString(),reserved_end:new Date(end).toISOString(),label:slotLabel(new Date(stamp).toISOString(),config.timezone,config.time_format)});
 }return slots;
}
// v0.7 booking reliability (H3): the times offered when the visitor has not picked a day. Up to perDay times on each
// open day, spread across that day (on the hour or half hour where there are enough), over as many days as it takes
// to reach total, so a visitor wanting a Saturday sees Saturday rather than a dozen starts on the first free morning.
export const SPREAD={perDay:3,total:30};
export function spreadSlots(slots:any[],timezone:string,{perDay=SPREAD.perDay,total=SPREAD.total}:{perDay?:number,total?:number}={}){
 const days=new Map<string,any[]>();
 for(const slot of slots){const p=zoneParts(new Date(slot.start),timezone);if(!days.has(p.date))days.set(p.date,[]);days.get(p.date)!.push({...slot,_minutes:p.minutes});}
 const out:any[]=[];
 for(const [date,list] of days){
  if(out.length>=total)break;
  const round=list.filter(s=>s._minutes%30===0),pool=round.length>=perDay?round:list,take=Math.min(perDay,pool.length,total-out.length);
  const picked=take<=1?pool.slice(0,take):Array.from({length:take},(_,i)=>pool[Math.round(i*(pool.length-1)/(take-1))]);
  for(const s of [...new Set(picked)]){const {_minutes,...slot}=s;out.push({...slot,day:date});}
 }
 return out;
}
// v0.7 booking reliability (L4): the time zone said with every time a visitor or the team reads.
export function zoneLabel(timezone:any){const zone=String(timezone||'Europe/London');return zone==='Europe/London'?'UK time':zone.replace(/_/g,' ')+' time';}
export function freeSlots(candidates:any[],busy:any[],holds:any[],limit=12){return candidates.filter(s=>![...busy,...holds.map(h=>({start:h.start,end:h.reserved_end}))].some(b=>overlaps({start:s.start,end:s.reserved_end},b))).slice(0,limit);}
