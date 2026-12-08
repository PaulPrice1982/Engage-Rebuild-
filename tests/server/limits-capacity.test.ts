// v0.7 limits: no hard limit for a paying customer's genuine visitors; abuse controls and capacity instead.
// Scope audit gaps 5, 7 and 12 (docs/v07-SCOPE-AUDIT.md). Typed chat runs end to end on the real API and a real SQLite
// store with the provider stubbed; staff and customer screens are driven through their handlers. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-limits-'));
const ORIGIN='https://limits.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-limits-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,platform_guardrails',ENGAGE_INTERNAL_SECRET:'l'.repeat(48)});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {admissionLimits,scanAdmission,SLOW_DOWN_LINE,DEFAULT_DAILY_LIMIT,DEFAULT_MINUTE_LIMIT,DEFAULT_CONVERSATION_LIMIT}=await import('../../server/shared/chat-admission.ts');
const {dailyThreshold,usageNotice,messageUsage,forgetSeenAlerts}=await import('../../server/shared/usage-limits.ts');
const {voiceLimits,voiceCallLimitMs,VOICE_BUSY_LINE}=await import('../../server/shared/voice-capacity.ts');
const timer=await import('../../server/shared/voice-timer.ts');
const liveText=await import('../../server/shared/live-text.ts');
const {REVIEWED_MIGRATIONS}=await import('../../server/runtime/dev-schema-review.mjs');
const {loadSource}=await import('./helpers/load-source.ts');
const {memoryService}=await import('./helpers/memory-service.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{liveText.closeLiveTextSessions();await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

const read=(file:string)=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms));
async function until(check:()=>any,ms=4000,what='condition'){const end=Date.now()+ms;for(;;){const value=await check();if(value)return value;if(Date.now()>end)assert.fail('Timed out waiting for '+what);await sleep(20);}}
const outbox=()=>{try{return readdirSync(join(dir,'outbox')).sort().map(name=>JSON.parse(readFileSync(join(dir,'outbox',name),'utf8')));}catch{return [];}};
async function post(name:string,body:any){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
async function workspace(extra:any={}){
 const ws=await store.entity('Workspace').create({business_name:'Lace and Light Bridal',owner_email:'owner-'+randomUUID().slice(0,6)+'@limits.example',status:'active',customer_state:'active',
  embed_key:'ek_limits_'+randomUUID().slice(0,12),onboarding:{status:'complete'},access_mode:'public',allowed_origins:[ORIGIN],access_version:'',
  assistant_behaviour:{goal:'answer_questions',opening:'Hello, welcome to Lace and Light.'},...extra});
 await store.entity('KnowledgeSource').create({workspace_id:ws.id,title:'Prices',approved:true,status:'ready',type:'text',content:'Lace and Light gowns start at £900. Veils start at £120.'});
 return ws;
}
// One visitor typing in the widget: every turn continues the same conversation.
function visitor(key:string){
 const session:any={conversationId:null,sessionToken:null},visitorId='v-'+randomUUID().slice(0,8);
 return {session,say:async(message:string)=>{const result=await post('chatWithAgent',{key,hostOrigin:ORIGIN,visitorId,message,turnId:randomUUID(),...session});
  if(result.data?.conversationId){session.conversationId=result.data.conversationId;session.sessionToken=result.data.sessionToken||session.sessionToken;}return result;}};
}
const alerts=async(workspaceId:string)=>store.entity('UsageAlert').filter({workspace_id:workspaceId});

test('one source of truth: the customer numbers are alert thresholds with the agreed defaults; only the visitor limit refuses',async()=>{
 assert.deepEqual([DEFAULT_DAILY_LIMIT,DEFAULT_MINUTE_LIMIT,DEFAULT_CONVERSATION_LIMIT],[500,20,60]);
 assert.deepEqual(admissionLimits({},{}),{minute:20,day:500,conversation:60,visitor:30,address:1000});
 const busy={id:'ws-scan'},service={entities:{Message:{filter:async()=>Array.from({length:900},()=>({created_date:new Date().toISOString()}))}}};
 const verdict:any=await scanAdmission(service,{})(busy,'v1');
 assert.equal(verdict.refused,null,'900 messages today (past the 500 allowance) and many this minute: still admitted');
 assert.equal(verdict.usage.minuteOver,true);
 // converseWithAgent no longer keeps its own copy of the limits.
 const converse=read('server/functions/converseWithAgent/entry.ts');
 assert.doesNotMatch(converse,/daily_message_limit|usage limit|>=40/);
 assert.doesNotMatch(read('server/functions/chatWithAgent/entry.ts'),/message_count\|\|0\)>=60|reached its current usage limit/);
});

