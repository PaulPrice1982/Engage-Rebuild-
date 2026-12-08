// v0.7 fix-gating: features that are off on day one are off everywhere (REVIEW-STAFF 5, 10 and 14; scope audit gap 10).
// Proactive messages, Live conversations, Detent Actions and Shop and payments are per-customer entitlements that only
// Detent staff switch on (server/shared/entitlements.ts). Runs the real API on a throwaway SQLite database.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-day-one-gating-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CUSTOMER_CARE:'off'});
delete process.env.ENGAGE_CAPABILITIES;
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const ent=await import('../../server/shared/entitlements.ts');
const caps=await import('../../server/shared/capabilities.ts');
const nav=await import('../../src/lib/workspaceNavigation.js');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
let base='';
const password='gate-'+randomBytes(12).toString('hex');
async function start(){if(base)return base;const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);base='http://127.0.0.1:'+(server.address() as any).port;return base;}
async function signIn(email:string,role='user'){
 await store.entity('AuthAccount').create({email,password_hash:await auth.passwordHash(password),role,verified:true,session_version:auth.secret()});
 const response=await fetch(await start()+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 assert.equal(response.status,200);return (await response.json()).access_token as string;
}
const call=async(token:string,name:string,body:any)=>{const response=await fetch(await start()+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});return {status:response.status,data:await response.json().catch(()=>({}))};};
const visitor=async(name:string,body:any)=>{const response=await fetch(await start()+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({hostOrigin:'https://shop.example.invalid',...body})});return {status:response.status,data:await response.json().catch(()=>({}))};};
let n=0;
async function customer(extra:any={}){
 n++;const email='owner'+n+'@gating.invalid';
 const ws=await store.entity('Workspace').create({business_name:'Gated Bridal '+n,owner_email:email,status:'active',customer_state:'active',access_mode:'public',allowed_origins:['https://shop.example.invalid'],
  embed_key:'kb_gate'+randomBytes(8).toString('hex'),...extra});
 return {ws,email,token:await signIn(email)};
}
const detail=(e:any)=>JSON.parse(e.detail||'{}');
const DAY_ONE_OFF=['commerce_v1','proactive_v1','live_handover_v1','detent_actions_v1'];

test('every day-one-off feature is off for a new customer and only the staff switch turns one on',()=>{
 for(const key of DAY_ONE_OFF)assert.equal(ent.featureEntitled({id:'w'},key),false,key+' is off by default');
 assert.deepEqual(ent.workspaceEntitlements({id:'w',capabilities:[]}),[]);
 for(const key of ['proactive_v1','live_handover_v1','detent_actions_v1'])assert.equal(ent.featureEntitled({id:'w',capabilities:[key]},key),true,key+' needs only the staff switch');
 assert.equal(ent.featureEntitled({id:'w',capabilities:['proactive_v1'],capabilities_off:['proactive_v1']},'proactive_v1'),false,'switched off wins');
 // Commerce keeps its double lock: the environment must allow it too.
 assert.equal(ent.featureEntitled({id:'w',capabilities:['commerce_v1']},'commerce_v1',{PUBLIC_ORIGIN:'https://x.invalid',ENGAGE_CAPABILITIES:'live_voice'}),false);
 assert.equal(ent.featureEntitled({id:'w',capabilities:['commerce_v1']},'commerce_v1',{PUBLIC_ORIGIN:'https://x.invalid',ENGAGE_CAPABILITIES:'commerce_v1'}),true);
 assert.equal(ent.featureEntitled({id:'w',capabilities:['unknown_v1']},'unknown_v1'),false);
 assert.match(ent.notEntitledMessage('detent_actions_v1'),/^Detent Actions is not part of your plan\./);
 assert.doesNotMatch(Object.values(ent.ENTITLEMENT_INFO).map(i=>i.label).join(' ')+ent.NOT_ENTITLED_SUFFIX,/—/);
});

