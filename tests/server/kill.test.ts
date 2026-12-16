// Spec v3.2 C1: kill switch. Three switches (customer, Detent per customer, Detent whole platform); any one turns the
// assistant off. These tests run the real API on SQLite for the visitor side and the real switch function, store and
// staff audit log for the console side. The browser acceptance test is tests/kill-switch-browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import http from 'node:http';
import {loadSource} from './helpers/load-source.ts';

const dir=mkdtempSync(join(tmpdir(),'engage-kill-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_INTERNAL_SECRET:'k'.repeat(48)});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const kill=await import('../../server/shared/kill-switch.ts');const killAdmin=await import('../../server/shared/kill-switch-admin.ts');
const {verifyStaffAudit}=await import('../../server/shared/staff-audit.ts');
const {endVoiceCalls,sweepSwitchedOffVoice}=await import('../../server/runtime/live-voice.ts');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
const service={entities:store.entities()};
let serial=0;
async function customer(extra:any={}){
 serial++;
 return store.entity('Workspace').create({business_name:'Kill switch customer '+serial,owner_email:'owner'+serial+'@example.invalid',admin_emails:['admin'+serial+'@example.invalid'],member_emails:['member'+serial+'@example.invalid'],
  embed_key:'kb_killswitch'+String(serial).padStart(8,'0'),status:'active',customer_state:'active',access_mode:'public',allowed_origins:['https://shop.example.invalid'],...extra});
}
async function start(){const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);return 'http://127.0.0.1:'+(server.address() as any).port;}
async function setPlatform(on:boolean){await killAdmin.setPlatformSwitch(service,{actor:'super@detent.invalid',on,confirm:true});}
// Read in the product's order (auditOrder: event time, strictly increasing since v0.7, ties in chain order). Listing by
// created_date alone left two switch changes in the same millisecond in random order, so C1 failed now and then.
const audits=async()=>(await import('../../server/shared/staff-audit.ts')).auditOrder(await store.entity('StaffAuditEvent').list('created_date',1000),{asc:true});

// The console function, with the real store and audit log; only the signed-in user is supplied by the test.
let user:any=null;const swept:number[]=[];
const manage=(await loadSource('server/functions/manageAssistantSwitch/entry.ts',{
 '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
 '../../shared/pilot.ts':{requestUser:async()=>user},
 '../../runtime/live-voice.ts':{sweepSwitchedOffVoice:async()=>{swept.push(Date.now());return 0;}},
})).default;
const call=async(body:any)=>{const response=await manage(new Request('https://engage.example.invalid/api/functions/manageAssistantSwitch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:response.status,data:await response.json()};};

test('C1 any one of the three switches turns the assistant off, in the order a visitor is affected',()=>{
 const on={status:'active',customer_state:'active'},platformOn={on:true},platformOff={on:false};
 assert.equal(kill.offReason(on,platformOn),null);
 assert.equal(kill.offReason({...on,assistant_on_website:false},platformOn),'customer');
 assert.equal(kill.offReason({...on,status:'paused'},platformOn),'detent');
 assert.equal(kill.offReason(on,platformOff),'platform');
 assert.equal(kill.offReason({...on,status:'paused',assistant_on_website:false},platformOff),'platform');
 assert.equal(kill.offReason({...on,customer_state:'suspended',status:'paused'},platformOn),'account','suspend keeps the assistant off');
 assert.equal(kill.offReason({...on,customer_state:'archived',status:'paused'},platformOn),'account','archive keeps the assistant off');
 assert.equal(kill.offReason({...on,status:'paused',onboarding:{status:'draft'}},platformOn),'account','unfinished onboarding is off');
 assert.equal(kill.offReason(null,platformOn),'missing');
 assert.ok(kill.WIDGET_CONFIG_MAX_AGE_S*1000+kill.EMBED_RECHECK_MS<=60_000,'a change reaches the website within 60 seconds');
});

test('C1 the customer switch: owners and customer admins, one confirmation to turn off, immediate on, audited',async()=>{
 const ws=await customer();const before=(await audits()).length;
 user={role:'user',email:'member'+serial+'@example.invalid'};
 assert.equal((await call({action:'setCustomer',workspaceId:ws.id,on:false,confirm:true})).status,403,'a team member who is not an admin cannot switch it');
 user={role:'user',email:'admin'+serial+'@example.invalid'};
 let r=await call({action:'setCustomer',workspaceId:ws.id,on:false});
 assert.equal(r.status,400);assert.match(r.data.error,/Confirm/);assert.equal((await store.entity('Workspace').get(ws.id)).assistant_on_website,undefined,'nothing changes without the confirmation');
 r=await call({action:'setCustomer',workspaceId:ws.id,on:false,confirm:true,reason:'  Closed for   the holidays '});
 assert.equal(r.status,200);assert.equal(r.data.switches.on,false);assert.equal(r.data.switches.reason,'customer');assert.equal(r.data.switches.switchedOffByDetent,false);
 const saved=await store.entity('Workspace').get(ws.id);
 assert.equal(saved.assistant_on_website,false);assert.equal(saved.status,'active','the Detent switch is untouched');assert.equal(saved.assistant_switch_changed_by,'admin'+serial+'@example.invalid');
 assert.equal(swept.length>0,true,'calls in progress are ended at once');
 r=await call({action:'setCustomer',workspaceId:ws.id,on:true});
 assert.equal(r.status,200,'turning on needs no confirmation');assert.equal(r.data.switches.on,true);
 const events=(await audits()).slice(before);
 assert.deepEqual(events.map((e:any)=>e.action),['kill_switch.customer.off','kill_switch.customer.on']);
 assert.equal(events[0].actor,'admin'+serial+'@example.invalid');assert.equal(events[0].reason,'Closed for the holidays');assert.equal(events[0].workspace_id,ws.id);assert.ok(events[0].at);
 assert.deepEqual(JSON.parse(events[0].detail),{before:{on:true},after:{on:false}});
 assert.equal(verifyStaffAudit(await audits()).ok,true,'the audit chain is intact');
 user={role:'user',email:'owner'+serial+'@example.invalid'};
 assert.equal((await call({action:'setCustomer',workspaceId:ws.id,on:false,confirm:true})).status,200,'the owner can switch it too');
});

test('C1 Detent per-customer switch replaces Pause assistant; the customer cannot override it and sees who switched it off',async()=>{
 const ws=await customer();
 user={role:'user',email:'owner'+serial+'@example.invalid'};
 assert.equal((await call({action:'setDetent',workspaceId:ws.id,on:false,confirm:true})).status,403,'customers cannot use the Detent switch');
 user={role:'admin',email:'staff@detent.invalid'};
 let r=await call({action:'setDetent',workspaceId:ws.id,on:false});assert.equal(r.status,400,'staff confirm once too');
 r=await call({action:'setDetent',workspaceId:ws.id,on:false,confirm:true,reason:'Unpaid invoice'});
 assert.equal(r.status,200);assert.equal((await store.entity('Workspace').get(ws.id)).status,'paused','the switch is the workspace status used by Pause assistant before');
 assert.equal(r.data.switches.detent.changed_by,'staff@detent.invalid');
 user={role:'user',email:'owner'+serial+'@example.invalid'};
 r=await call({action:'get',workspaceId:ws.id});
 assert.equal(r.data.switches.on,false);assert.equal(r.data.switches.switchedOffByDetent,true);assert.match(r.data.switches.contact,/Detent/);
 assert.equal(r.data.switches.detent.changed_by,undefined,'customers do not see the staff member or reason');assert.equal(r.data.switches.detent.reason,undefined);
 // The customer turns their own switch off, then cannot turn it back on while Detent has it off.
 assert.equal((await call({action:'setCustomer',workspaceId:ws.id,on:false,confirm:true})).status,200);
 r=await call({action:'setCustomer',workspaceId:ws.id,on:true});
 assert.equal(r.status,409);assert.match(r.data.error,/^Switched off by Detent\. /);
 assert.equal((await store.entity('Workspace').get(ws.id)).assistant_on_website,false);
 // Detent sees both switches and can override both.
 user={role:'admin',email:'staff@detent.invalid'};
 r=await call({action:'get',workspaceId:ws.id});assert.equal(r.data.switches.customer.on,false);assert.equal(r.data.switches.detent.on,false);
 assert.equal((await call({action:'setDetent',workspaceId:ws.id,on:true})).status,200);
 r=await call({action:'setCustomer',workspaceId:ws.id,on:true});assert.equal(r.status,200);assert.equal(r.data.switches.on,true);
 const events=(await audits()).filter((e:any)=>e.workspace_id===ws.id).map((e:any)=>e.action);
 assert.deepEqual(events,['kill_switch.detent.off','kill_switch.customer.off','kill_switch.detent.on','kill_switch.customer.on']);
});

test('C1 suspend, reactivate, archive and restore still work with the Detent switch',async()=>{
 const ws=await customer();user={role:'admin',staff_role:'owner',email:'staff@detent.invalid'};
 const manageCustomer=(await loadSource('server/functions/manageCustomer/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service,auth:{me:async()=>user}})},
  '../../shared/pilot.ts':{requestUser:async()=>user,randomSecret:()=>'r'.repeat(64)},
 })).default;
 const lifecycle=async(body:any)=>(await manageCustomer(new Request('https://engage.example.invalid/api/functions/manageCustomer',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:ws.id,...body})}))).status;
 await call({action:'setDetent',workspaceId:ws.id,on:false,confirm:true});
 assert.equal(await lifecycle({action:'suspend',reason:'Unpaid invoice'}),200);
 let r=await call({action:'setDetent',workspaceId:ws.id,on:true});assert.equal(r.status,409,'a suspended customer is reactivated first');
 assert.equal(await lifecycle({action:'reactivate'}),200);
 assert.equal((await store.entity('Workspace').get(ws.id)).status,'paused','reactivation keeps the Detent switch where it was');
 r=await call({action:'setDetent',workspaceId:ws.id,on:true});assert.equal(r.status,200);
 assert.equal(await lifecycle({action:'suspend',reason:'Unpaid invoice'}),200);assert.equal(await lifecycle({action:'reactivate'}),200);
 assert.equal((await store.entity('Workspace').get(ws.id)).status,'active','and a live assistant comes back live');
 assert.equal(await lifecycle({action:'archive',confirmName:ws.business_name}),200);
 assert.equal(kill.offReason(await store.entity('Workspace').get(ws.id),{on:true}),'account');
});