test('typed chat past the daily allowance keeps answering, alerts at 80% and 100% once each, and emails the owner',async()=>{
 forgetSeenAlerts();
 const ws=await workspace({daily_message_limit:5});
 const v=visitor(ws.embed_key),before=outbox().length;
 const statuses=[];for(let i=0;i<7;i++){statuses.push((await v.say('What do your veils cost? '+i)).status);await sleep(30);}
 assert.deepEqual(statuses,[200,200,200,200,200,200,200],'nobody is stopped at or past the allowance');
 const rows=await until(async()=>{const r=(await alerts(ws.id)).filter((a:any)=>a.kind==='daily_messages');return r.length>=2&&r.every((a:any)=>a.status!=='sending')&&r;},5000,'two daily alerts');
 assert.deepEqual(rows.map((a:any)=>a.threshold).sort((a:number,b:number)=>a-b),[80,100],'one alert at 80% and one at 100%, not one per message');
 const mail=await until(()=>{const m=outbox().slice(before).filter((x:any)=>x.to===ws.owner_email);return m.length>=2&&m;},5000,'two alert emails');
 assert.match(mail.map((m:any)=>m.subject).join('|'),/80% of today’s visitor message allowance/);
 assert.match(mail.map((m:any)=>m.subject).join('|'),/100% of today’s visitor message allowance/);
 assert.match(mail[0].body,/keeps answering every visitor/);assert.doesNotMatch(mail.map((m:any)=>m.subject+m.body).join(' '),/—/);
 // The Command Centre figure for today.
 const usage=await messageUsage({entities:{UsageAlert:store.entity('UsageAlert')}},ws,{value:(await import('../../server/runtime/coordination.ts')).counterValue});
 assert.equal(usage.used,7);assert.equal(usage.allowance,5);assert.match(usage.notice,/more than the 5 a day in your plan\. It keeps answering every visitor/);
});

test('a long conversation is never stopped: it is flagged on the conversation and raised as an alert',async()=>{
 forgetSeenAlerts();
 const ws=await workspace({conversation_message_alert:10});
 const v=visitor(ws.embed_key);
 assert.equal((await v.say('Hello there')).status,200);
 await store.entity('Conversation').update(v.session.conversationId,{message_count:80});
 const reply=await v.say('Do you have veils?');
 assert.equal(reply.status,200,'past 60 (and past this customer’s 10) the visitor is still answered');
 const flagged=await until(async()=>(await store.entity('Conversation').get(v.session.conversationId)).length_alert_at,4000,'the conversation flag');
 assert.ok(flagged);
 const row=await until(async()=>(await alerts(ws.id)).find((a:any)=>a.kind==='conversation_length'),4000,'the long-conversation alert');
 assert.equal(row.threshold,10);assert.equal(row.conversation_id,v.session.conversationId);
});

test('a visitor sending faster than a person types is slowed politely with the enquiry form, never a bare 429',async()=>{
 forgetSeenAlerts();
 const ws=await workspace({visitor_minute_limit:5});
 const v=visitor(ws.embed_key);
 const results=[];for(let i=0;i<6;i++)results.push(await v.say('Question number '+i+' about gowns'));
 assert.deepEqual(results.map(r=>r.status),[200,200,200,200,200,429]);
 const slowed=results[5].data;
 assert.equal(slowed.error,SLOW_DOWN_LINE);assert.equal(slowed.rateLimited,true);assert.equal(slowed.offerEnquiry,true);
 assert.match(SLOW_DOWN_LINE,/leave your details/);assert.doesNotMatch(SLOW_DOWN_LINE,/—|429|limit/i);
 assert.ok(await until(async()=>(await alerts(ws.id)).find((a:any)=>a.kind==='visitor_abuse'),4000,'the abuse alert'));
 // Another visitor of the same customer is unaffected.
 assert.equal((await visitor(ws.embed_key).say('Do you sell veils?')).status,200);
 // The widget turns the refusal into a chat message and opens the enquiry form.
 const widget=read('src/components/widget/WidgetChat.jsx');
 assert.match(widget,/rateLimited\) \{ setMessages\(prev=>\[\.\.\.prev,\{role:'agent',content:err\.response\.data\.error\}\]\); if\(err\.response\.data\.offerEnquiry\)setDetailsOffer\(true\)/);
 assert.match(widget,/leave your details<\/button>/);
});

