// Shared coordination for several serving processes and workers (spec v3.1 SCALE-02, SCALE-09).
//
// Everything here is a single short SQL statement (no application lock, no long transaction), so it works the same
// from any process on any host that shares the database:
//  - counterHit: a fixed-window counter with a ceiling. Used for deployment-wide rate limits and usage limits, so a
//    limit holds across every process instead of per process (the in-memory store it replaces did not).
//  - leaseAcquire / leaseRelease: a named lease with an owner and an expiry. Used so a scheduled job runs in one
//    process at a time, and to record which process owns a live voice call.
import {createHash,randomBytes} from 'node:crypto';
import {query} from './store.ts';
import {sqliteEnabled} from './store-sqlite.ts';

const LITE=()=>sqliteEnabled();
const T=(name:string)=>LITE()?'"'+name+'"':'[engage].['+name+']';
const getNum=(path:string)=>LITE()?"CAST(json_extract([data],'"+path+"') AS INTEGER)":"TRY_CONVERT(int,JSON_VALUE([data],'"+path+"'))";
const getStr=(path:string)=>LITE()?"json_extract([data],'"+path+"')":"JSON_VALUE([data],'"+path+"')";
const set=(target:string,path:string,value:string)=>LITE()?'json_set('+target+",'"+path+"',"+value+')':'JSON_MODIFY('+target+",'"+path+"',"+value+')';
const duplicate=(error:any)=>/PRIMARY KEY|UNIQUE constraint|duplicate key|2627|2601/i.test(String(error?.message||error?.number||''));
const digest=(value:string)=>createHash('sha256').update(value).digest('hex').slice(0,40);

// This process's identity, shown in leases and metrics. Not secret.
export const PROCESS_ID=(process.env.ENGAGE_INSTANCE||'p')+'-'+process.pid+'-'+randomBytes(3).toString('hex');

// Counts one hit for `key` in the current window of `windowMs` and allows it only while the count is below `limit`.
// A hit over the limit is not counted. Returns whether it was allowed and the window's reset time.
export async function counterHit(scope:string,key:string,{windowMs,limit,now=Date.now()}:{windowMs:number,limit:number,now?:number}){
 const start=Math.floor(now/windowMs)*windowMs,resetAt=start+windowMs;
 const id=digest(scope+'\n'+key+'\n'+start),stamp=new Date(now).toISOString();
 if(limit<=0)return {allowed:false,resetAt};
 const bump=async()=>(await query('UPDATE '+T('RateCounter')+' SET [data]='+set('[data]','$.count',getNum('$.count')+'+1')+',[updated_date]=@p1 WHERE [id]=@p0 AND '+getNum('$.count')+'<@p2',[id,stamp,limit])).rowsAffected?.[0]>0;
 if(await bump())return {allowed:true,resetAt};
 try{
  await query('INSERT INTO '+T('RateCounter')+' ([id],[created_date],[updated_date],[created_by],[created_by_id],[data]) VALUES (@p0,@p1,@p1,@p2,@p2,@p3)',
   [id,stamp,'system',JSON.stringify({scope,key_digest:digest(key),window:new Date(start).toISOString(),count:1,expires_at:new Date(resetAt+windowMs).toISOString()})]);
  return {allowed:true,resetAt};
 }catch(error){if(!duplicate(error))throw error;}
 return {allowed:await bump(),resetAt};
}

// Gives a counted hit back (for example when admission later refuses the turn for another reason).
export async function counterRelease(scope:string,key:string,{windowMs,now=Date.now()}:{windowMs:number,now?:number}){
 const start=Math.floor(now/windowMs)*windowMs,id=digest(scope+'\n'+key+'\n'+start);
 await query('UPDATE '+T('RateCounter')+' SET [data]='+set('[data]','$.count',getNum('$.count')+'-1')+' WHERE [id]=@p0 AND '+getNum('$.count')+'>0',[id]).catch(()=>{});
}

export async function counterValue(scope:string,key:string,{windowMs,now=Date.now()}:{windowMs:number,now?:number}){
 const start=Math.floor(now/windowMs)*windowMs,id=digest(scope+'\n'+key+'\n'+start);
 const row=(await query('SELECT '+getNum('$.count')+' AS n FROM '+T('RateCounter')+' WHERE [id]=@p0',[id])).recordset?.[0];
 return Number(row?.n)||0;
}

export async function pruneCounters(now=Date.now()){
 const r=await query('DELETE FROM '+T('RateCounter')+' WHERE '+getStr('$.expires_at')+'<@p0',[new Date(now).toISOString()]);
 return r.rowsAffected?.[0]||0;
}

