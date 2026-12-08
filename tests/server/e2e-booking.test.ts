// End-to-end bookings and callbacks on the real API and a real SQLite store, with the provider stub in place of OpenAI
// (it calls booking_options when the visitor asks to book or be called back, as Live does). The bridal workspace comes
// from scripts/e2e-booking-seed.ts. Each test drives the same requests the widget and the console make.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-e2e-booking-'));
const ORIGIN='https://bridal-e2e.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'e'.repeat(48),
 MICROSOFT_CLIENT_ID:'e2e-client',MICROSOFT_CLIENT_SECRET:'e2e-secret-not-real',MICROSOFT_TENANT_ID:'organizations',TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64')});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD,BRIDAL_TYPES}=await import('../../scripts/e2e-booking-seed.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

// Read file by file (a message still being written is skipped, not the whole read) and find new mail by file name, not by
// position: two messages written in the same millisecond can sort either way.
const outboxNames=()=>{try{return readdirSync(join(dir,'outbox')).sort();}catch{return [];}};
const readMail=(name:string)=>{try{return JSON.parse(readFileSync(join(dir,'outbox',name),'utf8'));}catch{return null;}};
const outbox=()=>outboxNames().map(readMail).filter(Boolean);
const mailMark=()=>new Set(outboxNames());
const mailSince=(mark:Set<string>)=>outboxNames().filter(name=>!mark.has(name)).map(readMail).filter(Boolean);
// Team summaries are sent in the background after the visitor's confirmation; wait up to five seconds for one.
async function mailTo(address:string,after:Set<string>,ms=5000){const end=Date.now()+ms;while(Date.now()<end){const found=mailSince(after).find((m:any)=>m.to===address);if(found)return found;await new Promise(r=>setTimeout(r,100));}return null;}
async function post(name:string,body:any,headers:any={}){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,...headers},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
// One visitor: a widget session against one workspace key.
function visitor(key:string){
 const session:any={conversationId:null,sessionToken:null};
 const call=async(name:string,body:any)=>{const result=await post(name,{key,hostOrigin:ORIGIN,...session,...body});if(result.data?.conversationId){session.conversationId=result.data.conversationId;session.sessionToken=result.data.sessionToken||session.sessionToken;}return result;};
 return {session,call,say:(message:string)=>call('converseWithAgent',{message,turnId:randomUUID(),inputMode:'text'})};
}
async function signIn(email:string){
 const login=await fetch(API+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email,password:BRIDAL_PASSWORD})});
 const {access_token:token}=await login.json() as any;assert.ok(token,'the owner can sign in');return token as string;
}
async function owner(workspaceId:string,email=BRIDAL_OWNER){
 const token=await signIn(email);
 return Object.assign((name:string,body:any)=>post(name,{workspaceId,...body},{authorization:'Bearer '+token}),{token});
}
let seeded:any=null;
const bridal=async()=>seeded||(seeded=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_bridal_test_0001'}));

// A business that has not published calendar settings: appointments arrive as requests for the team to confirm.
// (This test first ran against the calendar workspace; it moved here when a published calendar began letting the visitor
// pick the time, which the next test covers.)
test('typed appointment request, no published calendar: the request form is accepted, saved as an appointment request, the team is emailed and the calendar lists it',async()=>{
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_bridal_request_0001',calendar:false});
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Hello, can I book a bridal appointment please?');
 assert.equal(turn.status,200);
 assert.equal(turn.data.bd?.detailsRequired,true,'the appointment form is on screen');
 assert.equal(turn.data.bd?.requestType,'appointment');
 assert.notEqual(turn.data.bd?.bookable,true,'no calendar times without a published calendar');
 assert.doesNotMatch(turn.data.answer,/\b(?:your|what(?:'s| is))\b.{0,20}\b(?:name|email|phone)\b\?/i,'typed chat never asks for contact details');
 const before=mailMark();
 // Before the fix this was refused with "Tell the assistant which service you'd like to discuss before arranging a call."
 const saved=await v.call('manageLeadRequest',{action:'submit',name:'Amelia Rose',email:'amelia@example.invalid',phone:'07700 900123',details:'Bridal appointment',preferredTime:'Saturday morning',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.match(saved.data.message,/appointment request has been saved/);
 const lead=await store.entity('LeadRequest').get(saved.data.id);
 assert.equal(lead.appointment_request,true);assert.equal(lead.callback_state,'requested');assert.equal(lead.workspace_id,workspace.id);
 const team=await mailTo(BRIDAL_OWNER,before);
 assert.ok(team,'the team is emailed');assert.match(team.subject,/Ivory Lane Bridal/);
 const staff=await owner(workspace.id);
 const from=new Date(),to=new Date(Date.now()+14*86400000);
 const listed=await staff('manageInternalCalendar',{action:'list',from:from.toISOString(),to:to.toISOString()});
 assert.equal(listed.status,200);
 assert.ok(listed.data.pending.some((row:any)=>row.id===lead.id),'awaiting confirmation on the Calendar page');
});

test('typed appointment request, published calendar: the visitor picks a time, it is booked as an appointment, emailed and shown on the Calendar page',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Hello, can I book a bridal appointment please?');
 assert.equal(turn.data.bd?.requestType,'appointment');assert.equal(turn.data.bd?.bookable,true,'the appointment form offers calendar times');
 const again=await v.say('It is for my wedding in June');
 assert.equal(again.data.bd?.requestType,'appointment','a later turn keeps the appointment form, it does not turn into a callback');
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.equal(times.status,200,JSON.stringify(times.data));assert.ok(times.data.slots.length>0);
 const before=mailMark();
 const saved=await v.call('manageCallbacks',{action:'submit',name:'Cara Lane',email:'cara@example.invalid',phone:'07700900789',answers:{appointment_type:'Bridal appointment'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.status,'Scheduled');
 assert.match(saved.data.message,/^You're booked in for .+\. We'll send a confirmation by email\.$/);
 assert.equal(saved.data.nextStep,undefined,'a booked appointment ends on its confirmation line');
 const row=await store.entity('CallbackRequest').get(saved.data.requestId);
 assert.equal(row.appointment_kind,'appointment');assert.equal(row.reservation_state,'reserved');
 assert.ok(await mailTo('cara@example.invalid',before),'the visitor is emailed');
 const staff=await owner(workspace.id);
 const listed=await staff('manageInternalCalendar',{action:'list',from:new Date().toISOString(),to:new Date(Date.now()+21*86400000).toISOString()});
 const item=listed.data.items.find((i:any)=>i.id===row.id);
 assert.ok(item,'on the Calendar page');assert.equal(item.kind,'appointment');
});

test('typed callback request: the callback form offers calendar times, reserves one and emails the visitor and the team',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Could you call me back about my dress please?');
 assert.equal(turn.data.bd?.requestType,'callback');
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.equal(times.status,200,JSON.stringify(times.data));assert.ok(times.data.slots.length>0);
 const before=mailMark();
 const saved=await v.call('manageCallbacks',{action:'submit',name:'Beth Green',email:'beth@example.invalid',phone:'07700900456',answers:{appointment_type:'Fitting'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.status,'Scheduled');
 assert.ok(await mailTo('beth@example.invalid',before),'the visitor is emailed');
 assert.ok(await mailTo(BRIDAL_OWNER,before),'the team is emailed');
});

// ---------------------------------------------------------------------------------------------------------------------
// Microsoft 365 Outlook as the diary (the bridal retailer's calendar). Graph and the Microsoft identity platform are a
// stub inside this process: every other request goes to the real network stack unchanged. The stub keeps the diary's
// events, pages /me/calendarView two events at a time over @odata.nextLink, accepts only the current access token, and
// can fail the next matching request with a chosen status or "lose" the response to an event it did create.
const GRAPH='https://graph.microsoft.com/v1.0';
const graph:any={events:[],failNext:[],failRefresh:false,loseNextPost:false,me:'',token:'',issued:0,refreshes:0,posts:0,deletes:0,pages:0,codes:[]};
const realFetch=globalThis.fetch;
const graphTime=(iso:string)=>({dateTime:new Date(iso).toISOString().replace('Z','').replace(/\.(\d{3})$/,'.$10000'),timeZone:'UTC'});
const json=(status:number,body:any)=>new Response(status===204?null:JSON.stringify(body),{status,headers:{'content-type':'application/json'}});
globalThis.fetch=(async(input:any,init:any={})=>{
 const url=new URL(String(input instanceof Request?input.url:input));
 if(url.hostname==='login.microsoftonline.com'){
  const form=new URLSearchParams(String(init.body||''));
  assert.match(url.pathname,/^\/organizations\/oauth2\/v2\.0\/token$/);assert.equal(form.get('client_id'),'e2e-client');
  if(form.get('grant_type')==='authorization_code'){graph.codes.push(form.get('code'));assert.ok(form.get('code_verifier'),'PKCE verifier sent');}
  else{assert.equal(form.get('grant_type'),'refresh_token');assert.equal(form.get('refresh_token'),'refresh-1');if(graph.failRefresh)return json(400,{error:'invalid_grant'});graph.refreshes++;}
  graph.token='graph-access-'+(++graph.issued);
  return json(200,{token_type:'Bearer',access_token:graph.token,refresh_token:'refresh-1',expires_in:3600,scope:'Calendars.ReadWrite User.Read offline_access'});
 }
 if(url.hostname!=='graph.microsoft.com')return realFetch(input,init);
 const method=String(init.method||'GET').toUpperCase(),path=url.pathname.replace(/^\/v1\.0/,'');
 if(String(init.headers?.Authorization||'')!=='Bearer '+graph.token)return json(401,{error:{code:'InvalidAuthenticationToken'}});
 const fault=graph.failNext.findIndex((f:any)=>f.method===method&&path.startsWith(f.path));
 if(fault>=0){const [{status}]=graph.failNext.splice(fault,1);return json(status,{error:{code:status===429?'TooManyRequests':'ServiceUnavailable'}});}
 if(path==='/me')return json(200,{mail:graph.me,userPrincipalName:graph.me});
 if(path==='/me/calendarView'&&method==='GET'){
  const start=Date.parse(url.searchParams.get('startDateTime')||''),end=Date.parse(url.searchParams.get('endDateTime')||'');
  if(url.searchParams.has('$skiptoken'))graph.pages++;
  const skip=Number(url.searchParams.get('$skiptoken')||0);
  const inRange=graph.events.filter((e:any)=>Date.parse(e.start_utc)<end&&start<Date.parse(e.end_utc));
  const page=inRange.slice(skip,skip+2).map((e:any)=>({id:e.id,transactionId:e.transactionId,isCancelled:false,showAs:e.showAs||'busy',start:graphTime(e.start_utc),end:graphTime(e.end_utc)}));
  const next=skip+2<inRange.length?(()=>{const link=new URL(url);link.searchParams.set('$skiptoken',String(skip+2));return link.href;})():undefined;
  return json(200,{value:page,...(next?{'@odata.nextLink':next}:{})});
 }
 if(path==='/me/events'&&method==='POST'){
  graph.posts++;const body=JSON.parse(String(init.body));
  assert.equal(body.start.timeZone,'UTC');assert.equal(body.sensitivity,'private');assert.equal(body.attendees,undefined,'no invitation is sent');
  const event={id:'evt-'+graph.posts,transactionId:body.transactionId,subject:body.subject,body:body.body.content,start_utc:new Date(body.start.dateTime).toISOString(),end_utc:new Date(body.end.dateTime).toISOString()};
  graph.events.push(event);
  if(graph.loseNextPost){graph.loseNextPost=false;return json(503,{error:{code:'ServiceUnavailable'}});}
  return json(201,{id:event.id,transactionId:event.transactionId,start:graphTime(event.start_utc),end:graphTime(event.end_utc)});
 }
 const del=/^\/me\/events\/(.+)$/.exec(path);
 if(del&&method==='DELETE'){graph.deletes++;graph.events=graph.events.filter((e:any)=>e.id!==decodeURIComponent(del[1]));return json(204,{});}
 return json(404,{error:{code:'ErrorItemNotFound'}});
}) as any;

const DIARY='diary@ivorylane-e2e.invalid';
let outlookSeed:any=null;
async function connectOutlook(staff:any,microsoftAccount:string){
 graph.me=microsoftAccount;
 const start=await realFetch(API+'/api/oauth/outlook/start',{headers:{authorization:'Bearer '+staff.token}});
 assert.equal(start.status,200);
 const {url}=await start.json() as any,authorize=new URL(url);
 assert.equal(authorize.hostname,'login.microsoftonline.com');assert.match(authorize.searchParams.get('scope')||'',/Calendars\.ReadWrite/);assert.equal(authorize.searchParams.get('code_challenge_method'),'S256');
 const state=authorize.searchParams.get('state');
 return realFetch(API+'/api/oauth/outlook/callback?code=code-'+Math.random().toString(36).slice(2)+'&state='+state,{redirect:'manual',headers:{cookie:'engage_oauth='+state,authorization:'Bearer '+staff.token}});
}
async function outlookBridal(){
 if(outlookSeed)return outlookSeed;
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_bridal_outlook_0001',owner:DIARY,duration:45});
 const staff=await owner(workspace.id,DIARY);
 // 1. Connecting: the Microsoft account must be the signed-in Engage user's own.
 const wrong=await connectOutlook(staff,'someone.else@ivorylane-e2e.invalid');
 assert.equal(wrong.status,403,'a different Microsoft account is refused');
 assert.equal((await store.entity('OAuthConnection').filter({provider:'outlook'})).length,0);
 const connected=await connectOutlook(staff,DIARY);
 assert.equal(connected.status,302);
 const [connection]=await store.entity('OAuthConnection').filter({provider:'outlook'});
 assert.ok(connection,'the connection is stored');assert.doesNotMatch(JSON.stringify(connection),/graph-access-|refresh-1/,'tokens are stored encrypted');
 // Publish Outlook as the diary: publishing reads free/busy once.
 const current=(await staff('manageCallbacks',{action:'getConfig'})).data.draft.config;
 const saved=await staff('manageCallbacks',{action:'saveDraft',scope:'availability',inherit:false,config:{...current,provider:'outlook'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const published=await staff('manageCallbacks',{action:'publish'});
 assert.equal(published.status,200,JSON.stringify(published.data));
 assert.equal(published.data.published.config.provider,'outlook');
 // The customer chooses to book into the Outlook diary: allowed now it is connected and a test read succeeds.
 const chosen=await staff('manageCallbacks',{action:'setHandling',value:'diary'});
 assert.equal(chosen.status,200,JSON.stringify(chosen.data));assert.equal(chosen.data.handling.effective,'diary');
 outlookSeed={workspace,staff};return outlookSeed;
}

test('Outlook: connect, read free/busy over pages, book with a transactionId, the event names the type and visitor only',async()=>{
 const {workspace}=await outlookBridal();
 const v=visitor(workspace.embed_key);
 await v.say('Please can you call me back about a fitting?');
 // Three busy events in the diary: more than one calendarView page.
 const first=await v.call('manageCallbacks',{action:'availability'});
 assert.equal(first.status,200,JSON.stringify(first.data));
 const [a,b,c]=first.data.slots;
 graph.events.push(...[a,b,c].map((slot:any,i:number)=>({id:'busy-'+i,transactionId:'',subject:'Private',start_utc:slot.start,end_utc:new Date(Date.parse(slot.start)+30*60000).toISOString()})));
 await new Promise(r=>setTimeout(r,10_100));// the widget may refresh times once every ten seconds
 const pagesBefore=graph.pages;
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.ok(graph.pages>pagesBefore,'free/busy followed @odata.nextLink');
 for(const slot of [a,b,c])assert.ok(!times.data.slots.some((s:any)=>s.start===slot.start),'busy time in Outlook is not offered');
 const before=mailMark();
 const booked=await v.call('manageCallbacks',{action:'submit',name:'Beth Green',email:'beth@example.invalid',phone:'07700900456',answers:{appointment_type:'Fitting'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(booked.status,200,JSON.stringify(booked.data));assert.equal(booked.data.status,'Scheduled');
 const row=await store.entity('CallbackRequest').get(booked.data.requestId);
 const {eventIdentity}=await import('../../server/shared/callback-calendar.ts');
 const event=graph.events.find((e:any)=>e.transactionId===eventIdentity(row.id));
 assert.ok(event,'the diary event carries the transactionId');
 assert.equal(event.subject,'Fitting: Beth Green');
 assert.doesNotMatch(event.subject+' '+event.body,/beth@example|07700/,'no email or phone in the diary event');
 assert.equal(event.start_utc,row.start);
 assert.ok(await mailTo('beth@example.invalid',before),'the visitor is emailed');
});

test('Outlook: a lost Graph response is recovered by transactionId without a second event; cancel and rebook release and reserve',async()=>{
 const {workspace,staff}=await outlookBridal();
 const v=visitor(workspace.embed_key);
 await v.say('Could you call me back please?');
 const times=await v.call('manageCallbacks',{action:'availability'});
 graph.loseNextPost=true;const postsBefore=graph.posts;
 const saved=await v.call('manageCallbacks',{action:'submit',name:'Cara Lane',email:'cara@example.invalid',phone:'07700900789',answers:{appointment_type:'Bridal appointment'},start:times.data.slots[5].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(saved.status,200,'the visitor gets a saved request, not an error');
 assert.equal(saved.data.pending,true);assert.match(saved.data.message,/saved, but the calendar reservation is not yet confirmed/);
 assert.doesNotMatch(saved.data.message,/(?:callback|appointment) is (?:scheduled|booked)/,'never claims a booking that is not verified');
 let row=await store.entity('CallbackRequest').get(saved.data.requestId);
 assert.equal(row.reservation_state,'unknown');
 // The recovery window opens (it normally waits three minutes), then staff (or scripts/recover-callbacks.ts) recover.
 await store.entity('CallbackRequest').update(row.id,{next_attempt_at:new Date(Date.now()-1000).toISOString(),processing_until:''});
 const recovered=await staff('manageCallbacks',{action:'recover',requestId:row.id});
 assert.equal(recovered.status,200,JSON.stringify(recovered.data));
 row=await store.entity('CallbackRequest').get(row.id);
 assert.equal(row.reservation_state,'reserved');assert.equal(row.status,'Scheduled');
 assert.equal(graph.posts,postsBefore+1,'found by transactionId: no second POST');
 assert.equal(graph.events.filter((e:any)=>e.start_utc===row.start&&e.transactionId).length,1,'not double-booked');
 assert.equal(graph.events.find((e:any)=>e.id===row.event_id)?.subject,'Bridal appointment: Cara Lane');
 // The visitor cancels in the same chat (asked, then confirmed): the Outlook event is deleted.
 const ask=await v.say('Please cancel my callback');
 assert.match(ask.data.answer,/Do you want me to cancel/);
 const done=await v.say('yes');
 assert.match(done.data.answer,/has been cancelled/,done.data.answer);
 assert.ok(!graph.events.some((e:any)=>e.id===row.event_id),'the diary event is removed');
 // Rebooking another offered time in the same chat (there is no one-step move for a callback request).
 const again=await v.call('manageCallbacks',{action:'submit',name:'Cara Lane',email:'cara@example.invalid',phone:'07700900789',answers:{appointment_type:'Bridal appointment'},start:times.data.slots[6].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(again.data.status,'Scheduled',JSON.stringify(again.data));
 // Staff cancel from the console also deletes the event.
 const second=await store.entity('CallbackRequest').get(again.data.requestId);
 const deletes=graph.deletes;
 const cancelled=await staff('manageCallbacks',{action:'status',requestId:second.id,status:'Cancelled'});
 assert.equal(cancelled.status,200,JSON.stringify(cancelled.data));assert.equal(graph.deletes,deletes+1);
});

test('Outlook: an expired access token is refreshed before Graph is called',async()=>{
 const {workspace}=await outlookBridal();
 const [connection]=await store.entity('OAuthConnection').filter({provider:'outlook'});
 await store.entity('OAuthConnection').update(connection.id,{expires_at:new Date(Date.now()-60_000).toISOString()});
 const old=graph.token,refreshes=graph.refreshes;
 const v=visitor(workspace.embed_key);await v.say('Call me back please');
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.equal(times.status,200);assert.ok(times.data.slots.length>0,'times offered with the refreshed token');
 assert.equal(graph.refreshes,refreshes+1);assert.notEqual(graph.token,old);
 const fresh=(await store.entity('OAuthConnection').filter({provider:'outlook'}))[0];
 assert.ok(Date.parse(fresh.expires_at)>Date.now()+3000_000,'the new expiry is stored');
});

for(const status of [401,429,503]){
 test('Outlook: Graph '+status+' on free/busy or on booking ends in a saved callback request, never an error',async()=>{
  const {workspace}=await outlookBridal();
  // Free/busy fails: no times are shown, the visitor can still send a request for the team to arrange.
  const v=visitor(workspace.embed_key);await v.say('Can you call me back?');
  // A throttled or unavailable Graph is retried (booking reliability H1): fail every attempt so the failure is seen.
  const {RETRY}=await import('../../server/shared/callback-calendar.ts');
  const tries=(method:string)=>status===401||(method==='POST'&&status!==429)?1:RETRY.attempts;
  for(let i=0;i<tries('GET');i++)graph.failNext.push({method:'GET',path:'/me/calendarView',status});
  const times=await v.call('manageCallbacks',{action:'availability'});
  assert.equal(times.status,200);assert.deepEqual(times.data.slots,[]);assert.match(times.data.reason,/manual follow-up/);
  const manual=await v.call('manageCallbacks',{action:'submit',name:'Dana Fox',email:'dana@example.invalid',phone:'07700900111',answers:{appointment_type:'Fitting'},preferredTime:'Weekday afternoon',idempotencyKey:randomUUID(),consent:true,confirmed:true});
  assert.equal(manual.status,200,JSON.stringify(manual.data));assert.match(manual.data.message,/callback request has been saved/);
  // Booking write fails: the request is saved for the team to check and the visitor is told it is not yet confirmed.
  const w=visitor(workspace.embed_key);await w.say('Please call me back');
  const offered=await w.call('manageCallbacks',{action:'availability'});
  assert.ok(offered.data.slots.length>0);
  for(let i=0;i<tries('POST');i++)graph.failNext.push({method:'POST',path:'/me/events',status});
  const saved=await w.call('manageCallbacks',{action:'submit',name:'Eve Hart',email:'eve@example.invalid',phone:'07700900222',answers:{appointment_type:'Fitting'},start:offered.data.slots.at(-1).start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  assert.doesNotMatch(saved.data.message,/(?:callback|appointment) is (?:scheduled|booked)/);
  const row=await store.entity('CallbackRequest').get(saved.data.requestId);
  assert.equal(row.status,'Needs follow-up');
 });
}

test('Europe/London across both clock changes: offered times and the Graph event times are true local hours',async()=>{
 const {candidateSlots}=await import('../../server/shared/callback-calendar.ts');
 const config={timezone:'Europe/London',duration:45,buffer:0,notice_hours:1,horizon_days:7,hours:['1:09:00-17:30','6:10:00-16:00'],time_format:'24h'};
 // Spring forward, Sunday 28/03/2027: Saturday is GMT (10:00 = 10:00Z), Monday is BST (09:00 = 08:00Z).
 const spring=candidateSlots(config,Date.parse('2027-03-26T12:00:00Z'));
 assert.equal(spring.find((s:any)=>s.start.startsWith('2027-03-27'))?.start,'2027-03-27T10:00:00.000Z');
 assert.equal(spring.find((s:any)=>s.start.startsWith('2027-03-29'))?.start,'2027-03-29T08:00:00.000Z');
 // Fall back, Sunday 25/10/2026: Saturday is BST (10:00 = 09:00Z), Monday is GMT (09:00 = 09:00Z).
 const autumn=candidateSlots(config,Date.parse('2026-10-23T12:00:00Z'));
 assert.equal(autumn.find((s:any)=>s.start.startsWith('2026-10-24'))?.start,'2026-10-24T09:00:00.000Z');
 assert.equal(autumn.find((s:any)=>s.start.startsWith('2026-10-26'))?.start,'2026-10-26T09:00:00.000Z');
 // Last slot of a BST Saturday ends at 16:00 local (15:00Z) and never runs past closing.
 const saturday=autumn.filter((s:any)=>s.start.startsWith('2026-10-24'));
 assert.equal(saturday.at(-1).end,'2026-10-24T15:00:00.000Z');
 // Graph busy times come back in UTC without an offset (Prefer: outlook.timezone="UTC") and are read as UTC.
 const {reservationResult}=await import('../../server/shared/callback-calendar.ts');
 assert.equal(reservationResult({id:'x',start:graphTime('2027-03-29T08:00:00Z'),end:graphTime('2027-03-29T08:45:00Z')},'outlook').start_utc,'2027-03-29T08:00:00.000Z');
});

test('the diary event text: appointment type and name, a plain callback label, never contact details',async()=>{
 const {eventText}=await import('../../server/shared/callback-calendar.ts');
 assert.equal(eventText({id:'r1',name:'Amelia Rose',email:'a@example.invalid',phone:'07700900123',answers:{appointment_type:'Bridal appointment'}}).subject,'Bridal appointment: Amelia Rose');
 assert.equal(eventText({id:'r2',name:'Amelia Rose',appointment_kind:'appointment'}).subject,'Appointment: Amelia Rose');
 const callback=eventText({id:'r3',name:'Sam Lee',phone:'07700900999',answers:{}});
 assert.equal(callback.subject,'Callback: Sam Lee');assert.match(callback.description,/callback reservation, not a meeting invitation/);
 assert.doesNotMatch(JSON.stringify(eventText({id:'r4',name:'X',email:'x@example.invalid',phone:'07700900000',answers:{appointment_type:'Fitting'}})),/example\.invalid|07700/);
});

// ---------------------------------------------------------------------------------------------------------------------
// Edge cases on the internal calendar (no Outlook, no team calendars), each in its own workspace so they cannot meet.
const LONDON=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const londonParts=(iso:string)=>Object.fromEntries(LONDON.formatToParts(new Date(iso)).map(p=>[p.type,p.value]));
const minutes=(hhmm:string)=>Number(hhmm.slice(0,2))*60+Number(hhmm.slice(3,5));
async function edgeWorkspace(key:string){const seededEdge=await seedBridalWorkspace({origin:ORIGIN,embedKey:key,owner:key+'@bridal-e2e.invalid'});return {...seededEdge,staff:await owner(seededEdge.workspace.id,key+'@bridal-e2e.invalid')};}
async function callbackVisitor(key:string){const v=visitor(key);await v.say('Could you call me back please?');const times=await v.call('manageCallbacks',{action:'availability'});assert.equal(times.status,200,JSON.stringify(times.data));return {v,slots:times.data.slots as any[]};}
const submitTo=(v:any,start:string,idempotencyKey=randomUUID(),name='Dana Hart')=>v.call('manageCallbacks',{action:'submit',name,email:'dana@example.invalid',phone:'07700900321',answers:{appointment_type:'Fitting'},start,idempotencyKey,consent:true,confirmed:true});

test('closed day and outside hours: no Sunday time, nothing before opening, after closing or inside the notice period',async()=>{
 const {workspace}=await edgeWorkspace('ek_edge_hours_0001');
 const {slots}=await callbackVisitor(workspace.embed_key);
 assert.ok(slots.length>0);
 const open:any={Mon:[540,1050],Tue:[540,1050],Wed:[540,1050],Thu:[540,1050],Fri:[540,1050],Sat:[600,960]};
 for(const slot of slots){
  const start=londonParts(slot.start),end=londonParts(slot.end||new Date(Date.parse(slot.start)+90*60000).toISOString());
  assert.notEqual(start.weekday,'Sun','closed on Sunday: '+slot.start);
  const [opens,closes]=open[start.weekday];
  assert.ok(minutes(start.hour+':'+start.minute)>=opens,'not before opening: '+slot.start);
  assert.ok(minutes(end.hour+':'+end.minute)<=closes&&end.weekday===start.weekday,'ends by closing: '+slot.start);
  assert.ok(Date.parse(slot.start)>=Date.now()+2*3600000-60000,'two hours notice: '+slot.start);
 }
});

test('a time taken between offer and confirm is refused for the second visitor, and double submit makes one booking',async()=>{
 const {workspace}=await edgeWorkspace('ek_edge_race_0001');
 const first=await callbackVisitor(workspace.embed_key),second=await callbackVisitor(workspace.embed_key);
 const start=first.slots[0].start;assert.equal(second.slots[0].start,start,'both were offered the same time');
 // The same visitor presses Confirm twice at once: one booking, the same answer both times.
 const key=randomUUID();
 const [a,b]=await Promise.all([submitTo(first.v,start,key),submitTo(first.v,start,key)]);
 assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(b.status,200,JSON.stringify(b.data));
 assert.equal(a.data.requestId,b.data.requestId,'double submit returns the same request');
 const rows=await store.entity('CallbackRequest').filter({workspace_id:workspace.id});
 assert.equal(rows.length,1,'one booking');assert.equal(rows[0].status,'Scheduled');
 // Team calendars are off by default: the booking stays on the business's own calendar.
 assert.equal(rows[0].host_account_id,'internal:'+workspace.id);
 // The second visitor confirms the time that has just gone.
 const late=await submitTo(second.v,start,randomUUID(),'Eve Long');
 assert.notEqual(late.data?.status,'Scheduled','the taken time is never booked twice');
 assert.match(JSON.stringify(late.data),/taken|no longer available|choose another/i,JSON.stringify(late.data));
 const reserved=(await store.entity('CallbackRequest').filter({workspace_id:workspace.id})).filter((r:any)=>r.start===start&&r.reservation_state==='reserved');
 assert.equal(reserved.length,1,'still one reservation at that time');
 const again=await callbackVisitor(workspace.embed_key);
 assert.ok(!again.slots.some((s:any)=>s.start===start),'the taken time is no longer offered');
});

test('blocked time is not offered and cannot be booked; cancelling from the console frees the time',async()=>{
 const {workspace,staff}=await edgeWorkspace('ek_edge_block_0001');
 const {v,slots}=await callbackVisitor(workspace.embed_key);
 const target=slots[0].start,local=new Date(target).toLocaleString('sv-SE',{timeZone:'Europe/London'}).replace(' ','T').slice(0,16);
 const endLocal=new Date(Date.parse(target)+90*60000).toLocaleString('sv-SE',{timeZone:'Europe/London'}).replace(' ','T').slice(0,16);
 const blocked=await staff('manageInternalCalendar',{action:'block',localStart:local,localEnd:endLocal,note:'Staff training'});
 assert.equal(blocked.status,200,JSON.stringify(blocked.data));
 // Availability can be refreshed only every few seconds per conversation, so a fresh visitor checks it.
 const after={data:{slots:(await callbackVisitor(workspace.embed_key)).slots}};
 assert.ok(!after.data.slots.some((s:any)=>s.start===target),'the blocked time is not offered');
 const refused=await submitTo(v,target);
 assert.notEqual(refused.data?.status,'Scheduled','the blocked time is not booked from an old offer');
 // A booking at another time, cancelled by staff in the console, frees its time again.
 // Offers are spread across days (H3), so two visitors' lists differ: book a time this visitor was offered too.
 const other=after.data.slots.find((s:any)=>slots.some((o:any)=>o.start===s.start))!;
 const booked=await submitTo(v,other.start,randomUUID(),'Fay Moss');
 assert.equal(booked.data.status,'Scheduled',JSON.stringify(booked.data));
 const freed=other.start;
 assert.ok(!(await callbackVisitor(workspace.embed_key)).slots.some((s:any)=>s.start===freed));
 const cancelled=await staff('manageCallbacks',{action:'status',requestId:booked.data.requestId,status:'Cancelled'});
 assert.equal(cancelled.status,200,JSON.stringify(cancelled.data));
 const row=await store.entity('CallbackRequest').get(booked.data.requestId);
 assert.equal(row.status,'Cancelled');assert.notEqual(row.reservation_state,'reserved');
 const v2=await callbackVisitor(workspace.embed_key);
 assert.ok(v2.slots.some((s:any)=>s.start===freed),'the cancelled time is offered again');
});

test('kill switch turned off mid-booking: the confirm is refused, nothing is booked or claimed; back on, booking works',async()=>{
 const {workspace,staff}=await edgeWorkspace('ek_edge_kill_0001');
 const {v,slots}=await callbackVisitor(workspace.embed_key);
 const off=await staff('manageAssistantSwitch',{action:'setCustomer',on:false,confirm:true,reason:'e2e'});
 assert.equal(off.status,200,JSON.stringify(off.data));
 const refused=await submitTo(v,slots[0].start);
 assert.equal(refused.status,403);assert.equal(refused.data.switchedOff,true);
 assert.doesNotMatch(JSON.stringify(refused.data),/booked|scheduled/i,'never claims a booking');
 assert.equal((await store.entity('CallbackRequest').filter({workspace_id:workspace.id})).length,0,'nothing saved');
 const turn=await v.say('Hello?');assert.equal(turn.status,403);
 await staff('manageAssistantSwitch',{action:'setCustomer',on:true});
 const saved=await submitTo(v,slots[0].start);
 assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.status,'Scheduled');
});

test('no calendar connected: the Calendar page lists Outlook and Google as not connected and internal times still work',async()=>{
 const {workspace,staff}=await edgeWorkspace('ek_edge_noconn_0001');
 const listed=await staff('manageInternalCalendar',{action:'list',from:new Date().toISOString(),to:new Date(Date.now()+14*86400000).toISOString()});
 assert.equal(listed.status,200,JSON.stringify(listed.data));
 assert.deepEqual(listed.data.connections.map((c:any)=>[c.provider,c.connected]),[['outlook',false],['google-calendar',false]]);
 assert.equal(listed.data.availability.provider,'internal');assert.ok(listed.data.availability.slots.length>0);
 const {teamCalendarsActive}=await import('../../server/shared/team-calendars.ts');
 assert.equal(await teamCalendarsActive(workspace.id),false,'team calendars are off by default');
});

// ---------------------------------------------------------------------------------------------------------------------
// Live voice: the real Live voice session (server/runtime/live-voice.ts) with the provider replaced by a fake Realtime
// socket. Events are the ones OpenAI Realtime sends; the tools run for real against this workspace.
test('Live voice: booking_options opens the appointment form, record_details fills it by voice, the visitor picks a time and it is booked',async()=>{
 const {EventEmitter}=await import('node:events');
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const {workspace}=await edgeWorkspace('ek_voice_book_0001');
 const v=visitor(workspace.embed_key);await v.say('Hello');
 let socket:any;const sent:any[]=[];
 class FakeRealtime extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const conversation=await store.entity('Conversation').get(v.session.conversationId);
 const result:any=await startLiveVoice(new Request(API+'/api/functions/manageLiveVoice'),{sdp:'offer',key:workspace.embed_key,sessionToken:v.session.sessionToken},{apiKey:'stub-key',workspace},conversation,
  {Socket:FakeRealtime,openLiveCall:async()=>({url:'wss://realtime.invalid/call',sdp:'answer',hangup:async()=>{}})});
 const entry=findLiveVoice(result.id,result.secret,workspace.id,conversation.id);
 const emit=async(event:any)=>{socket.emit('message',Buffer.from(JSON.stringify(event)));await new Promise(r=>setTimeout(r,50));};
 const call=(name:string,args:any,id:string)=>({type:'function_call',name,call_id:id,arguments:JSON.stringify(args)});
 const say=(text:string)=>({type:'message',role:'assistant',content:[{type:'output_audio',transcript:text}]});
 const turn=async(heard:string,...responses:any[][])=>{const before=entry.turns.length;await emit({type:'conversation.item.input_audio_transcription.completed',transcript:heard});
  for(const output of responses)await emit({type:'response.done',response:{status:'completed',output}});
  for(let i=0;i<50&&entry.turns.length===before;i++)await new Promise(r=>setTimeout(r,50));return entry.turns.at(-1);};
 // 1. The visitor asks for an appointment: Live looks up how to book; the form opens on screen as a bookable appointment.
 const first=await turn('I would like to book a bridal appointment please',[call('booking_options',{},'c1')],[say('Lovely. Can I take your name?')]);
 const output=sent.find(e=>e.item?.type==='function_call_output'&&e.item.call_id==='c1');
 assert.ok(output,'the tool answered Live');assert.match(output.item.output,/choose a time from the free times/);assert.doesNotMatch(output.item.output,/team will confirm a time/);
 assert.equal(first.reply.bd?.requestType,'appointment');assert.equal(first.reply.bd?.bookable,true);assert.equal(first.reply.bd?.detailsRequired,true);
 // 2. Details given by voice are saved and put into the form for the visitor to check.
 const second=await turn('It is Grace Hill, grace at example dot invalid, and my number is 07700 900654',
  [call('record_details',{details:[{detail:'name',value:'Grace Hill'},{detail:'email',value:'grace@example.invalid'},{detail:'phone',value:'07700 900654'}]},'c2'),say('Thank you, Grace. Please choose a time in the form on your screen.')]);
 assert.equal(second.reply.bd?.requestType,'appointment','still the appointment form');
 assert.equal(second.reply.bd?.prefill?.name,'Grace Hill');assert.equal(second.reply.bd?.prefill?.email,'grace@example.invalid');assert.match(String(second.reply.bd?.prefill?.phone),/7700\s?900654/);
 const fresh=await store.entity('Conversation').get(conversation.id);
 assert.ok(fresh.live_booking_at);assert.equal(fresh.guided_request_type,'appointment');
 // 3. The visitor picks a time in the form and confirms: an appointment, on the calendar, the visitor emailed.
 const times=await v.call('manageCallbacks',{action:'availability'});assert.ok(times.data.slots?.length>0,JSON.stringify(times.data));
 const before=mailMark();
 const saved=await v.call('manageCallbacks',{action:'submit',name:'Grace Hill',email:'grace@example.invalid',phone:'07700900654',answers:{appointment_type:'Bridal appointment'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(saved.data.status,'Scheduled',JSON.stringify(saved.data));
 assert.equal((await store.entity('CallbackRequest').get(saved.data.requestId)).appointment_kind,'appointment');
 assert.ok(await mailTo('grace@example.invalid',before),'the visitor is emailed');
 entry.close();
});

test('Live voice: "call me back" opens the callback form and keeps it a callback',async()=>{
 const {EventEmitter}=await import('node:events');
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const {workspace}=await edgeWorkspace('ek_voice_cb_0001');
 const v=visitor(workspace.embed_key);await v.say('Hello');
 let socket:any;
 class FakeRealtime extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(){}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const conversation=await store.entity('Conversation').get(v.session.conversationId);
 const result:any=await startLiveVoice(new Request(API+'/api/functions/manageLiveVoice'),{sdp:'offer',key:workspace.embed_key,sessionToken:v.session.sessionToken},{apiKey:'stub-key',workspace},conversation,
  {Socket:FakeRealtime,openLiveCall:async()=>({url:'wss://realtime.invalid/call',sdp:'answer',hangup:async()=>{}})});
 const entry=findLiveVoice(result.id,result.secret,workspace.id,conversation.id);
 const emit=async(event:any)=>{socket.emit('message',Buffer.from(JSON.stringify(event)));await new Promise(r=>setTimeout(r,50));};
 await emit({type:'conversation.item.input_audio_transcription.completed',transcript:'Could someone call me back tomorrow?'});
 await emit({type:'response.done',response:{status:'completed',output:[{type:'function_call',name:'booking_options',call_id:'c1',arguments:'{}'}]}});
 await emit({type:'response.done',response:{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'Of course. What is your name?'}]}]}});
 for(let i=0;i<50&&!entry.turns.length;i++)await new Promise(r=>setTimeout(r,50));
 assert.equal(entry.turns[0].reply.bd?.requestType,'callback');assert.notEqual(entry.turns[0].reply.bd?.bookable,true);
 await emit({type:'conversation.item.input_audio_transcription.completed',transcript:'Sam Lee'});
 await emit({type:'response.done',response:{status:'completed',output:[{type:'function_call',name:'record_details',call_id:'c2',arguments:JSON.stringify({details:[{detail:'name',value:'Sam Lee'}]})},{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'Thanks, Sam.'}]}]}});
 for(let i=0;i<50&&entry.turns.length<2;i++)await new Promise(r=>setTimeout(r,50));
 assert.equal(entry.turns[1].reply.bd?.requestType,'callback','a later turn keeps the callback form');
 assert.equal(entry.turns[1].reply.bd?.prefill?.name,'Sam Lee');
 entry.close();
});

// ---------------------------------------------------------------------------------------------------------------------
// Release candidate 2: appointment types with their own lengths (try-on 90, fitting 45, accessories 30, callback 15).
const minutesBetween=(a:string,b:string)=>(Date.parse(b)-Date.parse(a))/60000;
test('appointment types: the visitor chooses a type, times fit its length, the booking and the Calendar use it; callbacks stay 15 minutes',async()=>{
 const {workspace,staff}=await edgeWorkspace('ek_types_0001');
 await store.entity('CallbackConfig').filter({workspace_id:workspace.id,kind:'published'}).then(async([row]:any)=>store.entity('CallbackConfig').update(row.id,{config:{...row.config,duration:15,appointment_types:BRIDAL_TYPES,fields:[]}}));
 const open=async(ask:string)=>{const v=visitor(workspace.embed_key);const turn=await v.say(ask);return {v,turn};};
 // Live inferred the type from the visitor's words: the form opens with Fitting chosen.
 const {v,turn}=await open('Hello, can I book a fitting please?');
 assert.equal(turn.data.bd?.bookable,true);assert.equal(turn.data.bd?.appointmentType,'Fitting');
 const context=await v.call('manageCallbacks',{action:'context'});
 assert.equal(context.data.config.fields[0].key,'appointment_type');assert.deepEqual(context.data.config.fields[0].options,['Bridal try-on','Fitting','Accessories visit']);
 assert.deepEqual(context.data.config.appointment_types,BRIDAL_TYPES);
 const missing=await v.call('manageCallbacks',{action:'availability',answers:{}});
 assert.equal(missing.status,400);assert.match(missing.data.fields.appointment_type,/Choose the appointment type/);
 const fitting=await v.call('manageCallbacks',{action:'availability',answers:{appointment_type:'Fitting'}});
 assert.equal(fitting.status,200,JSON.stringify(fitting.data));assert.equal(fitting.data.duration,45);
 assert.ok(fitting.data.slots.length>0&&fitting.data.slots.every((s:any)=>minutesBetween(s.start,s.end)===45&&s.appointment_type==='Fitting'),'every time is a 45 minute fitting');
 // Times offered for a fitting cannot be used for a try-on: a different length needs its own times.
 const wrongType=await v.call('manageCallbacks',{action:'submit',name:'Hana Lee',email:'hana@example.invalid',phone:'07700900111',answers:{appointment_type:'Bridal try-on'},start:fitting.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(wrongType.status,409);assert.match(wrongType.data.error,/different appointment type/);
 const booked=await v.call('manageCallbacks',{action:'submit',name:'Hana Lee',email:'hana@example.invalid',phone:'07700900111',answers:{appointment_type:'Fitting'},start:fitting.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(booked.data.status,'Scheduled',JSON.stringify(booked.data));
 const row=await store.entity('CallbackRequest').get(booked.data.requestId);
 assert.equal(minutesBetween(row.start,row.end),45);assert.equal(row.reserved_end,row.end,'no buffer: the reservation ends with the fitting');assert.equal(row.answers.appointment_type,'Fitting');
 const listed=await staff('manageInternalCalendar',{action:'list',from:new Date().toISOString(),to:new Date(Date.now()+21*86400000).toISOString()});
 const item=listed.data.items.find((i:any)=>i.id===row.id);assert.equal(minutesBetween(item.start,item.end),45,'the Calendar shows 45 minutes');
 // A 90 minute try-on: every time ends by closing, so the last Saturday time is 14:30.
 const tryOn=await (await open('I would like to book an appointment')).v.call('manageCallbacks',{action:'availability',answers:{appointment_type:'Bridal try-on'}});
 assert.ok(tryOn.data.slots.every((s:any)=>minutesBetween(s.start,s.end)===90));
 const accessories=await (await open('I would like to book an appointment')).v.call('manageCallbacks',{action:'availability',answers:{appointment_type:'Accessories visit'}});
 assert.ok(accessories.data.slots.every((s:any)=>minutesBetween(s.start,s.end)===30));
 // The fitting's time is taken for any type that would overlap it.
 assert.ok(!tryOn.data.slots.some((s:any)=>Date.parse(s.start)<Date.parse(row.end)&&Date.parse(row.start)<Date.parse(s.end)),'no try-on overlaps the booked fitting');
 // A callback asks no type and lasts the calendar's 15 minutes.
 const caller=await open('Could you call me back please?');
 const cbContext=await caller.v.call('manageCallbacks',{action:'context'});
 assert.ok(!cbContext.data.config.fields.some((f:any)=>f.key==='appointment_type'));assert.deepEqual(cbContext.data.config.appointment_types,[]);
 const cb=await caller.v.call('manageCallbacks',{action:'availability'});
 assert.ok(cb.data.slots.length&&cb.data.slots.every((s:any)=>minutesBetween(s.start,s.end)===15),'callbacks are 15 minutes');
});

test('appointment types: a business without types is unchanged (one length, no type question)',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);await v.say('Hello, can I book a bridal appointment please?');
 const context=await v.call('manageCallbacks',{action:'context'});
 assert.deepEqual(context.data.config.appointment_types,[]);assert.equal(context.data.config.duration,90);
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.ok(times.data.slots.every((s:any)=>minutesBetween(s.start,s.end)===90&&!s.appointment_type));
});

test('appointment types: the config shape is validated and plain',async()=>{
 const {validateConfig,forAppointmentType,withAppointmentTypes}=await import('../../server/shared/callback-schema.ts');
 const config=validateConfig({appointment_types:BRIDAL_TYPES});
 assert.deepEqual(config.appointment_types,BRIDAL_TYPES);
 assert.equal(forAppointmentType(config,'fitting').duration,45,'type names match without case');
 assert.equal(forAppointmentType(config,'Unknown').appointment_type,'');
 assert.equal(forAppointmentType(validateConfig({appointment_types:[{label:'Consultation',duration:60}]}),'').duration,60,'one type is used without asking');
 assert.equal(withAppointmentTypes(validateConfig({appointment_types:[{label:'Consultation',duration:60}]})).fields.length,0,'one type: no question');
 assert.deepEqual(validateConfig({}).appointment_types,[],'the default has no types');
 assert.throws(()=>validateConfig({appointment_types:[{label:'A',duration:300}]}),/5 to 240/);
 assert.throws(()=>validateConfig({appointment_types:[{label:'Fitting',duration:45},{label:'fitting',duration:30}]}),/different/);
 const {inferType}=await import('../../server/shared/live-chat.ts');
 assert.equal(inferType(BRIDAL_TYPES,'','Can I book a try-on next week?'),'Bridal try-on');
 assert.equal(inferType(BRIDAL_TYPES,'fitting',''),'Fitting');
 assert.equal(inferType(BRIDAL_TYPES,'','Can I book a bridal appointment?'),'','no guess when the words do not name one type');
});

// ---------------------------------------------------------------------------------------------------------------------
// Release candidate 2: staff confirming an appointment request write it to the connected Outlook diary, through the same
// path as a visitor's booking: busy time first, transactionId, recovery, and the request kept on failure.
const londonDay=(days:number)=>new Date(Date.now()+days*86400000).toLocaleDateString('sv-SE',{timeZone:'Europe/London'});
async function appointmentRequest(workspaceId:string,name:string,email:string){
 return store.entity('LeadRequest').create({workspace_id:workspaceId,owner_email:DIARY,appointment_request:true,callback_state:'requested',name,email,phone:'07700900333',details:'Fitting for my dress',preferred_time:'Weekday morning',service_label:'specialist callback',consent_at:new Date().toISOString()});
}
const confirmAt=(staff:any,lead:any,localStart:string,extra:any={})=>staff('manageInternalCalendar',{action:'confirm',leadId:lead.id,localStart,timezone:'Europe/London',duration:45,buffer:0,service:'Fitting',idempotencyKey:randomUUID(),...extra});

test('Outlook: staff confirm an appointment request into Outlook after checking busy time; the lead is confirmed and the visitor emailed',async()=>{
 const {workspace,staff}=await outlookBridal();
 const lead=await appointmentRequest(workspace.id,'Iris Bell','iris@example.invalid');
 const pending=await staff('manageInternalCalendar',{action:'list',from:new Date().toISOString(),to:new Date(Date.now()+14*86400000).toISOString()});
 const row0=pending.data.pending.find((p:any)=>p.id===lead.id);
 assert.ok(row0,'awaiting confirmation');assert.equal(row0.requested,'Weekday morning');assert.equal(row0.email,'iris@example.invalid');assert.equal(row0.type,'Appointment');
 const posts=graph.posts,pagesBefore=graph.pages,before=mailMark();
 const confirmed=await confirmAt(staff,lead,londonDay(15)+'T11:00');
 assert.equal(confirmed.status,200,JSON.stringify(confirmed.data));assert.equal(confirmed.data.message,undefined,'no warning when Outlook has it');
 const row=confirmed.data.booking;
 assert.equal(row.provider,'outlook');assert.equal(row.reservation_state,'reserved');assert.equal(row.status,'Scheduled');
 assert.equal(graph.posts,posts+1,'one Outlook event');assert.ok(graph.pages>=pagesBefore,'free/busy was read through calendarView');
 const event=graph.events.find((e:any)=>e.id===row.event_id);
 assert.ok(event?.transactionId,'the event carries a transactionId');assert.equal(event.subject,'Fitting: Iris Bell');
 assert.equal((Date.parse(event.end_utc)-Date.parse(event.start_utc))/60000,45,'the event lasts the confirmed length');
 assert.doesNotMatch(event.subject+' '+event.body,/iris@example|07700/);
 const after=await store.entity('LeadRequest').get(lead.id);
 assert.equal(after.callback_state,'confirmed');assert.equal(after.appointment_id,row.id);
 assert.ok(await mailTo('iris@example.invalid',before),'the visitor is emailed');
 const again=await confirmAt(staff,lead,londonDay(15)+'T11:00',{idempotencyKey:randomUUID()});
 assert.equal(again.data.booking.id,row.id,'confirming twice returns the same booking');assert.equal(graph.posts,posts+1,'and writes nothing more');
});

test('Outlook: a busy time in Outlook books nothing; the request stays awaiting confirmation and another time works',async()=>{
 const {workspace,staff}=await outlookBridal();
 const lead=await appointmentRequest(workspace.id,'Jade Moss','jade@example.invalid');
 const {appointmentTime}=await import('../../server/shared/internal-calendar.ts');
 const day=londonDay(16),busyStart=appointmentTime(day+'T11:00','Europe/London');
 graph.events.push({id:'busy-staff',transactionId:'',subject:'Private',start_utc:busyStart,end_utc:new Date(Date.parse(busyStart)+60*60000).toISOString()});
 const posts=graph.posts;
 const refused=await confirmAt(staff,lead,day+'T11:00');
 assert.equal(refused.status,200,JSON.stringify(refused.data));
 assert.match(refused.data.message,/Outlook shows that time as busy, so nothing was booked\. The request is still awaiting confirmation/);
 assert.equal(graph.posts,posts,'nothing written to Outlook');
 assert.equal((await store.entity('LeadRequest').get(lead.id)).callback_state,'requested','still awaiting confirmation');
 const listed=await staff('manageInternalCalendar',{action:'list',from:new Date().toISOString(),to:new Date(Date.now()+20*86400000).toISOString()});
 assert.ok(listed.data.pending.some((p:any)=>p.id===lead.id),'still listed under Awaiting confirmation');
 const other=await confirmAt(staff,lead,day+'T14:00');
 assert.equal(other.data.booking.reservation_state,'reserved',JSON.stringify(other.data));assert.equal(other.data.message,undefined);
 assert.equal((await store.entity('LeadRequest').get(lead.id)).callback_state,'confirmed');
});

for(const failure of ['503','lost']){
 test('Outlook: '+(failure==='lost'?'a lost Graph response':'Graph 503')+' on a staff confirmation keeps the request; recovery confirms it once',async()=>{
  const {workspace,staff}=await outlookBridal();
  const lead=await appointmentRequest(workspace.id,'Kim '+failure,'kim-'+failure+'@example.invalid');
  if(failure==='lost')graph.loseNextPost=true;else graph.failNext.push({method:'POST',path:'/me/events',status:503});
  const day=londonDay(failure==='lost'?17:18);
  const first=await confirmAt(staff,lead,day+'T10:00');
  assert.equal(first.status,200,'staff get a saved request, not an error');
  assert.match(first.data.message,/Outlook did not confirm this booking.+still awaiting confirmation and nothing is lost/);
  let row=await store.entity('CallbackRequest').get(first.data.booking.id);
  assert.equal(row.reservation_state,'unknown');assert.equal(row.status,'Needs follow-up');
  assert.equal((await store.entity('LeadRequest').get(lead.id)).callback_state,'requested');
  const other=await confirmAt(staff,lead,day+'T15:00');
  assert.equal(other.status,409,'another time waits until the first attempt is resolved');assert.match(other.data.error,/has not confirmed the earlier attempt yet/);
  await store.entity('CallbackRequest').update(row.id,{next_attempt_at:new Date(Date.now()-1000).toISOString(),processing_until:''});
  const recovered=await staff('manageCallbacks',{action:'recover',requestId:row.id});
  assert.equal(recovered.status,200,JSON.stringify(recovered.data));
  row=await store.entity('CallbackRequest').get(row.id);
  assert.equal(row.reservation_state,'reserved');
  assert.equal(graph.events.filter((e:any)=>e.transactionId&&e.start_utc===row.start).length,1,'one event in Outlook, never two');
  assert.equal((await store.entity('LeadRequest').get(lead.id)).callback_state,'confirmed','the lead is confirmed once Outlook has it');
 });
}

test('internal calendar: staff confirmation is unchanged (internal booking, confirmed at once)',async()=>{
 const {workspace,staff}=await edgeWorkspace('ek_internal_confirm_0001');
 const lead=await store.entity('LeadRequest').create({workspace_id:workspace.id,appointment_request:true,callback_state:'requested',name:'Lou Park',email:'lou@example.invalid',phone:'07700900444',consent_at:new Date().toISOString()});
 const confirmed=await staff('manageInternalCalendar',{action:'confirm',leadId:lead.id,localStart:londonDay(10)+'T11:00',timezone:'Europe/London',duration:45,buffer:0,idempotencyKey:randomUUID()});
 assert.equal(confirmed.status,200,JSON.stringify(confirmed.data));
 assert.equal(confirmed.data.booking.provider,'internal');assert.equal(confirmed.data.booking.reservation_state,'reserved');assert.equal(confirmed.data.message,undefined);
 assert.equal((await store.entity('LeadRequest').get(lead.id)).callback_state,'confirmed');
});

// ---------------------------------------------------------------------------------------------------------------------
// How appointment requests are handled: the customer's choice in the Command Centre. (A) "Book into our Outlook diary"
// offers real free times and writes into Outlook; (B) "Enquiry form only" never offers a time. Default (B) for an Outlook
// diary until it is connected, tested and chosen; a diary that needs reconnecting falls back to (B) on its own, using the
// booking reliability hooks (calendar_health). The setting lives in the Workspace JSON data (no schema change).
const {buildInstructions,ENQUIRY_ONLY_RULE}=await import('../../server/shared/live-brain.ts');
const {liveTools}=await import('../../server/shared/live-chat.ts');
const {appointmentHandling}=await import('../../server/shared/callback-schema.ts');
// These tests add visitor turns to the shared Outlook workspace within the same minute as the tests above, so its
// per-minute message limit is raised for them (the limit itself is covered by the admission tests).
async function busyOutlook(){const seed=await outlookBridal();process.env.ENGAGE_MAX_MINUTE_MESSAGES='500';await store.entity('Workspace').update(seed.workspace.id,{minute_message_limit:500});return seed;}
async function adminConsole(workspaceId:string){
 const email='staff-'+randomUUID().slice(0,8)+'@detent-e2e.invalid';
 await store.entity('AuthAccount').create({email,password_hash:(await store.entity('AuthAccount').filter({email:BRIDAL_OWNER}))[0].password_hash,role:'admin',verified:true,session_version:randomUUID(),full_name:'Detent staff'});
 return owner(workspaceId,email);
}
const mode=async(id:string)=>(await store.entity('Workspace').get(id)).appointment_handling?.mode;
const liveFor=(workspace:any,channel:'text'|'voice')=>liveTools({service:null,workspace,conversation:{id:'c-synthetic',callback_config:{provider:'outlook',version:1}},engagement:null,calendarLive:true,search:async()=>[],channel,visitor:()=>({id:'m1',text:'Can I book a fitting?',at:Date.now()})});

test('appointment handling: the rule, default (B), and Live text and voice never offer times under (B)',async()=>{
 // Not chosen: an Outlook or Google diary gets the enquiry form; the internal calendar keeps its times (existing customers).
 assert.equal(appointmentHandling({},{provider:'outlook'}),'enquiry');assert.equal(appointmentHandling({},{provider:'google-calendar'}),'enquiry');
 assert.equal(appointmentHandling({},undefined),'enquiry');assert.equal(appointmentHandling({},{provider:'internal'}),'diary');
 assert.equal(appointmentHandling({appointment_handling:{mode:'diary'}},{provider:'outlook'}),'diary');
 assert.equal(appointmentHandling({appointment_handling:{mode:'enquiry'}},{provider:'internal'}),'enquiry');
 // The fallback: a diary that needs reconnecting gives (B), whatever was chosen.
 assert.equal(appointmentHandling({appointment_handling:{mode:'diary'},calendar_health:{state:'reconnect_needed'}},{provider:'outlook'}),'enquiry');
 for(const channel of ['text','voice'] as const){
  const b=liveFor({business_name:'Ivory Lane',appointment_handling:{mode:'enquiry'}},channel);
  assert.equal(b.booking.appointments,'enquiry');assert.equal(b.booking.method,'callback_request',channel+': no calendar under (B)');assert.equal(b.bookable,false,channel+': no time picker under (B)');
  const rules=buildInstructions({workspace:{business_name:'Ivory Lane'},channel,booking:b.booking});
  assert.ok(rules.includes(ENQUIRY_ONLY_RULE),channel+': the BOOKING METHOD rule follows the setting');
  assert.match(ENQUIRY_ONLY_RULE,/Never offer, list, suggest or promise a date, time or slot/);assert.match(ENQUIRY_ONLY_RULE,/Do not ask for anything the form asks for/);
  const a=liveFor({business_name:'Ivory Lane',appointment_handling:{mode:'diary'}},channel);
  assert.equal(a.booking.appointments,'diary');assert.equal(a.bookable,true,channel+': (A) books into the diary');
  assert.ok(!buildInstructions({workspace:{business_name:'Ivory Lane'},channel,booking:a.booking}).includes(ENQUIRY_ONLY_RULE));
  const fallen=liveFor({business_name:'Ivory Lane',appointment_handling:{mode:'diary'},calendar_health:{state:'reconnect_needed'}},channel);
  assert.equal(fallen.bookable,false,channel+': a diary that needs reconnecting gives the enquiry form');assert.equal(fallen.booking.appointments,'enquiry');
 }
 assert.doesNotMatch(ENQUIRY_ONLY_RULE,/\u2014/);
 // Under (B) the business's own booking link is not offered either (no self-booking anywhere), typed or voice; under (A)
 // it is. A business with no diary keeps its link only while it has made no choice; once it chooses Enquiry form only, no link.
 const linkMeta={booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://ivorylane.example.invalid/book',booking_link_label:'Book online'};
 const withLink=(workspace:any,config:any,channel:'text'|'voice')=>liveTools({service:null,workspace,conversation:{id:'c-synthetic',callback_config:config},engagement:{meta:linkMeta,questions:[]},calendarLive:false,search:async()=>[],channel,visitor:()=>({id:'m1',text:'Can I book a fitting?',at:Date.now()})});
 for(const channel of ['text','voice'] as const){
  const b=withLink({business_name:'Ivory Lane',appointment_handling:{mode:'enquiry'}},{provider:'internal',version:1},channel);
  const offered=await b.run('booking_options',{});
  assert.notEqual(offered.method,'booking_link',channel+': no booking link under (B)');assert.equal(b.bd?.bookingLink,undefined);assert.ok(buildInstructions({workspace:{business_name:'Ivory Lane'},channel,booking:b.booking}).includes(ENQUIRY_ONLY_RULE));
  const outlookDefault=withLink({business_name:'Ivory Lane'},{provider:'outlook',version:1},channel);
  assert.notEqual((await outlookDefault.run('booking_options',{})).method,'booking_link',channel+': none under the default (B) for an Outlook diary');
  const a=withLink({business_name:'Ivory Lane',appointment_handling:{mode:'diary'}},{provider:'outlook',version:1},channel);
  assert.equal((await a.run('booking_options',{})).method,'booking_link',channel+': the link under (A)');
  const noDiary=withLink({business_name:'Ivory Lane'},undefined,channel);
  assert.equal((await noDiary.run('booking_options',{})).method,'booking_link',channel+': a business with no diary keeps its link');
  const noDiaryChosen=withLink({business_name:'Ivory Lane',appointment_handling:{mode:'enquiry'}},undefined,channel);
  assert.notEqual((await noDiaryChosen.run('booking_options',{})).method,'booking_link',channel+': no diary but Enquiry form only chosen: no link');assert.equal(noDiaryChosen.bd?.bookingLink,undefined);
 }
 // "Call me Jane" is a name, not a request, on both channels; "call me back" under (B) gets the enquiry form, no times.
 for(const channel of ['text','voice'] as const){
  const say=(text:string)=>liveTools({service:null,workspace:{business_name:'Ivory Lane',appointment_handling:{mode:'enquiry'}},conversation:{id:'c-synthetic',callback_config:{provider:'internal',version:1}},engagement:null,calendarLive:true,search:async()=>[],channel,visitor:()=>({id:'m1',text,at:Date.now()})});
  const named=say('Hi, you can call me Jane');const intro=await named.run('booking_options',{});
  assert.equal(intro.method,'not_now',channel+': "call me Jane" opens no form');assert.equal(named.bd,null);
  const back=say('Could you call me back please?');await back.run('booking_options',{});
  assert.equal(back.bd.requestType,'callback');assert.equal(back.bd.enquiryOnly,true,channel+': the enquiry form');assert.notEqual(back.bd.bookable,true);
 }
});

test('appointment handling: a flow step\'s own outcome never contradicts the switch, in either direction',async()=>{
 const graph={nodes:[{id:'collect',purpose:'Collect details',outcome:'callback_request'},{id:'times',purpose:'Offer times',outcome:'calendar'},{id:'link',purpose:'Send the link',outcome:'booking_link'},{id:'plain',purpose:'Book'}],edges:[],
  routes:[{id:'r1',label:'Collect',entry:'collect'},{id:'r2',label:'Times',entry:'times'},{id:'r3',label:'Link',entry:'link'},{id:'r4',label:'Plain',entry:'plain'}]};
 const meta={conversation_web:graph,booking_mode:'callback_request',booking_link_url:'https://ivorylane.example.invalid/book'};
 const at=(mode:string,node:string,text='Can I book a fitting?')=>liveTools({service:null,workspace:{id:'w',business_name:'Ivory Lane',capabilities:['conversation_web_v1'],appointment_handling:{mode}},
  conversation:{id:'c-synthetic',callback_config:{provider:'outlook',version:1},conversation_state:{schema:1,facts:{},questions:[],events:[],web:{version:3,route:'r1',node,stack:[]}}},
  engagement:{version:3,meta,questions:[]},calendarLive:true,search:async()=>[],channel:'text',visitor:()=>({id:'m1',text,at:Date.now()})});
 assert.ok(at('diary','plain').graph,'the flow is in use');
 // (B): no step offers times or a link, whatever its outcome.
 for(const node of ['collect','times','link','plain']){
  const b=at('enquiry',node);const result=await b.run('booking_options',{});
  assert.equal(result.method,'callback_request',node+' under (B)');assert.equal(b.bd.enquiryOnly,true);assert.notEqual(b.bd.bookable,true);assert.equal(b.bd.bookingLink,undefined);
 }
 // (A): a "Collect details for my team" step collects details only; another step still books into the diary.
 const collect=at('diary','collect');await collect.run('booking_options',{});
 assert.equal(collect.bd.enquiryOnly,true,'the collect step gives the enquiry form');assert.notEqual(collect.bd.bookable,true,'no times on that step');
 const plain=at('diary','plain');await plain.run('booking_options',{});
 assert.equal(plain.bd.bookable,true,'diary booking elsewhere is not broken');assert.notEqual(plain.bd.enquiryOnly,true);
 assert.equal((await at('diary','link').run('booking_options',{})).method,'booking_link','a link step under (A) gives the link');
});

test('appointment handling: (B) on a published Outlook diary: the widget and Live text offer no times and nothing is written to Outlook',async()=>{
 const {workspace,staff}=await busyOutlook();
 assert.equal((await staff('manageCallbacks',{action:'setHandling',value:'enquiry'})).status,200);
 try{
  const listed=await staff('manageCallbacks',{action:'handling'});
  assert.equal(listed.status,200);assert.equal(listed.data.handling.chosen,'enquiry');assert.equal(listed.data.handling.bookingLink,false,'the Command Centre is told no booking link is offered');assert.equal(listed.data.handling.effective,'enquiry');assert.equal(listed.data.handling.provider,'outlook');
  const posts=graph.posts;
  // Live text: the appointment form is the enquiry form (not bookable).
  const v=visitor(workspace.embed_key);
  const turn=await v.say('Hello, can I book a bridal appointment please?');
  assert.equal(turn.data.bd?.requestType,'appointment',JSON.stringify(turn.data).slice(0,600));assert.notEqual(turn.data.bd?.bookable,true,'the enquiry form, not the diary form');
  assert.doesNotMatch(turn.data.answer||'',/\b\d{1,2}(?::\d{2})?\s?(?:am|pm)\b/i,'no time is offered in the reply');
  // The widget's callback form asks no time either: the calendar settings are treated as manual.
  const c=visitor(workspace.embed_key);await c.say('Could you call me back please?');
  const times=await c.call('manageCallbacks',{action:'availability'});
  assert.equal(times.status,200);assert.deepEqual(times.data.slots,[]);assert.match(times.data.reason,/team will arrange/);
  // A time made up by the visitor is refused; a request without one is saved for the team.
  const forced=await c.call('manageCallbacks',{action:'submit',name:'Ivy Moss',email:'ivy@example.invalid',phone:'07700900333',answers:{appointment_type:'Fitting'},start:new Date(Date.now()+3*86400000).toISOString(),idempotencyKey:randomUUID(),consent:true,confirmed:true});
  assert.notEqual(forced.data.status,'Scheduled');
  const request=await c.call('manageCallbacks',{action:'submit',name:'Ivy Moss',email:'ivy@example.invalid',phone:'07700900333',answers:{appointment_type:'Fitting'},preferredTime:'Weekday morning',idempotencyKey:randomUUID(),consent:true,confirmed:true});
  assert.equal(request.status,200,JSON.stringify(request.data));assert.notEqual(request.data.status,'Scheduled');
  assert.equal(graph.posts,posts,'nothing is written to Outlook');
  // The callback form under (B) has no "Check callback times" step (manual), and a bridal shop's enquiry form asks the
  // wedding date, optional, when its own questions ask no date (QA D14).
  const ctx=await c.call('manageCallbacks',{action:'context'});
  assert.equal(ctx.data.config.manual,true,'the callback form skips the times step');assert.equal(ctx.data.config.wedding_date,true);
  const e=visitor(workspace.embed_key);await e.say('Hello, can I book a bridal appointment please?');
  const lead=(body:any)=>e.call('manageLeadRequest',{action:'submit',name:'Mia Lane',email:'mia@example.invalid',phone:'07700900888',details:'Bridal appointment',requestType:'booking',consent:true,...body});
  assert.equal((await lead({answers:{appointment_type:'Fitting',wedding_date:'12/06/2027'}})).status,400,'a wedding date must be a real date');
  const noDate=await lead({answers:{appointment_type:'Fitting'}});
  assert.equal(noDate.status,200,'the wedding date is optional: '+JSON.stringify(noDate.data));
  const dated=await lead({answers:{appointment_type:'Fitting',wedding_date:'2027-06-12'}});
  assert.equal(dated.status,200,JSON.stringify(dated.data));
  const row=await store.entity('LeadRequest').get(dated.data.id);
  assert.equal(row.answers.wedding_date,'2027-06-12');assert.equal(row.answer_labels.wedding_date,'Wedding date');assert.equal(row.timezone,'Europe/London');
 }finally{assert.equal((await staff('manageCallbacks',{action:'setHandling',value:'diary'})).status,200);}
});

test('appointment handling: (A) offers real free times from Outlook and the booking is written into Outlook',async()=>{
 const {workspace,staff}=await busyOutlook();
 assert.equal((await staff('manageCallbacks',{action:'handling'})).data.handling.effective,'diary');
 const posts=graph.posts;
 const v=visitor(workspace.embed_key);await v.say('Could you call me back please?');
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.equal(times.status,200,JSON.stringify(times.data));assert.ok(times.data.slots.length>0,'real free times are offered');
 const booked=await v.call('manageCallbacks',{action:'submit',name:'Rose Hart',email:'rose@example.invalid',phone:'07700900444',answers:{appointment_type:'Fitting'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(booked.status,200,JSON.stringify(booked.data));
 assert.equal(graph.posts,posts+1,'the booking is written into Outlook');
 const turn=await visitor(workspace.embed_key).say('Hello, can I book a bridal appointment please?');
 assert.equal(turn.data.bd?.bookable,true,'Live offers the diary form under (A)');
});

test('appointment handling: (A) can be chosen only when Outlook is connected and a test read succeeds; changes are audited; staff see it read-only',async()=>{
 // No published diary: the option is unavailable and says why.
 const {workspace:plain}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_bridal_handling_0001',owner:'handling@bridal-e2e.invalid',calendar:false});
 const customer=await owner(plain.id,'handling@bridal-e2e.invalid');
 const status=await customer('manageCallbacks',{action:'handling'});
 assert.equal(status.status,200,JSON.stringify(status.data));
 assert.equal(status.data.handling.chosen,'');assert.equal(status.data.handling.provider,'');assert.match(status.data.handling.diaryReason,/Connect your Outlook diary/);
 const refused=await customer('manageCallbacks',{action:'setHandling',value:'diary'});
 assert.equal(refused.status,409);assert.match(refused.data.error,/Connect your Outlook diary/);
 assert.equal(await mode(plain.id),undefined,'nothing changed');
 assert.equal((await customer('manageCallbacks',{action:'setHandling',value:'maybe'})).status,400);
 // Outlook connected but the test read fails: refused with a plain reason, the choice is unchanged.
 const {workspace,staff}=await busyOutlook();
 const enquiry=await staff('manageCallbacks',{action:'setHandling',value:'enquiry'});
 assert.equal(enquiry.status,200);assert.equal(enquiry.data.handling.chosen,'enquiry');assert.equal(enquiry.data.handling.changed_by,DIARY);
 assert.match(enquiry.data.handling.changed_at,/^\d{4}-\d{2}-\d{2}T/);
 graph.failNext.push({method:'GET',path:'/me/calendarView',status:401},{method:'GET',path:'/me/calendarView',status:401},{method:'GET',path:'/me/calendarView',status:401});
 const failedRead=await staff('manageCallbacks',{action:'setHandling',value:'diary'});
 graph.failNext.length=0;
 assert.equal(failedRead.status,409,JSON.stringify(failedRead.data));assert.match(failedRead.data.error,/could not read your Outlook diary/);
 assert.equal(await mode(workspace.id),'enquiry');
 // The test read succeeds: the diary is chosen.
 const chosen=await staff('manageCallbacks',{action:'setHandling',value:'diary'});
 assert.equal(chosen.status,200,JSON.stringify(chosen.data));assert.equal(chosen.data.handling.effective,'diary');
 const audits=(await store.entity('StaffAuditEvent').filter({workspace_id:workspace.id},'-created_date',200)).filter((e:any)=>e.action==='appointment_handling.set');
 assert.ok(audits.length>=2,'each change is in the audit log');
 assert.ok(audits.every((e:any)=>e.actor===DIARY),'the audit says who');
 assert.ok(audits.some((e:any)=>JSON.parse(e.detail).after?.chosen==='diary'&&JSON.parse(e.detail).before?.chosen==='enquiry'),'and what it changed from and to');
 // Detent staff console: shows the customer's choice, read-only.
 const detent=await adminConsole(workspace.id);
 const seen=await detent('manageCallbacks',{action:'handling'});
 assert.equal(seen.status,200);assert.equal(seen.data.handling.chosen,'diary');
 const blocked=await detent('manageCallbacks',{action:'setHandling',value:'enquiry'});
 assert.equal(blocked.status,403);assert.match(blocked.data.error,/customer's choice/);
 assert.equal(await mode(workspace.id),'diary');
});

test('appointment handling: when Outlook needs reconnecting, visitors fall back to (B) and the choice comes back once it is reconnected',async()=>{
 const {workspace,staff}=await busyOutlook();
 const [connection]=await store.entity('OAuthConnection').filter({provider:'outlook'});
 await store.entity('OAuthConnection').update(connection.id,{expires_at:new Date(Date.now()-60_000).toISOString()});
 graph.failRefresh=true;
 try{
  const v=visitor(workspace.embed_key);await v.say('Call me back please');
  const failed=await v.call('manageCallbacks',{action:'availability'});
  assert.equal(failed.status,200,JSON.stringify(failed.data));assert.deepEqual(failed.data.slots,[]);
  let marked:any=null;for(let i=0;i<50&&marked?.calendar_health?.state!=='reconnect_needed';i++){await new Promise(r=>setTimeout(r,100));marked=await store.entity('Workspace').get(workspace.id);}
  assert.equal(marked.calendar_health?.state,'reconnect_needed','the booking reliability hook marks the diary');assert.equal(marked.appointment_handling?.mode,'diary','the customer\'s choice is kept');
  // Every surface now behaves as (B): Live offers the enquiry form and no times are offered.
  const turn=await visitor(workspace.embed_key).say('Hello, can I book a bridal appointment please?');
  assert.notEqual(turn.data.bd?.bookable,true);
  const c=visitor(workspace.embed_key);await c.say('Could you call me back please?');
  const none=await c.call('manageCallbacks',{action:'availability'});
  assert.deepEqual(none.data.slots,[]);
  const shown=await staff('manageCallbacks',{action:'handling'});
  assert.equal(shown.data.handling.chosen,'diary');assert.equal(shown.data.handling.effective,'enquiry');assert.ok(shown.data.handling.unavailable?.at,'the Command Centre says since when');
 }finally{graph.failRefresh=false;}
 // Reconnecting (booking reliability) clears the mark; the customer's choice applies again.
 assert.equal((await connectOutlook(staff,DIARY)).status,302);
 const back=await staff('manageCallbacks',{action:'handling'});
 assert.equal(back.data.handling.effective,'diary',JSON.stringify(back.data));assert.equal(back.data.handling.unavailable,null);
 const v=visitor(workspace.embed_key);await v.say('Call me back please');
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.ok(times.data.slots.length>0,'times are offered again');
});

test('appointment handling (B), whatever the Calendar provider: "call me Jane" opens no form, "call me back" opens the enquiry form, which carries the type and the shop\'s own questions in the shop\'s time zone',async()=>{
 // An internal calendar is published (it would offer times), but the customer chose Enquiry form only (QA D2).
 const email='ek_enquiry_only_0001@bridal-e2e.invalid';
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_enquiry_only_0001',owner:'ek_enquiry_only_0001@bridal-e2e.invalid'});
 const customer=await owner(workspace.id,email);
 const [config]=await store.entity('CallbackConfig').filter({workspace_id:workspace.id,kind:'published'});
 await store.entity('CallbackConfig').update(config.id,{config:{...config.config,duration:15,appointment_types:BRIDAL_TYPES,fields:[{key:'wedding_date',label:'Wedding date',type:'date',required:true,max_length:10}]}});
 assert.equal((await customer('manageCallbacks',{action:'handling'})).data.handling.effective,'diary','an internal calendar offers times until the customer chooses');
 assert.equal((await customer('manageCallbacks',{action:'setHandling',value:'enquiry'})).status,200);
 // A name introduction is not a request to be called.
 const named=visitor(workspace.embed_key);
 const intro=await named.say('Hi, you can call me Jane');
 assert.equal(intro.status,200);assert.notEqual(intro.data.bd?.detailsRequired,true,'"call me Jane" opens no form: '+JSON.stringify(intro.data.bd));
 // "Call me back" gets the enquiry form, never the callback form with times.
 const c=visitor(workspace.embed_key);
 const asked=await c.say('Could you call me back please?');
 assert.equal(asked.data.bd?.detailsRequired,true);assert.equal(asked.data.bd?.enquiryOnly,true,'the enquiry form');assert.notEqual(asked.data.bd?.bookable,true);
 const slots=await c.call('manageCallbacks',{action:'availability'});
 assert.deepEqual(slots.data.slots,[],'no times from the internal calendar under (B)');
 // An appointment request gets the same enquiry form, and the form is given the types and the shop's questions.
 const a=visitor(workspace.embed_key);
 const booking=await a.say('Hello, can I book a bridal appointment please?');
 assert.equal(booking.data.bd?.enquiryOnly,true);assert.notEqual(booking.data.bd?.bookable,true);
 const context=await a.call('manageCallbacks',{action:'context'});
 assert.equal(context.status,200,JSON.stringify(context.data));
 assert.deepEqual(context.data.config.enquiry_types.map((t:any)=>t.label),BRIDAL_TYPES.map((t:any)=>t.label));
 assert.ok(context.data.config.fields.some((f:any)=>f.key==='wedding_date'),'the wedding date question is on the enquiry form');
 const base={action:'submit',name:'Jane Holt',email:'jane@example.invalid',phone:'07700900777',details:'Bridal appointment',preferredTime:'Saturday morning',requestType:'booking',timezone:'UTC',consent:true};
 const badType=await a.call('manageLeadRequest',{...base,answers:{wedding_date:'2027-06-12'},appointmentType:'Haircut'});
 assert.equal(badType.status,400);
 const missing=await a.call('manageLeadRequest',{...base,answers:{},appointmentType:BRIDAL_TYPES[0].label});
 assert.equal(missing.status,400,'the wedding date is required, as on the callback form');
 const before=mailMark();
 const saved=await a.call('manageLeadRequest',{...base,answers:{wedding_date:'2027-06-12'},appointmentType:BRIDAL_TYPES[0].label});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const lead=await store.entity('LeadRequest').get(saved.data.id);
 assert.equal(lead.timezone,'Europe/London','the shop\'s time zone, not the visitor\'s browser');
 assert.equal(lead.answers.wedding_date,'2027-06-12');assert.equal(lead.answers.appointment_type,BRIDAL_TYPES[0].label);
 assert.equal(lead.answer_labels.wedding_date,'Wedding date');
 const team=await mailTo(email,before,8000);
 assert.ok(team,'the team gets the handover email');
 assert.doesNotMatch(team.body||'',/Time zone: UTC|times in UTC/i);
});
