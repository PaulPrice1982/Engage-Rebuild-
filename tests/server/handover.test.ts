// v0.7 handover stream: the conversation handover held in Leads and emailed to the business's confirmed handover
// addresses (product owner requirement, 07/12/2026). Real API on a throwaway SQLite store, the local outbox as the
// stub email sender (ENGAGE_LOCAL_TEST) and the provider stub in place of OpenAI. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-handover-'));
const ORIGIN='https://handover.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 HANDOVER_PERSON_DELAY_MS:'0',PROVIDER_STUB_BRIEF_MS:'5',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'h'.repeat(48)});

const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD}=await import('../../scripts/e2e-booking-seed.ts');
const handover=await import('../../server/shared/handover.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await handover.settleHandovers();await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

const outbox=()=>{try{return readdirSync(join(dir,'outbox')).sort().map(name=>JSON.parse(readFileSync(join(dir,'outbox',name),'utf8')));}catch{return [];}};
async function waitFor<T>(check:()=>Promise<T>|T,ms=8000):Promise<T>{const end=Date.now()+ms;for(;;){const value=await check();if(value||Date.now()>end)return value;await new Promise(r=>setTimeout(r,50));}}
const mailsTo=(address:string,after:number)=>outbox().slice(after).filter((m:any)=>m.to===address);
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
let seeded:any=null;
const bridal=async()=>seeded||(seeded=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_handover_test_0001'}));
const TEAM='bookings@ivorylane.invalid';
// Workspace A with one confirmed handover address.
let confirmedOnce=false;
async function confirmedWorkspace(){
 const {workspace}=await bridal();
 if(!confirmedOnce){
  const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
  const before=outbox().length;
  const added=await owner('manageHandover',{workspaceId:workspace.id,action:'add',emails:TEAM});assert.equal(added.status,200,JSON.stringify(added.data));
  const link=/https?:\/\/\S+handover-confirm\?token=(\S+)/.exec(mailsTo(TEAM,before)[0].body)!;
  await fetch(API+'/api/handover-confirm',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'token='+link[1]});
  confirmedOnce=true;
 }
 return workspace;
}
async function bookAppointment(workspace:any,{name='Amelia Rose',email='amelia@example.invalid',message='Hello, can I book a bridal appointment please? Our wedding is in June 2027.',extra=''}={}){
 const v=visitor(workspace.embed_key);
 if(extra)assert.equal((await v.say(extra)).status,200);
 const turn=await v.say(message);assert.equal(turn.status,200);
 const saved=await v.call('manageLeadRequest',{action:'submit',name,email,phone:'07700 900123',details:'Bridal appointment, fitting for a lace gown',preferredTime:'Saturday morning',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 return {v,id:saved.data.id};
}
const lead=(id:string)=>store.entity('LeadRequest').get(id);

test('a handover address receives handovers only once confirmed through the link, and staff changes are audited',async()=>{
 const {workspace}=await bridal();
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const invalid=await owner('manageHandover',{workspaceId:workspace.id,action:'add',emails:'not-an-address'});
 assert.equal(invalid.status,400);assert.match(invalid.data.error,/Check this address/);
 const before=outbox().length;
 const added=await owner('manageHandover',{workspaceId:workspace.id,action:'add',emails:'Pending.Person@IvoryLane.invalid'});
 assert.equal(added.status,200,JSON.stringify(added.data));
 assert.deepEqual(added.data.recipients.map((r:any)=>[r.email,r.state]),[['pending.person@ivorylane.invalid','pending']]);
 // RC2 blocker (product owner): with nothing confirmed, no handover is emailed in full; the owner's sign-in address
 // only gets a notice. This asserted the old unverified chain (handovers went to the owner).
 assert.equal(added.data.fallback,true,'with nothing confirmed, only the owner notice is sent');
 assert.deepEqual(added.data.receivingNow,[]);assert.equal(added.data.noticeTo,BRIDAL_OWNER);
 const mail=mailsTo('pending.person@ivorylane.invalid',before)[0];
 assert.ok(mail,'a confirmation email is sent');assert.match(mail.subject,/Confirm your handover email address for Ivory Lane Bridal/);
 const token=/handover-confirm\?token=(\S+)/.exec(mail.body)![1];
 const stored=JSON.stringify(await store.entity('Workspace').get(workspace.id));
 assert.ok(!stored.includes(token.split('.')[1]),'only the digest of the token is stored');
 // Opening the link only shows a button: a mail scanner following the link does not confirm the address.
 const page=await fetch(API+'/api/handover-confirm?token='+token);
 assert.equal(page.status,200);assert.match(await page.text(),/<form method="post"/);
 assert.equal((await owner('manageHandover',{workspaceId:workspace.id,action:'settings'})).data.recipients[0].state,'pending');
 const resent=await owner('manageHandover',{workspaceId:workspace.id,action:'resendConfirmation',email:'pending.person@ivorylane.invalid'});
 assert.equal(resent.status,200);
 const old=await fetch(API+'/api/handover-confirm',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'token='+token});
 assert.equal(old.status,400,'a resend replaces the earlier link');
 const fresh=/handover-confirm\?token=(\S+)/.exec(mailsTo('pending.person@ivorylane.invalid',before).at(-1).body)![1];
 const confirmed=await fetch(API+'/api/handover-confirm',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'token='+fresh});
 assert.equal(confirmed.status,200);assert.match(await confirmed.text(),/will now receive conversation handovers for Ivory Lane Bridal/);
 const settings=(await owner('manageHandover',{workspaceId:workspace.id,action:'settings'})).data;
 assert.equal(settings.recipients[0].state,'confirmed');assert.equal(settings.fallback,false);assert.deepEqual(settings.receivingNow,['pending.person@ivorylane.invalid']);
 assert.equal((await fetch(API+'/api/handover-confirm',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:'token='+fresh})).status,400,'a link works once');
 // Detent staff can see and set the addresses from the staff view; each change is in the staff audit log.
 await store.entity('AuthAccount').create({email:'staff@detent.invalid',password_hash:await auth.passwordHash('staff-handover-password-1'),role:'admin',verified:true,session_version:auth.secret()});
 const staff=await signIn('staff@detent.invalid','staff-handover-password-1');
 assert.equal((await staff('manageHandover',{workspaceId:workspace.id,action:'settings'})).data.recipients.length,1);
 const removed=await staff('manageHandover',{workspaceId:workspace.id,action:'remove',email:'pending.person@ivorylane.invalid'});
 assert.equal(removed.status,200);assert.equal(removed.data.recipients.length,0);
 const events=await store.entity('StaffAuditEvent').filter({workspace_id:workspace.id},'-created_date',10);
 assert.ok(events.some((e:any)=>e.action==='handover.address_removed'&&e.actor==='staff@detent.invalid'),'staff change audited');
 assert.ok(!events.some((e:any)=>e.actor===BRIDAL_OWNER),'the customer’s own changes are not staff actions');
});

