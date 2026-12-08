// Leads, Add lead (server/shared/manual-lead.ts, manageCallbacks action createLead) on the real API and a real SQLite
// store. A lead the business adds by hand is the same CallbackRequest the visitor's form saves, so the Leads list shows
// it; a simple callback is New, a scheduled one keeps the requested time only. Nothing is reserved in the calendar and
// nobody is emailed. Tenant isolation, server-side validation and an idempotent retry on the client request id.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-manual-lead-'));
const ORIGIN='https://manual-lead.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',ANSWER_CACHE:'off',ANSWER_WARM:'off',ENGAGE_INTERNAL_SECRET:'m'.repeat(48),
 TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64')});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace,BRIDAL_PASSWORD}=await import('../../scripts/e2e-booking-seed.ts');
const manual=await import('../../server/shared/manual-lead.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

const outbox=()=>{try{return readdirSync(join(dir,'outbox')).length;}catch{return 0;}};
async function post(name:string,body:any,headers:any={}){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,...headers},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
async function owner(workspaceId:string,email:string){
 const login=await fetch(API+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email,password:BRIDAL_PASSWORD})});
 const {access_token:token}=await login.json() as any;assert.ok(token,'the owner can sign in');
 return (name:string,body:any)=>post(name,{workspaceId,...body},{authorization:'Bearer '+token});
}
// A UK date (DD/MM/YYYY) some days ahead, read in Europe/London, and the instant 14:30 UK time on that day is.
const ukDate=(days:number)=>new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'2-digit',month:'2-digit',year:'numeric'}).format(new Date(Date.now()+days*86400000));
const instant=(uk:string,time:string)=>{const [d,m,y]=uk.split('/');const guess=new Date(y+'-'+m+'-'+d+'T'+time+':00Z');const shown=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(guess);const offset=(Number(shown.slice(0,2))*60+Number(shown.slice(3)))-(guess.getUTCHours()*60+guess.getUTCMinutes());return new Date(guess.getTime()-offset*60000).toISOString();};
let serial=0;const requestId=()=>'manual-lead-test-'+String(++serial).padStart(4,'0');

test('Add lead: a simple callback and a scheduled enquiry appear in Leads, nothing is booked or emailed, retries are idempotent and tenants are isolated',async()=>{
 const {workspace:a}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_manual_lead_a_0001',owner:'a@manual-lead.invalid'});
 const {workspace:b}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_manual_lead_b_0001',owner:'b@manual-lead.invalid'});
 const ownerA=await owner(a.id,'a@manual-lead.invalid'),ownerB=await owner(b.id,'b@manual-lead.invalid');
 const mailBefore=outbox();

 // Signed out, or for another customer's workspace: refused.
 assert.equal((await post('manageCallbacks',{workspaceId:a.id,action:'createLead'})).status,401);
 const simple={action:'createLead',leadType:'callback',name:'Alex Example',email:'',phone:'07700 900123',request:'Call about a fitting',when:'asap',note:'Prefers mornings',clientRequestId:requestId()};
 const crossed=await ownerB('manageCallbacks',{...simple,workspaceId:a.id});
 assert.equal(crossed.status,403,'the owner of B cannot add a lead to A');

 // A simple callback: New, as soon as possible, the UK number stored as +44, added by the signed-in user.
 const first=await ownerA('manageCallbacks',simple);assert.equal(first.status,200,JSON.stringify(first.data));
 const lead=first.data.lead;
 assert.equal(first.data.created,true);assert.equal(lead.type,'Callback');assert.equal(lead.status,'New');assert.equal(lead.phone,'+447700900123');
 assert.equal(lead.preferredTime,'As soon as possible');assert.equal(lead.requestedTime,'');assert.equal(lead.start,'');assert.equal(lead.addedBy,'a@manual-lead.invalid');assert.equal(lead.summary,'Call about a fitting');

 // The same request id again (a retry after a lost reply): the same lead, nothing new. Different details: refused.
 const retry=await ownerA('manageCallbacks',simple);assert.equal(retry.status,200);assert.equal(retry.data.created,false);assert.equal(retry.data.lead.id,lead.id);
 const changed=await ownerA('manageCallbacks',{...simple,name:'Someone Else'});assert.equal(changed.status,409);

 // A scheduled enquiry: the requested time in the workspace's time zone, kept as a requested time only. A card number
 // typed into the request is removed before it is saved.
 const day=ukDate(10);
 const scheduled=await ownerA('manageCallbacks',{action:'createLead',leadType:'enquiry',name:'Sam Example',email:'Sam@Example.invalid',phone:'',request:'Price list please, card 4111 1111 1111 1111',when:'time',date:day,time:'14:30',clientRequestId:requestId()});
 assert.equal(scheduled.status,200,JSON.stringify(scheduled.data));
 const later=scheduled.data.lead;
 assert.equal(later.type,'Enquiry');assert.equal(later.status,'New');assert.equal(later.email,'sam@example.invalid');assert.equal(later.start,'','no booking start');
 assert.equal(later.requestedTime,instant(day,'14:30'));assert.equal(later.preferredTime,day+' at 14:30 UK time');
 assert.ok(!/4111/.test(later.summary)&&/card number removed/.test(later.summary),'card numbers are removed');

 // Both appear in the Leads list (manageLeads), A only; B sees neither.
 const list=await ownerA('manageLeads',{});assert.equal(list.status,200);
 const ids=list.data.items.map((item:any)=>item.id);assert.ok(ids.includes(lead.id)&&ids.includes(later.id),'both leads are listed');
 assert.equal(list.data.items.find((item:any)=>item.id===later.id).requestedTime,later.requestedTime);
 assert.equal((await ownerA('manageLeads',{type:'Enquiry'})).data.items.filter((item:any)=>item.id===later.id).length,1,'the enquiry filter finds it');
 const other=await ownerB('manageLeads',{});assert.equal(other.status,200);assert.ok(!other.data.items.some((item:any)=>[lead.id,later.id].includes(item.id)),'B cannot see A\'s leads');
 assert.equal((await ownerB('manageCallbacks',{action:'detail',requestId:lead.requestId})).status,404,'B cannot open A\'s lead');

 // The detail shows who added it and the note; the activity records the acting user's email.
 const detail=await ownerA('manageCallbacks',{action:'detail',requestId:lead.requestId});assert.equal(detail.status,200);
 assert.equal(detail.data.request.source,'manual');assert.equal(detail.data.request.answers.staff_note,'Prefers mornings');assert.equal(detail.data.request.idempotency_key,undefined);
 assert.match(detail.data.activity[0].action,/Added in Leads by a@manual-lead\.invalid as a callback request, call as soon as possible/);

 // No calendar reservation: nothing in the calendar around the requested time, no capacity held, no email sent.
 const from=new Date(Date.parse(later.requestedTime)-86400000).toISOString(),to=new Date(Date.parse(later.requestedTime)+86400000).toISOString();
 const calendar=await ownerA('manageInternalCalendar',{action:'list',from,to});assert.equal(calendar.status,200,JSON.stringify(calendar.data));
 assert.ok(!JSON.stringify(calendar.data).includes('Sam Example'),'the requested time is not in the calendar');
 const rows=await store.entity('CallbackRequest').filter({workspace_id:a.id},'-created_date',50);
 assert.equal(rows.length,2);for(const row of rows){assert.equal(row.reservation_state,'none');assert.equal(row.host_account_id,'');assert.equal(row.start,'');assert.equal(row.provider,'manual');assert.equal(row.conversation_id,'');}
 assert.equal(outbox(),mailBefore,'no email is sent');
});

