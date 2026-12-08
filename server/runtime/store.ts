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
export async function database(){if(LITE)return openSqlite();if(!pool){if(!process.env.SQL_SERVER||!process.env.SQL_DATABASE||!process.env.SQL_USER||!process.env.SQL_PASSWORD)throw new Error('Configure SQL_SERVER, SQL_DATABASE, SQL_USER and SQL_PASSWORD');pool=new sql.ConnectionPool({server:process.env.SQL_SERVER,port:Number(process.env.SQL_PORT||1433),database:process.env.SQL_DATABASE,user:process.env.SQL_USER,password:process.env.SQL_PASSWORD,options:{encrypt:process.env.SQL_ENCRYPT!=='false',trustServerCertificate:process.env.SQL_TRUST_CERTIFICATE==='true'},pool:{max:Math.max(5,Math.min(200,Number(process.env.SQL_POOL_MAX)||20)),min:0,idleTimeoutMillis:30000},requestTimeout:120000});connecting=pool.connect().then(async(connected:any)=>{await loadIndexedColumns(connected);return connected;}).catch(error=>{pool=null;connecting=null;throw error;});}return connecting;}
// v0.7 scale START: which [idx_<field>] lookup columns lead an index on each table (database/001, 013, 022). Read once
// per connection pool; entity filters then seek those indexes (runtime/sql-filter.ts). A failed read leaves the map
// empty, which is the earlier behaviour (correct, but every lookup reads the whole table).
const indexedColumns=new Map<string,Set<string>>();
export function setIndexedColumns(rows:{t:string,c:string}[]){indexedColumns.clear();for(const {t,c} of rows){if(!/^idx_[A-Za-z0-9_]+$/.test(String(c)))continue;const set=indexedColumns.get(t)||new Set<string>();set.add(String(c).slice(4));indexedColumns.set(t,set);}}
export const indexedFields=(table:string)=>indexedColumns.get(table);
async function loadIndexedColumns(connected:any){
 try{const result=await new sql.Request(connected).query(`SELECT t.name AS t, c.name AS c FROM sys.index_columns ic
  JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id JOIN sys.tables t ON t.object_id=ic.object_id
  JOIN sys.schemas s ON s.schema_id=t.schema_id WHERE s.name='engage' AND ic.key_ordinal=1 AND c.name LIKE 'idx[_]%'`);setIndexedColumns(result.recordset||[]);}
 catch{console.error(JSON.stringify({event:'index_map_unavailable'}));}
}
// Writes to the tables below change what visitor requests read from the configuration cache (runtime/config-cache.ts).
// Hooks run after the write is committed: straight away, or when the surrounding atomic() transaction commits.
const writeHooks:((name:string)=>void)[]=[];
export const onEntityWrite=(hook:(name:string)=>void)=>{writeHooks.push(hook);};
const notifyWrite=(name:string)=>{if(!writeHooks.length)return;const context=dbContext.getStore();const run=()=>{for(const hook of writeHooks){try{hook(name);}catch{}}};if(context?.transaction)(context.after??=[]).push(run);else run();};
const runAfter=(context:any)=>{for(const run of context?.after||[])run();};
// v0.7 scale END
// v0.7 limits: shared counters (rate limits, usage counts) run on their own small connection pool, outside any turn
// transaction, each as one auto-committed statement (outsideTransaction). Inside the turn transaction a counter row stayed
// locked until the turn committed, so one busy customer's turns queued on it and deadlocked across shards (measured on
// SQL Server: 2,144 s of update-lock waits and 197 deadlocks in one 250-visitor burst). A separate pool, not the main one:
// a turn holding a main-pool connection for its transaction must never wait for a second main-pool connection.
// SQL_COUNTER_POOL_MAX sets its size (default 10). SQLite keeps one connection, so there the work runs unchanged.
let sidePool:any=null;let sideConnecting:any=null;
async function sideDatabase(){if(!sidePool){await database();sidePool=new sql.ConnectionPool({server:process.env.SQL_SERVER,port:Number(process.env.SQL_PORT||1433),database:process.env.SQL_DATABASE,user:process.env.SQL_USER,password:process.env.SQL_PASSWORD,options:{encrypt:process.env.SQL_ENCRYPT!=='false',trustServerCertificate:process.env.SQL_TRUST_CERTIFICATE==='true'},pool:{max:Math.max(2,Math.min(50,Number(process.env.SQL_COUNTER_POOL_MAX)||10)),min:0,idleTimeoutMillis:30000},requestTimeout:30000});sideConnecting=sidePool.connect().catch((error:any)=>{sidePool=null;sideConnecting=null;throw error;});}return sideConnecting;}
export function outsideTransaction<T>(work:()=>Promise<T>):Promise<T>{if(LITE)return work();return dbContext.run({side:true},work);}
export async function closeDatabase(){if(LITE)return closeSqlite();if(sidePool){const side=sidePool;sidePool=null;sideConnecting=null;await side.close().catch(()=>{});}if(pool){await pool.close();pool=null;connecting=null;}}
// v0.7 scale START: every statement is counted, per process and per request scope (server/app.ts opens a scope per
// API request and adds the count to that function's totals in /api/metrics), so a hot path that grows with the number
// of customers or rows shows up as queries per request instead of only as slow answers.
export const queryMeter=new AsyncLocalStorage<{count:number}>();
export const queryStats:any={total:0};
// ENGAGE_QUERY_TRACE=on (development and load tests only) also counts each statement's shape, to find what a hot path runs.
const TRACE=String(process.env.ENGAGE_QUERY_TRACE||'').toLowerCase()==='on'&&process.env.NODE_ENV!=='production';
const shape=(text:string)=>text.replace(/\s+/g,' ').replace(/'(?!\$\.[A-Za-z0-9_.]*')[^']*'/g,"'?'").slice(0,160);// JSON paths ('$.field') are kept: field names, never values
const meter=(text?:string)=>{queryStats.total++;const scope=queryMeter.getStore();if(scope)scope.count++;
 if(TRACE&&text){const shapes=queryStats.shapes??={};const key=shape(text);if(shapes[key]||Object.keys(shapes).length<400)shapes[key]=(shapes[key]||0)+1;}};
