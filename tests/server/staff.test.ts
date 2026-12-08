// v0.7 staff console (stream "staff"): customer record, notes and timeline, staff audit log, staff roles, customer
// users and the GDPR data export. Synthetic data only; an in-memory store stands in for server/runtime/store.ts.
import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {inflateRawSync} from 'node:zlib';
import os from 'node:os';import path from 'node:path';
import {loadSource} from './helpers/load-source.ts';
import {requireStaffRole,staffRole,redact,changedFields,chainOrder,auditStaff} from '../../server/shared/staff-governance.ts';
import {verifyStaffAudit,nextAuditAt,auditOrder,auditHash} from '../../server/shared/staff-audit.ts';
import {prefillProfile,profileInput,buildTimeline,derivedLifecycle,normaliseTags} from '../../server/shared/customer-record.ts';
import {runCustomerExport,crc32,publicExport} from '../../server/shared/customer-export.ts';
import {publicAccount} from '../../server/runtime/auth.ts';
import {lockKeyFor} from '../../server/runtime/lock-policy.ts';

const OWNER={role:'admin',staff_role:'owner',email:'owner@detent.example',id:'owner'};
const ADMIN={role:'admin',staff_role:'administrator',email:'admin@detent.example',id:'admin'};
const CUSTOMER={role:'user',email:'boss@customer.example',id:'customer'};

function store(seed:Record<string,any[]>={}){
 const tables:Record<string,any[]>={};let serial=0,clock=Date.parse('2026-12-07T09:00:00.000Z');
 const table=(name:string)=>tables[name]??=structuredClone(seed[name]||[]);
 const value=(row:any,key:string)=>row[key];
 const matches=(row:any,query:any):boolean=>Object.entries(query||{}).every(([key,want]:any)=>{
  const got=value(row,key);
  if(want&&typeof want==='object'&&!Array.isArray(want)){
   if('$in' in want)return Array.isArray(got)?got.some((item:any)=>want.$in.includes(item)):want.$in.includes(got);
   if('$regex' in want)return String(got||'').toLowerCase().includes(String(want.$regex).toLowerCase());
   return (want.$gte===undefined||String(got)>=want.$gte)&&(want.$lte===undefined||String(got)<=want.$lte);
  }
  return got===want;
 });
 const entity=(name:string)=>({
  get:async(id:string)=>{const row=table(name).find(item=>item.id===id);if(!row)throw Object.assign(Error('Record not found'),{status:404});return structuredClone(row);},
  filter:async(query:any={},sort:any='-created_date',limit=100,skip=0)=>{if(sort&&typeof sort==='object'){skip=sort.skip??0;limit=sort.limit??limit;sort=sort.sort;}sort=sort||'-created_date';const key=sort.replace(/^-/,''),dir=sort.startsWith('-')?-1:1;
   return structuredClone(table(name).filter(row=>matches(row,query)).toSorted((a,b)=>(a[key]>b[key]?1:a[key]<b[key]?-1:0)*dir||(a.id>b.id?1:-1)).slice(skip,skip+(limit||100)));},
  list:async(sort:any,limit:number)=>entity(name).filter({},sort,limit),
  create:async(input:any)=>{clock+=5;const stamp=new Date(clock).toISOString();const row={...structuredClone(input),id:name.toLowerCase()+'-'+(++serial),created_date:stamp,updated_date:stamp};table(name).push(row);return structuredClone(row);},
  update:async(id:string,patch:any)=>{const row=table(name).find(item=>item.id===id);if(!row)throw Error('missing');Object.assign(row,structuredClone(patch),{updated_date:new Date(clock+=5).toISOString()});return structuredClone(row);},
  delete:async(id:string)=>{tables[name]=table(name).filter(row=>row.id!==id);return {id};},
 });
 const entities=new Proxy({},{get:(_,name:string)=>entity(name)});
 return {tables,table,service:{entities},invited:[] as string[]};
}
async function fn(file:string,db:any,state:{user:any},extra:any={}){
 const client={asServiceRole:db.service,users:{inviteUser:async(email:string)=>{db.invited.push(email);}},auth:{me:async()=>state.user}};
 const mod=await loadSource(file,{'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../shared/pilot.ts':{requestUser:async()=>state.user,randomSecret:()=>'f'.repeat(64),revokePilotEmails:async(_b:any,workspaceId:string,emails:string[])=>{for(const grant of db.table('PilotGrant'))if(grant.workspace_id===workspaceId&&emails.includes(grant.email))grant.revoked=true;},asRows:(v:any)=>Array.isArray(v)?v:v?.items||[],pilotSettings:async()=>db.table('PilotSettings')[0]||null,pilotRole:()=>'agent_user',passwordHash:async()=>'h'},...extra});
 return async(body:any,options?:any)=>{const response=await mod.default(new Request('https://engage.example/api/functions/x',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),options);const type=response.headers.get('content-type')||'';return {status:response.status,data:type.includes('json')?await response.json():null,response};};
}
const workspace=(extra:any={})=>({id:'ws1',business_name:'Synthetic Bakery Ltd',owner_email:'boss@customer.example',contact_email:'Accounts@Customer.example',contact_phone:'01632 960000',business_address:'1 Synthetic Street',website_url:'https://bakery.example',sector:'retail',admin_emails:[],member_emails:['helper@customer.example'],status:'active',created_date:'2026-11-01T10:00:00.000Z',...extra});
const audit=(db:any)=>db.table('StaffAuditEvent');

