// v0.7 cost (spec v3.2 B1): Command Centre > Platform settings > Provider rates and Provider costs. Detent super
// admins only. Every change is written to the staff audit log (shared/staff-audit.ts) with the old and new value.
//
// Actions:
//  rates         the provider rate table (seeded on first read), with units and what needs a rate
//  saveRate      add a rate, or change one (id); rate_usd blank marks the model as needing a rate
//  deleteRate    remove a rate row
//  costs         platform actual OpenAI spend against the estimate, per day and month, and each customer's estimate
//  estimate      one customer's estimated cost for a month (the margin view's input)
//  saveProject   set or clear a customer's own OpenAI project id (exact actual cost per customer)
//  import        run the OpenAI cost import now (needs OPENAI_ADMIN_KEY in the environment)
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {RATE_UNITS,readRates,validateRate,sameRateSlot,forgetRateTable,loadRateTable} from '../../shared/provider-rates.ts';
import {platformCosts,estimatedCost,validMonth,currentMonth} from '../../shared/provider-cost.ts';
import {adminKeyConfigured,importOpenAICosts} from '../../shared/openai-costs.ts';

const fail=(error:string,status=400)=>({error,status});
const rateView=(row:any)=>({id:row.id,provider:row.provider,model:row.model,unit:row.unit,rate_usd:typeof row.rate_usd==='number'?row.rate_usd:null,valid_from:row.valid_from,min_input_tokens:Number(row.min_input_tokens)||0,source:row.source||'',note:row.note||'',updated_by:row.updated_by||'',updated_date:row.updated_date||''});
const auditRate=(row:any)=>row&&{provider:row.provider,model:row.model,unit:row.unit,rate_usd:typeof row.rate_usd==='number'?row.rate_usd:null,valid_from:row.valid_from,min_input_tokens:Number(row.min_input_tokens)||0};
const PROJECT=/^proj_[A-Za-z0-9]{1,64}$/;

export async function handleProviderCosts(service:any,actor:string,body:any,{env=process.env,lock=atomic,fetchImpl=fetch,now=new Date()}:{env?:any,lock?:any,fetchImpl?:typeof fetch,now?:Date}={}):Promise<any>{
 const reason=String(body?.reason||'').trim().slice(0,1000);
 if(body?.action==='rates'){
  const rates=(await readRates(service,{lock})).map(rateView).sort((a,b)=>a.provider.localeCompare(b.provider)||a.model.localeCompare(b.model)||a.unit.localeCompare(b.unit)||b.valid_from.localeCompare(a.valid_from));
  return {rates,units:RATE_UNITS,needsRate:rates.filter(row=>row.rate_usd===null).length};
 }
 if(body?.action==='saveRate'){
  const {value,error}=validateRate(body.rate);if(error)return fail(error);
  return lock('provider-rates',async()=>{
   const rows=await readRates(service);
   const before=body.rate?.id?rows.find(row=>row.id===body.rate.id):null;
   if(body.rate?.id&&!before)return fail('That rate no longer exists. Refresh the page.',404);
   if(rows.some(row=>row.id!==before?.id&&sameRateSlot(row,value)))return fail('A rate for this provider, model and unit already starts on that date. Edit it instead.',409);
   const saved=before?await service.entities.ProviderRate.update(before.id,{...value,source:'Staff',updated_by:actor}):await service.entities.ProviderRate.create({...value,source:'Staff',updated_by:actor});
   await recordStaffAudit(service,{actor,action:before?'provider_rate.update':'provider_rate.create',before:auditRate(before),after:auditRate(saved),reason});
   forgetRateTable();
   return {rate:rateView(saved)};
  });
 }
 if(body?.action==='deleteRate'){
  return lock('provider-rates',async()=>{
   const before=await service.entities.ProviderRate.get(String(body.id||'')).catch(()=>null);if(!before)return fail('That rate no longer exists. Refresh the page.',404);
   await service.entities.ProviderRate.delete(before.id);
   await recordStaffAudit(service,{actor,action:'provider_rate.delete',before:auditRate(before),after:null,reason});
   forgetRateTable();
   return {deleted:before.id};
  });
 }
 if(body?.action==='costs'){
  const month=body.month===undefined?currentMonth(now):body.month;if(!validMonth(month))return fail('Choose a month.');
  try{return await platformCosts(service,month,body.currency||'GBP',{rates:await loadRateTable(service,{lock,force:true}),lock,env});}catch(error:any){return fail(error.message);}
 }
 if(body?.action==='estimate'){
  if(!validMonth(body.month))return fail('Choose a month.');
  try{return await estimatedCost(service,String(body.workspaceId||''),body.month,body.currency||'GBP',{lock});}catch(error:any){return fail(error?.status===404||/not found/i.test(error?.message)?'Customer not found.':error.message,error?.status===404?404:400);}
 }
 if(body?.action==='saveProject'){
  const projectId=String(body.openaiProjectId||'').trim();
  if(projectId&&!PROJECT.test(projectId))return fail('Enter the OpenAI project id as shown in the OpenAI dashboard, starting proj_.');
  const workspaceId=String(body.workspaceId||'');
  return lock('workspace:'+workspaceId,async()=>{
   const workspace=await service.entities.Workspace.get(workspaceId).catch(()=>null);if(!workspace)return fail('Customer not found.',404);
   const before=workspace.openai_project_id||'';if(before===projectId)return {workspaceId,openaiProjectId:projectId,unchanged:true};
   if(projectId){const clash=(await service.entities.Workspace.filter({openai_project_id:projectId},'id',2)).find((row:any)=>row.id!==workspaceId);if(clash)return fail('That OpenAI project is already set on '+(clash.business_name||'another customer')+'.',409);}
   await service.entities.Workspace.update(workspaceId,{openai_project_id:projectId});
   await recordStaffAudit(service,{workspaceId,actor,action:'workspace.openai_project',before:{openai_project_id:before},after:{openai_project_id:projectId},reason});
   return {workspaceId,openaiProjectId:projectId};
  });
 }
 if(body?.action==='import'){
  if(!adminKeyConfigured(env))return fail('The OpenAI cost import is waiting for OPENAI_ADMIN_KEY to be set on the server. Estimates still work.',409);
  const run=await importOpenAICosts(service,{env,fetchImpl,now,days:Math.max(1,Math.min(31,Number(body.days)||7)),trigger:'staff',lock});
  await recordStaffAudit(service,{actor,action:'provider_costs.import',before:null,after:{status:run.status,from_date:run.from_date,to_date:run.to_date,rows:run.rows??0},reason});
  return {run:{status:run.status,from_date:run.from_date,to_date:run.to_date,rows:run.rows??0,error:run.error||''}};
 }
 return fail('Choose a valid provider cost action.');
}

export default async function(req){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  if(user.disabled||user.role!=='admin'||user.pilot_workspace_id)return Response.json({error:'Super admin access required.'},{status:403});
  const body=await req.json().catch(()=>({}));
  const service=client.asServiceRole;
  const result=await handleProviderCosts(service,String(user.email||user.id),body);
  if(result?.error)return Response.json({error:result.error},{status:result.status||400});
  return Response.json(result);
 }catch{
  return Response.json({error:'Provider costs are unavailable. Try again shortly.'},{status:503});
 }
}
