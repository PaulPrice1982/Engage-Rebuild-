// build5 users, auditor fixes U-1 to U-3 (11/12/2026). Kept apart from tenant-users.test.ts so each file has its own
// throwaway database and sign-in rate limit. Customer admins manage their own users from the portal (functions/manageTenantUsers),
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

const dir=mkdtempSync(join(tmpdir(),'engage-tenant-users-fixes-'));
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

// build5 fix U-1: invitation state is per business, so one business's withdraw or resend never affects another's.
test('two businesses invite the same email: one withdrawing or resending never touches the other invitation',async()=>{
 const email='shared.joiner@users.invalid';
 const a=await customer({member_emails:[email]}),b=await customer({member_emails:[email]});
 const adminA=await signIn(a.owner),adminB=await signIn(b.owner);
 assert.equal((await tenant(adminA,{workspaceId:a.ws.id,action:'invite',email})).status,200);const linkA=tokenFrom(lastMailTo(email));
 assert.equal((await tenant(adminB,{workspaceId:b.ws.id,action:'invite',email})).status,200);const linkB=tokenFrom(lastMailTo(email));
 assert.equal((await status(linkA)).status,'valid','B sending its own invitation does not replace A\'s link');
 await age(email);assert.equal((await tenant(adminB,{workspaceId:b.ws.id,action:'invite',email})).status,200);const linkB2=tokenFrom(lastMailTo(email));
 assert.equal((await status(linkB)).status,'replaced');assert.equal((await status(linkA)).status,'valid','B resending does not replace A\'s link');
 assert.equal((await tenant(adminB,{workspaceId:b.ws.id,action:'withdraw',email})).status,200);
 assert.equal((await status(linkB2)).status,'withdrawn');assert.equal((await status(linkA)).status,'valid','B withdrawing does not withdraw A\'s invitation');
 const listed=async(token:string,ws:any)=>(await tenant(token,{workspaceId:ws.id,action:'list'})).data.users.find((u:any)=>u.email===email).account_status;
 assert.equal(await listed(adminA,a.ws),'Invited');assert.equal(await listed(adminB,b.ws),'Invitation withdrawn');
 assert.equal((await accountOf(email)).invite_withdrawn_at||'','','the shared account itself is not marked withdrawn');
 // The person can still join through A's invitation.
 const r=await post('/api/auth/reset-password',{resetToken:linkA,newPassword:'a-long-new-password-1'});assert.equal(r.status,200);
 assert.equal((await login(email,'a-long-new-password-1')).status,200);
 // And once every business has withdrawn, nothing lets them in.
 const other='second.shared@users.invalid';const c=await customer({member_emails:[other]}),d=await customer({member_emails:[other]});
 const adminC=await signIn(c.owner),adminD=await signIn(d.owner);
 await tenant(adminC,{workspaceId:c.ws.id,action:'invite',email:other});await tenant(adminD,{workspaceId:d.ws.id,action:'invite',email:other});
 await tenant(adminC,{workspaceId:c.ws.id,action:'withdraw',email:other});
 assert.equal((await post('/api/auth/register',{email:other,password:'a-long-new-password-1'})).status,200,'D\'s invitation is still open');
 await tenant(adminD,{workspaceId:d.ws.id,action:'withdraw',email:other});
 assert.equal((await post('/api/auth/register',{email:other,password:'a-long-new-password-1'})).status,403,'with every invitation withdrawn, registering is refused');
});

// build5 fix U-2: one invitation a minute and ten a day per email per business, for customer admins and staff.
test('resending is limited: once a minute and ten a day per email per business, with a plain message',async()=>{
 const email='busy@users.invalid';const {ws,owner}=await customer({member_emails:[email]});const admin=await signIn(owner),s=await staff();
 assert.equal((await tenant(admin,{workspaceId:ws.id,action:'invite',email})).status,200);
 let r=await tenant(admin,{workspaceId:ws.id,action:'invite',email});assert.equal(r.status,429);assert.match(r.data.error,/less than a minute ago/);
 r=await staffCall(s,{workspaceId:ws.id,action:'invite',email});assert.equal(r.status,429,'staff are held to the cooldown too');
 const other=await customer({member_emails:[email]});const adminOther=await signIn(other.owner);
 assert.equal((await tenant(adminOther,{workspaceId:other.ws.id,action:'invite',email})).status,200,'the limit is per business');
 for(let i=1;i<10;i++){await age(email);assert.equal((await tenant(admin,{workspaceId:ws.id,action:'invite',email})).status,200,'send '+(i+1));}
 await age(email);r=await tenant(admin,{workspaceId:ws.id,action:'invite',email});assert.equal(r.status,429);assert.match(r.data.error,/10 invitations .* last 24 hours/);
 assert.equal((await events(ws.id)).filter((e:any)=>e.action==='customer.user_invited').length,10,'refused sends are not audited as sent');
});

