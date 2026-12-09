// v0.7 ops stream: server bind address, the background worker as its own Windows service, the release label, the
// production capability list, the staff audit chain under concurrent writers, the Dev installer's migration list,
// and acceptance scenarios AT27 (spoken answer already shown as text) and AT50 (no checkout, no card data).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-ops-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage')});
const store=await import('../../server/runtime/store.ts');
const {recordStaffAudit,verifyStaffAudit,chainHead,STAFF_AUDIT_LOCK}=await import('../../server/shared/staff-audit.ts');
const {chainOrder}=await import('../../server/shared/staff-governance.ts');
const {buildInfo,deploymentJson}=await import('../../scripts/build-info.mjs');
const {environmentCapabilities}=await import('../../server/shared/capabilities.ts');
const {redactCardNumbers,CARD_REMOVED}=await import('../../server/shared/card-data.ts');
const {createApplicationVoiceOutput,elevenReviewText}=await import('../../server/shared/eleven-voice-output.ts');
const {sameWords}=await import('../../server/shared/speech-segments.ts');
const {buildInstructions,TOOLS}=await import('../../server/shared/live-brain.ts');
const {useLiveTurn}=await import('../../server/shared/live-chat.ts');
const {fixture,withNonGuidedOrigin}=await import('./helpers/chat-fixture.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const read=(file:string)=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setTimeout(resolve,Math.floor(Math.random()*3)));

test('the API binds 0.0.0.0 by default, in the container too, and HOST still overrides it',()=>{
 const index=read('server/index.ts');
 assert.match(index,/host=process\.env\.HOST\|\|'0\.0\.0\.0'/);
 assert.doesNotMatch(index,/HOST\|\|'127\.0\.0\.1'/,'no loopback default');
 assert.match(read('Dockerfile'),/^\s+HOST=0\.0\.0\.0 \\$/m);
 assert.match(read('scripts/serve-cluster.mjs'),/listen\(Number\(balancer\),process\.env\.HOST\|\|'0\.0\.0\.0'/);
 assert.match(JSON.parse(read('package.json')).scripts.dev,/--host 0\.0\.0\.0/);
});

test('the IIS install runs server/worker.ts as its own Windows service and the API as web only',()=>{
 const install=read('deploy/Install-Application-Backends.ps1');
 assert.match(install,/<arguments>--import tsx server\/worker\.ts<\/arguments>/);
 assert.match(install,/<env name="ENGAGE_ROLE" value="worker"\/>/);
 assert.match(install,/\$roleEnv = if \(\$app -eq 'engage'\) \{ '<env name="ENGAGE_ROLE" value="web"\/>' \}/);
 assert.match(install,/"Detent\$\(\$displayName\)DevWorker"/);assert.match(install,/"Detent\$\(\$displayName\)Worker"/);
 // The worker is stopped with the API before code is replaced, and started only once the API is ready.
 assert.ok(install.indexOf('Stop-Service -Name $workerName')<install.indexOf('Copy-Item -LiteralPath (Join-Path $source $name)'));
 assert.ok(install.indexOf('Start-Service -Name $workerName')>install.indexOf('API did not become ready'));
 // The worker gets its own access next to the API's, never by replacing the API's grants.
 assert.match(install,/icacls\.exe \$appRoot \/grant "\*\$\{workerSid\}:\(OI\)\(CI\)RX"/);
 assert.match(install,/icacls\.exe \$dataRoot \/grant "\*\$\{workerSid\}:\(OI\)\(CI\)M"/);
 for(const file of ['deploy/Update-Application-Backends.ps1','deploy/Apply-Dev-Voice.ps1']){
  const script=read(file);
  assert.ok(script.indexOf('Stop-Service -Name $workerName')>0&&script.indexOf('Stop-Service -Name $workerName')<script.lastIndexOf('Start-Service -Name $serviceName'),file+' stops the worker before the update');
  assert.ok(script.indexOf('Start-Service -Name $workerName; (Get-Service')>script.indexOf('$ready = $false'),file+' starts the worker after the API is ready');
 }
 const manual=read('deploy/EngageWorker.xml');assert.match(manual,/server\/worker\.ts/);assert.match(manual,/ENGAGE_ROLE" value="worker"/);
 assert.match(read('deploy/EngageService.xml'),/ENGAGE_ROLE" value="web"/);
 assert.match(read('docs/IIS-DEPLOYMENT.md'),/DetentEngageWorker/);
 // Every script keeps its Windows line endings.
 for(const file of ['deploy/Install-Application-Backends.ps1','deploy/Update-Application-Backends.ps1','deploy/Apply-Dev-Voice.ps1','deploy/EngageService.xml','deploy/EngageWorker.xml'])assert.doesNotMatch(read(file),/[^\r]\n/,file);
});

test('every build carries a release label: the version tag when there is one, otherwise Local build and the commit',async()=>{
 const sha='12719cf0123456789abcdef0123456789abcdef0';
 const git=(tags:string)=>(...args:string[])=>args[0]==='rev-parse'?sha:args[0]==='tag'?tags:'';
 const now=new Date('2026-12-07T12:00:00Z');
 assert.deepEqual(buildInfo({env:{},git:git('2026.12.07v0.7\nunrelated'),now}),{commit:sha,commitVersion:'2026.12.07v0.7',version:'2026.12.07v0.7',label:'2026.12.07v0.7',builtAt:now.toISOString()});
 assert.equal(buildInfo({env:{},git:git(''),now}).label,'Local build 12719cf');
 assert.equal(buildInfo({env:{},git:git(''),now}).version,undefined,'an untagged build claims no version');
 assert.equal(buildInfo({env:{},git:git('2026.12.07v0.6\n2026.12.07v0.7'),now}).version,undefined,'two tags on one commit are ambiguous');
 assert.equal(buildInfo({env:{ENGAGE_RELEASE_VERSION:'2026.12.07v0.7'},git:git(''),now}).version,'2026.12.07v0.7');
 assert.equal(buildInfo({env:{ENGAGE_RELEASE_VERSION:'v0.7'},git:git(''),now}).label,'Local build 12719cf','an invalid requested version is ignored');
 assert.deepEqual(buildInfo({env:{},git:()=>'',now}),{commit:'unknown',label:'Local build',builtAt:now.toISOString()},'no Git (the container build) is still labelled');
 const emitted:any[]=[];(deploymentJson({env:{},git:git('2026.12.07v0.7'),now}) as any).generateBundle.call({emitFile:(file:any)=>emitted.push(file)});
 assert.equal(emitted[0].fileName,'deployment.json');assert.equal(JSON.parse(emitted[0].source).version,'2026.12.07v0.7');
 assert.match(read('vite.config.js'),/plugins:\[react\(\),deploymentJson\(\)\]/);
 const {releaseLabel}=await import('../../src/components/ReleaseVersion.jsx');
 assert.equal(releaseLabel({version:'2026.12.07v0.7',commitVersion:'2026.12.07v0.6'}),'2026.12.07v0.7','the published number wins');
 assert.equal(releaseLabel({commitVersion:'2026.12.07v0.7'}),'2026.12.07v0.7');
 assert.equal(releaseLabel({label:'Local build 12719cf'}),'Local build 12719cf');
 assert.equal(releaseLabel({label:'<b>anything</b>'}),'Unavailable');assert.equal(releaseLabel(null),'Unavailable');
});

test('production documentation lists conversation_web_v1 in ENGAGE_CAPABILITIES, and that list turns it on',()=>{
 const docs=read('docs/IIS-DEPLOYMENT.md'),example=read('.env.example');
 const line=docs.match(/ENGAGE_CAPABILITIES=([a-z0-9_,]+)/)?.[1]||'';
 assert.ok(line.split(',').includes('conversation_web_v1'),'the IIS guide names the capability');
 assert.match(example,/# ENGAGE_CAPABILITIES=[a-z_,]*conversation_web_v1/);
 assert.ok(environmentCapabilities({ENGAGE_CAPABILITIES:line,PUBLIC_ORIGIN:'https://engage.example.invalid'}).has('conversation_web_v1'));
 assert.equal(environmentCapabilities({PUBLIC_ORIGIN:'https://engage.example.invalid'}).has('conversation_web_v1'),false,'without the variable production has none, which is why it must be documented');
});

// Two "processes" share one audit table; reads and writes take a little time, so unlocked writers interleave.
function sharedAuditTable(){
 const rows:any[]=[];let serial=0;let held:Promise<unknown>=Promise.resolve();
 const lock=<T>(work:()=>Promise<T>)=>{const run=held.then(work,work);held=run.catch(()=>undefined);return run;};
 const processService=(locking:boolean,locks:string[])=>({entities:{StaffAuditEvent:{
  list:async(sort:string,limit:number)=>{await tick();const dir=sort.startsWith('-')?-1:1;return structuredClone(rows.toSorted((a,b)=>(a.created_date>b.created_date?1:a.created_date<b.created_date?-1:0)*dir).slice(0,limit));},
  // Three rows share each millisecond: the head must come from the chain, not from the timestamp alone.
  create:async(input:any)=>{await tick();const row={...input,id:'audit-'+(++serial),created_date:new Date(Date.parse('2026-12-07T09:00:00.000Z')+Math.floor(serial/3)).toISOString()};rows.push(row);return structuredClone(row);},
  exclusive:<T>(key:string,work:()=>Promise<T>)=>{locks.push(key);return locking?lock(work):work();},
 }}});
 return {rows,processService};
}
const forks=(rows:any[])=>rows.length-new Set(rows.map(row=>row.prev_hash)).size;

test('concurrent staff audit writers in two processes keep one unbroken chain under the global lock',async()=>{
 const locks:string[]=[];const {rows,processService}=sharedAuditTable();
 const a=processService(true,locks),b=processService(true,locks);
 await Promise.all(Array.from({length:24},(_,i)=>recordStaffAudit(i%2?a:b,{workspaceId:'ws'+(i%3),actor:'staff'+(i%2)+'@detent.invalid',action:'customer.note_added',after:{n:i}})));
 assert.equal(rows.length,24);
 assert.equal(forks(rows),0,'no two events name the same previous event');
 assert.equal(verifyStaffAudit(chainOrder(rows)).ok,true);
 assert.ok(locks.length===24&&locks.every(key=>key===STAFF_AUDIT_LOCK),'every write takes the shared lock');
 // Control: the same writers without a lock fork the chain, which is the failure the lock prevents.
 const control=sharedAuditTable(),x=control.processService(false,[]),y=control.processService(false,[]);
 await Promise.all(Array.from({length:24},(_,i)=>recordStaffAudit(i%2?x:y,{actor:'staff@detent.invalid',action:'customer.note_added',after:{n:i}})));
 assert.ok(forks(control.rows)>0,'unlocked concurrent writers fork');
 assert.equal(verifyStaffAudit(chainOrder(control.rows)).ok,false);
});

test('a store without a lock of its own is serialised in this process, and the head survives equal timestamps',async()=>{
 const {rows,processService}=sharedAuditTable(),service:any=processService(false,[]);delete service.entities.StaffAuditEvent.exclusive;
 await Promise.all(Array.from({length:16},(_,i)=>recordStaffAudit(service,{actor:'staff@detent.invalid',action:'customer.note_added',after:{n:i}})));
 assert.equal(forks(rows),0);assert.equal(verifyStaffAudit(chainOrder(rows)).ok,true);
 assert.equal(chainHead([{hash:'b',prev_hash:'a'},{hash:'c',prev_hash:'b'},{hash:'a',prev_hash:''}]).hash,'c');
 assert.equal(chainHead([]),undefined);
});

test('concurrent staff audit writers on the real store keep one chain, and verification still finds an edit',async()=>{
 const service={entities:store.entities()};
 await Promise.all(Array.from({length:20},(_,i)=>recordStaffAudit(service,{workspaceId:'ws1',actor:'staff@detent.invalid',action:'customer.profile_updated',before:{n:i},after:{n:i+1},reason:'Concurrent '+i})));
 const events=await store.entity('StaffAuditEvent').list('created_date',100);
 assert.equal(events.length,20);assert.equal(forks(events),0);
 assert.equal(verifyStaffAudit(chainOrder(events)).ok,true);
 const edited=chainOrder(events).map((row:any,i:number)=>i===5?{...row,reason:'changed'}:row);
 assert.equal(verifyStaffAudit(edited).ok,false,'an edited event still breaks the chain');
 assert.equal(typeof store.entity('StaffAuditEvent').exclusive,'function','the real store offers the cross-process lock');
});

test('AT27 an answer already shown as text is spoken once, word for word, and a review is complete without the card',async()=>{
 const answer='Garden offices start from £18,000. Prices exclude VAT and groundworks. Installation usually takes two weeks once the base is ready.';
 const followUp='Would you like to know about sizes?';
 const clips:any[]=[];
 const output=createApplicationVoiceOutput({speak:async(text:string)=>({audio:'AAA',mimeType:'audio/mpeg',text}),onAudio:(clip:any)=>clips.push(clip),onError:assert.fail});
 const event=(type:string,data:any)=>output.handle({type,content:JSON.stringify(data)});
 // The first sentence is shown and spoken early; then the whole checked reply, which starts with it, arrives.
 output.release('Garden offices start from £18,000. Prices exclude VAT and groundworks.');
 output.reply({bd:{question:{key:'size'}}});
 event('session.thinking.append',{answerParts:1,followUp});
 event('session.commentary.append',{approvedAnswer:answer});
 await output.drain();
 const spoken=clips.map(clip=>clip.text).join(' ');
 assert.ok(sameWords(spoken,answer+' '+followUp),'everything shown is spoken exactly once: '+spoken);
 assert.equal(spoken.split('£18,000').length,2,'the released sentence is not repeated');
 assert.equal(clips.at(-1).question,'size','the follow-up question is marked as heard only when its clip plays');
 // A booking review card is read out in full, so a listener who cannot see the card loses nothing.
 const review={bd:{voiceForm:{phase:'review',kind:'callback',version:3,timeLabel:'Tuesday 08/12/2026 at 10:00',fields:[{key:'name',value:'Jane Example'},{key:'email',value:'jane@example.invalid'},{key:'phone',value:'07700900123'},{key:'details',label:'Details',value:'A 3 by 4 metre office'}]}}};
 const read=elevenReviewText(review);
 for(const part of ['Jane Example','jane@example.invalid','0 7 7 0 0 9 0 0 1 2 3','A 3 by 4 metre office','Tuesday 08/12/2026 at 10:00'])assert.ok(read.includes(part),part);
 assert.doesNotMatch(read,/\b(?:on (?:your|the) screen|below|above|card|click|tap)\b/i,'the spoken review never depends on the card');
});

test('AT50 legacy chat: a card number is never stored, captured or sent to a model, and no payment is claimed',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture();
 const data=await (await ctx.post(ctx.chat,{message:'Can I pay for a garden office now? My card number is 4111 1111 1111 1111, expiry 12/28.'})).json();
 assert.ok(data.answer);
 assert.doesNotMatch(data.answer,/\b(?:payment|deposit|order|checkout)\b[^.]*\b(?:taken|processed|complete|completed|confirmed|received|successful)\b|\bcharged\b/i);
 const everything=JSON.stringify(ctx.tables);
 assert.doesNotMatch(everything,/4111[ -]?1111[ -]?1111[ -]?1111/,'no stored record holds the card number');
 assert.ok(everything.includes(CARD_REMOVED),'the stored message says a card number was removed');
 assert.ok(ctx.answerPrompts.every(prompt=>!/4111[ -]?1111/.test(prompt)),'no model prompt holds the card number');
 // Merge with masterreq: a typed card number is refused by the policy guard before any capture, so LeadAnswer may not exist.
 assert.equal((ctx.tables.LeadAnswer||[]).some((row:any)=>/\d{13}/.test(String(row.value||row.raw||'').replace(/\D/g,''))),false);
 // Phone numbers and references are left alone; only Luhn-valid card numbers are removed.
 assert.equal(redactCardNumbers('Call 07700 900123 about order 1234567890123'),'Call 07700 900123 about order 1234567890123');
 assert.equal(redactCardNumbers('5500-0000-0000-0004 please'),CARD_REMOVED+' please');
}));

test('AT50 Live: no payment tool, payment rules in the instructions, and a heard card number is never saved',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{
  assert.equal(TOOLS.some((tool:any)=>/pay|checkout|card|order|charge/i.test(tool.name+' '+tool.description.replace(/order to/g,''))),false,'the Live model has no way to take a payment');
  for(const channel of ['text','voice'] as const)assert.match(buildInstructions({workspace:{business_name:'Synthetic'},channel}),/PAYMENTS: you cannot take payments[^\n]*Never ask for card or bank details/);
  const ctx=await fixture();const seen:any[]=[];
  useLiveTurn(async(args:any)=>{seen.push(args);
   await args.tools('record_details',{details:[{detail:'card number',value:'4111 1111 1111 1111'},{detail:'budget',value:'£12,000'}]});
   return {reply:'I can’t take payments here, but the team will explain how to pay. Shall I arrange a call?',calls:[{name:'record_details'}],lookups:[],timings:{first_text_ms:1,total_ms:2}};});
  // Merge with masterreq: a typed card number is refused by the policy guard (payment_details_in_chat) with a fixed reply
  // and no model call, so the Live model never sees it. The heard-card path is then checked on a turn Live does answer.
  const typed=await (await ctx.post(ctx.chat,{message:'Can I pay a deposit now? Card 4111 1111 1111 1111.'})).json();
  assert.equal(seen.length,0,'a typed card number never reaches the Live model');
  assert.equal(typed.answerStatus,'policy_refused');
  const data=await (await ctx.post(ctx.chat,{message:'Can I pay a deposit now?',conversationId:typed.conversationId,sessionToken:typed.sessionToken})).json();
  assert.equal(seen.length,1,'the Live engine answered');
  assert.doesNotMatch(seen[0].userText,/4111/,'the model never receives the card number');
  assert.match(seen[0].instructions,/PAYMENTS:/);
  assert.doesNotMatch(JSON.stringify(ctx.tables),/4111[ -]?1111[ -]?1111[ -]?1111/,'nothing the model recorded holds the card number');
  assert.doesNotMatch(data.answer,/\b(?:payment|deposit)\b[^.]*\b(?:taken|processed|received)\b/i);
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// ---- RC2 go-live rehearsal fixes: static checks on the deployment scripts (PowerShell cannot run in CI's Linux job). ----
test('RC2 deploy: one service id and one database variable in every script, XML file and runbook',()=>{
 const install=read('deploy/Install-Application-Backends.ps1'),update=read('deploy/Update-Application-Backends.ps1');
 for(const script of [install,update]){
  assert.match(script,/\$serviceName = if \(\$Environment -eq 'Dev'\) \{ "Detent\$\(\$displayName\)DevAPI" \} else \{ "Detent\$\(\$displayName\)API" \}/);
  assert.match(script,/\$workerName = if \(\$Environment -eq 'Dev'\) \{ "Detent\$\(\$displayName\)DevWorker" \} else \{ "Detent\$\(\$displayName\)Worker" \}/);
  assert.match(script,/\$legacyName = "Detent\$displayName"/,'both scripts know the old DetentEngage service id');
 }
 assert.match(install,/sc\.exe delete \$legacyName/,'the installer replaces an old DetentEngage service');
 assert.match(read('deploy/EngageService.xml'),/<id>DetentEngageAPI<\/id>/);
 assert.match(read('deploy/EngageWorker.xml'),/<id>DetentEngageWorker<\/id>/);
 assert.doesNotMatch(read('deploy/EngageService.xml'),/<id>DetentEngage<\/id>/);
 for(const doc of ['docs/GO-LIVE.md'])assert.ok(read(doc).includes('`DetentEngageAPI`')&&read(doc).includes('`DetentEngageWorker`'),doc);
 // The database is whatever SQL_DATABASE says in .env: no script requires one fixed name, and an empty one is refused.
 assert.doesNotMatch(update,/SQL_DATABASE!==\(dev\?'Detent-Engage-Dev':'Detent-Engage'\)/);
 assert.match(update,/process\.env\.SQL_DATABASE\|\|''/);
 assert.match(update,/if \(\$LASTEXITCODE -ne 0 -or !\$database\) \{ throw "SQL_DATABASE is empty/);
 assert.match(install,/\$env:DETENT_SETUP_SQL_DATABASE = "Detent-\$displayName-\$Environment"/);
 // CRLF kept on every Windows file touched here.
 for(const file of ['deploy/Install-Application-Backends.ps1','deploy/Update-Application-Backends.ps1','deploy/EngageService.xml','.github/workflows/build.yml','scripts/initialize-backend.mjs','scripts/package.mjs'])assert.doesNotMatch(read(file),/[^\r]\n/,file);
});

test('RC2 deploy: updates install the schema through the reviewed tool, before the API stops, and stop on error',()=>{
 const update=read('deploy/Update-Application-Backends.ps1'),init=read('scripts/initialize-backend.mjs');
 const check=update.indexOf('$schemaTool --check'),apply=update.indexOf('$schemaTool --apply --database $database'),stop=update.indexOf('Stop-Service -Name $serviceName');
 assert.ok(check>0&&apply>check&&stop>apply,'check, then apply only when needed, all before the API is stopped');
 assert.match(update,/if \(\$checkExit -eq 3\)/,'apply only when the check reports something missing');
 assert.match(update,/elseif \(\$checkExit -ne 0\) \{ throw/,'any other check failure stops the update');
 assert.match(update,/if \(\$LASTEXITCODE -ne 0\) \{ throw 'SQL schema install failed/);
 assert.match(update,/\$folders \+= @\('database','deploy'\)/,'the manifest ships with the code');
 assert.doesNotMatch(update,/001-initial\.sql'\) \$Environment/,'the old 001-only migration is gone');
 // The installer creates the tables the same way: 001 and every reviewed migration, never 001 alone.
 assert.match(init,/run\('scripts\/prod-schema\.ts', \{ DETENT_MIGRATION_SQL_USER: admin\.user, DETENT_MIGRATION_SQL_PASSWORD: admin\.password \}, \['--apply', '--database', database\]\)/);
 assert.doesNotMatch(init,/run\(app === 'engage' \? 'scripts\/migrate\.ts'/);
 // The check counts the reviewed lookup indexes (022, 024), so a database without them is not "passed".
 assert.match(read('scripts/prod-schema.ts'),/missingReviewedIndexes\(\)/);
});

test('RC2 deploy: the worker stops first, starts last, and each service gets its file access; both recovery tasks',()=>{
 const update=read('deploy/Update-Application-Backends.ps1'),install=read('deploy/Install-Application-Backends.ps1');
 assert.ok(update.indexOf('Stop-Service -Name $workerName')<update.indexOf('Stop-Service -Name $serviceName'),'worker stopped before the API');
 assert.ok(update.indexOf('Start-Service -Name $workerName; (Get-Service')>update.indexOf('$runningRelease -ne $version'),'worker started after the new API reports its release');
 assert.match(update,/throw "\$workerName is not installed/,'an Engage server without the worker is refused, changing nothing');
 for(const sid of ['serviceSid','workerSid']){
  assert.match(update,new RegExp('icacls\\.exe \\$appRoot /grant "\\*\\$\\{'+sid+'\\}:'),sid+' reads the code');
  assert.match(update,new RegExp('icacls\\.exe \\$dataRoot /grant "\\*\\$\\{'+sid+'\\}:\\(OI\\)\\(CI\\)M"'),sid+' changes the data folder');
 }
 for(const script of [update,install]){
  assert.match(script,/Name='CallbackRecovery';Script='scripts\/recover-callbacks\.ts';Minutes=5/);
  assert.match(script,/Name='CalendarRecovery';Script='scripts\/recover-calendar\.ts';Minutes=15/);
 }
});

test('RC2 deploy: the website is published only once the API runs the same release',async()=>{
 const workflow=read('.github/workflows/build.yml');
 const publish=workflow.slice(workflow.indexOf('- name: Publish frontend to matching IIS environment'));
 assert.match(publish,/\$releaseReady = \(\[string\]\$readiness\.release -eq \$env:GITHUB_SHA\) -and/,'publish waits for the new API release');
 assert.ok(publish.indexOf('if (!$releaseReady)')<publish.indexOf('/static/Deploy-Static.ps1'),'the release check comes before the publish');
 assert.doesNotMatch(publish,/\$callbacksReady/,'callbacks-v1 alone no longer publishes');
 // The package records its commit, the API reports it, and the update script publishes after checking it.
 assert.match(read('scripts/package.mjs'),/path\.join\(release,'server','release\.json'\)/);
 assert.match(read('server/app.ts'),/res\.json\(\{status:'ready',process:PROCESS_ID,release:releaseCommit\(\),/);
 const update=read('deploy/Update-Application-Backends.ps1');
 assert.ok(update.indexOf('$runningRelease -ne $version')<update.indexOf('& $staticPublisher -Application engage'),'update publishes the website after the release check');
 const {releaseCommit}=await import('../../server/runtime/release.ts');
 assert.equal(releaseCommit(()=>{throw Object.assign(Error('missing'),{code:'ENOENT'});}),null,'a source checkout reports no release');
});

test('RC2 docs: staff audit settings, production jobs, bind address and the day-one bridal setup',()=>{
 const golive=read('docs/GO-LIVE.md'),init=read('scripts/initialize-backend.mjs');
 for(const name of ['STAFF_AUDIT_KEY','STAFF_AUDIT_ANCHOR_EMAIL','STAFF_AUDIT_ANCHOR_FILE']){
  assert.ok(golive.includes('`'+name+'`'),name+' in GO-LIVE.md');
  assert.ok(init.includes(name+':'),name+' written by the installer');
 }
 assert.match(init,/STAFF_AUDIT_KEY: randomBytes\(48\)\.toString\('base64url'\)/,'generated on the server, never a fixed value');
 assert.match(golive,/randomBytes\(48\)\.toString\('base64url'\)/,'GO-LIVE.md gives the generation step');
 for(const job of ['Retention','Billing','Usage alerts','Staff audit checkpoint','Callback recovery','Calendar recovery'])assert.match(golive,new RegExp('\\| '+job+' \\|'),job);
 assert.match(read('server/runtime/daily-maintenance.ts'),/PRODUCTION_JOBS=\['retention','billing','usage_alerts','audit_anchor'\]/,'the production jobs the runbook lists');
 const security=read('docs/SECURITY-REVIEW-v07.md');
 assert.match(security,/^8\. The Node API binds `0\.0\.0\.0`/m);assert.doesNotMatch(security,/must listen on `127\.0\.0\.1`/);
 const tony=read('docs/bridal/TONY-SETUP.md');
 assert.match(tony,/Business sector: Bridal and wedding wear\*\* \(this applies the\s+bridal preset\)/,'the bridal sector applies the preset (as GO-LIVE-BRIDAL-SETUP.md)');
 assert.match(tony,/\*\*Sector policy\*\*, choose \*\*Retail \(UK\)\*\*/);
 assert.match(read('docs/GO-LIVE-BRIDAL-SETUP.md'),/Business sector: Bridal and wedding wear/);
 assert.match(tony,/Leave \*\*Live conversations\*\* and \*\*Live handover settings\*\* off/);
 // Rehearsal fixes: handover email needs a confirmed address; appointment types replace the old single length;
 // booking wording is the console's (src/components/calendar/AppointmentHandling.jsx, handover/HandoverEmailSettings.jsx).
 assert.match(tony,/\*\*Settings\*\*, \*\*Connections\*\*, \*\*Handover email addresses\*\*/);
 assert.match(tony,/\*\*Add and send confirmation\*\*/);
 assert.match(tony,/receives the handover email for it/,'a test handover email is checked');
 assert.match(tony,/\*\*Add appointment type\*\*/);
 assert.match(tony,/\*\*How appointment requests are handled\*\*/);
 for(const stale of [/one appointment length/i,/Offer times from my calendar/,/Collect details for my team/,/Microsoft 365\/Outlook/])assert.doesNotMatch(tony,stale,String(stale));
 const consoleText=['src/components/handover/HandoverEmailSettings.jsx','src/components/bd/CallbackSettings.jsx','src/components/calendar/AppointmentHandling.jsx','src/components/leads/LeadsInbox.jsx'].map(read).join('\n');
 for(const label of ['Handover email addresses','Add and send confirmation','Resend confirmation','Pending confirmation','Add appointment type','Type name','Length (minutes)','Callback length (minutes)','Buffer minutes','Minimum notice (hours)','Offer next (days)','Book into our Outlook diary','Enquiry form only','No confirmed handover address.'])assert.ok(consoleText.includes(label),'console label still exists: '+label);
 assert.doesNotMatch(read('server/content/engage-help.json'),/one appointment length for every booking/);
 // Every operational doc (not the historical audit, QA and assembly records) uses the current booking wording: the
 // business-wide setting is Calendar, How appointment requests are handled; "Collect details for my team" survives
 // only as a Conversation Web step outcome (src/lib/conversationFlow.js), never as the business setting.
 const operational=['docs/GO-LIVE.md','docs/GO-LIVE-BRIDAL-SETUP.md','docs/GO-LIVE-TEST-WORKSPACE.md','docs/bridal/TONY-SETUP.md','docs/DAY-ONE-GATING.md'];
 for(const doc of operational){const text=read(doc);for(const stale of [/Offer times from my calendar/,/one appointment length/i,/Collect details for my team/])assert.doesNotMatch(text,stale,doc+': '+stale);}
 const allConsole=['src/components/calendar/AppointmentHandling.jsx','src/components/bd/BdHandoffSettings.jsx','src/lib/conversationFlow.js'].map(read).join('\n');
 // Booking options (09/12/2026): 'Use How appointment requests are handled' was the label of How visitors book's own
 // two-option Booking method, which is gone (one setting with three options now), so requiring it was wrong. Its
 // replacement in that setting, Send my booking link, is required instead.
 for(const label of ['How appointment requests are handled','How visitors book','Send my booking link','Enquiry form only','Book into our Engage calendar','Book into our Outlook diary','Collect details for my team'])assert.ok(allConsole.includes(label),'console label still exists: '+label);
// F-1: no step needs something a later step creates. The wizard finish publishes the enquiry setup
 // (manageCustomerOnboarding/entry.ts:62), which journey publishing needs (conversation-web-authoring.ts:15,37); the
 // visitor form is the published callback config (callback-config.ts:5); times are offered only under the diary option.
 const at=(text:string)=>{const i=tony.indexOf(text);assert.ok(i>=0,'TONY-SETUP has: '+text);return i;};
 assert.ok(at('choose **Finish and keep paused**')<at('6. Publish. Publishing needs the enquiry setup published first'),'wizard finished before journeys publish');
 const step5=tony.slice(at('## Step 5.'),at('## Step 6.'));assert.match(step5,/Then choose \*\*Publish callback changes\*\*/,'Step 5 publishes the form before the Step 6 test');
 assert.ok(at('## Step 5.')<at('4. Send a test: in **Try assistant**'),'form published before the test callback');
 assert.ok(at('choose **Book into our Outlook diary** and check the message')<at('Test booking and cancellation exactly as'),'times switched on before the test booking');
 assert.doesNotMatch(tony,/choose \*\*Finish and activate\*\*/,'switch-on is the Detent switch after a paused finish');
 const testWorkspace=read('docs/GO-LIVE-TEST-WORKSPACE.md');
 assert.match(testWorkspace,/How appointment requests are handled: choose Book into our Engage calendar/,'the test workspace offers calendar times');
 assert.match(read('scripts/smoke-prod.mjs'),/name:'callback: open times listed',status:av\.status!==200\?'FAIL':slots\.length\?'PASS':'WARN'/,'the smoke test expects open times, which is why');
 for(const doc of ['docs/GO-LIVE.md','docs/bridal/TONY-SETUP.md','docs/SECURITY-REVIEW-v07.md'])assert.doesNotMatch(read(doc),/\u2014/,doc+' has no em dash');
 // Voice needs a secure page: both bridal setup documents tell Tony to check https, quoting the line the widget
 // actually shows (src/lib/deviceSupport.js VOICE_NEEDS_HTTPS), so the check cannot drift from the product.
 const httpsLine=read('src/lib/deviceSupport.js').match(/VOICE_NEEDS_HTTPS='([^']+)'/)?.[1];
 assert.ok(httpsLine,'the widget has its https voice line');
 for(const doc of ['docs/bridal/TONY-SETUP.md','docs/GO-LIVE-BRIDAL-SETUP.md']){const text=read(doc).replace(/\s+/g,' ');assert.match(text,/https/,doc+' mentions https');assert.ok(text.includes(httpsLine!),doc+' quotes the widget line: '+httpsLine);}
 assert.ok(at('voice needs https')<at('## Step 9.'),'the https address is checked before switch-on');
 assert.ok(at('check the customer\'s test page address starts `https://`')<at('## Step 9.'),'Step 8 checks the address only');
 // F-3: the real-browser voice check needs the widget live, which a paused workspace is not (getWidgetConfig returns
 // status off until the Detent switch), and the code reaches the test page only at 9.2. So it comes after both.
 const voiceCheck=at('check that **Start voice** starts a voice conversation');
 assert.ok(at('switch the assistant on with the Detent switch')<voiceCheck&&at('2. Send the customer the embed code')<voiceCheck,'voice is checked after switch-on and the embed code');
 assert.ok(voiceCheck<at('4. Thursday: walk the customer through'),'and before Thursday');
 assert.doesNotMatch(tony.slice(at('## Step 8.'),at('## Step 9.')),/Start voice/,'Step 8 runs while paused, so no widget voice check there');
});

test('RC2 deploy: the firewall rule for the 0.0.0.0 bind is in both scripts and both documents, exactly the same',()=>{
 const rule="New-NetFirewallRule -Name 'Detent-engage-API-block-remote' -DisplayName 'Detent Engage Live API: block port 3001 from other computers' -Direction Inbound -Protocol TCP -LocalPort 3001 -RemoteAddress Any -Action Block -Profile Any";
 assert.ok(read('docs/GO-LIVE.md').includes(rule),'GO-LIVE.md gives the exact rule');
 assert.ok(read('docs/SECURITY-REVIEW-v07.md').includes(rule),'the security checklist gives the exact rule');
 for(const [file,port] of [['deploy/Install-Application-Backends.ps1','$apiPort'],['deploy/Update-Application-Backends.ps1','$port']]){
  const script=read(file);
  assert.ok(script.includes('$firewallRule = "Detent-$deploymentName-API-block-remote"'),file);
  assert.ok(script.includes('Get-NetFirewallRule -Name $firewallRule -ErrorAction SilentlyContinue | Remove-NetFirewallRule'),file+' replaces an existing rule (idempotent)');
  assert.ok(script.includes('-Direction Inbound -Protocol TCP -LocalPort '+port+' -RemoteAddress Any -Action Block -Profile Any'),file+' blocks the API port from other computers');
 }
 assert.match(read('docs/GO-LIVE.md'),/Required: `0\.0\.0\.0`/,'HOST stays 0.0.0.0');
});

test('RC2 packaging: no .env, keys, local data, tests or credential-shaped values can enter a release package',async()=>{
 const {allowedInRelease,assertCleanRelease}=await import('../../scripts/release-guard.mjs');
 const root='/r';
 for(const path of ['/r/.env','/r/server/.env.local','/r/deploy/site.pfx','/r/server/private.key','/r/server/engage.sqlite','/r/tests','/r/server/x.test.ts','/r/scripts/test-workflows.mjs','/r/scripts/create-test-db.ts','/r/node_modules','/r/local'])assert.equal(allowedInRelease(path,root),false,path);
 for(const path of ['/r/.env.example','/r/server/app.ts','/r/deploy/Update-Application-Backends.ps1','/r/docs/GO-LIVE.md','/r/scripts/prod-schema.ts'])assert.equal(allowedInRelease(path,root),true,path);
 const {mkdtempSync,mkdirSync,writeFileSync,rmSync}=await import('node:fs');
 const pkg=mkdtempSync(join(tmpdir(),'engage-release-'));
 try{
  mkdirSync(join(pkg,'server'));writeFileSync(join(pkg,'server','app.ts'),'export const ok=1;\n');writeFileSync(join(pkg,'.env.example'),'SQL_PASSWORD=\n');
  assert.equal(await assertCleanRelease(pkg),true,'a clean package passes');
  writeFileSync(join(pkg,'server','leak.ts'),"const k='sk-proj-"+'A'.repeat(30)+"';\n");
  await assert.rejects(()=>assertCleanRelease(pkg),/credential-shaped/,'a key-shaped value stops the package');
  rmSync(join(pkg,'server','leak.ts'));writeFileSync(join(pkg,'.env'),'SQL_PASSWORD=x\n');
  await assert.rejects(()=>assertCleanRelease(pkg),/\.env/,'a .env file stops the package');
 }finally{rmSync(pkg,{recursive:true,force:true});}
 for(const file of ['scripts/package.mjs','scripts/package-static.mjs']){const text=read(file);assert.match(text,/releaseFilter\(/,file);assert.match(text,/await assertCleanRelease\(/,file);}
});

test('RC2 #46: both web.config files protect every page from framing except /widget, which customer sites frame',()=>{
 for(const file of ['deploy/static.web.config','public/web.config']){
  const xml=read(file);
  assert.doesNotMatch(xml,/<add name="X-Frame-Options"|<add name="Content-Security-Policy"/,file+': no blanket header (it would break the widget)');
  assert.match(xml,/<match serverVariable="RESPONSE_X_Frame_Options" pattern="\.\*" \/>\s*<action type="Rewrite" value="SAMEORIGIN" \/>/,file);
  assert.match(xml,/<match serverVariable="RESPONSE_Content_Security_Policy" pattern="\^\$" \/>\s*<action type="Rewrite" value="frame-ancestors 'self'" \/>/,file);
  assert.match(xml,/pattern="\^\(\?!\.\*frame-ancestors\)\(\.\+\)\$" \/>\s*<action type="Rewrite" value="\{R:1\}; frame-ancestors 'self'" \/>/,file+': an existing CSP keeps its rules');
  assert.equal((xml.match(/preCondition="Not the widget"/g)||[]).length,3,file+': every framing rule skips the widget');
  assert.match(xml,/<add input="\{UNENCODED_URL\}" pattern="\^\/widget\(\?:\[\/\?#\]\|\$\)" negate="true" \/>/,file+': keyed on the URL the browser asked for');
  assert.doesNotMatch(xml,/[^\r]\n/,file+' keeps CRLF');
 }
 // The exception matches exactly the widget page and nothing else.
 const widget=/^\/widget(?:[/?#]|$)/;
 for(const url of ['/widget','/widget?key=abc','/widget/'])assert.ok(widget.test(url),url);
 for(const url of ['/admin','/login','/widgets','/widget-preview','/api/widget-config?key=a','/'])assert.ok(!widget.test(url),url);
 // The framed address the installation code uses is exactly /widget.
 assert.match(read('src/components/embed/buildSnippet.js'),/frame\.src = ORIGIN \+ '\/widget\?key=' \+ encodeURIComponent\(KEY\)/);
 assert.match(read('docs/GO-LIVE.md'),/curl\.exe -sI https:\/\/YOUR-ADDRESS\/admin/);
});

// Audit M-RC21-5: scripts/Enable-PushedReplies.ps1 changes only the ENGAGE_TURN_PUSH line of the API .env. Approach:
// pwsh is not available here, so (1) the script source is asserted to read and write raw bytes through Latin-1 (code
// page 28591, one byte per character) and never through Get-Content, Set-Content or an ASCII encoding, and (2) the same
// algorithm, with the regex taken verbatim from the script, is run on byte-for-byte fixtures (UTF-8 with accents and a
// pound sign, with and without a BOM, CRLF and LF, the line present or absent) to show every other byte is unchanged.
test('M-RC21-5: the push switch rewrites only its own .env line, byte for byte',()=>{
 const source=readFileSync('scripts/Enable-PushedReplies.ps1','utf8');
 assert.match(source,/\[IO\.File\]::ReadAllBytes\(\$envFile\)/);assert.match(source,/\[IO\.File\]::WriteAllBytes\(\$envFile,/);
 assert.match(source,/GetEncoding\(28591\)/);
 assert.doesNotMatch(source,/-Encoding\s+ASCII/i,'Never ASCII');
 assert.doesNotMatch(source,/(Get|Set|Add)-Content[^\r\n]*envFile/i,'The .env is never read or written as text');
 const pattern=/\$pushLine = '([^']+)'/.exec(source)?.[1];assert.ok(pattern,'The line pattern is declared once');
 const rewrite=(bytes:Buffer,push:string)=>{
  let text=bytes.toString('latin1');const re=new RegExp(pattern!,'gm');const found=text.match(re)||[];
  const current=found.length?found[found.length-1].split('=').slice(1).join('=').trim().replace(/^['"]|['"]$/g,'').toLowerCase():'off';
  if(current===push)return bytes;
  if(found.length)text=text.replace(re,'ENGAGE_TURN_PUSH='+push);
  else{const newline=text.includes('\r\n')?'\r\n':'\n';if(text.length&&!text.endsWith('\n'))text+=newline;text+='ENGAGE_TURN_PUSH='+push+newline;}
  return Buffer.from(text,'latin1');
 };
 const secrets="SMTP_FROM='Ivory Café <hello@ivory.invalid>'\nSQL_PASSWORD='p£ss€word'\nPUBLIC_ORIGIN='https://x.invalid'\n";
 for(const bom of [false,true])for(const newline of ['\r\n','\n'])for(const existing of ['','ENGAGE_TURN_PUSH=off'+newline,"ENGAGE_TURN_PUSH='on'"+newline]){
  const body=secrets.replace(/\n/g,newline);
  const original=Buffer.concat([bom?Buffer.from([0xef,0xbb,0xbf]):Buffer.alloc(0),Buffer.from(body.slice(0,40)+'','utf8'),Buffer.from(body.slice(40),'utf8'),Buffer.from(existing,'utf8')]);
  const on=rewrite(original,'on');
  const expected=Buffer.concat([bom?Buffer.from([0xef,0xbb,0xbf]):Buffer.alloc(0),Buffer.from(body,'utf8'),Buffer.from('ENGAGE_TURN_PUSH=on'+newline,'utf8')]);
  if(existing.includes("'on'"))assert.ok(on.equals(original),'Already on: the file is not touched');
  else assert.ok(on.equals(expected),'Only the push line differs (bom '+bom+', '+JSON.stringify(newline)+', '+JSON.stringify(existing)+')');
  const text=on.toString('utf8');
  assert.ok(text.includes("Ivory Café")&&text.includes('p£ss€word'),'Accents and the pound sign survive');
  assert.ok(rewrite(rewrite(on,'off'),'on').equals(expected),'Switching off and on again changes nothing but the push line');
 }
 // A file whose last line has no line ending gets one, in the file's own style, before the new line.
 assert.equal(rewrite(Buffer.from("A='é'\r\nB='£'",'utf8'),'on').toString('utf8'),"A='é'\r\nB='£'\r\nENGAGE_TURN_PUSH=on\r\n");
});
