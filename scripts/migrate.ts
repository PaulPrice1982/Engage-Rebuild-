import 'dotenv/config';
import sql from 'mssql';
import {readFile} from 'node:fs/promises';
import {database,closeDatabase} from '../server/runtime/store.ts';
import {splitSchemaScript} from '../server/runtime/schema-indexes.mjs';
const pool=await database(),transaction=new sql.Transaction(pool);let begun=false;
// Tables in one transaction; then each guarded index batch (after the 001 index-section marker) on its own, so an index
// build on a busy table holds its locks only for that one statement. Every batch is guarded, so a re-run resumes.
try{const script=await readFile(new URL('../database/001-initial.sql',import.meta.url),'utf8'),{tables,indexes}=splitSchemaScript(script);await transaction.begin();begun=true;for(const batch of tables)await new sql.Request(transaction).batch(batch);await transaction.commit();begun=false;for(const batch of indexes)await new sql.Request(pool).batch(batch);console.log('SQL schema is ready.');}catch(error){if(begun)await transaction.rollback().catch(()=>{});throw error;}finally{await closeDatabase();}
