// Spec v3.1 MIG-01 to MIG-03: Detent staff control for retiring Suggested Behaviour Updates. Super admins only.
//   status     stage, archive progress, classification counts and the sign-off record.
//   archive    queues a background archive job for every workspace that still has unarchived records.
//   sign_off   records who signed off, and why, and moves to 'retired' (only safety guidance is still applied).
//              Refused until every record is archived.
//   rollback   back to 'archived' or 'off'. The archive and everything it replaced are kept.
// The whole platform shares one stage; every serving process picks a change up within 15 seconds.
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {retirementStatus,signOffRetirement,rollbackRetirement,setArchivedStage} from '../../shared/guidance-retirement.ts';
import {enqueueJob} from '../../shared/jobs.ts';

const fail=(error:string,status:number,extra:any={})=>Response.json({error,...extra},{status});

export default async function(req:Request,{enqueue=enqueueJob}:{enqueue?:typeof enqueueJob}={}){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return fail('Sign in.',401);
  if(user.role!=='admin')return fail('Super admin access required.',403);
  const body=await req.json().catch(()=>({}));
  const service=client.asServiceRole,by=String(user.email||'');
  if(body.action==='status')return Response.json(await retirementStatus(service));
  if(body.action==='archive'){
   const status=await retirementStatus(service);
   const queued=[];
   for(const id of status.pendingWorkspaces.slice(0,500)){
    const workspace=await service.entities.Workspace.get(id).catch(()=>null);
    if(workspace)queued.push((await enqueue({workspace,user,type:'guidance_migration',requestId:'guidance-migration:'+id+':'+status.pending})).job?.id);
   }
   return Response.json({queued:queued.filter(Boolean).length,status:await retirementStatus(service)});
  }
  return await atomic('guidance-retirement',async()=>{
   if(body.action==='sign_off'){const result:any=await signOffRetirement(service,{by:String(body.by||by),note:body.note,confirm:body.confirm});return result.error?fail(result.error,result.status,{pending:result.pending}):Response.json(result.status);}
   if(body.action==='rollback'){const result:any=await rollbackRetirement(service,{to:String(body.to||''),by});return result.error?fail(result.error,result.status):Response.json(result.status);}
   if(body.action==='set_archived'){const result:any=await setArchivedStage(service,{by});return Response.json(result.status);}
   return fail('Unknown action.',400);
  });
 }catch{return fail('Retirement settings could not be updated. Nothing was changed.',500);}
}
