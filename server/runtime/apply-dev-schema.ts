import {readDevSchemaReview,FEATURE_TABLES,ALL_FEATURE_TABLES,REVIEWED_MIGRATIONS,REVIEWED_INDEXES} from './dev-schema-review.mjs';
import {atomic,query,closeDatabase} from './store.ts';
import {pathToFileURL} from 'node:url';
// tables defaults to the 002 feature tables so existing callers keep their meaning; startup and the installer
// pass ALL_FEATURE_TABLES to cover every reviewed migration.
export async function featureSchemaState(tables:string[]=FEATURE_TABLES){
 if(!tables.length)return {missing:[] as string[]};// v0.7 scale: an index-only migration names no table
 const rows=(await query("SELECT t.name AS table_name,c.name AS column_name,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='engage' AND t.name IN ("+tables.map((_,i)=>'@p'+i).join(',')+")",tables)).recordset;
 const missing=tables.filter(name=>!rows.some(row=>row.table_name===name));
 for(const name of tables.filter(name=>!missing.includes(name)))for(const [column,type] of [['id','nvarchar'],['data','nvarchar'],['created_date','nvarchar'],['updated_date','nvarchar'],['created_by','nvarchar'],['created_by_id','nvarchar']])if(!rows.some(row=>row.table_name===name&&row.column_name===column&&row.type_name===type))throw Error('An existing feature table has an incompatible shape.');
 return {missing};
}
// v0.7 scale: the reviewed indexes (index-only migrations such as 022) that are not yet installed.
export async function missingReviewedIndexes(names:string[]=REVIEWED_INDEXES){
 if(!names.length)return [];
 const rows=(await query("SELECT i.name AS name FROM sys.indexes i JOIN sys.tables t ON t.object_id=i.object_id JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name='engage' AND i.name IN ("+names.map((_,i)=>'@p'+i).join(',')+")",names)).recordset;
 return names.filter(name=>!rows.some((row:any)=>row.name===name));
}
// One reviewed table migration in one transaction: a failure rolls back every statement in it.
// v0.7 fix-sql: an index-only migration (no tables, such as 022) runs each guarded batch in its own short transaction
// instead. One transaction around every index build held locks on Message, Conversation and AgentUsage for the whole
// run, blocking visitor writes on a busy database. Each batch is guarded (IF NOT EXISTS / COL_LENGTH IS NULL), so a
// failure part-way leaves the built indexes in place and a re-run carries on. The indexes are then checked to exist.
export async function applyReviewedMigration(sql:string,{tables=FEATURE_TABLES,lock=REVIEWED_MIGRATIONS[0].lock,indexes=[]}:{tables?:string[],lock?:string,indexes?:string[]}={}){
 if(!tables.length&&indexes.length){
  const batches=sql.split(/^GO\s*$/mi).filter(batch=>batch.replace(/--[^\n]*/g,'').trim());
  for(const batch of batches)await atomic(lock,()=>query(batch));
  const missing=await missingReviewedIndexes(indexes);
  if(missing.length)throw Error('The Dev migration is incomplete: indexes '+missing.join(', ')+' are missing.');
  return {tables:0,indexes:indexes.length,batches:batches.length};
 }
 return atomic(lock,async()=>{
  for(const batch of sql.split(/^GO\s*$/mi))if(batch.trim())await query(batch);
  const state=await featureSchemaState(tables);if(state.missing.length)throw Error('The Dev migration is incomplete.');
  return {tables:tables.length};
 });
}
// Applies each reviewed migration in order; each is idempotent, so an installed one is a no-op.
export async function applyReviewedMigrations(migrations:{sql:string,tables:string[],lock:string,file:string,indexes?:string[]}[]){
 const applied=[];
 for(const item of migrations){await applyReviewedMigration(item.sql,{tables:item.tables,lock:item.lock,indexes:item.indexes||[]});applied.push(item.file);}
 // v0.7 fix-sql: every reviewed index (022) must exist once the migrations have run, or the install stops here.
 const missing=await missingReviewedIndexes();if(missing.length)throw Error('The Dev migration is incomplete: indexes '+missing.join(', ')+' are missing.');
 return {applied,tables:ALL_FEATURE_TABLES.length};
}
async function main(){
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('Schema installation is restricted to Engage Dev.');
 const mode=process.argv[2],review=await readDevSchemaReview(process.argv[3],process.argv[4]);
 if(!['--check','--apply'].includes(mode))throw Error('Choose --check or --apply.');
 // One-time SQL credentials are supplied by the local PowerShell credential prompt, never saved.
 if(process.env.DETENT_MIGRATION_SQL_USER&&process.env.DETENT_MIGRATION_SQL_PASSWORD){process.env.SQL_USER=process.env.DETENT_MIGRATION_SQL_USER;process.env.SQL_PASSWORD=process.env.DETENT_MIGRATION_SQL_PASSWORD;}
 const state=await featureSchemaState(ALL_FEATURE_TABLES),indexes=await missingReviewedIndexes();
 if(!state.missing.length&&!indexes.length){console.log('Reviewed Dev feature tables and indexes are already present.');return;}
 if(mode==='--check'){
  const permissions=(await query("SELECT HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') AS create_table,HAS_PERMS_BY_NAME('engage','SCHEMA','ALTER') AS alter_schema")).recordset[0];
  console.log('Reviewed additive Dev migration required for '+state.missing.length+' feature tables and '+indexes.length+' indexes.');
  process.exitCode=permissions.create_table===1&&permissions.alter_schema===1?10:20;return;
 }
 const result=await applyReviewedMigrations(review.migrations);
 console.log('Reviewed additive Dev migrations committed ('+result.applied.join(', ')+'). Existing customer tables and rows were not changed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main();}catch(error){console.error('Dev schema preflight/migration failed: '+(/review|baseline|checksum|shape|restricted|--check|--apply|missing from the package/i.test(error.message)?error.message:'Check the one-time SQL migration credentials and database permissions. The running service has not been changed.'));process.exitCode=1;}finally{await closeDatabase();}
}
