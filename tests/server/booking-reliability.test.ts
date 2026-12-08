// v0.7 booking reliability (docs/reviews/REVIEW-BOOKING.md H1 to H3, M1 to M7, L1 to L5) on the real API and a real
// SQLite store. Microsoft Graph and the Microsoft identity platform are a stub inside this process (never the real
// Microsoft): it keeps the diary's events, can refuse a token refresh, fail the next request with a status and a
// Retry-After header, "lose" the response to an event it did create, and leave transactionId out of calendarView.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-booking-reliability-'));
const ORIGIN='https://bridal-reliability.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',PROVIDER_STUB_BRIEF_MS:'1',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'r'.repeat(48),
 MICROSOFT_CLIENT_ID:'reliability-client',MICROSOFT_CLIENT_SECRET:'reliability-secret-not-real',MICROSOFT_TENANT_ID:'organizations',TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,9).toString('base64'),
 HANDOVER_SWEEP_SINCE:'2000-01-01T00:00:00.000Z',HANDOVER_PERSON_DELAY_MS:'0'});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace,BRIDAL_PASSWORD}=await import('../../scripts/e2e-booking-seed.ts');
const calendar=await import('../../server/shared/callback-calendar.ts');
const service=await import('../../server/shared/callback-service.ts');
const health=await import('../../server/shared/calendar-health.ts');
const reconcile=await import('../../server/shared/calendar-reconcile.ts');
const handover=await import('../../server/shared/handover.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await handover.settleHandovers();await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

// The outbox is read file by file: a message still being written (the background jobs send while a test runs) is skipped
// rather than emptying the whole read, and new mail is found by file name, not by position, since two messages written in
// the same millisecond can sort either way. Under full-suite load a half-written message emptied the whole read and the
// alert was missed; messages are now written atomically (runtime/integrations.ts), and this reader also skips any file
// it cannot parse. The alerts are sent before reconcileWorkspace and sweepHandovers return, so no wait is needed.
const outboxNames=()=>{try{return readdirSync(join(dir,'outbox')).sort();}catch{return [];}};
const readMail=(name:string)=>{try{return JSON.parse(readFileSync(join(dir,'outbox',name),'utf8'));}catch{return null;}};
const outbox=()=>outboxNames().map(readMail).filter(Boolean);
const mailMark=()=>new Set(outboxNames());
const mailSince=(mark:Set<string>)=>outboxNames().filter(name=>!mark.has(name)).map(readMail).filter(Boolean);
async function waitFor<T>(check:()=>Promise<T>|T,ms=5000):Promise<T>{const end=Date.now()+ms;for(;;){const value=await check();if(value||Date.now()>end)return value;await new Promise(r=>setTimeout(r,50));}}
async function post(name:string,body:any,headers:any={}){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,...headers},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
function visitor(key:string){
 const session:any={conversationId:null,sessionToken:null};
 const call=async(name:string,body:any)=>{const result=await post(name,{key,hostOrigin:ORIGIN,...session,...body});if(result.data?.conversationId){session.conversationId=result.data.conversationId;session.sessionToken=result.data.sessionToken||session.sessionToken;}return result;};
 return {session,call,say:(message:string)=>call('converseWithAgent',{message,turnId:randomUUID(),inputMode:'text'})};
}
async function owner(workspaceId:string,email:string){
 const login=await realFetch(API+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email,password:BRIDAL_PASSWORD})});
 const {access_token:token}=await login.json() as any;assert.ok(token,'the owner can sign in');
 return Object.assign((name:string,body:any)=>post(name,{workspaceId,...body},{authorization:'Bearer '+token}),{token});
}