// RC2 audit decision (08/12/2026): a staff account with no role is an administrator, so a missing role never grants
// owner powers; owners are explicit, or listed in ENGAGE_PLATFORM_OWNERS. The legacy-owner expectation changed with it.
test('roles: owners and administrators, a missing role reads as administrator, requireStaffRole refuses others',async()=>{
 assert.equal(staffRole({role:'admin'}),'administrator','a staff account with no role is an administrator');
 assert.equal(staffRole(ADMIN),'administrator');assert.equal(staffRole(CUSTOMER),null);assert.equal(staffRole({role:'admin',pilot_workspace_id:'ws1'}),null);
 assert.equal(requireStaffRole(OWNER,'owner'),null);assert.equal(requireStaffRole(ADMIN),null);
 assert.equal(requireStaffRole(ADMIN,'owner')?.status,403);assert.equal(requireStaffRole(CUSTOMER)?.status,403);assert.equal(requireStaffRole(null)?.status,401);
 assert.equal(publicAccount({id:'a',email:'a@x.example',role:'admin'}).staff_role,'administrator');assert.equal(publicAccount({id:'a',email:'a@x.example',role:'admin',staff_role:'owner'}).staff_role,'owner');
 assert.equal(publicAccount({id:'a',email:'a@x.example',role:'admin',staff_role:'administrator'}).staff_role,'administrator');
 assert.equal('staff_role' in publicAccount({id:'b',email:'b@x.example',role:'user'}),false,'customers carry no staff role');
});

test('audit detail never carries secrets, and only changed fields are recorded',()=>{
 const out=redact({password:'hunter2-hunter2',salt:'s',embed_key:'kb_x',access_version:'v',nested:{api_key:'sk-test',card_number:'4111'},name:'Kept'});
 assert.deepEqual(out,{password:'[redacted]',salt:'[redacted]',embed_key:'[redacted]',access_version:'[redacted]',nested:{api_key:'[redacted]',card_number:'[redacted]'},name:'Kept'});
 assert.deepEqual(changedFields({a:1,b:2},{a:1,b:3},['a','b']),{before:{b:2},after:{b:3},changed:['b']});
});

test('suspend requires a reason, archive is owner-only, and lifecycle actions are audited with the reason',async()=>{
 const db=store({Workspace:[workspace()]}),state={user:OWNER},call=await fn('server/functions/manageCustomer/entry.ts',db,state);
 assert.equal((await call({workspaceId:'ws1',action:'suspend'})).status,400);assert.equal((await call({workspaceId:'ws1',action:'suspend',reason:'no'})).status,400);
 assert.equal(audit(db).length,0);
 const r=await call({workspaceId:'ws1',action:'suspend',reason:'Unpaid November invoice'});assert.equal(r.status,200);
 assert.equal(db.table('Workspace')[0].suspended_reason,'Unpaid November invoice');
 assert.equal(audit(db)[0].action,'customer.suspended');assert.equal(audit(db)[0].reason,'Unpaid November invoice');assert.equal(audit(db)[0].actor,OWNER.email);
 assert.doesNotMatch(audit(db)[0].detail,/access_version|f{64}/,'the new access epoch is not in the audit detail');
 await call({workspaceId:'ws1',action:'reactivate'});
 state.user=ADMIN;assert.equal((await call({workspaceId:'ws1',action:'archive',confirmName:'Synthetic Bakery Ltd'})).status,403,'administrators cannot archive');
 state.user=OWNER;assert.equal((await call({workspaceId:'ws1',action:'archive',confirmName:'Synthetic Bakery Ltd'})).status,200);
 state.user=ADMIN;assert.equal((await call({workspaceId:'ws1',action:'restore'})).status,200,'administrators can restore');
 assert.deepEqual(audit(db).map((e:any)=>e.action),['customer.suspended','customer.reactivated','customer.archived','customer.restored']);
 assert.equal(verifyStaffAudit(audit(db)).ok,true);
 state.user=CUSTOMER;assert.equal((await call({workspaceId:'ws1',action:'suspend',reason:'Customer tries'})).status,403);
});