test('a booking enquiry produces one handover email with the brief, the prospect’s details and the transcript',async()=>{
 const workspace=await confirmedWorkspace();
 const before=outbox().length;
 const {id}=await bookAppointment(workspace);
 const mail:any=await waitFor(()=>mailsTo(TEAM,before)[0]);
 assert.ok(mail,'the confirmed address is emailed');
 assert.equal(mailsTo(BRIDAL_OWNER,before).filter((m:any)=>/New appointment request/.test(m.subject)).length,0,'not the fallback chain once an address is confirmed');
 assert.match(mail.subject,/^New appointment request: Amelia(?:, [^(]+)? \(Ivory Lane Bridal, ref [A-Z0-9-]+\)$/);assert.doesNotMatch(mail.subject,/callback/i,'the default callback service label never names an appointment (v0.7 QA)');
 assert.match(mail.body,/HANDOVER BRIEF/);assert.match(mail.body,/PROSPECT DETAILS/);assert.match(mail.body,/CONVERSATION HISTORY/);
 assert.match(mail.body,/Name: Amelia Rose/);assert.match(mail.body,/Email: amelia@example\.invalid/);assert.match(mail.body,/Phone: 07700 900123/);
 assert.match(mail.body,/Preferred time: Saturday morning/);
 assert.match(mail.body,/\[\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}\] Visitor: Hello, can I book a bridal appointment please\?/);
 assert.match(mail.body,/\] Assistant: /);
 assert.ok(mail.body.includes(ORIGIN+'/portal?workspace='+encodeURIComponent(workspace.id)+'&section=leads&lead='+encodeURIComponent('enquiry:'+id)));
 assert.ok(mail.html&&/<h2[^>]*>Handover brief<\/h2>/.test(mail.html),'an HTML version is sent');
 assert.doesNotMatch(mail.body+mail.subject,/[—–]/,'no em dashes');
 const row=await waitFor(async()=>{const r=await lead(id);return r.handover?.email?.state==='sent'?r:null;});
 assert.equal(row.handover.brief.source,'ai');assert.equal(row.handover.brief.version,1);
 assert.deepEqual(row.handover.email.recipients.map((r:any)=>[r.email,r.state]),[[TEAM,'sent']]);
 assert.equal(row.handover.email.attempts.filter((a:any)=>a.result==='sent').length,1);
 // The Command Centre shows the same handover.
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const view=await owner('manageHandover',{workspaceId:workspace.id,action:'record',source:'enquiry',id});
 assert.equal(view.status,200);assert.equal(view.data.handover.brief.text,row.handover.brief.text);
 assert.ok(view.data.handover.details.some((d:any)=>d.label==='Phone'&&d.value==='07700 900123'));
 assert.ok(view.data.handover.transcript.length>=2);assert.equal(view.data.handover.email.state,'sent');
 const leads=await owner('manageLeads',{workspaceId:workspace.id});
 assert.equal(leads.data.items.find((l:any)=>l.requestId===id)?.handover?.state,'sent','Leads shows the email state');
 const found=await owner('manageHandover',{workspaceId:workspace.id,action:'forConversation',conversationId:row.conversation_id});
 assert.deepEqual([found.data.handover.source,found.data.handover.id],['enquiry',id],'findable from the conversation');
});

