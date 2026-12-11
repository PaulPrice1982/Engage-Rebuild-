// build5 users (11/12/2026): customer admins manage their own users from the portal (functions/manageTenantUsers),
// with the same rules as Detent staff (shared/workspace-users.ts) except changing the primary admin. Invitations last
// seven days, can be withdrawn, and resending replaces the link; an expired, withdrawn, replaced or used link never lets
// anyone register or sign in. Every change is audited with who made it. Runs the real API on a throwaway SQLite
// database with the local email outbox. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {loadSource} from './helpers/load-source.ts';

const dir=mkdtempSync(join(tmpdir(),'engage-tenant-users-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CUSTOMER_CARE:'off'});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const inv=await import('../../server/shared/invitations.ts');
const nav=await import('../../src/lib/workspaceNavigation.js');
const help=await import('../../server/shared/help-sections.ts');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
let base='';
const password='users-'+randomBytes(12).toString('hex');
async function start(){if(base)return base;const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);base='http://127.0.0.1:'+(server.address() as any).port;return base;}
const post=async(path:string,body:any,token='')=>{const response=await fetch(await start()+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});return {status:response.status,data:await response.json().catch(()=>({})) as any};};
const login=async(email:string,pass=password)=>post('/api/auth/login',{email,password:pass});
async function account(email:string,extra:any={}){
 return store.entity('AuthAccount').create({email,password_hash:await auth.passwordHash(password),role:'user',verified:true,session_version:auth.secret(),...extra});
}
async function signIn(email:string,extra:any={}){await account(email,extra);const r=await login(email);assert.equal(r.status,200,'sign in '+email);return r.data.access_token as string;}
let n=0;
async function customer(extra:any={}){
 n++;const owner='owner'+n+'@users.invalid';
 const ws=await store.entity('Workspace').create({business_name:'Synthetic Florist '+n,owner_email:owner,admin_emails:[],member_emails:[],status:'active',customer_state:'active',access_mode:'public',embed_key:'kb_users'+randomBytes(8).toString('hex'),...extra});
 return {ws,owner};
}
const tenant=(token:string,body:any)=>post('/api/functions/manageTenantUsers',body,token);
const staffCall=(token:string,body:any)=>post('/api/functions/manageWorkspaceUsers',body,token);
const outbox=()=>{try{return readdirSync(join(dir,'local','outbox')).sort().map(name=>JSON.parse(readFileSync(join(dir,'local','outbox',name),'utf8')));}catch{return [];}};
const lastMailTo=(email:string)=>outbox().filter(m=>m.to===email).at(-1);
const tokenFrom=(mail:any)=>/token=([a-f0-9]{64})/.exec(mail?.body||'')?.[1]||'';
const codeFrom=(mail:any)=>/code is (\d{6})/.exec(mail?.body||'')?.[1]||'';
const status=async(token:string)=>(await post('/api/auth/invitation-status',{token})).data;
// Moves every invitation link for an email back in time, so a resend is not held by the one-minute cooldown.
const age=async(email:string,ms=120_000)=>{for(const row of await store.entity('AuthChallenge').filter({email,purpose:'invite'},undefined,200))await store.entity('AuthChallenge').update(row.id,{sent_at:new Date(Date.parse(row.sent_at||row.created_date)-ms).toISOString()});};
const accountOf=async(email:string)=>(await store.entity('AuthAccount').filter({email},undefined,1))[0];
const detail=(e:any)=>JSON.parse(e.detail||'{}');
const events=async(wsId:string)=>(await store.entity('StaffAuditEvent').filter({workspace_id:wsId},'created_date',200));
let staffToken='';
const staff=async()=>staffToken||=(await signIn('staff@detent.invalid',{role:'admin',staff_role:'owner'}));

