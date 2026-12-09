// Go-live (08/12/2026): the production smoke test, the production schema tool and the operator runbook.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {BUDGETS as CODE_BUDGETS} from '../../server/shared/latency-budgets.ts';
import {WIDGET_CONFIG_MAX_AGE_S,EMBED_RECHECK_MS} from '../../server/shared/kill-switch.ts';
import {OUTLOOK_SCOPES} from '../../server/shared/calendar.ts';
import {ALL_FEATURE_TABLES,REVIEWED_MIGRATIONS} from '../../server/runtime/dev-schema-review.mjs';
import {BUDGETS,DEADLINE,SWITCH_BUDGET_MS,readSettings,mask,syntheticOffer,timing,runSmoke,line} from '../../scripts/smoke-prod.mjs';
import {schemaTables,planFromArgs,reviewPackage,schemaSteps} from '../../scripts/prod-schema.ts';
const read=(file:string)=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');

test('smoke test budgets are the budgets in the code',()=>{
 const code=Object.fromEntries(CODE_BUDGETS.map(b=>[b.key,b.budget_ms]));
 for(const [key,ms] of Object.entries(BUDGETS))assert.equal(ms,code[key],key);
 const qualify=read('scripts/load/qualify.mjs').match(/const DEADLINE=\{instant:(\d+),verified:(\d+)\}/);
 assert.ok(qualify);assert.deepEqual(DEADLINE,{instant:Number(qualify[1]),verified:Number(qualify[2])});
 // The widget cache plus the embed re-check fit inside the 60 seconds the kill switch allows.
 assert.ok(WIDGET_CONFIG_MAX_AGE_S*1000+EMBED_RECHECK_MS<=SWITCH_BUDGET_MS);
});

test('settings: base URL, key and website are required; secrets are never printed in full',()=>{
 assert.deepEqual(readSettings({},[]).missing,['SMOKE_BASE_URL','SMOKE_WORKSPACE_KEY','SMOKE_HOST_ORIGIN']);
 const {settings,missing}=readSettings({SMOKE_WORKSPACE_KEY:'ek_abcdef123456',SMOKE_HOST_ORIGIN:'https://test.example/',SMOKE_SKIP:'Voice, killswitch'},['https://engage.example/']);
 assert.deepEqual(missing,[]);assert.equal(settings.base,'https://engage.example');assert.equal(settings.hostOrigin,'https://test.example');
 assert.deepEqual([...settings.skip],['voice','killswitch']);
 assert.equal(mask('ek_abcdef123456'),'ek_abcd…456');assert.equal(mask('short'),'***');
});

test('the built-in voice offer passes the server checks on an audio connection',()=>{
 const sdp=syntheticOffer();
 assert.ok(sdp.startsWith('v=0')&&sdp.includes('m=audio')&&sdp.includes('m=application')&&sdp.length<64000);
 assert.ok(sdp.includes('\r\n')&&!/[^\r]\n/.test(sdp));
 assert.notEqual(sdp,syntheticOffer());
});

test('a timing passes within its budget and fails above it or when missing',()=>{
 assert.equal(timing('x',900,1000).status,'PASS');assert.equal(timing('x',1001,1000).status,'FAIL');assert.equal(timing('x',NaN,1000).status,'FAIL');
 assert.match(line({name:'chat',status:'PASS',ms:12,budget_ms:1000,detail:'ok'}),/^PASS +chat +12 ms \/ 1000 ms +ok$/);
});

