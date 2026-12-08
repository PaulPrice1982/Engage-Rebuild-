// v0.7 e2e-staff stream: the breaks found by driving the Detent staff console (Command Centre) end to end in Chrome
// (scripts/e2e-staff.mjs), each pinned here on the real API and SQLite store with real staff sessions.
//  1. Only a platform owner edits plans and prices, the conversation cap, or approves a discount or a customer-specific
//     price (OWNER_ONLY in server/shared/staff-governance.ts); administrators were allowed all four.
//  2. Finishing onboarding with the default internal calendar failed ("The callback request could not be completed")
//     because publishing probed the calendar of an assistant that is always paused while onboarding finishes.
//  3. Every page load asks /api/auth/me, which counted against the 40-per-15-minutes sign-in limit, so staff (and anyone
//     else behind the same address) were signed out after 40 page loads.
//  4. The ElevenLabs page is Dev only on the server, so the readiness list says when it is available.
//  5. Empty values were shown as an em dash.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-e2e-staff-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_INTERNAL_SECRET:'s'.repeat(48),
 PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CUSTOMER_CARE:'off',ENGAGE_CAPABILITIES:''});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
let base='';
test.before(async()=>{const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);base='http://127.0.0.1:'+(server.address() as any).port;});

async function staffSession(email:string,staff_role:'owner'|'administrator'){
 const account=await store.entity('AuthAccount').create({email,role:'admin',staff_role,verified:true,password_hash:await auth.passwordHash('a long synthetic password'),session_version:auth.secret()});
 return 'engage_session='+await auth.issueSession(account);
}
const call=async(cookie:string,name:string,body:any)=>{const r=await fetch(base+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({}))};};
let serial=0;
const customer=(extra:any={})=>store.entity('Workspace').create({business_name:'Bridal customer '+(++serial),owner_email:'owner'+serial+'@example.invalid',embed_key:'kb_e2estaff'+String(serial).padStart(8,'0'),
 status:'paused',customer_state:'active',access_mode:'public',allowed_origins:[],...extra});
const audit=async()=>(await store.entity('StaffAuditEvent').list('created_date',1000)).map((e:any)=>e.action);

test('only a platform owner edits plans and prices or the conversation cap; the catalogue says who can',async()=>{
 const owner=await staffSession('owner-plans@detent.invalid','owner'),admin=await staffSession('admin-plans@detent.invalid','administrator');
 const tier={key:'e2e-tier',name:'E2E tier',currency:'GBP',monthly_fee:10,annual_upfront_fee:100,included_voice_minutes:1,included_replies:1,overage_per_voice_minute:1,overage_per_reply:1};
 assert.equal((await call(admin,'manageBilling',{action:'catalogue'})).data.canEdit,false);
 assert.equal((await call(owner,'manageBilling',{action:'catalogue'})).data.canEdit,true);
 const refused=await call(admin,'manageBilling',{action:'saveTier',tier,reason:'Try as administrator'});
 assert.equal(refused.status,403);assert.match(refused.data.error,/platform owner/);
 assert.equal((await call(admin,'manageBilling',{action:'saveCap',cap:{cap_amounts:{GBP:5,EUR:5,USD:5,AUD:5},resume_gap_minutes:30},reason:'Try'})).status,403);
 assert.ok(!(await audit()).some(a=>a.startsWith('plan_catalogue.')),'a refused change writes nothing');
 assert.equal((await call(owner,'manageBilling',{action:'saveTier',tier,reason:'New plan'})).status,200);
 assert.ok((await audit()).includes('plan_catalogue.create'));
});

test('an administrator assigns catalogue plans; a discount or a customer-specific price needs a platform owner',async()=>{
 const owner=await staffSession('owner-billing@detent.invalid','owner'),admin=await staffSession('admin-billing@detent.invalid','administrator');
 const ws=await customer();
 const save=(cookie:string,subscription:any)=>call(cookie,'manageBilling',{action:'saveSubscription',workspaceId:ws.id,reason:'Day one plan',subscription:{tier_key:'tier-1',billing_cycle:'monthly',currency:'GBP',...subscription}});
 assert.equal((await call(admin,'manageBilling',{action:'subscription',workspaceId:ws.id})).data.canPrice,false);
 assert.equal((await call(owner,'manageBilling',{action:'subscription',workspaceId:ws.id})).data.canPrice,true);
 const discount=await save(admin,{discount_pct:20});
 assert.equal(discount.status,403);assert.match(discount.data.error,/platform owner/);
 assert.equal((await save(admin,{overrides:{monthly_fee:1}})).status,403,'a customer-specific price is a discount by another name');
 assert.equal((await store.entity('CustomerSubscription').filter({workspace_id:ws.id})).length,0);
 assert.equal((await save(admin,{})).status,200,'an administrator assigns a plan at catalogue prices');
 assert.equal((await save(owner,{discount_pct:20})).status,200,'an owner approves the discount');
 // Saving the plan again with the owner's discount unchanged (for example new notes) stays open to an administrator.
 assert.equal((await save(admin,{discount_pct:20,notes:'Called on day one'})).status,200);
 assert.equal((await save(admin,{discount_pct:30})).status,403);
 const actions=await audit();
 assert.ok(actions.includes('plan.assign')&&actions.includes('plan.update'));
});

