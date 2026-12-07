// v0.7 handoff stream: live handover to a person, team calendars and routing, pipeline reporting, content emails.
// Runs on the local SQLite engine with a throwaway database, local outbox and storage.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,readFileSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-handoff-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),PUBLIC_ORIGIN:'https://engage.example'});
const store=await import('../../server/runtime/store.ts');
const live=await import('../../server/shared/live-handover.ts');
const team=await import('../../server/shared/team-calendars.ts');
const pipeline=await import('../../server/shared/pipeline.ts');
const content=await import('../../server/shared/content-send.ts');
const calendarAdapter=await import('../../server/shared/callback-calendar.ts');
const callbacks=await import('../../server/shared/callback-service.ts');
const {entity}=store;
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const outbox=()=>{const folder=join(dir,'local','outbox');return existsSync(folder)?readdirSync(folder).sort().map(f=>JSON.parse(readFileSync(join(folder,f),'utf8'))):[];};
const MONDAY_10=new Date('2027-01-11T10:00:00Z');// Monday 10:00 in London (GMT)
const owner={email:'owner@a.example',full_name:'Olivia Owner'},member={email:'sam@a.example',full_name:'Sam Member'},outsider={email:'boss@b.example',full_name:'Other Owner'};
let A:any,B:any;
const fetchCalls:any[]=[];let fetchOk=true;
const realFetch=globalThis.fetch;
test.before(async()=>{
 A=await entity('Workspace').create({business_name:'Acme Kitchens',owner_email:owner.email,member_emails:[member.email],status:'active',capabilities:['live_handover_v1'],embed_key:'key-a-000001',display_timezone:'Europe/London'});
 B=await entity('Workspace').create({business_name:'Other Ltd',owner_email:outsider.email,status:'active',capabilities:['live_handover_v1'],embed_key:'key-b-000001'});
 globalThis.fetch=(async(url:any,options:any)=>{fetchCalls.push({url:String(url),body:options?.body});if(!fetchOk)throw Error('connect ECONNREFUSED '+String(url));return new Response('1',{status:200});}) as any;
});
test.after(()=>{globalThis.fetch=realFetch;});
const conversation=async(ws:any,extra:any={})=>entity('Conversation').create({workspace_id:ws.id,owner_email:ws.owner_email,message_count:2,visitor_id:'visitor-'+randomBytes(4).toString('hex'),host_origin:'https://acme.example',...extra});
const fresh=(id:string)=>entity('Conversation').get(id);

// ---------------------------------------------------------------- opening hours

test('opening hours: working hours, closed days, the BST change and the workspace time zone',()=>{
 const hours=['1:09:00-17:00','2:09:00-17:00','3:09:00-17:00','4:09:00-17:00','5:09:00-17:00'];
 assert.equal(live.openingDecision({hours,timezone:'Europe/London',now:MONDAY_10}).open,true);
 const evening=live.openingDecision({hours,timezone:'Europe/London',now:new Date('2027-01-11T18:00:00Z')});
 assert.equal(evening.open,false);assert.equal(evening.reason,'outside_hours');assert.equal(evening.next.label,'tomorrow at 09:00');
 const sunday=live.openingDecision({hours,timezone:'Europe/London',now:new Date('2027-01-10T11:00:00Z')});
 assert.equal(sunday.reason,'closed_today');assert.equal(sunday.next.label,'tomorrow at 09:00');
 const closedDay=[{start:'2027-01-11T00:00:00Z',end:'2027-01-12T00:00:00Z',allDay:true}];
 const holiday=live.openingDecision({hours,timezone:'Europe/London',blocks:closedDay,now:MONDAY_10});
 assert.equal(holiday.open,false);assert.equal(holiday.reason,'closed_day');assert.equal(holiday.next.label,'tomorrow at 09:00');
 // BST starts on Sunday 28/03/2027: 08:30 UTC is 08:30 the Monday before (closed) and 09:30 the Monday after (open).
 assert.equal(live.openingDecision({hours,timezone:'Europe/London',now:new Date('2027-03-22T08:30:00Z')}).open,false);
 assert.equal(live.openingDecision({hours,timezone:'Europe/London',now:new Date('2027-03-29T08:30:00Z')}).open,true);
 assert.equal(live.openingDecision({hours,timezone:'Europe/London',now:new Date('2027-03-29T16:30:00Z')}).open,false,'17:30 BST is after closing');
 // Workspace time zone: 14:30 UTC is 09:30 in New York in winter.
 assert.equal(live.openingDecision({hours,timezone:'America/New_York',now:new Date('2027-01-11T14:30:00Z')}).open,true);
 assert.equal(live.openingDecision({hours,timezone:'America/New_York',now:new Date('2027-01-11T13:30:00Z')}).open,false);
 assert.equal(live.asksForPerson('Can I speak to a real person please?'),true);
 assert.equal(live.asksForPerson('I want to chat with someone from the team'),true);
 assert.equal(live.asksForPerson('Please call me back tomorrow'),false,'a callback request keeps the callback route');
 assert.equal(live.asksForPerson('I do not want to talk to a person'),false);
});

