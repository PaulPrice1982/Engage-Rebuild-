// v0.7 scale: the configuration every visitor request reads, cached in each serving process.
//
// Before v0.7 every visitor request read its workspace by embed key three times (the kill-switch gate in server/app.ts,
// the request's lock key, and the function itself), and every open web page re-read it, plus the platform switch, each
// time the embed script checked the widget configuration (every 20 seconds, every 2 seconds during a voice call). At
// 2,000 customers with hundreds of open pages each that is most of the database's work, all of it repeated reads of a
// handful of rows that change a few times a day.
//
// Cached here, with an invalidation that holds across every serving process on every host:
//  - Any write to Workspace or PilotSettings (the kill switches live there) through the store bumps one shared
//    "configuration epoch" row after it commits (runtime/store.ts onEntityWrite), and clears this process's cache at once.
//  - Each process reads the epoch at most once every EPOCH_CHECK_MS (one primary-key read a second, however busy the
//    process is) and drops everything it holds when the epoch has moved. A change made on any process therefore reaches
//    every other process within about a second: well inside the 5 seconds the kill switch allows for live calls and the
//    60 seconds it allows for the website.
//  - Whatever happens to the epoch (a write made outside the store, an unreadable epoch row), no entry is used for
//    longer than ENTRY_TTL_MS, and while the epoch cannot be read only for FALLBACK_TTL_MS.
// Callers receive a copy, so a handler that changes the object it was given cannot change the cache.
// ENGAGE_CONFIG_CACHE=off is the rollback switch: every read goes to the database again, as before v0.7. It is read
// on each call, so it also takes effect without a restart in tests.
import {createHash} from 'node:crypto';
import {query,entity,onEntityWrite} from './store.ts';
import {sqliteEnabled} from './store-sqlite.ts';
import {resetPlatformSwitchCache} from '../shared/kill-switch.ts';
import {noteTurnConfigWrite} from '../shared/turn-config-cache.ts';// v0.7 RC2.1 speed (Live review F17)

export const EPOCH_CHECK_MS=1000;
export const ENTRY_TTL_MS=30_000;
export const FALLBACK_TTL_MS=3_000;
const MAX_ENTRIES=Math.max(100,Math.floor(Number(process.env.ENGAGE_CONFIG_CACHE_ENTRIES))||10_000);
const MAX_BYTES=Math.max(1,Number(process.env.ENGAGE_CONFIG_CACHE_MB)||128)*1048576;
const WATCHED=new Set(['Workspace','PilotSettings']);
const EPOCH_ID='config-epoch';

const LITE=()=>sqliteEnabled();
const T=()=>LITE()?'"RateCounter"':'[engage].[RateCounter]';
const count=()=>LITE()?"CAST(json_extract([data],'$.count') AS INTEGER)":"TRY_CONVERT(int,JSON_VALUE([data],'$.count'))";
const plusOne=()=>LITE()?"json_set([data],'$.count',"+count()+"+1)":"JSON_MODIFY([data],'$.count',"+count()+"+1)";

type Entry={value:any,at:number,bytes:number};
const entries=new Map<string,Entry>();
let bytes=0,epoch:number|null=null,checkedAt=0,checking:Promise<void>|null=null,epochFailed=false;
export const configCacheStats={hits:0,misses:0,invalidations:0,epoch_reads:0};

export function clearConfigCache(){entries.clear();bytes=0;resetPlatformSwitchCache();}

export async function readConfigEpoch():Promise<number>{
 configCacheStats.epoch_reads++;
 const row=(await query('SELECT '+count()+' AS n FROM '+T()+' WHERE [id]=@p0',[EPOCH_ID])).recordset?.[0];
 return Number(row?.n)||0;
}
// One short statement, outside any transaction (the store runs write hooks after commit).
export async function bumpConfigEpoch(){
 const stamp=new Date().toISOString();
 const updated=(await query('UPDATE '+T()+' SET [data]='+plusOne()+',[updated_date]=@p1 WHERE [id]=@p0',[EPOCH_ID,stamp])).rowsAffected?.[0]>0;
 if(updated)return;
 try{await query('INSERT INTO '+T()+' ([id],[created_date],[updated_date],[created_by],[created_by_id],[data]) VALUES (@p0,@p1,@p1,@p2,@p2,@p3)',
  [EPOCH_ID,stamp,'system',JSON.stringify({scope:'config-epoch',key_digest:'',window:stamp,count:1,expires_at:'9999-12-31T00:00:00.000Z'})]);}
 catch{await query('UPDATE '+T()+' SET [data]='+plusOne()+',[updated_date]=@p1 WHERE [id]=@p0',[EPOCH_ID,stamp]).catch(()=>{});}
}

// Checks the shared epoch at most once per EPOCH_CHECK_MS; concurrent requests share one read.
export async function revalidate(now=Date.now()){
 if(now-checkedAt<EPOCH_CHECK_MS)return;
 if(!checking)checking=(async()=>{
  try{const current=await readConfigEpoch();epochFailed=false;if(epoch!==null&&current!==epoch){configCacheStats.invalidations++;clearConfigCache();}epoch=current;}
  catch{epochFailed=true;}
  finally{checkedAt=Date.now();checking=null;}
 })();
 await checking;
}

function remember(key:string,value:any){
 const size=value?JSON.stringify(value).length*2:16;
 if(size>MAX_BYTES/8)return;// an unusually large record is read from the database each time instead
 const old=entries.get(key);if(old){bytes-=old.bytes;entries.delete(key);}
 entries.set(key,{value,at:Date.now(),bytes:size});bytes+=size;
 while(entries.size>MAX_ENTRIES||bytes>MAX_BYTES){const first=entries.keys().next().value as string;bytes-=entries.get(first)!.bytes;entries.delete(first);}
}
export const configCacheEnabled=(env:any=process.env)=>String(env.ENGAGE_CONFIG_CACHE||'on').toLowerCase()!=='off';
async function cached(key:string,load:()=>Promise<any>){
 if(!configCacheEnabled()){configCacheStats.misses++;return load();}
 await revalidate();
 const held=entries.get(key),now=Date.now();
 if(held&&now-held.at<(epochFailed?FALLBACK_TTL_MS:ENTRY_TTL_MS)){configCacheStats.hits++;entries.delete(key);entries.set(key,held);return held.value==null?null:structuredClone(held.value);}
 configCacheStats.misses++;
 const value=await load();
 remember(key,value);
 return value==null?null:structuredClone(value);
}
const keyDigest=(value:string)=>createHash('sha256').update(value).digest('hex').slice(0,32);

// The workspace for a public embed key (null for an unknown key, which is cached too, so a flood of made-up keys does
// not reach the database). Same rules as shared/access.ts findWorkspaceByKey.
export async function workspaceByEmbedKey(key:any){
 const clean=String(key||'').trim();
 if(clean.length<8||clean.length>80)return null;
 return cached('key:'+keyDigest(clean),async()=>(await entity('Workspace').filter({embed_key:clean},undefined,1))[0]||null);
}
export async function workspaceById(id:any){
 const clean=String(id||'');if(!clean||clean.length>80)return null;
 return cached('id:'+clean,()=>entity('Workspace').get(clean).catch(()=>null));
}

let installed=false;
export function installConfigInvalidation(){
 if(installed)return;installed=true;
 onEntityWrite(name=>{noteTurnConfigWrite(name);if(!WATCHED.has(name))return;clearConfigCache();void bumpConfigEpoch().then(()=>{checkedAt=0;},()=>{});});
}
installConfigInvalidation();