test('invitation rules: seven days, withdrawn and expired block, legacy invitations expire seven days after sending',()=>{
 const now=Date.parse('2026-12-11T09:00:00.000Z'),day=86400000;
 assert.equal(inv.INVITATION_DAYS,7);
 assert.equal(inv.invitationState({invited:true,verified:false,invite_expires_at:new Date(now+day).toISOString()},now),'pending');
 assert.equal(inv.invitationState({invited:true,verified:false,invite_expires_at:new Date(now-1).toISOString()},now),'expired');
 assert.equal(inv.invitationState({invited:true,verified:false,invite_withdrawn_at:'2026-12-10T00:00:00.000Z'},now),'withdrawn');
 assert.equal(inv.invitationState({invited:true,verified:true},now),'none','an accepted invitation is no longer an invitation');
 assert.equal(inv.invitationState({invited:true,verified:false,created_date:new Date(now-8*day).toISOString()},now),'expired','a legacy invitation lasts seven days from creation');
 assert.equal(inv.invitationState({invited:true,verified:false,created_date:new Date(now-6*day).toISOString()},now),'pending');
 const account={invited:true,verified:false,invite_expires_at:new Date(now+day).toISOString()},row={expires_at:new Date(now+day).toISOString()};
 assert.equal(inv.invitationLinkStatus(row,account,now),'valid');
 assert.equal(inv.invitationLinkStatus({...row,replaced_at:'x'},account,now),'replaced');
 assert.equal(inv.invitationLinkStatus({...row,used_at:'x'},account,now),'used');
 assert.equal(inv.invitationLinkStatus(null,account,now),'invalid');
 assert.equal(inv.invitationLinkStatus(row,{...account,disabled:true},now),'deactivated');
 for(const key of Object.keys(inv.INVITATION_MESSAGES))assert.doesNotMatch(inv.INVITATION_MESSAGES[key],/—|reach out|leverage|seamless/i);
});