// A small fake Engage server for the smoke run: records every call, answers like the real endpoints.
function fakeEngage({businessName='Detent test',outlook=true,commerce=null}:{businessName?:string,outlook?:boolean,commerce?:any}={}){
 const calls:string[]=[];let on=true,voice='coral',accent='#0e1b2a';
 const json=(status:number,data:any)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
 const fetchImpl=async(url:string,init:any={})=>{
  const path=new URL(url).pathname,body=init.body?JSON.parse(init.body):{};calls.push(path+(body.action?':'+body.action:''));
  if(path==='/api/health/live')return json(200,{status:'ok'});
  if(path==='/api/health/ready')return json(200,{status:'ready',capabilities:['callbacks-v1']});
  if(path==='/api/widget-config')return json(200,{status:on?'on':'off',accentColour:accent});
  if(path==='/api/oauth/outlook/start')return json(outlook?401:503,{error:outlook?'Sign in to continue.':'Microsoft calendar connection is not configured.'});
  if(path==='/api/auth/login')return json(200,{access_token:'a'.repeat(64),user:{role:'admin'}});
  if(path==='/api/auth/logout')return json(200,{ok:true});
  const name=path.split('/').pop();
  if(name==='getWidgetConfig')return json(200,{status:'on',config:{businessName,voiceEnabled:true,voiceReady:true,commerce,proactive:null}});
  if(name==='chatWithAgent')return on?json(200,{answer:'We open at 9am.',conversationId:'c1',sessionToken:'s1',responseClass:'verified'}):json(403,{error:'Sorry, this chat has been switched off.'});
  if(name==='manageLiveVoice')return body.action==='start'?json(200,{id:'v1',secret:'x'.repeat(20),sdp:'v=0\r\n',conversationId:'c2',sessionToken:'s2',voiceProvider:'openai-realtime',voice}):json(200,{closed:true});
  if(name==='manageCallbacks'){
   if(body.action==='start')return json(200,{conversationId:'c3',sessionToken:'s3'});
   if(body.action==='personRequest')return json(200,{route:'callback_or_booking'});
   if(body.action==='context')return json(200,{config:{fields:[{key:'wedding_date',type:'date',required:true}]}});
   if(body.action==='availability')return json(200,{slots:[{start:'2026-12-10T09:00:00Z',label:'Thursday 10 December at 9am'}],timezone:'Europe/London'});
   if(body.action==='submit')return json(body.answers?.wedding_date?200:400,{requestId:'r1',status:'New'});
   if(body.action==='getConfig')return json(200,{connections:[{provider:'outlook',connected:false,configured:outlook}]});
  }
  if(name==='manageAssistantSwitch'){on=body.on;return json(200,{switches:{on}});}
  // Screen action audit 09/12: the saved-settings checks (voice of the next call, chat button colour).
  if(name==='configureTenantPreferences')return json(200,{settings:{voice_name:voice}});
  if(name==='configureTenantAI'){voice=body.settings.voice_name;return json(200,{workspace:{voice_name:voice}});}
  if(name==='updateAgentSettings'){accent=body.settings.accent_colour;return json(200,{workspace:{accent_colour:accent}});}
  return json(404,{error:'Unknown'});
 };
 return {fetchImpl,calls,isOn:()=>on,voice:()=>voice,accent:()=>accent};
}
const settingsFor=(extra:any={})=>readSettings({SMOKE_BASE_URL:'https://engage.test',SMOKE_WORKSPACE_KEY:'ek_test_key_123',SMOKE_HOST_ORIGIN:'https://site.test',SMOKE_WORKSPACE_ID:'w1',
 SMOKE_ADMIN_EMAIL:'staff@detent.invalid',SMOKE_ADMIN_PASSWORD:'not-printed-password',SMOKE_EXPECT:'9am',...extra}).settings;

test('a full smoke run passes, reports Outlook and switches the test workspace back on without printing secrets',async()=>{
 const fake=fakeEngage(),out:string[]=[];
 const report=await runSmoke(settingsFor(),{fetchImpl:fake.fetchImpl as any,log:(s:string)=>out.push(s),sleep:async()=>{}});
 assert.equal(report.failed,0,out.join('\n'));assert.equal(report.passed,true);assert.equal(fake.isOn(),true);
 const text=out.join('\n');
 assert.match(text,/Outlook configured: yes/);assert.match(text,/callback: request saved/);assert.match(text,/kill switch: chat refused/);
 for(const secret of ['not-printed-password','a'.repeat(64),'x'.repeat(20),'ek_test_key_123','s1','s2','s3'])assert.ok(!text.includes(secret),secret);
 assert.ok(fake.calls.includes('/api/functions/manageLiveVoice:stop'));assert.ok(fake.calls.includes('/api/auth/logout'));
 // The saved-settings checks pass and put the voice and colour back as they were.
 assert.equal(report.results.find((r:any)=>r.name==='settings: voice reaches calls')?.status,'PASS');
 assert.equal(report.results.find((r:any)=>r.name==='settings: colour reaches website')?.status,'PASS');
 assert.equal(fake.voice(),'coral');assert.equal(fake.accent(),'#0e1b2a');
});