// v0.7 scale END
// Speed (lat-db): with ENGAGE_QUERY_TRACE=on, a request run inside statementTrace (server/app.ts) also keeps each
// statement's shape, start and end time and the first calling line in server/functions or server/shared, so the
// reads and writes between a turn's arrival and its reply can be listed in order (scripts/load/turn-path.ts).
export const statementTrace=new AsyncLocalStorage<{t0:number,rows:any[],sent?:number}>();
const caller=()=>{const lines=String(new Error().stack||'').split('\n').slice(3);const hit=lines.find(l=>/server[\\/](functions|shared)[\\/]/.test(l))||lines.find(l=>!/runtime[\\/]store/.test(l))||'';return (hit.match(/server[\\/][^\s)]+/)?.[0]||'').replace(/\\/g,'/').replace(/:\d+$/,'');};
// ENGAGE_QUERY_DELAY_MS (with the trace on, never in production) adds that many milliseconds before each traced statement,
// to stand in for a SQL Server round trip when measuring on SQLite.
const DELAY_MS=TRACE?Math.min(50,Math.max(0,Number(process.env.ENGAGE_QUERY_DELAY_MS)||0)):0;
async function traced(text:string,run:()=>any){const scope:any=statementTrace.getStore();if(!scope||scope.rows.length>=400)return run();const row:any={shape:shape(text).slice(0,120),at:performance.now()-scope.t0,from:caller(),...(scope.off?{off:true}:{})};scope.rows.push(row);try{if(DELAY_MS)await new Promise(r=>setTimeout(r,DELAY_MS));return await run();}finally{row.ms=performance.now()-scope.t0-row.at;}}
// Work the reply does not wait for (it runs beside or after it): its statements are marked off the critical path.
export function offPath<T>(work:()=>Promise<T>):Promise<T>{const scope:any=TRACE?statementTrace.getStore():null;return scope?statementTrace.run({...scope,rows:scope.rows,off:true},work):work();}
export const statementTraces:any[]=[];
// Opens (or re-enters, after body parsing) a request's statement trace. Development and load tests only.
export function traceStatements(req:any,res:any,next:()=>void){if(!TRACE)return next();let scope=req.statementTrace;if(!scope){scope=req.statementTrace={id:String(req.requestId||''),route:String(req.path||'').slice(0,80),t0:performance.now(),rows:[]};res.once('finish',()=>{scope.sent=performance.now()-scope.t0;});statementTraces.push(scope);if(statementTraces.length>5000)statementTraces.shift();}return statementTrace.run(scope,next);}
export async function query(text:string,params:any[]=[]){if(TRACE&&statementTrace.getStore())return traced(text,()=>queryOnce(text,params));return queryOnce(text,params);}
async function queryOnce(text:string,params:any[]=[]){meter(text);if(LITE)return sqliteQuery(text,params);const context=dbContext.getStore();const execute=async()=>{const connection=context?.transaction||(context?.side?await sideDatabase():await database());const request=new sql.Request(connection);for(let i=0;i<params.length;i++){const v=params[i];request.input('p'+i,typeof v==='number'?sql.Float:sql.NVarChar(sql.MAX),v==null?null:typeof v==='number'?v:String(v));}return request.query(text);};if(!context?.transaction)return execute();const pending=(context.queue||Promise.resolve()).then(execute);context.queue=pending.catch(()=>{});return pending;}