test('a customer admin manages users in their own workspace; every change is audited with who made it',async()=>{
 const {ws,owner}=await customer();await account(owner);
 const admin='admin1@users.invalid';await store.entity('Workspace').update(ws.id,{admin_emails:[admin]});
 const token=await signIn(admin);
 let r=await tenant(token,{workspaceId:ws.id,action:'add',email:' New.Person@Users.invalid ',role:'agent_user'});
 assert.equal(r.status,200);assert.deepEqual(r.data.changes.member_emails,['new.person@users.invalid']);
 assert.equal(r.data.workspace,undefined,'a customer admin never gets the whole workspace record back');assert.doesNotMatch(JSON.stringify(r.data),/kb_users/);
 r=await tenant(token,{workspaceId:ws.id,action:'invite',email:'new.person@users.invalid'});assert.equal(r.status,200);assert.match(r.data.notice,/7 days/);
 const mail=lastMailTo('new.person@users.invalid');assert.ok(tokenFrom(mail),'the invitation email holds a link');assert.match(mail.body,/invite=1/);assert.match(mail.body,/expires on \d{2}\/\d{2}\/\d{4}/);
 const created=await accountOf('new.person@users.invalid');
 const days=(Date.parse(created.invite_expires_at)-Date.parse(created.invite_sent_at))/86400000;assert.equal(days,7,'the invitation lasts seven days');
 assert.equal(created.invited_workspace_id,ws.id);assert.equal(created.invited_by,admin);
 r=await tenant(token,{workspaceId:ws.id,action:'list'});
 const listed=r.data.users.find((u:any)=>u.email==='new.person@users.invalid');assert.equal(listed.account_status,'Invited');assert.ok(listed.invitation_expires_at);
 assert.equal(r.data.my_role,'customer_admin');assert.equal(r.data.can_transfer,false);assert.equal(r.data.users.find((u:any)=>u.email===admin).you,true);
 r=await tenant(token,{workspaceId:ws.id,action:'update',email:'new.person@users.invalid',role:'customer_admin'});assert.equal(r.status,200);
 r=await tenant(token,{workspaceId:ws.id,action:'remove',email:'new.person@users.invalid',reason:'Joined by mistake'});assert.equal(r.status,200);
 const saved=await store.entity('Workspace').get(ws.id);assert.deepEqual(saved.admin_emails,[admin]);assert.deepEqual(saved.member_emails,[]);
 const audit=await events(ws.id);
 assert.deepEqual(audit.map((e:any)=>e.action),['customer.user_added','customer.user_invited','customer.user_role_changed','customer.user_removed']);
 for(const e of audit){assert.equal(e.actor,admin);assert.equal(detail(e).by,'customer_admin');assert.ok(e.at);}
 assert.deepEqual(detail(audit[2]).before,{email:'new.person@users.invalid',role:'agent_user'});assert.deepEqual(detail(audit[2]).after,{email:'new.person@users.invalid',role:'customer_admin'});
 assert.equal(audit[3].reason,'Joined by mistake');
 // The customer admin's own change history, and the same events in the Detent staff audit log.
 const history=(await tenant(token,{workspaceId:ws.id,action:'history'})).data.items;
 assert.equal(history.length,4);assert.ok(history.every((i:any)=>i.by==='customer_admin'&&i.actor===admin&&i.label));
 const s=await staff();const log=(await post('/api/functions/manageStaffAudit',{action:'list',workspaceId:ws.id},s)).data.items;
 assert.ok(log.some((i:any)=>i.action==='customer.user_removed'&&i.detail.by==='customer_admin'&&i.actor===admin),'staff see the customer admin change in the audit log');
 // A staff change shows to the customer as Detent staff, without the staff reason.
 await staffCall(s,{workspaceId:ws.id,action:'add',email:'helper@users.invalid',role:'agent_user'});
 await staffCall(s,{workspaceId:ws.id,action:'remove',email:'helper@users.invalid',reason:'Internal note'});
 const mixed=(await tenant(token,{workspaceId:ws.id,action:'history'})).data.items;
 const byStaff=mixed.find((i:any)=>i.action==='customer.user_removed'&&i.by==='detent_staff');
 assert.equal(byStaff.actor,'Detent staff');assert.equal(byStaff.reason,'');
 assert.equal(detail((await events(ws.id)).at(-1)).by,'detent_staff');
});

test('tenant isolation: no access to another customer, and the same answer as a workspace that does not exist',async()=>{
 const a=await customer(),b=await customer({member_emails:['victim@users.invalid']});
 const tokenA=await signIn(a.owner);
 for(const action of ['list','history','add','remove','invite','withdraw','deactivate']){
  const r=await tenant(tokenA,{workspaceId:b.ws.id,action,email:'victim@users.invalid',role:'customer_admin'});
  assert.equal(r.status,403,'cross-tenant '+action);assert.equal(r.data.error,'You do not have access to this.');
 }
 const missing=await tenant(tokenA,{workspaceId:'no-such-workspace',action:'list'});assert.equal(missing.status,403);assert.equal(missing.data.error,'You do not have access to this.');
 const after=await store.entity('Workspace').get(b.ws.id);assert.deepEqual(after.member_emails,['victim@users.invalid']);assert.deepEqual(after.admin_emails,[]);
 assert.equal((await events(b.ws.id)).length,0,'nothing was written for the other customer');
 // An assistant user of A, and A's owner on the staff endpoint, are refused too.
 await store.entity('Workspace').update(a.ws.id,{member_emails:['agent@users.invalid']});
 const agent=await signIn('agent@users.invalid');
 assert.equal((await tenant(agent,{workspaceId:a.ws.id,action:'list'})).status,403,'an assistant user cannot manage users');
 assert.equal((await staffCall(tokenA,{workspaceId:a.ws.id,action:'list'})).status,403,'a customer cannot use the staff endpoint');
 // A suspended customer's admins cannot manage users.
 await store.entity('Workspace').update(a.ws.id,{customer_state:'suspended'});
 assert.equal((await tenant(tokenA,{workspaceId:a.ws.id,action:'list'})).status,403);
 assert.equal((await tenant('',{workspaceId:a.ws.id,action:'list'})).status,401);
});

