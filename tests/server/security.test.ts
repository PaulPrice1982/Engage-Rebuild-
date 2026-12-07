// v0.7 security review (docs/SECURITY-REVIEW-v07.md). Each test runs the real API on a throwaway SQLite database
// with two customer workspaces and pins one fix from the review. Each fails on the code before its fix.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-security-'));
const ORIGIN='https://engage.example.invalid';
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local'),
 TOKEN_ENCRYPTION_KEY:randomBytes(32).toString('base64'),PUBLIC_ORIGIN:ORIGIN,ENGAGE_CUSTOMER_CARE:'off',
 MICROSOFT_CLIENT_ID:'synthetic-client',MICROSOFT_CLIENT_SECRET:'synthetic-secret-value'});
const {createApp}=await import('../../server/app.ts');
const store=await import('../../server/runtime/store.ts');
const auth=await import('../../server/runtime/auth.ts');
const servers:any[]=[];
test.after(async()=>{for(const s of servers)await new Promise(r=>s.close(r));await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
let base='';
const password='sec-'+randomBytes(12).toString('hex');
async function start(){if(base)return base;const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));servers.push(server);base='http://127.0.0.1:'+(server.address() as any).port;return base;}
async function signIn(email:string,role='user'){
 await store.entity('AuthAccount').create({email,password_hash:await auth.passwordHash(password),role,verified:true,session_version:auth.secret()});
 const response=await fetch(await start()+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
 assert.equal(response.status,200);return (await response.json()).access_token as string;
}
const call=async(token:string,name:string,body:any)=>{const response=await fetch(await start()+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)});return {status:response.status,data:await response.json().catch(()=>({}))};};
const workspace=(name:string,owner:string)=>store.entity('Workspace').create({name,owner_email:owner,embed_key:'embed-'+randomBytes(10).toString('hex'),status:'active'});

test('OAuth return address cannot leave the site through a double slash or backslash path',async()=>{
 const token=await signIn('oauth-owner@a.invalid');
 for(const returnTo of [ORIGIN+'//evil.invalid/x',ORIGIN+'/\\evil.invalid/x']){
  const response=await fetch(await start()+'/api/oauth/outlook/start?returnTo='+encodeURIComponent(returnTo),{headers:{Authorization:'Bearer '+token}});
  assert.equal(response.status,200);
  const state=new URL((await response.json()).url).searchParams.get('state')||'';
  const row=(await store.entity('OAuthState').filter({token_digest:auth.digest(state)},undefined,1))[0];
  assert.equal(row.return_to,'/portal',returnTo);
 }
 const ok=await fetch(await start()+'/api/oauth/outlook/start?returnTo='+encodeURIComponent('/portal?tab=calendar'),{headers:{Authorization:'Bearer '+token}});
 const state=new URL((await ok.json()).url).searchParams.get('state')||'';
 assert.equal((await store.entity('OAuthState').filter({token_digest:auth.digest(state)},undefined,1))[0].return_to,'/portal?tab=calendar');
});
