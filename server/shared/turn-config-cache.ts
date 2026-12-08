// v0.7 RC2.1 speed (Live review F17): the configuration a typed Live turn reads, cached briefly in each serving process.
//
// Every typed Live turn re-read the same few configuration rows before the model call: the published enquiry questions
// (BDConfigVersion, BDQuestion), the adopted guidance (AgentGuidance, the Workspace record and any SectorInsight it
// cites, and the guidance stage in PilotSettings) and the calendar connections. They change a few times a day, so a
// burst of visitors on one business read them hundreds of times a second.
//
// cachedConfigReads(service) wraps a request's service so that get and filter on those tables are answered from this
// process's cache for up to TURN_CONFIG_MS. Everything else goes straight to the store, as before.
//  - Any write to one of these tables through the store (runtime/store.ts onEntityWrite) drops that table's entries in
//    this process at once, and a read that was already in flight when the write happened is not kept.
//  - Another serving process sees a change within TURN_CONFIG_MS (the review's 15 to 30 seconds; Detent Actions use 15).
//  - Concurrent misses for the same read share one database round trip.
//  - Callers get a copy, so a handler that changes what it was given cannot change the cache.
//  - Time-based checks (is the published availability still fresh?) still run on every turn: only the rows are cached.
// ENGAGE_CONFIG_CACHE=off (the configuration cache's rollback switch) turns this off too.
// No imports: the store's write hook is installed by runtime/config-cache.ts (noteTurnConfigWrite), which every serving
// process loads, so this module stays light enough for the handler tests that load chatWithAgent without the store.
const configCacheEnabled=(env:any=process.env)=>String(env.ENGAGE_CONFIG_CACHE||'on').toLowerCase()!=='off';

export const TURN_CONFIG_MS=15_000;
// Set by runtime/client.ts on the service that reads the real store. Any other service (a rehearsal client, a test's
// in-memory service) is passed through unchanged: its writes never reach the store's write hooks, so it is not cached.
export const STORE_BACKED=Symbol.for('engage.store-backed');
export const TURN_CONFIG_TABLES=['BDConfigVersion','BDQuestion','AgentGuidance','SectorInsight','Workspace','PilotSettings','CalendarConnection'];
const MAX_ENTRIES=5_000;
const WATCHED=new Set(TURN_CONFIG_TABLES);

type Entry={at:number,value:Promise<any>};
const entries=new Map<string,Entry>();
const generation=new Map<string,number>();
export const turnConfigStats={hits:0,misses:0,invalidations:0};

const tableOf=(key:string)=>key.slice(0,key.indexOf('|'));
export function clearTurnConfigCache(table?:string){
 if(!table){entries.clear();return;}
 for(const key of [...entries.keys()])if(tableOf(key)===table)entries.delete(key);
}
// Called after every committed store write (runtime/config-cache.ts registers it with the store's onEntityWrite).
export function noteTurnConfigWrite(name:string){if(!WATCHED.has(name))return;generation.set(name,(generation.get(name)||0)+1);turnConfigStats.invalidations++;clearTurnConfigCache(name);}

const copy=(value:any)=>value==null?value:structuredClone(value);
async function read(table:string,method:string,args:any[],load:()=>Promise<any>,now=Date.now()){
 const key=table+'|'+method+'|'+JSON.stringify(args);
 const held=entries.get(key);
 if(held&&now-held.at<TURN_CONFIG_MS){turnConfigStats.hits++;return copy(await held.value);}
 turnConfigStats.misses++;
 const started=generation.get(table)||0;
 const value=load().then(result=>{if((generation.get(table)||0)!==started&&entries.get(key)===entry)entries.delete(key);return result;});
 const entry={at:now,value};
 entries.set(key,entry);
 value.catch(()=>{if(entries.get(key)===entry)entries.delete(key);});
 while(entries.size>MAX_ENTRIES)entries.delete(entries.keys().next().value as string);
 return copy(await value);
}

// The request's service with cached get and filter on the configuration tables above. Writes are not wrapped.
// Only the store-backed service is wrapped (STORE_BACKED); anything else is returned as it is.
export function cachedConfigReads(service:any){
 if(!configCacheEnabled()||!service?.entities||service[STORE_BACKED]!==true)return service;
 const wrapped=new Map<string,any>();
 const entities=new Proxy(service.entities,{get(target:any,name:any){
  const real=target[name];
  if(typeof name!=='string'||!WATCHED.has(name)||!real)return real;
  if(!wrapped.has(name))wrapped.set(name,new Proxy(real,{get(table:any,method:any){
   const fn=table[method];
   if(method!=='get'&&method!=='filter'||typeof fn!=='function')return typeof fn==='function'?fn.bind(table):fn;
   return (...args:any[])=>read(name,method,args,()=>fn.apply(table,args));
  }}));
  return wrapped.get(name);
 }});
 return new Proxy(service,{get(target:any,name:any){return name==='entities'?entities:target[name];}});
}
