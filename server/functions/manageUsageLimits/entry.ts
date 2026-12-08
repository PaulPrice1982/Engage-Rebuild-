// v0.7 limits: today's visitor message usage against the customer's daily allowance, with any usage alerts, for the
// customer's Command Centre (workspace owner, customer users and Detent staff). Read-only. The allowance is an alert
// threshold, never a stop: the response says so in plain words (shared/usage-limits.ts usageNotice).
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {messageUsage} from '../../shared/usage-limits.ts';
import {counterValue} from '../../runtime/coordination.ts';
import {voiceCallLimitMs,voiceLimits} from '../../shared/voice-capacity.ts';

export default async function(req:Request,{value=counterValue}:any={}){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  if(String(body.action||'status')!=='status')return Response.json({error:'Unknown action.'},{status:400});
  const auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const usage=await messageUsage(client.asServiceRole,auth.workspace,{value});
  return Response.json({usage,voice:{callMinutes:voiceCallLimitMs(auth.workspace)/60_000,simultaneousCalls:voiceLimits(auth.workspace).tenant}});
 }catch{return Response.json({error:'Usage could not be loaded. Refresh to retry.'},{status:500});}
}
