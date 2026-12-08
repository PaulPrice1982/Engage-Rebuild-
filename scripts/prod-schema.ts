// Production schema review, check and install (go-live, 08/12/2026). SQL Server only.
//
// Run from the application folder (the one holding .env) in an Administrator PowerShell window:
//   node --env-file=.env --import tsx scripts/prod-schema.ts --review
//       Package only, no database: database/001-initial.sql and every reviewed migration (002 to 024) must match the
//       checksums in deploy/dev-schema-review.json and pass the additive-only rules in server/runtime/dev-schema-review.mjs.
//   node --env-file=.env --import tsx scripts/prod-schema.ts --check
//       The review, then a READ-ONLY look at the database named in .env: lists any Engage table that is missing.
//       Exit code 0 means every table is present, 3 means tables are missing (run --apply), 1 means an error.
//   node --env-file=.env --import tsx scripts/prod-schema.ts --apply --database <the SQL_DATABASE value from .env>
//       The review, then 001-initial.sql: its tables in one transaction (it creates only tables that do not exist yet) and each
//       index batch after the index marker on its own, then each
//       reviewed migration 002 to 024 in order, each in its own transaction (each is a no-op when its tables exist),
//       then the check again. --database must repeat the database name, so the wrong database cannot be changed by mistake.
//
// The application's SQL login normally cannot create tables. For --apply, set DETENT_MIGRATION_SQL_USER and
// DETENT_MIGRATION_SQL_PASSWORD in that PowerShell window only (never in .env); they replace SQL_USER and SQL_PASSWORD for
// this run. Nothing here prints a password, a key or a connection string.
import {splitSchemaScript} from '../server/runtime/schema-indexes.mjs';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {reviewDevPackage,REVIEWED_MIGRATIONS,ALL_FEATURE_TABLES} from '../server/runtime/dev-schema-review.mjs';

export const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');

// Every table the fresh-install schema creates, in file order.
export function schemaTables(sqlText:string){return [...String(sqlText).matchAll(/CREATE TABLE \[engage\]\.\[([^\]]+)\]/g)].map(match=>match[1]);}

// What to do, from the command line and environment. Throws a plain-English error for anything unsafe.
// 001-initial.sql as production runs it: the table batches (one transaction) and the guarded index batches after the
// '-- engage:index-batches' marker (each on its own).
export const schemaSteps=(sourceSchema:string)=>splitSchemaScript(sourceSchema) as {tables:string[],indexes:string[]};
export function planFromArgs(argv:string[],env:any=process.env){
 const mode=['--review','--check','--apply'].find(flag=>argv.includes(flag));
 if(!mode)throw Error('Choose --review, --check or --apply.');
 if(mode!=='--review'){
  if(String(env.DB_ENGINE||'').toLowerCase()==='sqlite')throw Error('This tool is for the production SQL Server database. DB_ENGINE=sqlite is the local copy.');
  if(!env.SQL_SERVER||!env.SQL_DATABASE)throw Error('SQL_SERVER and SQL_DATABASE must be set in .env.');
 }
 if(mode==='--apply'){
  const i=argv.indexOf('--database'),named=i<0?'':String(argv[i+1]||'');
  if(!named)throw Error('Add --database followed by the database name from .env, to confirm which database to change.');
  if(named!==String(env.SQL_DATABASE))throw Error('The database named after --database does not match SQL_DATABASE in .env. Nothing was changed.');
 }
 return {mode:mode.slice(2) as 'review'|'check'|'apply',useMigrationLogin:!!(env.DETENT_MIGRATION_SQL_USER&&env.DETENT_MIGRATION_SQL_PASSWORD)};
}

// The package review: the same rules the Dev installer applies, against the files in this folder.
export async function reviewPackage(root=ROOT){
 const read=(file:string)=>readFile(path.join(root,file),'utf8');
 const [sourceSchema,manifestText,...texts]=await Promise.all([read('database/001-initial.sql'),read('deploy/dev-schema-review.json'),...REVIEWED_MIGRATIONS.map(item=>read(item.file))]);
 const migrations=Object.fromEntries(REVIEWED_MIGRATIONS.map((item,index)=>[item.file,texts[index]]));
 const review=reviewDevPackage({sourceSchema,migrations,manifest:JSON.parse(manifestText)});
 return {...review,sourceSchema,tables:schemaTables(sourceSchema)};
}