test('voice capacity: raised defaults from the environment, an indexed lease lookup, and typed chat when full',()=>{
 assert.deepEqual(voiceLimits({},{}),{platform:1000,tenant:0,tenantAlert:800,platformAlert:700},'no per-customer cap; platform = measured capacity of one process');
 assert.deepEqual(voiceLimits({live_voice_session_limit:2},{}).tenant,0,'the old per-customer field no longer caps anybody');
 assert.equal(voiceLimits({},{ENGAGE_VOICE_PER_PROCESS:'1000',ENGAGE_SERVING_PROCESSES:'3'}).platform,3000,'capacity times processes');
 assert.deepEqual(voiceLimits({voice_hard_cap:25,voice_alert_calls:20},{LIVE_VOICE_MAX_SESSIONS:'400'}),{platform:400,tenant:25,tenantAlert:20,platformAlert:280});
 assert.equal(voiceLimits({},{LIVE_VOICE_MAX_SESSIONS:'99999',ENGAGE_VOICE_PLATFORM_CEILING:'5000'}).platform,5000,'bounded by the ceiling');
 assert.match(VOICE_BUSY_LINE,/Type your question here and I will answer straight away/);
 const migration=REVIEWED_MIGRATIONS.find((m:any)=>m.file==='database/024-voice-capacity.sql');
 assert.deepEqual({indexOn:migration?.indexOn,indexes:migration?.indexes},{indexOn:['ProcessLease'],indexes:['IX_ProcessLease_name']});
 const sql=read('database/024-voice-capacity.sql');
 assert.match(sql,/ADD \[idx_name\] AS CONVERT\(nvarchar\(254\), JSON_VALUE\(\[data\], '\$\.name'\)\) PERSISTED/);
 assert.match(read('server/runtime/live-voice.ts'),/\[idx_name\] LIKE CONVERT\(nvarchar\(254\),@p0\)/,'voice admission seeks the index when it is installed');
 assert.match(read('.env.example'),/LIVE_VOICE_MAX_SESSIONS=[\s\S]*ENGAGE_VOICE_CALL_MINUTES=/,'documented for operators');
 const hook=read('src/components/widget/useLiveVoiceConversation.js');
 assert.match(hook,/voiceBusy&&latest\.current\.onVoiceBusy/,'a full voice capacity becomes a chat message, and the voice button stays usable');
});

test('voice call length: per customer (default 20 minutes), warned two minutes before, and the browser agrees with the server',()=>{
 assert.equal(voiceCallLimitMs({},{}),20*60_000);
 assert.equal(voiceCallLimitMs({voice_call_minutes:45},{}),45*60_000);
 assert.equal(voiceCallLimitMs({voice_call_minutes:1},{}),5*60_000);assert.equal(voiceCallLimitMs({voice_call_minutes:500},{}),120*60_000);
 assert.equal(voiceCallLimitMs({},{ENGAGE_VOICE_CALL_MINUTES:'30'}),30*60_000);
 assert.deepEqual(timer.voiceTimerPlan(20*60_000),{warnAt:18*60_000,endAt:20*60_000,closeAt:20*60_000+15_000,clientMs:20*60_000+30_000});
 const fired:string[]=[],set:any[]=[];
 const cancel=timer.startVoiceTimers(10*60_000,{warn:()=>fired.push('warn'),end:()=>fired.push('end'),close:()=>fired.push('close'),setTimer:(run:any,ms:number)=>{set.push(ms);return {run,ms};},clearTimer:()=>{}});
 assert.deepEqual(set,[8*60_000,10*60_000,10*60_000+15_000]);for(const t of cancel.timers)t.run();assert.deepEqual(fired,['warn','end','close']);
 // The browser's copy (src/lib/voiceLimits.js) matches the server's wording and margin.
 const client=read('src/lib/voiceLimits.js');
 assert.ok(client.includes(timer.VOICE_TIME_UP_TEXT),'the same end-of-call wording');
 assert.match(client,new RegExp('CLIENT_MARGIN_MS='+timer.CLIENT_MARGIN_MS.toString().replace(/(\d)(?=(\d{3})+$)/g,'$1_')));
 assert.match(client,/DEFAULT_CALL_MS=20\*60_000/);
 const live=read('src/lib/liveVoice.js');
 assert.doesNotMatch(live,/300000|900000|<=900000/,'no five or fifteen minute client timer is left');
 assert.match(live,/limitTimer=setTimeout\(endForTime,duration\+CLIENT_MARGIN_MS\)/,'the browser ends after the server, never before');
 assert.match(live,/data\.notice&&data\.notice\.id!==noticeSeen/,'the warning and the end are shown on screen');
 assert.doesNotMatch(read('src/components/widget/useVoiceConversation.js'),/300000|five minutes/);
 assert.match(timer.VOICE_WARNING_TEXT,/two minutes left[\s\S]*take your details[\s\S]*typed chat/);
 assert.match(timer.VOICE_TIME_UP_INSTRUCTIONS,/conversation is saved[\s\S]*typed chat[\s\S]*leave their details/);
 for(const text of [timer.VOICE_WARNING_TEXT,timer.VOICE_TIME_UP_TEXT,VOICE_BUSY_LINE,SLOW_DOWN_LINE])assert.doesNotMatch(text,/—/);
});

