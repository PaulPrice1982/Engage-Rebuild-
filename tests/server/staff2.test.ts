// v0.7 staff console, staff2 stream: customer health (14), support queue with SLA timers (15), communications log
// (20), onboarding checklist (21) and the platform operations view (22). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {memoryService} from './helpers/memory-service.ts';

const dir=mkdtempSync(join(tmpdir(),'engage-staff2-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),ENGAGE_CUSTOMER_CARE:'off'});
const settingsModule=await import('../../server/shared/customer-care-settings.ts');
const support=await import('../../server/shared/support-requests.ts');
const health=await import('../../server/shared/customer-health.ts');
const operations=await import('../../server/shared/operations.ts');
const onboarding=await import('../../server/shared/onboarding-checklist.ts');
const comms=await import('../../server/shared/communications.ts');
const {DEFAULT_CARE_SETTINGS,cleanCareSettings}=settingsModule;
const defaults=()=>structuredClone(DEFAULT_CARE_SETTINGS);
// The shared memory service has no list(); recordStaffAudit and the settings reader use it.
const fixture=(seed:any={})=>{const f=memoryService(seed);const entities=new Proxy({}, {get:(_t,name:string)=>{const e=(f.service.entities as any)[name];return {...e,list:(sort='-created_date',limit=100)=>e.filter({},sort,limit)};}});return {...f,service:{entities}};};

test('settings are clamped, keep unknown future signal weights and refuse nonsense',()=>{
 const clean:any=cleanCareSettings({health:{weights:{usage_trend:500,overage:30},amber_below:80,red_below:40},support:{severities:{P1:{first_response_hours:0,resolution_hours:2,clock:'business'}}},operations:{error_rate_percent:-1},alert_emails:'Ops@Example.com, ops@example.com'});
 assert.equal(clean.settings.health.weights.usage_trend,100);assert.equal(clean.settings.health.weights.overage,30,'a billing signal weight can be stored before the signal exists');
 assert.equal(clean.settings.support.severities.P1.first_response_hours,0.25);assert.equal(clean.settings.support.severities.P1.clock,'business');
 assert.equal(clean.settings.operations.error_rate_percent,0.1);assert.deepEqual(clean.settings.alert_emails,['ops@example.com']);
 assert.match((cleanCareSettings({health:{amber_below:40,red_below:50}}) as any).error,/red threshold/);
 assert.match((cleanCareSettings({support:{severities:{P2:{first_response_hours:10,resolution_hours:5}}}}) as any).error,/resolution/);
 assert.match((cleanCareSettings({alert_emails:['not-an-email']}) as any).error,/alert email/);
 assert.match((cleanCareSettings({health:{weights:Object.fromEntries(Object.keys(DEFAULT_CARE_SETTINGS.health.weights).map(k=>[k,0]))}}) as any).error,/at least one/);
});

test('SLA deadlines follow UK business hours or the clock, and breaches and on-time responses are reported',()=>{
 const s=defaults();
 // Friday 16:00 UK (winter, so UTC). P2 first response: 4 business hours -> 1 hour Friday, 3 hours Monday -> 12:00 Monday.
 const friday=new Date('2026-12-04T16:00:00Z');
 assert.equal(support.deadlines(friday,'P2',s).first_response_due_at,'2026-12-07T12:00:00.000Z');
 assert.equal(support.deadlines(friday,'P1',s).first_response_due_at,'2026-12-04T17:00:00.000Z','P1 runs around the clock');
 assert.equal(support.supportHoursBetween(new Date('2026-12-05T10:00:00Z'),new Date('2026-12-06T10:00:00Z'),'business'),0,'the weekend is not counted');
 assert.equal(support.classifySeverity('The assistant is down on our website'),'P1');assert.equal(support.classifySeverity('Leads are not working since Tuesday'),'P2');
 assert.equal(support.classifySeverity('Could you add a dark launcher?','feature'),'P4');assert.equal(support.classifySeverity('How do I change the opening line?'),'P3');
 const row={created_date:friday.toISOString(),severity:'P2',...support.deadlines(friday,'P2',s),first_response_at:'',resolved_at:''};
 const late=support.slaView(row,s,new Date('2026-12-07T13:00:00Z'));assert.equal(late.first_response.breached,true);assert.equal(late.resolution.breached,false);
 const warn=support.slaView(row,s,new Date('2026-12-07T11:00:00Z'));assert.equal(warn.first_response.warning,true,'warned at 75% of the time');
 const answered=support.slaView({...row,first_response_at:'2026-12-07T09:30:00Z'},s,new Date('2026-12-08T10:00:00Z'));assert.equal(answered.first_response.met,true);assert.equal(answered.first_response.hours_used,1.5);
 const perf=support.supportPerformance([{...row,first_response_at:'2026-12-07T09:30:00Z',resolved_at:'2026-12-07T15:00:00Z',status:'closed'},{...row,status:'open'},{...row,created_date:'2026-01-01T10:00:00Z',status:'closed'}],s,new Date('2026-12-08T10:00:00Z'));
 const p2=perf.bySeverity.find((x:any)=>x.severity==='P2');
 assert.equal(p2.raised,2,'only the last 90 days count');assert.equal(p2.first_on_time_percent,100);assert.equal(p2.median_first_hours,1.5);assert.equal(p2.resolved,1);assert.equal(p2.open_breached,1);assert.equal(perf.totals.raised,2);
});

test('the support tick marks each breach once and alerts staff once',async()=>{
 const s=defaults(),f=fixture({SupportRequest:[{id:'r1',reference:'SR-1',workspace_id:'w1',severity:'P1',status:'open',created_date:'2026-12-07T09:00:00Z',...support.deadlines(new Date('2026-12-07T09:00:00Z'),'P1',s)}]});
 const alerts:string[]=[];const notify=async(subject:string)=>{alerts.push(subject);};
 assert.equal(await support.tickSupport(f.service,s,{now:new Date('2026-12-07T11:00:00Z'),notify}),1);
 assert.equal(await support.tickSupport(f.service,s,{now:new Date('2026-12-07T11:15:00Z'),notify}),0);
 assert.ok(f.tables.SupportRequest[0].first_response_breached_at);assert.equal(alerts.length,1);assert.match(alerts[0],/SLA missed: support request SR-1 \(P1\)/);
});

test('screenshots are checked by content and kept in private storage, never in the record',async()=>{
 const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(32)]);
 const saved:any=await support.saveScreenshot('w1','data:image/png;base64,'+png.toString('base64'));assert.match(saved.key,/^[a-f0-9]{48}\.png$/);
 assert.ok(readdirSync(join(dir,'storage','support','w1')).includes(saved.key));
 assert.equal(await support.readScreenshot('w1',saved.key),'data:image/png;base64,'+png.toString('base64'));
 assert.equal(await support.readScreenshot('w2',saved.key),null,'another customer cannot read it');assert.equal(await support.readScreenshot('w1','../x.png'),null);
 assert.match((await support.saveScreenshot('w1','data:image/png;base64,'+Buffer.from('<svg></svg>').toString('base64')) as any).error,/PNG/,'a file that is not an image is refused');
 assert.match((await support.saveScreenshot('w1','data:image/png;base64,'+Buffer.concat([png,Buffer.alloc(support.SCREENSHOT_MAX)]).toString('base64')) as any).error,/3 MB/);
});

