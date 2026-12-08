// v0.7 fix-staff (security review S1): the five-attempt lock holds across serving processes on SQL Server, for customer
// accounts, Detent staff credentials and pilot grants. Two child processes (two connection pools, as two Engage
// processes would have) each send 25 wrong passwords for one identity at the same moment. Each sign-in check runs under
// an application lock per identity (sp_getapplock), so exactly five passwords are checked and the identity is locked;
// every other attempt gets 429. The previous code (failure count read, then written back, with no lock) checked almost
// every password and never locked.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {entity,closeDatabase} from '../../server/runtime/store.ts';
import {passwordHash,secret} from '../../server/runtime/auth.ts';
import {passwordHash as credentialHash} from '../../server/shared/admin-auth.ts';

const helper=fileURLToPath(new URL('./helpers/signin-burst.ts',import.meta.url));
const burst=(kind:string,email:string,count:number,tag:string,workspaceId='')=>new Promise<number[]>((resolve,reject)=>execFile(process.execPath,['--import','tsx',helper,kind,email,String(count),tag,workspaceId],{env:process.env,timeout:120000},(error,stdout,stderr)=>{
 if(error)return reject(new Error(String(stderr||error.message).slice(0,2000)));
 const last=String(stdout).trim().split('\n').pop()||'[]';resolve(JSON.parse(last));}));
// Both processes at once; returns the combined statuses after logging a summary line for the CI log.
async function twoProcesses(kind:string,email:string,workspaceId=''){
 const [a,b]=await Promise.all([burst(kind,email,25,'a',workspaceId),burst(kind,email,25,'b',workspaceId)]);
 const statuses=[...a,...b];
 console.log('signin-lockout '+kind+': statuses '+JSON.stringify({checked:statuses.filter(s=>s===401).length,locked:statuses.filter(s=>s===429).length,other:statuses.filter(s=>s!==401&&s!==429).length}));
 assert.equal(statuses.length,50);
 assert.equal(statuses.filter(s=>s===401).length,5,kind+': exactly five wrong passwords were checked: '+statuses.join(','));
 assert.equal(statuses.filter(s=>s===429).length,45,kind+': every other attempt was refused as locked');
}
const skip=process.env.SQL_TEST!=='true';
const disposable=()=>{if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('The sign-in lockout test requires a disposable EngageTest database.');};
test.after(async()=>{if(!skip)await closeDatabase();});

test('SQL Server: 50 parallel wrong passwords from two processes check exactly five and lock the account',{skip},async()=>{
 disposable();
 const email='lockout-'+secret().slice(0,12)+'@example.invalid';
 const account=await entity('AuthAccount').create({email,password_hash:await passwordHash('the-right-password-1234'),role:'user',verified:true,session_version:secret()});
 try{
  await twoProcesses('account',email);
  const stored=await entity('AuthAccount').get(account.id);
  assert.equal(stored.failures,5,'five failures recorded');assert.ok(Date.parse(stored.locked_until)>Date.now(),'the account is locked');
 }finally{await entity('AuthAccount').delete(account.id).catch(()=>{});}
});

test('SQL Server: a Detent staff credential checks exactly five of 50 parallel wrong passwords from two processes',{skip},async()=>{
 disposable();
 const email='staff-lockout-'+secret().slice(0,12)+'@example.invalid',salt=secret();
 const credential=await entity('AdminCredential').create({email,scope:'detent_admin',revoked:false,expires_at:new Date(Date.now()+86400000).toISOString(),salt,password_hash:await credentialHash('the-right-staff-password-1234',salt),session_version:secret(),staff_role:'administrator'});
 try{
  await twoProcesses('admin',email);
  const stored=await entity('AdminCredential').get(credential.id);
  assert.equal(stored.failures,5,'five failures recorded');assert.ok(Date.parse(stored.locked_until)>Date.now(),'the credential is locked');
 }finally{await entity('AdminCredential').delete(credential.id).catch(()=>{});}
});

test('SQL Server: a pilot grant checks exactly five of 50 parallel wrong passwords from two processes',{skip},async()=>{
 disposable();
 const email='pilot-lockout-'+secret().slice(0,12)+'@example.invalid',salt=secret(),workspaceId='pilot-lockout-'+secret().slice(0,12);
 const existing=(await entity('PilotSettings').filter({name:'pilot'},undefined,1))[0];
 const settings=existing?await entity('PilotSettings').update(existing.id,{enabled:true,version:existing.version||'pilot-lockout'}):await entity('PilotSettings').create({name:'pilot',enabled:true,version:'pilot-lockout'});
 const grant=await entity('PilotGrant').create({workspace_id:workspaceId,email,salt,password_hash:await credentialHash('the-right-pilot-password-123456',salt),version:settings.version,revoked:false,expires_at:new Date(Date.now()+86400000).toISOString(),session_version:secret()});
 try{
  await twoProcesses('pilot',email,workspaceId);
  const stored=await entity('PilotGrant').get(grant.id);
  assert.equal(stored.failures,5,'five failures recorded');assert.ok(Date.parse(stored.locked_until)>Date.now(),'the grant is locked');
 }finally{
  await entity('PilotGrant').delete(grant.id).catch(()=>{});
  if(existing)await entity('PilotSettings').update(existing.id,{enabled:existing.enabled,version:existing.version}).catch(()=>{});else await entity('PilotSettings').delete(settings.id).catch(()=>{});
 }
});
