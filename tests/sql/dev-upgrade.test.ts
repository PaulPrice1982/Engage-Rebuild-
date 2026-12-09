import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {entity,query,closeDatabase,atomic} from '../../server/runtime/store.ts';
import {applyReviewedMigration,featureSchemaState} from '../../server/runtime/apply-dev-schema.ts';
import {reviewDevSchema} from '../../server/runtime/dev-schema-review.mjs';
// v0.7 fix-sql: production runs only database/001-initial.sql; the guards below keep it in step with server/schemas.
import {readDevSchemaReview,REVIEWED_MIGRATIONS,REVIEWED_INDEXES,ALL_FEATURE_TABLES,schemaHash} from '../../server/runtime/dev-schema-review.mjs';
import {applyReviewedMigrations,missingReviewedIndexes} from '../../server/runtime/apply-dev-schema.ts';
import {SCHEMA_INDEXES,INDEX_SECTION_MARKER,indexBatches,splitSchemaScript} from '../../server/runtime/schema-indexes.mjs';
import {readdirSync,readFileSync,mkdtempSync,cpSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
test('real SQL upgrades the previous Dev schema additively, rolls back DDL failures and preserves customer rows',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Schema upgrade testing requires a disposable EngageTest database.');
 const previous=process.env.SQL_DATABASE;
 const read=file=>readFile(new URL('../../'+file,import.meta.url),'utf8');
 const installedSchema=await read('tests/fixtures/engage-schema-before-features.sql'),migration=await read('database/002-dev-knowledge-telemetry.sql');
 // CH14: the reviewed package also carries migration 003, which the review checks before anything is applied.
 // Spec v3.1: and migration 004 (test updated because the package now carries a fourth reviewed migration).
  // v0.7: and migrations 005 (staff console), 007 (billing), 010 (provider costs), 011 (commerce), 012 (conversation audit), 013 (customer care), 014 (handoff), 015 (proactive messages) 016 (Detent Actions) and 018 (best seller profile), because the package now carries them.
  // Listings catalogue: and migration 025 (CatalogueItem), because the package now carries it.
 reviewDevSchema({installedSchema,migration,migrations:{'database/003-transcript-import.sql':await read('database/003-transcript-import.sql'),'database/004-spec-v31.sql':await read('database/004-spec-v31.sql'),'database/005-staff-console.sql':await read('database/005-staff-console.sql'),'database/007-billing.sql':await read('database/007-billing.sql'),'database/010-provider-costs.sql':await read('database/010-provider-costs.sql'),'database/011-commerce.sql':await read('database/011-commerce.sql'),'database/012-conversation-audit.sql':await read('database/012-conversation-audit.sql'),'database/013-customer-care.sql':await read('database/013-customer-care.sql'),'database/014-handoff.sql':await read('database/014-handoff.sql'),'database/015-proactive-messages.sql':await read('database/015-proactive-messages.sql'),'database/016-detent-actions.sql':await read('database/016-detent-actions.sql'),'database/018-seller-profile.sql':await read('database/018-seller-profile.sql'),'database/022-scale-indexes.sql':await read('database/022-scale-indexes.sql'),'database/024-voice-capacity.sql':await read('database/024-voice-capacity.sql'),'database/025-catalogue.sql':await read('database/025-catalogue.sql')},sourceSchema:await read('database/001-initial.sql'),manifest:JSON.parse(await read('deploy/dev-schema-review.json'))});
 try{
  process.env.SQL_DATABASE='master';await query("IF DB_ID(N'EngageTestSchemaUpgrade') IS NULL CREATE DATABASE [EngageTestSchemaUpgrade];");await closeDatabase();process.env.SQL_DATABASE='EngageTestSchemaUpgrade';
  await atomic('upgrade-fixture',async()=>{for(const batch of installedSchema.split(/^GO\s*$/mi))if(batch.trim())await query(batch);});
  const workspace=await entity('Workspace').create({business_name:'Retain this synthetic customer',owner_email:'owner@example.invalid'});
  const message=await entity('Message').create({workspace_id:workspace.id,conversation_id:'synthetic',role:'visitor',content:'Preserve this synthetic conversation.'});
  const before=(await query("SELECT t.name AS table_name,c.name AS column_name,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='engage' ORDER BY t.name,c.column_id")).recordset;
  assert.equal((await featureSchemaState()).missing.length,8);
  await assert.rejects(()=>applyReviewedMigration(migration+"\nTHROW 51000, 'Synthetic migration rollback', 1;"));
  assert.equal((await featureSchemaState()).missing.length,8);assert.equal((await entity('Message').get(message.id)).content,'Preserve this synthetic conversation.');
  await applyReviewedMigration(migration);await applyReviewedMigration(migration);assert.equal((await featureSchemaState()).missing.length,0);
  assert.equal((await entity('Workspace').get(workspace.id)).business_name,'Retain this synthetic customer');assert.equal((await entity('Message').get(message.id)).content,'Preserve this synthetic conversation.');
  const after=(await query("SELECT t.name AS table_name,c.name AS column_name,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='engage' ORDER BY t.name,c.column_id")).recordset;
  for(const column of before)assert.ok(after.some(next=>JSON.stringify(next)===JSON.stringify(column)));
  const usage=await entity('AgentUsage').create({workspace_id:workspace.id,operation:'model',total_tokens:42,tokens_reported:true});assert.equal((await entity('AgentUsage').get(usage.id)).total_tokens,42);
 }finally{await closeDatabase();process.env.SQL_DATABASE=previous;}
});

