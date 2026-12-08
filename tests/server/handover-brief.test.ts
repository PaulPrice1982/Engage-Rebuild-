// v0.7 handover review fixes (docs/reviews/REVIEW-HANDOVER.md): Talk to a person always hands over (B1), safeguarding
// handovers are emailed without the disclosure (H3), a time is only called booked when confirmed (H1), the request type
// is right everywhere (H2), an email-only visitor can be handed over (H4), and the At a glance line. Real API on a
// throwaway SQLite store, the local outbox as the mail sender and the provider stub. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-handover-brief-'));
const ORIGIN='https://handover-brief.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-synthetic-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 HANDOVER_PERSON_DELAY_MS:'0',PROVIDER_STUB_BRIEF_MS:'5',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'b'.repeat(48)});

const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD}=await import('../../scripts/e2e-booking-seed.ts');
const handover=await import('../../server/shared/handover.ts');
const {normaliseLead,activeUrgency}=await import('../../server/shared/unified-leads.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await handover.settleHandovers();await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

const outbox=()=>{try{return readdirSync(join(dir,'outbox')).sort().map(name=>JSON.parse(readFileSync(join(dir,'outbox',name),'utf8')));}catch{return [];}};
async function waitFor<T>(check:()=>Promise<T>|T,ms=8000):Promise<T>{const end=Date.now()+ms;for(;;){const value=await check();if(value||Date.now()>end)return value;await new Promise(r=>setTimeout(r,50));}}
const TEAM='bookings@ivorylane.invalid';
const mailsTo=(after:number)=>outbox().slice(after).filter((m:any)=>m.to===TEAM);
async function post(name:string,body:any,headers:any={}){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,...headers},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
function visitor(key:string){
 const session:any={conversationId:null,sessionToken:null};
 const call=async(name:string,body:any)=>{const result=await post(name,{key,hostOrigin:ORIGIN,...session,...body});if(result.data?.conversationId){session.conversationId=result.data.conversationId;session.sessionToken=result.data.sessionToken||session.sessionToken;}return result;};
 return {session,call,say:(message:string)=>call('converseWithAgent',{message,turnId:randomUUID(),inputMode:'text'})};
}
async function signIn(email:string,password:string){
 const response=await fetch(API+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email,password})});
 const {access_token:token}=await response.json() as any;assert.ok(token,'signed in');
 return (name:string,body:any)=>post(name,body,{authorization:'Bearer '+token});
}
let ready:any=null;
async function workspace(){
 if(ready)return ready;
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_handover_brief_0001'});
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const before=outbox().length;
 assert.equal((await owner('manageHandover',{workspaceId:workspace.id,action:'add',emails:TEAM})).status,200);
 const link=/https?:\/\/\S+handover-confirm\?token=(\S+)/.exec(mailsTo(before)[0].body)!;
 await fetch(API+'/api/handover-confirm',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'token='+link[1]});
 ready=workspace;return workspace;
}
const {memoryService}=await import('./helpers/memory-service.ts');
const svc={entities:new Proxy({},{get:(_t,name:string)=>store.entity(name)})};
const personRows=(ws:any,conversationId:string)=>store.entity('LiveHandover').filter({workspace_id:ws.id,conversation_id:conversationId,handover_kind:'person'},'-created_date',5);

// ---------------------------------------------------------------- B1

test('B1: Talk to a person with nobody free hands the visitor over, even if they never fill in the form',async()=>{
 const ws=await workspace();
 const before=outbox().length;
 const v=visitor(ws.embed_key);
 assert.equal((await v.say('Do you have any ivory lace gowns in a size 14?')).status,200);
 const pressed=await v.call('manageCallbacks',{action:'personRequest'});
 assert.equal(pressed.status,200,JSON.stringify(pressed.data));
 assert.equal(pressed.data.route,'callback_or_booking','the form is still offered');
 const rows=await waitFor(async()=>{const r=await personRows(ws,v.session.conversationId);return r.length?r:null;});
 assert.ok(rows,'a person handover is recorded');assert.equal(rows!.length,1);
 const mail:any=await waitFor(()=>mailsTo(before).find((m:any)=>/^Visitor asked for a person/.test(m.subject)));
 assert.ok(mail,'and emailed to the confirmed address');
 assert.match(mail.body,/Visitor: Do you have any ivory lace gowns in a size 14\?/);
 // Pressing again within the hour does not make a second one.
 await v.call('manageCallbacks',{action:'personRequest'});await handover.settleHandovers();
 assert.equal((await personRows(ws,v.session.conversationId)).length,1);
});