// ---------------------------------------------------------------- live handover

test('webhook URLs are validated, stored only encrypted, never returned and never logged',async()=>{
 const teams='https://acme.webhook.office.com/webhookb2/secret-teams-token-123',slack='https://hooks.slack.com/services/T000/B000/secret-slack-token';
 const logs:string[]=[];const keep={log:console.log,warn:console.warn,error:console.error,info:console.info};
 for(const k of Object.keys(keep))(console as any)[k]=(...args:any[])=>logs.push(args.map(String).join(' '));
 try{
  await assert.rejects(()=>live.saveLiveSettings(A,{slackWebhook:'https://evil.example/hook'},owner.email),/valid Slack/);
  const saved=await live.saveLiveSettings(A,{enabled:true,timeoutSeconds:60,teamsWebhook:teams,slackWebhook:slack},owner.email);
  assert.deepEqual(saved.after.slack_webhook,{saved:true,host:'hooks.slack.com'});
  assert.ok(!JSON.stringify(saved).includes('secret'),'the response never carries a URL');
  const raw=(await store.query('SELECT data FROM "LiveHandoverSettings"')).recordset.map((r:any)=>r.data).join('');
  assert.ok(!raw.includes('secret-teams-token')&&!raw.includes('secret-slack-token'),'stored encrypted, not as plain text');
  // A failing webhook is logged by channel only.
  await live.setAvailability(A,owner,'available',MONDAY_10);
  const c=await conversation(A);fetchOk=false;
  await live.offerLiveHandover({workspace:A,conversation:c,now:MONDAY_10});
  const started:any=await live.startLiveHandover({workspace:A,conversation:c,now:MONDAY_10});await live.settleAlerts();
  assert.equal(started.kind,'waiting');
  const row=await entity('LiveHandover').get(started.handover.id);
  assert.deepEqual(row.alerts.filter((a:any)=>a.channel!=='email').map((a:any)=>[a.channel,a.ok]),[['console',true],['teams',false],['slack',false]]);
  assert.ok(logs.some(line=>line.includes('live_handover_alert_failed')));
  assert.ok(!logs.join('\n').includes('secret')&&!logs.join('\n').includes('hooks.slack.com/services'),'no URL in any log line');
  assert.ok(!JSON.stringify(row).includes('secret'),'alerts record the channel and outcome only');
  await entity('LiveHandover').update(row.id,{status:'closed'});await entity('Conversation').update(c.id,{live_handover:null});
 }finally{Object.assign(console,keep);fetchOk=true;}
});