// Spec v3.1 SCALE-07: lock waits and transaction lengths are measured, per lock family (the key up to its first ':'),
// so contention shows in /api/metrics instead of only as slow answers. Keys are never recorded, only their family.
export const lockStats:any={families:{}};
const lockFamily=(key:string)=>(String(key).match(/^[a-z][a-z-]*(?=:)/i)?.[0]||'workspace').slice(0,40);
function recordLock(key:string,waitMs:number,holdMs:number,failed:boolean){
 const f=lockStats.families[lockFamily(key)]??={count:0,failed:0,wait_ms_total:0,wait_ms_max:0,hold_ms_total:0,hold_ms_max:0,waits_over_1s:0};
 f.count++;if(failed)f.failed++;f.wait_ms_total+=waitMs;f.hold_ms_total+=holdMs;f.wait_ms_max=Math.max(f.wait_ms_max,waitMs);f.hold_ms_max=Math.max(f.hold_ms_max,holdMs);if(waitMs>=1000)f.waits_over_1s++;
}
export async function atomic<T>(key:string,work:()=>Promise<T>):Promise<T>{if(dbContext.getStore()?.transaction)return work();if(TRACE){const scope=statementTrace.getStore();if(scope&&scope.rows.length<400)scope.rows.push({shape:'LOCK '+lockFamily(key),at:performance.now()-scope.t0,ms:0,from:caller(),lock:true,...((scope as any).off?{off:true}:{})});if(scope&&DELAY_MS)await new Promise(r=>setTimeout(r,3*DELAY_MS));}const asked=performance.now();let locked=0;const timed=async()=>{locked=performance.now();return work();};const finish=(failed:boolean)=>{const end=performance.now();recordLock(key,(locked||end)-asked,locked?end-locked:0,failed);};if(LITE){const context:any={transaction:'sqlite'};try{const result=await sqliteLock(key,()=>dbContext.run(context,timed));finish(false);runAfter(context);return result;}catch(error){finish(true);runAfter(context);throw error;}}const transaction=new sql.Transaction(await database());await transaction.begin(sql.ISOLATION_LEVEL.READ_COMMITTED);const context:any={transaction};try{const result=await dbContext.run(context,async()=>{await query("DECLARE @r int; EXEC @r=sp_getapplock @Resource=@p0,@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=120000; IF @r<0 THROW 50001,'Request lock timed out',1;",['engage:'+createHash('sha256').update(key).digest('hex')]);return timed();});await context.queue;await transaction.commit();finish(false);runAfter(context);return result;}catch(error){await context.queue;await transaction.rollback().catch(()=>{});finish(true);throw error;}}
// Speed (lat-db): what get() would return for a row just written: the stored JSON parsed (so values are exactly what a
// read returns) and the meta columns as written. Meta column values are stored as strings (nvarchar on SQL Server).
const written=(json:string,row:any)=>decode({...Object.fromEntries(meta.map(k=>[k,row[k]==null?null:String(row[k])])),data:json});
const decode=(row:any)=>({...JSON.parse(row.data),...Object.fromEntries(meta.map(k=>[k,row[k]]))});

