// CH14 against real SQL Server: migration 003 upgrades the current Dev schema additively, rolls back on failure,
// is repeatable, moves interim imports out of the draft configuration without loss, and its rollback script
// refuses to remove a table that still holds imports. Conversations with accepted facts and a pending action are
// unchanged throughout. Uses a disposable database only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {entity,entities,query,closeDatabase,atomic} from '../../server/runtime/store.ts';
import {applyReviewedMigration,applyReviewedMigrations,featureSchemaState} from '../../server/runtime/apply-dev-schema.ts';
import {reviewDevSchema,REVIEWED_MIGRATIONS,ALL_FEATURE_TABLES} from '../../server/runtime/dev-schema-review.mjs';
import {listImports,saveImport,expiry} from '../../server/shared/transcript-store.ts';
import {readState} from '../../server/shared/conversation-state.ts';

const read=(file:string)=>readFile(new URL('../../'+file,import.meta.url),'utf8');
const columns=async()=>(await query("SELECT t.name AS table_name,c.name AS column_name,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='engage' ORDER BY t.name,c.column_id")).recordset;
const batches=async(sql:string)=>{for(const batch of sql.split(/^GO\s*$/mi))if(batch.trim())await query(batch);};
async function freshDatabase(name:string){
 process.env.SQL_DATABASE='master';
 await query("IF DB_ID(N'"+name+"') IS NOT NULL BEGIN ALTER DATABASE ["+name+"] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE ["+name+"]; END; CREATE DATABASE ["+name+"];");
 await closeDatabase();process.env.SQL_DATABASE=name;
}
// Tables this fixture lacks: TranscriptImport (003) and, since spec v3.1, the migration 004 tables (and since v0.7, 012). Updated because the
// package now carries migration 004 as well; the checks on 003 itself are unchanged.
const ADDED=REVIEWED_MIGRATIONS.slice(1).flatMap((item:any)=>item.tables);
const INDEX_TABLES=new Set(REVIEWED_MIGRATIONS.flatMap((item:any)=>item.indexOn||[]));
const job=(n:number)=>({id:'import-'+'b'.repeat(11)+n+'-1',revision:1,status:'proposed',file_name:'call-'+n+'.txt',format:'txt',purpose:'workflow_design',checksum:String(n).repeat(64),
 created_at:new Date().toISOString(),created_by:'owner@example.invalid',expires_at:expiry(),flags:[],redaction:{counts:{}},turns:[{id:'t1',speaker:'visitor',text:'Synthetic'}],proposal:{items:[{id:'p1',kind:'route'}]},merged_items:[]});