test('health scores are weighted, explain themselves, accept a new signal and raise but never apply "At risk"',async()=>{
 const s=defaults(),now=new Date('2026-12-07T06:00:00Z'),ago=(d:number)=>new Date(now.getTime()-d*86400000).toISOString();
 const conversations=[...Array.from({length:4},(_v,i)=>({id:'c'+i,workspace_id:'w1',created_date:ago(5)})),...Array.from({length:40},(_v,i)=>({id:'p'+i,workspace_id:'w1',created_date:ago(40+i)}))];
 const f=fixture({Workspace:[{id:'w1',business_name:'Synthetic Shop',created_date:ago(200),status:'active',lifecycle_stage:'live'},{id:'w2',business_name:'Archived',customer_state:'archived'}],Conversation:conversations,
  LeadRequest:Array.from({length:10},(_v,i)=>({id:'l'+i,workspace_id:'w1',created_date:ago(45)})),
  SupportRequest:[{id:'s1',workspace_id:'w1',status:'open',first_response_breached_at:ago(1)}]});
 const result=await health.runHealth(f.service,{now,settings:s});
 assert.equal(result.computed,1,'archived customers are skipped');
 const row=f.tables.CustomerHealth[0];
 assert.equal(row.rating,'red');assert.ok(row.reasons.some((r:string)=>/Conversations are down 80%/.test(r)));assert.ok(row.reasons.some((r:string)=>/Lead volume trend/.test(r)));
 assert.equal(row.at_risk_suggested,true);assert.equal(f.tables.Workspace[0].lifecycle_stage,'live','the stage is never changed automatically');
 assert.ok(!row.signals.some((x:any)=>x.key==='quality'),'a signal with too little data is left out, not counted as bad');
 assert.equal((await health.runHealth(f.service,{now,settings:s})).computed,0,'once a day');
 // A dismissed suggestion stays dismissed while the customer stays red.
 f.tables.CustomerHealth[0].at_risk_suggested=false;f.tables.CustomerHealth[0].suggestion_dismissed_at=now.toISOString();
 await health.runHealth(f.service,{now,settings:s,force:true});assert.equal(f.tables.CustomerHealth[0].at_risk_suggested,false);
 // Pluggable: a billing signal with a weight counts; without a weight it is ignored.
 health.registerHealthSignal({key:'failed_payments',label:'Failed payments',evaluate:()=>({score:0,detail:'Two failed payments.'})});
 try{
  const ctx=await health.healthContext(f.service,f.tables.Workspace[0],{...s,health:{...s.health,weights:{...s.health.weights,failed_payments:50}}},now);
  const scored=health.scoreHealth(ctx);assert.ok(scored.signals.some((x:any)=>x.key==='failed_payments'));assert.ok(scored.reasons.some((r:string)=>/Failed payments/.test(r)));
  assert.ok(!health.scoreHealth({...ctx,settings:s}).signals.some((x:any)=>x.key==='failed_payments'));
 }finally{health.HEALTH_SIGNALS.splice(health.HEALTH_SIGNALS.findIndex((x:any)=>x.key==='failed_payments'),1);}
 const green=health.scoreHealth({workspace:{created_date:ago(10)},now,settings:s,counts:{conversations_30:20,conversations_prev_avg:10,leads_30:5,leads_prev_avg:5,replies_30:100,grounded_30:95},operations:null,support:{open:0,breached:0},lastContactAt:ago(2)});
 assert.equal(green.rating,'green');assert.ok(green.score>=90);
});