test('company record: prefilled from the workspace, validated, revision-checked, lifecycle history and audit',async()=>{
 const db=store({Workspace:[workspace()],AdminCredential:[{id:'c1',email:'manager@detent.example',scope:'detent_admin',revoked:false,expires_at:'2099-01-01T00:00:00.000Z',full_name:'Manager'}]}),state={user:ADMIN};
 const call=await fn('server/functions/manageCustomerRecord/entry.ts',db,state);
 let r=await call({workspaceId:'ws1',action:'get'});
 assert.equal(r.status,200);const p=r.data.profile;
 assert.equal(p.saved,false);assert.equal(p.legal_name,'Synthetic Bakery Ltd');assert.equal(p.billing_contact.email,'accounts@customer.example');assert.equal(p.billing_contact.phone,'01632 960000');
 assert.equal(p.registered_address.line1,'1 Synthetic Street');assert.equal(p.website,'https://bakery.example');assert.equal(p.lifecycle_stage,'live');
 assert.ok(r.data.staff.some((s:any)=>s.email==='manager@detent.example'));
 const values={...p,company_number:'12 345 678',vat_number:'gb 123456789',account_manager:'Manager@Detent.example',tags:'Bakery, priority, bakery',region:'UK',company_size:'10-49',
  billing_address:{line1:'PO Box 1',city:'Leeds',postcode:'ls1 1aa',country:'United Kingdom'},lifecycle_stage:'at_risk'};
 assert.equal((await call({workspaceId:'ws1',action:'save',revision:0,values:{...values,account_manager:'stranger@example.com'}})).status,400,'account manager must be staff');
 assert.equal((await call({workspaceId:'ws1',action:'save',revision:0,values:{...values,region:'Mars'}})).status,400);
 assert.equal((await call({workspaceId:'ws1',action:'save',revision:0,values:{...values,billing_contact:{email:'not-an-email'}}})).status,400);
 r=await call({workspaceId:'ws1',action:'save',revision:0,values,lifecycleReason:'Usage fell by half'});
 assert.equal(r.status,200,JSON.stringify(r.data));
 const saved=r.data.profile;assert.equal(saved.company_number,'12345678');assert.equal(saved.vat_number,'GB123456789');assert.deepEqual(saved.tags,['Bakery','priority']);
 assert.equal(saved.billing_address.postcode,'LS1 1AA');assert.equal(saved.account_manager,'manager@detent.example');assert.equal(saved.revision,1);
 assert.equal(saved.lifecycle_history.at(-1).to,'at_risk');assert.equal(saved.lifecycle_history.at(-1).reason,'Usage fell by half');
 assert.deepEqual(audit(db).map((e:any)=>e.action),['customer.profile_updated','customer.lifecycle_changed']);
 assert.equal((await call({workspaceId:'ws1',action:'save',revision:0,values})).status,409,'a stale revision is refused');
 r=await call({action:'summaries'});const row=r.data.items.find((i:any)=>i.workspace_id==='ws1');
 assert.equal(row.lifecycle_stage,'at_risk');assert.equal(row.account_manager,'manager@detent.example');assert.deepEqual(row.tags,['Bakery','priority']);assert.equal(row.region,'UK');
 state.user=CUSTOMER;assert.equal((await call({workspaceId:'ws1',action:'get'})).status,403,'customers never reach the company record');
});