test('Live text connections are capped per customer and per visitor without refusing a genuine visitor',async()=>{
 liveText.closeLiveTextSessions();
 const opened:any[]=[];
 const open=async()=>{const s:any={closed:false,send:()=>{},nextDone:async()=>({response:{status:'completed',output:[]}}),close(){s.closed=true;}};opened.push(s);return s;};
 const turn=(conversationId:string,visitorKey:string,now:number)=>liveText.liveTextTurn({conversationId,apiKey:'k',instructions:'i',userText:'hi',tools:async()=>({}),open,now:()=>now,workspaceId:'ws-cap',visitorKey}).catch(()=>null);
 const caps=liveText.liveTextCaps({});assert.deepEqual(caps,{customer:0,visitor:2,alert:4000});
 const t=Date.now();
 await turn('c1','visitor-a',t);await turn('c2','visitor-a',t+1);await turn('c3','visitor-a',t+2);
 assert.equal(liveText.openLiveSessionsFor('ws-cap'),2,'a visitor keeps at most two open connections');
 assert.equal(opened[0].closed,true,'the least recently used idle one was closed (its conversation reopens with its history)');
 liveText.closeLiveTextSessions();
});

test('staff set the thresholds, abuse limit and voice settings per customer (audited), and see today’s flags; customers see usage',async()=>{
 const {service}=memoryService({Workspace:[{id:'ws-s',business_name:'Synthetic Bridal',owner_email:'owner@synthetic.example',capabilities:[]}],
  UsageAlert:[{id:'a1',workspace_id:'ws-s',cycle:new Date().toISOString().slice(0,10),kind:'daily_messages',threshold:80,status:'sent'},{id:'a2',workspace_id:'ws-s',cycle:new Date().toISOString().slice(0,10),kind:'conversation_length',threshold:60,status:'recorded'},{id:'a3',workspace_id:'ws-s',cycle:'2020-01-01',kind:'replies',threshold:80}]});
 const audits:any[]=[];
 const staff=(await loadSource('server/functions/manageStaffControls/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>({email:'staff@detent.example',role:'admin'})},
  '../../shared/staff-governance.ts':{auditStaff:async(_s:any,_u:any,event:any)=>{audits.push(event);},changedFields:(before:any,after:any,keys:string[])=>({changed:keys,before:Object.fromEntries(keys.map(k=>[k,before?.[k]])),after:Object.fromEntries(keys.map(k=>[k,after[k]]))})}})).default;
 const call=async(handler:any,body:any)=>{const r=await handler(new Request('https://engage.example.invalid/api/functions/x',{method:'POST',body:JSON.stringify(body)}));return {status:r.status,data:await r.json()};};
 let result=await call(staff,{action:'save',workspaceId:'ws-s',values:{daily_message_limit:2000,conversation_message_alert:150,visitor_minute_limit:2,voice_call_minutes:30,voice_hard_cap:0,voice_alert_calls:900}});
 assert.equal(result.status,200,JSON.stringify(result.data));
 const ws=await service.entities.Workspace.get('ws-s');
 assert.deepEqual([ws.daily_message_limit,ws.conversation_message_alert,ws.visitor_minute_limit,ws.voice_call_minutes,ws.voice_hard_cap,ws.voice_alert_calls],[2000,150,5,30,0,900],'values are kept within bounds (one visitor at least 5 a minute)');
 assert.equal(audits.at(-1).action,'customer.staff_controls_saved');assert.ok(audits.at(-1).after.voice_call_minutes===30);
 assert.equal(result.data.settings.voice_call_minutes,30);assert.equal(result.data.settings.visitor_minute_limit,5);
 result=await call(staff,{action:'usageFlags'});
 assert.deepEqual(result.data.flags,[{workspace_id:'ws-s',kinds:['daily_messages','conversation_length'],daily:80,business_name:'Synthetic Bridal'}],'only today’s message alerts are flagged');
 const customer=(await loadSource('server/functions/manageUsageLimits/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>({email:'owner@synthetic.example',role:'user'})},
  '../../shared/access.ts':{authorizeWorkspace:async(_c:any,_u:any,id:string)=>id==='ws-s'?{workspace:await service.entities.Workspace.get('ws-s')}:{error:'Forbidden',status:403}}})).default;
 const status=await customer(new Request('https://engage.example.invalid/api/functions/manageUsageLimits',{method:'POST',body:JSON.stringify({action:'status',workspaceId:'ws-s'})}),{value:async(_scope:string,key:string)=>key==='ws-s#0'?1700:0});
 const body=await status.json();
 assert.equal(body.usage.used,1700);assert.equal(body.usage.allowance,2000);assert.equal(body.usage.percent,85);
 assert.match(body.usage.notice,/1,700 of the 2,000 visitor messages a day in your plan\. It keeps answering every visitor/);
 assert.match(body.usage.notice,/unusually long/);assert.equal(body.voice.callMinutes,30);
 assert.equal((await customer(new Request('https://e.invalid/',{method:'POST',body:JSON.stringify({workspaceId:'other'})}),{value:async()=>0})).status,403);
 // Thresholds and wording.
 assert.deepEqual([dailyThreshold(399,500),dailyThreshold(400,500),dailyThreshold(500,500),dailyThreshold(900,500)],[0,80,100,100]);
 assert.equal(usageNotice({used:10,allowance:500,alerts:[]}),'');
 assert.match(read('src/components/admin/StaffControlsPanel.jsx'),/An alert, not a stop/);
 assert.match(read('src/components/billing/MessageUsageCard.jsx'),/It is an alert, not a stop/);
});