test('a handover is sent once: a repeated queue, a worker pass and a second run send nothing more',async()=>{
 const workspace=await confirmedWorkspace();
 const before=outbox().length;
 const {id}=await bookAppointment(workspace,{name:'Beth Green',email:'beth@example.invalid'});
 await waitFor(async()=>(await lead(id)).handover?.email?.state==='sent');
 const {sendHandoffSummary}=await import('../../server/shared/handoff-summary.ts');
 await sendHandoffSummary({},{workspace,kind:'LeadRequest',row:{id}});
 await handover.queueHandover({workspaceId:workspace.id,kind:'LeadRequest',id});
 const {runOneJob}=await import('../../server/runtime/job-runner.ts');
 while(await runOneJob());
 await handover.processHandover({entities:store.entities()},{workspace:await store.entity('Workspace').get(workspace.id),kind:'LeadRequest',id});
 await handover.settleHandovers();
 assert.equal(mailsTo(TEAM,before).length,1,'exactly one handover email');
 const jobs=await store.entity('BackgroundJob').filter({workspace_id:workspace.id,request_id:'handover:LeadRequest:'+id},'-created_date',5);
 assert.equal(jobs.length,1,'one job per request');
 // Resend from Leads is a deliberate second round.
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const resent=await owner('manageHandover',{workspaceId:workspace.id,action:'resend',source:'enquiry',id});
 assert.equal(resent.status,200,JSON.stringify(resent.data));
 assert.ok(await waitFor(()=>mailsTo(TEAM,before).length===2),'Resend sends it again');
});

test('when the model fails, a structured brief built from the saved answers is sent instead',async()=>{
 const workspace=await confirmedWorkspace();
 process.env.PROVIDER_STUB_BRIEF='fail';
 try{
  const before=outbox().length;
  const {id}=await bookAppointment(workspace,{name:'Chloe Day',email:'chloe@example.invalid'});
  const mail:any=await waitFor(()=>mailsTo(TEAM,before)[0]);
  assert.ok(mail,'the handover is never lost');
  assert.match(mail.body,/Chloe asked for an appointment\./);
  assert.match(mail.body,/Prepared from the saved answers, because the written summary was not available/);
  const row=await lead(id);
  assert.equal(row.handover.brief.source,'structured');assert.equal(row.handover.email.state,'sent');
 }finally{delete process.env.PROVIDER_STUB_BRIEF;}
});

