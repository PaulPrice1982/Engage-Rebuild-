// v0.7 handoff stream: Pipeline section of the customer dashboard. Reads the background summary only.
import {createClientFromRequest} from '../../runtime/client.ts';
import {entity} from '../../runtime/store.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {teamContext,audit} from '../../shared/team-access.ts';
import {readSummary,report,reportCsv,markOutcome,pipelineSettings,refreshInBackground} from '../../shared/pipeline.ts';
export default async function(req:Request){try{
 const body:any=await req.json().catch(()=>({})),client=createClientFromRequest(req);
 const {user,workspace}=await teamContext(client,req,body.workspaceId);
 const action=String(body.action||'report');
 if(action==='report'||action==='csv'){
  const summary=await readSummary(workspace.id),filters={period:body.period,dimension:body.dimension,from:body.from,to:body.to};
  const result=report(summary.cube||[],filters);
  if(action==='csv')return Response.json({filename:'pipeline-'+String(summary.computed_at).slice(0,10)+'.csv',csv:reportCsv(result,summary.currency)});
  return Response.json({...result,computedAt:summary.computed_at,currency:summary.currency,averageDealValue:summary.average_deal_value,meetings:summary.meetings||[]});
 }
 if(action==='outcome'){const r=await markOutcome(workspace,body);await audit(user,workspace.id,'pipeline.outcome',r.before,r.after,String(body.kind||'callback')+':'+String(body.id||''));return Response.json({saved:true,...r.after});}
 if(action==='settings'){
  const value=Number(body.averageDealValue),currency=String(body.currency||'GBP');
  if(!Number.isFinite(value)||value<0||value>100000000)fail(400,'Enter an average deal value of 0 or more.');
  if(!['GBP','EUR','USD'].includes(currency))fail(400,'Choose GBP, EUR or USD.');
  const before=pipelineSettings(workspace),updated=await entity('Workspace').update(workspace.id,{pipeline_average_deal_value:Math.round(value*100)/100,pipeline_currency:currency});
  await audit(user,workspace.id,'pipeline.settings',before,pipelineSettings(updated));refreshInBackground(workspace.id);
  return Response.json(pipelineSettings(updated));
 }
 fail(400,'Unknown action.');
}catch(error){const status=error instanceof HttpError?error.status:500;return Response.json({error:status<500?(error as Error).message:'Pipeline figures could not be loaded. Please retry.'},{status});}}
