// v0.7 fix-staff (security review S1): the five-attempt account lock holds across serving processes on SQL Server.
// Two child processes (two connection pools, as two Engage processes would have) each send 25 wrong passwords for one
// account at the same moment. The login check runs under an application lock per account (sp_getapplock), so exactly
// five passwords are checked and the account is locked; every other attempt gets 429. On the previous code (failure
// count read, then written back, with no lock on the account) this recorded fewer failures than attempts checked.
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {entity,closeDatabase} from '../../server/runtime/store.ts';
import {passwordHash,secret} from '../../server/runtime/auth.ts';

const helper=fileURLToPath(new URL('./helpers/signin-burst.ts',import.meta.url));
const burst=(email:string,count:number,tag:string)=>new Promise<number[]>((resolve,reject)=>execFile(process.execPath,['--import','tsx',helper,email,String(count),tag],{env:process.env,timeout:120000},(error,stdout,stderr)=>{
 if(error)return reject(new Error(String(stderr||error.message).slice(0,2000)));
 const last=String(stdout).trim().split('\n').pop()||'[]';resolve(JSON.parse(last));}));

test('SQL Server: 50 parallel wrong passwords from two processes check exactly five and lock the account',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('The sign-in lockout test requires a disposable EngageTest database.');
 const email='lockout-'+secret().slice(0,12)+'@example.invalid';
 const account=await entity('AuthAccount').create({email,password_hash:await passwordHash('the-right-password-1234'),role:'user',verified:true,session_version:secret()});
 try{
  const [a,b]=await Promise.all([burst(email,25,'a'),burst(email,25,'b')]);
  const statuses=[...a,...b];
  console.log('signin-lockout: statuses '+JSON.stringify({checked:statuses.filter(s=>s===401).length,locked:statuses.filter(s=>s===429).length,other:statuses.filter(s=>s!==401&&s!==429).length}));
  assert.equal(statuses.length,50);
  assert.equal(statuses.filter(s=>s===401).length,5,'exactly five wrong passwords were checked: '+statuses.join(','));
  assert.equal(statuses.filter(s=>s===429).length,45,'every other attempt was refused as locked');
  const stored=await entity('AuthAccount').get(account.id);
  assert.equal(stored.failures,5,'five failures recorded');assert.ok(Date.parse(stored.locked_until)>Date.now(),'the account is locked');
 }finally{await entity('AuthAccount').delete(account.id).catch(()=>{});await closeDatabase();}
});