test('notes: add, edit own only, pin, and a timeline that merges notes, audit and lifecycle events newest first',async()=>{
 const db=store({Workspace:[workspace({suspended_at:'2026-11-05T10:00:00.000Z',suspended_by:'old@detent.example',suspended_reason:'Old suspension'})]}),state={user:ADMIN};
 const call=await fn('server/functions/manageCustomerRecord/entry.ts',db,state);
 assert.equal((await call({workspaceId:'ws1',action:'addNote',body:'  '})).status,400);
 const first=(await call({workspaceId:'ws1',action:'addNote',body:'Prefers calls after 2pm.'})).data.note;
 state.user=OWNER;const second=(await call({workspaceId:'ws1',action:'addNote',body:'Renewal due in March.'})).data.note;
 assert.equal((await call({workspaceId:'ws1',action:'editNote',noteId:first.id,body:'Changed by someone else'})).status,403,'staff edit only their own notes');
 state.user=ADMIN;assert.equal((await call({workspaceId:'ws1',action:'editNote',noteId:first.id,body:'Prefers calls after 3pm.'})).status,200);
 assert.equal((await call({workspaceId:'ws1',action:'pinNote',noteId:second.id,pinned:true})).status,200);
 const notes=(await call({workspaceId:'ws1',action:'notes'})).data.notes;
 assert.equal(notes[0].id,second.id,'pinned notes come first');assert.equal(notes[1].body,'Prefers calls after 3pm.');assert.ok(notes[1].edited_at);
 const items=(await call({workspaceId:'ws1',action:'timeline'})).data.items;
 assert.ok(items.some((i:any)=>i.kind==='note'&&i.pinned));assert.ok(items.some((i:any)=>i.kind==='lifecycle'&&i.title==='Customer suspended'&&i.body==='Old suspension'));
 assert.ok(items.some((i:any)=>i.kind==='lifecycle'&&i.title==='Customer created'));
 assert.ok(!items.some((i:any)=>i.kind==='audit'&&String(i.action).startsWith('customer.note_')),'note events appear as the notes themselves');
 for(let i=1;i<items.length;i++)assert.ok(Date.parse(items[i-1].at)>=Date.parse(items[i].at),'newest first');
 assert.deepEqual(audit(db).map((e:any)=>e.action),['customer.note_added','customer.note_added','customer.note_edited','customer.note_pinned']);
});

test('timeline does not repeat a suspension that the audit log already holds',()=>{
 const ws=workspace({suspended_at:'2026-12-01T10:00:00.000Z',suspended_reason:'x'}),events=[{id:'e1',action:'customer.suspended',at:'2026-12-01T10:00:00.050Z',actor:'a@detent.example',reason:'x'}];
 const items=buildTimeline(ws,null,[],events,{'customer.suspended':'Customer suspended'});
 assert.equal(items.filter((i:any)=>i.title==='Customer suspended').length,1);
});

test('audit log: filters by customer, actor, action and date, and Verify chain catches an edited or removed event',async()=>{
 const db=store({Workspace:[workspace(),workspace({id:'ws2',business_name:'Other Synthetic Co'})]});
 for(const [ws,actor,action] of [['ws1',OWNER,'customer.suspended'],['ws2',ADMIN,'customer.profile_updated'],['ws1',ADMIN,'customer.note_added'],['',OWNER,'staff.role_changed']] as any)await auditStaff(db.service,actor,{workspaceId:ws,action,after:{x:1},reason:'r'});
 const state={user:ADMIN},call=await fn('server/functions/manageStaffAudit/entry.ts',db,state);
 let r=await call({action:'list'});assert.equal(r.data.items.length,4);assert.equal(r.data.items[0].action,'staff.role_changed','newest first');
 assert.equal((await call({action:'list',workspaceId:'ws1'})).data.items.length,2);
 r=await call({action:'list',actor:'admin@'});assert.equal(r.data.items.length,2);assert.ok(r.data.items.every((i:any)=>i.actor===ADMIN.email));
 r=await call({action:'list',actionName:'customer.suspended'});assert.equal(r.data.items.length,1);assert.equal(r.data.items[0].customer,'Synthetic Bakery Ltd');assert.equal(r.data.items[0].label,'Customer suspended');
 const day=audit(db)[0].at.slice(0,10);
 assert.equal((await call({action:'list',from:day,to:day})).data.items.length,4);assert.equal((await call({action:'list',from:'2000-01-01',to:'2000-01-02'})).data.items.length,0);
 assert.equal((await call({action:'list',from:'07/12/2026'})).status,400);
 r=await call({action:'verify'});assert.equal(r.data.ok,true);assert.equal(r.data.checked,4);
 audit(db)[1].reason='rewritten';r=await call({action:'verify'});assert.equal(r.data.ok,false);assert.equal(r.data.brokenAt,audit(db)[1].id);
 audit(db)[1].reason='r';assert.equal((await call({action:'verify'})).data.ok,true);
 db.tables.StaffAuditEvent.splice(2,1);r=await call({action:'verify'});assert.equal(r.data.ok,false,'a removed event breaks the chain');
 state.user=CUSTOMER;assert.equal((await call({action:'list'})).status,403);
});