test('Outlook not configured is reported as no, with or without a staff sign-in',async()=>{
 for(const extra of [{},{SMOKE_ADMIN_EMAIL:''}]){
  const fake=fakeEngage({outlook:false}),out:string[]=[];
  const report=await runSmoke(settingsFor({...extra,SMOKE_SKIP:'voice,callback,killswitch'}),{fetchImpl:fake.fetchImpl as any,log:(s:string)=>out.push(s),sleep:async()=>{}});
  const row=report.results.find((r:any)=>r.name==='Outlook configured');
  assert.equal(row.status,'WARN');assert.match(row.detail,/Outlook configured: no/);
 }
});

test('a workspace not named "Detent test" is never switched off and gets no callback',async()=>{
 const fake=fakeEngage({businessName:'Bridal Boutique'});
 const report=await runSmoke(settingsFor(),{fetchImpl:fake.fetchImpl as any,log:()=>{},sleep:async()=>{}});
 assert.ok(!fake.calls.some(c=>c.includes('manageAssistantSwitch')||c.includes('manageCallbacks:submit')));
 assert.equal(report.results.find((r:any)=>r.name==='kill switch').status,'SKIP');
 assert.equal(report.results.find((r:any)=>r.name==='callback: request').status,'SKIP');
});

test('Shop or proactive messages switched on fails the day-one scope check',async()=>{
 const fake=fakeEngage({commerce:{enabled:true}});
 const report=await runSmoke(settingsFor({SMOKE_SKIP:'voice,callback,outlook,killswitch'}),{fetchImpl:fake.fetchImpl as any,log:()=>{},sleep:async()=>{}});
 assert.equal(report.results.find((r:any)=>r.name==='widget: day-one scope').status,'FAIL');assert.equal(report.passed,false);
});

test('production schema tool: package review passes and covers every reviewed table',async()=>{
 const review=await reviewPackage();
 assert.equal(review.migrations.length,REVIEWED_MIGRATIONS.length);
 // RC2: the package ends with the reviewed tail, and that is the highest-numbered migration in database/ (the list grows).
 const numbered=readdirSync('database').filter(name=>/^\d{3}-.+\.sql$/.test(name)).sort();
 assert.equal(review.migrations.at(-1).file,REVIEWED_MIGRATIONS.at(-1).file);assert.equal(review.migrations.at(-1).file,'database/'+numbered.at(-1));
 const tables=schemaTables(read('database/001-initial.sql'));
 for(const name of ALL_FEATURE_TABLES)assert.ok(tables.includes(name),name);
 assert.equal(new Set(tables).size,tables.length);
});

test('production schema tool refuses SQLite, a missing database and a database name that does not match',()=>{
 assert.throws(()=>planFromArgs([],{}),/Choose/);
 assert.equal(planFromArgs(['--review'],{}).mode,'review');
 assert.throws(()=>planFromArgs(['--check'],{DB_ENGINE:'sqlite',SQL_SERVER:'s',SQL_DATABASE:'d'}),/SQL Server/);
 assert.throws(()=>planFromArgs(['--check'],{}),/SQL_SERVER/);
 const env={SQL_SERVER:'s',SQL_DATABASE:'Engage-Live'};
 assert.throws(()=>planFromArgs(['--apply'],env),/--database/);
 assert.throws(()=>planFromArgs(['--apply','--database','Engage-Dev'],env),/does not match/);
 assert.deepEqual(planFromArgs(['--apply','--database','Engage-Live'],{...env,DETENT_MIGRATION_SQL_USER:'u',DETENT_MIGRATION_SQL_PASSWORD:'p'}),{mode:'apply',useMigrationLogin:true});
});

