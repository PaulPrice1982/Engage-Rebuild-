import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {nextReleaseVersion,prepareRelease} from '../../scripts/release-version.mjs';
test('tagged deployments preserve commit identity across later publication and rollback',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'engage-tagged-release-'));try{
  const source=path.join(dir,'staged.json'),published=path.join(dir,'published.json');
  await writeFile(source,JSON.stringify({commit:'older',commitVersion:'2026.11.18v0.12'}));
  await writeFile(published,JSON.stringify({commit:'newer',version:'2026.11.19v0.8'}));
  const result=await prepareRelease(source,published,new Date('2026-11-20T14:00:00Z'));
  assert.equal(result.version,'2026.11.18v0.12');
  await writeFile(published,JSON.stringify(result));
  assert.equal((await prepareRelease(source,published,new Date('2026-11-21T14:00:00Z'))).publishedAt,result.publishedAt);
  await writeFile(source,JSON.stringify({commit:'bad',commitVersion:'broken'}));
  await assert.rejects(prepareRelease(source,published),/invalid format/);
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('published versions increment daily in UK time and release retries keep their number',()=>{
 const now=new Date('2026-11-18T14:00:00Z');assert.equal(nextReleaseVersion(null,'first',now),'2026.11.18v0.1');
 assert.equal(nextReleaseVersion({commit:'first',version:'2026.11.18v0.1'},'second',now),'2026.11.18v0.2');assert.equal(nextReleaseVersion({commit:'second',version:'2026.11.18v0.2'},'third',now),'2026.11.18v0.3');
 assert.equal(nextReleaseVersion({commit:'third',version:'2026.11.18v0.3'},'third',now),'2026.11.18v0.3');assert.equal(nextReleaseVersion({commit:'third',version:'2026.11.18v0.3'},'next',new Date('2026-11-19T00:00:00Z')),'2026.11.19v0.1');
 assert.equal(nextReleaseVersion(null,'summer',new Date('2026-07-01T23:30:00Z')),'2026.07.02v0.1');assert.throws(()=>nextReleaseVersion({version:'broken'},'next',now),/invalid format/);
});
test('publication assigns a version to staged metadata and preserves the commit and build details',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'engage-release-'));try{
  const source=path.join(dir,'staged.json'),published=path.join(dir,'published.json');await writeFile(source,JSON.stringify({commit:'next',builtAt:'synthetic-build'}));await writeFile(published,JSON.stringify({commit:'old',version:'2026.11.18v0.9'}));
  const result=await prepareRelease(source,published,new Date('2026-11-18T14:00:00Z'));assert.equal(result.version,'2026.11.18v0.10');assert.equal(result.commit,'next');assert.equal(result.builtAt,'synthetic-build');assert.equal(JSON.parse(await readFile(published,'utf8')).version,'2026.11.18v0.9');assert.deepEqual(JSON.parse(await readFile(source,'utf8')),result);
 }finally{await rm(dir,{recursive:true,force:true});}
});


test('conversation journey frontend publication and installer readiness require the new backend capability',async()=>{
 const capability='elevenlabs-speech-io-v2';
 const [workflow,installer,app]=await Promise.all(['.github/workflows/voice-dev.yml','deploy/Apply-Dev-Voice.ps1','server/app.ts'].map(file=>readFile(file,'utf8')));
 assert.ok(app.includes("'"+capability+"'"));
 assert.ok(workflow.includes("!(@($ready.capabilities) -contains '"+capability+"')"));
 assert.ok(installer.includes("-and (@($health.capabilities) -contains '"+capability+"')"));
 assert.ok(app.includes("'bd-instructions-v1'"));
 assert.ok(workflow.includes("!(@($ready.capabilities) -contains 'bd-instructions-v1')"));
 assert.ok(installer.includes("-and (@($health.capabilities) -contains 'bd-instructions-v1')"));
 assert.ok(installer.includes('--package-import-method=hardlink'));
 assert.match(installer,/Move-Item -LiteralPath \$next -Destination \$from/);
 assert.ok(workflow.indexOf(capability)<workflow.lastIndexOf('/static/Deploy-Static.ps1'));
});