test('help explains allowances, alerts, the abuse limit, voice call length and busy voice, and nothing promises a hard stop',()=>{
 const raw=read('server/content/engage-help.json');
 assert.ok(raw.includes('\r\n'),'the help file keeps its Windows line endings');
 const arts=JSON.parse(raw),by=Object.fromEntries(arts.map((a:any)=>[a.key,a]));
 assert.match(by['message-limits'].body,/alerts, not limits[\s\S]*80% and again at 100%[\s\S]*keeps answering every visitor past 100%[\s\S]*30 messages a minute[\s\S]*1,000[\s\S]*leave their details/);
 assert.doesNotMatch(by['message-limits'].body,/When a limit is reached|protect it from runaway use/);
 assert.match(by['voice-call-length'].body,/20 minutes[\s\S]*Two minutes before the end[\s\S]*kept[\s\S]*1,000 voice calls and 5,000 typed conversations[\s\S]*does not cap[\s\S]*typed chat/);
 assert.match(by['voice-natural'].body,/up to 20 minutes/);assert.doesNotMatch(by['voice-natural'].body,/15-minute limit/);
 assert.doesNotMatch(by['bridal-speech-engine'].body,/fifteen minutes/);
 assert.match(by['staff-controls'].body,/no number here stops a paying customer's genuine visitors/);
 assert.match(by['customer-dashboard'].body,/Visitor messages today/);
 const all=arts.map((a:any)=>a.title+' '+a.body).join('\n');
 assert.doesNotMatch(all,/—/);
 assert.doesNotMatch(all,/reached its (?:current )?usage limit|message limit\. Start a new conversation|15-minute limit|session limit/i);
});

test('a full platform is logged, flagged under Usage alerts today and emailed once a day to platform owners',async()=>{
 forgetSeenAlerts();
 const {platformVoiceFull,messageAlertFlags}=await import('../../server/shared/usage-limits.ts');
 const {service}=memoryService({AuthAccount:[{id:'o1',email:'owner@detent.example',role:'admin'},{id:'o2',email:'admin@detent.example',role:'admin',staff_role:'administrator'},{id:'u1',email:'shop@customer.example',role:'user'}]});
 const sent:any[]=[],logged:string[]=[],warn=console.warn;console.warn=(line:string)=>{logged.push(String(line));};
 try{
  assert.equal(await platformVoiceFull({service,limit:250,open:250,send:async(m:any)=>{sent.push(m);}}),true);
  assert.equal(await platformVoiceFull({service,limit:250,open:250,send:async(m:any)=>{sent.push(m);}}),false,'once a day');
 }finally{console.warn=warn;}
 assert.equal(logged.filter(line=>line.includes('voice_platform_capacity_full')).length,2,'every refusal is logged');
 assert.deepEqual(sent.map(m=>m.to),['owner@detent.example'],'platform owners only, one email');
 assert.match(sent[0].body,/All 250 voice lines[\s\S]*LIVE_VOICE_MAX_SESSIONS/);assert.doesNotMatch(sent[0].subject+sent[0].body,/—/);
 assert.deepEqual((await messageAlertFlags(service)).map((f:any)=>[f.workspace_id,f.kinds]),[['platform',['voice_platform_capacity']]]);
 assert.match(read('server/runtime/live-voice.ts'),/reason==='platform_limit'\)reportPlatformFull/);
 // A daily count of voice starts no longer stops a busy customer's visitors (found by the load test).
 assert.doesNotMatch(read('server/functions/manageLiveVoice/entry.ts'),/reserveVoiceUse|Voice usage limit reached/);
});