test('a visitor who asks for a person with nobody available is handed over with the conversation, without a booking',async()=>{
 const workspace=await confirmedWorkspace();
 const before=outbox().length;
 const v=visitor(workspace.embed_key);
 await v.say('Do you have any ivory lace gowns in a size 14?');
 const turn=await v.say('Can I speak to a real person please?');
 assert.equal(turn.status,200);
 const mail:any=await waitFor(()=>mailsTo(TEAM,before).find((m:any)=>/Visitor asked for a person/.test(m.subject)));
 assert.ok(mail,'the handover is emailed');
 assert.match(mail.subject,/^Visitor asked for a person: Visitor \(Ivory Lane Bridal, ref /);
 assert.match(mail.body,/Visitor: Do you have any ivory lace gowns in a size 14\?/);
 assert.match(mail.body,/Visitor: Can I speak to a real person please\?/);
 const rows=await store.entity('LiveHandover').filter({workspace_id:workspace.id,conversation_id:v.session.conversationId},'-created_date',5);
 assert.equal(rows.length,1);assert.equal(rows[0].handover_kind,'person');
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const leads=await owner('manageLeads',{workspaceId:workspace.id});
 assert.ok(leads.data.items.some((l:any)=>l.source==='handover'&&l.requestId===rows[0].id&&l.type==='Handover'),'held in Leads');
 // Plain browsing chats are not emailed.
 const browsing=visitor(workspace.embed_key);const mark=outbox().length;
 await browsing.say('What are your opening hours?');await handover.settleHandovers();
 assert.equal(mailsTo(TEAM,mark).length,0);
});

test('a safeguarding conversation is sent with a handle with care note',async()=>{
 const workspace=await confirmedWorkspace();
 const before=outbox().length;
 const {id}=await bookAppointment(workspace,{name:'Dana Fox',email:'dana@example.invalid'});
 const row=await lead(id);
 await store.entity('Conversation').update(row.conversation_id,{safeguarding:{category:'distress',at:new Date().toISOString()}});
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 await waitFor(async()=>(await lead(id)).handover?.email?.state==='sent');
 await owner('manageHandover',{workspaceId:workspace.id,action:'resend',source:'enquiry',id});
 const mail:any=await waitFor(()=>mailsTo(TEAM,before).find((m:any)=>/Handle with care/.test(m.subject)));
 assert.ok(mail,'resent with the note');
 assert.match(mail.body,/^Handle with care: this conversation included a safeguarding signal \(the visitor may be in distress\)\. Contact the visitor carefully, with no sales follow-up\./);
 // Review H3: the email no longer carries the brief or the transcript for a safeguarding handover (this asserted the
 // brief was emailed); both stay in the Command Centre.
 assert.doesNotMatch(mail.body,/HANDOVER BRIEF|CONVERSATION HISTORY/);assert.match(mail.body,/not included in this email/);
});

test('everything from the visitor is escaped in the HTML email, and card numbers stay redacted',async()=>{
 const workspace=await confirmedWorkspace();
 const before=outbox().length;
 await bookAppointment(workspace,{name:'Eve <script>alert(1)</script> Smith',email:'eve@example.invalid',extra:'<img src=x onerror=alert(1)> my card is 4242 4242 4242 4242 & I want a fitting'});
 const mail:any=await waitFor(()=>mailsTo(TEAM,before)[0]);
 assert.ok(mail);
 assert.ok(!mail.html.includes('<script>')&&!mail.html.includes('<img src=x'),'no visitor markup in the HTML');
 assert.ok(mail.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
 assert.ok(!(mail.body+mail.html).includes('4242 4242 4242 4242'),'card numbers redacted');
});

test('tenant isolation: workspace B never sees workspace A’s handover',async()=>{
 const workspace=await confirmedWorkspace();
 const {id}=await bookAppointment(workspace,{name:'Fay Holt',email:'fay@example.invalid'});
 await waitFor(async()=>(await lead(id)).handover?.email?.state==='sent');
 const other=await store.entity('Workspace').create({business_name:'Other Shop',owner_email:'owner-b@other.invalid',status:'active',customer_state:'active',embed_key:'ek_other_handover_0001'});
 await store.entity('AuthAccount').create({email:'owner-b@other.invalid',password_hash:await auth.passwordHash('other-owner-password-1'),role:'user',verified:true,session_version:auth.secret()});
 const b=await signIn('owner-b@other.invalid','other-owner-password-1');
 assert.equal((await b('manageHandover',{workspaceId:other.id,action:'record',source:'enquiry',id})).status,404);
 assert.equal((await b('manageHandover',{workspaceId:other.id,action:'resend',source:'enquiry',id})).status,404);
 assert.equal((await b('manageHandover',{workspaceId:workspace.id,action:'record',source:'enquiry',id})).status,403);
 const leads=await b('manageLeads',{workspaceId:other.id});
 assert.equal(leads.data.items.length,0);
 assert.equal((await handover.gatherHandover({entities:store.entities()},{workspace:other,kind:'LeadRequest',id})),null);
});

test('the visitor’s reply path never waits for the brief',async()=>{
 const workspace=await confirmedWorkspace();
 process.env.PROVIDER_STUB_BRIEF_MS='1500';
 try{
  const before=outbox().length;
  const started=Date.now();
  const {id}=await bookAppointment(workspace,{name:'Gina Hart',email:'gina@example.invalid'});
  const submitted=Date.now()-started;
  const row=await lead(id);
  assert.ok(!row.handover?.brief,'the request is confirmed before the brief exists');
  const reply=Date.now();const turn=await visitor(workspace.embed_key).say('Thank you, what should I bring to the fitting?');
  assert.equal(turn.status,200);assert.ok(Date.now()-reply<1500||submitted<1500,'replies are not held up by the brief');
  assert.ok(await waitFor(()=>mailsTo(TEAM,before)[0]),'the brief and email follow in the background');
  assert.equal((await lead(id)).handover.brief.source,'ai');
 }finally{process.env.PROVIDER_STUB_BRIEF_MS='5';}
});

test('a failed send is recorded, retried with backoff and then shown as failed for a manual Resend',async()=>{
 const workspace=await confirmedWorkspace();
 const {id}=await bookAppointment(workspace,{name:'Hana Lee',email:'hana@example.invalid'});
 await waitFor(async()=>(await lead(id)).handover?.email?.state==='sent');
 const ws=await store.entity('Workspace').get(workspace.id);
 const failing=async()=>{throw new Error('SMTP down');};
 const service={entities:store.entities()};
 let result:any=await handover.processHandover(service,{workspace:ws,kind:'LeadRequest',id,resend:true,send:failing});
 assert.equal(result.email.state,'retrying');assert.ok(Date.parse(result.email.next_attempt_at)>Date.now()+50_000,'the first retry waits about a minute');
 assert.deepEqual(result.email.attempts.slice(-2).map((a:any)=>a.result),['failed','retrying']);
 await handover.settleHandovers();
 const retry=(await store.entity('BackgroundJob').filter({workspace_id:workspace.id,type:'handover',status:'queued'},'-created_date',5))[0];
 assert.ok(retry&&Date.parse(retry.available_at)>Date.now(),'a retry job is queued for later');
 const {claimNextJob}=await import('../../server/shared/jobs.ts');
 assert.equal(await claimNextJob({owner:'test-worker',types:['handover']}),null,'it is not claimed before it is due');
 for(let i=0;i<4;i++)result=await handover.processHandover(service,{workspace:ws,kind:'LeadRequest',id,send:failing});
 assert.equal(result.email.state,'failed','after the retries it is shown as failed');
 await handover.settleHandovers();
 const owner=await signIn(BRIDAL_OWNER,BRIDAL_PASSWORD);
 const view=await owner('manageHandover',{workspaceId:workspace.id,action:'record',source:'enquiry',id});
 assert.equal(view.data.handover.email.state,'failed');assert.equal(view.data.handover.can_resend,true);
 await store.entity('BackgroundJob').updateMany({workspace_id:workspace.id,type:'handover',status:'queued'},{status:'cancelled'});
});
