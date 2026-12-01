import {readDevSchemaReview,FEATURE_TABLES} from './dev-schema-review.mjs';
import {atomic,query,closeDatabase} from './store.ts';
import {pathToFileURL} from 'node:url';
export async function featureSchemaState(){
 const rows=(await query("SELECT t.name AS table_name,c.name AS column_name,ty.name AS type_name FROM sys.tables t JOIN sys.schemas s ON s.schema_id=t.schema_id JOIN sys.columns c ON c.object_id=t.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id WHERE s.name='engage' AND t.name IN ("+FEATURE_TABLES.map((_,i)=>'@p'+i).join(',')+")",FEATURE_TABLES)).recordset;
 const missing=FEATURE_TABLES.filter(name=>!rows.some(row=>row.table_name===name));
 for(const name of FEATURE_TABLES.filter(name=>!missing.includes(name)))for(const [column,type] of [['id','nvarchar'],['data','nvarchar'],['created_date','nvarchar'],['updated_date','nvarchar'],['created_by','nvarchar'],['created_by_id','nvarchar']])if(!rows.some(row=>row.table_name===name&&row.column_name===column&&row.type_name===type))throw Error('An existing feature table has an incompatible shape.');
 return {missing};
}
export async function applyReviewedMigration(sql){
 return atomic('dev-knowledge-telemetry-schema-v1',async()=>{
  for(const batch of sql.split(/^GO\s*$/mi))if(batch.trim())await query(batch);
  const state=await featureSchemaState();if(state.missing.length)throw Error('The Dev migration is incomplete.');
  return {tables:FEATURE_TABLES.length};
 });
}
async function main(){
 if(process.env.PUBLIC_ORIGIN!=='https://engage-dev.mialab.co.uk'||process.env.SQL_DATABASE!=='Detent-Engage-Dev'||Number(process.env.PORT)!==3003)throw Error('Schema installation is restricted to Engage Dev.');
 const mode=process.argv[2],review=await readDevSchemaReview(process.argv[3],process.argv[4]);
 if(!['--check','--apply'].includes(mode))throw Error('Choose --check or --apply.');
 // One-time SQL credentials are supplied by the local PowerShell credential prompt, never saved.
 if(process.env.DETENT_MIGRATION_SQL_USER&&process.env.DETENT_MIGRATION_SQL_PASSWORD){process.env.SQL_USER=process.env.DETENT_MIGRATION_SQL_USER;process.env.SQL_PASSWORD=process.env.DETENT_MIGRATION_SQL_PASSWORD;}
 const state=await featureSchemaState();
 if(!state.missing.length){console.log('Reviewed Dev feature tables are already present.');return;}
 if(mode==='--check'){
  const permissions=(await query("SELECT HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','CREATE TABLE') AS create_table,HAS_PERMS_BY_NAME('engage','SCHEMA','ALTER') AS alter_schema")).recordset[0];
  console.log('Reviewed additive Dev migration required for '+state.missing.length+' feature tables.');
  process.exitCode=permissions.create_table===1&&permissions.alter_schema===1?10:20;return;
 }
 await applyReviewedMigration(review.migration);
 console.log('Reviewed additive Dev migration committed. Existing customer tables and rows were not changed.');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{await main();}catch(error){console.error('Dev schema preflight/migration failed: '+(/review|baseline|checksum|shape|restricted|--check|--apply/i.test(error.message)?error.message:'Check the one-time SQL migration credentials and database permissions. The running service has not been changed.'));process.exitCode=1;}finally{await closeDatabase();}
}