test('per-customer voice is alert-only by default; the platform cap is measured capacity times processes, alerted at 70%',async()=>{
 const {voiceAdmissionCounts}=await import('../../server/shared/voice-capacity.ts');
 const a=voiceAdmissionCounts(999,999,{id:'big'},{});
 assert.equal(a.ok,true,'a customer with 999 calls open is never refused by our own cap');assert.equal(a.alerts.customer,true);assert.equal(a.alerts.platform,true);
 assert.equal(voiceAdmissionCounts(1000,10,{id:'x'},{}).reason,'platform_limit','only the measured platform capacity refuses');
 assert.equal(voiceAdmissionCounts(1000,10,{id:'x'},{ENGAGE_SERVING_PROCESSES:'2'}).ok,true,'a second process doubles it');
 assert.equal(voiceAdmissionCounts(5,5,{id:'x',voice_hard_cap:5},{}).reason,'customer_limit','an opt-in staff cap still works');
 assert.deepEqual(voiceAdmissionCounts(10,10,{id:'x'},{}).alerts,{customer:false,platform:false});
 const {voiceCapacityAlerts,forgetSeenAlerts:forget}=await import('../../server/shared/usage-limits.ts');forget();
 const {service}=memoryService({});const warn=console.warn;console.warn=()=>{};
 try{assert.deepEqual(await voiceCapacityAlerts({service,workspace:{id:'big'},admission:a}),['voice_calls','voice_platform_alert']);
  assert.deepEqual(await voiceCapacityAlerts({service,workspace:{id:'big'},admission:a}),[],'once a day each');}finally{console.warn=warn;}
 // A provider rate limit or outage at call start offers typed chat (503 voiceBusy), like a full platform.
 assert.match(read('server/functions/manageLiveVoice/entry.ts'),/Live voice is unavailable\/[\s\S]*providerUnavailable:true/);
 assert.match(read('scripts/load/capacity-mixed.ts'),/--fail/);
 // Two voice callers behind one address (about 240 status polls a minute each) are not cut off by the general API limit.
 assert.match(read('server/app.ts'),/req\.path==='\/functions\/manageLiveVoice'\?next\(\)/);assert.match(read('server/app.ts'),/ENGAGE_API_ADDRESS_LIMIT\)\)\|\|3000/);
});

test('a dead process stops holding voice capacity within 15 seconds; an older process without a liveness lease still counts while fresh',async()=>{
 const coord=await import('../../server/runtime/coordination.ts');
 const {voiceLeaseCounts,VOICE_LEASE,PROCESS_LEASE}=await import('../../server/runtime/live-voice.ts');
 const ws='ws-liveness-'+randomUUID().slice(0,6),now=Date.now();
 const call=(owner:string,id:string)=>coord.leaseAcquire(VOICE_LEASE+id,{owner,ttlMs:45_000,meta:{workspace_id:ws},now});
 await coord.leaseAcquire(PROCESS_LEASE+'alive-proc',{owner:'alive-proc',ttlMs:15_000,now});
 await coord.leaseAcquire(PROCESS_LEASE+'dead-proc',{owner:'dead-proc',ttlMs:15_000,now:now-20_000});// last renewed 20 s ago: expired
 await call('alive-proc','a1');await call('alive-proc','a2');await call('dead-proc','d1');await call('legacy-proc','l1');
 const counts=await voiceLeaseCounts(ws,now);
 assert.equal(counts.tenant,3,'live process calls (2) and the freshly renewed legacy call (1) count; the dead process call does not');
 assert.equal((await voiceLeaseCounts(ws,now+25_000)).tenant,0,'25 s later with no renewals: the process liveness lease has expired and the legacy call is stale, so nothing counts');
});