// build5 fix U-3: two admins changing the lists at once never bring back a removed user.
test('concurrent changes are serialised and re-read: a removed user stays removed and the audit matches the saved lists',async()=>{
 const {workspaceUsers}=await import('../../server/shared/workspace-users.ts');
 const tables:any={Workspace:[{id:'wsC',business_name:'Synthetic Bakery',owner_email:'boss@c.invalid',admin_emails:['a1@c.invalid','a2@c.invalid'],member_emails:['gone@c.invalid']}],StaffAuditEvent:[]};
 const pause=()=>new Promise(r=>setTimeout(r,15));let serial=0;
 const entity=(name:string)=>({
  get:async(id:string)=>{await pause();const row=tables[name].find((x:any)=>x.id===id);if(!row)throw Error('missing');return structuredClone(row);},
  update:async(id:string,patch:any)=>{await pause();const row=tables[name].find((x:any)=>x.id===id);Object.assign(row,structuredClone(patch));return structuredClone(row);},
  filter:async()=>[],list:async(_s:any,_l:number)=>structuredClone(tables.StaffAuditEvent).reverse(),
  create:async(input:any)=>{const row={...structuredClone(input),id:'e'+(++serial),created_date:new Date().toISOString()};tables[name].push(row);return row;},
 });
 const base44={asServiceRole:{entities:new Proxy({},{get:(_t,name:string)=>name==='User'?{filter:async()=>[]}:name==='AuthAccount'?{filter:async()=>[]}:tables[name]?entity(name):undefined})}};
 const stale=structuredClone(tables.Workspace[0]);// both requests start from the same stale copy, as two browsers would
 const call=(email:string,body:any)=>workspaceUsers({base44,user:{email},workspace:stale,body:{workspaceId:'wsC',...body},actor:'customer_admin',revokePilotEmails:async()=>{},randomSecret:()=>'f'.repeat(64)});
 const [removed,added]=await Promise.all([call('a1@c.invalid',{action:'remove',email:'gone@c.invalid'}),call('a2@c.invalid',{action:'add',email:'new@c.invalid',role:'agent_user'})]);
 assert.equal(removed.status,200);assert.equal(added.status,200);
 assert.deepEqual(tables.Workspace[0].member_emails,['new@c.invalid'],'the removed user is not written back by the other change');
 const audit=tables.StaffAuditEvent.map((e:any)=>[e.action,JSON.parse(e.detail)]);
 assert.deepEqual(audit.map((e:any)=>e[0]),['customer.user_removed','customer.user_added']);
 assert.deepEqual((await added.json()).changes.member_emails,['new@c.invalid'],'the second change saw the first one');
 // The real API, two admins at once on the same workspace.
 const {ws,owner}=await customer({admin_emails:['p1@users.invalid','p2@users.invalid'],member_emails:['leaver@users.invalid']});await account(owner);
 const t1=await signIn('p1@users.invalid'),t2=await signIn('p2@users.invalid');
 const results=await Promise.all([tenant(t1,{workspaceId:ws.id,action:'remove',email:'leaver@users.invalid'}),tenant(t2,{workspaceId:ws.id,action:'add',email:'joiner3@users.invalid',role:'agent_user'}),tenant(t2,{workspaceId:ws.id,action:'update',email:'p1@users.invalid',role:'agent_user'})]);
 assert.ok(results.every(r=>r.status===200),JSON.stringify(results.map(r=>r.data)));
 const saved=await store.entity('Workspace').get(ws.id);
 assert.deepEqual([...saved.member_emails].sort(),['joiner3@users.invalid','p1@users.invalid']);assert.deepEqual(saved.admin_emails,['p2@users.invalid']);
 const kinds=(await events(ws.id)).map((e:any)=>e.action).sort();assert.deepEqual(kinds,['customer.user_added','customer.user_removed','customer.user_role_changed']);
});

// build5 fix U-4: a first invitation from a business is not a resend, even when another business has invited the person.
test('a first invitation from a second business says sent, not sent again, and is audited as a first invitation',async()=>{
 const email='first.from.b@users.invalid';const a=await customer({member_emails:[email]}),b=await customer({member_emails:[email]});
 const adminA=await signIn(a.owner),adminB=await signIn(b.owner);
 assert.equal((await tenant(adminA,{workspaceId:a.ws.id,action:'invite',email})).status,200);const linkA=tokenFrom(lastMailTo(email));
 const r=await tenant(adminB,{workspaceId:b.ws.id,action:'invite',email});assert.equal(r.status,200);
 assert.match(r.data.notice,/^Invitation sent\./);assert.doesNotMatch(r.data.notice,/again|no longer works/);
 const event=(await events(b.ws.id)).find((e:any)=>e.action==='customer.user_invited');
 assert.equal(detail(event).after.resent,false);assert.equal(detail(event).before,null);
 assert.equal((await status(linkA)).status,'valid','A\'s link still works');
 // A real resend from B is still reported as one.
 await age(email);const again=await tenant(adminB,{workspaceId:b.ws.id,action:'invite',email});
 assert.match(again.data.notice,/sent again/);const last=(await events(b.ws.id)).filter((e:any)=>e.action==='customer.user_invited').at(-1);
 assert.equal(detail(last).after.resent,true);assert.equal(detail(last).before.invitation,'pending');
});