// ---- v0.7 fix-sql guards. These run everywhere (no SQL Server needed). Production runs ONLY database/001-initial.sql,
// generated from server/schemas by scripts/generate-schema.mjs; numbered migrations from 002 run only on Dev, and the
// SQLite tests create tables themselves, so neither can catch a table or index production is missing. That is how
// SellerProfile (018) reached a release with every seller-profile call failing with "Invalid object name" on SQL Server.
// The rule and the commands are in docs/SQLSERVER-SCHEMA.md.
const root=fileURLToPath(new URL('../../',import.meta.url));
const text=(file:string)=>readFileSync(join(root,file),'utf8');
const schemaNames=()=>readdirSync(join(root,'server/schemas')).filter(file=>file.endsWith('.jsonc')).map(file=>file.slice(0,-6)).sort();
const createdTables=(sql:string)=>new Set([...sql.matchAll(/CREATE TABLE \[engage\]\.\[([^\]]+)\]/g)].map(match=>match[1]));
const normal=(sql:string)=>sql.replaceAll('\r\n','\n').trim();
const statement=(sql:string)=>normal(normal(sql).replace(/^--[^\n]*(?:\n|$)/gm,''));// a batch without its comment lines
test('guard: every schema in server/schemas has a table in the generated database/001-initial.sql',()=>{
 const tables=createdTables(text('database/001-initial.sql'));
 const missing=schemaNames().filter(name=>!tables.has(name));
 assert.deepEqual(missing,[],'Production would fail with "Invalid object name" for: '+missing.join(', ')+'. Run node scripts/generate-schema.mjs and update deploy/dev-schema-review.json (docs/SQLSERVER-SCHEMA.md).');
 for(const name of ALL_FEATURE_TABLES)assert.ok(tables.has(name),'Reviewed Dev migration table '+name+' is missing from 001, so production would not have it');
});
test('guard: database/001-initial.sql is exactly what scripts/generate-schema.mjs writes from server/schemas today',()=>{
 const dir=mkdtempSync(join(tmpdir(),'engage-schema-'));
 try{
  cpSync(join(root,'server/schemas'),join(dir,'server/schemas'),{recursive:true});
  execFileSync(process.execPath,[join(root,'scripts/generate-schema.mjs')],{cwd:dir,stdio:'pipe'});
  assert.equal(normal(readFileSync(join(dir,'database/001-initial.sql'),'utf8')),normal(text('database/001-initial.sql')),'database/001-initial.sql is stale: run node scripts/generate-schema.mjs (docs/SQLSERVER-SCHEMA.md)');
 }finally{rmSync(dir,{recursive:true,force:true});}
});
test('guard: the reviewed manifest pins the generated 001 and lists the migrations in the reviewed order',()=>{
 const manifest=JSON.parse(text('deploy/dev-schema-review.json')),hash=schemaHash(text('database/001-initial.sql'));
 assert.equal(manifest.sourceSchemaSha256,hash,'deploy/dev-schema-review.json sourceSchemaSha256 must be the hash of the regenerated 001');
 assert.ok(manifest.compatibleInstalledSchemas.some((item:any)=>item.sha256===hash),'a fresh install of this 001 must be a reviewed baseline for the next release');
 assert.deepEqual(manifest.migrations.map((item:any)=>item.file),REVIEWED_MIGRATIONS.map(item=>item.file),'manifest and REVIEWED_MIGRATIONS are matched by position');
 const numbers=REVIEWED_MIGRATIONS.map(item=>Number(item.file.match(/database\/(\d{3})-/)![1]));
 assert.deepEqual(numbers,[...numbers].sort((a,b)=>a-b),'reviewed migrations are listed in number order (016, 018, 022, ...)');
 for(const item of REVIEWED_MIGRATIONS)assert.equal(manifest.migrations.find((entry:any)=>entry.file===item.file).sha256,schemaHash(text(item.file)),item.file+' differs from its reviewed checksum');
});
test('guard: every reviewed index is in the generated 001, one guarded batch per statement, word for word as in its migration',()=>{
 const script=text('database/001-initial.sql'),{tables,indexes}=splitSchemaScript(script);
 assert.ok(script.includes(INDEX_SECTION_MARKER),'001 carries the index section marker');
 assert.ok(tables.length>schemaNames().length&&indexes.length>0);
 assert.deepEqual([...REVIEWED_INDEXES].sort(),SCHEMA_INDEXES.map(item=>item.name).sort(),'server/runtime/schema-indexes.mjs and REVIEWED_INDEXES name the same indexes');
 const expected=SCHEMA_INDEXES.flatMap(indexBatches);
 assert.deepEqual(indexes.map(statement),expected.map(statement),'the 001 index section is exactly the schema-indexes batches');
 for(const index of SCHEMA_INDEXES){
  const migration=splitSchemaScript(text(index.migration)).tables.map(statement);
  for(const batch of indexBatches(index))assert.ok(migration.includes(statement(batch)),index.name+': '+index.migration+' must hold the same guarded batch as 001');
  assert.ok(createdTables(script).has(index.table));
 }
 for(const batch of indexes){
  const statements=statement(batch).split(/;\s*/).filter(Boolean);
  assert.equal(statements.length,1,'one statement per index batch');
  assert.match(statement(batch),/^IF (?:NOT EXISTS \(SELECT 1 FROM sys\.indexes WHERE name=N'[A-Za-z_]+' AND object_id=OBJECT_ID\(N'engage\.[A-Za-z]+'\)\)|COL_LENGTH\(N'engage\.[A-Za-z]+',N'idx_[a-z_]+'\) IS NULL)\n /,'every index batch is guarded, so 001 can run again');
 }
 // 022 also runs one guarded statement per batch on Dev (each in its own transaction: server/runtime/apply-dev-schema.ts).
 for(const batch of splitSchemaScript(text('database/022-scale-indexes.sql')).tables.filter(batch=>!/^SET XACT_ABORT/m.test(batch)))
  assert.equal(statement(batch).split(/;\s*/).filter(Boolean).length,1,'022 holds one statement per batch');
 // The installers run the index section after the table transaction, each batch on its own.
 const updater=text('deploy/Update-Application-Backends.ps1');
 // RC2: the update script now runs the reviewed schema tool (scripts/prod-schema.ts), which does the same split.
 assert.ok(updater.includes("scripts\\prod-schema.ts")&&updater.includes('--apply --database $database'),'production update installs through the reviewed schema tool');
 assert.ok(text('scripts/prod-schema.ts').includes('splitSchemaScript')&&text('scripts/prod-schema.ts').includes('for(const batch of indexes)await new sql.Request(pool).batch(batch)'),'the schema tool runs index batches outside the table transaction');
 assert.ok(text('scripts/migrate.ts').includes('splitSchemaScript'),'db:migrate does the same');
});