test('the API exits with code 1 and says why when its port is already in use (it used to exit 0 silently)',async()=>{
 const {spawn}=await import('node:child_process');
 const port=(server.address() as any).port;// this test's own server holds the port
 const child=spawn(process.execPath,['--import','tsx','server/index.ts'],{env:{...process.env,PORT:String(port),HOST:'127.0.0.1',ENGAGE_ROLE:'web'},stdio:['ignore','pipe','pipe']});
 let output='';child.stdout.on('data',(d:any)=>{output+=d;});child.stderr.on('data',(d:any)=>{output+=d;});
 const code=await new Promise<number|null>(resolve=>{const timer=setTimeout(()=>{child.kill('SIGKILL');resolve(null);},60_000);child.on('exit',(c:any)=>{clearTimeout(timer);resolve(c);});});
 assert.equal(code,1,'a listen failure is a failed start');
 assert.match(output,/"event":"api_listen_failed"[\s\S]*EADDRINUSE/);
 assert.doesNotMatch(output,/listening on/,'it never claims to be listening');
});

test('typed turns through converseWithAgent (spoken forms on) get the shared abuse limit and usage counting too',async()=>{
 forgetSeenAlerts();
 const ws=await workspace({visitor_minute_limit:5});
 const session:any={},visitorId='vc-'+randomUUID().slice(0,8);
 const say=async(message:string)=>{const r=await post('converseWithAgent',{key:ws.embed_key,hostOrigin:ORIGIN,visitorId,message,turnId:randomUUID(),inputMode:'text',...session});if(r.data?.conversationId){session.conversationId=r.data.conversationId;session.sessionToken=r.data.sessionToken||session.sessionToken;}return r;};
 const statuses=[];for(let i=0;i<6;i++)statuses.push((await say('Question number '+i+' about veils')).status);
 assert.deepEqual(statuses,[200,200,200,200,200,429],'the per-visitor limit applies on this path (it fell back to a scan that never refused)');
 const usage=await messageUsage({entities:{UsageAlert:store.entity('UsageAlert')}},ws,{value:(await import('../../server/runtime/coordination.ts')).counterValue});
 assert.equal(usage.used,5,'admitted messages are counted in the shared daily usage');
});

