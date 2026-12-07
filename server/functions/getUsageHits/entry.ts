// Usage counts for the Instant replies, Knowledge and Conversation Web pages ("N hits this month") and the dashboard's
// Most popular sources table. Read-only; only the calling workspace's records are read (server/shared/usage-hits.ts).
// area 'instant' | 'knowledge' | 'flows' returns {hits:{key:count}}; area 'all' returns the top ten {sources:[...]}.
// month is a Europe/London calendar month, 'YYYY-MM'. Workspace owners and Detent staff only.
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {usageHits,topSources,validMonth,londonMonth,USAGE_AREAS,USAGE_AREA_LABELS} from '../../shared/usage-hits.ts';

export default async function(req){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in to see usage.'},{status:401});
  const body=await req.json().catch(()=>({}));
  const area=String(body?.area||'');
  if(area!=='all'&&!USAGE_AREAS.includes(area as any))return Response.json({error:'Choose instant, knowledge, flows or all.'},{status:400});
  const month=body?.month==null||body?.month===''?londonMonth():String(body.month);
  if(!validMonth(month))return Response.json({error:'Choose a month as YYYY-MM.'},{status:400});
  const auth=await authorizeWorkspace(client,user,body?.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const result=await usageHits(client.asServiceRole,auth.workspace,month);
  const period={month,from:result.from,to:result.to,timeZone:'Europe/London'};
  if(area==='all')return Response.json({sources:topSources(result,10).map(s=>({...s,areaLabel:USAGE_AREA_LABELS[s.area]})),period,truncated:result.truncated});
  return Response.json({hits:Object.fromEntries(result.hits[area]),period,truncated:result.truncated});
 }catch{return Response.json({error:'Usage could not be loaded. Retry shortly.'},{status:500});}
}