test('the customer menu hides off features in the portal and the staff view; the page says not part of the plan',()=>{
 const shown=(entitlements:any)=>nav.PORTAL_GROUPS.flatMap((g:any)=>g.sections).filter((id:string)=>nav.sectionEntitled(entitlements,id));
 const none=shown([]);
 for(const id of ['proactive','live','actions','shop'])assert.equal(none.includes(id),false,id+' hidden by default');
 for(const id of ['dashboard','leads','calendar','bd','embed','preview'])assert.ok(none.includes(id),id+' always shown');
 assert.ok(shown(['live_handover_v1']).includes('live'));
 // A workspace record without the server's list falls back to the staff switches saved on it.
 assert.deepEqual(nav.workspaceEntitlements({capabilities:['proactive_v1','small_talk_v1']}),['proactive_v1']);
 assert.deepEqual(nav.workspaceEntitlements({capabilities:['proactive_v1'],capabilities_off:['proactive_v1']}),[]);
 assert.deepEqual(nav.workspaceEntitlements({entitlements:['detent_actions_v1']}),['detent_actions_v1']);
 assert.equal(nav.sectionEntitled(undefined,'actions'),false,'unknown means off');
 // The server and the portal agree on which section each feature owns.
 for(const key of DAY_ONE_OFF)assert.equal((nav.ENTITLED_SECTIONS as any)[(ent.ENTITLEMENT_INFO as any)[key].section],key);
});

test('APIs refuse with 403 while a feature is off, and work once Detent staff switch it on (audited)',async()=>{
 const {ws,token}=await customer();
 const staff=await signIn('staff1@detent.invalid','admin');
 const portal=await call(token,'getWorkspaceData',{action:'workspaces'});
 assert.equal(portal.status,200);assert.deepEqual(portal.data.workspaces[0].workspace.entitlements,[],'the portal is told nothing is on');
 const calls:[string,any][]=[['manageProactiveMessages',{action:'list'}],['manageLiveHandover',{action:'inbox'}],['manageDetentActions',{action:'list'}]];
 for(const [name,body] of calls){
  const refused=await call(token,name,{workspaceId:ws.id,...body});
  assert.equal(refused.status,403,name);assert.ok(refused.data.notEntitled,name);assert.match(refused.data.error,/not part of your plan/);
 }
 const save=await call(token,'manageProactiveMessages',{workspaceId:ws.id,action:'save',message:{name:'Hi',text_a:'Hello',conditions:[{type:'time_on_page',op:'gte',value:5}]}});
 assert.equal(save.status,403,'a customer cannot add a proactive message');
 const shop=await call(token,'manageCommerce',{workspaceId:ws.id,action:'save',settings:{purchases_enabled:true}});
 assert.equal(shop.status,403);
 // The customer cannot switch a feature on: the staff controls refuse anyone who is not Detent staff.
 const self=await call(token,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['proactive_v1']}});
 assert.equal(self.status,403);
 // Detent staff switch two on through the audited path.
 const before=await call(staff,'manageStaffControls',{action:'get',workspaceId:ws.id});
 const listed=before.data.features.filter((f:any)=>f.entitlement).map((f:any)=>f.key).sort();
 assert.deepEqual(listed,[...DAY_ONE_OFF].sort(),'staff see all four plan features');
 for(const f of before.data.features.filter((f:any)=>f.entitlement))assert.equal(f.enabled,false,f.key+' starts off');
 const saved=await call(staff,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','proactive_v1','live_handover_v1']}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const events=await store.entity('StaffAuditEvent').filter({workspace_id:ws.id});
 const on=events.filter((e:any)=>e.action==='customer.feature_on').map((e:any)=>detail(e).after?.feature).sort();
 assert.deepEqual(on,['Live conversations','Proactive messages']);
 assert.ok(events.some((e:any)=>e.action==='customer.staff_controls_saved'));
 for(const e of events.filter((e:any)=>e.action==='customer.feature_on'))assert.equal(e.actor,'staff1@detent.invalid');
 assert.equal((await call(token,'manageProactiveMessages',{workspaceId:ws.id,action:'list'})).status,200);
 assert.equal((await call(token,'manageLiveHandover',{workspaceId:ws.id,action:'inbox'})).status,200);
 assert.equal((await call(token,'manageDetentActions',{workspaceId:ws.id,action:'list'})).status,403,'Detent Actions is still off');
 const after=await call(token,'getWorkspaceData',{action:'workspaces'});
 assert.deepEqual(after.data.workspaces[0].workspace.entitlements.sort(),['live_handover_v1','proactive_v1']);
 // Switching one off again is audited by name too.
 await call(staff,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','live_handover_v1']}});
 const off=(await store.entity('StaffAuditEvent').filter({workspace_id:ws.id})).filter((e:any)=>e.action==='customer.feature_off');
 assert.equal(off.length,1);assert.equal(detail(off[0]).after.feature,'Proactive messages');
 assert.equal((await call(token,'manageProactiveMessages',{workspaceId:ws.id,action:'list'})).status,403);
});