// ---------------------------------------------------------------- the Graph stub
const graph:any={events:[],failNext:[],loseNextPost:false,omitTransactionId:false,refuseRefresh:false,me:'',token:'',issued:0,refreshes:0,posts:0,deletes:0};
const realFetch=globalThis.fetch;
const graphTime=(iso:string)=>({dateTime:new Date(iso).toISOString().replace('Z','').replace(/\.(\d{3})$/,'.$10000'),timeZone:'UTC'});
const json=(status:number,body:any,headers:any={})=>new Response(status===204?null:JSON.stringify(body),{status,headers:{'content-type':'application/json',...headers}});
globalThis.fetch=(async(input:any,init:any={})=>{
 const url=new URL(String(input instanceof Request?input.url:input));
 if(url.hostname==='login.microsoftonline.com'){
  const form=new URLSearchParams(String(init.body||''));
  if(form.get('grant_type')==='refresh_token'){graph.refreshes++;if(graph.refuseRefresh)return json(400,{error:'invalid_grant',error_description:'AADSTS50173: The provided grant has expired.'});}
  graph.token='graph-access-'+(++graph.issued);
  return json(200,{token_type:'Bearer',access_token:graph.token,refresh_token:'refresh-1',expires_in:3600});
 }
 if(url.hostname!=='graph.microsoft.com')return realFetch(input,init);
 const method=String(init.method||'GET').toUpperCase(),path=url.pathname.replace(/^\/v1\.0/,'');
 if(String(init.headers?.Authorization||'')!=='Bearer '+graph.token)return json(401,{error:{code:'InvalidAuthenticationToken'}});
 const fault=graph.failNext.findIndex((f:any)=>f.method===method&&path.startsWith(f.path));
 if(fault>=0){const [{status,retryAfter}]=graph.failNext.splice(fault,1);return json(status,{error:{code:'Throttled'}},retryAfter!==undefined?{'retry-after':String(retryAfter)}:{});}
 if(path==='/me')return json(200,{mail:graph.me,userPrincipalName:graph.me});
 if(path==='/me/calendarView'&&method==='GET'){
  const start=Date.parse(url.searchParams.get('startDateTime')||''),end=Date.parse(url.searchParams.get('endDateTime')||'');
  const rows=graph.events.filter((e:any)=>Date.parse(e.start_utc)<end&&start<Date.parse(e.end_utc));
  return json(200,{value:rows.map((e:any)=>({id:e.id,...(graph.omitTransactionId?{}:{transactionId:e.transactionId}),bodyPreview:String(e.body||'').slice(0,255),isCancelled:false,showAs:'busy',start:graphTime(e.start_utc),end:graphTime(e.end_utc)}))});
 }
 if(path==='/me/events'&&method==='POST'){
  graph.posts++;const body=JSON.parse(String(init.body));
  const event={id:'evt-'+graph.posts,transactionId:body.transactionId,subject:body.subject,body:body.body.content,start_utc:new Date(body.start.dateTime).toISOString(),end_utc:new Date(body.end.dateTime).toISOString()};
  graph.events.push(event);
  if(graph.loseNextPost){graph.loseNextPost=false;return json(504,{error:{code:'GatewayTimeout'}});}
  return json(201,{id:event.id,transactionId:event.transactionId,start:graphTime(event.start_utc),end:graphTime(event.end_utc)});
 }
 const del=/^\/me\/events\/(.+)$/.exec(path);
 if(del&&method==='DELETE'){graph.deletes++;graph.events=graph.events.filter((e:any)=>e.id!==decodeURIComponent(del[1]));return json(204,{});}
 return json(404,{error:{code:'ErrorItemNotFound'}});
}) as any;

