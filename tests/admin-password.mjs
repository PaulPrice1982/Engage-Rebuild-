import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const cache=new Map();let count=0,checks=0;
async function load(path){
 if(cache.has(path))return cache.get(path);
 let source=fs.readFileSync(path,'utf8');if(path.endsWith('/ai.ts')||path.endsWith('\\ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");
 if(path.endsWith('manageWebsite/entry.ts'))source=source.replace("import {fetchWebsite,websiteUrl} from '../../shared/website.ts';","const {fetchWebsite,websiteUrl}=globalThis.__website;");
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if((match[2].startsWith('npm:')||match[2].endsWith('/runtime/client.ts')))source=source.replace(match[0],'const createClientFromRequest=()=>globalThis.__client;');
  else if(match[2].startsWith('node:'))continue;
  else {const target=fileURLToPath(new URL(match[2],pathToFileURL(path)));const mod=await load(target),key='__improvement_'+count++;globalThis[key]=mod;source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');}
 }
 const result=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
 cache.set(path,result);return result;
}
const check=(value,label)=>{assert.ok(value,label);checks++;};
// RC2 audit (08/12/2026): a staff account with no role is an administrator, so the owner here is explicit.
let nativeUser={id:'owner',email:'owner@example.com',role:'admin',staff_role:'owner'},serial=0;
const tables={AdminCredential:[],AdminSession:[],Workspace:[{id:'ws1',business_name:'Sample',owner_email:'client@example.com',status:'active',customer_state:'active'}],KnowledgeSource:[],Conversation:[],Message:[],PilotSettings:[],StaffAuditEvent:[]};
function match(row,q){return Object.entries(q||{}).every(([key,value])=>row[key]===value);}
const entities=Object.fromEntries(Object.entries(tables).map(([name,rows])=>[name,{
 get:async id=>{const row=rows.find(r=>r.id===id);if(!row)throw Error('missing');return {...row};},
 filter:async q=>rows.filter(r=>match(r,q)),list:async()=>rows,count:async q=>rows.filter(r=>match(r,q)).length,
 create:async data=>{const row={...data,id:name+(++serial)};rows.push(row);return {...row};},
 update:async(id,data)=>{const row=rows.find(r=>r.id===id);Object.assign(row,data);return {...row};}
}]));
globalThis.__client={auth:{me:async()=>nativeUser},asServiceRole:{entities},entities};
const manage=(await load('server/functions/manageAdminAccess/entry.ts')).default,login=(await load('server/functions/adminPasswordLogin/entry.ts')).default;
const gateway=(await load('server/functions/adminConsole/entry.ts')).default,auth=await load('server/shared/admin-auth.ts'),pilot=await load('server/shared/pilot.ts');
const call=async(fn,body)=>{const response=await fn(new Request('https://app.example',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:response.status,data:await response.json(),cache:response.headers.get('cache-control')};};
// Changed by design (v0.7 staff roles): new staff default to Administrator, and only a platform owner manages staff,
// so the co-admin who later issues another administrator is given the owner role here.
let r=await call(manage,{action:'issue',email:'coadmin@example.com',password:'synthetic-admin-password-123',days:30,staffRole:'owner'});
check(r.status===200&&r.cache==='no-store','Verified admin can set a password without sending email');
const grant=tables.AdminCredential[0];check(grant.password_hash!==r.data.password&&!JSON.stringify(grant).includes('synthetic-admin-password'),'Only salted password hash persists');
check(grant.scope==='detent_admin'&&grant.revoked===false,'Admin scope requires explicit authorised grant');
nativeUser=null;
check((await call(manage,{action:'issue',email:'attack@example.com'})).status===401,'Anonymous caller cannot create an admin');
r=await call(login,{email:'coadmin@example.com',password:'synthetic-admin-password-123'});
check(r.status===200&&r.cache==='no-store','Login works without native account or email OTP');
let token=r.data.token;check(token.length===64&&!JSON.stringify(tables.AdminSession).includes(token),'Only session token digest persists');
let principal=await auth.adminPrincipal(globalThis.__client,token);
check(principal?.role==='admin'&&principal.email==='coadmin@example.com'&&!principal.is_verified,'Principal is app admin without falsely marking email verified');
r=await call(gateway,{_adminSession:token,entity:'Workspace',operation:'list',args:[{limit:100}]});
check(r.status===200&&r.data.result[0].id==='ws1','Custom admin can load command centre customers');
check((await call(gateway,{_adminSession:token,entity:'AdminCredential',operation:'list'})).status===400,'Gateway cannot expose credential hashes');
check((await call(gateway,{_adminSession:token,entity:'Workspace',operation:'update',args:['ws1',{owner_email:'attacker@example.com'}]})).status===400,'Gateway rejects arbitrary ownership mutations');
check((await call(gateway,{_adminSession:token,entity:'Workspace',operation:'update',args:['ws1',{status:'paused'}]})).status===200,'Custom admin can pause a live assistant');
check(tables.StaffAuditEvent.some(event=>event.workspace_id==='ws1'&&event.action==='kill_switch.detent.off'&&event.actor==='coadmin@example.com'),'Pausing through the gateway is the audited Detent switch');
check((await call(gateway,{_adminSession:'bad',entity:'Workspace',operation:'list'})).status===401,'Invalid delegated session cannot access admin data');
check((await call(manage,{_adminSession:token,action:'issue',email:'secondadmin@example.com',password:'synthetic-new-admin-password-123'})).status===200,'Authorised super admin can issue another scoped administrator');
{const second=tables.AdminCredential.find(row=>row.email==='secondadmin@example.com');check(second.staff_role==='administrator','new staff default to the administrator role');
 const login2=await call(login,{email:'secondadmin@example.com',password:'synthetic-new-admin-password-123'});
 check((await call(manage,{_adminSession:login2.data.token,action:'issue',email:'third@example.com',password:'synthetic-third-password-123'})).status===403,'an administrator cannot issue staff access');}
nativeUser={role:'user',email:'client@example.com'};
check((await call(gateway,{entity:'Workspace',operation:'list'})).status===403,'Customer cannot use admin gateway');
check((await call(manage,{action:'issue',email:'attack@example.com'})).status===403,'Customer cannot issue admin credentials');
nativeUser=null;
for(let i=0;i<5;i++)await call(login,{email:'coadmin@example.com',password:'synthetic-wrong-password-123'});
check((await call(login,{email:'coadmin@example.com',password:'synthetic-admin-password-123'})).status===429,'Five failed logins lock the credential');
grant.locked_until='';grant.failures=0;
await call(login,{action:'logout',token});check(await auth.adminPrincipal(globalThis.__client,token)===null,'Logout revokes server session');
r=await call(login,{email:'coadmin@example.com',password:'synthetic-admin-password-123'});token=r.data.token;
nativeUser={role:'admin',staff_role:'owner',email:'owner@example.com'};
r=await call(manage,{action:'list'});
check(r.status===200&&!JSON.stringify(r.data).includes(grant.password_hash)&&!JSON.stringify(r.data).includes(grant.salt),'Management listing hides password hashes and salts');
await call(manage,{action:'issue',email:'coadmin@example.com',password:'synthetic-replacement-password-123'});
check(await auth.adminPrincipal(globalThis.__client,token)===null,'Reissuing password invalidates prior sessions');
nativeUser=null;
check((await call(login,{email:'coadmin@example.com',password:'synthetic-admin-password-123'})).status===401,'Old password no longer works');
r=await call(login,{email:'coadmin@example.com',password:'synthetic-replacement-password-123'});token=r.data.token;
grant.expires_at=new Date(Date.now()-1000).toISOString();
check(await auth.adminPrincipal(globalThis.__client,token)===null,'Credential expiry is checked on each request');
grant.expires_at=new Date(Date.now()+86400000).toISOString();
nativeUser={role:'admin',staff_role:'owner',email:'owner@example.com'};
await call(manage,{action:'revoke',email:'coadmin@example.com'});
check(await auth.adminPrincipal(globalThis.__client,token)===null,'Revocation immediately invalidates sessions');
check((await call(login,{email:'coadmin@example.com',password:'synthetic-replacement-password-123'})).status===401,'Revoked credential cannot sign in');
for(const name of ['AdminCredential','AdminSession']){
 const schema=JSON.parse(fs.readFileSync('server/schemas/'+name+'.jsonc','utf8'));
 check(['read','create','update','delete'].every(action=>schema.rls[action]?.user_condition?.role==='__service_only__'),'Direct '+name+' access is server only');
}
const request=new Request('https://app.example',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({_adminSession:'invalid',role:'admin'})});
check(await pilot.requestUser(globalThis.__client,request)===null,'Invalid delegated token never falls back to an unrelated native admin session');
console.log(checks+' admin password, revocation, scope and command-centre checks passed.');