test('role limits: never above your own role, never the primary admin, never the owner transfer',async()=>{
 const {ws,owner}=await customer({admin_emails:['admin2@users.invalid'],member_emails:['member2@users.invalid']});await account(owner);await account('member2@users.invalid');
 const admin=await signIn('admin2@users.invalid'),primary=await signIn(owner,{});
 let r=await tenant(admin,{workspaceId:ws.id,action:'add',email:'boss2@users.invalid',role:'primary_admin'});assert.equal(r.status,403);assert.match(r.data.error,/higher than your own/);
 r=await tenant(primary,{workspaceId:ws.id,action:'add',email:'boss2@users.invalid',role:'primary_admin'});assert.equal(r.status,400,'primary admin is not a role anyone can grant');
 r=await tenant(admin,{workspaceId:ws.id,action:'transfer',email:'admin2@users.invalid'});assert.equal(r.status,403);assert.match(r.data.error,/Only Detent/);
 r=await tenant(primary,{workspaceId:ws.id,action:'transfer',email:'admin2@users.invalid'});assert.equal(r.status,403,'even the primary admin cannot transfer ownership');
 for(const action of ['remove','deactivate','update']){r=await tenant(admin,{workspaceId:ws.id,action,email:owner,role:'agent_user'});assert.equal(r.status,403,'a customer admin cannot '+action+' the primary admin');}
 r=await tenant(admin,{workspaceId:ws.id,action:'deactivate',email:'admin2@users.invalid'});assert.equal(r.status,400);assert.match(r.data.error,/your own account/);
 const saved=await store.entity('Workspace').get(ws.id);assert.equal(saved.owner_email,owner);assert.deepEqual(saved.admin_emails,['admin2@users.invalid']);
 // A customer admin can deactivate and reactivate an assistant user; one Detent deactivated stays with Detent.
 r=await tenant(admin,{workspaceId:ws.id,action:'deactivate',email:'member2@users.invalid',reason:'On leave'});assert.equal(r.status,200);
 assert.equal((await accountOf('member2@users.invalid')).deactivated_by_type,'customer_admin');
 assert.equal((await login('member2@users.invalid')).status,401,'a deactivated user cannot sign in');
 r=await tenant(admin,{workspaceId:ws.id,action:'reactivate',email:'member2@users.invalid'});assert.equal(r.status,200);
 const s=await staff();assert.equal((await staffCall(s,{workspaceId:ws.id,action:'deactivate',email:'member2@users.invalid'})).status,200);
 r=await tenant(admin,{workspaceId:ws.id,action:'reactivate',email:'member2@users.invalid'});assert.equal(r.status,403);assert.match(r.data.error,/deactivated by Detent/);
 assert.equal((await accountOf('member2@users.invalid')).disabled,true);
});

test('the last active admin cannot be removed, demoted or deactivated, by a customer admin or by staff',async()=>{
 const {ws,owner}=await customer({admin_emails:['c1@users.invalid','c2@users.invalid']});
 await account(owner,{disabled:true});// the primary admin's account is deactivated, so only the customer admins count
 const c1=await signIn('c1@users.invalid');await account('c2@users.invalid');
 assert.equal((await tenant(c1,{workspaceId:ws.id,action:'update',email:'c2@users.invalid',role:'agent_user'})).status,200,'another admin remains');
 let r=await tenant(c1,{workspaceId:ws.id,action:'update',email:'c1@users.invalid',role:'agent_user'});assert.equal(r.status,409);assert.match(r.data.error,/last active admin/);
 r=await tenant(c1,{workspaceId:ws.id,action:'remove',email:'c1@users.invalid'});assert.equal(r.status,409);
 r=await staffCall(await staff(),{workspaceId:ws.id,action:'remove',email:'c1@users.invalid'});assert.equal(r.status,409,'staff are held to the same rule');
 assert.deepEqual((await store.entity('Workspace').get(ws.id)).admin_emails,['c1@users.invalid']);
});