test('chain order checks events that share a timestamp in the order they were written',()=>{
 const a={id:'z',prev_hash:'',hash:'h1',at:'t'},b={id:'a',prev_hash:'h1',hash:'h2',at:'t'};
 assert.deepEqual(chainOrder([b,a]).map(e=>e.id),['z','a']);
});

test('admin access: only owners manage staff, new staff are administrators, the last owner is protected, all audited',async()=>{
 const db=store({AdminCredential:[{id:'cred-owner',email:'owner@detent.example',staff_role:'owner',scope:'detent_admin',revoked:false,expires_at:'2099-01-01T00:00:00.000Z',password_hash:'x',salt:'y'}]});
 const state:any={user:{...ADMIN,admin_credential_id:'none'}},call=await fn('server/functions/manageAdminAccess/entry.ts',db,state);
 let r=await call({action:'list'});assert.equal(r.status,200,'administrators can see who has access');assert.equal(r.data.items[0].staff_role,'owner','an explicit owner credential');
 assert.equal((await call({action:'issue',email:'new@detent.example'})).status,403,'administrators cannot issue access');
 state.user={...OWNER,admin_credential_id:'cred-owner'};
 assert.equal((await call({action:'setRole',email:'owner@detent.example',staffRole:'administrator'})).status,400,'nobody changes their own role');
 r=await call({action:'issue',email:'new@detent.example',fullName:'New Person',days:7});assert.equal(r.status,200);assert.equal(r.data.staff_role,'administrator');
 assert.equal(db.table('AdminCredential').find((c:any)=>c.email==='new@detent.example').staff_role,'administrator');
 assert.equal((await call({action:'setRole',email:'new@detent.example',staffRole:'superuser'})).status,400);
 assert.equal((await call({action:'setRole',email:'new@detent.example',staffRole:'owner'})).status,200);
 state.user={...OWNER,email:'new@detent.example',admin_credential_id:db.table('AdminCredential')[1].id};
 assert.equal((await call({action:'setRole',email:'owner@detent.example',staffRole:'administrator'})).status,200,'with two owners one may be demoted');
 assert.equal((await call({action:'revoke',email:'owner@detent.example'})).status,200);
 const events=audit(db);assert.deepEqual(events.map((e:any)=>e.action),['staff.access_issued','staff.role_changed','staff.role_changed','staff.access_revoked']);
 assert.ok(events.every((e:any)=>!/password|hunter|"salt"/.test(e.detail)),'no password or salt in the audit detail');
 // Owners are counted by distinct email, and the acting owner always counts, so another owner can remove an owner
 // credential while at least one owner remains; a credential and a native account for one person count once.
 const db2=store({AdminCredential:[{id:'o',email:'only@detent.example',staff_role:'owner',scope:'detent_admin',revoked:false,expires_at:'2099-01-01T00:00:00.000Z'},{id:'o2',email:'native@detent.example',staff_role:'owner',scope:'detent_admin',revoked:false,expires_at:'2099-01-01T00:00:00.000Z'}],AuthAccount:[{id:'n',email:'native@detent.example',role:'admin',verified:true}]});
 const call2=await fn('server/functions/manageAdminAccess/entry.ts',db2,{user:{...OWNER,email:'native@detent.example',admin_credential_id:'x'}});
 assert.equal((await call2({action:'revoke',email:'only@detent.example'})).status,200,'the acting owner remains, so this is not the last owner');
 assert.equal((await call2({action:'revoke',email:'native@detent.example'})).status,409,'the last owner cannot be revoked, even through a second credential');
});