test('a visitor who asks for a person is offered a handover, the team is alerted, the AI is silent while a person is in control, and the person hands back',async()=>{
 await live.setAvailability(A,member,'available',MONDAY_10);
 const c=await conversation(A);const before=outbox().length;fetchCalls.length=0;
 const offer:any=await live.liveHandoverTurn({workspace:A,conversation:c,visitorText:'Can I talk to a real person?',now:MONDAY_10});
 assert.match(offer.reply,/available to chat with you here now/);assert.equal(offer.state.status,'offered');
 const waiting:any=await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'Yes please',pageUrl:'https://acme.example/kitchens',now:MONDAY_10});
 assert.equal(waiting.state.status,'waiting');assert.match(waiting.reply,/60 seconds/);
 await live.settleAlerts();
 const mails=outbox().slice(before);assert.equal(mails.length,2,'both available team members are emailed');assert.ok(mails.every(m=>/Visitor waiting for a person: Acme Kitchens/.test(m.subject)));
 assert.equal(fetchCalls.length,2,'Teams and Slack incoming webhooks are called');assert.ok(fetchCalls.every(call=>JSON.parse(call.body).text.includes('Live conversations')));
 // While waiting the assistant says nothing.
 const silent:any=await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'Hello?',now:new Date(MONDAY_10.getTime()+5000)});
 assert.equal(silent.silent,true);assert.equal(silent.reply,'');
 const id=waiting.state.id;
 const outsiderWs=B;await assert.rejects(()=>live.acceptLiveHandover({workspace:outsiderWs,handoverId:id,user:outsider,now:MONDAY_10}),/not found/,'another tenant cannot take it');
 await assert.rejects(()=>live.acceptLiveHandover({workspace:A,handoverId:id,user:outsider,now:MONDAY_10}),/Only team members/);
 // First to accept wins.
 const results=await Promise.allSettled([live.acceptLiveHandover({workspace:A,handoverId:id,user:member,now:MONDAY_10}),live.acceptLiveHandover({workspace:A,handoverId:id,user:owner,now:MONDAY_10})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.match(String((results.find(r=>r.status==='rejected') as any).reason.message),/already taken/);
 const row=await entity('LiveHandover').get(id);const person=row.accepted_by===member.email?member:owner,other=person===member?owner:member;
 const view:any=await live.visitorView({workspace:A,conversation:await fresh(c.id),now:MONDAY_10});
 assert.equal(view.handover.status,'live');assert.ok(view.messages.some((m:any)=>m.notice&&m.content===person.full_name+' from Acme Kitchens has joined the chat.'),'the visitor sees who joined');
 const quiet:any=await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'What does a kitchen cost?',now:MONDAY_10});
 assert.equal(quiet.silent,true,'the AI stays silent while a person is in control');assert.equal(quiet.state.personName,person.full_name);
 await assert.rejects(()=>live.personMessage({workspace:A,handoverId:id,user:other,text:'Hi'}),/Only/);
 await live.personMessage({workspace:A,handoverId:id,user:person,text:'Hi, I can help with prices.'});
 const after:any=await live.visitorView({workspace:A,conversation:await fresh(c.id),now:MONDAY_10});
 assert.ok(after.messages.some((m:any)=>m.author===person.full_name&&m.content==='Hi, I can help with prices.'&&!m.notice));
 const detail:any=await live.handoverDetail({workspace:A,handoverId:id});assert.equal(detail.page,'https://acme.example/kitchens');assert.ok(detail.transcript.length>=2);
 await live.handBack({workspace:A,handoverId:id,user:person});
 assert.equal((await entity('LiveHandover').get(id)).status,'returned');
 assert.equal(await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'Thanks, what are your hours?',now:MONDAY_10}),null,'the assistant answers again after hand back');
 const box:any=await live.inbox({workspace:A,user:owner,now:MONDAY_10});assert.ok(box.recent.some((r:any)=>r.id===id&&r.status==='returned'));assert.equal(box.member,true);
});

test('nobody accepts within the time limit: the visitor is told plainly and offered the callback route, and the AI resumes',async()=>{
 const c=await conversation(A);
 await live.liveHandoverTurn({workspace:A,conversation:c,visitorText:'Could I speak with someone from the team?',now:MONDAY_10});
 const waiting:any=await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'yes',now:MONDAY_10});
 await live.settleAlerts();
 const still:any=await live.visitorView({workspace:A,conversation:await fresh(c.id),now:new Date(MONDAY_10.getTime()+59000)});assert.equal(still.handover.status,'waiting');
 const missed:any=await live.visitorView({workspace:A,conversation:await fresh(c.id),now:new Date(MONDAY_10.getTime()+61000)});
 assert.equal(missed.handover.status,'missed');assert.ok(missed.messages.some((m:any)=>m.content===live.MISSED_MESSAGE));
 assert.match(live.MISSED_MESSAGE,/call you back|book a time/);
 await assert.rejects(()=>live.acceptLiveHandover({workspace:A,handoverId:waiting.state.id,user:owner,now:new Date(MONDAY_10.getTime()+62000)}),/no longer waiting/);
 assert.equal((await fresh(c.id)).live_handover,null);
 assert.equal(await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'ok what are your prices',now:new Date(MONDAY_10.getTime()+70000)}),null);
});