// A bridal shop with its own Outlook diary connected and published. Each test gets its own shop and diary owner.
// RC2 blocker: handovers go only to confirmed addresses, so each shop confirms its own address (they relied on the
// removed fallback to the owner).
const confirmAddress=(workspaceId:string,email:string)=>store.entity('Workspace').update(workspaceId,{handover_recipients:[{email,state:'confirmed',requested_at:new Date().toISOString(),confirmed_at:new Date().toISOString(),added_by:'test'}]});
async function outlookShop(name:string){
 const email=name+'@reliability.invalid';
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_rel_'+name.replace(/[^a-z0-9]/g,'').slice(0,20)+'_01',owner:email,duration:45});await confirmAddress(workspace.id,email);
 const staff=await owner(workspace.id,email);
 graph.me=email;
 const start=await realFetch(API+'/api/oauth/outlook/start',{headers:{authorization:'Bearer '+staff.token}});
 const {url}=await start.json() as any,state=new URL(url).searchParams.get('state');
 const connected=await realFetch(API+'/api/oauth/outlook/callback?code=code-'+randomUUID()+'&state='+state,{redirect:'manual',headers:{cookie:'engage_oauth='+state,authorization:'Bearer '+staff.token}});
 assert.equal(connected.status,302);
 const current=(await staff('manageCallbacks',{action:'getConfig'})).data.draft.config;
 assert.equal((await staff('manageCallbacks',{action:'saveDraft',scope:'availability',inherit:false,config:{...current,provider:'outlook'}})).status,200);
 const published=await staff('manageCallbacks',{action:'publish'});assert.equal(published.status,200,JSON.stringify(published.data));
 // How appointment requests are handled: the shop chooses to book into its Outlook diary (the default is the enquiry form).
 assert.equal((await staff('manageCallbacks',{action:'setHandling',value:'diary'})).status,200);
 const account=(await store.entity('AuthAccount').filter({email}))[0];
 const connection=(await store.entity('OAuthConnection').filter({account_id:account.id,provider:'outlook'}))[0];
 return {workspace,staff,email,account,connection};
}
async function callbackVisitor(key:string){const v=visitor(key);await v.say('Could you call me back please?');const times=await v.call('manageCallbacks',{action:'availability'});assert.equal(times.status,200,JSON.stringify(times.data));return {v,times:times.data};}
const submit=(v:any,start:string,name='Holly Lane')=>v.call('manageCallbacks',{action:'submit',name,email:'holly@example.invalid',phone:'07700900555',answers:{appointment_type:'Fitting'},start,idempotencyKey:randomUUID(),consent:true,confirmed:true});

// ---------------------------------------------------------------- H2