test('customer users: last sign-in, deactivate and reactivate without deleting, resend invitation, all audited',async()=>{
 const db=store({Workspace:[workspace(),workspace({id:'ws2',business_name:'Shared Co',owner_email:'x@shared.example',member_emails:['shared@customer.example']})],
  AuthAccount:[{id:'acc-helper',email:'helper@customer.example',role:'user',verified:true,last_login_at:'2026-12-01T08:00:00.000Z',session_version:'v1'},{id:'acc-invited',email:'invited@customer.example',role:'user',invited:true,verified:false},{id:'acc-shared',email:'shared@customer.example',role:'user',verified:true}],
  PilotGrant:[{id:'g1',workspace_id:'ws1',email:'helper@customer.example',last_login_at:'2026-12-03T08:00:00.000Z'}]});
 db.table('Workspace')[0].member_emails.push('invited@customer.example','shared@customer.example');
 const state={user:ADMIN},call=await fn('server/functions/manageWorkspaceUsers/entry.ts',db,state);
 let users=(await call({workspaceId:'ws1',action:'list'})).data.users;
 const helper=users.find((u:any)=>u.email==='helper@customer.example');assert.equal(helper.last_login_at,'2026-12-03T08:00:00.000Z','the later of account and pilot sign-in');
 assert.equal(users.find((u:any)=>u.email==='invited@customer.example').account_status,'Invited');
 assert.equal((await call({workspaceId:'ws1',action:'deactivate',email:'boss@customer.example'})).status,400,'the primary admin is not deactivated');
 assert.equal((await call({workspaceId:'ws1',action:'deactivate',email:'shared@customer.example'})).status,409,'an account shared with another customer is not deactivated');
 assert.equal((await call({workspaceId:'ws1',action:'deactivate',email:'helper@customer.example',reason:'Left the business'})).status,200);
 const account=db.table('AuthAccount')[0];assert.equal(account.disabled,true);assert.notEqual(account.session_version,'v1','current sessions end');
 assert.equal(db.table('PilotGrant')[0].revoked,true);assert.ok(db.table('Workspace')[0].member_emails.includes('helper@customer.example'),'access is kept, not deleted');
 users=(await call({workspaceId:'ws1',action:'list'})).data.users;assert.equal(users.find((u:any)=>u.email==='helper@customer.example').account_status,'Deactivated');
 assert.equal((await call({workspaceId:'ws1',action:'invite',email:'helper@customer.example'})).status,409);
 assert.equal((await call({workspaceId:'ws1',action:'reactivate',email:'helper@customer.example'})).status,200);assert.equal(account.disabled,false);
 const resend=await call({workspaceId:'ws1',action:'invite',email:'invited@customer.example'});assert.match(resend.data.notice,/again/);assert.deepEqual(db.invited,['invited@customer.example']);
 assert.deepEqual(audit(db).map((e:any)=>e.action),['customer.user_deactivated','customer.user_reactivated','customer.user_invited']);
 assert.equal(audit(db)[0].reason,'Left the business');
});

