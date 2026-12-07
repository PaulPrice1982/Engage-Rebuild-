import sql from 'mssql';
import {AsyncLocalStorage} from 'node:async_hooks';
import {randomBytes,createHash} from 'node:crypto';
import {schemas,entityName,validate,meta} from './schema.ts';
import {compileFilter,compileOrder} from './sql-filter.ts';
import {HttpError} from './errors.ts';
// The local container copy runs on SQLite (DB_ENGINE=sqlite); everything else, production included, on SQL Server.
import {sqliteEnabled,openSqlite,closeSqlite,sqliteQuery,sqliteLock,sqliteKnowledgeRevision} from './store-sqlite.ts';
const LITE=sqliteEnabled();
export const dbContext=new AsyncLocalStorage<any>();
let pool:any;let connecting:any;
export async function database(){if(LITE)return openSqlite();if(!pool){if(!process.env.SQL_SERVER||!process.env.SQL_DATABASE||!process.env.SQL_USER||!process.env.SQL_PASSWORD)throw new Error('Configure SQL_SERVER, SQL_DATABASE, SQL_USER and SQL_PASSWORD');pool=new sql.ConnectionPool({server:process.env.SQL_SERVER,port:Number(process.env.SQL_PORT||1433),database:process.env.SQL_DATABASE,user:process.env.SQL_USER,password:process.env.SQL_PASSWORD,options:{encrypt:process.env.SQL_ENCRYPT!=='false',trustServerCertificate:process.env.SQL_TRUST_CERTIFICATE==='true'},pool:{max:Math.max(5,Math.min(200,Number(process.env.SQL_POOL_MAX)||20)),min:0,idleTimeoutMillis:30000},requestTimeout:120000});connecting=pool.connect().catch(error=>{pool=null;connecting=null;throw error;});}return connecting;}
export async function closeDatabase(){if(LITE)return closeSqlite();if(pool){await pool.close();pool=null;connecting=null;}}
export async function query(text:string,params:any[]=[]){if(LITE)return sqliteQuery(text,params);const context=dbContext.getStore();const execute=async()=>{const connection=context?.transaction||await database();const request=new sql.Request(connection);for(let i=0;i<params.length;i++){const v=params[i];request.input('p'+i,typeof v==='number'?sql.Float:sql.NVarChar(sql.MAX),v==null?null:typeof v==='number'?v:String(v));}return request.query(text);};if(!context?.transaction)return execute();const pending=(context.queue||Promise.resolve()).then(execute);context.queue=pending.catch(()=>{});return pending;}

// Spec v3.1 SCALE-07: lock waits and transaction lengths are measured, per lock family (the key up to its first ':'),
// so contention shows in /api/metrics instead of only as slow answers. Keys are never recorded, only their family.
export const lockStats:any={families:{}};
const lockFamily=(key:string)=>(String(key).match(/^[a-z][a-z-]*(?=:)/i)?.[0]||'workspace').slice(0,40);
function recordLock(key:string,waitMs:number,holdMs:number,failed:boolean){
 const f=lockStats.families[lockFamily(key)]??={count:0,failed:0,wait_ms_total:0,wait_ms_max:0,hold_ms_total:0,hold_ms_max:0,waits_over_1s:0};
 f.count++;if(failed)f.failed++;f.wait_ms_total+=waitMs;f.hold_ms_total+=holdMs;f.wait_ms_max=Math.max(f.wait_ms_max,waitMs);f.hold_ms_max=Math.max(f.hold_ms_max,holdMs);if(waitMs>=1000)f.waits_over_1s++;
}
export async function atomic<T>(key:string,work:()=>Promise<T>):Promise<T>{if(dbContext.getStore()?.transaction)return work();const asked=performance.now();let locked=0;const timed=async()=>{locked=performance.now();return work();};const finish=(failed:boolean)=>{const end=performance.now();recordLock(key,(locked||end)-asked,locked?end-locked:0,failed);};if(LITE){try{const result=await sqliteLock(key,()=>dbContext.run({transaction:'sqlite'},timed));finish(false);return result;}catch(error){finish(true);throw error;}}const transaction=new sql.Transaction(await database());await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);const context:any={transaction};try{const result=await dbContext.run(context,async()=>{await query("DECLARE @r int; EXEC @r=sp_getapplock @Resource=@p0,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=120000; IF @r<0 THROW 50001,'Request lock timed out',1;",['engage:'+createHash('sha256').update(key).digest('hex')]);return timed();});await context.queue;await transaction.commit();finish(false);return result;}catch(error){await context.queue;await transaction.rollback().catch(()=>{});finish(true);throw error;}}
const decode=(row:any)=>({...JSON.parse(row.data),...Object.fromEntries(meta.map(k=>[k,row[k]]))});

// Chunks are written before a source becomes ready and removed with their source.
// A fingerprint of eligible source rows detects changes across IIS worker processes.
export async function knowledgeSourceRevision(workspaceId:string):Promise<string>{
 if(LITE)return sqliteKnowledgeRevision(workspaceId);
 const result=await query(`SELECT CONVERT(varchar(64), HASHBYTES('SHA2_256',
  STRING_AGG(CONVERT(varchar(max), CONCAT([id], ':', CONVERT(varchar(64), HASHBYTES('SHA2_256', [data]), 2), ';')), '')
  WITHIN GROUP (ORDER BY [id])), 2) AS revision
  FROM [engage].[KnowledgeSource]
  WHERE [idx_workspace_id]=CONVERT(nvarchar(254), @p0)
  AND [approved]=1 AND ([archived]=0 OR [archived] IS NULL) AND [status]='ready'`,[workspaceId]);
 return result.recordset[0]?.revision||'';
}