// A lease is held by one owner until it expires. Re-acquiring by the same owner renews it.
export async function leaseAcquire(name:string,{owner=PROCESS_ID,ttlMs=60_000,meta={},now=Date.now()}:{owner?:string,ttlMs?:number,meta?:any,now?:number}={}){
 const id=digest('lease\n'+name),stamp=new Date(now).toISOString(),expires=new Date(now+ttlMs).toISOString();
 const value=JSON.stringify({name,owner,expires_at:expires,meta});
 const taken=(await query('UPDATE '+T('ProcessLease')+' SET [data]=@p1,[updated_date]=@p2 WHERE [id]=@p0 AND ('+getStr('$.owner')+'=@p3 OR '+getStr('$.expires_at')+'<@p2)',[id,value,stamp,owner])).rowsAffected?.[0]>0;
 if(taken)return true;
 try{await query('INSERT INTO '+T('ProcessLease')+' ([id],[created_date],[updated_date],[created_by],[created_by_id],[data]) VALUES (@p0,@p1,@p1,@p2,@p2,@p3)',[id,stamp,'system',value]);return true;}
 catch(error){if(!duplicate(error))throw error;return false;}
}
export async function leaseRelease(name:string,{owner=PROCESS_ID}:{owner?:string}={}){
 const id=digest('lease\n'+name);
 await query('UPDATE '+T('ProcessLease')+' SET [data]='+set('[data]','$.expires_at',"'1970-01-01T00:00:00.000Z'")+' WHERE [id]=@p0 AND '+getStr('$.owner')+'=@p1',[id,owner]).catch(()=>{});
}
export async function leaseHolder(name:string,now=Date.now()){
 const row=(await query('SELECT [data] FROM '+T('ProcessLease')+' WHERE [id]=@p0',[digest('lease\n'+name)])).recordset?.[0];
 if(!row)return null;
 const data=JSON.parse(row.data);
 return Date.parse(data.expires_at)>now?data:null;
}

// Runs `work` only in the process that holds the named lease; other processes skip it. Used by schedulers so that
// several serving processes do not run the same daily job at the same time.
// If the lease table cannot be read (an install that has not applied migration 004 yet) the work runs, as it did
// before v3.1 with one process, rather than silently never running.
export async function onlyOne<T>(name:string,ttlMs:number,work:()=>Promise<T>):Promise<{ran:boolean,result?:T}>{
 let held:boolean|'unavailable';
 try{held=await leaseAcquire(name,{ttlMs});}catch{held='unavailable';}
 if(held===false)return {ran:false};
 try{return {ran:true,result:await work()};}finally{if(held===true)await leaseRelease(name);}
}

// v0.7 scale START: scheduled work over every customer, shared out between processes.
// onlyOne() above stops two processes running a job at the same time, but one process still did every customer, and
// each process's own timer ran the whole job again, so N processes repeated a daily job N times a day. runShards()
// splits the customers into `shards` groups (by a hash of the workspace id) and gives each group, once per period, to
// whichever process claims it first: a shard's lease is held while it runs and is then marked done for the rest of the
// period. A process that stops mid-shard leaves a lease that expires after `runMs`, and another process takes it over.
export const shardOf=(id:string,shards:number)=>shards<=1?0:parseInt(createHash('sha256').update(String(id)).digest('hex').slice(0,8),16)%shards;
export const schedulerShards=(env:any=process.env)=>Math.max(1,Math.min(256,Math.floor(Number(env.ENGAGE_SCHEDULER_SHARDS))||16));
export async function runShards(name:string,{shards=schedulerShards(),periodMs,runMs=2*60*60*1000,now=Date.now(),owner=PROCESS_ID,work}:{shards?:number,periodMs:number,runMs?:number,now?:number,owner?:string,work:(shard:number,shards:number)=>Promise<any>}){
 const period=Math.floor(now/periodMs)*periodMs,order=Array.from({length:shards},(_,i)=>i).sort(()=>Math.random()-0.5);
 const done:number[]=[],failed:number[]=[],results:any[]=[];
 for(const shard of order){
  const lease=name+':'+new Date(period).toISOString()+':'+shard+'/'+shards;
  const holder=await leaseHolder(lease,now).catch(()=>null);
  if(holder?.meta?.done)continue;
  if(!await leaseAcquire(lease,{owner,ttlMs:runMs,meta:{shard},now}).catch(()=>false))continue;
  try{results.push(await work(shard,shards));done.push(shard);
   await leaseAcquire(lease,{owner,ttlMs:Math.max(runMs,period+periodMs-Date.now()+60_000),meta:{shard,done:true}}).catch(()=>{});}
  catch{failed.push(shard);await leaseRelease(lease,{owner});}
 }
 return {done,failed,results};
}
// Expired leases (finished voice calls, finished scheduler shards) are deleted, so the voice admission count and any
// lease lookup read only live rows.
export async function pruneLeases(now=Date.now(),graceMs=60*60*1000){
 const r=await query('DELETE FROM '+T('ProcessLease')+' WHERE '+getStr('$.expires_at')+'<@p0',[new Date(now-graceMs).toISOString()]);
 return r.rowsAffected?.[0]||0;
}
// v0.7 scale END

// Compare-and-set on a document row: writes `patch` only if nobody changed the row since it was read (its `rev` is
// still the one read). One statement, so it holds across processes on either database engine. Returns the new row,
// or null when another writer got there first.
const META=['id','created_date','updated_date','created_by','created_by_id'];
export async function casUpdate(table:string,row:any,patch:any){
 const rev=Number(row?.rev)||0,data:any={...row,...patch,rev:rev+1};
 for(const key of META)delete data[key];
 for(const key of Object.keys(data))if(data[key]===undefined)delete data[key];
 const stamp=new Date().toISOString();
 const result=await query('UPDATE '+T(table)+' SET [data]=@p1,[updated_date]=@p2 WHERE [id]=@p0 AND COALESCE('+getNum('$.rev')+',0)=@p3',[row.id,JSON.stringify(data),stamp,rev]);
 return result.rowsAffected?.[0]>0?{...data,id:row.id,created_date:row.created_date,updated_date:stamp}:null;
}