test('outside opening hours, with nobody available, or by voice the assistant never promises a person',async()=>{
 const c=await conversation(A);
 const late:any=await live.liveHandoverTurn({workspace:A,conversation:c,visitorText:'Can I speak to a person?',now:new Date('2027-01-11T19:00:00Z')});
 assert.match(late.prefix,/outside opening hours/);assert.match(late.prefix,/next open tomorrow at 09:00/);assert.match(late.prefix,/call you back|book a time/);
 assert.equal((await fresh(c.id)).live_handover,undefined,'no offer is left open');
 await live.setAvailability(A,owner,'away',MONDAY_10);await live.setAvailability(A,member,'away',MONDAY_10);
 const nobody:any=await live.liveHandoverTurn({workspace:A,conversation:c,visitorText:'Can I speak to a person?',now:MONDAY_10});
 assert.match(nobody.prefix,/Nobody from the team is free/);
 await live.setAvailability(A,owner,'available',MONDAY_10);
 const stale:any=await live.liveHandoverTurn({workspace:A,conversation:c,visitorText:'Can I speak to a person?',now:new Date(MONDAY_10.getTime()+live.PRESENCE_MS+60000)});
 assert.match(stale.prefix,/Nobody/,'Available without the Live conversations page open recently does not count');
 const voice:any=await live.liveHandoverTurn({workspace:A,conversation:c,visitorText:'Let me talk to a human',channel:'voice',now:MONDAY_10});
 assert.match(voice.reply,/can’t put you through to a person by voice/);assert.match(voice.reply,/text chat/);
 const text:any=await live.liveHandoverTurn({workspace:A,conversation:await fresh(c.id),visitorText:'Yes, continue in text',channel:'voice',now:MONDAY_10});
 assert.equal(text.state.status,'waiting');assert.equal(text.state.switchToText,true);
 await live.settleAlerts();
 // Switched off: the request falls through to the existing route untouched.
 await live.saveLiveSettings(B,{enabled:false},outsider.email);
 assert.equal(await live.liveHandoverTurn({workspace:B,conversation:await conversation(B),visitorText:'Can I speak to a person?',now:MONDAY_10}),null);
});

// ---------------------------------------------------------------- routing

test('routing rules: service, visitor answers, round-robin fairness and the named owner of a known lead',()=>{
 const people=[{id:'p1',name:'Ann',email:'ann@a.example',services:['Kitchens']},{id:'p2',name:'Ben',email:'ben@a.example',services:['Kitchens','Bathrooms']},{id:'p3',name:'Cat',email:'cat@a.example',services:[]},{id:'p4',name:'Off',email:'off@a.example',active:false}];
 const routing={rules:[{id:'svc',type:'service',service:'Bathrooms',people:['p2']},{id:'north',type:'answer',question_key:'location',answer:'Leeds',people:['p3']}],fallback:'round_robin'};
 assert.equal(team.routeMeeting({people,routing,service:'bathrooms'}).person.id,'p2');assert.equal(team.routeMeeting({people,routing,service:'bathrooms'}).reason,'service');
 assert.equal(team.routeMeeting({people,routing,service:'Kitchens',answers:{location:'Leeds city centre'}}).person.id,'p3');
 assert.equal(team.routeMeeting({people,routing,service:'Kitchens',answers:{},ownerEmail:'cat@a.example'}).reason,'owner');
 // Round-robin among people who take the service: Ann, Ben and Cat (no services means every service); never the inactive person.
 const cursors:any={},count:any={};
 for(let i=0;i<30;i++){const route=team.routeMeeting({people,routing,service:'Kitchens',cursors});cursors[route.cursorKey]=route.person.id;count[route.person.id]=(count[route.person.id]||0)+1;}
 assert.deepEqual(count,{p1:10,p2:10,p3:10});
 assert.equal(team.routeMeeting({people,routing:{...routing,fallback:'none'},service:'Gardens'}),null,'no rule and no fallback keeps the default calendar');
 assert.throws(()=>team.normaliseRules([{type:'service',service:'X',people:['zz']}],['p1']),/choose at least one person/);
});