test('data export: owner only, reason required, background job, a valid zip without secrets, and the link expires',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'engage-export-')),previous=process.env.STORAGE_PATH;process.env.STORAGE_PATH=dir;
 try{
  const db=store({Workspace:[workspace({embed_key:'kb_secret_embed',access_version:'secret-epoch',openai_api_key:'sk-should-not-leak'})],
   Conversation:[{id:'c1',workspace_id:'ws1',preview:'Hello',created_date:'2026-12-01T00:00:00.000Z'},{id:'c2',workspace_id:'other',preview:'Not this customer',created_date:'2026-12-01T00:00:00.000Z'}],
   Message:[{id:'m1',workspace_id:'ws1',conversation_id:'c1',role:'visitor',content:'Do you sell sourdough?',created_date:'2026-12-01T00:00:01.000Z'}],
   LeadRequest:[{id:'l1',workspace_id:'ws1',name:'Synthetic Visitor',email:'visitor@example.invalid',created_date:'2026-12-01T00:00:02.000Z'}],
   Booking:[{id:'b1',workspace_id:'ws1',slot_start:'2026-12-10T10:00:00.000Z',created_date:'2026-12-01T00:00:03.000Z'}],
   KnowledgeSource:[{id:'k1',workspace_id:'ws1',title:'Price list',created_date:'2026-12-01T00:00:04.000Z'}]});
  const queued:any[]=[],enqueue=async(input:any)=>{queued.push(input);const job=await db.service.entities.BackgroundJob.create({workspace_id:input.workspace.id,type:input.type,status:'queued',payload:input.payload});return {job,duplicate:false};};
  const state={user:ADMIN},call=await fn('server/functions/manageCustomerExport/entry.ts',db,state);
  assert.equal((await call({workspaceId:'ws1',action:'start',reason:'SAR ref 42'},{enqueue})).status,403,'administrators cannot export');
  state.user=OWNER;assert.equal((await call({workspaceId:'ws1',action:'start'},{enqueue})).status,400,'a reason is required');
  const started=await call({workspaceId:'ws1',action:'start',reason:'SAR ref 42'},{enqueue});assert.equal(started.status,200);assert.equal(queued[0].type,'customer_export');
  const job=db.table('BackgroundJob')[0];
  assert.equal((await call({workspaceId:'ws1',action:'download',jobId:job.id})).status,409,'not ready yet');
  // The worker side: what the customer_export job handler runs.
  const steps:any[]=[];const result=await runCustomerExport(db.service,db.table('Workspace')[0],{cancelled:()=>false,step:async(stage:string,progress:any)=>steps.push([stage,progress])});
  assert.ok(steps.length>=10);Object.assign(job,{status:'completed',result,finished_at:new Date().toISOString()});
  const listed=(await call({workspaceId:'ws1',action:'list'})).data.items[0];assert.equal(listed.downloadable,true);assert.equal('file' in listed,false,'the file name is never sent to the browser');
  const download=await call({workspaceId:'ws1',action:'download',jobId:job.id});assert.equal(download.status,200);assert.equal(download.response.headers.get('content-type'),'application/zip');
  const zip=Buffer.from(await download.response.arrayBuffer());
  // Read the zip back through its central directory.
  const end=zip.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06])),count=zip.readUInt16LE(end+10);let at=zip.readUInt32LE(end+16);const files:Record<string,string>={};
  for(let i=0;i<count;i++){const size=zip.readUInt32LE(at+20),nameLength=zip.readUInt16LE(at+28),offset=zip.readUInt32LE(at+42),name=zip.subarray(at+46,at+46+nameLength).toString();const local=offset+30+zip.readUInt16LE(offset+26)+zip.readUInt16LE(offset+28);const data=inflateRawSync(zip.subarray(local,local+size));assert.equal(crc32(data),zip.readUInt32LE(at+16));files[name]=data.toString('utf8');at+=46+nameLength+zip.readUInt16LE(at+30)+zip.readUInt16LE(at+32);}
  for(const name of ['settings.json','conversations.json','messages.json','leads.json','bookings.json','knowledge-sources.json','README.txt'])assert.ok(name in files,name);
  assert.equal(JSON.parse(files['conversations.json']).length,1,'only this customer');assert.match(files['messages.json'],/sourdough/);
  const all=Object.values(files).join('\n');assert.doesNotMatch(all,/kb_secret_embed|secret-epoch|sk-should-not-leak/);
  assert.deepEqual(audit(db).map((e:any)=>e.action),['customer.export_requested','customer.export_downloaded']);assert.equal(audit(db)[0].reason,'SAR ref 42');
  job.result={...job.result,expires_at:new Date(Date.now()-1000).toISOString()};
  assert.equal((await call({workspaceId:'ws1',action:'download',jobId:job.id})).status,410,'an expired link is refused');
  await assert.rejects(readFile(path.join(dir,'exports',result.file+'.zip')),'the expired archive is deleted');
  assert.equal(publicExport(job).downloadable,false);
 }finally{if(previous===undefined)delete process.env.STORAGE_PATH;else process.env.STORAGE_PATH=previous;await rm(dir,{recursive:true,force:true});}
});