test('invitations: resending replaces the link, withdrawn and expired links let no one register or sign in, and say so',async()=>{
 const {ws,owner}=await customer({member_emails:['joiner@users.invalid']});const admin=await signIn(owner);
 const email='joiner@users.invalid',send=()=>tenant(admin,{workspaceId:ws.id,action:'invite',email});
 assert.equal((await send()).status,200);const first=tokenFrom(lastMailTo(email));
 assert.equal((await status(first)).status,'valid');
 await age(email);assert.equal((await send()).status,200);const second=tokenFrom(lastMailTo(email));assert.notEqual(first,second);
 let s=await status(first);assert.equal(s.status,'replaced');assert.match(s.message,/newer invitation/);
 let r=await post('/api/auth/reset-password',{resetToken:first,newPassword:'a-long-new-password-1'});assert.equal(r.status,400);assert.match(r.data.error,/newer invitation/);
 // Withdraw: the link, the register page, an email code and a password reset all stop working.
 r=await tenant(admin,{workspaceId:ws.id,action:'withdraw',email});assert.equal(r.status,200);
 s=await status(second);assert.equal(s.status,'withdrawn');assert.match(s.message,/withdrawn/);
 r=await post('/api/auth/reset-password',{resetToken:second,newPassword:'a-long-new-password-1'});assert.equal(r.status,400);assert.match(r.data.error,/withdrawn/);
 r=await post('/api/auth/register',{email,password:'a-long-new-password-1'});assert.equal(r.status,403);assert.match(r.data.error,/withdrawn/);
 const mails=outbox().length;await post('/api/auth/reset-password-request',{email});assert.equal(outbox().length,mails,'no reset link for a withdrawn invitation');
 assert.equal((await login(email,'a-long-new-password-1')).status,401);
 let listed=(await tenant(admin,{workspaceId:ws.id,action:'list'})).data.users.find((u:any)=>u.email===email);assert.equal(listed.account_status,'Invitation withdrawn');
 assert.ok((await events(ws.id)).some((e:any)=>e.action==='customer.invitation_withdrawn'&&detail(e).by==='customer_admin'&&detail(e).before.invitation==='pending'));
 // A new invitation after withdrawal works again; then it expires.
 await age(email);assert.equal((await send()).status,200);const third=tokenFrom(lastMailTo(email));assert.equal((await status(third)).status,'valid');
 const acc=await accountOf(email),past=new Date(Date.now()-60000).toISOString();
 await store.entity('AuthAccount').update(acc.id,{invite_expires_at:past});
 for(const row of await store.entity('AuthChallenge').filter({email,purpose:'invite'},undefined,20))await store.entity('AuthChallenge').update(row.id,{expires_at:past});
 s=await status(third);assert.equal(s.status,'expired');assert.match(s.message,/expired.*7 days/);
 r=await post('/api/auth/reset-password',{resetToken:third,newPassword:'a-long-new-password-1'});assert.equal(r.status,400);assert.match(r.data.error,/expired/);
 r=await post('/api/auth/register',{email,password:'a-long-new-password-1'});assert.equal(r.status,403);assert.match(r.data.error,/expired/);
 listed=(await tenant(admin,{workspaceId:ws.id,action:'list'})).data.users.find((u:any)=>u.email===email);assert.equal(listed.account_status,'Invitation expired');
 // Send a new one and accept it: the link sets the password once, then reads as used.
 await age(email);assert.equal((await send()).status,200);const fourth=tokenFrom(lastMailTo(email));
 r=await post('/api/auth/reset-password',{resetToken:fourth,newPassword:'a-long-new-password-1'});assert.equal(r.status,200);
 assert.equal((await status(fourth)).status,'used');assert.equal((await status(third)).status,'used');
 assert.equal((await login(email,'a-long-new-password-1')).status,200,'the invited person signs in');
 r=await post('/api/auth/reset-password',{resetToken:fourth,newPassword:'another-long-password-2'});assert.equal(r.status,400);assert.match(r.data.error,/already been used/);
 assert.equal((await tenant(admin,{workspaceId:ws.id,action:'withdraw',email})).status,400,'an accepted invitation cannot be withdrawn');
 assert.equal((await status('f'.repeat(64))).status,'invalid');
 r=await post('/api/auth/reset-password',{resetToken:'e'.repeat(64),newPassword:'a-long-new-password-1'});assert.equal(r.status,400);assert.equal(r.data.error,'Reset link is invalid or expired.','an unknown link keeps the ordinary reset wording');
});