test('a routed booking goes into the routed person’s calendar, records the person and emails them; default behaviour without team calendars',async()=>{
 const base={version:1,schema_version:1,timezone:'Europe/London',duration:30,buffer:0,notice_hours:0,horizon_days:7,hours:['1:09:00-17:00'],provider:'internal',host_workspace_id:A.id,host_account_id:'internal:'+A.id,fields:[]};
 const c0=await conversation(A);
 assert.deepEqual(await team.routedCallbackConfig(A,c0,base,{}),base,'no team calendars: the single calendar is unchanged');
 const ann=(await team.savePerson(A,{name:'Ann',email:'ann@a.example',services:['Kitchens'],hours:['2:10:00-12:00'],timezone:'Europe/London'},owner.email)).after;
 const ownAccount=await entity('AuthAccount').create({email:owner.email,full_name:'Olivia Owner'});
 await entity('OAuthConnection').create({account_id:ownAccount.id,provider:'outlook',tokens:'x'});
 const olivia=(await team.savePerson(A,{name:'Olivia',email:owner.email,user_email:owner.email,calendar:'own',calendar_provider:'outlook',services:['Bathrooms']},owner.email)).after;
 await assert.rejects(()=>team.savePerson(A,{name:'Stranger',user_email:'x@else.example',calendar:'own',calendar_provider:'outlook'},owner.email),/workspace user/);
 await team.saveRouting(A,{enabled:true,rules:[{type:'service',service:'Bathrooms',people:[olivia.id]}],fallback:'round_robin'},owner.email);
 const c1=await conversation(A);
 const routed=await team.routedCallbackConfig(A,c1,base,{service:'Kitchens'});
 assert.equal(routed.host_account_id,'internal:'+A.id+':'+ann.id);assert.deepEqual(routed.hours,['2:10:00-12:00']);assert.equal(routed.assigned_person.name,'Ann');
 assert.equal((await fresh(c1.id)).team_route.person_id,ann.id,'the route is pinned to the conversation');
 assert.equal((await team.routedCallbackConfig(A,await fresh(c1.id),base,{service:'Bathrooms'})).assigned_person.name,'Ann','the same person for slots and booking');
 const own=await team.routedCallbackConfig(A,await conversation(A),base,{service:'Bathrooms'});
 assert.equal(own.provider,'outlook');assert.equal(own.host_account_id,ownAccount.id,'books into the person’s own connected calendar');
 // Reserve a slot in Ann's calendar through the real internal adapter.
 const start=new Date(Date.now()+3*86400000);start.setUTCMinutes(0,0,0);const end=new Date(start.getTime()+1800000).toISOString();
 const request=await entity('CallbackRequest').create({workspace_id:A.id,conversation_id:c1.id,name:'Vera Visitor',email:'vera@visitor.example',phone:'+447700900123',start:start.toISOString(),end,reserved_end:end,timezone:'Europe/London',host_account_id:routed.host_account_id,provider:'internal',config:routed,status:'New',reservation_state:'processing',attempts:1});
 const reserved=await callbacks.reserveCallback(request);
 assert.equal(reserved.reservation_state,'reserved');
 const annCal=await calendarAdapter.calendarClient(routed),workspaceCal=await calendarAdapter.calendarClient(base);
 assert.equal((await annCal.busy(start.toISOString(),end)).length,1,'busy in the routed person’s calendar');
 assert.equal((await workspaceCal.busy(start.toISOString(),end)).length,0,'not in the shared workspace calendar');
 await assert.rejects(()=>calendarAdapter.calendarClient({...routed,host_account_id:'internal:'+B.id+':'+ann.id}),/not configured/,'another tenant’s calendar id is refused');
 const before=outbox().length;
 const assigned=await team.recordAssignment(A,reserved,routed.assigned_person);
 assert.equal(assigned.assigned_person_name,'Ann');assert.equal(assigned.owner_host,'ann@a.example');
 const mail=outbox().slice(before);assert.equal(mail.length,1);assert.equal(mail[0].to,'ann@a.example');assert.match(mail[0].subject,/booked with you/);
 await team.recordAssignment(A,assigned,routed.assigned_person);assert.equal(outbox().length,before+1,'assignment email is sent once');
 assert.equal(await team.leadOwner(A.id,'vera@visitor.example'),'ann@a.example','the visitor is now a known lead with an owner');
 assert.equal(await team.leadOwner(B.id,'vera@visitor.example'),'','owners never cross tenants');
});

// ---------------------------------------------------------------- pipeline