// Decision 08/12/2026: the whole-platform switch is for platform owners only (an explicit owner or a configured
// ENGAGE_PLATFORM_OWNERS email). This test said "super admins only" and passed with any administrator; the requirement
// is owner-only, so the owner here is explicit and an administrator is refused in both directions.
test('C1 whole-platform switch: platform owners only, overrides every customer, audited; administrators are refused and recorded',async()=>{
 const ws=await customer();
 user={role:'user',email:'owner'+serial+'@example.invalid'};
 assert.equal((await call({action:'setPlatform',on:false,confirm:true})).status,403);
 user={role:'admin',staff_role:'administrator',email:'admin@detent.invalid'};
 let refused=await call({action:'setPlatform',on:false,confirm:true,reason:'Trying as administrator'});
 assert.equal(refused.status,403);assert.match(refused.data.error,/Only a platform owner/);
 assert.equal((await call({action:'platform'})).data.platform.canChange,false,'an administrator sees the switch, locked');
 assert.equal((await call({action:'platform'})).data.platform.on,true,'nothing changed');
 user={role:'admin',staff_role:'owner',email:'super@detent.invalid'};
 assert.equal((await call({action:'platform'})).data.platform.canChange,true);
 assert.equal((await call({action:'setPlatform',on:false})).status,400,'one confirmation');
 let r=await call({action:'setPlatform',on:false,confirm:true,reason:'Provider incident'});
 assert.equal(r.status,200);assert.equal(r.data.platform.on,false);assert.equal(r.data.platform.reason,'Provider incident');
 user={role:'user',email:'owner'+serial+'@example.invalid'};
 r=await call({action:'get',workspaceId:ws.id});assert.equal(r.data.switches.reason,'platform');assert.equal(r.data.switches.switchedOffByDetent,true);
 assert.equal((await call({action:'setCustomer',workspaceId:ws.id,on:true})).status,200,'nothing to turn on: the customer switch is already on');
 assert.equal((await call({action:'setCustomer',workspaceId:ws.id,on:false,confirm:true})).status,200);
 assert.equal((await call({action:'setCustomer',workspaceId:ws.id,on:true})).status,409,'the customer cannot turn on while the platform is off');
 user={role:'admin',staff_role:'administrator',email:'admin@detent.invalid'};
 refused=await call({action:'setPlatform',on:true});assert.equal(refused.status,403,'switching back on is owner-only too');
 assert.equal((await call({action:'platform'})).data.platform.on,false,'still off');
 // An administrator still has each customer's own Detent switch for a single-customer emergency.
 const other=await customer({status:'active'});
 assert.equal((await call({action:'setDetent',workspaceId:other.id,on:false,confirm:true,reason:'One customer emergency'})).status,200);
 assert.equal((await call({action:'setDetent',workspaceId:other.id,on:true})).status,200);
 user={role:'admin',staff_role:'owner',email:'super@detent.invalid'};
 assert.equal((await call({action:'setPlatform',on:true})).data.platform.on,true,'turning back on is immediate');
 const actions=(await audits()).filter((e:any)=>e.action.startsWith('kill_switch.platform'));
 assert.deepEqual(actions.slice(-4).map((e:any)=>[e.action,e.actor,e.workspace_id]),[['kill_switch.platform.refused','admin@detent.invalid',''],['kill_switch.platform.off','super@detent.invalid',''],['kill_switch.platform.refused','admin@detent.invalid',''],['kill_switch.platform.on','super@detent.invalid','']]);
});