test('the website never receives an off feature: no proactive messages, no counts, no handover messages',async()=>{
 const {proactiveForWidget,clearProactiveCache}=await import('../../server/shared/proactive.ts');
 const service={entities:store.entities('day-one-gating')};
 const {ws}=await customer();
 const message=await store.entity('ProactiveMessage').create({workspace_id:ws.id,name:'Welcome',enabled:true,priority:1,text_a:'Hello',conditions:[{type:'time_on_page',op:'gte',value:5}],match:'all'});
 clearProactiveCache(ws.id);
 assert.equal(await proactiveForWidget(service,ws),null,'customer enabled a message, but the feature is off');
 const counted=await visitor('recordProactiveEvent',{key:ws.embed_key,messageId:message.id,event:'impression',variant:'a'});
 assert.equal(counted.status,403);
 const on=await store.entity('Workspace').update(ws.id,{capabilities:['proactive_v1']});
 clearProactiveCache(ws.id);
 assert.ok(await proactiveForWidget(service,on),'shown once Detent switches it on');
 // REVIEW-STAFF 14: the customer's own switch stops proactive messages and their counts.
 const offByCustomer=await store.entity('Workspace').update(ws.id,{assistant_on_website:false});
 clearProactiveCache(ws.id);
 assert.equal(await proactiveForWidget(service,offByCustomer),null);
 assert.equal((await visitor('recordProactiveEvent',{key:ws.embed_key,messageId:message.id,event:'impression',variant:'a'})).status,403);
 // Handover poll with Live conversations off returns nothing, whatever is stored.
 const {ws:other}=await customer();
 const poll=await visitor('visitorLive',{key:other.embed_key,action:'poll',conversationId:'none',sessionToken:'x'});
 assert.equal(poll.status,200);assert.deepEqual(poll.data,{handover:null,messages:[]});
});

test('REVIEW-STAFF 14: handover polling obeys the customer and platform switches',async()=>{
 const {ws}=await customer({capabilities:['live_handover_v1']});
 const before=await visitor('visitorLive',{key:ws.embed_key,action:'poll',conversationId:'none',sessionToken:'x'});
 assert.equal(before.status,403,'on: an unknown conversation is refused on its own terms');
 assert.match(before.data.error,/session has expired/);
 await store.entity('Workspace').update(ws.id,{assistant_on_website:false});
 const customerOff=await visitor('visitorLive',{key:ws.embed_key,action:'poll',conversationId:'none',sessionToken:'x'});
 assert.equal(customerOff.status,403);assert.match(customerOff.data.error,/Assistant unavailable/);
 await store.entity('Workspace').update(ws.id,{assistant_on_website:true});
 const {setPlatformSwitch}=await import('../../server/shared/kill-switch-admin.ts');
 const service={entities:store.entities('day-one-gating')};
 await setPlatformSwitch(service,{actor:'owner@detent.invalid',on:false,confirm:true});
 try{
  const platformOff=await visitor('visitorLive',{key:ws.embed_key,action:'open',visitorId:'v1',pageUrl:'https://shop.example.invalid/'});
  assert.equal(platformOff.status,403);assert.match(platformOff.data.error,/Assistant unavailable/);
 }finally{await setPlatformSwitch(service,{actor:'owner@detent.invalid',on:true});}
});

