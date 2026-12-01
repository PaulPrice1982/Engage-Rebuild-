import 'dotenv/config';
import sql from 'mssql';
import {readFile} from 'node:fs/promises';
import {database,closeDatabase} from '../server/runtime/store.ts';
const pool=await database(),transaction=new sql.Transaction(pool);let begun=false;
try{const script=await readFile(new URL('../database/001-initial.sql',import.meta.url),'utf8');await transaction.begin();begun=true;for(const batch of script.split(/^GO\s*$/mi)){if(batch.trim())await new sql.Request(transaction).batch(batch);}await transaction.commit();begun=false;console.log('SQL schema is ready.');}catch(error){if(begun)await transaction.rollback().catch(()=>{});throw error;}finally{await closeDatabase();}