test('real SQL: migration 003 upgrades, rolls back on failure, repeats, moves interim imports and rolls back safely',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Schema upgrade testing requires a disposable EngageTest database.');
 const previous=process.env.SQL_DATABASE;
 const installedSchema=await read('tests/fixtures/engage-schema-before-transcript-import.sql'),sourceSchema=await read('database/001-initial.sql');
 const texts=Object.fromEntries(await Promise.all(REVIEWED_MIGRATIONS.map(async(item:any)=>[item.file,await read(item.file)])));
 const review=reviewDevSchema({installedSchema,sourceSchema,migrations:texts,manifest:JSON.parse(await read('deploy/dev-schema-review.json'))});
 const migration003=texts['database/003-transcript-import.sql'];
 try{
  await freshDatabase('EngageTestTranscriptUpgrade');
  await atomic('upgrade-fixture',()=>batches(installedSchema));
  // A live conversation with accepted facts and a booking still in flight, and a draft holding interim imports.
  const workspace=await entity('Workspace').create({business_name:'Retain this synthetic customer',owner_email:'owner@example.invalid',status:'active'});
  const state={schema:1,state_version:2,sequence:2,facts:{'purchase.budget':{value:'£12,000',status:'confirmed'}},questions:[],events:[]};
  const conversation=await entity('Conversation').create({workspace_id:workspace.id,conversation_state:state,action_attempts:[{id:'attempt-1-1',action:'callback_booking',status:'running',idempotency_key:'conversation:synthetic'}]});
  const draft=await entity('BDConfigVersion').create({workspace_id:workspace.id,owner_email:'owner@example.invalid',version:0,status:'draft',transcript_imports:[job(1),job(2)],conversation_web:{routes:[],nodes:[],edges:[]},conversation_web_revision:4});
  const before=await columns();
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,ADDED,'Only the new tables are missing on the current Dev schema');

  await assert.rejects(()=>applyReviewedMigration(migration003+"\nTHROW 51000, 'Synthetic migration failure', 1;",{tables:['TranscriptImport'],lock:'transcript-import-schema-v1'}));
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,ADDED,'A failed migration leaves nothing behind');

  const applied=await applyReviewedMigrations(review.migrations);
  assert.deepEqual(applied.applied,REVIEWED_MIGRATIONS.map((item:any)=>item.file));
  await applyReviewedMigrations(review.migrations);
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,[],'Repeatable');
  const after=await columns();
  for(const column of before)assert.ok(after.some(next=>JSON.stringify(next)===JSON.stringify(column)),'Existing column unchanged: '+column.table_name+'.'+column.column_name);
  // RC2: an index-only migration (022) may add idx_ lookup columns to the tables its review names (indexOn); no other
  // column may be added to an existing table.
  const lookup=(column:any)=>INDEX_TABLES.has(column.table_name)&&/^idx_/.test(column.column_name);
  assert.ok(after.filter(column=>!ADDED.includes(column.table_name)&&!lookup(column)).length===before.filter(column=>!lookup(column)).length,'No column was added to an existing table');
  const indexes=(await query("SELECT i.name FROM sys.indexes i JOIN sys.tables t ON t.object_id=i.object_id WHERE t.name='TranscriptImport' AND i.name IS NOT NULL ORDER BY i.name")).recordset.map((row:any)=>row.name);
  assert.ok(indexes.includes('IX_TranscriptImport_workspace_id')&&indexes.includes('IX_TranscriptImport_created'));

  const storedConversation=await entity('Conversation').get(conversation.id);
  assert.deepEqual(readState(storedConversation).facts,state.facts,'Accepted facts survive the migration');
  assert.equal(storedConversation.action_attempts[0].status,'running','The pending action is untouched for reconciliation');

  const service={entities:entities('transcript-upgrade-test')};
  const {imports,record}=await atomic('conversation-web-draft:'+workspace.id,()=>listImports(service,workspace));
  assert.deepEqual(imports.map(item=>item.id).sort(),[job(1).id,job(2).id],'Interim imports move into the table');
  assert.deepEqual((await entity('BDConfigVersion').get(draft.id)).transcript_imports,[]);
  assert.equal((await entity('BDConfigVersion').get(draft.id)).conversation_web_revision,4);
  await saveImport(service,record,{...imports[0],status:'merged',merged_items:['p1']});
  const rows=await entity('TranscriptImport').filter({workspace_id:workspace.id,import_id:imports[0].id});
  assert.equal(rows.length,1);assert.equal(rows[0].status,'merged');
  await assert.rejects(()=>entity('TranscriptImport').create({workspace_id:workspace.id,import_id:'x',checksum:'c',expires_at:expiry(),status:'published'}),/Invalid value/,'The storage boundary enforces the declared contract');

  const rollback=await read('database/rollback/003-transcript-import.sql');
  await assert.rejects(()=>atomic('rollback-003',()=>batches(rollback)),/still holds imports/);
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,[],'The table and its imports are kept');
  await entity('TranscriptImport').deleteMany({workspace_id:workspace.id});
  await atomic('rollback-003',()=>batches(rollback));
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,['TranscriptImport'],'An empty table is removed');
  // v0.7: every reviewed v0.7 migration is rolled back with its own script, newest first, each refusing tables that hold
  // rows (016 Detent Actions, 015 proactive messages, 014 handoff, 013 customer care, 012 conversation audit, 011 commerce, 010 provider costs,
  // 007 billing, 005 staff console). Added because the package now carries them; without them the earlier schema is not reached.
  // RC2: 022 (index-only: its indexes and lookup columns) and 018 (Your best seller) are rolled back first, newest first.
  await atomic('rollback-022',async()=>batches(await read('database/rollback/022-scale-indexes.sql')));
  await atomic('rollback-018',async()=>batches(await read('database/rollback/018-seller-profile.sql')));
  await atomic('rollback-016',async()=>batches(await read('database/rollback/016-detent-actions.sql')));
  await atomic('rollback-015',async()=>batches(await read('database/rollback/015-proactive-messages.sql')));
  await atomic('rollback-014',async()=>batches(await read('database/rollback/014-handoff.sql')));
  await atomic('rollback-013',async()=>batches(await read('database/rollback/013-customer-care.sql')));
  await atomic('rollback-012',async()=>batches(await read('database/rollback/012-conversation-audit.sql')));
  await atomic('rollback-011',async()=>batches(await read('database/rollback/011-commerce.sql')));
  await atomic('rollback-010',async()=>batches(await read('database/rollback/010-provider-costs.sql')));
  await atomic('rollback-007',async()=>batches(await read('database/rollback/007-billing.sql')));
  await atomic('rollback-005',async()=>batches(await read('database/rollback/005-staff-console.sql')));
  // Migration 004 is rolled back with its own script, which also refuses tables that hold rows.
  await atomic('rollback-004',async()=>batches(await read('database/rollback/004-spec-v31.sql')));
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,ADDED,'The empty v3.1 tables are removed');
  assert.deepEqual(await columns(),before,'Rolled back exactly to the earlier schema');
  assert.deepEqual(readState(await entity('Conversation').get(conversation.id)).facts,state.facts,'Conversations survive the rollback');
  await applyReviewedMigrations(review.migrations);
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,[],'Rolling forward again works');

  await freshDatabase('EngageTestTranscriptFresh');
  await atomic('fresh-install',()=>batches(sourceSchema));
  assert.deepEqual((await featureSchemaState(ALL_FEATURE_TABLES)).missing,[],'A fresh install creates every reviewed table');
  const fresh=await columns();
  await applyReviewedMigrations(review.migrations);
  assert.deepEqual(await columns(),fresh,'The reviewed migrations are no-ops on a fresh install');
 }finally{await closeDatabase();process.env.SQL_DATABASE=previous;}
});
