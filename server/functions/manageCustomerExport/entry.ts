// v0.7 staff console: export all of one customer's data (GDPR). Platform owners only.
//
// Actions:
//  list      this customer's exports, newest first (expired archives are deleted from disk here)
//  start     queue a background export; a reason (for example the request reference) is required and audited
//  download  the zip, while it has not expired (EXPORT_HOURS after it was made); audited
import {readFile} from 'node:fs/promises';
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {enqueueJob} from '../../shared/jobs.ts';
import {atomic} from '../../runtime/store.ts';
import {requireStaffRole,auditStaff} from '../../shared/staff-governance.ts';
import {EXPORT_PARTS,EXPORT_HOURS,exportFile,exportFileExists,publicExport,removeExportFile} from '../../shared/customer-export.ts';
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const slug=(value:any)=>String(value||'customer').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,40)||'customer';
// lock defaults to the store's transaction; a caller that injects its own queue (a test double) runs without one.
export default async function(req:Request,{enqueue=enqueueJob,lock=enqueue===enqueueJob?atomic:(async(_key:string,work:()=>Promise<any>)=>work()) as typeof atomic}:{enqueue?:typeof enqueueJob,lock?:typeof atomic}={}){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  const denied=requireStaffRole(user,'owner');if(denied)return denied;
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole;
  const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
  if(!workspace)return Response.json({error:'Customer not found.'},{status:404});
  const jobs=async()=>rows(await service.entities.BackgroundJob.filter({workspace_id:workspace.id,type:'customer_export'},'-created_date',20));
  if(body.action==='list'){
   const items=await jobs();
   for(const job of items){
    const view=publicExport(job);
    if(view.expired&&job.result?.file&&!job.result?.removed){await removeExportFile(job.result.file);await service.entities.BackgroundJob.update(job.id,{result:{...job.result,removed:true}});job.result={...job.result,removed:true};}
   }
   return Response.json({items:items.map(job=>publicExport(job)),hours:EXPORT_HOURS});
  }
  if(body.action==='start'){
   const reason=String(body.reason||'').trim().slice(0,500);
   if(reason.length<5)return Response.json({error:'Say why the data is being exported, for example the request reference.'},{status:400});
   // v0.7 fix-staff (review finding 12): the queued job and its audit entry commit together, or neither happens.
   const {job,duplicate}=await lock('customer-export:'+workspace.id,async()=>{const queued=await enqueue({workspace,user,type:'customer_export',requestId:String(body.requestId||'').slice(0,80),payload:{reason},total:EXPORT_PARTS.length+3});
    if(!queued.duplicate)await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.export_requested',after:{job:queued.job.id},reason});return queued;});
   return Response.json({job:{id:job.id,status:job.status},duplicate,notice:duplicate?'An export for this customer is already being prepared.':'Export queued. It is prepared in the background; refresh to see when it is ready.'});
  }
  if(body.action==='download'){
   const job=(await jobs()).find(row=>row.id===String(body.jobId||''));
   if(!job)return Response.json({error:'Export not found.'},{status:404});
   const view=publicExport(job);
   if(view.expired){await removeExportFile(job.result?.file);return Response.json({error:'This download link has expired. Start a new export.'},{status:410});}
   if(!view.downloadable||!await exportFileExists(job.result?.file))return Response.json({error:'This export is not ready to download.'},{status:409});
   const bytes=await readFile(exportFile(job.result.file)!);
   await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.export_downloaded',after:{job:job.id,size:bytes.length}});
   const name='engage-export-'+slug(workspace.business_name)+'-'+String(job.result.generated_at||'').slice(0,10).replaceAll('-','')+'.zip';
   return new Response(bytes,{status:200,headers:{'Content-Type':'application/zip','Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'no-store','Content-Length':String(bytes.length)}});
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch{return Response.json({error:'The data export could not be completed. Please try again.'},{status:500});}
}
