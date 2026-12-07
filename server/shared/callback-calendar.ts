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
async function call(token:string,url:string,options:any={}){
 const response=await fetch(url,{...options,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json',Prefer:'outlook.timezone="UTC"',...options.headers},signal:AbortSignal.timeout(20000)});
 if(!response.ok)throw Object.assign(new Error('Calendar provider request failed.'),{providerStatus:response.status});
 return response.status===204?{}:response.json() as Promise<any>;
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
// probe:true is the publish-time check of a calendar set-up. An internal calendar may be published while the
// workspace is still paused (onboarding finishes paused, and the customer switches the assistant on later); bookings
// themselves (probe false) still need an active workspace.
export async function calendarClient(config:any,{probe=false}:{probe?:boolean}={}){
 if(config.provider==='internal'){
  const workspaceId=config.host_workspace_id;
  // v0.7 handoff stream: a team calendar person without their own connected calendar has an internal calendar of their own, 'internal:<workspace>:<person>'.
  const host=String(config.host_account_id||'');if(!workspaceId||!(host==='internal:'+workspaceId||/^internal:[^:]+:[A-Za-z0-9_-]{1,64}$/.test(host)&&host.startsWith('internal:'+workspaceId+':')))throw Error('Internal calendar is not configured.');
  const ws=await entity('Workspace').get(workspaceId);if((ws.status!=='active'&&!(probe&&ws.status==='paused'))||(ws.customer_state&&ws.customer_state!=='active'))throw Error('Calendar is unavailable.');
  const rows=async()=>{const list=await entity('CallbackRequest').filter({workspace_id:workspaceId,host_account_id:host},undefined,10000);if(list.length===10000)throw Error('Calendar capacity requires review.');return list;};
  const event=(row:any)=>row.internal_reserved&&row.status!=='Cancelled'?{id:'internal:'+row.id,start_utc:row.start,end_utc:row.reserved_end}:null;
  return {
   busy:async(start:string,end:string)=>(await rows()).filter(r=>r.status!=='Cancelled'&&r.internal_reserved&&overlaps({start,end},{start:r.start,end:r.reserved_end})).map(r=>({start:r.start,end:r.reserved_end})),
   find:async(request:any)=>{const row=await entity('CallbackRequest').get(request.id);if(row.workspace_id!==workspaceId)throw Error('Booking unavailable.');return event(row);},
   reserve:async(request:any)=>atomic('callback-create',async()=>{const row=await entity('CallbackRequest').get(request.id);if(row.workspace_id!==workspaceId)throw Error('Booking unavailable.');if(event(row))return event(row);if(row.reservation_state!=='processing')throw Error('Reservation is no longer active.');const occupied=(await rows()).filter(r=>r.id!==row.id&&['processing','unknown','reserved','cancelling'].includes(r.reservation_state));if(occupied.some(r=>overlaps({start:row.start,end:row.reserved_end},{start:r.start,end:r.reserved_end})))fail(409,'This time is already reserved.');return event(await entity('CallbackRequest').update(row.id,{internal_reserved:true}));}),
   cancel:async(request:any)=>{const row=await entity('CallbackRequest').get(request.id);if(row.workspace_id!==workspaceId)throw Error('Booking unavailable.');await entity('CallbackRequest').update(row.id,{internal_reserved:false});},
  };
 }

 if(config.host_workspace_id){const ws=await entity('Workspace').get(config.host_workspace_id).catch(()=>null),host=await entity('AuthAccount').get(config.host_account_id).catch(()=>null);if(!ws||ws.status!=='active'||!host||host.disabled||(![ws.owner_email,...(ws.admin_emails||[])].map(v=>String(v).toLowerCase()).includes(String(host.email).toLowerCase())&&host.role!=='admin'))throw Error('Callback host access was revoked.');}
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
   let url=GRAPH+'/me/calendarView?'+new URLSearchParams({startDateTime:request.start,endDateTime:request.reserved_end,'$top':'1000','$select':'id,transactionId,isCancelled,start,end'});
   for(let page=0;url&&page<10;page++){if(!url.startsWith(GRAPH+'/'))throw Error('Invalid calendar page.');const data=await call(token,url);const event=data.value?.find((e:any)=>e.transactionId===identity);if(event)return reservationResult(event,config.provider);url=data['@odata.nextLink'];}if(url)throw Error('Calendar recovery could not finish.');return null;
  },
  reserve:async(request:any)=>{
   const identity=eventIdentity(request.id),{subject,description}=eventText(request);
   if(config.provider==='google-calendar')return reservationResult(await call(token,GOOGLE+'/calendars/primary/events?sendUpdates=none',{method:'POST',body:JSON.stringify({id:identity,summary:subject,description,start:{dateTime:request.start},end:{dateTime:request.reserved_end},transparency:'opaque',visibility:'private',extendedProperties:{private:{engageCallback:request.id}}})}),config.provider);
   return reservationResult(await call(token,GRAPH+'/me/events',{method:'POST',body:JSON.stringify({transactionId:identity,subject,body:{contentType:'text',content:description},start:{dateTime:request.start,timeZone:'UTC'},end:{dateTime:request.reserved_end,timeZone:'UTC'},showAs:'busy',sensitivity:'private',isOnlineMeeting:false})}),config.provider);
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
export function freeSlots(candidates:any[],busy:any[],holds:any[],limit=12){return candidates.filter(s=>![...busy,...holds.map(h=>({start:h.start,end:h.reserved_end}))].some(b=>overlaps({start:s.start,end:s.reserved_end},b))).slice(0,limit);}
