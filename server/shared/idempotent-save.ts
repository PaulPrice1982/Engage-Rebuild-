// v0.7 uploads: makes a save that finishes in its request (text or a web page added as knowledge) safe to resend.
// The same request id for the same workspace and operation returns the first answer instead of a second copy. A
// resend that arrives while the first is still running waits for it under the same lock (service.atomic, the
// store's exclusive per-key lock on every server) and returns its answer. Without a request id the work simply runs.
// This module must not import server/runtime/store.ts: it works through the service it is given.
export async function idempotentSave(service:any,workspaceId:string,operation:string,requestId:any,work:()=>Promise<any>){
 const key=String(requestId||'').replace(/[^A-Za-z0-9_-]/g,'').slice(0,80);
 if(!key)return {response:await work(),repeated:false};
 const records=service.entities.IdempotencyRecord;
 const lock=typeof service.atomic==='function'?service.atomic:(_key:string,run:()=>Promise<any>)=>run();
 return lock('idempotent:'+workspaceId+':'+operation+':'+key,async()=>{
  const found=await records.filter({workspace_id:workspaceId,operation,key},'-created_date',1);
  const row=(Array.isArray(found)?found:found?.items||[])[0];
  if(row&&row.status==='completed'&&Date.parse(row.expires_at)>Date.now()){try{return {response:JSON.parse(row.response),repeated:true};}catch{/* unreadable: run again */}}
  const response=await work();
  await records.create({workspace_id:workspaceId,operation,key,status:'completed',response:JSON.stringify(response),http_status:200,expires_at:new Date(Date.now()+86_400_000).toISOString()});
  return {response,repeated:false};
 });
}