test('staff actions elsewhere are audited: AI settings, staff controls and staff edits of assistant settings, never customer edits',async()=>{
 const db=store({Workspace:[workspace()]}),state={user:OWNER};
 const ai=await fn('server/functions/configureTenantAI/entry.ts',db,state);
 const {tenantAI}=await import('../../server/shared/ai.ts');db.table('Workspace')[0].voice_enabled_initial=tenantAI(db.table('Workspace')[0]).voice_enabled;
 const key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='synthetic-test-key';
 try{const r=await ai({workspaceId:'ws1',settings:{voice_enabled:!db.table('Workspace')[0].voice_enabled_initial}});assert.equal(r.status,200,JSON.stringify(r.data));}finally{if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
 assert.ok(audit(db).some((e:any)=>e.action==='customer.ai_settings_saved'));
 const controls=await fn('server/functions/manageStaffControls/entry.ts',db,state);
 assert.equal((await controls({workspaceId:'ws1',action:'save',values:{daily_message_limit:250}})).status,200);
 const settings=await fn('server/functions/updateAgentSettings/entry.ts',db,state,{'../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:structuredClone(db.table('Workspace')[0])})}});
 assert.equal((await settings({workspaceId:'ws1',settings:{agent_name:'Crumb'}})).status,200);
 state.user=CUSTOMER;assert.equal((await settings({workspaceId:'ws1',settings:{agent_name:'Crust'}})).status,200);
 const actions=audit(db).map((e:any)=>e.action);
 assert.ok(actions.includes('customer.staff_controls_saved'));assert.ok(actions.includes('customer.settings_saved_by_staff'));
 assert.equal(actions.filter((a:string)=>a==='customer.settings_saved_by_staff').length,1,'the customer’s own edit is not a staff audit event');
 assert.equal(verifyStaffAudit(chainOrder(audit(db))).ok,true);
});

test('helpers: tags, lifecycle and validation messages, and the audit log and export run without a workspace lock',()=>{
 assert.deepEqual(normaliseTags(' a, B ,b,,c'),['a','B','c']);assert.throws(()=>normaliseTags(Array.from({length:21},(_,i)=>'t'+i)),/20 tags/);
 assert.equal(derivedLifecycle({customer_state:'archived'}),'churned');assert.equal(derivedLifecycle({onboarding:{status:'draft'}}),'onboarding');
 assert.equal(prefillProfile(workspace()).trading_name,'Synthetic Bakery Ltd');
 assert.throws(()=>profileInput({legal_name:'',trading_name:''},new Set()),/legal name/);
 assert.throws(()=>profileInput({legal_name:'A',lifecycle_stage:'live',website:'not a url'},new Set()),/website/);
 assert.equal(lockKeyFor('manageStaffAudit',{},'x'),null);assert.equal(lockKeyFor('manageCustomerExport',{workspaceId:'ws1'},'x'),null);
 assert.equal(lockKeyFor('manageCustomerRecord',{workspaceId:'ws1'},'x'),'ws1');
});

// v0.7 audit order: two staff actions in the same millisecond keep the order they happened in (kill.test C1 failed
// now and then because a listing by created_date put them in random id order).
test('audit events in the same millisecond get strictly increasing times, and older tied events read in chain order',()=>{
 const now=Date.parse('2026-12-08T00:20:00.000Z');
 assert.equal(nextAuditAt('',now),'2026-12-08T00:20:00.000Z');
 assert.equal(nextAuditAt('2026-12-08T00:20:00.000Z',now),'2026-12-08T00:20:00.001Z','same millisecond: one later');
 assert.equal(nextAuditAt('2026-12-08T00:20:00.005Z',now),'2026-12-08T00:20:00.006Z','a clock step back never reorders');
 assert.equal(nextAuditAt('2026-12-08T00:19:59.000Z',now),'2026-12-08T00:20:00.000Z');
 // Events saved before the rule, all at the same time and listed in random id order, read in chain order.
 const at='2026-12-08T00:20:00.000Z',chain:any[]=[];let prev='';
 for(const [i,action] of ['kill_switch.detent.off','kill_switch.customer.off','kill_switch.detent.on','kill_switch.customer.on'].entries()){const event={id:'z'+(9-i),action,at,prev_hash:prev};const hash=auditHash(prev,event);chain.push({...event,hash});prev=hash;}
 const shuffled=[chain[2],chain[0],chain[3],chain[1]];
 assert.deepEqual(auditOrder(shuffled,{asc:true}).map((e:any)=>e.action),chain.map(e=>e.action));
 assert.deepEqual(auditOrder(shuffled).map((e:any)=>e.action),chain.map(e=>e.action).reverse(),'newest first by default');
});