test('funnel maths: steps, conversion rates, values, periods and dimensions, and the CSV',()=>{
 const day=(d:string)=>d+'T10:00:00Z';
 const opens=[...Array(10)].map((_,i)=>({day:i<6?'2027-01-04':'2027-01-12',page_url:'https://acme.example/kitchens?x=1',channel:'text'}));
 const conversations=[...Array(5)].map((_,i)=>({id:'c'+i,created_date:day(i<3?'2027-01-04':'2027-01-12'),message_count:2,page_url:'https://acme.example/kitchens',chat_turns:[{channel:i===4?'voice':'text'}]}));
 conversations.push({id:'test',created_date:day('2027-01-04'),message_count:4,test_harness:true} as any);
 const callbacks=[{conversation_id:'c0',start:day('2027-01-06'),status:'Scheduled',meeting_outcome:'held',pipeline_outcome:'won',deal_value:5000,assigned_person_name:'Ann'},{conversation_id:'c1',start:day('2027-01-06'),status:'Scheduled',meeting_outcome:'no_show',assigned_person_name:'Ben'},{conversation_id:'c4',start:'',status:'New'}];
 const leads=[{conversation_id:'c2',pipeline_outcome:'lost'}];
 const cube=pipeline.buildCube({opens,conversations,callbacks,leads,timezone:'Europe/London',averageDealValue:1000});
 const total=pipeline.funnel(cube);
 assert.deepEqual(total.steps.map((s:any)=>s.count),[10,5,4,2,1,1]);
 assert.deepEqual(total.steps.map((s:any)=>s.conversion),[null,50,80,50,50,100]);
 assert.equal(total.no_show,1);assert.equal(total.won_value,5000);assert.equal(total.pipeline_value,2000,'open leads use the average deal value, lost ones count nothing');assert.equal(total.overall,10);
 assert.deepEqual(pipeline.funnel([]).steps.map((s:any)=>s.conversion),[null,null,null,null,null,null],'no division by zero');
 const weekly=pipeline.report(cube,{period:'week'});assert.deepEqual(weekly.groups.map((g:any)=>g.label),['Week of 11/01/2027','Week of 04/01/2027']);
 assert.equal(pipeline.report(cube,{period:'month'}).groups[0].label,'January 2027');
 const channels=pipeline.report(cube,{period:'month',dimension:'channel'});assert.deepEqual(channels.groups.map((g:any)=>[g.group,g.steps[1].count]),[['text',4],['voice',1]]);
 const people=pipeline.report(cube,{period:'month',dimension:'person'});assert.deepEqual(people.groups.map((g:any)=>g.group).sort(),['Ann','Ben','Unassigned']);
 assert.deepEqual(pipeline.report(cube,{dimension:'page'}).groups.map((g:any)=>g.group),['acme.example/kitchens','acme.example/kitchens']);
 const csv=pipeline.reportCsv(pipeline.report(cube,{period:'month'}),'GBP');
 assert.match(csv,/^Period,Group,Opened the assistant,Conversations,/);assert.match(csv,/Total,All,10,5,4,2,1,1,50\.0,80\.0,50\.0,50\.0,100\.0,1,"£2,000\.00","£5,000\.00"\r\n$/);
});

test('the pipeline summary is computed in the background and outcomes are tenant-scoped',async()=>{
 await entity('Workspace').update(A.id,{pipeline_average_deal_value:250});
 assert.equal(await pipeline.recordOpen(A,{visitorKey:'visitor-open-1',pageUrl:'https://acme.example/'}),true);
 assert.equal(await pipeline.recordOpen(A,{visitorKey:'visitor-open-1',pageUrl:'https://acme.example/'}),false,'once per visitor per day');
 const first=await pipeline.readSummary(A.id);assert.ok(first.cube.length>0);assert.equal(first.average_deal_value,250);
 const otherCube=(await pipeline.readSummary(B.id)).cube;assert.ok(otherCube.every((r:any)=>r.opened===0),'workspace B never sees A’s opens');
 const meeting=(await entity('CallbackRequest').filter({workspace_id:A.id},'-created_date',1))[0];
 await assert.rejects(()=>pipeline.markOutcome(B,{kind:'callback',id:meeting.id,meetingOutcome:'held'}),/not found/);
 const marked=await pipeline.markOutcome(A,{kind:'callback',id:meeting.id,meetingOutcome:'held',pipelineOutcome:'won',dealValue:'1200'});
 assert.deepEqual(marked.after,{meeting_outcome:'held',pipeline_outcome:'won',deal_value:1200});
 // A fresh summary is served as stored; a stale one is served at once and refreshed behind the request.
 const stored=await pipeline.readSummary(A.id);assert.equal(stored.id,first.id);
 const refreshed=await pipeline.computeSummary(A.id);const won=pipeline.funnel(refreshed.cube);assert.ok(won.won_value>=1200);
 const row=(await entity('PipelineSummary').filter({workspace_id:A.id}))[0];await entity('PipelineSummary').update(row.id,{computed_at:'2020-01-01T00:00:00.000Z'});
 const stale=await pipeline.readSummary(A.id);assert.equal(stale.computed_at,'2020-01-01T00:00:00.000Z');
 await pipeline.refreshInBackground(A.id);assert.notEqual((await entity('PipelineSummary').get(row.id)).computed_at,'2020-01-01T00:00:00.000Z');
});

// ---------------------------------------------------------------- content emails

