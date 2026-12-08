// Local container copy only (DB_ENGINE=sqlite). Production runs on SQL Server and never loads this engine.
// Same document store as SQL Server: one table per entity, the record's fields in a JSON `data` column, and the five
// metadata columns. Tables and indexes are created on first open, so a fresh local copy needs no migration step.
// Differences from SQL Server, all acceptable for one person testing locally:
//  - atomic() takes the same exclusive per-key lock (120 s timeout), but statements commit one by one: a request that
//    fails half way keeps what it had already written, where SQL Server would roll it back.
//  - Text comparison is case-sensitive except $regex searches (case-insensitive for A to Z, as SQL Server's collation).
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {names,schemas} from './schema.ts';

export const sqliteEnabled=()=>String(process.env.DB_ENGINE||'').trim().toLowerCase()==='sqlite';
export const sqlitePath=()=>resolve(process.env.SQLITE_PATH||'./var/engage.sqlite');

// Fields looked up often enough to deserve an index, where an entity has them.
const INDEXED=['workspace_id','conversation_id','source_id','embed_key','email','token_digest','owner_email','status','key','session_id','account_id',/* v0.7 scale */'name','scope'];
// v0.7 scale: a customer's rows by creation time (the same composite indexes as database/022 on SQL Server).
const BY_WORKSPACE_CREATED=['Message','Conversation','AgentUsage'];
const fieldExpression=(key:string)=>"(CASE json_type([data],'$."+key+"') WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'object' THEN NULL WHEN 'array' THEN NULL WHEN 'null' THEN NULL ELSE CAST(json_extract([data],'$."+key+"') AS TEXT) END)";

let db:DatabaseSync|null=null;
const statements=new Map<string,any>();
export function openSqlite(){
 if(db)return db;
 const file=sqlitePath();
 mkdirSync(dirname(file),{recursive:true});
 const opened=new DatabaseSync(file);
 opened.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=NORMAL;PRAGMA busy_timeout=5000;');
 for(const name of names){
  opened.exec('CREATE TABLE IF NOT EXISTS "'+name+'" ([id] TEXT PRIMARY KEY,[created_date] TEXT NOT NULL,[updated_date] TEXT NOT NULL,[created_by] TEXT NULL,[created_by_id] TEXT NULL,[data] TEXT NOT NULL CHECK (json_valid([data])))');
  opened.exec('CREATE INDEX IF NOT EXISTS "IX_'+name+'_created" ON "'+name+'" ([created_date])');
  const properties=schemas[name]?.properties||{};
  for(const key of INDEXED)if(properties[key]&&properties[key].type!=='number'&&properties[key].type!=='array'&&properties[key].type!=='object')
   opened.exec('CREATE INDEX IF NOT EXISTS "IX_'+name+'_'+key+'" ON "'+name+'" ('+fieldExpression(key)+')');
  if(BY_WORKSPACE_CREATED.includes(name))opened.exec('CREATE INDEX IF NOT EXISTS "IX_'+name+'_workspace_created" ON "'+name+'" ('+fieldExpression('workspace_id')+',[created_date])');
  // v0.7 limits: a conversation's latest messages (the history every typed turn reads). Without it SQLite searched the
  // customer's index and sorted every message the customer had, so one busy customer's turns slowed as the day went on.
  if(name==='Message')opened.exec('CREATE INDEX IF NOT EXISTS "IX_Message_conversation_created" ON "Message" ('+fieldExpression('conversation_id')+',[created_date])');
 }
 db=opened;
 return db;
}
export function closeSqlite(){if(db){statements.clear();db.close();db=null;}}

// The few hand-written SQL Server statements outside the entity layer (health checks) use TOP and [engage].[Table].
export function sqliteDialect(text:string){
 let out=text.replace(/\[engage\]\.\[([A-Za-z0-9_]+)\]/g,'"$1"');
 const top=/^\s*SELECT\s+TOP\s+(\d+)\s+/i.exec(out);
 if(top)out=out.replace(/^\s*SELECT\s+TOP\s+\d+\s+/i,'SELECT ')+' LIMIT '+top[1];
 return out;
}

export function sqliteQuery(text:string,params:any[]=[]){
 const database=openSqlite();
 const sql=sqliteDialect(text);
 let statement=statements.get(sql);
 if(!statement){statement=database.prepare(sql);statements.set(sql,statement);if(statements.size>500)statements.delete(statements.keys().next().value);}
 const bound:Record<string,any>={};
 params.forEach((v,i)=>{bound['p'+i]=v==null?null:typeof v==='number'?v:String(v);});
 if(/^\s*(SELECT|WITH)\b/i.test(sql))return {recordset:statement.all(bound),rowsAffected:[0]};
 const result=statement.run(bound);
 return {recordset:[],rowsAffected:[Number(result.changes)||0]};
}

// The same exclusive per-key lock as SQL Server's sp_getapplock, held for the whole of work(), 120 s timeout.
const held=new Map<string,Promise<void>>();
export async function sqliteLock<T>(key:string,work:()=>Promise<T>,timeoutMs=120000):Promise<T>{
 const previous=held.get(key)||Promise.resolve();
 let release:()=>void=()=>{};
 const mine=new Promise<void>(r=>{release=r;});
 const chained=previous.then(()=>mine);
 held.set(key,chained);
 try{
  let timer:any;
  const waited=await Promise.race([previous.then(()=>true),new Promise<boolean>(r=>{timer=setTimeout(()=>r(false),timeoutMs);timer.unref?.();})]);
  clearTimeout(timer);
  if(!waited)throw new Error('Request lock timed out');
  return await work();
 }finally{
  release();
  if(held.get(key)===chained)held.delete(key);
 }
}

// Fingerprint of the approved, ready knowledge for a workspace (the SQL Server version hashes the same rows).
export function sqliteKnowledgeRevision(workspaceId:string){
 const rows=sqliteQuery(`SELECT [id],[data] FROM "KnowledgeSource"
  WHERE `+fieldExpression('workspace_id')+`=@p0 AND json_extract([data],'$.approved')=1
  AND (json_extract([data],'$.archived')=0 OR json_extract([data],'$.archived') IS NULL)
  AND json_extract([data],'$.status')='ready' ORDER BY [id]`,[workspaceId]).recordset as any[];
 if(!rows.length)return '';
 const hash=createHash('sha256');
 for(const row of rows)hash.update(row.id+':'+createHash('sha256').update(row.data).digest('hex')+';');
 return hash.digest('hex').toUpperCase();
}
