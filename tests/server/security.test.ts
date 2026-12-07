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
 MICROSOFT_CLIENT_ID:'synthetic-client',MICROSOFT_CLIENT_SECRET:'synthetic-secret-value',PRIVACY_ERASURE_LEDGER:join(dir,'erasure-ledger.jsonl')});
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
test('conversation retention can run outside Dev when switched on, and stays off by default',async()=>{
 await start();
 const {runRetentionMaintenance}=await import('../../server/runtime/retention.ts');
 const ws=await workspace('Retention Bridal','retention-owner@a.invalid');
 const conversation=await store.entity('Conversation').create({workspace_id:ws.id,visitor_name:'Synthetic Visitor'});
 await store.entity('Message').create({workspace_id:ws.id,conversation_id:conversation.id,role:'visitor',content:'My email is visitor@example.invalid'});
 const old=new Date(Date.now()-100*86400000).toISOString();
 await store.query('UPDATE [engage].[Conversation] SET updated_date=@p1 WHERE id=@p0',[conversation.id,old]);
 delete process.env.ENGAGE_RETENTION;
 assert.deepEqual(await runRetentionMaintenance(),{});
 assert.equal((await store.entity('Message').filter({conversation_id:conversation.id})).length,1);
 process.env.ENGAGE_RETENTION='on';
 try{
  const report:any=await runRetentionMaintenance();
  assert.ok(report.anonymised>=1,JSON.stringify(report));
  assert.equal((await store.entity('Message').filter({conversation_id:conversation.id})).length,0);
  // Past the 90-day archive window the anonymised session record is removed in the same pass.
  assert.equal(await store.entity('Conversation').get(conversation.id).then((row:any)=>row.anonymised,()=>'removed'),'removed');
 }finally{delete process.env.ENGAGE_RETENTION;}
});

async function staffToken(email:string,staff_role:'owner'|'administrator'){
 const admin=await import('../../server/shared/admin-auth.ts');
 const salt=admin.secret(),adminPassword='staff-'+randomBytes(16).toString('hex');
 await store.entity('AdminCredential').create({email,scope:'detent_admin',revoked:false,expires_at:new Date(Date.now()+86400000).toISOString(),salt,password_hash:await admin.passwordHash(adminPassword,salt),session_version:admin.secret(),staff_role});
 const result=await call('','adminPasswordLogin',{email,password:adminPassword});assert.equal(result.status,200,JSON.stringify(result.data));return result.data.token as string;
}
const staffCall=async(token:string,name:string,body:any)=>{const response=await fetch(await start()+'/api/functions/'+name,{method:'POST',headers:{'Content-Type':'application/json','x-detent-admin':token},body:JSON.stringify(body)});return {status:response.status,data:await response.json().catch(()=>({}))};};

test('only a platform owner can edit plans, prices and the conversation cap',async()=>{
 const administrator=await staffToken('administrator@detent.invalid','administrator'),owner=await staffToken('owner@detent.invalid','owner');
 const tier={key:'sec-review',name:'Security review plan',kind:'add_on',currency:'GBP'};
 for(const body of [{action:'saveTier',tier},{action:'saveCap',cap:{}},{action:'saveSubscription',workspaceId:(await workspace('Billing Bridal','billing-owner@a.invalid')).id,subscription:{}}]){
  const denied=await staffCall(administrator,'manageBilling',body);
  assert.equal(denied.status,403,body.action+' '+JSON.stringify(denied.data));
  assert.match(String(denied.data.error),/platform owner/);
 }
 const allowed=await staffCall(owner,'manageBilling',{action:'saveTier',tier});
 assert.notEqual(allowed.status,403,JSON.stringify(allowed.data));
});

test('a pilot session pinned to one workspace cannot use the members path into another',async()=>{
 await start();
 const email='pilot-member@a.invalid';
 const home=await store.entity('Workspace').create({name:'Pilot home',owner_email:'pilot-owner@a.invalid',member_emails:[email],embed_key:'embed-'+randomBytes(10).toString('hex'),status:'active',capabilities:['live_handover_v1']});
 const other=await store.entity('Workspace').create({name:'Other bridal',owner_email:'other-owner@b.invalid',member_emails:[email],embed_key:'embed-'+randomBytes(10).toString('hex'),status:'active',capabilities:['live_handover_v1']});
 const existing=(await store.entity('PilotSettings').filter({name:'pilot'},undefined,1))[0];
 const settings=existing?await store.entity('PilotSettings').update(existing.id,{enabled:true,version:'pilot-v1'}):await store.entity('PilotSettings').create({name:'pilot',enabled:true,version:'pilot-v1'});
 const grant=await store.entity('PilotGrant').create({workspace_id:home.id,email,version:settings.version,session_version:'grant-s1',workspace_version:'',revoked:false,expires_at:new Date(Date.now()+86400000).toISOString()});
 const token=randomBytes(32).toString('hex');
 await store.entity('PilotSession').create({token_digest:auth.digest(token),grant_id:grant.id,version:settings.version,session_version:'grant-s1',expires_at:new Date(Date.now()+3600000).toISOString()});
 const pilotCall=async(body:any)=>{const response=await fetch(await start()+'/api/functions/manageLiveHandover',{method:'POST',headers:{'Content-Type':'application/json','x-detent-pilot':token},body:JSON.stringify(body)});return {status:response.status,data:await response.json().catch(()=>({}))};};
 const own=await pilotCall({workspaceId:home.id,action:'inbox'});
 assert.equal(own.status,200,JSON.stringify(own.data));
 const crossed=await pilotCall({workspaceId:other.id,action:'inbox'});
 assert.equal(crossed.status,403,JSON.stringify(crossed.data));
});