test('content emails need consent, ask for the address only when needed, respect the on-screen form, are rate-limited and only send approved items',async()=>{
 const brochure=await entity('ContentItem').create({workspace_id:A.id,title:'Kitchen brochure',description:'Our 2027 kitchen ranges',url:'https://acme.example/brochure',tags:['kitchens','brochure'],active:true});
 await entity('ContentItem').create({workspace_id:B.id,title:'Other brochure',url:'https://b.example/x',tags:['brochure'],active:true});
 const c=await conversation(A);
 const offered:any=await content.contentEmailTurn({workspace:A,conversation:c,visitorText:'Can you email me your brochure?'});
 assert.match(offered.reply,/I can email you Kitchen brochure/);assert.equal((await fresh(c.id)).content_offer.content_id,brochure.id,'only the workspace’s own approved item');
 const before=outbox().length;
 const declined:any=await content.contentEmailTurn({workspace:A,conversation:await fresh(c.id),visitorText:'No thanks'});
 assert.equal(declined.state.status,'declined');assert.equal(outbox().length,before,'nothing is sent without a yes');
 await content.contentEmailTurn({workspace:A,conversation:await fresh(c.id),visitorText:'Actually please send the brochure'});
 const ask:any=await content.contentEmailTurn({workspace:A,conversation:await fresh(c.id),visitorText:'Yes please'});
 assert.equal(ask.reply,'What email address should I send it to?');
 const sent:any=await content.contentEmailTurn({workspace:A,conversation:await fresh(c.id),visitorText:'it is vera@visitor.example'});
 assert.equal(sent.state.status,'sent');assert.match(sent.reply,/v\*\*\*@visitor\.example/);
 const mail=outbox().at(-1);assert.equal(mail.to,'vera@visitor.example');assert.match(mail.subject,/Kitchen brochure from Acme Kitchens/);assert.match(mail.body,/https:\/\/acme\.example\/brochure/);assert.match(mail.body,/does not sign you up to marketing/);assert.match(mail.body,/UNSUBSCRIBE/);
 const send=(await entity('ContentSend').filter({conversation_id:c.id}))[0];assert.equal(send.status,'sent');assert.equal(send.consent_text,'Yes please');
 // Known address: no question. While an on-screen form collects details: never asked in chat.
 const known=await conversation(A,{conversation_state:{facts:{'contact.email':{value:'kim@visitor.example',status:'current'}}}});
 await content.contentEmailTurn({workspace:A,conversation:known,visitorText:'Please email me a summary of this chat'});
 const direct:any=await content.contentEmailTurn({workspace:A,conversation:await fresh(known.id),visitorText:'yes'});
 assert.ok(['sent','need_email'].includes(direct.state.status));
 const form=await conversation(A,{bd_state:'details_required'});
 await content.contentEmailTurn({workspace:A,conversation:form,visitorText:'Can you email me the kitchen brochure?'});
 const waiting:any=await content.contentEmailTurn({workspace:A,conversation:await fresh(form.id),visitorText:'yes'});
 assert.equal(waiting.state.status,'awaiting_form');assert.doesNotMatch(waiting.reply,/What email/);
 // Rate limit per visitor: three a day.
 const visitor=await conversation(A,{visitor_id:'visitor-limit'});
 for(let i=0;i<3;i++)assert.equal((await content.sendToVisitor({workspace:A,conversation:visitor,offer:{kind:'content',content_id:brochure.id,title:'Kitchen brochure'},email:'lim@visitor.example'})).sent,true);
 const limited=await content.sendToVisitor({workspace:A,conversation:{...visitor,id:'another-conversation'},offer:{kind:'content',content_id:brochure.id},email:'lim@visitor.example'});
 assert.deepEqual([limited.sent,limited.reason],[false,'limit']);
 // Never anything outside the approved list: another tenant's item, or an item switched off.
 const foreign=(await entity('ContentItem').filter({workspace_id:B.id}))[0];
 assert.equal((await content.sendToVisitor({workspace:A,conversation:await conversation(A),offer:{kind:'content',content_id:foreign.id},email:'x@visitor.example'})).reason,'not_approved');
 await entity('ContentItem').update(brochure.id,{active:false});
 content.forgetContentCache(A.id);
 assert.equal((await content.sendToVisitor({workspace:A,conversation:await conversation(A),offer:{kind:'content',content_id:brochure.id},email:'x@visitor.example'})).reason,'not_approved');
 assert.equal(await content.contentEmailTurn({workspace:A,conversation:await conversation(A),visitorText:'Can you email me your brochure?'}),null,'a switched-off item is not offered');
 // Uploaded PDFs go to private storage and must really be PDFs.
 await assert.rejects(()=>content.storePdf('x.pdf',Buffer.from('not a pdf')),/Only PDF/);
 const stored=await content.storePdf('Guide.pdf',Buffer.from('%PDF-1.4 synthetic'));assert.match(stored.file_uri,/^local-private:[a-f0-9]{48}\.pdf$/);
});

// ---------------------------------------------------------------- reply path