test('B1: Talk to a person, then the form: the team gets one email (the request), the person handover is covered',async()=>{
 const ws=await workspace();
 const before=outbox().length;
 const v=visitor(ws.embed_key);
 await v.say('Hello, can I book a bridal appointment please?');
 process.env.HANDOVER_PERSON_DELAY_MS='600000';
 try{await v.call('manageCallbacks',{action:'personRequest'});await handover.settleHandovers();}finally{process.env.HANDOVER_PERSON_DELAY_MS='0';}
 const rows=await personRows(ws,v.session.conversationId);assert.equal(rows.length,1,'recorded, waiting the person-request delay');
 const saved=await v.call('manageLeadRequest',{action:'submit',name:'Grace Hill',email:'grace@example.invalid',phone:'07700 900555',details:'Bridal appointment',preferredTime:'Friday',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 await waitFor(()=>mailsTo(before).length>=1);
 // The delayed person job runs later: covered by the request, so no second email.
 const result=await handover.processHandover(svc,{workspace:ws,kind:'LiveHandover',id:rows[0].id});
 assert.equal(result.skipped,'covered');
 await handover.settleHandovers();
 assert.equal(mailsTo(before).length,1,'one email');
 assert.match(mailsTo(before)[0].subject,/Grace/);
 assert.equal((await store.entity('LiveHandover').get(rows[0].id)).handover.email.state,'covered');
});

// ---------------------------------------------------------------- H3

test('H3: a safeguarding handover is emailed with the care note and contact details, never the transcript; the Command Centre keeps it',async()=>{
 const ws=await workspace();
 const before=outbox().length;
 const v=visitor(ws.embed_key);
 const disclosure='My wedding has been called off and I don\'t want to be here anymore.';
 await v.say('Hi, I bought a dress from you in the summer.');
 await v.say(disclosure);
 const conversation=await store.entity('Conversation').get(v.session.conversationId);
 assert.ok(conversation.safeguarding?.category,'the guard recorded a safeguarding signal');
 await v.call('manageCallbacks',{action:'personRequest'});
 const mail:any=await waitFor(()=>mailsTo(before).find((m:any)=>/^Handle with care: Visitor asked for a person/.test(m.subject)));
 assert.ok(mail,'handed over, with the care prefix and no bracketed tag');
 assert.doesNotMatch(mail.subject,/\[|distress|exploitation|minor/i,'no category in the subject');
 assert.match(mail.body,/^Handle with care: this conversation included a safeguarding signal/);
 for(const text of [mail.body,mail.html]){
  assert.ok(!text.includes('want to be here'),'the disclosure is not emailed');
  assert.ok(!text.includes('bought a dress from you'),'no transcript lines at all');
  assert.doesNotMatch(text,/CONVERSATION HISTORY|Conversation history|HANDOVER BRIEF|Handover brief/);
 }
 assert.match(mail.body,/not included in this email because they contain personal information shared in confidence/);
 // Owner and Detent staff both see the full conversation in the Command Centre.
 const rows=await personRows(ws,v.session.conversationId);
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const view=await owner('manageHandover',{workspaceId:ws.id,action:'record',source:'handover',id:rows[0].id});
 assert.equal(view.status,200,JSON.stringify(view.data));
 assert.ok(view.data.handover.transcript.some((t:any)=>t.text.includes('want to be here')));
 await store.entity('AuthAccount').create({email:'staff@detent-brief.invalid',password_hash:await auth.passwordHash('staff-brief-password-1'),role:'admin',verified:true,session_version:auth.secret()});
 const staff=await signIn('staff@detent-brief.invalid','staff-brief-password-1');
 const staffView=await staff('manageHandover',{workspaceId:ws.id,action:'record',source:'handover',id:rows[0].id});
 assert.ok(staffView.data.handover.transcript.some((t:any)=>t.text.includes('want to be here')),'staff view too');
});

// ---------------------------------------------------------------- H1, H2 and At a glance (pure)

const ctxFor=(kind:string,record:any,extra:any={})=>{
 const ws={id:'w1',business_name:'Ivory Lane Bridal'};
 const ctx:any={workspace:ws,kind,record:{id:'rec0000abc12345',...record},conversations:[],messages:[],labels:{},answers:{},safeguarding:'',timezone:'Europe/London',
  fullName:record.name||'',firstName:String(record.name||'').split(' ')[0]||'',chatContact:{},route:null,...extra};
 ctx.type=handover.handoverKind(kind,ctx.record,extra.requested||'');
 return ctx;
};
const NOW=new Date('2026-12-07T23:10:00Z');

test('H1: a time is only called booked when the calendar confirmed it, in the details, fallback, subject and model input',()=>{
 const base={name:'Sophie Turner',phone:'07700 900111',email:'sophie@example.invalid',start:'2026-12-08T09:45:00Z',appointment_kind:'appointment',status:'Scheduled'};
 assert.equal(handover.bookingStatus('CallbackRequest',{...base,reservation_state:'reserved'}),'confirmed');
 assert.equal(handover.bookingStatus('CallbackRequest',{...base,reservation_state:'unknown'}),'unconfirmed');
 assert.equal(handover.bookingStatus('CallbackRequest',{...base,reservation_state:'reserved',status:'Cancelled'}),'cancelled');
 assert.equal(handover.bookingStatus('LeadRequest',{preferred_time:'Saturday'}),'requested');
 assert.equal(handover.bookingStatus('LeadRequest',{}),'none');
 const booked=ctxFor('CallbackRequest',{...base,reservation_state:'reserved'},{answers:{appointment_type:'Bridal try-on appointment'}});
 assert.equal(booked.type,'booked');
 assert.match(handover.handoverSubject(booked,NOW),/^New appointment booked: Sophie, Tue 08\/12\/2026 09:45 GMT, bridal try-on appointment \(Ivory Lane Bridal, ref /);
 assert.match(handover.atAGlance(booked,NOW).head,/^Appointment booked: Tue 08\/12\/2026 09:45 GMT \(Bridal try-on appointment\)\.$/);
 assert.match(handover.briefInput(booked,NOW),/Booking status: confirmed/);
 assert.match(handover.structuredBrief(booked,NOW),/They booked Tue 08\/12\/2026 09:45 GMT \(confirmed\)/);
 const failed=ctxFor('CallbackRequest',{...base,reservation_state:'unknown',status:'Needs follow-up'});
 assert.equal(failed.type,'appointment');
 const subject=handover.handoverSubject(failed,NOW),glance=handover.atAGlance(failed,NOW),brief=handover.structuredBrief(failed,NOW),input=handover.briefInput(failed,NOW);
 assert.match(subject,/^New appointment request: Sophie, Tue 08\/12\/2026 09:45 GMT NOT confirmed/);
 assert.match(glance.head,/NOT confirmed: Tue 08\/12\/2026 09:45 GMT\. Check the diary, then confirm it with them/);
 assert.doesNotMatch(subject+glance.head+brief,/They booked|Booked slot|appointment booked|booked and confirmed/i,'never described as booked');
 assert.match(brief,/They chose Tue 08\/12\/2026 09:45 GMT but the booking is not confirmed\. Confirm it with them\./);
 assert.match(input,/Booking status: not confirmed/);assert.match(input,/^Today: 07\/12\/2026 \(Europe\/London\)/);
 assert.ok(!handover.prospectDetails(failed).some(([l])=>l==='Booked slot'),'no Booked slot row');
 // Summer times read BST.
 assert.match(handover.formatSlot('2027-06-12T13:00:00Z'),/^Sat 12\/06\/2027 14:00 BST$/);
});

test('H2: the request type is right in the subject, the Handover label and Leads',()=>{
 const kind=(k:string,row:any,req='')=>handover.handoverKind(k,row,req);
 assert.equal(kind('CallbackRequest',{appointment_kind:'appointment',reservation_state:'reserved',start:'2026-12-08T09:45:00Z',status:'Scheduled'}),'booked');
 assert.equal(kind('CallbackRequest',{appointment_kind:'appointment',reservation_state:'unknown',start:'2026-12-08T09:45:00Z'}),'appointment');
 assert.equal(kind('CallbackRequest',{appointment_kind:'callback',reservation_state:'reserved'}),'callback');
 assert.equal(kind('LeadRequest',{request_type:'enquiry',callback_state:'requested'}),'enquiry','an enquiry is not a callback (callback_state is always written)');
 assert.equal(kind('LeadRequest',{request_type:'booking',appointment_request:true}),'appointment');
 assert.equal(kind('LeadRequest',{request_type:'booking',details:'Could someone call me back about plus-size gowns?'}),'callback','a callback on an enquiry-form-only workspace');
 assert.equal(kind('LeadRequest',{request_type:'booking'},'callback'),'callback','the callback form the conversation opened');
 assert.equal(kind('LiveHandover',{}),'person');
 assert.equal(handover.KIND_LABELS.booked,'New appointment booked');assert.equal(handover.KIND_LABELS.enquiry,'New enquiry');
 assert.equal(normaliseLead({id:'a',appointment_kind:'appointment'},'callback').type,'Appointment','a booked appointment is not listed as an Enquiry');
 assert.equal(normaliseLead({id:'b',appointment_request:true,request_type:'booking'},'enquiry').type,'Appointment');
 assert.equal(normaliseLead({id:'c',request_type:'enquiry'},'enquiry').type,'Enquiry');
 const enquiry=ctxFor('LeadRequest',{name:'Margaret Hughes',request_type:'enquiry',service_label:'specialist callback',details:'Alterations to a dress bought elsewhere'});
 assert.match(handover.handoverSubject(enquiry,NOW),/^New enquiry: Margaret \(Ivory Lane Bridal, ref /,'no "specialist callback" noise');
 assert.ok(!handover.prospectDetails(enquiry).some(([l])=>l==='Service'));
});

test('At a glance: status, UK time, tap-to-call, wedding date and weeks away, urgent within 8 weeks',()=>{
 const ctx=ctxFor('LeadRequest',{name:'Priya Shah',phone:'07700 900222',email:'priya@example.invalid',request_type:'booking',preferred_time:'Today, any time after 4pm'},{
  messages:[{role:'visitor',content:'Help, my wedding is in 6 weeks, on 18/01/2027, and the shop I ordered my dress from has closed down.',created_date:'2026-12-07T23:07:00Z'},
   {role:'agent',content:'I am sorry to hear that.',created_date:'2026-12-07T23:07:05Z'},
   {role:'visitor',content:'Reviewed callback request: {"name":"Priya Shah","email":"priya@example.invalid","phone":"07700 900222"}',created_date:'2026-12-07T23:08:00Z'}]});
 const g=handover.atAGlance(ctx,NOW);
 assert.equal(g.urgent,true);
 assert.equal(g.head,'Urgent: wedding on 18/01/2027. Appointment request, preferred time: Today, any time after 4pm. Agree a time with them.');
 assert.equal(g.lines[1],'Priya Shah | 07700 900222 | priya@example.invalid');
 assert.equal(g.lines[2],'Wedding: 18/01/2027 (6 weeks away), from the chat');
 assert.match(handover.handoverSubject(ctx,NOW),/^Urgent: wedding on 18\/01\/2027\. New appointment request: Priya, preferred Today, any time after 4pm \(Ivory Lane Bridal, ref /,'urgency first, the date not repeated');
 const mail=handover.handoverEmail(ctx,{text:'Brief text.',source:'ai'},NOW);
 assert.match(mail.body,/^AT A GLANCE\n\nUrgent: wedding on 18\/01\/2027\. /);
 assert.ok(mail.html.includes('href="tel:07700900222"'),'tap to call');assert.ok(mail.html.includes('href="mailto:priya@example.invalid"'));
 // Form lines (fix-qa form-evidence.ts) are not the visitor's words, and their JSON is never shown or given to the model.
 assert.match(mail.body,/\] Form: Sent the request form with their contact details\./);
 assert.ok(!mail.body.includes('{"name"')&&!mail.html.includes('{&quot;name'));
 assert.doesNotMatch(handover.briefInput(ctx,NOW),/Notice|Reviewed callback/);
 assert.match(handover.briefInput(ctx,NOW),/Wedding: 18\/01\/2027 \(6 weeks away\)/);assert.match(handover.briefInput(ctx,NOW),/\nUrgent: wedding on 18\/01\/2027/);
 // Long unbroken text wraps on a 375px phone.
 assert.match(mail.html,/overflow-wrap:anywhere/);
 // The fallback carries the wedding date and their own words.
 const fallback=handover.structuredBrief(ctx,NOW);
 assert.match(fallback,/Wedding: 18\/01\/2027/);assert.match(fallback,/In their own words \(from the chat\): "Help, my wedding is in 6 weeks/);
 assert.doesNotMatch(fallback,/Reviewed callback/);
 // A wedding far away is not urgent.
 const later=ctxFor('LeadRequest',{name:'Sophie',request_type:'booking'},{answers:{wedding_date:'2027-06-12'},labels:{wedding_date:'Wedding date'}});
 const lg=handover.atAGlance(later,NOW);assert.equal(lg.urgent,false);assert.equal(lg.lines[2],'Wedding: 12/06/2027 (26 weeks away)');
});

test('RC2.1: the bridal form\'s wedding date and guests reach the brief as facts; QA D12: a callback is never called an appointment type',()=>{
 // The labels are the bridal preset's form questions (server/content/bridal-preset.json), as saved on the request.
 const labels={wedding_date:'Wedding date (if you know it)',guests:'Who is coming with you?'};
 const ctx=ctxFor('CallbackRequest',{name:'Sophie Turner',appointment_kind:'appointment',start:'2026-12-12T10:00:00Z',status:'Scheduled',reservation_state:'reserved'},
  {answers:{appointment_type:'Bridal try-on appointment',wedding_date:'2027-06-12',guests:'My mum and two bridesmaids'},labels});
 const input=handover.briefInput(ctx,NOW);
 assert.match(input,/\nWedding: 12\/06\/2027 \(26 weeks away\)\n/);
 assert.match(input,/\nComing with them: My mum and two bridesmaids\n/);
 assert.match(input,/Wedding date \(if you know it\): 12\/06\/2027/,'saved dates are DD/MM/YYYY');
 assert.doesNotMatch(input,/2027-06-12/);
 assert.match(handover.handoverSubject(ctx,NOW),/bridal try-on appointment/,'an appointment keeps its type');
 // D12: a callback about alterations whose form carried an appointment type answer.
 const callback=ctxFor('CallbackRequest',{name:'Margaret Hughes',need:'Alterations to a dress bought elsewhere',status:'New'},{answers:{appointment_type:'Bridal appointment'},labels:{appointment_type:'Appointment type'}});
 assert.equal(callback.type,'callback');
 const subject=handover.handoverSubject(callback,NOW);
 assert.match(subject,/^New callback request: Margaret, alterations to a dress bought elsewhere \(/);assert.doesNotMatch(subject,/bridal appointment/i);
 assert.doesNotMatch(handover.cancellationEmail({...callback,record:{...callback.record,status:'Cancelled'}}).subject,/bridal appointment/i);
 assert.doesNotMatch(handover.atAGlance(callback,NOW).head,/bridal appointment/i);
 // No guests answer, no line.
 assert.doesNotMatch(handover.briefInput(ctxFor('LeadRequest',{name:'Ava'}),NOW),/Coming with them/);
});

test('Live voice turns are labelled as voice in the transcript',()=>{
 const ctx=ctxFor('LeadRequest',{name:'Hannah Price'},{messages:[{role:'visitor',channel:'voice',input_mode:'voice',content:'hannah at example dot invalid',created_date:'2026-12-07T23:00:00Z'}]});
 assert.equal(handover.transcriptLines(ctx)[0].speaker,'Visitor (voice, as transcribed)');
});

// ---------------------------------------------------------------- H4

test('H4: an email-only visitor can use the form, and a person request carries the email typed in the chat',async()=>{
 const ws=await workspace();
 const before=outbox().length;
 const v=visitor(ws.embed_key);
 await v.say('Hello, can I book a bridal appointment please?');
 const noPhone=await v.call('manageLeadRequest',{action:'submit',name:'Nina Lowe',email:'nina@example.invalid',phone:'',details:'Bridal appointment',preferredTime:'Saturday',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(noPhone.status,200,JSON.stringify(noPhone.data));
 const noEmail=await v.call('manageLeadRequest',{action:'submit',name:'Nina Lowe',email:'',phone:'07700 900888',details:'Bridal appointment',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(noEmail.status,400);assert.match(noEmail.data.error,/email/);
 const p=visitor(ws.embed_key);
 await p.say('Do you stock designer gowns?');
 await p.say('I would rather not give my phone number. You can email me at lucy.m@example.invalid');
 await p.call('manageCallbacks',{action:'personRequest'});
 const mail:any=await waitFor(()=>mailsTo(before).find((m:any)=>/^Visitor asked for a person/.test(m.subject)&&/lucy\.m@example\.invalid/.test(m.body)));
 assert.ok(mail,'handed over');
 assert.match(mail.body,/Email \(typed in chat, not verified\): lucy\.m@example\.invalid/);
 assert.doesNotMatch(mail.body,/No contact details were given/);
});

// ---------------------------------------------------------------- QA D5 and D6

test('D5: a booking the calendar confirmed is routed as Booked, not Researching with "no obligation" wording',async()=>{
 const {qualifyHandoff}=await import('../../server/shared/handoff-summary.ts');
 const run=async(row:any,conversation:any={id:'c1'})=>{
  const rows:any={CallbackRequest:{id:'cb1',workspace_id:'w1',...row}};
  const service={entities:new Proxy({},{get:(_t,name:string)=>({get:async()=>rows[name],update:async(_id:string,patch:any)=>(rows[name]={...rows[name],...patch}),create:async(x:any)=>x,filter:async()=>[]})})};
  return qualifyHandoff(service,{workspace:{id:'w1'},conversation,kind:'CallbackRequest',row:rows.CallbackRequest});
 };
 const booked:any=await run({start:'2026-12-08T09:45:00Z',reservation_state:'reserved',status:'Scheduled'});
 assert.equal(booked.outcome.route,'booked');assert.equal(booked.route.label,'Booked');
 assert.doesNotMatch(booked.route.visitorStep+booked.route.teamAction,/obligation|No pressure/);
 assert.equal(booked.row.priority,'normal');
 const unconfirmed:any=await run({start:'2026-12-08T09:45:00Z',reservation_state:'unknown',status:'Needs follow-up'});
 assert.notEqual(unconfirmed.outcome.route,'booked','not booked until the calendar confirms it');
 const care:any=await run({start:'2026-12-08T09:45:00Z',reservation_state:'reserved',status:'Scheduled'},{id:'c1',safeguarding:{category:'distress'}});
 assert.equal(care.outcome.route,'safe_escalation','safeguarding still wins');
});

test('D6: appointment requests wait in To follow up, show their type, and times are 24-hour by default',async()=>{
 const {leadStatus}=await import('../../server/shared/unified-leads.ts');
 const {formatDateTime}=await import('../../src/lib/format.js');
 assert.equal(leadStatus({appointment_request:true,stage:'qualified',callback_state:'requested'}),'Pending');
 assert.equal(normaliseLead({id:'x',appointment_kind:'appointment',answers:{appointment_type:'Bridal try-on appointment'}},'callback').summary,'Bridal try-on appointment');
 assert.equal(formatDateTime('2026-12-08T14:30:00Z',{display_timezone:'Europe/London'}),'08/12/2026 14:30');
 assert.match(formatDateTime('2026-12-08T14:30:00Z',{display_timezone:'Europe/London',time_format:'12'}),/2:30\s?pm/i);
});

// ---------------------------------------------------------------- RC2 blocker: confirmed recipients only

test('RC2 (a): with a confirmed address, the full handover goes only to confirmed addresses',()=>{
 const ws={id:'w1',owner_email:'owner@example.invalid',handoff_email:'contact@example.invalid',handover_recipients:[{email:'shop@example.invalid',state:'confirmed'},{email:'pending@example.invalid',state:'pending'}]};
 assert.deepEqual(handover.handoverRecipients(ws,{team_handover:{memberEmail:'member@example.invalid'},owner_host:'host@example.invalid'}),{recipients:['shop@example.invalid'],fallback:false,noticeTo:''});
 const none=handover.handoverRecipients({...ws,handover_recipients:[{email:'pending@example.invalid',state:'pending'}]},{team_handover:{memberEmail:'member@example.invalid'}});
 assert.deepEqual(none,{recipients:[],fallback:true,noticeTo:'owner@example.invalid'},'nothing in full; only the owner notice');
 const ctx=ctxFor('LeadRequest',{name:'Sophie Turner',email:'sophie@example.invalid',request_type:'enquiry'});
 assert.match(handover.handoverEmail(ctx,{text:'Brief.',source:'ai'},NOW).body,/Sent by Detent Engage only to the handover addresses confirmed in the Command Centre for Ivory Lane Bridal\./);
});

test('RC2 (b): with no confirmed address the owner gets a notice with no visitor details; the handover is kept in Leads',async()=>{
 const {workspace:ws}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_handover_brief_noaddr1',owner:'noaddress.owner@example.invalid'});
 const before=outbox().length;
 const v=visitor(ws.embed_key);
 await v.say('Hello, can I book a bridal appointment please? The wedding is on 12/06/2027.');
 const saved=await v.call('manageLeadRequest',{action:'submit',name:'Zara Quinn',email:'zara@example.invalid',phone:'07700 900999',details:'Lace gown fitting',preferredTime:'Saturday',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row:any=await waitFor(async()=>{const r=await store.entity('LeadRequest').get(saved.data.id);return r.handover?.email?.state==='notice_sent'?r:null;});
 assert.ok(row,'notice_sent recorded on the lead');assert.ok(row.handover.brief,'the brief is kept');
 const mails=outbox().slice(before).filter((m:any)=>!/^Your /i.test(m.subject)&&m.to!=='zara@example.invalid');
 const notices=mails.filter((m:any)=>/new enquiry is waiting/.test(m.subject));
 assert.equal(notices.length,1);assert.equal(notices[0].to,'noaddress.owner@example.invalid');
 assert.match(notices[0].body,/^You have a new enquiry in Engage\. Sign in to see it\./);
 for(const m of mails)for(const secret of ['Zara','zara@example','07700 900999','Lace gown','12/06/2027'])assert.ok(!(m.subject+m.body+(m.html||'')).includes(secret),secret+' never emailed');
 const owner=await signIn('noaddress.owner@example.invalid',BRIDAL_PASSWORD);
 const leads=await owner('manageLeads',{workspaceId:ws.id});
 assert.equal(leads.data.handoverAddressConfirmed,false,'the Command Centre alert is shown');
 assert.ok(leads.data.items.some((l:any)=>l.requestId===saved.data.id&&l.handover.state==='notice_sent'),'kept in Leads');
 const settings=await owner('manageHandover',{workspaceId:ws.id,action:'settings'});
 assert.deepEqual(settings.data.receivingNow,[]);assert.equal(settings.data.noticeTo,'noaddress.owner@example.invalid');
});

test('D5: the fallback brief gives a booked bride the Booked next step, never "No pressure to commit"',()=>{
 const ctx=ctxFor('CallbackRequest',{name:'Sophie Turner',start:'2026-12-08T09:45:00Z',reservation_state:'reserved',appointment_kind:'appointment',status:'Scheduled',qualification_outcome:{route:'research'}});
 ctx.route=handover.effectiveRoute('CallbackRequest',ctx.record);
 const brief=handover.structuredBrief(ctx,NOW);
 assert.match(brief,/Agreed next step for the team: Get ready for the booked time/);
 assert.doesNotMatch(brief+handover.briefInput(ctx,NOW),/No pressure|obligation/);
 const request=ctxFor('LeadRequest',{name:'Sophie',request_type:'enquiry',qualification_outcome:{route:'research'}});
 assert.equal(handover.effectiveRoute('LeadRequest',request.record).label,'Researching','an enquiry keeps its own route');
});

// ---------------------------------------------------------------- L5: cancellation update

async function bookedSlot(ws:any,name:string,email:string){
 const v=visitor(ws.embed_key);
 await v.say('Could I book a bridal appointment please?');
 const times=await v.call('manageCallbacks',{action:'availability',answers:{appointment_type:'Bridal appointment'}});
 assert.equal(times.status,200,JSON.stringify(times.data));assert.ok(times.data.slots?.length,'times offered');
 const saved=await v.call('manageCallbacks',{action:'submit',name,email,phone:'07700 900321',answers:{appointment_type:'Bridal appointment'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const id=saved.data.requestId||saved.data.id;assert.ok(id,'request id');
 return {v,id,start:times.data.slots[0].start};
}

test('L5: a booking the shop cancels in Leads sends one short update to the confirmed address, recorded on the request',async()=>{
 const ws=await workspace();
 const {id,start}=await bookedSlot(ws,'Ruby Shaw','ruby@example.invalid');
 const row:any=await waitFor(async()=>{const r=await store.entity('CallbackRequest').get(id);return r.handover?.email?.state==='sent'?r:null;});
 assert.ok(row,'the booking handover was emailed first');
 const before=outbox().length;
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const cancelled=await owner('manageCallbacks',{workspaceId:ws.id,action:'status',requestId:id,status:'Cancelled'});
 assert.equal(cancelled.status,200,JSON.stringify(cancelled.data));
 const update:any=await waitFor(()=>outbox().slice(before).find((m:any)=>/^Cancelled: /.test(m.subject)));
 assert.ok(update,'the cancellation update is emailed');
 assert.equal(update.to,TEAM,'to the confirmed address');
 assert.equal(update.subject,'Cancelled: Ruby Shaw, bridal appointment, '+handover.formatSlot(start,'Europe/London')+' (Ivory Lane Bridal, ref '+String(id).slice(-8).toUpperCase()+')');
 assert.match(update.body,/Cancelled by your team in the Command Centre\./);assert.doesNotMatch(update.subject+update.body,/[—–]/);
 const after:any=await store.entity('CallbackRequest').get(id);
 assert.equal(after.handover.cancellation.state,'sent');assert.deepEqual(after.handover.cancellation.sent_to,[TEAM]);assert.equal(after.handover.cancellation.by,'shop');
 assert.equal(after.handover.email.state,'sent','the original handover record is untouched');
 // Once: a second trigger, the sweep and a resend of the status change send nothing more.
 await handover.notifyCancellation(svc,{workspaceId:ws.id,id});
 const reconcile=await import('../../server/shared/calendar-reconcile.ts');
 await reconcile.sweepHandovers(await store.entity('Workspace').get(ws.id),{now:Date.now()+20*60_000});
 await owner('manageCallbacks',{workspaceId:ws.id,action:'status',requestId:id,status:'Cancelled'});
 await handover.settleHandovers();await new Promise(r=>setTimeout(r,200));
 assert.equal(outbox().slice(before).filter((m:any)=>/^Cancelled: /.test(m.subject)).length,1,'sent once');
 // The Command Centre shows it.
 const view=await owner('manageHandover',{workspaceId:ws.id,action:'record',source:'callback',id});
 assert.equal(view.data.handover.cancellation.state,'sent');
});

test('L5: a failed update is retried by the sweep, a trigger at the same time sends no second copy, never to an unconfirmed address',async()=>{
 const ws=await workspace();
 const {id}=await bookedSlot(ws,'Iris Moon','iris@example.invalid');
 await waitFor(async()=>(await store.entity('CallbackRequest').get(id)).handover?.email?.state==='sent');
 // An unconfirmed address added later never receives it.
 await store.entity('Workspace').update(ws.id,{handover_recipients:[...(await store.entity('Workspace').get(ws.id)).handover_recipients,{email:'unconfirmed@ivorylane.invalid',state:'pending'}]});
 await store.entity('CallbackRequest').update(id,{status:'Cancelled',reservation_state:'none'});
 let calls=0;const failing=async()=>{calls++;throw new Error('synthetic smtp failure');};
 const first=await handover.notifyCancellation(svc,{workspaceId:ws.id,id,send:failing});
 assert.equal(first.state,'failed');assert.equal(calls,1);
 // The sweep retries the failed update (as the safety net does every few minutes), and a trigger at the same moment
 // does not send a second copy.
 const sent:any[]=[];const ok=async(m:any)=>{sent.push(m);};
 const reconcile=await import('../../server/shared/calendar-reconcile.ts');
 const fresh=await store.entity('Workspace').get(ws.id);
 const [swept,direct]=await Promise.all([reconcile.sweepHandovers(fresh,{now:Date.now()+20*60_000,queue:async()=>null,send:ok}),handover.notifyCancellation(svc,{workspaceId:ws.id,id,send:ok})]);
 assert.ok(swept.cancellations+(direct.state==='sent'?1:0)===1,'exactly one of them sent it');
 const updates=sent.filter(m=>/^Cancelled: /.test(m.subject));
 assert.deepEqual(updates.map(m=>m.to),[TEAM],'only the confirmed address, once');
 const row:any=await store.entity('CallbackRequest').get(id);
 assert.equal(row.handover.cancellation.state,'sent');assert.equal(row.handover.cancellation.attempts,2,'one failed attempt, one that sent');
 assert.ok(!JSON.stringify(row.handover.cancellation).includes('unconfirmed@'),'never the unconfirmed address');
 // Restore the address list for later tests.
 await store.entity('Workspace').update(ws.id,{handover_recipients:(await store.entity('Workspace').get(ws.id)).handover_recipients.filter((r:any)=>r.state==='confirmed')});
});

test('L5: no update when the team was never emailed the booking or no address is confirmed',async()=>{
 const {workspace:ws}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_handover_brief_cancel01',owner:'cancel.owner@example.invalid'});
 const {id}=await bookedSlot(ws,'Nell Price','nell@example.invalid');
 await waitFor(async()=>(await store.entity('CallbackRequest').get(id)).handover?.email?.state==='notice_sent');
 const before=outbox().length;
 await store.entity('CallbackRequest').update(id,{status:'Cancelled',reservation_state:'none'});
 const result=await handover.notifyCancellation(svc,{workspaceId:ws.id,id});
 assert.equal(result.skipped,'covered','the team only had the notice, which names nobody');
 assert.equal(outbox().slice(before).filter((m:any)=>/^Cancelled: /.test(m.subject)).length,0);
 // Not cancelled: nothing.
 assert.equal((await handover.notifyCancellation(svc,{workspaceId:ws.id,id:'missing-id'})).skipped,'missing');
});

// ---------------------------------------------------------------- M6: urgency

test('M6: a callback for today is urgent, safeguarding wins over urgency, and urgency expires in Leads',()=>{
 const today='2026-12-07T23:10:00Z';
 const asked=ctxFor('LeadRequest',{name:'Priya Shah',request_type:'callback',preferred_time:'Today please, after 4pm',created_date:'2026-12-07T21:00:00Z'});
 assert.equal(asked.type,'callback');
 assert.equal(handover.urgency(asked,new Date(today)).text,'Urgent: callback today');
 assert.match(handover.atAGlance(asked,new Date(today)).head,/^Urgent: callback today\. Callback request/);
 assert.equal(handover.urgency(asked,new Date('2026-12-09T10:00:00Z')).urgent,false,'"today" on an older request is not today');
 const booked=ctxFor('CallbackRequest',{name:'Kate Fern',appointment_kind:'callback',start:'2026-12-07T16:00:00Z',reservation_state:'reserved',status:'Scheduled'});
 assert.equal(handover.urgency(booked,new Date(today)).reason,'callback_today');
 assert.equal(handover.urgency(booked,new Date('2026-12-06T10:00:00Z')).urgent,false);
 // Safeguarding wins: a wedding in 6 weeks with a safeguarding signal is handled with care, never "Urgent".
 const care=ctxFor('LeadRequest',{name:'Emma Lowe',request_type:'enquiry'},{safeguarding:'distress',messages:[{role:'visitor',content:'Our wedding is on 18/01/2027.',created_date:'2026-12-07T23:00:00Z'}]});
 assert.equal(handover.urgency(care,NOW).urgent,false);
 assert.match(handover.handoverSubject(care,NOW),/^Handle with care: /);assert.doesNotMatch(handover.handoverSubject(care,NOW)+handover.atAGlance(care,NOW).head,/Urgent/);
 // Leads: shown while it applies, not after the date or once closed.
 const wedding={reason:'wedding',text:'Urgent: wedding on 18/01/2027',until:'2027-01-18'};
 assert.equal(activeUrgency(wedding,'New',new Date('2026-12-08T09:00:00Z')),'Urgent: wedding on 18/01/2027');
 assert.equal(activeUrgency(wedding,'New',new Date('2027-01-19T09:00:00Z')),'','after the wedding');
 assert.equal(activeUrgency(wedding,'Closed',new Date('2026-12-08T09:00:00Z')),'','closed');
 assert.equal(activeUrgency({reason:'callback_today',text:'Urgent: callback today',until:'2026-12-08'},'New',new Date('2026-12-09T08:00:00Z')),'','next day');
});

test('M6: an urgent handover is stored with its reason and listed first in Leads',async()=>{
 const ws=await workspace();
 const soon=new Date(Date.now()+28*86400000),date=String(soon.getUTCDate()).padStart(2,'0')+'/'+String(soon.getUTCMonth()+1).padStart(2,'0')+'/'+soon.getUTCFullYear();
 const v=visitor(ws.embed_key);
 await v.say('Hello, can I book a bridal appointment please? My wedding is on '+date+'.');
 const saved=await v.call('manageLeadRequest',{action:'submit',name:'Tara Bell',email:'tara@example.invalid',phone:'07700 900432',details:'Bridal appointment',preferredTime:'Saturday',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row:any=await waitFor(async()=>{const r=await store.entity('LeadRequest').get(saved.data.id);return r.handover?.brief?r:null;});
 assert.deepEqual(row.handover.urgent,{reason:'wedding',text:'Urgent: wedding on '+date,until:row.handover.urgent.until});
 const mail:any=await waitFor(()=>outbox().find((m:any)=>m.to===TEAM&&/Tara/.test(m.subject)));
 assert.ok(mail.subject.startsWith('Urgent: wedding on '+date+'. New appointment request: Tara'),mail.subject);
 // A later, ordinary request does not push it down.
 const later=visitor(ws.embed_key);await later.say('Hello, can I book a bridal appointment please?');
 const plain=await later.call('manageLeadRequest',{action:'submit',name:'Lily Hart',email:'lily.h@example.invalid',phone:'07700 900433',details:'Bridal appointment',preferredTime:'Friday',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(plain.status,200);
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const leads=await owner('manageLeads',{workspaceId:ws.id});
 assert.equal(leads.data.items[0].requestId,saved.data.id,'urgent first');assert.equal(leads.data.items[0].urgent,'Urgent: wedding on '+date);
 assert.ok(leads.data.counts.urgent>=1);
});

// ---------------------------------------------------------------- M5 (RC2.1)

test('M5: earlier requests with the same email are listed as dated links and refs, tenant-scoped, within retention, never their conversation',async()=>{
 const day=86400000,ago=(n:number)=>new Date(Date.now()-n*day).toISOString();
 const W={id:'ws-m5',business_name:'Ivory Lane Bridal',owner_email:'owner@example.invalid',conversation_retention_days:30};
 const email='emma.returning@example.invalid';
 const {service}=memoryService({
  Workspace:[W],
  LeadRequest:[
   {id:'lead-now-0000NOW1',workspace_id:W.id,conversation_id:'conv-now',name:'Emma Hart',email,email_normalized:email,request_type:'booking',appointment_request:true,details:'Second visit',created_date:ago(0)},
   {id:'lead-old-0000EAR1',workspace_id:W.id,conversation_id:'conv-old',name:'Emma Hart',email:'Emma.Returning@example.invalid',email_normalized:email,request_type:'enquiry',details:'PRIVATE EARLIER DETAILS',created_date:ago(3)},
   {id:'lead-other-ws0001',workspace_id:'ws-other',conversation_id:'conv-x',email,email_normalized:email,request_type:'enquiry',created_date:ago(2)},
   {id:'lead-expired-0001',workspace_id:W.id,conversation_id:'conv-e',email,email_normalized:email,request_type:'enquiry',created_date:ago(45)},
   {id:'lead-otheremail01',workspace_id:W.id,conversation_id:'conv-o',email:'someone@example.invalid',email_normalized:'someone@example.invalid',request_type:'enquiry',created_date:ago(1)},
   {id:'lead-same-conv001',workspace_id:W.id,conversation_id:'conv-now',email,email_normalized:email,request_type:'enquiry',created_date:ago(0.01)},
  ],
  CallbackRequest:[
   // An older callback saved before email_normalized was recorded is still matched on its email.
   {id:'cb-legacy-0000CB01',workspace_id:W.id,conversation_id:'conv-cb',name:'Emma Hart',email,phone:'07700 900123',appointment_kind:'callback',status:'New',details:'PRIVATE CALLBACK DETAILS',created_date:ago(10)},
   {id:'cb-other-ws-00001',workspace_id:'ws-other',conversation_id:'conv-y',email,email_normalized:email,created_date:ago(4)},
  ],
  Conversation:[{id:'conv-now',workspace_id:W.id},{id:'conv-old',workspace_id:W.id}],
  Message:[
   {id:'m1',workspace_id:W.id,conversation_id:'conv-old',role:'visitor',content:'EARLIER TRANSCRIPT SECRET',created_date:ago(3)},
   {id:'m2',workspace_id:W.id,conversation_id:'conv-now',role:'visitor',content:'I came in before, can I book again?',created_date:ago(0)},
  ],
 });
 const ctx:any=await handover.gatherHandover(service,{workspace:W,kind:'LeadRequest',id:'lead-now-0000NOW1'});
 assert.deepEqual(ctx.earlier.map((e:any)=>[e.type,e.ref]),[['enquiry','0000EAR1'],['callback request','0000CB01']],'same workspace, same email, within retention, newest first');
 assert.match(ctx.earlier[0].date,/^\d{2}\/\d{2}\/\d{4}$/);
 assert.equal(ctx.earlier[0].link,ORIGIN+'/portal?workspace=ws-m5&section=leads&lead=enquiry%3Alead-old-0000EAR1');
 const row=handover.prospectDetails(ctx).find(([l])=>l===handover.EARLIER_LABEL)!;
 assert.match(row[1],/^\d{2}\/\d{2}\/\d{4} enquiry, ref 0000EAR1; \d{2}\/\d{2}\/\d{4} callback request, ref 0000CB01$/);
 const mail=handover.handoverEmail(ctx,{text:'Brief.',source:'ai'});
 assert.match(mail.body,/Earlier requests with this email \(unverified match\): \d{2}\/\d{2}\/\d{4} enquiry, ref 0000EAR1 \(https:\/\/\S+lead=enquiry%3Alead-old-0000EAR1\)/);
 assert.match(mail.html,/<a href="https:\/\/handover-brief\.example\.invalid\/portal\?workspace=ws-m5&amp;section=leads&amp;lead=callback%3Acb-legacy-0000CB01">\d{2}\/\d{2}\/\d{4} callback request, ref 0000CB01<\/a>/);
 for(const leak of ['EARLIER TRANSCRIPT SECRET','PRIVATE EARLIER DETAILS','PRIVATE CALLBACK DETAILS','07700 900123','R-WS0001','WS-00001','RED-0001','REMAIL01','-CONV001'])assert.ok(!(mail.body+mail.html).toUpperCase().includes(leak),'never in the email: '+leak);
 assert.match(handover.briefInput(ctx),/Returning visitor: yes, unverified email match \(earlier requests on \d{2}\/\d{2}\/\d{4}, \d{2}\/\d{2}\/\d{4}\)/);
 assert.doesNotMatch(handover.briefInput(ctx),/0000EAR1|lead-old|PRIVATE/,'the model gets the dates only');
 assert.match(handover.structuredBrief(ctx),/Returning visitor \(unverified email match\)/);
 const view:any=await handover.handoverView(service,W,{source:'enquiry',id:'lead-now-0000NOW1'});
 assert.deepEqual(view.earlier.map((e:any)=>e.lead),['enquiry:lead-old-0000EAR1','callback:cb-legacy-0000CB01']);
 assert.ok(view.details.some((d:any)=>d.label===handover.EARLIER_LABEL));
 // The earlier request's own handover lists only what came before it (never the later one), and workspace B never sees
 // workspace A's rows.
 assert.deepEqual((await handover.gatherHandover(service,{workspace:W,kind:'LeadRequest',id:'lead-old-0000EAR1'}) as any).earlier.map((e:any)=>e.ref),['0000CB01']);
 assert.equal(await handover.gatherHandover(service,{workspace:{id:'ws-other'},kind:'LeadRequest',id:'lead-now-0000NOW1'}),null);
 assert.deepEqual((await handover.earlierRequests(service,{workspace:{id:'ws-other'},kind:'LeadRequest',record:{id:'x',email,created_date:ago(0)}})).map((e:any)=>e.ref),['R-WS0001','WS-00001'],'only that workspace\'s own rows')
 // A shorter retention setting narrows the window; no email or a person request lists nothing.
 assert.deepEqual((await handover.earlierRequests(service,{workspace:{...W,conversation_retention_days:5},kind:'LeadRequest',record:{id:'lead-now-0000NOW1',conversation_id:'conv-now',email,created_date:ago(0)}})).map((e:any)=>e.ref),['0000EAR1']);
 assert.deepEqual(await handover.earlierRequests(service,{workspace:W,kind:'LeadRequest',record:{id:'n',email:'',created_date:ago(0)}}),[]);
 assert.deepEqual(await handover.earlierRequests(service,{workspace:W,kind:'LiveHandover',record:{id:'n',email,created_date:ago(0)}}),[]);
 // A first-time visitor: no row, and the model is told so.
 const first:any=await handover.gatherHandover(service,{workspace:W,kind:'LeadRequest',id:'lead-otheremail01'});
 assert.deepEqual(first.earlier,[]);assert.ok(!handover.prospectDetails(first).some(([l])=>l===handover.EARLIER_LABEL));
 assert.match(handover.briefInput(first),/Returning visitor: no/);
});

test('M5: a returning visitor sending the form again gets a handover that lists the first request (real API)',async()=>{
 const ws=await workspace();
 const before=outbox().length,email='m5.returning@example.invalid';
 const first=visitor(ws.embed_key);await first.say('Hello, can I book a bridesmaid appointment please?');
 const one=await first.call('manageLeadRequest',{action:'submit',name:'Rosa Field',email:'M5.Returning@example.invalid',phone:'',details:'Bridesmaid dresses for four',requestType:'enquiry',consent:true});
 assert.equal(one.status,200,JSON.stringify(one.data));
 await waitFor(()=>mailsTo(before).find((m:any)=>/Rosa/.test(m.subject)));
 const second=visitor(ws.embed_key);await second.say('Hello again, can I book a bridal appointment please?');
 const two=await second.call('manageLeadRequest',{action:'submit',name:'Rosa Field',email,phone:'',details:'Now the bride',requestType:'booking',consent:true});
 assert.equal(two.status,200,JSON.stringify(two.data));
 const ref=String(one.data.id).slice(-8).toUpperCase();
 const mail:any=await waitFor(()=>mailsTo(before).find((m:any)=>/Rosa/.test(m.subject)&&m.body.includes('Earlier requests with this email')));
 assert.ok(mail,'the second handover lists the first');
 assert.match(mail.body,new RegExp('Earlier requests with this email \\(unverified match\\): \\d{2}/\\d{2}/\\d{4} appointment request, ref '+ref));
 assert.ok(!/bridesmaid/i.test(mail.body),'the first conversation and its details are never included');
});

// ---------------------------------------------------------------- H2: the visitor's own choice (RC2.1)

test('H2 (RC2.1): the visitor\'s choice of a callback or an appointment in the request form decides the handover, its subject and Leads',async()=>{
 const ws=await workspace();
 const before=outbox().length;
 // Asked for an appointment in the chat, then chose A callback in the form.
 const v=visitor(ws.embed_key);
 await v.say('Hello, can I book a bridal appointment please?');
 const noPhone=await v.call('manageLeadRequest',{action:'submit',name:'Cara Bell',email:'cara.h2@example.invalid',phone:'',details:'Alterations to my dress',requestType:'callback',consent:true});
 assert.equal(noPhone.status,400,'a callback needs a number to call');
 assert.equal(noPhone.data.fields.phone,'Add a phone number so the team can call you back.');
 const sent=await v.call('manageLeadRequest',{action:'submit',name:'Cara Bell',email:'cara.h2@example.invalid',phone:'07700 900321',details:'Alterations to my dress',requestType:'callback',consent:true});
 assert.equal(sent.status,200,JSON.stringify(sent.data));
 assert.match(sent.data.message,/callback request has been saved/);
 const lead:any=await store.entity('LeadRequest').get(sent.data.id);
 assert.equal(lead.request_type,'callback');assert.equal(lead.appointment_request,false);
 assert.equal((await store.entity('Conversation').get(v.session.conversationId) as any).guided_request_type,'callback','the conversation follows the visitor\'s choice');
 assert.equal(normaliseLead(lead,'enquiry').type,'Callback','Leads lists it as a Callback, not an Enquiry');
 const mail:any=await waitFor(()=>mailsTo(before).find((m:any)=>/Cara/.test(m.subject)));
 assert.match(mail.subject,/^New callback request: Cara/);assert.doesNotMatch(mail.subject,/appointment/i);
 assert.match(mail.body,/Callback request, no time given\. Agree a time with them\./);
 assert.match(mail.body,/Form: Sent the callback request form/);
 // Asked for a callback in the chat, then chose An appointment in the form.
 const a=visitor(ws.embed_key);
 await a.say('Hello, can I book a bridal appointment please?');
 await store.entity('Conversation').update(a.session.conversationId,{guided_request_type:'callback'});
 const appointment=await a.call('manageLeadRequest',{action:'submit',name:'Dina Moss',email:'dina.h2@example.invalid',phone:'',details:'First bridal appointment',requestType:'appointment',consent:true});
 assert.equal(appointment.status,200,JSON.stringify(appointment.data));
 const row:any=await store.entity('LeadRequest').get(appointment.data.id);
 assert.equal(row.request_type,'booking');assert.equal(row.appointment_request,true);
 assert.equal(normaliseLead(row,'enquiry').type,'Appointment');
 const second:any=await waitFor(()=>mailsTo(before).find((m:any)=>/Dina/.test(m.subject)));
 assert.match(second.subject,/^New appointment request: Dina/);
 // Older widgets that send no choice keep the earlier behaviour.
 assert.equal(handover.handoverKind('LeadRequest',{request_type:'callback',appointment_request:false},'appointment'),'callback');
});