// A zip whose central directory lists `names`, every entry pointing at the same deflated part of `size` zero bytes.
async function overlappingZip(names:string[],size:number){
 const {deflateRawSync}=await import('node:zlib');
 const data=deflateRawSync(Buffer.alloc(size)),first=Buffer.from(names[0]);
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(8,8);local.writeUInt32LE(data.length,18);local.writeUInt32LE(size,22);local.writeUInt16LE(first.length,26);
 const head=Buffer.concat([local,first,data]),entries:Buffer[]=[];
 for(const name of names){const n=Buffer.from(name),c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(8,10);c.writeUInt32LE(data.length,20);c.writeUInt32LE(1000,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(0,42);entries.push(c,n);}
 const directory=Buffer.concat(entries),end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(names.length,8);end.writeUInt16LE(names.length,10);end.writeUInt32LE(directory.length,12);end.writeUInt32LE(head.length,16);
 return Buffer.concat([head,directory,end]);
}

test('a small workbook or Word file that unpacks to gigabytes is refused before it exhausts memory',async()=>{
 const xlsx=await import('../../server/shared/xlsx-lite.ts');
 const workbook=await overlappingZip(['xl/workbook.xml',...Array.from({length:40},(_,i)=>'xl/worksheets/sheet'+(i+1)+'.xml')],10*1024*1024);
 assert.ok(workbook.length<200_000);
 const before=process.memoryUsage().rss;
 assert.throws(()=>xlsx.readWorkbook(workbook),(error:any)=>error.status===413);
 assert.ok(process.memoryUsage().rss-before<300*1024*1024,'inflation was not capped');
 const docx=await overlappingZip(Array.from({length:40},(_,i)=>'word/part'+i+'.xml'),10*1024*1024);
 assert.throws(()=>xlsx.checkZipLimits(docx),(error:any)=>error.status===413);
 const {extractDocument}=await import('../../server/runtime/integrations.ts');
 await assert.rejects(extractDocument(new File([docx],'bomb.docx')),(error:any)=>error.status===413);
});

test('the login rate limit cannot be skipped by percent-encoding the function name',async()=>{
 const statuses:number[]=[];
 for(let i=0;i<32;i++){const response=await fetch(await start()+'/api/functions/pilotLogi%6E',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'203.0.113.77'},body:JSON.stringify({email:'nobody'+i+'@x.invalid',password:'wrong-password-value'})});statuses.push(response.status);}
 assert.ok(statuses.includes(429),statuses.join(','));
});

test('a cross-site GET cannot sign a user out',async()=>{
 const token=await signIn('logout-user@a.invalid');
 const response=await fetch(await start()+'/api/auth/logout',{headers:{Cookie:'engage_session='+token}});
 assert.equal(response.status,405);
 const me=await fetch(await start()+'/api/auth/me',{headers:{Cookie:'engage_session='+token}});
 assert.equal(me.status,200);
});

test('rotating the visitor id cannot turn chat summaries into an email relay to one address',async()=>{
 await start();
 const {sendToVisitor}=await import('../../server/shared/content-send.ts');
 const ws=await workspace('Relay Bridal','relay-owner@a.invalid');
 const results:any[]=[];
 for(let i=0;i<5;i++){
  const conversation=await store.entity('Conversation').create({workspace_id:ws.id,visitor_id:'rotated-'+i});
  results.push(await sendToVisitor({workspace:ws,conversation,offer:{kind:'summary',consent_text:'Yes, email me.'},email:'target@victim.invalid'}));
 }
 assert.deepEqual(results.map(r=>r.sent),[true,true,true,false,false]);
 assert.equal(results[3].reason,'limit');
});

test('a Detent Action input of . or .. cannot move the request to another endpoint on the business API',async()=>{
 const {renderUrl}=await import('../../server/shared/detent-actions.ts');
 const template='https://api.shop.invalid/v1/customers/me/orders/{{order_id}}/status';
 assert.equal(renderUrl(template,{order_id:'A-100'}),'https://api.shop.invalid/v1/customers/me/orders/A-100/status');
 for(const value of ['..','.','%2e%2e',' .. ','%2E.'])assert.throws(()=>renderUrl(template,{order_id:value}),(error:any)=>error.status===400,value);
});
