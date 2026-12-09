import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewDevSchema,readDevSchemaReview,schemaHash,REVIEWED_MIGRATIONS} from '../../server/runtime/dev-schema-review.mjs';
const read=file=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
// CH14: the package now carries two reviewed migrations (002 and 003), so the review input includes both.
// Spec v3.1: a third reviewed migration (004) ships, so the package input includes it too.
// v0.7: migrations 005 (staff console), 007 (billing), 010 (provider costs), 011 (commerce), 012 (conversation audit), 013 (customer care tables), 014 (handoff), 015 (proactive messages) 016 (Detent Actions) and 018 (best seller profile) ship, so the package input includes them as well.
// Listings catalogue: migration 025 (CatalogueItem) ships, so the package input includes it (test updated because the package changed).
const input=()=>({sourceSchema:read('database/001-initial.sql'),installedSchema:read('tests/fixtures/engage-schema-before-features.sql'),migration:read('database/002-dev-knowledge-telemetry.sql'),migrations:{'database/003-transcript-import.sql':read('database/003-transcript-import.sql'),'database/004-spec-v31.sql':read('database/004-spec-v31.sql'),'database/005-staff-console.sql':read('database/005-staff-console.sql'),'database/007-billing.sql':read('database/007-billing.sql'),'database/010-provider-costs.sql':read('database/010-provider-costs.sql'),'database/011-commerce.sql':read('database/011-commerce.sql'),'database/012-conversation-audit.sql':read('database/012-conversation-audit.sql'),'database/013-customer-care.sql':read('database/013-customer-care.sql'),'database/014-handoff.sql':read('database/014-handoff.sql'),'database/015-proactive-messages.sql':read('database/015-proactive-messages.sql'),'database/016-detent-actions.sql':read('database/016-detent-actions.sql'),'database/018-seller-profile.sql':read('database/018-seller-profile.sql'),'database/022-scale-indexes.sql':read('database/022-scale-indexes.sql'),'database/024-voice-capacity.sql':read('database/024-voice-capacity.sql'),'database/025-catalogue.sql':read('database/025-catalogue.sql')},manifest:JSON.parse(read('deploy/dev-schema-review.json'))});
test('reviewed Dev migration accepts the installed baseline and harmless Windows line endings',()=>{
 const original=input(),result=reviewDevSchema(original);assert.equal(result.tables.length,54);// CH14: 8 feature tables plus TranscriptImport; v3.1: plus the 6 coordination, job and proposal tables; v0.7 cost: plus CustomerProfile, StaffAuditEvent and StaffNote (005); plus the 3 provider cost tables; v0.7 masterreq: plus ConversationAuditEvent (012); v0.7 staff2: plus the 5 customer care tables (013); v0.7 triggers: plus ProactiveMessage and ProactiveStat (015); v0.7 actions: plus the 4 Detent Actions tables (016); v0.7 billing: plus the 3 billing tables (007); v0.7 handoff: plus the 9 handoff tables (014); v0.7 commerce: plus the 7 commerce tables (011); v0.7 seller: plus SellerProfile (018); listings catalogue: plus CatalogueItem (025), so 54 (count changed because the package now carries migration 025)
 assert.equal(reviewDevSchema({...original,installedSchema:'\uFEFF'+original.installedSchema.replace(/\r?\n/g,'\r\n')}).installedHash,result.installedHash);
 assert.doesNotThrow(()=>reviewDevSchema({...original,installedSchema:original.sourceSchema}));
});
test('unknown schemas, changed migration files and destructive SQL remain blocked',()=>{
 const original=input();assert.throws(()=>reviewDevSchema({...original,installedSchema:original.installedSchema+'\n-- unreviewed change'}),/baseline/);
 assert.throws(()=>reviewDevSchema({...original,sourceSchema:original.sourceSchema+'\n-- changed'}),/staged SQL/);
 assert.throws(()=>reviewDevSchema({...original,migration:original.migration+'\nDELETE FROM engage.Workspace;'}),/checksum/);
 const migration=original.migration+'\nDROP TABLE engage.Workspace;';assert.throws(()=>reviewDevSchema({...original,migration,manifest:{...original.manifest,migrationSha256:schemaHash(migration)}}),/additive/);
});
test('staging may defer only permission-denied baseline reads; installation and package checks remain strict',async()=>{
 const original=input();let deniedCode='EPERM',tamper=false;
 const read=async file=>{if(file.includes('installed-app'))throw Object.assign(Error('restricted installed baseline'),{code:deniedCode});if(file.endsWith('dev-schema-review.json'))return JSON.stringify(original.manifest);if(file.endsWith('002-dev-knowledge-telemetry.sql'))return original.migration;if(file.endsWith('003-transcript-import.sql'))return original.migrations['database/003-transcript-import.sql'];if(file.endsWith('004-spec-v31.sql'))return original.migrations['database/004-spec-v31.sql'];if(file.endsWith('005-staff-console.sql'))return original.migrations['database/005-staff-console.sql'];if(file.endsWith('007-billing.sql'))return original.migrations['database/007-billing.sql'];if(file.endsWith('010-provider-costs.sql'))return original.migrations['database/010-provider-costs.sql'];if(file.endsWith('011-commerce.sql'))return original.migrations['database/011-commerce.sql'];if(file.endsWith('012-conversation-audit.sql'))return original.migrations['database/012-conversation-audit.sql'];if(file.endsWith('013-customer-care.sql'))return original.migrations['database/013-customer-care.sql'];if(file.endsWith('014-handoff.sql'))return original.migrations['database/014-handoff.sql'];if(file.endsWith('015-proactive-messages.sql'))return original.migrations['database/015-proactive-messages.sql'];if(file.endsWith('016-detent-actions.sql'))return original.migrations['database/016-detent-actions.sql'];if(file.endsWith('018-seller-profile.sql'))return original.migrations['database/018-seller-profile.sql'];if(file.endsWith('022-scale-indexes.sql'))return original.migrations['database/022-scale-indexes.sql'];if(file.endsWith('024-voice-capacity.sql'))return original.migrations['database/024-voice-capacity.sql'];if(file.endsWith('025-catalogue.sql'))return original.migrations['database/025-catalogue.sql'];return original.sourceSchema+(tamper?'\n-- changed':'');};
 await assert.rejects(readDevSchemaReview('source-package','installed-app',{read}),/restricted/);
 assert.equal((await readDevSchemaReview('source-package','installed-app',{read,allowDeferredRead:true})).deferred,true);
 tamper=true;await assert.rejects(readDevSchemaReview('source-package','installed-app',{read,allowDeferredRead:true}),/staged SQL/);
 tamper=false;deniedCode='ENOENT';await assert.rejects(readDevSchemaReview('source-package','installed-app',{read,allowDeferredRead:true}),/restricted/);
});
test('Dev installer reviews and applies schema additions before stopping the service, without putting credentials on the command line',()=>{
 const installer=read('deploy/Apply-Dev-Voice.ps1');assert.ok(installer.indexOf('dev-schema-review.mjs')<installer.indexOf('Stop-Service'));
 assert.ok(installer.indexOf('--apply $source $appRoot')<installer.indexOf('Stop-Service'));
 assert.match(installer,/Get-Credential/);assert.match(installer,/finally\s*\{\s*\$env:DETENT_MIGRATION_SQL_USER = \$savedMigrationUser/);
 assert.doesNotMatch(installer,/--password|--sql-password/i);assert.doesNotMatch(installer,/Hash -ne.*Hash/);
 assert.doesNotMatch(installer,/dev-schema-review\.mjs[^\n]*--stage/);
});


test('Dev startup checks installed tables and seeds catalogues using CRUD only',async()=>{
 const {loadSource}=await import('./helpers/load-source.ts');
 const previous={PUBLIC_ORIGIN:process.env.PUBLIC_ORIGIN,SQL_DATABASE:process.env.SQL_DATABASE,PORT:process.env.PORT};
 let missing=['AgentUsage'];const created=[];
 const module=await loadSource(new URL('../../server/runtime/feature-schema.ts',import.meta.url),{
  './apply-dev-schema.ts':{featureSchemaState:async()=>({missing})},
  './store.ts':{atomic:async(_key,fn)=>fn(),entity:()=>({filter:async()=>[],create:async row=>created.push(row)})}
 });
 try{
  Object.assign(process.env,{PUBLIC_ORIGIN:'https://engage-dev.mialab.co.uk',SQL_DATABASE:'Detent-Engage-Dev',PORT:'3003'});
  await assert.rejects(module.ensureFeatureSchema(),/reviewed Dev database migration/);assert.equal(created.length,0);
  missing=[];await module.ensureFeatureSchema();assert.equal(created.length,4);assert.ok(created.filter(row=>row.connection_type==='calendar').every(row=>row.published));const voice=created.find(row=>row.key==='elevenlabs-voice');assert.equal(voice.published,false);assert.equal(voice.connection_type,'voice');
 }finally{for(const [key,value] of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});

test('CH14 migration 003 is reviewed on its own checksum and table list, and the earlier baseline stays installable',()=>{
 const original=input(),file='database/003-transcript-import.sql',text=original.migrations[file];
 assert.doesNotThrow(()=>reviewDevSchema({...original,installedSchema:read('tests/fixtures/engage-schema-before-transcript-import.sql')}),'The current Dev baseline upgrades');
 assert.doesNotThrow(()=>reviewDevSchema({...original,installedSchema:original.sourceSchema}),'A fresh install with the table is a reviewed baseline for the next release');
 assert.throws(()=>reviewDevSchema({...original,migrations:{}}),/missing from the package/);
 const keep={'database/004-spec-v31.sql':original.migrations['database/004-spec-v31.sql'],'database/005-staff-console.sql':original.migrations['database/005-staff-console.sql'],'database/007-billing.sql':original.migrations['database/007-billing.sql'],'database/010-provider-costs.sql':original.migrations['database/010-provider-costs.sql'],'database/011-commerce.sql':original.migrations['database/011-commerce.sql'],'database/012-conversation-audit.sql':original.migrations['database/012-conversation-audit.sql'],'database/014-handoff.sql':original.migrations['database/014-handoff.sql'],'database/015-proactive-messages.sql':original.migrations['database/015-proactive-messages.sql'],'database/016-detent-actions.sql':original.migrations['database/016-detent-actions.sql'],'database/018-seller-profile.sql':original.migrations['database/018-seller-profile.sql'],'database/022-scale-indexes.sql':original.migrations['database/022-scale-indexes.sql'],'database/024-voice-capacity.sql':original.migrations['database/024-voice-capacity.sql'],'database/025-catalogue.sql':original.migrations['database/025-catalogue.sql']};
 assert.throws(()=>reviewDevSchema({...original,migrations:{...keep,[file]:text+'\n-- changed'}}),/checksum/);
 const extra=text+'\nCREATE TABLE [engage].[Unreviewed] ([id] nvarchar(64) NOT NULL PRIMARY KEY);';
 const reseal=(sql,tables=['TranscriptImport'])=>({...original,migrations:{...keep,[file]:sql},manifest:{...original.manifest,migrations:[original.manifest.migrations[0],{...original.manifest.migrations[1],sha256:schemaHash(sql),tables},...original.manifest.migrations.slice(2)]}});
 assert.throws(()=>reviewDevSchema(reseal(extra)),/only its reviewed feature tables/,'A re-sealed checksum cannot add a table');
 assert.throws(()=>reviewDevSchema(reseal(extra,['TranscriptImport','Unreviewed'])),/not approved/,'The manifest alone cannot approve a table');
 assert.throws(()=>reviewDevSchema(reseal(text+'\nALTER TABLE [engage].[Conversation] ADD [x] int;')),/cannot alter/);
 assert.throws(()=>reviewDevSchema(reseal(text+'\nDROP TABLE [engage].[Conversation];')),/additive/);
 assert.throws(()=>reviewDevSchema({...original,manifest:{...original.manifest,version:1}}),/Unrecognised/);
 const rollback=read('database/rollback/003-transcript-import.sql');assert.match(rollback,/IF EXISTS \(SELECT 1 FROM \[engage\]\.\[TranscriptImport\]\)\s+THROW/,'The rollback refuses while imports exist');
});
test('CH14 the Dev installer ships migration 003, records it and waits for the transcript store to report ready',()=>{
 const installer=read('deploy/Apply-Dev-Voice.ps1');
 assert.match(installer,/'database\\003-transcript-import\.sql'/);
 // v0.7 ops: the receipt list names every reviewed migration (it stopped at 003 while 004 to 013 shipped).
 const names=REVIEWED_MIGRATIONS.map(item=>item.file.replace(/^database\/|\.sql$/g,''));
 assert.ok(installer.includes("foreach ($migration in @("+names.map(name=>"'"+name+"'").join(',')+"))"),'The installer records a receipt for every reviewed migration');
 for(const item of REVIEWED_MIGRATIONS)assert.ok(installer.includes("'"+item.file.replace('/','\\')+"'"),'The installer requires '+item.file+' in the package');
 assert.match(installer,/-contains 'transcript-import-store-v1'/);
 assert.match(read('server/app.ts'),/SELECT TOP 1 id FROM \[engage\]\.\[TranscriptImport\][^\n]*'transcript-import-store-v1'/);
});