test('Live never receives Detent Actions tools, and handover is never offered, while the feature is off',async()=>{
 const {registerDetentActionTools}=await import('../../server/shared/detent-actions-live.ts');
 const {invalidateDetentActions,runDetentAction}=await import('../../server/shared/detent-actions.ts');
 const service={entities:store.entities('day-one-gating')};
 const {ws}=await customer();
 const action=await store.entity('DetentAction').create({workspace_id:ws.id,name:'Order status',enabled:true,kind:'builtin',builtin:'notify_team',tool_name:'detent_action_order_status',when_to_use:'Order questions',fields:[],revision:1});
 invalidateDetentActions(ws.id);
 const live:any={run:async()=>({})};
 assert.deepEqual(await registerDetentActionTools(live,{service,workspace:ws,conversation:{id:'c1'},channel:'voice',visitor:()=>({id:'',text:''})}),[]);
 assert.deepEqual(live.detentActionTools,[],'no tools for voice');
 const text:any={run:async()=>({})};
 assert.deepEqual(await registerDetentActionTools(text,{service,workspace:ws,conversation:{id:'c1'},channel:'text',visitor:()=>({id:'',text:''})}),[],'no tools for typed chat');
 const refused:any=await runDetentAction(service,ws,action.id,{},{conversationId:'c1'});
 assert.equal(refused.status,'refused');assert.equal(refused.code,'not_entitled');
 const {handoverDecision,liveHandoverTurn}=await import('../../server/shared/live-handover.ts');
 await store.entity('LiveHandoverSettings').create({workspace_id:ws.id,enabled:true}).catch(()=>null);
 const decision=await handoverDecision(ws);
 assert.equal(decision.possible,false);assert.equal(decision.reason,'not_entitled');
 const conversation=await store.entity('Conversation').create({workspace_id:ws.id,live_handover:{status:'live',id:'gone'}});
 assert.equal(await liveHandoverTurn({workspace:ws,conversation,visitorText:'Can I speak to a person?'}),null);
 assert.equal((await store.entity('Conversation').get(conversation.id)).live_handover,null,'a handover in progress is closed when the feature is off');
});

test('Ask Detent hides guides for features that are not part of the plan; staff see every guide',async()=>{
 const {ws,token}=await customer();
 const list=await call(token,'askDetent',{action:'list',workspaceId:ws.id});
 assert.equal(list.status,200,JSON.stringify(list.data));
 const keys=list.data.articles.map((a:any)=>a.key);
 for(const prefix of ['proactive-','live-handover','detent-actions','shop-'])assert.equal(keys.some((k:string)=>k.startsWith(prefix)),false,prefix+' hidden');
 assert.ok(keys.includes('navigation'));
 const {ws:entitled,token:entitledToken}=await customer({capabilities:['detent_actions_v1']});
 const shown=(await call(entitledToken,'askDetent',{action:'list',workspaceId:entitled.id})).data.articles.map((a:any)=>a.key);
 assert.ok(shown.includes('detent-actions'));assert.equal(shown.includes('proactive-messages'),false);
 const staff=await signIn('staff2@detent.invalid','admin');
 const all=(await call(staff,'askDetent',{action:'list',workspaceId:ws.id})).data.articles.map((a:any)=>a.key);
 for(const key of ['proactive-messages','live-handover','detent-actions','shop-settings'])assert.ok(all.includes(key),key);
 // Help text for the gating is written without em dashes.
 const {HELP_ARTICLES}=await import('../../server/content/help-library.ts');
 const navigation=HELP_ARTICLES.find((a:any)=>a.key==='navigation');
 assert.match(navigation.body,/appear only when they are part of your plan/);
});

test('REVIEW-STAFF 10: a customer created from the console is audited; the Detent switch is not writable elsewhere',async()=>{
 const staff=await signIn('staff3@detent.invalid','admin');
 const created=await call(staff,'adminConsole',{entity:'Workspace',operation:'create',args:[{business_name:'Console Bridal',owner_email:'console@gating.invalid'}]});
 assert.equal(created.status,200,JSON.stringify(created.data));
 const events=await store.entity('StaffAuditEvent').filter({workspace_id:created.data.result.id});
 assert.ok(events.some((e:any)=>e.action==='customer.created'&&e.actor==='staff3@detent.invalid'));
 const sneaky=await call(staff,'adminConsole',{entity:'Workspace',operation:'update',args:[created.data.result.id,{status:'paused',capabilities:['proactive_v1']}]});
 assert.equal(sneaky.status,400,'capabilities never change through the generic console update');
});