export function entity(name:string,actor='system'){
 entityName(name);const table=LITE?'"'+name+'"':'[engage].['+name+']';
 const filter=async(filters:any={},sort:any='-created_date',limit=100,skip=0)=>{if(sort&&typeof sort==='object'){skip=sort.skip??skip;limit=sort.limit??limit;sort=sort.sort||'-created_date';}sort=sort||'-created_date';if(typeof sort!=='string')throw new Error('Invalid sort');limit=Math.min(Math.max(Number(limit)||100,1),10000);skip=Math.max(Number(skip)||0,0);if(!Number.isInteger(limit)||!Number.isInteger(skip))throw new Error('Invalid pagination');const compiled=compileFilter(filters,schemas[name].properties,LITE?'sqlite':'mssql');const order=compileOrder(sort,compiled.field);const result=await query('SELECT * FROM '+table+' WHERE '+compiled.text+' ORDER BY '+order+(LITE?' LIMIT '+limit+' OFFSET '+skip:' OFFSET '+skip+' ROWS FETCH NEXT '+limit+' ROWS ONLY'),compiled.params);return result.recordset.map(decode);};
 const get=async(id:string)=>{const result=await query('SELECT * FROM '+table+' WHERE id=@p0',[String(id)]);if(!result.recordset[0])throw new HttpError(404,'Record not found');return decode(result.recordset[0]);};
 const create=async(input:any)=>{const values=validate(name,input);for(const[k,spec]of Object.entries<any>(schemas[name].properties)){if(values[k]===undefined&&spec.default!==undefined)values[k]=structuredClone(spec.default);}const id=randomBytes(12).toString('hex'),now=new Date().toISOString();await query('INSERT INTO '+table+' (id,created_date,updated_date,created_by,created_by_id,data) VALUES (@p0,@p1,@p1,@p2,@p2,@p3)',[id,now,actor,JSON.stringify(values)]);return get(id);};
 const update=async(id:string,input:any)=>{const values=validate(name,input);return atomic('entity:'+name+':'+id,async()=>{const before=await get(id);const data={...before,...values};for(const k of meta)delete data[k];await query('UPDATE '+table+' SET data=@p1,updated_date=@p2 WHERE id=@p0',[String(id),JSON.stringify(data),new Date().toISOString()]);return get(id);});};
 const replace=async(id:string,input:any)=>atomic('entity:'+name+':'+id,async()=>{await get(id);await query('UPDATE '+table+' SET data=@p1,updated_date=@p2 WHERE id=@p0',[String(id),JSON.stringify(validate(name,input)),new Date().toISOString()]);return get(id);});
 const remove=async(id:string)=>{await query('DELETE FROM '+table+' WHERE id=@p0',[String(id)]);return {id};};
 const count=async(filters:any={})=>{const c=compileFilter(filters,schemas[name].properties,LITE?'sqlite':'mssql');return Number((await query('SELECT '+(LITE?'COUNT(*)':'COUNT_BIG(*)')+' AS total FROM '+table+' WHERE '+c.text,c.params)).recordset[0].total);};
 return {get,filter,list:(sort?:any,limit?:number,skip?:number)=>filter({},sort,limit,skip),create,update,replace,delete:remove,count,
 bulkCreate:(values:any[])=>atomic('bulk:'+name,async()=>{if(!Array.isArray(values)||values.length>1000)throw new Error('Invalid batch');const out=[];for(const v of values)out.push(await create(v));return out;}),
 deleteMany:(filters:any)=>atomic('bulk:'+name,async()=>{const c=compileFilter(filters,schemas[name].properties,LITE?'sqlite':'mssql');const r=await query('DELETE FROM '+table+' WHERE '+c.text,c.params);return {deleted_count:r.rowsAffected[0]};}),
 updateMany:(filters:any,changes:any)=>atomic('bulk:'+name,async()=>{let skip=0,matched=0; // Snapshot IDs before modifying fields that take part in the filter.
 const ids:string[]=[];while(true){const rows=await filter(filters,'id',1000,skip);ids.push(...rows.map(x=>x.id));if(rows.length<1000)break;skip+=rows.length;}for(const id of ids){await update(id,changes.$set||changes);matched++;}return {modified_count:matched};}),
 // v0.7 ops: run `work` under a named lock held by one process at a time across the deployment (see exclusive below).
 exclusive:<T>(key:string,work:()=>Promise<T>)=>exclusive('entity:'+name+':'+key,work)};
}
// v0.7 ops: a named lock across every process that shares the database, held until the work's writes are committed.
// It is the same SQL Server application lock as atomic(), but it is also taken inside an open transaction (atomic() runs
// nested work without a lock of its own), where it is held until that outer transaction commits, so another process
// never reads state this work has not yet committed. On SQLite (one local process) it is the in-process lock.
export async function exclusive<T>(key:string,work:()=>Promise<T>):Promise<T>{
 if(LITE)return sqliteLock('exclusive:'+key,work);
 if(!dbContext.getStore()?.transaction)return atomic('exclusive:'+key,work);
 await query("DECLARE @r int; EXEC @r=sp_getapplock @Resource=@p0,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=120000; IF @r<0 THROW 50001,'Request lock timed out',1;",['engage:'+createHash('sha256').update('exclusive:'+key).digest('hex')]);
 return work();
}
export function entities(actor='system'){return new Proxy({}, {get:(_,name:string)=>entity(name,actor)}) as any;}