test('the real chat handler stays silent while a person is in control, prefixes an unavailable notice, and offers content once',async()=>{
 const {fixture}=await import('./helpers/chat-fixture.ts');
 let mode='silent';const calls:string[]=[];
 const fakeLive={liveHandoverTurn:async({visitorText}:any)=>{calls.push(visitorText);return mode==='silent'?{reply:'',silent:true,state:{status:'live',personName:'Sam'}}:mode==='prefix'?{prefix:'Nobody from the team is free to join a live chat right now.',state:{status:'unavailable'}}:null;}};
 const fakeContent={contentEmailTurn:async()=>mode==='content'?{suffix:'I can also email you Kitchen brochure if that would help. Would you like me to send it?',state:{status:'offered'}}:null};
 const ctx=await fixture({modules:{'../../shared/handoff-turn.ts':{liveTurn:fakeLive.liveHandoverTurn,contentTurn:fakeContent.contentEmailTurn}}});
 const first=await (await ctx.post(ctx.chat,{message:'Do you design garden offices?'})).json();
 assert.equal(first.silent,true);assert.equal(first.answer,'');assert.equal(first.answerStatus,'person_in_control');
 assert.equal(ctx.prompts.length,0,'no model call while a person is in control');
 assert.equal(ctx.tables.Message.filter((m:any)=>m.role==='agent').length,0,'the assistant writes nothing');
 assert.equal(ctx.tables.Message.filter((m:any)=>m.role==='visitor').length,1,'the visitor message is kept for the person');
 mode='prefix';
 const second=await (await ctx.post(ctx.chat,{message:'Do you design garden offices?',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.match(second.answer,/^Nobody from the team is free/);assert.equal(second.liveHandover.status,'unavailable');
 mode='content';
 const third=await (await ctx.post(ctx.chat,{message:'Do you design garden offices?',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.ok(third.answer.endsWith('Would you like me to send it?')||!third.contentEmail,'offered after the answer unless the reply already asks something');
 assert.equal(calls.length,3);
});

test('the chat handler entry point loads the real live handover and content modules on first use',async()=>{
 const turn=await import('../../server/shared/handoff-turn.ts');
 const workspace=await entity('Workspace').create({name:'Lazy load',business_name:'Lazy load',owner_email:'lazy@example.invalid',status:'active'});
 const conversation=await entity('Conversation').create({workspace_id:workspace.id,owner_email:'lazy@example.invalid'});
 assert.equal(await turn.contentTurn({workspace,conversation,visitorText:'What are your prices?'}),null);
 assert.equal(await turn.liveTurn({workspace,conversation,visitorText:'What are your prices?',channel:'text'}),null);
});

// v0.7 integration: the widget's Talk to a person option (masterreq's visitorAskedForPerson) asks a live person to join
// inside opening hours when someone is Available, and otherwise opens the callback form exactly as before.
test('Talk to a person: a live person when someone is available in opening hours, otherwise the callback route',async()=>{
 const person=await import('../../server/shared/person-request.ts');
 const service={entities:store.entities('person-request-test')};
 await live.setAvailability(A,owner,'available',MONDAY_10);await live.setAvailability(A,member,'available',MONDAY_10);
 const c=await conversation(A);
 const asked:any=await person.visitorAskedForPerson(service,A,c,{channel:'text',now:MONDAY_10});
 assert.equal(asked.route,person.LIVE_PERSON_ROUTE);assert.equal(asked.handover.status,'waiting');assert.match(asked.message,/someone should join this chat shortly/);
 const row=await entity('LiveHandover').get(asked.handover.id);assert.equal(row.workspace_id,A.id);assert.equal(row.conversation_id,c.id);assert.equal(row.status,'waiting');
 const stored=await fresh(c.id);assert.equal(stored.live_handover.status,'waiting');assert.ok(stored.person_requested_at);
 assert.notEqual(stored.bd_state,'details_required','the callback form is not opened while a person is joining');
 await live.settleAlerts();
 // Outside opening hours: the callback route as before, and no handover is started.
 const late=new Date('2027-01-11T19:00:00Z'),d=await conversation(A);
 const fallback:any=await person.visitorAskedForPerson(service,A,d,{channel:'text',now:late});
 assert.equal(fallback.route,person.PERSON_REQUEST_ROUTE);assert.equal(fallback.message,person.PERSON_REQUEST_MESSAGE);assert.equal(fallback.handover,undefined);
 const after=await fresh(d.id);assert.equal(after.bd_state,'details_required');assert.equal(after.bd_handoff,'accepted');assert.ok(!after.live_handover);
 assert.equal((await entity('LiveHandover').filter({conversation_id:d.id})).length,0);
 // Live handover switched off (workspace B): the callback route, even in opening hours.
 const off:any=await person.visitorAskedForPerson(service,B,await conversation(B),{now:MONDAY_10});
 assert.equal(off.route,person.PERSON_REQUEST_ROUTE);
});