// Chunks are written before a source becomes ready and removed with their source.
// A fingerprint of eligible source rows detects changes across IIS worker processes.
export async function knowledgeSourceRevision(workspaceId:string):Promise<string>{
 if(LITE){meter();return sqliteKnowledgeRevision(workspaceId);}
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
 const filter=async(filters:any={},sort:any='-created_date',limit=100,skip=0)=>{if(sort&&typeof sort==='object'){skip=sort.skip??skip;limit=sort.limit??limit;sort=sort.sort||'-created_date';}sort=sort||'-created_date';if(typeof sort!=='string')throw new Error('Invalid sort');limit=Math.min(Math.max(Number(limit)||100,1),10000);skip=Math.max(Number(skip)||0,0);if(!Number.isInteger(limit)||!Number.isInteger(skip))throw new Error('Invalid pagination');if(!LITE)await database();const compiled=compileFilter(filters,schemas[name].properties,LITE?'sqlite':'mssql',indexedFields(name));const order=compileOrder(sort,compiled.field);const result=await query('SELECT * FROM '+table+' WHERE '+compiled.text+' ORDER BY '+order+(LITE?' LIMIT '+limit+' OFFSET '+skip:' OFFSET '+skip+' ROWS FETCH NEXT '+limit+' ROWS ONLY'),compiled.params);return result.recordset.map(decode);};
 const get=async(id:string)=>{const result=await query('SELECT * FROM '+table+' WHERE id=@p0',[String(id)]);if(!result.recordset[0])throw new HttpError(404,'Record not found');return decode(result.recordset[0]);};
 const create=async(input:any)=>{const values=validate(name,input);for(const[k,spec]of Object.entries<any>(schemas[name].properties)){if(values[k]===undefined&&spec.default!==undefined)values[k]=structuredClone(spec.default);}const id=randomBytes(12).toString('hex'),now=new Date().toISOString();const json=JSON.stringify(values);await query('INSERT INTO '+table+' (id,created_date,updated_date,created_by,created_by_id,data) VALUES (@p0,@p1,@p1,@p2,@p2,@p3)',[id,now,actor,json]);notifyWrite(name);return written(json,{id,created_date:now,updated_date:now,created_by:actor,created_by_id:actor});};
 const update=async(id:string,input:any)=>{const values=validate(name,input);return atomic('entity:'+name+':'+id,async()=>{const before=await get(id);const data={...before,...values};for(const k of meta)delete data[k];const json=JSON.stringify(data),now=new Date().toISOString();const result=await query('UPDATE '+table+' SET data=@p1,updated_date=@p2 WHERE id=@p0',[String(id),json,now]);notifyWrite(name);
  // Speed (lat-db): the row is returned as written instead of read straight back (one statement fewer per write). Inside
  // this write's transaction nothing else can change the row before commit; a row removed meanwhile is read as before (404).
  return result?.rowsAffected?.[0]===1?written(json,{...Object.fromEntries(meta.map(k=>[k,before[k]])),updated_date:now}):get(id);});};
 const replace=async(id:string,input:any)=>atomic('entity:'+name+':'+id,async()=>{await get(id);await query('UPDATE '+table+' SET data=@p1,updated_date=@p2 WHERE id=@p0',[String(id),JSON.stringify(validate(name,input)),new Date().toISOString()]);notifyWrite(name);return get(id);});
 const remove=async(id:string)=>{await query('DELETE FROM '+table+' WHERE id=@p0',[String(id)]);notifyWrite(name);return {id};};
 const count=async(filters:any={})=>{if(!LITE)await database();const c=compileFilter(filters,schemas[name].properties,LITE?'sqlite':'mssql',indexedFields(name));return Number((await query('SELECT '+(LITE?'COUNT(*)':'COUNT_BIG(*)')+' AS total FROM '+table+' WHERE '+c.text,c.params)).recordset[0].total);};
 // v0.7 scale: only the named fields of the matching rows (plus id and created_date), for list pages that filter and
 // sort every customer: a few hundred bytes a row instead of each whole document.
 const select=async(filters:any={},fields:string[]=[],sort:string='-created_date',limit=1000,skip=0)=>{
  const props=schemas[name].properties;limit=Math.min(Math.max(Math.floor(Number(limit))||1000,1),10000);skip=Math.max(Math.floor(Number(skip))||0,0);
  for(const key of fields)if(!meta.includes(key)&&!props[key])throw new Error('Invalid field');
  if(!LITE)await database();const compiled=compileFilter(filters,props,LITE?'sqlite':'mssql',indexedFields(name));
  const column=(key:string)=>meta.includes(key)?'['+key+']':['array','object'].includes(props[key]?.type)?(LITE?"json_extract([data],'$."+key+"')":"JSON_QUERY([data],'$."+key+"')"):compiled.field(key);
  const columns=['[id]','[created_date]',...fields.filter(key=>!['id','created_date'].includes(key)).map(key=>column(key)+' AS ['+key+']')];
  const result=await query('SELECT '+columns.join(',')+' FROM '+table+' WHERE '+compiled.text+' ORDER BY '+compileOrder(sort||'-created_date',compiled.field)+(LITE?' LIMIT '+limit+' OFFSET '+skip:' OFFSET '+skip+' ROWS FETCH NEXT '+limit+' ROWS ONLY'),compiled.params);
  return result.recordset.map((row:any)=>{const out:any={...row};for(const key of fields){const type=props[key]?.type,v=row[key];if(v==null||meta.includes(key))continue;
   if(type==='array'||type==='object'){try{out[key]=JSON.parse(v);}catch{out[key]=null;}}else if(type==='boolean')out[key]=v===true||v==='true'||v===1;else if(type==='number')out[key]=Number(v);else out[key]=String(v);}return out;});
 };
 return {get,filter,select,list:(sort?:any,limit?:number,skip?:number)=>filter({},sort,limit,skip),create,update,replace,delete:remove,count,
 bulkCreate:(values:any[])=>atomic('bulk:'+name,async()=>{if(!Array.isArray(values)||values.length>1000)throw new Error('Invalid batch');const out=[];for(const v of values)out.push(await create(v));return out;}),
 deleteMany:(filters:any)=>atomic('bulk:'+name,async()=>{const c=compileFilter(filters,schemas[name].properties,LITE?'sqlite':'mssql',indexedFields(name));const r=await query('DELETE FROM '+table+' WHERE '+c.text,c.params);notifyWrite(name);return {deleted_count:r.rowsAffected[0]};}),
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
