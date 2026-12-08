// Speed (lat-db): starts reads a turn will need before it waits for something else (a lock, the admission counters), so
// they overlap instead of queueing one after another. The result is awaited where the value is used, so a failure
// surfaces at the same point as before; a prefetch whose value is never used (a refused turn) is ignored quietly.
// Only reads: nothing is written early. Every read is for the turn's own workspace and is not cached.
export function prefetch<T>(work:()=>Promise<T>):Promise<T>{
 const pending=Promise.resolve().then(work);
 pending.catch(()=>{});
 return pending;
}