async function installedTables(query:any){
 return new Set<string>(((await query("SELECT t.name AS name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name='engage'")).recordset||[]).map((row:any)=>String(row.name)));
}

async function main(){
 const plan=planFromArgs(process.argv.slice(2));
 const review=await reviewPackage();
 const first=REVIEWED_MIGRATIONS[0].file.match(/\d{3}/)?.[0],last=REVIEWED_MIGRATIONS.at(-1)?.file.match(/\d{3}/)?.[0];
 console.log('Package review passed: 001-initial.sql ('+review.tables.length+' tables) and '+review.migrations.length+' reviewed migrations ('+first+' to '+last+') match deploy/dev-schema-review.json.');
 if(plan.mode==='review')return;
 if(plan.useMigrationLogin){process.env.SQL_USER=process.env.DETENT_MIGRATION_SQL_USER;process.env.SQL_PASSWORD=process.env.DETENT_MIGRATION_SQL_PASSWORD;}
 const store=await import('../server/runtime/store.ts');
 try{
  const report=async(label:string)=>{
   const present=await installedTables(store.query),missing=review.tables.filter(name=>!present.has(name));
   console.log(label+': '+(review.tables.length-missing.length)+' of '+review.tables.length+' Engage tables present in '+process.env.SQL_DATABASE+'.'+(missing.length?' Missing: '+missing.join(', ')+'.':''));
   return missing;
  };
  const before=await report('Before');
  if(plan.mode==='check'){
   // RC2 fix-sql: the reviewed lookup indexes (022, 024) count too, so a database with every table but no indexes is
   // reported as needing --apply instead of passing and leaving worker polls to scan whole tables.
   const {featureSchemaState,missingReviewedIndexes}=await import('../server/runtime/apply-dev-schema.ts');
   const indexes=before.length?[]:await missingReviewedIndexes();
   if(indexes.length)console.log('Missing lookup indexes: '+indexes.join(', ')+'.');
   if(!before.length&&!indexes.length){await featureSchemaState(ALL_FEATURE_TABLES);console.log('Schema check passed. Nothing to install.');}
   else{console.log('Run this tool with --apply to install the missing tables and indexes.');process.exitCode=3;}
   return;
  }
  const sql=(await import('mssql')).default,pool=await store.database(),transaction=new sql.Transaction(pool);let begun=false;
  try{
   await transaction.begin();begun=true;
   const {tables,indexes}=schemaSteps(review.sourceSchema);
   for(const batch of tables)await new sql.Request(transaction).batch(batch);
   await transaction.commit();begun=false;
   // RC2: after the '-- engage:index-batches' marker each guarded index batch runs on its own (its own transaction), as
   // scripts/migrate.ts and Update-Application-Backends.ps1 do, so a long index build never holds the table transaction.
   for(const batch of indexes)await new sql.Request(pool).batch(batch);
   console.log('Step 1 of 2: 001-initial.sql committed ('+tables.length+' table batches in one transaction, '+indexes.length+' index batches each on its own).');
  }catch(error){if(begun)await transaction.rollback().catch(()=>{});throw error;}
  const {applyReviewedMigrations}=await import('../server/runtime/apply-dev-schema.ts');
  const applied=await applyReviewedMigrations(review.migrations);
  console.log('Step 2 of 2: reviewed migrations committed in order: '+applied.applied.map((file:string)=>path.basename(file)).join(', ')+'.');
  const after=await report('After');
  if(after.length){console.error('Some tables are still missing. Stop here and contact engineering.');process.exitCode=1;}
  else console.log('Schema install complete. Existing tables and rows were not changed.');
 }finally{await store.closeDatabase();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 // Errors are shown without stack traces or connection details.
 try{await main();}catch(error:any){console.error('Schema tool stopped: '+String(error?.message||error).replace(/(password|pwd)=[^;\s]*/gi,'$1=***'));process.exitCode=1;}
}