// ---- SQL Server: needs CI's SQL Server job (SQL_TEST=true and a disposable EngageTest database).
test('real SQL: every reviewed migration (002 to 022) applies twice, and 022 leaves every reviewed index in place',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Schema upgrade testing requires a disposable EngageTest database.');
 const previous=process.env.SQL_DATABASE;
 const installedSchema=text('tests/fixtures/engage-schema-before-features.sql');
 const review=await readDevSchemaReview(root,root);
 assert.deepEqual(review.migrations.map((item:any)=>item.file),REVIEWED_MIGRATIONS.map(item=>item.file));
 try{
  process.env.SQL_DATABASE='master';await query("IF DB_ID(N'EngageTestAllMigrations') IS NULL CREATE DATABASE [EngageTestAllMigrations];");await closeDatabase();process.env.SQL_DATABASE='EngageTestAllMigrations';
  await atomic('all-migrations-fixture',async()=>{for(const batch of installedSchema.split(/^GO\s*$/mi))if(batch.trim())await query(batch);});
  const workspace=await entity('Workspace').create({business_name:'Retain this synthetic customer',owner_email:'owner@example.invalid'});
  const first=await applyReviewedMigrations(review.migrations);
  assert.deepEqual(first.applied,REVIEWED_MIGRATIONS.map(item=>item.file),'016, 018 and 022 run in order with the rest');
  const second=await applyReviewedMigrations(review.migrations);
  assert.deepEqual(second.applied,first.applied,'a second run is a no-op that succeeds (idempotent)');
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,[]);
  assert.deepEqual(await missingReviewedIndexes(),[],'every 022 index exists');
  const seller=await entity('SellerProfile').create({workspace_id:workspace.id,status:'draft',revision:1});
  assert.equal((await entity('SellerProfile').filter({workspace_id:workspace.id}))[0].id,seller.id,'SellerProfile (018) is usable on SQL Server');
  assert.equal((await entity('Workspace').get(workspace.id)).business_name,'Retain this synthetic customer');
 }finally{await closeDatabase();process.env.SQL_DATABASE=previous;}
});
test('real SQL: the generated 001 alone (as production runs it) creates every schema table and every reviewed index, and runs twice',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Schema upgrade testing requires a disposable EngageTest database.');
 const previous=process.env.SQL_DATABASE;
 const {tables,indexes}=splitSchemaScript(text('database/001-initial.sql'));
 try{
  process.env.SQL_DATABASE='master';await query("IF DB_ID(N'EngageTestProduction001') IS NULL CREATE DATABASE [EngageTestProduction001];");await closeDatabase();process.env.SQL_DATABASE='EngageTestProduction001';
  for(let run=0;run<2;run++){
   await atomic('production-001-tables',async()=>{for(const batch of tables)await query(batch);});
   for(const batch of indexes)await atomic('production-001-index',()=>query(batch));
  }
  const present=new Set((await query("SELECT t.name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name='engage'")).recordset.map((row:any)=>row.name));
  assert.deepEqual(schemaNames().filter(name=>!present.has(name)),[],'every server/schemas table exists after 001');
  assert.deepEqual(await missingReviewedIndexes(),[],'every reviewed index exists after 001');
  const workspace=await entity('Workspace').create({business_name:'Production schema check',owner_email:'owner@example.invalid'});
  await entity('SellerProfile').create({workspace_id:workspace.id,status:'draft',revision:1});
  assert.equal((await entity('SellerProfile').filter({workspace_id:workspace.id})).length,1,'no "Invalid object name" for SellerProfile');
 }finally{await closeDatabase();process.env.SQL_DATABASE=previous;}
});