test('Add lead: every input is checked on the server',async()=>{
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_manual_lead_v_0001',owner:'v@manual-lead.invalid'});
 const call=await owner(workspace.id,'v@manual-lead.invalid');
 const base={action:'createLead',leadType:'callback',name:'Alex',email:'alex@example.invalid',phone:'',request:'A callback',when:'asap'};
 const refused=async(change:any,pattern:RegExp)=>{const result=await call('manageCallbacks',{...base,clientRequestId:requestId(),...change});assert.equal(result.status,400,JSON.stringify(change));assert.match(result.data.error,pattern);};
 await refused({leadType:'booking'},/lead type/);
 await refused({name:'  '},/name/);
 await refused({name:'x'.repeat(101)},/name/);
 await refused({email:'',phone:''},/email address or a phone number/);
 await refused({email:'not-an-email'},/valid email/);
 await refused({phone:'12'},/valid phone/);
 await refused({request:''},/what they want/);
 await refused({when:'later'},/when to call/);
 await refused({when:'time',date:'2027-01-10',time:'10:00'},/DD\/MM\/YYYY/);
 await refused({when:'time',date:'31/02/2027',time:'10:00'},/does not exist/);
 await refused({when:'time',date:ukDate(3),time:'25:00'},/00:00 and 23:59/);
 await refused({when:'time',date:'01/01/2020',time:'10:00'},/future/);
 await refused({clientRequestId:'short'},/Refresh/);
 // The spring clock change: 01:30 UK time on the last Sunday of March does not exist.
 assert.throws(()=>manual.requestedTime('28/03/2027','01:30','Europe/London',Date.parse('2027-01-01T00:00:00Z')),/clocks change/);
 assert.equal(manual.requestedTime('10/07/2027','14:30','Europe/London',Date.parse('2027-01-01T00:00:00Z')).iso,'2027-07-10T13:30:00.000Z','BST is applied');
 assert.equal(manual.requestedTime('10/01/2027','14:30','Europe/London',Date.parse('2027-01-01T00:00:00Z')).iso,'2027-01-10T14:30:00.000Z','GMT is applied');
 assert.equal((await store.entity('CallbackRequest').filter({workspace_id:workspace.id},'-created_date',10)).length,0,'nothing was saved');
});
// Release audit 08/12, N3: a lead added by hand is not counted on the Dashboard as captured by the assistant.
test('leads added by hand are not counted as assistant leads or callbacks on the Dashboard',async()=>{
 const {summariseTelemetry}=await import('../../server/shared/telemetry.ts');
 const at='2026-11-05T10:00:00.000Z';
 const data={conversations:[],messages:[],leads:[],usage:[],voice:[],callbacks:[{id:'c1',created_date:at,status:'New',appointment_kind:'callback'},{id:'c2',created_date:at,status:'New',source:'manual',appointment_kind:'callback'}]};
 const result=summariseTelemetry(data,new Date('2026-11-01T00:00:00.000Z'),new Date('2026-12-01T00:00:00.000Z'));
 assert.equal(result.summary.leads,1);assert.equal(result.summary.callbacks,1);
 assert.equal(result.byDay.reduce((n:number,row:any)=>n+(row.leads||0),0),1);
});