test('an invitation withdrawn after registering stops the email code from completing sign-up',async()=>{
 const {ws,owner}=await customer({member_emails:['late@users.invalid']});const admin=await signIn(owner);
 await tenant(admin,{workspaceId:ws.id,action:'invite',email:'late@users.invalid'});
 assert.equal((await post('/api/auth/register',{email:'late@users.invalid',password:'a-long-new-password-1'})).status,200,'an open invitation lets them register');
 const code=codeFrom(lastMailTo('late@users.invalid'));assert.ok(code);
 await tenant(admin,{workspaceId:ws.id,action:'withdraw',email:'late@users.invalid'});
 const r=await post('/api/auth/verify-otp',{email:'late@users.invalid',otpCode:code});assert.ok([400,403].includes(r.status));
 assert.notEqual((await accountOf('late@users.invalid')).verified,true);
 assert.equal((await login('late@users.invalid','a-long-new-password-1')).status,401);
});

test('pilot share links and Detent staff accounts are refused on the customer endpoint',async()=>{
 const state:any={user:null};
 const mod=await loadSource('server/functions/manageTenantUsers/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:{Workspace:{get:async()=>({id:'w',owner_email:'p@x.invalid'})}}}})},
  '../../shared/pilot.ts':{requestUser:async()=>state.user,revokePilotEmails:async()=>{},randomSecret:()=>'f'.repeat(64)}});
 const call=async()=>{const response=await mod.default(new Request('https://engage.example/api/functions/manageTenantUsers',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:'w',action:'list'})}));return {status:response.status,data:await response.json()};};
 state.user={email:'p@x.invalid',role:'user',pilot_workspace_id:'w',pilot_role:'customer_admin'};let r=await call();assert.equal(r.status,403);assert.match(r.data.error,/Pilot access/);
 state.user={email:'p@x.invalid',role:'admin'};r=await call();assert.equal(r.status,403);assert.match(r.data.error,/Command Centre/);
});

test('the Users page is a customer page with its own help, and staff keep Team access',()=>{
 assert.ok(nav.workspaceSections(false).some((s:any)=>s.id==='people'));assert.ok(!nav.workspaceSections(true).some((s:any)=>s.id==='people'));
 assert.ok(nav.PORTAL_GROUPS.find((g:any)=>g.id==='settings').sections.includes('people'));assert.ok(nav.STAFF_PORTAL_GROUP.sections.includes('users'));
 assert.equal(help.screenLabel('people'),'Users');assert.equal(help.sectionGuides('people')[0],'customer-users');
 const articles=JSON.parse(readFileSync('server/content/engage-help.json','utf8'));
 const guide=articles.find((a:any)=>a.key==='customer-users');assert.ok(guide);assert.equal(guide.reviewed_at,'2026-12-11');
 assert.match(guide.body,/7 days/);assert.match(guide.body,/Withdraw invitation/);assert.match(guide.body,/last one/);
 for(const key of ['customer-users','staff-customer-users','account-login'])assert.doesNotMatch(articles.find((a:any)=>a.key===key).body,/—|reach out|leverage|seamless|robust|delve|comprehensive|empower|solutions/i);
});

