import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {entity,query,closeDatabase,atomic} from '../../server/runtime/store.ts';
import {applyReviewedMigration,featureSchemaState} from '../../server/runtime/apply-dev-schema.ts';
import {reviewDevSchema} from '../../server/runtime/dev-schema-review.mjs';
test('real SQL upgrades the previous Dev schema additively, rolls back DDL failures and preserves customer rows',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Schema upgrade testing requires a disposable EngageTest database.');
 const previous=process.env.SQL_DATABASE;
 const read=file=>readFile(new URL('../../'+file,import.meta.url),'utf8');
 const installedSchema=await read('tests/fixtures/engage-schema-before-features.sql'),migration=await read('database/002-dev-knowledge-telemetry.sql');
 // CH14: the reviewed package also carries migration 003, which the review checks before anything is applied.
 // Spec v3.1: and migration 004 (test updated because the package now carries a fourth reviewed migration).
  // v0.7: and migrations 005 (staff console), 007 (billing), 010 (provider costs), 011 (commerce), 012 (conversation audit), 013 (customer care), 014 (handoff), 015 (proactive messages) 016 (Detent Actions) and 018 (best seller profile), because the package now carries them.
  // v0.7 scale: and the index-only migration 022.
 reviewDevSchema({installedSchema,migration,migrations:{'database/003-transcript-import.sql':await read('database/003-transcript-import.sql'),'database/004-spec-v31.sql':await read('database/004-spec-v31.sql'),'database/005-staff-console.sql':await read('database/005-staff-console.sql'),'database/007-billing.sql':await read('database/007-billing.sql'),'database/010-provider-costs.sql':await read('database/010-provider-costs.sql'),'database/011-commerce.sql':await read('database/011-commerce.sql'),'database/012-conversation-audit.sql':await read('database/012-conversation-audit.sql'),'database/013-customer-care.sql':await read('database/013-customer-care.sql'),'database/014-handoff.sql':await read('database/014-handoff.sql'),'database/015-proactive-messages.sql':await read('database/015-proactive-messages.sql'),'database/016-detent-actions.sql':await read('database/016-detent-actions.sql'),'database/018-seller-profile.sql':await read('database/018-seller-profile.sql'),'database/022-scale-indexes.sql':await read('database/022-scale-indexes.sql')},sourceSchema:await read('database/001-initial.sql'),manifest:JSON.parse(await read('deploy/dev-schema-review.json'))});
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