test('operations: error rate, voice failures, slow replies and provider outages, with alerts sent once',async()=>{
 const s=defaults();s.operations.min_sample=5;s.alert_emails=['ops@example.invalid'];
 const now=new Date('2026-12-07T12:00:00Z'),recent='2026-12-07T11:00:00Z',old='2026-12-07T08:00:00Z';
 const usage=[...Array.from({length:8},(_v,i)=>({workspace_id:'w1',operation:'model',provider:'openai',status:i<4?'failed':'completed',created_date:recent})),
  ...Array.from({length:6},(_v,i)=>({workspace_id:'w1',operation:'live_voice_session',status:i<2?'open':'closed',created_date:old})),
  {workspace_id:'w2',operation:'model',provider:'anthropic',status:'end_turn',created_date:recent}];
 const replies=Array.from({length:6},(_v,i)=>({workspace_id:'w1',role:'agent',created_date:recent,turn_trace:{channel:'text',timings:{total_ms:i<3?12000:2000}}}));
 const pure=operations.computeOperations({usage,replies,workspaces:[{id:'w1'},{id:'w2'}],settings:s,now,env:{OPENAI_API_KEY:'x'}});
 const w1=pure.workspaces.find((w:any)=>w.workspace_id==='w1');
 assert.equal(w1.metrics.error_rate,50);assert.equal(w1.metrics.voice_failures,2);assert.equal(w1.metrics.slow_reply_rate,50);
 assert.deepEqual(w1.alerts,['error_rate','voice_failures','slow_replies']);
 assert.equal(pure.platform.providers.openai.status,'ok','4 of 8 is not more than half');assert.equal(pure.platform.providers.elevenlabs.status,'not_configured');
 const f=fixture({Workspace:[{id:'w1',business_name:'Synthetic Shop'},{id:'w2',business_name:'Other'}],AgentUsage:usage,Message:replies});
 const sent:string[]=[];const notify=async(subject:string,lines:string[])=>{sent.push(subject+'\n'+lines.join('\n'));};
 await operations.runOperations(f.service,s,{now,notify,env:{OPENAI_API_KEY:'x'}});
 assert.equal(sent.length,1);assert.match(sent[0],/Synthetic Shop: Error rate \(50% of 8 model calls failed\)/);
 await operations.runOperations(f.service,s,{now,notify,env:{OPENAI_API_KEY:'x'}});assert.equal(sent.length,1,'an alert that is still active is not sent again');
 const snapshot:any=await operations.readOperations(f.service,'w1');assert.equal(snapshot.history.length,2);assert.equal(snapshot.metrics.error_rate,50);
});