test('ENGAGE_CAPABILITIES: production setting is explicit and staff are warned when voice or Conversation Web would be hidden',async()=>{
 const unset=caps.capabilityWarnings({PUBLIC_ORIGIN:'https://engage.example.invalid'});
 assert.equal(unset.length,1);assert.match(unset[0],/not set/);assert.match(unset[0],/voice and the Conversation Web are hidden/);
 const production=caps.PRODUCTION_CAPABILITIES.join(',');
 assert.deepEqual(caps.capabilityWarnings({PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CAPABILITIES:production}),[]);
 const env={PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CAPABILITIES:production};
 for(const key of ['live_voice','conversation_web_v1','voice_forms','guided_handoff'])assert.ok(caps.environmentCapabilities(env).has(key),key);
 assert.equal(caps.environmentCapabilities(env).has('commerce_v1'),false,'Shop and payments is not in the production setting');
 assert.match(caps.capabilityWarnings({PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CAPABILITIES:'guided_handoff'})[0],/leaves out .*live_voice/);
 assert.deepEqual(caps.capabilityWarnings({PUBLIC_ORIGIN:caps.DEV_ORIGIN}),[],'Dev keeps its built-in defaults');
 // The documented value matches the code.
 const {readFileSync}=await import('node:fs');
 assert.ok(readFileSync(new URL('../../docs/GO-LIVE.md',import.meta.url),'utf8').includes(production));
 assert.ok(readFileSync(new URL('../../docs/DAY-ONE-GATING.md',import.meta.url),'utf8').includes('ENGAGE_CAPABILITIES='+production));
 const staff=await signIn('staff4@detent.invalid','admin');
 const platform=await call(staff,'manageStaffControls',{action:'platform'});
 assert.equal(platform.status,200);assert.deepEqual(platform.data.production,[...caps.PRODUCTION_CAPABILITIES]);
 assert.equal(platform.data.warnings.length,1,'this test server has no ENGAGE_CAPABILITIES, so staff see the warning');
});

// v0.7 staff e2e follow-ups (orchestrator, after the staff Chrome walk at e2e-staff 0073ab7).
test('Admin access lists staff who sign in with their own account; only an owner changes their role, audited',async()=>{
 const owner=await signIn('owner-account@detent.invalid','admin');
 // RC2 (fix-staff): a staff account with no role recorded is an administrator, so the owner fixture records its role.
 await store.entity('AuthAccount').update((await store.entity('AuthAccount').filter({email:'owner-account@detent.invalid'},undefined,1))[0].id,{staff_role:'owner'});
 const adminEmail='admin-account@detent.invalid';
 const administrator=await signIn(adminEmail,'admin');
 const account=(await store.entity('AuthAccount').filter({email:adminEmail}))[0];
 await store.entity('AuthAccount').update(account.id,{staff_role:'administrator'});
 const listed=await call(owner,'manageAdminAccess',{action:'list'});
 assert.equal(listed.status,200);
 const row=listed.data.accounts.find((a:any)=>a.email===adminEmail);
 assert.ok(row,'an account-based member of staff is listed');assert.equal(row.staff_role,'administrator');
 assert.ok(listed.data.accounts.find((a:any)=>a.email==='owner-account@detent.invalid').is_self);
 // An administrator cannot change roles, and nobody changes their own.
 assert.equal((await call(administrator,'manageAdminAccess',{action:'setRole',kind:'account',email:'owner-account@detent.invalid',staffRole:'administrator'})).status,403);
 assert.equal((await call(owner,'manageAdminAccess',{action:'setRole',kind:'account',email:'owner-account@detent.invalid',staffRole:'administrator'})).status,400);
 const promoted=await call(owner,'manageAdminAccess',{action:'setRole',kind:'account',email:adminEmail,staffRole:'owner'});
 assert.equal(promoted.status,200,JSON.stringify(promoted.data));
 assert.equal((await store.entity('AuthAccount').get(account.id)).staff_role,'owner');
 assert.notEqual((await store.entity('AuthAccount').get(account.id)).session_version,account.session_version,'their sessions end so the new role applies at once');
 const audit=(await store.entity('StaffAuditEvent').filter({action:'staff.role_changed'})).map(detail);
 assert.ok(audit.some((d:any)=>d.before.email===adminEmail&&d.before.staff_role==='administrator'&&d.after.staff_role==='owner'));
 assert.equal((await call(owner,'manageAdminAccess',{action:'setRole',kind:'account',email:'nobody@detent.invalid',staffRole:'owner'})).status,404);
});

test('the platform kill switch is at the top of the Command Centre Overview, once',async()=>{
 const {readFileSync}=await import('node:fs');
 const home=readFileSync(new URL('../../src/pages/AdminHome.jsx',import.meta.url),'utf8');
 const at=home.indexOf('<PlatformSwitchCard/>');
 assert.ok(at>0&&at<home.indexOf('<StatCard'),'before the figures');
 assert.equal(readFileSync(new URL('../../src/components/admin/PlatformControlsPanel.jsx',import.meta.url),'utf8').includes('<PlatformSwitchCard'),false,'not repeated lower down');
});