test('C1 when off the widget configuration says off, and every chat, voice and form endpoint refuses new turns',async()=>{
 const origin=await start();
 const ws=await customer({voice_enabled:true});
 await store.entity('Conversation').create({workspace_id:ws.id,owner_email:ws.owner_email,message_count:2,preview:'kept history'});
 await store.entity('LeadRequest').create({workspace_id:ws.id,owner_email:ws.owner_email,status:'new',name:'Kept lead'});
 const publicConfig=async(fresh=false)=>{const r=await fetch(origin+'/api/widget-config?key='+ws.embed_key+(fresh?'&fresh=1':''),{headers:{origin:'https://shop.example.invalid'}});return {status:r.status,data:await r.json(),cache:r.headers.get('cache-control'),cors:r.headers.get('access-control-allow-origin')};};
 const post=(name:string,body:any)=>fetch(origin+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:ws.embed_key,hostOrigin:'https://shop.example.invalid',...body})});
 let p=await publicConfig();
 assert.equal(p.status,200);assert.equal(p.data.status,'on');assert.equal(p.cors,'*','the embed script on the customer website can read it');
 const age=Number(/max-age=(\d+)/.exec(String(p.cache))?.[1]);assert.ok(age>0&&age<=60,'cached for no more than 60 seconds: '+p.cache);
 assert.equal((await publicConfig(true)).cache,'no-store');
 // Changed 09/12/2026 (screen action audit): while on, the public check also carries the chat button's colour and logo, so
 // a change saved in the Command Centre reaches the website without new code. Both are already public on the website;
 // nothing else is added.
 assert.ok(Object.keys(p.data).every(k=>['status','accentColour','logoUrl'].includes(k)),'the public configuration says only on or off, with the button colour and logo');
 assert.equal((await (await fetch(origin+'/api/widget-config?key=kb_unknown_key_123')).json()).status,'off','an unknown key draws nothing');
 const config=await (await post('getWidgetConfig',{})).json();assert.equal(config.status,'on');assert.ok(config.config.businessName);

 const visitorCalls:[string,any][]=[['chatWithAgent',{message:'What are your opening hours?'}],['converseWithAgent',{message:'Hello there'}],['manageLiveVoice',{action:'start',sdp:'v=0'}],['speakAgentReply',{messageId:'m1'}],
  ['switchConversationMode',{to:'voice'}],['resumeConversation',{conversationId:'c1',sessionToken:'t'}],['manageLeadRequest',{action:'submit',name:'A visitor'}],['calendarBooking',{action:'availability'}],
  ['manageCallbacks',{action:'submit'}],['manageVisitorMemory',{action:'forget'}],['recordBookingLinkClick',{}],['recordDisplayTiming',{}]];
 const checkOff=async(label:string)=>{
  p=await publicConfig(true);assert.equal(p.data.status,'off',label+': public configuration');
  const widget=await post('getWidgetConfig',{});assert.equal(widget.status,200,label+': no error for the widget');assert.deepEqual(await widget.json(),{status:'off'},label+': widget configuration');
  for(const [name,body] of visitorCalls){const r=await post(name,body);assert.equal(r.status,403,label+': '+name);const data=await r.json();assert.equal(data.switchedOff,true,label+': '+name);assert.equal(data.error,kill.SWITCHED_OFF_LINE);}
  const form=new FormData();form.set('key',ws.embed_key);form.set('hostOrigin','https://shop.example.invalid');form.set('audio',new Blob([new Uint8Array(64)],{type:'audio/wav'}),'turn.wav');
  const upload=await fetch(origin+'/api/functions/transcribeVoice',{method:'POST',body:form});assert.equal(upload.status,403,label+': transcribeVoice');assert.equal((await upload.json()).switchedOff,true);
 };
 const checkOn=async(label:string)=>{p=await publicConfig(true);assert.equal(p.data.status,'on',label);const r=await post('getWidgetConfig',{});assert.equal((await r.json()).status,'on',label);
  const chat=await post('chatWithAgent',{message:'x'});assert.notEqual((await chat.json()).switchedOff,true,label+': chat is no longer refused by the switch');};

 await killAdmin.setCustomerSwitch(service,await store.entity('Workspace').get(ws.id),{actor:'owner',on:false,confirm:true});await checkOff('customer switch');
 await killAdmin.setCustomerSwitch(service,await store.entity('Workspace').get(ws.id),{actor:'owner',on:true});await checkOn('customer switch back on');
 await killAdmin.setDetentSwitch(service,await store.entity('Workspace').get(ws.id),{actor:'staff',on:false,confirm:true});await checkOff('Detent switch');
 await killAdmin.setDetentSwitch(service,await store.entity('Workspace').get(ws.id),{actor:'staff',on:true});await checkOn('Detent switch back on');
 await setPlatform(false);await checkOff('platform switch');
 await setPlatform(true);await checkOn('platform switch back on');

 // A non-visitor function is never refused by the switch, and leads, history and settings are untouched.
 assert.equal((await fetch(origin+'/api/functions/getWorkspaceData',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:ws.embed_key})})).status,401);
 assert.equal((await store.entity('LeadRequest').filter({workspace_id:ws.id})).length,1);
 assert.equal((await store.entity('Conversation').filter({workspace_id:ws.id}))[0].preview,'kept history');
 const after=await store.entity('Workspace').get(ws.id);assert.deepEqual([after.business_name,after.allowed_origins,after.voice_enabled],[ws.business_name,ws.allowed_origins,true]);
});