test('go-live documents: plain text, no em dashes, required settings and the Outlook registration match the code',()=>{
 const docs=['docs/GO-LIVE.md','docs/GO-LIVE-TEST-WORKSPACE.md','docs/GO-LIVE-BRIDAL-SETUP.md'].map(read);
 for(const doc of docs)assert.ok(!/[–—]/.test(doc));
 const runbook=docs[0];
 for(const name of ['OPENAI_API_KEY','OPENAI_ADMIN_KEY','TOKEN_ENCRYPTION_KEY','SMTP_HOST','PUBLIC_ORIGIN','HOST','SQL_DATABASE','STORAGE_PATH','ENGAGE_CAPABILITIES','PRIVACY_ERASURE_LEDGER','MICROSOFT_CLIENT_ID','MICROSOFT_CLIENT_SECRET'])assert.ok(runbook.includes('`'+name),name);
 assert.ok(runbook.includes('/api/oauth/outlook/callback'));assert.ok(read('server/runtime/oauth.ts').includes("origin+'/api/oauth/outlook/callback'"));
 for(const scope of OUTLOOK_SCOPES)assert.ok(runbook.includes('`'+scope+'`'),scope);
 assert.match(runbook,/MICROSOFT_TENANT_ID=common/);assert.match(runbook,/login\.microsoftonline\.com\/THEIR-TENANT\/adminconsent\?client_id=/);
 assert.ok(!/commerce_v1,|,commerce_v1/.test(runbook.match(/`ENGAGE_CAPABILITIES` \| Required: `([^`]*)`/)?.[1]||'commerce_v1,'));
 assert.ok(read('deploy/EngageWorker.xml').includes('server/worker.ts'));
});

test('production schema tool --apply: 001 tables in one transaction, then each index batch on its own',()=>{
 // RC2: 001 ends with '-- engage:index-batches'; the guarded index batches must not run inside the table transaction.
 const source=read('database/001-initial.sql');const {tables,indexes}=schemaSteps(source);
 assert.ok(source.includes('-- engage:index-batches'));
 assert.ok(tables.length>0&&indexes.length>0,'both parts are present');
 assert.ok(tables.every(batch=>!/CREATE\s+(?:UNIQUE\s+)?(?:NONCLUSTERED\s+)?INDEX\s+\[IX_(?:ProcessLease_name|BackgroundJob_status)\]/i.test(batch)),'no reviewed index is built in the table transaction');
 for(const name of ['IX_ProcessLease_name','IX_BackgroundJob_status','IX_PilotSettings_name'])assert.ok(indexes.some(batch=>batch.includes(name)),name+' is its own batch');
 const tool=read('scripts/prod-schema.ts');
 assert.match(tool,/for\(const batch of tables\)await new sql\.Request\(transaction\)/);assert.match(tool,/for\(const batch of indexes\)await new sql\.Request\(pool\)/);
});

// Go-live rehearsal R3, R4 and R5: the operator can see from the log alone what is missing or failing. Each log line
// names a setting or gives a status, code, model and request id; a value, key, prompt or visitor's words never appear.
const captureLog=async(work:()=>any)=>{
 const lines:string[]=[];const saved={error:console.error,warn:console.warn,log:console.log};
 console.error=(...a:any[])=>{lines.push(a.join(' '));};console.warn=(...a:any[])=>{lines.push(a.join(' '));};console.log=(...a:any[])=>{lines.push(a.join(' '));};
 try{await work();}finally{Object.assign(console,saved);}
 return lines;
};
const withEnv=async(env:Record<string,string|undefined>,work:()=>any)=>{
 const saved=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
 for(const [k,v] of Object.entries(env))if(v===undefined)delete process.env[k];else process.env[k]=v;
 try{return await work();}finally{for(const [k,v] of Object.entries(saved))if(v===undefined)delete process.env[k];else process.env[k]=v;}
};

test('R3: retention off in production is logged at start and on each skipped run, naming the setting, never its value',async()=>{
 const {warnRetentionDisabled,retentionMissing,runRetentionMaintenance}=await import('../../server/runtime/retention.ts');
 const ledgerValue='C:/Secret/Place/ledger-path-value.jsonl';
 await withEnv({NODE_ENV:'production',ENGAGE_RETENTION:'yes',PRIVACY_ERASURE_LEDGER:ledgerValue,PUBLIC_ORIGIN:'https://engage.example.invalid'},async()=>{
  assert.deepEqual(retentionMissing(),['ENGAGE_RETENTION'],'"yes" is not "on"');
  const lines=await captureLog(async()=>{assert.equal(warnRetentionDisabled('start'),true);assert.deepEqual(await runRetentionMaintenance(),{});});
  assert.equal(lines.length,2,'one warning at start, one for the skipped run');
  for(const line of lines){const item=JSON.parse(line);assert.equal(item.event,'retention_disabled');assert.deepEqual(item.missing,['ENGAGE_RETENTION']);
   assert.ok(item.message.includes('ENGAGE_RETENTION=on'));assert.ok(!line.includes(ledgerValue)&&!line.includes('"yes"'),'no setting value is logged');}
 });
 await withEnv({NODE_ENV:'production',ENGAGE_RETENTION:undefined,PRIVACY_ERASURE_LEDGER:undefined},async()=>{assert.deepEqual(retentionMissing(),['ENGAGE_RETENTION','PRIVACY_ERASURE_LEDGER']);});
 // Behaviour unchanged: switched on, nothing is logged; outside production, nothing is logged either.
 await withEnv({NODE_ENV:'production',ENGAGE_RETENTION:'on',PRIVACY_ERASURE_LEDGER:ledgerValue},async()=>{assert.equal(warnRetentionDisabled('start'),false);});
 await withEnv({NODE_ENV:'development',ENGAGE_RETENTION:undefined},async()=>{assert.equal(await captureLog(()=>warnRetentionDisabled('start')).then(l=>l.length),0);});
 const source=read('server/runtime/daily-maintenance.ts');
 assert.match(source,/warnRetentionDisabled\('start'\)/);assert.match(source,/warnRetentionDisabled\('scheduled_run'\)/);
});

test('R4: API and worker start check the required settings, one line per setting by name, failing fast only for the database',async()=>{
 const {checkRequiredSettings,reportRequiredSettings}=await import('../../server/runtime/startup-check.ts');
 const secret='c2VjcmV0LXZhbHVlLW5vdC0zMi1ieXRlcw==';
 const good={NODE_ENV:'production',PUBLIC_ORIGIN:'https://engage.example.invalid',TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64'),SQL_SERVER:'sql',SQL_DATABASE:'Engage',SQL_USER:'engage_app',SQL_PASSWORD:'pw-value-123',
  STORAGE_PATH:'C:/data',SMTP_HOST:'smtp',SMTP_FROM:'a@b.invalid',OPENAI_API_KEY:'sk-value',ENGAGE_CAPABILITIES:'live_voice',ENGAGE_PLATFORM_OWNERS:'a@b.invalid',STAFF_AUDIT_KEY:'k'.repeat(40),STAFF_AUDIT_ANCHOR_EMAIL:'a@b.invalid'};
 assert.deepEqual(checkRequiredSettings(good as any,'api'),[],'a complete production .env passes');
 assert.deepEqual(checkRequiredSettings({...good,NODE_ENV:'development',TOKEN_ENCRYPTION_KEY:''} as any,'api').map(i=>i.setting),['NODE_ENV'],'only production is checked; an https site not in production says so instead');
 // TOKEN_ENCRYPTION_KEY first: missing, or the wrong length, is an error that names it; the process still starts.
 const missingKey=checkRequiredSettings({...good,TOKEN_ENCRYPTION_KEY:''} as any,'api');
 assert.equal(missingKey[0].setting,'TOKEN_ENCRYPTION_KEY');assert.equal(missingKey[0].level,'error');
 const shortKey=checkRequiredSettings({...good,TOKEN_ENCRYPTION_KEY:secret} as any,'worker');
 assert.equal(shortKey[0].setting,'TOKEN_ENCRYPTION_KEY');assert.match(shortKey[0].reason,/not 32 bytes/);
 const lines:string[]=[];const log={error:(l:string)=>lines.push(l),warn:(l:string)=>lines.push(l)};
 const report=reportRequiredSettings('api',{...good,TOKEN_ENCRYPTION_KEY:secret,SMTP_HOST:'',SQL_PASSWORD:''} as any,log);
 assert.equal(report.fatal,true,'without the database password nothing can work: start-up stops');
 const named=lines.map(l=>JSON.parse(l)).filter(i=>i.event==='config_setting').map(i=>i.setting);
 assert.deepEqual(named,['TOKEN_ENCRYPTION_KEY','SQL_PASSWORD','SMTP_HOST'],'one line per setting');
 for(const line of lines)for(const value of [secret,'pw-value-123','sk-value','engage_app'])assert.ok(!line.includes(value),'never a value');
 assert.equal(reportRequiredSettings('worker',{...good,SMTP_HOST:''} as any,{error(){},warn(){}}).fatal,false,'a missing SMTP host is logged, not fatal');
 assert.deepEqual(checkRequiredSettings({...good,PUBLIC_ORIGIN:''} as any,'worker'),[],'the worker serves no pages, so PUBLIC_ORIGIN is the API\'s check');
 assert.equal(checkRequiredSettings({...good,ENGAGE_SERVING_PROCESSES:'4'} as any,'api')[0]?.setting,'ENGAGE_INTERNAL_SECRET');
 // Auditor (Low a): not production on an https site is one error, not fatal; plain http or production: no such line.
 const {NODE_ENV_NOT_PRODUCTION}=await import('../../server/runtime/startup-check.ts');
 const devLines:string[]=[];const devReport=reportRequiredSettings('api',{...good,NODE_ENV:'development',TOKEN_ENCRYPTION_KEY:''} as any,{error:(l:string)=>devLines.push(l),warn:(l:string)=>devLines.push(l)});
 assert.equal(devReport.fatal,false);assert.equal(devLines.length,1);
 assert.deepEqual(JSON.parse(devLines[0]),{event:'config_setting',level:'error',process:'api',setting:'NODE_ENV',reason:NODE_ENV_NOT_PRODUCTION});
 assert.equal(NODE_ENV_NOT_PRODUCTION,'NODE_ENV is not production on an https site: cookies are not Secure and settings are not checked');
 assert.deepEqual(checkRequiredSettings({...good,NODE_ENV:'development',PUBLIC_ORIGIN:'http://localhost:5173'} as any,'api'),[]);
 assert.deepEqual(checkRequiredSettings({...good,NODE_ENV:undefined} as any,'worker').map(i=>i.setting),['NODE_ENV'],'unset NODE_ENV counts as not production');
 // Auditor (Low b): the staff audit settings and platform owners are Required in GO-LIVE.md, so they are errors (not fatal).
 const audit=checkRequiredSettings({...good,STAFF_AUDIT_KEY:'',ENGAGE_PLATFORM_OWNERS:'',STAFF_AUDIT_ANCHOR_EMAIL:''} as any,'api');
 assert.deepEqual(audit.map(i=>[i.setting,i.level]),[['ENGAGE_PLATFORM_OWNERS','error'],['STAFF_AUDIT_KEY','error'],['STAFF_AUDIT_ANCHOR_EMAIL','error']]);
 assert.equal(reportRequiredSettings('api',{...good,STAFF_AUDIT_KEY:''} as any,{error(){},warn(){}}).fatal,false);
 for(const file of ['server/index.ts','server/worker.ts'])assert.match(read(file),/if\(reportRequiredSettings\('(api|worker)'\)\.fatal\)process\.exit\(1\);/,file);
});

test('R5: a failed OpenAI call logs status, error code, model and request id only',async()=>{
 const {logOpenAIResponse,logOpenAIException,logOpenAIFailure}=await import('../../server/shared/openai-log.ts');
 const body={error:{code:'rate_limit_exceeded',type:'requests',message:'Visitor said: my wedding is on 12 June, call 07700 900123'}};
 const response=new Response(JSON.stringify(body),{status:429,headers:{'x-request-id':'req_abc123','content-type':'application/json'}});
 const lines=await captureLog(async()=>{
  await logOpenAIResponse('responses',response,'gpt-4.1-mini');
  logOpenAIException('live/sessions',Object.assign(Error('connect ETIMEDOUT sk-proj-secretkey'),{name:'TimeoutError'}),'gpt-realtime-2');
  logOpenAIException('responses',Object.assign(Error('cancelled'),{name:'AbortError'}));// the caller cancelled: not logged
  logOpenAIFailure('realtime/text',{status:503,code:'handshake_refused',model:'gpt-realtime-2',requestId:'Bearer sk-not-an-id with spaces'});
 });
 assert.equal(lines.length,3);
 assert.deepEqual(JSON.parse(lines[0]),{event:'openai_call_failed',call:'responses',status:429,code:'rate_limit_exceeded',model:'gpt-4.1-mini',request_id:'req_abc123'});
 assert.deepEqual(JSON.parse(lines[1]),{event:'openai_call_failed',call:'live/sessions',status:0,code:'TimeoutError',model:'gpt-realtime-2',request_id:''});
 assert.equal(JSON.parse(lines[2]).request_id,'','anything that is not a plain identifier is dropped');
 for(const line of lines)for(const text of ['wedding','07700','sk-proj','Bearer','message'])assert.ok(!line.includes(text),'no prompt, visitor text or key: '+text);
 // Every OpenAI chat call and Live session start goes through the logger.
 assert.match(read('server/shared/ai.ts'),/if\(!response\.ok\)await logOpenAIResponse\(path,response,model\);/);
 assert.match(read('server/runtime/live-voice.ts'),/logOpenAIResponse\('live\/sessions',response,liveModelName\)/);
 for(const file of ['server/runtime/bridal-realtime.ts','server/runtime/live-brain-voice.ts'])assert.match(read(file),/logOpenAIResponse\('realtime\/calls',result,/,file);
 assert.match(read('server/shared/live-text.ts'),/logOpenAIFailure\('realtime\/text',\{status:/);
});