test('onboarding checklist: wizard steps tick themselves, overdue and blocked steps show, time to go live is kept',async()=>{
 const now=new Date('2026-12-07T10:00:00Z');
 const ws={id:'w1',created_date:'2026-11-27T10:00:00Z',status:'paused',onboarding:{status:'draft',completed:['business','access']}};
 let view=onboarding.checklistView(ws,null,now);
 assert.equal(view.progress.done,2);assert.equal(view.progress.total,10);assert.equal(view.days_in_onboarding,10);
 let changed:any=onboarding.changeItem(onboarding.newChecklist(ws,now).items,'knowledge',{due_date:'2026-12-01',owner:'staff@example.invalid'},now);
 view=onboarding.checklistView(ws,{items:changed.items,started_at:ws.created_date},now);assert.equal(view.progress.overdue,1);assert.equal(view.items.find((i:any)=>i.key==='knowledge').overdue,true);
 assert.match((onboarding.changeItem(changed.items,'calendar',{status:'blocked'},now) as any).error,/blocked/);
 changed=onboarding.changeItem(changed.items,'calendar',{status:'blocked',blocked_reason:'Waiting for Outlook admin consent'},now);
 assert.equal(onboarding.checklistView(ws,{items:changed.items},now).progress.blocked,1);
 assert.match((onboarding.changeItem(changed.items,'knowledge',{due_date:'07/12/2026'},now) as any).error,/date/);
 assert.match((onboarding.addItem(changed.items,'x') as any).error,/Name/);
 const f=fixture({OnboardingChecklist:[{id:'o1',workspace_id:'w1',items:changed.items,started_at:ws.created_date}]});
 const live={...ws,status:'active',onboarding:{status:'complete',completed:[],completed_at:'2026-12-05T10:00:00Z'}};
 assert.equal(await onboarding.recordGoLive(f.service,[live],now),1);assert.equal(await onboarding.recordGoLive(f.service,[live],now),0);
 view=onboarding.checklistView(live,f.tables.OnboardingChecklist[0],now);assert.equal(view.days_to_go_live,8);assert.equal(view.progress.done,view.progress.total-1,'every step but the blocked one is done once the customer is live');
});