test('owner-only staff actions are refused for an administrator by the server',async()=>{
 const admin=await staffSession('admin-refused@detent.invalid','administrator');
 const ws=await customer({status:'active'});
 for(const [name,body] of [['manageAdminAccess',{action:'issue',email:'new@detent.invalid',staffRole:'owner'}],['manageCustomer',{workspaceId:ws.id,action:'archive',confirmName:ws.business_name}],
  ['manageCustomerExport',{workspaceId:ws.id,action:'request'}],['manageCustomerCare',{action:'saveSettings',settings:{},reason:'Try'}]] as const){
  const result=await call(admin,name,body);assert.equal(result.status,403,name+' '+JSON.stringify(result.data));
 }
 assert.equal((await store.entity('Workspace').get(ws.id)).customer_state,'active');
 // What administrators do is allowed: suspend with a reason and reactivate, both audited.
 assert.equal((await call(admin,'manageCustomer',{workspaceId:ws.id,action:'suspend',reason:'Unpaid invoice'})).status,200);
 assert.equal((await call(admin,'manageCustomer',{workspaceId:ws.id,action:'reactivate'})).status,200);
 const actions=await audit();assert.ok(actions.includes('customer.suspended')&&actions.includes('customer.reactivated'));
});

test('the internal calendar publishes for a paused assistant, so onboarding can finish',async()=>{
 const owner=await staffSession('owner-calendar@detent.invalid','owner');
 const ws=await customer({status:'paused',onboarding:{status:'draft',step:'review',revision:1,completed:[]}});
 const published=await call(owner,'manageCallbacks',{action:'publish',workspaceId:ws.id});
 assert.equal(published.status,200,JSON.stringify(published.data));
 assert.equal(published.data.published.config.provider,'internal');
 // A calendar that does not belong to this customer is still refused.
 const other=await customer();
 await store.entity('CallbackConfig').create({workspace_id:other.id,kind:'draft',inherit:false,config:{...published.data.published.config,host_workspace_id:ws.id,host_account_id:'internal:'+ws.id}});
 assert.equal((await call(owner,'manageCallbacks',{action:'publish',workspaceId:other.id})).status,400);
});

test('checking the session is not a sign-in attempt, so page loads never hit the sign-in limit',async()=>{
 const owner=await staffSession('owner-session@detent.invalid','owner');
 for(let i=0;i<45;i++){const r=await fetch(base+'/api/auth/me',{headers:{cookie:owner}});assert.equal(r.status,200,'page load '+(i+1));}
 let limited=false;
 for(let i=0;i<45&&!limited;i++){const r=await fetch(base+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email:'nobody@example.invalid',password:'wrong password here'})});limited=r.status===429;}
 assert.ok(limited,'password attempts are still limited');
});

test('the readiness list names elevenlabs-v1 only where ElevenLabs is switched on, and the menu follows it',async()=>{
 const ready=await (await fetch(base+'/api/health/ready')).json();
 assert.ok(!ready.capabilities.includes('elevenlabs-v1'));
 const layout=readFileSync('src/components/ConsoleLayout.jsx','utf8');
 assert.match(layout,/backend\?\.has\('elevenlabs-v1'\)\)platformItems\.splice/);
 assert.doesNotMatch(layout.split("platformItems=[")[1].split('];')[0],/elevenlabs/);
});

test('empty values on staff pages are words, not em dashes',async()=>{
 const {formatDate,formatDateTime}=await import('../../src/lib/format.js');
 const care=await import('../../src/lib/customerCare.js');
 for(const value of [formatDate(''),formatDateTime(null),care.hours(null),care.percent(undefined)])assert.doesNotMatch(String(value),/—/);
 for(const file of ['src/components/StatCard.jsx','src/components/TelemetryDashboard.jsx','src/pages/SmtpSettings.jsx','src/components/billing/ChargesPage.jsx','src/components/billing/UsageAllowance.jsx','src/components/ResponsivenessPanel.jsx','src/components/leads/LeadsInbox.jsx'])
  assert.doesNotMatch(readFileSync(file,'utf8'),/—/,file);
});

test('creating a customer through onboarding and finishing it are in the staff audit log, under readable names',async()=>{
 const owner=await staffSession('owner-onboarding@detent.invalid','owner');
 const started=await call(owner,'manageCustomerOnboarding',{action:'start',requestId:'e2e-staff-onboarding-0001',values:{business_name:'Audited Bridal',owner_email:'bride@example.invalid',website_url:'bridal.example.invalid',sector:'retail'}});
 assert.equal(started.status,200,JSON.stringify(started.data));
 const ws=started.data.workspace;
 await store.entity('Workspace').update(ws.id,{onboarding:{...ws.onboarding,completed:['business','access','assistant','knowledge','enquiries','team','calendar'],step:'review'}});
 const finished=await call(owner,'manageCustomerOnboarding',{action:'finish',workspaceId:ws.id,revision:ws.onboarding.revision,activate:false});
 assert.equal(finished.status,200,JSON.stringify(finished.data));
 assert.equal(finished.data.workspace.onboarding.status,'complete');
 const listed=await call(owner,'manageStaffAudit',{action:'list',limit:200});
 const mine=listed.data.items.filter((e:any)=>e.workspace_id===ws.id).map((e:any)=>e.action);
 assert.ok(mine.includes('customer.created')&&mine.includes('customer.onboarding_finished'),mine.join(', '));
 for(const item of listed.data.items)assert.doesNotMatch(item.label,/[._]/,'raw action code shown: '+item.label);
 const {auditLabel}=await import('../../server/shared/staff-governance.ts');
 assert.equal(auditLabel('kill_switch.detent.off'),'Detent switch off for this customer');
 assert.equal(auditLabel('some_stream.thing_done'),'Some stream thing done');
});