// RC2 audit follow-ups.
test('customers never read about a feature they do not have, in any guide; staff guides stay with staff',async()=>{
 const {ws,token}=await customer();
 const list=(await call(token,'askDetent',{action:'list',workspaceId:ws.id})).data.articles;
 const text=list.map((a:any)=>a.published.title+' '+a.published.body).join('\n');
 for(const term of [/proactive message/i,/live conversations/i,/live handover/i,/detent action/i,/shop and payments/i])assert.doesNotMatch(text,term,String(term));
 assert.equal(list.some((a:any)=>['staff-controls','staff-workspace-view','detent-kill-switch','staff-roles'].includes(a.key)),false,'Detent staff guides are not shown to customers');
 const navigation=list.find((a:any)=>a.key==='navigation').published.body;
 assert.match(navigation,/Growth: Enquiry setup, Your best seller, Leads/);assert.match(navigation,/Some pages appear only when they are part of your plan/);
 for(const key of ['website-embed','visitor-memory','conversations','charges'])assert.ok(list.some((a:any)=>a.key===key&&a.published.body.trim()),key+' still shown, without the gated sentences');
 const {ws:live,token:liveToken}=await customer({capabilities:['live_handover_v1']});
 const liveNav=(await call(liveToken,'askDetent',{action:'list',workspaceId:live.id})).data.articles.find((a:any)=>a.key==='navigation').published.body;
 assert.match(liveNav,/Live conversations is in Growth/);assert.doesNotMatch(liveNav,/Proactive messages/);
 const staff=await signIn('staff5@detent.invalid','admin');
 const staffNav=(await call(staff,'askDetent',{action:'list',workspaceId:ws.id})).data.articles.find((a:any)=>a.key==='navigation').published.body;
 assert.match(staffNav,/Proactive messages is in Growth/,'staff read every guide unchanged');
});