test('communications: outcome recorded without the body; codes and links in subjects are masked',async()=>{
 const f=fixture({Workspace:[{id:'w1',owner_email:'owner@example.invalid'}]});
 await comms.sendRecorded(f.service,async()=>({sent:true}),{to:'Owner@Example.invalid',subject:'Your code 123456 https://x.test/reset?token=abc',body:'secret body token=abcdef'},{template:'verification_code',category:'account'});
 await assert.rejects(comms.sendRecorded(f.service,async()=>{throw Error('The SMTP server could not accept the email.');},{to:'owner@example.invalid',subject:'Alert',body:'b'},{template:'usage_alert',category:'alert',workspace_id:'w1'}));
 const [ok,failed]=f.tables.CommunicationLog;
 assert.equal(ok.workspace_id,'w1','the customer is found from the recipient');assert.equal(ok.status,'sent');assert.equal(ok.subject,'Your code [number] [link]');
 assert.ok(!JSON.stringify(f.tables.CommunicationLog).includes('secret body'),'no message body is stored');
 assert.equal(failed.status,'failed');assert.match(failed.error,/SMTP/);
 assert.equal((await comms.listCommunications(f.service,{failures:true})).length,1);
});

test('end to end: a customer raises a request, staff reply, assign and close; every staff change is audited',async()=>{
 const {createApp}=await import('../../server/app.ts');const store=await import('../../server/runtime/store.ts');const auth=await import('../../server/runtime/auth.ts');
 const app=await createApp(),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const origin='http://127.0.0.1:'+(server.address() as any).port;
 try{
  const account=async(email:string,role:string)=>{const a=await store.entity('AuthAccount').create({email,role,...(role==='admin'?{staff_role:'owner'}:{}),verified:true,session_version:'v1'});return 'engage_session='+await auth.issueSession(a);};
  const staff=await account('staff@example.invalid','admin'),customer=await account('owner@example.com','user'),stranger=await account('other@example.invalid','user');
  await account('second@example.invalid','admin');
  const ws=await store.entity('Workspace').create({business_name:'Synthetic Bakery',owner_email:'owner@example.com',status:'paused',customer_state:'active',onboarding:{status:'draft',completed:['business']}});
  const call=async(cookie:string,name:string,body:any)=>{const r=await fetch(origin+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)});return {status:r.status,data:await r.json()};};
  const png=Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),Buffer.alloc(16)]).toString('base64');
  let r=await call(customer,'manageSupportRequests',{action:'raise',workspaceId:ws.id,subject:'Launcher missing',description:'The chat launcher is not showing on our pricing page.',category:'voice',screenshot:'data:image/png;base64,'+png});
  assert.equal(r.status,200,JSON.stringify(r.data));const id=r.data.request.id;assert.equal(r.data.request.has_screenshot,true);assert.ok(!('assigned_to' in r.data.request),'customers do not see staff assignment');
  assert.equal((await call(stranger,'manageSupportRequests',{action:'list',workspaceId:ws.id})).status,403,'another customer cannot see the request');
  assert.equal((await call(customer,'manageSupportRequests',{action:'queue'})).status,403);
  assert.equal((await call(customer,'manageCustomerCare',{action:'customers'})).status,403,'customers cannot open staff care');
  r=await call(staff,'manageSupportRequests',{action:'queue'});assert.equal(r.data.requests.length,1);assert.equal(r.data.requests[0].business_name,'Synthetic Bakery');assert.ok(r.data.requests[0].sla.first_response.due_at);assert.equal(r.data.performance.totals.raised,1);
  assert.equal(r.data.requests[0].screenshot_key,undefined,'the storage key is not sent to the browser');
  r=await call(staff,'manageSupportRequests',{action:'screenshot',workspaceId:ws.id,requestId:id});assert.match(r.data.image,/^data:image\/png;base64,/);
  r=await call(staff,'manageSupportRequests',{action:'assign',workspaceId:ws.id,requestId:id,assignee:'second@example.invalid'});assert.equal(r.data.request.assigned_to,'second@example.invalid');
  assert.equal((await call(staff,'manageSupportRequests',{action:'assign',workspaceId:ws.id,requestId:id,assignee:'owner@example.com'})).status,400,'only staff can be assigned');
  r=await call(staff,'manageSupportRequests',{action:'severity',workspaceId:ws.id,requestId:id,severity:'P2'});assert.equal(r.data.request.severity,'P2');
  r=await call(staff,'manageSupportRequests',{action:'reply',workspaceId:ws.id,requestId:id,message:'Thanks. The launcher was blocked by a page rule; it is fixed now.'});
  assert.equal(r.data.request.status,"answered");assert.ok(r.data.request.first_response_at);
  r=await call(customer,'manageSupportRequests',{action:'list',workspaceId:ws.id});assert.equal(r.data.requests[0].messages[0].author,'Detent support','the customer sees the reply in the portal');
  const log=(await store.entity('CommunicationLog').filter({workspace_id:ws.id}));assert.ok(log.some((row:any)=>row.template==='support_reply'&&row.status==='local'&&row.recipient==='owner@example.com'),'the reply email is in the communications log');
  const outbox=readdirSync(join(dir,'local','outbox'));assert.ok(outbox.some(file=>readFileSync(join(dir,'local','outbox',file),'utf8').includes('page rule')),'the customer is emailed the reply');
  r=await call(customer,'manageSupportRequests',{action:'reply',workspaceId:ws.id,requestId:id,message:'Confirmed, thank you.'});assert.equal(r.data.request.status,'open');
  r=await call(staff,'manageSupportRequests',{action:'close',workspaceId:ws.id,requestId:id});assert.equal(r.data.request.status,'closed');
  r=await call(customer,'manageSupportRequests',{action:'reopen',workspaceId:ws.id,requestId:id});assert.equal(r.data.request.status,'open');
  r=await call(staff,'manageCustomerCare',{action:'saveOnboarding',workspaceId:ws.id,itemKey:'calendar',changes:{status:'blocked',blocked_reason:'Waiting for consent',owner:'second@example.invalid'}});assert.equal(r.status,200,JSON.stringify(r.data));assert.equal(r.data.checklist.progress.blocked,1);
  assert.equal((await call(staff,'manageCustomerCare',{action:'saveOnboarding',workspaceId:ws.id,itemKey:'calendar',changes:{owner:'owner@example.com'}})).status,400,'only staff own steps');
  r=await call(staff,'manageCustomerCare',{action:'saveSettings',settings:{health:{red_below:30}}});assert.equal(r.data.settings.health.red_below,30);
  r=await call(staff,'manageCustomerCare',{action:'communications',workspaceId:ws.id});assert.ok(r.data.communications.length>=1);
  const {runCustomerCare}=await import('../../server/runtime/customer-care.ts');
  const careService={entities:store.entities('test')};const sentAlerts:any[]=[];await runCustomerCare(careService,{now:new Date(),send:async(m:any)=>{sentAlerts.push(m);return {sent:true};}});
  r=await call(staff,'manageCustomerCare',{action:'customers'});const row=r.data.customers.find((c:any)=>c.workspace_id===ws.id);
  assert.ok(row.health&&['red','amber','green','unknown'].includes(row.health.rating),'health is computed in the background and listed');assert.equal(row.onboarding.blocked,1);assert.equal(row.support.open,1);
  r=await call(staff,'manageCustomerCare',{action:'operations'});assert.ok(r.data.platform,'the platform operations snapshot exists after the background run');
  const audit=await store.entity('StaffAuditEvent').filter({},'created_date',100);
  const actions=audit.map((row:any)=>row.action);
  for(const name of ['support.assigned','support.severity_changed','support.replied','support.closed','onboarding.item_changed','care.settings_changed'])assert.ok(actions.includes(name),'audited: '+name);
  assert.ok(!actions.includes('support.reopened'),'a customer reopening is not a staff change');
  const {verifyStaffAudit}=await import('../../server/shared/staff-audit.ts');assert.equal(verifyStaffAudit(audit).ok,true);
 }finally{await new Promise(r=>server.close(r));await store.closeDatabase();}
});
test.after(()=>rmSync(dir,{recursive:true,force:true}));