test('C1 a live voice call in progress ends with one short line when its assistant is switched off',async()=>{
 const live=await customer(),killed=await customer();
 const entry=(workspaceId:string)=>({workspaceId,closed:false,error:'',close(){this.closed=true;}});
 const calls=[entry(live.id),entry(killed.id),{workspaceId:killed.id,closed:false,reserved:true}];
 assert.equal(await sweepSwitchedOffVoice(calls,service),0,'nothing ends while every switch is on');
 await killAdmin.setCustomerSwitch(service,killed,{actor:'owner',on:false,confirm:true});
 assert.equal(await sweepSwitchedOffVoice(calls,service),1);
 assert.equal(calls[1].closed,true);assert.equal((calls[1] as any).error,'Sorry, this chat has been switched off.');assert.equal((calls[1] as any).switchedOff,true);
 assert.equal(calls[0].closed,false,'other customers keep talking');assert.equal(calls[2].closed,false,'a reservation without a call is left to time out');
 await setPlatform(false);kill.resetPlatformSwitchCache();
 assert.equal(await sweepSwitchedOffVoice(calls,service),1,'the platform switch ends every call');assert.equal(calls[0].closed,true);
 await setPlatform(true);
 assert.equal(endVoiceCalls(()=>true,[entry('x')]),1);
 // The sweep runs often enough that a call ends within 5 seconds of a switch on any serving process.
 const {VOICE_SWEEP_MS}=await import('../../server/runtime/live-voice.ts');assert.ok(VOICE_SWEEP_MS+2000<=5000);
});

