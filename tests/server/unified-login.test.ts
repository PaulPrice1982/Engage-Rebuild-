import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './helpers/load-source.ts';
test('one login accepts account, customer demo and admin credentials while retaining locks and scope',async()=>{
 let account:any=null,admin:any=null,grants:any[]=[],calls:any[]=[];
 const data=()=>({AuthAccount:account?[account]:[],AdminCredential:admin?[admin]:[],PilotGrant:grants});
 const entities=new Proxy({},{get:(_,name:string)=>({filter:async query=>data()[name].filter(row=>Object.entries(query).every(([key,value])=>row[key]===value))})});
 const delegate=kind=>async req=>{const body=await req.json();calls.push({kind,...body});const row=kind==='admin'?admin:kind==='account'?account:grants.find(r=>r.workspace_id===body.workspaceId);if(row.locked)return Response.json({error:'locked'},{status:429});if(row.expired||row.revoked||row.password!==body.password)return Response.json({error:'denied'},{status:401});return Response.json(kind==='account'?{user:{role:row.role}}:{token:kind+'-synthetic-token'},{headers:kind==='account'?{'set-cookie':'session=synthetic; HttpOnly; Secure; SameSite=Lax'}:{}});};
 const handler=(await loadSource('server/functions/unifiedLogin/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities}})},'../../runtime/auth.ts':{authAction:async(_action,req)=>delegate('account')(req),passwordMatches:async(password,stored)=>password===stored},'../adminPasswordLogin/entry.ts':{default:delegate('admin')},'../pilotLogin/entry.ts':{default:delegate('customer')},'../../shared/admin-auth.ts':{rows:value=>value,passwordHash:async(password,salt)=>salt+':'+password,equalHash:(a,b)=>a===b}})).default;
 const email='alex@example.invalid',password='synthetic-password-that-is-long';
 const call=async(extra={})=>{const response=await handler(new Request('https://dev.example/api',{method:'POST',body:JSON.stringify({email,password,...extra})}));return {status:response.status,data:await response.json(),cookie:response.headers.get('set-cookie')};};
 account={email,password,password_hash:password,role:'user'};let result=await call();assert.equal(result.data.kind,'account');assert.match(result.cookie,/HttpOnly/);
 admin={email,scope:'detent_admin',password:'admin-secret-that-is-long',salt:'admin',password_hash:'admin:admin-secret-that-is-long'};calls=[];result=await call({password:admin.password});assert.equal(result.data.kind,'admin');assert.equal(result.data.token,'admin-synthetic-token');assert.equal(calls.length,1);
 grants=[{email,password:'customer-secret-that-is-long',salt:'pilot',password_hash:'pilot:customer-secret-that-is-long',workspace_id:'A'}];calls=[];result=await call({password:grants[0].password});assert.equal(result.data.kind,'customer');assert.equal(calls[0].workspaceId,'A');assert.equal(calls.length,1);
 grants[0].expired=true;result=await call({password:grants[0].password});assert.equal(result.status,401);assert.equal(result.data.token,undefined);grants[0].expired=false;grants[0].locked=true;assert.equal((await call({password:grants[0].password})).status,429);grants[0].locked=false;
 calls=[];result=await call({password:'wrong password'});assert.equal(result.status,401);assert.equal(calls.length,3);assert.equal(result.data.error,'Invalid email or password.');
 grants.push({...grants[0],workspace_id:'B'});assert.equal((await call({password:grants[0].password})).status,401);result=await call({password:grants[0].password,workspaceId:'B'});assert.equal(result.status,200);assert.equal(calls.at(-1).workspaceId,'B');
 result=await call({email:'unknown@example.invalid'});assert.equal(result.status,401);assert.equal(result.data.error,'Invalid email or password.');
});
