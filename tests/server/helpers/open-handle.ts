// Production waits that are bounded by an unref'd timer (AbortSignal.timeout, the mode-switch settle sleep, the voice
// status waiter) rely on something else keeping the process alive: the HTTP request being answered or the provider
// socket being read. A test fake that stalls with a bare promise has no such handle, so Node 22's runner sees an empty
// event loop, ends the file and reports every remaining test as cancelled ("Promise resolution is still pending but the
// event loop has already resolved"). whileOpen keeps one ref'd handle for as long as the work is pending, the way the
// open request or socket does in production, and releases it as soon as the work settles.
export function whileOpen<T>(work:Promise<T>):Promise<T>{
 const handle=setInterval(()=>{},1<<30);
 return work.finally(()=>clearInterval(handle));
}

// An open connection that never delivers: holds a ref'd handle until release() is called (the fake socket is closed).
export function openStall(){
 let release=()=>{};
 const closed=new Promise<void>(resolve=>{release=resolve;});
 void whileOpen(closed);
 return {release,stalled:new Promise<never>(()=>{})};
}