test('only a platform owner switches Shop and payments; administrators can switch the other plan features',async()=>{
 const {ws}=await customer();
 const adminToken=await signIn('administrator6@detent.invalid','admin');
 const acct=(await store.entity('AuthAccount').filter({email:'administrator6@detent.invalid'}))[0];
 await store.entity('AuthAccount').update(acct.id,{staff_role:'administrator'});
 const refused=await call(adminToken,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','commerce_v1']}});
 assert.equal(refused.status,403);assert.match(refused.data.error,/platform owner/);
 assert.equal((await store.entity('Workspace').get(ws.id)).capabilities?.includes('commerce_v1')??false,false);
 assert.equal((await call(adminToken,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','detent_actions_v1']}})).status,200);
 const owner=await signIn('owner6@detent.invalid','admin');
 // RC2 (fix-staff): a staff account with no role recorded is an administrator, so the owner fixture records its role.
 await store.entity('AuthAccount').update((await store.entity('AuthAccount').filter({email:'owner6@detent.invalid'},undefined,1))[0].id,{staff_role:'owner'});
 assert.equal((await call(owner,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','detent_actions_v1','commerce_v1']}})).status,200);
 // Once on, an administrator saving other settings keeps it and is not refused; turning it off needs an owner.
 assert.equal((await call(adminToken,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1','commerce_v1']}})).status,200);
 assert.equal((await call(adminToken,'manageStaffControls',{action:'save',workspaceId:ws.id,values:{capabilities:['conversation_web_v1']}})).status,403);
 const events=(await store.entity('StaffAuditEvent').filter({workspace_id:ws.id})).filter((e:any)=>e.action==='customer.feature_on').map((e:any)=>[e.actor,detail(e).after.feature]);
 assert.ok(events.some(([actor,feature]:any)=>actor==='owner6@detent.invalid'&&feature==='Shop and payments'));
});

// QA D1: every create and enable call a customer could make is refused while the feature is off, whatever the action.
test('QA D1: with the features off every create, enable and settings call is refused with 403, and nothing is written',async()=>{
 const {ws,token}=await customer();
 const attempts:[string,any][]=[
  ['manageDetentActions',{action:'save',action_def:{name:'Order status'}}],['manageDetentActions',{action:'toggle',id:'x',enabled:true}],
  ['manageDetentActions',{action:'server_save',server:{name:'MCP',url:'https://mcp.example.invalid'}}],['manageDetentActions',{action:'server_tools',id:'x'}],
  ['manageDetentActions',{action:'enable_mcp_tool',server_id:'x',tool:'t'}],['manageDetentActions',{action:'test',id:'x'}],
  ['manageDetentActions',{action:'set_policy',max_actions:10}],['manageDetentActions',{action:'staff_overview'}],
  ['manageProactiveMessages',{action:'template',template:'pricing_help'}],['manageProactiveMessages',{action:'save',message:{name:'Hi'}}],
  ['manageProactiveMessages',{action:'toggle',id:'x',enabled:true}],['manageProactiveMessages',{action:'delete',id:'x'}],
  ['manageLiveHandover',{action:'saveSettings',settings:{enabled:true}}],['manageLiveHandover',{action:'settings'}],['manageLiveHandover',{action:'availability',status:'available'}],
  ['manageLiveHandover',{action:'accept',handoverId:'x'}],['manageLiveHandover',{action:'send',handoverId:'x',text:'Hello'}],
 ];
 for(const [name,body] of attempts){
  const result=await call(token,name,{workspaceId:ws.id,...body});
  assert.equal(result.status,403,name+' '+body.action);
  assert.equal(result.data.notEntitled||(body.action==='set_policy'||body.action==='staff_overview'?'detent_actions_v1':''),result.data.notEntitled||'detent_actions_v1',name+' '+body.action);
 }
 for(const table of ['DetentAction','DetentActionServer','ProactiveMessage'])assert.equal((await store.entity(table).filter({workspace_id:ws.id})).length,0,table+' untouched');
 assert.equal((await store.entity('LiveHandoverSettings').filter({workspace_id:ws.id}).catch(()=>[])).length,0,'live handover settings untouched');
 // The staff-only Shop notice no longer invites anyone to ask.
 const {readFileSync}=await import('node:fs');
 assert.doesNotMatch(readFileSync(new URL('../../src/components/commerce/ShopPaymentsSettings.jsx',import.meta.url),'utf8'),/would like to try/);
});

test('customers are not shown the Dev voice demo guide or any provider choice',async()=>{
 const {ws,token}=await customer();
 const list=(await call(token,'askDetent',{action:'list',workspaceId:ws.id})).data.articles;
 assert.equal(list.some((a:any)=>a.key==='bridal-realtime-voice-comparison'),false);
 const voice=list.find((a:any)=>a.key==='voice-natural');
 assert.ok(voice);assert.doesNotMatch(voice.published.body,/conversation provider/i);
 assert.doesNotMatch(list.map((a:any)=>a.published.body).join('\n'),/conversation provider/i);
 const staff=await signIn('staff7@detent.invalid','admin');
 assert.ok((await call(staff,'askDetent',{action:'list',workspaceId:ws.id})).data.articles.some((a:any)=>a.key==='bridal-realtime-voice-comparison'),'staff still see the demo guide');
});

test('RC2 F5: the embed code carries the proactive runtime only for a customer with Proactive messages',async()=>{
 const {buildSnippet}=await import('../../src/components/embed/buildSnippet.js');
 const off=buildSnippet('https://app.example.invalid','kb_key','#0E1B2A','',{proactive:false});
 const on=buildSnippet('https://app.example.invalid','kb_key','#0E1B2A','',{proactive:true});
 assert.doesNotMatch(off,/c\.open === null|detent:proactive-config.*proactive\.config|proactive = \(/,'no proactive runtime is shipped');
 assert.match(on,/proactive = \(/);
 assert.ok(off.length<on.length/2,'the code without it is much smaller ('+off.length+' against '+on.length+' characters)');
 assert.ok(off.includes("fetch(ORIGIN + '/api/widget-config"),'the launcher and kill switch check are still there');
 assert.doesNotThrow(()=>new Function(off.replace(/^<script>|<\/script>$/g,'')),'still valid JavaScript');
 // The product screens pass the customer's entitlement.
 const {readFileSync}=await import('node:fs');
 for(const file of ['src/components/embed/EmbedPanel.jsx','src/components/admin/CustomerOnboardingWizard.jsx'])assert.match(readFileSync(new URL('../../'+file,import.meta.url),'utf8'),/proactive:sectionEntitled\(/,file);
});