test('C1 the visitor gate covers every visitor function and only those',async()=>{
 const ws=await customer({status:'paused'});
 const find=async(key:string)=>key===ws.embed_key?ws:null;
 for(const name of kill.VISITOR_FUNCTIONS)assert.equal((await kill.visitorGate(service,name,{key:ws.embed_key,action:'start'},find))?.status,403,name);
 assert.equal(await kill.visitorGate(service,'manageLiveVoice',{key:ws.embed_key,action:'status'},find),null,'a call being ended may still read its status and final line');
 assert.equal(await kill.visitorGate(service,'manageLiveVoice',{key:ws.embed_key,action:'stop'},find),null);
 assert.equal(await kill.visitorGate(service,'manageKnowledgeSource',{key:ws.embed_key},find),null,'console functions are not visitor turns');
 assert.equal(await kill.visitorGate(service,'chatWithAgent',{key:'kb_someone_else'},find),null,'an unknown key gets the endpoint’s own answer');
});

// Build 6.1 (16/12/2026): switching off hides the launcher within a few seconds, and the faster check stays cheap.
test('C1 the website re-checks every 5 s against a 3 s cache, pauses while hidden, and revalidates with a 304',async()=>{
 assert.equal(kill.EMBED_RECHECK_MS,5_000,'the embed re-checks every 5 seconds');
 assert.equal(kill.WIDGET_CONFIG_MAX_AGE_S,3,'an answer is cached for at most 3 seconds');
 assert.ok(kill.WIDGET_CONFIG_MAX_AGE_S*1000<kill.EMBED_RECHECK_MS,'every re-check reaches the server');
 const {buildSnippet}=await import('../../src/components/embed/buildSnippet.js');
 const snippet=buildSnippet('https://engage.example.invalid','kb_key');
 assert.ok(snippet.includes('var CHECK_MS = '+kill.EMBED_RECHECK_MS+';'),'the embed code uses the same re-check');
 assert.ok(snippet.includes("if (document.visibilityState === 'hidden' || Date.now() - waiting < 30000) return;"),'no check while the tab is hidden, never two at once');
 assert.ok(snippet.includes("document.addEventListener('visibilitychange', check);"),'showing the tab checks at once');
 const origin=await start();const ws=await customer();
 const url=origin+'/api/widget-config?key='+ws.embed_key;
 const first=await fetch(url,{headers:{origin:'https://shop.example.invalid'}});
 assert.equal(first.status,200);assert.equal(first.headers.get('cache-control'),'public, max-age=3');
 const etag=first.headers.get('etag');assert.ok(etag,'the answer carries an ETag');
 // node:http, not fetch: fetch adds Cache-Control: no-cache to a conditional request, which a browser revalidating its
 // own cached copy does not.
 const revalidate=(tag:string)=>new Promise<number>((resolve,reject)=>{const r=http.get(url,{headers:{origin:'https://shop.example.invalid','if-none-match':tag}},res=>{res.resume();resolve(res.statusCode||0);});r.on('error',reject);});
 assert.equal(await revalidate(etag!),304,'an unchanged answer is revalidated with no body');
 await killAdmin.setCustomerSwitch(service,await store.entity('Workspace').get(ws.id),{actor:ws.owner_email,on:false,confirm:true});
 assert.equal(await revalidate(etag!),200,'a changed answer is never a 304');assert.equal((await (await fetch(url)).json()).status,'off');
 await killAdmin.setCustomerSwitch(service,await store.entity('Workspace').get(ws.id),{actor:ws.owner_email,on:true,confirm:true});
 assert.equal((await (await fetch(url)).json()).status,'on','switching back on is seen by the next check');
});