test('H2: an Outlook refresh refused for good is never silent: booking falls back, the owner is emailed once, the Command Centre and staff console say so, reconnecting clears it',async()=>{
 const shop=await outlookShop('reconnect');
 await store.entity('OAuthConnection').update(shop.connection.id,{expires_at:new Date(Date.now()-60_000).toISOString()});
 graph.refuseRefresh=true;
 const before=mailMark();
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 assert.deepEqual(times.slots,[],'no times are offered');
 assert.match(times.reason,/team will arrange a time/,'the visitor is told plainly what happens next');
 const connection=await store.entity('OAuthConnection').get(shop.connection.id);
 assert.equal(connection.needs_reconnect,true,'the connection is marked');assert.equal(connection.reconnect_reason,'invalid_grant');
 assert.doesNotMatch(JSON.stringify(connection),/refresh-1|graph-access/,'tokens stay encrypted');
 const flagged=await waitFor(async()=>(await store.entity('Workspace').get(shop.workspace.id)).calendar_health?.state==='reconnect_needed');
 assert.ok(flagged,'the workspace is flagged');
 const mail=await waitFor(()=>mailSince(before).find((m:any)=>m.to===shop.email&&/reconnect your diary/.test(m.subject)));
 assert.ok(mail,'the owner is emailed');assert.match(mail.body,/enquiry form/);assert.match(mail.body,/Calendar connections/);assert.doesNotMatch(mail.subject+mail.body,/—/,'no em dashes');
 // The visitor can still leave their details for the team.
 const manual=await v.call('manageCallbacks',{action:'submit',name:'Iris Bell',email:'iris@example.invalid',phone:'07700900666',answers:{appointment_type:'Fitting'},preferredTime:'Saturday morning',idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(manual.status,200,JSON.stringify(manual.data));assert.match(manual.data.message,/request has been saved/);
 // A typed appointment request now gets the enquiry form rather than diary times.
 const w=visitor(shop.workspace.embed_key);const turn=await w.say('Hello, can I book a bridal appointment please?');
 assert.equal(turn.data.bd?.requestType,'appointment');assert.notEqual(turn.data.bd?.bookable,true,'appointments fall back to the enquiry form');
 // Command Centre (Calendar and Leads banner) and the settings page.
 const seen=await shop.staff('manageCallbacks',{action:'bookingHealth'});
 assert.equal(seen.status,200);assert.equal(seen.data.calendar.state,'reconnect_needed');assert.match(seen.data.calendar.message,/needs reconnecting/);
 const config=await shop.staff('manageCallbacks',{action:'getConfig'});
 assert.equal(config.data.connections.find((c:any)=>c.provider==='outlook').needs_reconnect,true);
 // Staff console: the Customers list flag comes from the same record.
 const ws=await store.entity('Workspace').get(shop.workspace.id);assert.equal(health.calendarHealthView(ws).state,'reconnect_needed');
 // At most one email a day while it lasts.
 const count=outbox().filter((m:any)=>m.to===shop.email&&/reconnect your diary/.test(m.subject)).length;
 await health.flagCalendarReconnect(shop.workspace.id,{provider:'outlook'});
 assert.equal(outbox().filter((m:any)=>m.to===shop.email&&/reconnect your diary/.test(m.subject)).length,count,'not emailed again within a day');
 // Reconnecting clears it at once and booking works again.
 graph.refuseRefresh=false;graph.me=shop.email;
 const start=await realFetch(API+'/api/oauth/outlook/start',{headers:{authorization:'Bearer '+shop.staff.token}});
 const state=new URL((await start.json() as any).url).searchParams.get('state');
 await realFetch(API+'/api/oauth/outlook/callback?code=code-'+randomUUID()+'&state='+state,{redirect:'manual',headers:{cookie:'engage_oauth='+state,authorization:'Bearer '+shop.staff.token}});
 const cleared=await shop.staff('manageCallbacks',{action:'bookingHealth'});
 assert.equal(cleared.data.calendar.state,'ok','the banner clears after reconnecting');
 const again=await callbackVisitor(shop.workspace.embed_key);
 assert.ok(again.times.slots.length>0,'times are offered again');
});

test('H2: the maintenance check finds a broken diary before any visitor does',async()=>{
 const shop=await outlookShop('probe');
 await store.entity('OAuthConnection').update(shop.connection.id,{expires_at:new Date(Date.now()-60_000).toISOString()});
 graph.refuseRefresh=true;
 try{
  const ws=await store.entity('Workspace').get(shop.workspace.id);
  const result=await health.checkCalendarHealth(ws,{probe:true});
  assert.equal(result.state,'reconnect_needed');
  assert.equal((await store.entity('Workspace').get(shop.workspace.id)).calendar_health.state,'reconnect_needed');
 }finally{graph.refuseRefresh=false;}
});

// ---------------------------------------------------------------- H1

test('H1: Graph 429 and 5xx are retried with backoff honouring Retry-After; a create is retried only on 429',async()=>{
 const shop=await outlookShop('retry');
 await callbackVisitor(shop.workspace.embed_key);// a fresh token
 const waits:number[]=[];const sleep=async(ms:number)=>{waits.push(ms);};
 const view='https://graph.microsoft.com/v1.0/me/calendarView?startDateTime=2030-01-01T00:00:00Z&endDateTime=2030-01-02T00:00:00Z';
 graph.failNext.push({method:'GET',path:'/me/calendarView',status:429,retryAfter:2},{method:'GET',path:'/me/calendarView',status:503});
 const ok=await calendar.call(graph.token,view,{},{sleep});
 assert.ok(Array.isArray(ok.value));assert.deepEqual(waits,[2000,800],'Retry-After seconds honoured, then backoff');
 // A Retry-After longer than a visitor can wait is not cut short: the error carries it for the reconciliation schedule.
 waits.length=0;graph.failNext.push({method:'GET',path:'/me/calendarView',status:429,retryAfter:120});
 await assert.rejects(calendar.call(graph.token,view,{},{sleep}),(e:any)=>e.providerStatus===429&&e.retryAfterMs===120000);
 assert.deepEqual(waits,[],'not retried sooner than asked');
 // A 503 on a create may have made the event, so it is not repeated here (reconciliation looks for it first).
 const posts=graph.posts;graph.failNext.push({method:'POST',path:'/me/events',status:503});
 await assert.rejects(calendar.call(graph.token,'https://graph.microsoft.com/v1.0/me/events',{method:'POST',body:JSON.stringify({})},{sleep}),(e:any)=>e.providerStatus===503);
 assert.equal(graph.posts,posts,'the create was not sent twice');
 // Three failures in a row are reported.
 for(let i=0;i<calendar.RETRY.attempts;i++)graph.failNext.push({method:'GET',path:'/me/calendarView',status:502});
 await assert.rejects(calendar.call(graph.token,view,{},{sleep}),(e:any)=>e.providerStatus===502);
 assert.equal(calendar.retryAfterMs('Wed, 21 Oct 2015 07:28:00 GMT',Date.parse('2015-10-21T07:27:00Z')),60000,'an HTTP date is understood');
});

test('H1: an unknown reservation is reconciled automatically without a second event; one that cannot be confirmed alerts the business once',async()=>{
 const shop=await outlookShop('reconcile');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 graph.loseNextPost=true;const posts=graph.posts;
 const saved=await submit(v,times.slots[1].start);
 assert.equal(saved.status,200);assert.equal(saved.data.pending,true);
 let row=await store.entity('CallbackRequest').get(saved.data.requestId);
 assert.equal(row.reservation_state,'unknown');
 // Not before its retry window.
 const early=await reconcile.reconcileWorkspace(shop.workspace,{now:Date.now()});
 assert.equal(early.checked,0);
 // Its retry window opens (three minutes after the attempt).
 await store.entity('CallbackRequest').update(row.id,{next_attempt_at:new Date(Date.now()-1000).toISOString()});
 const later=await reconcile.reconcileWorkspace(shop.workspace);
assert.equal(later.checked,1);assert.equal(later.reserved,1);
 row=await store.entity('CallbackRequest').get(row.id);
 assert.equal(row.reservation_state,'reserved');assert.equal(row.status,'Scheduled');
 assert.equal(graph.posts,posts+1,'found by transactionId: no second event');
 // One the calendar never confirms: after five attempts the business is emailed once and it stays for the team.
 const {v:w,times:t2}=await callbackVisitor(shop.workspace.embed_key);
 graph.loseNextPost=true;const second=await submit(w,t2.slots[2].start,'Jade Moor');
 await store.entity('CallbackRequest').update(second.data.requestId,{attempts:5});
 const before=mailMark();
 const stopped=await reconcile.reconcileWorkspace(shop.workspace,{now:Date.now()+10*60_000});
 assert.equal(stopped.alerted,1);
 const alert=mailSince(before).find((m:any)=>m.to===shop.email&&/Check a callback booking/.test(m.subject));
 assert.ok(alert,'the owner is alerted');assert.match(alert.body,/UK time/);assert.doesNotMatch(alert.body,/holly@|07700/,'no visitor contact details in the alert');
 const again=await reconcile.reconcileWorkspace(shop.workspace,{now:Date.now()+12*60_000});
 assert.equal(again.alerted,0,'alerted once');
 const kept=await store.entity('CallbackRequest').get(second.data.requestId);
 assert.equal(kept.status,'Needs follow-up');assert.ok(kept.reconcile_alerted_at);
});

test('L1: recovery finds the event by its Engage reference when calendarView leaves out transactionId',async()=>{
 const shop=await outlookShop('bodypreview');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 graph.loseNextPost=true;const posts=graph.posts;
 const saved=await submit(v,times.slots[0].start);
 graph.omitTransactionId=true;
 try{
  await store.entity('CallbackRequest').update(saved.data.requestId,{next_attempt_at:new Date(Date.now()-1000).toISOString()});
  const after=await service.recoverCallback(saved.data.requestId);
  assert.equal(after.reservation_state,'reserved');assert.equal(graph.posts,posts+1,'no second event');
 }finally{graph.omitTransactionId=false;}
});

// ---------------------------------------------------------------- H3 and L4

test('H3 and L4: offered times span several days, at most three a day, and every time says its time zone',async()=>{
 const shop=await outlookShop('spread');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 const days=new Map<string,number>();for(const s of times.slots)days.set(s.day,(days.get(s.day)||0)+1);
 assert.ok(days.size>=5,'times on at least five different days, not twelve starts on one: '+days.size);
 assert.ok([...days.values()].every(n=>n<=3),'at most three a day');
 assert.ok(times.slots.some((s:any)=>/^Saturday/.test(s.label)),'a Saturday is offered');
 assert.equal(times.timezone,'Europe/London');
 const booked=await submit(v,times.slots.find((s:any)=>/^Saturday/.test(s.label)).start);
 assert.equal(booked.data.status,'Scheduled');assert.match(booked.data.message,/UK time/,'the chat confirmation says UK time');
 // Pure spread: 12 starts on one morning and some the next day.
 const cfg={timezone:'Europe/London'};const day=(d:string,h:number,m:number)=>({start:new Date(Date.UTC(2027,0,Number(d),h,m)).toISOString(),label:''});
 const many=[...Array.from({length:12},(_,i)=>day('11',9+Math.floor(i/4),(i%4)*15)),day('12',10,0),day('12',14,0)];
 const spread=calendar.spreadSlots(many,cfg.timezone);
 assert.deepEqual(spread.map((s:any)=>s.day),['2027-01-11','2027-01-11','2027-01-11','2027-01-12','2027-01-12']);
 assert.equal(calendar.zoneLabel('Europe/London'),'UK time');
});

// ---------------------------------------------------------------- M2

test('M2: the handover email states a booked time only when the diary confirmed it',async()=>{
 const shop=await outlookShop('handovertime');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 graph.failNext.push({method:'POST',path:'/me/events',status:503});
 const saved=await submit(v,times.slots[3].start,'Kate Fern');
 const row=await store.entity('CallbackRequest').get(saved.data.requestId);
 assert.equal(row.reservation_state,'unknown');
 const svc={entities:new Proxy({},{get:(_t,name:string)=>store.entity(name)})};
 const ctx:any=await handover.gatherHandover(svc,{workspace:shop.workspace,kind:'CallbackRequest',id:row.id});
 const details=handover.prospectDetails(ctx);
 assert.ok(!details.some(([label])=>label==='Callback time'||label==='Booked slot'),'never called booked');
 const requested=details.find(([label])=>label==='Requested time (not booked)');
 assert.ok(requested);assert.match(requested![1],/Not yet confirmed in the diary/);
 assert.doesNotMatch(handover.structuredBrief(ctx),/They booked/);
 // A reservation the diary refused (time taken): not booked, with the reason.
 ctx.record={...ctx.record,reservation_state:'none',failure_reason:'Selected time is no longer available.'};
 assert.match(handover.prospectDetails(ctx).find(([l])=>l==='Requested time (not booked)')![1],/Not booked \(Selected time is no longer available\)\. Arrange a time/);
 // Confirmed: booked.
 ctx.record={...ctx.record,reservation_state:'reserved'};
 assert.ok(handover.prospectDetails(ctx).some(([l])=>l==='Callback time'));
 assert.match(handover.structuredBrief(ctx),/They booked/);
 // The written email for the unconfirmed one.
 await handover.settleHandovers();
 const sent=await waitFor(()=>outbox().find((m:any)=>m.to===shop.email&&/New callback request/.test(m.subject)&&/Kate/.test(m.subject)));
 assert.ok(sent,'the handover is emailed');assert.match(sent.body,/Requested time \(not booked\)/);assert.doesNotMatch(sent.body,/Callback time:/);
});

// ---------------------------------------------------------------- M5

test('M5: two enquiry submits at once make one lead and one team email',async()=>{
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_rel_double_0001',owner:'double@reliability.invalid',calendar:false});await confirmAddress(workspace.id,'double@reliability.invalid');
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Hello, can I book a bridal appointment please?');assert.equal(turn.data.bd?.detailsRequired,true);
 const before=mailMark();
 const body={action:'submit',name:'Lily Shaw',email:'lily@example.invalid',phone:'07700 900777',details:'Bridal appointment',preferredTime:'Saturday',requestType:'booking',timezone:'Europe/London',consent:true};
 const [a,b]=await Promise.all([v.call('manageLeadRequest',body),v.call('manageLeadRequest',body)]);
 assert.equal(a.status,200,JSON.stringify(a.data));assert.equal(b.status,200,JSON.stringify(b.data));
 assert.equal(a.data.id,b.data.id,'the same lead');
 assert.equal((await store.entity('LeadRequest').filter({workspace_id:workspace.id})).length,1);
 await handover.settleHandovers();await new Promise(r=>setTimeout(r,300));
 assert.equal(mailSince(before).filter((m:any)=>m.to==='double@reliability.invalid'&&/New appointment request/.test(m.subject)).length,1,'one team email');
});

// ---------------------------------------------------------------- M6

test('M6: a handover stuck in sending is sent; a failed one gets extra rounds, then the business and staff are alerted once',async()=>{
 const shop=await outlookShop('handoversweep');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 const saved=await submit(v,times.slots[0].start,'Mia Rowe');
 await handover.settleHandovers();
 const id=saved.data.requestId;
 // A callback the diary confirmed is "New callback booked" (v0.7 QA and handover review H1), not a request.
 const mails=()=>outbox().filter((m:any)=>m.to===shop.email&&/Mia/.test(m.subject)&&/New callback booked/.test(m.subject)).length;
 const first=await waitFor(()=>mails()>=1);assert.ok(first,'sent normally');
 // A restart mid-send leaves it "sending": the sweep sends it again.
 const row=await store.entity('CallbackRequest').get(id);
 await store.entity('CallbackRequest').update(id,{handover:{...row.handover,email:{...row.handover.email,state:'sending',recipients:[{email:shop.email,state:'sending'}],attempts:[]}}});
 const sweep=await reconcile.sweepHandovers(shop.workspace,{now:Date.now()+20*60_000});
 assert.equal(sweep.stalled,1);await handover.settleHandovers();
 assert.equal((await store.entity('CallbackRequest').get(id)).handover.email.state,'sent');assert.equal(mails(),2,'sent again after the stall');
 // Failed after its own retries: two more rounds an hour apart, then one alert.
 const r2=await store.entity('CallbackRequest').get(id);
 await store.entity('CallbackRequest').update(id,{handover:{...r2.handover,email:{...r2.handover.email,state:'failed',failures:5,recipients:[{email:shop.email,state:'failed'}],attempts:[]}}});
 const extra=await reconcile.sweepHandovers(shop.workspace,{now:Date.now()+2*3600_000});
 assert.equal(extra.extra_rounds,1);await handover.settleHandovers();
 assert.equal((await store.entity('CallbackRequest').get(id)).handover.email.state,'sent','the extra round delivered it');
 const r3=await store.entity('CallbackRequest').get(id);
 await store.entity('CallbackRequest').update(id,{handover:{...r3.handover,email:{...r3.handover.email,state:'failed',extra_rounds:2,recipients:[{email:shop.email,state:'failed'}],attempts:[]}}});
 const before=mailMark();
 const alerted=await reconcile.sweepHandovers(shop.workspace,{now:Date.now()+3*3600_000});
 assert.equal(alerted.alerted,1);
 const alert=mailSince(before).find((m:any)=>m.to===shop.email&&/handover email could not be sent/.test(m.subject));
 assert.ok(alert);assert.match(alert.body,/Leads/);
 assert.equal((await reconcile.sweepHandovers(shop.workspace,{now:Date.now()+4*3600_000})).alerted,0,'alerted once');
 const seen=await shop.staff('manageCallbacks',{action:'bookingHealth'});assert.equal(seen.data.handover_failed,1,'shown in the Command Centre');
 // A handover that was never queued (the queue write failed) is sent by the sweep.
 const {v:w,times:t2}=await callbackVisitor(shop.workspace.embed_key);
 const lost=await submit(w,t2.slots[1].start,'Nora Vale');await handover.settleHandovers();
 await store.entity('CallbackRequest').update(lost.data.requestId,{handover:null});
 const queued:any[]=[];
 const never=await reconcile.sweepHandovers(shop.workspace,{now:Date.now()+20*60_000,queue:(async(input:any)=>{queued.push(input);return null;}) as any});
 assert.ok(queued.some(q=>q.id===lost.data.requestId),'requeued');assert.ok(never.requeued>=1);
});

// ---------------------------------------------------------------- M3, M7

test('M3: with team calendars a time outside the routed person’s hours is refused at booking',async()=>{
 const shop=await outlookShop('routing');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 const conversation=await store.entity('Conversation').get(v.session.conversationId);
 const config={...conversation.callback_config,host_workspace_id:shop.workspace.id,fields:[],hours:['0:09:00-10:00'],assigned_person:{id:'p1',name:'Sam',email:'',reason:'test'}};
 const slot=times.slots.find((s:any)=>!/^Sunday/.test(s.label));
 await assert.rejects(service.createCallback(shop.workspace,conversation,config,{idempotencyKey:randomUUID(),name:'Ola Park',email:'ola@example.invalid',phone:'07700900888',answers:{},confirmed:true,consent:true,start:slot.start}),
  (e:any)=>e.status===409&&/not available with the person/.test(e.message));
});

test('M7: staff can cancel an Outlook booking while the workspace is paused',async()=>{
 const shop=await outlookShop('pausedcancel');
 const {v,times}=await callbackVisitor(shop.workspace.embed_key);
 const booked=await submit(v,times.slots[0].start,'Pia Ross');assert.equal(booked.data.status,'Scheduled');
 await store.entity('Workspace').update(shop.workspace.id,{status:'paused'});
 const deletes=graph.deletes;
 const cancelled=await shop.staff('manageCallbacks',{action:'status',requestId:booked.data.requestId,status:'Cancelled'});
 assert.equal(cancelled.status,200,JSON.stringify(cancelled.data));assert.equal(graph.deletes,deletes+1,'the diary event is removed');
 await store.entity('Workspace').update(shop.workspace.id,{status:'active'});
 // A diary owner who has lost access: the error says so, so staff can cancel in Engage and remove the event by hand.
 const row=await store.entity('CallbackRequest').get(booked.data.requestId);
 await store.entity('Workspace').update(shop.workspace.id,{owner_email:'someone.new@reliability.invalid'});
 await assert.rejects(calendar.calendarClient(row.config,{staff:true}),(e:any)=>e.hostRevoked===true);
 await store.entity('Workspace').update(shop.workspace.id,{owner_email:shop.email});
});

// ---------------------------------------------------------------- L3, L5, M1, L2

test('L3: the visitor gate fails closed when the switches cannot be read',async()=>{
 const kill=await import('../../server/shared/kill-switch.ts');
 const broken={entities:{PilotSettings:{filter:async()=>{throw new Error('database unavailable');},list:async()=>{throw new Error('database unavailable');},get:async()=>{throw new Error('database unavailable');}}}};
 const ws={id:'w1',status:'active',assistant_on_website:true};
 // The workspace record (which holds the customer's own switch) cannot be read: refused with "try again".
 const blocked=await kill.visitorGate(broken,'manageLeadRequest',{key:'kb_reliability_01'},async()=>{throw new Error('database unavailable');});
 assert.equal(blocked?.status,503);assert.match(blocked!.body.error,/try again/);assert.doesNotMatch(blocked!.body.error,/—/);
 // The platform switch keeps its last known value when its row cannot be read (an existing, deliberate choice), and the
 // customer's own switch is read from the workspace record, so a customer who switched off is still refused.
 assert.equal((await kill.visitorGate(broken,'manageCallbacks',{key:'kb_reliability_01'},async()=>({...ws,assistant_on_website:false})))?.status,403);
 assert.equal(await kill.visitorGate(broken,'manageLeadRequest',{key:'kb_unknown_0001'},async()=>null),null,'an unknown key still gets the endpoint’s own answer');
});

test('L5: qualification words match whole words and ignore a negation',async()=>{
 const {mentions}=await import('../../server/shared/qualification-criteria.ts');
 assert.equal(mentions('not now thanks',['now']),false);
 assert.equal(mentions('nowhere near ready',['now']),false);
 assert.equal(mentions('not today',['today']),false);
 assert.equal(mentions('I would like to come in today',['today']),true);
 assert.equal(mentions('we are ready to order',['ready']),true);
 assert.equal(mentions('my weddings',['wedding']),true);
});

test('M1 and L2 (fixed by the security stream, verified here): no off-site sign-in redirect; no internal error text to visitors',async()=>{
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_rel_redirect_01',owner:'redirect@reliability.invalid'});
 const staff=await owner(workspace.id,'redirect@reliability.invalid');
 for(const returnTo of ['/.//evil.example','/..//evil.example',ORIGIN+'//evil.example','/\\evil.example','https://evil.example/']){
  const start=await realFetch(API+'/api/oauth/outlook/start?returnTo='+encodeURIComponent(returnTo),{headers:{authorization:'Bearer '+staff.token}});
  assert.equal(start.status,200);
  const state=new URL((await start.json() as any).url).searchParams.get('state');
  const rows=await store.entity('OAuthState').filter({provider:'outlook'},'-created_date',50);
  const {digest}=await import('../../server/runtime/auth.ts');
  const row=rows.find((r:any)=>r.token_digest===digest(String(state)));
  assert.equal(row?.return_to,'/portal',returnTo+' falls back to the portal');
 }
 const source=readFileSync('server/functions/manageLeadRequest/entry.ts','utf8');
 assert.doesNotMatch(source,/detail:\s*String\(error/,'the public lead endpoint returns no error detail');
});