test('SQL Server: usage counters run outside the turn transaction on their own pool, and voice capacity is counted linearly',async()=>{
 // Measured on SQL Server 2022: counters held inside the turn transaction gave 2,144 s of update-lock waits and 197
 // deadlocks in a 250-visitor burst; on the main pool they deadlocked the pool itself (a turn holding a connection
 // waiting for a second one). The correlated liveness lookup took 10 s per voice count at 1,000 calls.
 const storeSource=readFileSync(new URL('../../server/runtime/store.ts',import.meta.url),'utf8');
 assert.match(storeSource,/context\?\.transaction\|\|\(context\?\.side\?await sideDatabase\(\):await database\(\)\)/,'a side statement never takes a main-pool connection');
 assert.match(storeSource,/SQL_COUNTER_POOL_MAX/);
 const appSource=readFileSync(new URL('../../server/app.ts',import.meta.url),'utf8');
 for(const name of ['counterHit','counterRelease','counterValue'])assert.match(appSource,new RegExp('outsideTransaction\\(\\(\\)=>'+name+'\\('),name+' runs outside the turn transaction');
 // On SQLite (one connection) the work runs unchanged, inside a transaction too.
 assert.equal(await store.atomic('limits-side',()=>store.outsideTransaction(async()=>'ran')),'ran');
 const voiceSource=readFileSync(new URL('../../server/runtime/live-voice.ts',import.meta.url),'utf8');
 const counts=voiceSource.slice(voiceSource.indexOf('export async function voiceLeaseCounts'),voiceSource.indexOf('export async function activeVoiceLeases'));
 assert.doesNotMatch(counts,/EXISTS \(SELECT/,'no correlated lookup per call lease');
});

test('a threshold crossed by many turns at once takes the alert lock once per process, not once per turn',async()=>{
 // Measured on SQL Server (4 processes, 400 visitors at once): every turn in flight queued on the alert lock holding a
 // database connection, and replies stalled at p95 9 to 12 s.
 const {raiseAlert}=await import('../../server/shared/usage-limits.ts');
 forgetSeenAlerts();
 let locks=0;const rows:any[]=[];
 const lock=async(_key:string,work:any)=>{locks++;await new Promise(r=>setTimeout(r,30));return work();};
 const service={entities:{UsageAlert:{filter:async(q:any)=>rows.filter(r=>r.workspace_id===q.workspace_id&&r.threshold===q.threshold),create:async(row:any)=>{rows.push(row);return row;}}}};
 const workspace={id:'ws-single-flight'};
 const results=await Promise.all(Array.from({length:50},()=>raiseAlert(service,workspace,{kind:'daily_messages',threshold:80,lock})));
 assert.equal(locks,1,'one attempt, not fifty');
 assert.equal(results.filter(Boolean).length,1,'one turn records the alert (and sends its email); the rest see it handled');
 assert.equal(rows.length,1);
 assert.equal(await raiseAlert(service,workspace,{kind:'daily_messages',threshold:80,lock}),null,'later turns do not take the lock');
 assert.equal(locks,1);
 // A failed attempt is retried by a later turn.
 forgetSeenAlerts();
 const failing=async()=>{throw new Error('database unavailable');};
 await assert.rejects(raiseAlert(service,{id:'ws-retry'},{kind:'daily_messages',threshold:100,lock:failing}));
 assert.ok(await raiseAlert(service,{id:'ws-retry'},{kind:'daily_messages',threshold:100,lock}),'retried after a failure');
});

test('RC2.1: spoken turns are counted on the shared usage counters with no abuse limit, so a voice turn is never refused',async()=>{
 const {counterUsageOnly,counterAdmission}=await import('../../server/shared/chat-admission.ts');
 const counts=new Map<string,number>(),released:string[]=[];
 const counter={hit:async(scope:string,key:string,{limit}:{windowMs:number,limit:number})=>{const k=scope+'|'+key,n=(counts.get(k)||0)+1;if(n>limit)return {allowed:false};counts.set(k,n);return {allowed:true};},
  release:async(scope:string,key:string)=>{released.push(scope);counts.set(scope+'|'+key,(counts.get(scope+'|'+key)||1)-1);},
  value:async(scope:string,key:string)=>counts.get(scope+'|'+key)||0};
 const ws={id:'ws-spoken',visitor_minute_limit:5,daily_message_limit:1000,minute_message_limit:8};
 const spoken=counterUsageOnly(counter,{});
 const verdicts=[];for(let i=0;i<40;i++)verdicts.push(await spoken(ws,'same-caller'));
 assert.ok(verdicts.every(v=>v.refused===null),'40 spoken turns in a minute from one caller: none refused (the typed abuse limit is 5 here)');
 assert.ok(![...counts.keys()].some(k=>k.startsWith('chat-visitor')||k.startsWith('chat-address')),'no abuse counter is touched on the voice path');
 const day=[...counts].filter(([k])=>k.startsWith('chat-day|')).reduce((n,[,c])=>n+c,0);
 assert.equal(day,40,'each spoken turn is one message on the same daily counter typed chat uses');
 assert.equal(verdicts.at(-1).usage.minuteOver,true,'a busy minute of speech raises the busy-minute alert');
 await verdicts[0].release();assert.ok(released.includes('chat-day'),'release gives the hit back, as for typed chat');
 // Typed chat keeps its abuse limit and counts on the same counters.
 const typed=counterAdmission(counter,{});
 const results=[];for(let i=0;i<6;i++)results.push((await typed(ws,'typist')).refused);
 assert.deepEqual(results,[null,null,null,null,null,'visitor']);
 const voice=read('server/runtime/live-voice.ts');
 assert.match(voice,/void countSpokenTurn\(\)/,'Live engine: each saved spoken turn is counted, never awaited');
 assert.match(voice,/admission:dependencies\.usageAdmission\|\|spokenTurnUsage/,'pipeline voice: turns use the usage-only counter, not the typed abuse limit');
 for(const name of ['counterHit','counterRelease','counterValue'])assert.match(voice,new RegExp('outsideTransaction\\(\\(\\)=>'+name+'\\('),name+' runs outside the turn transaction');
});
