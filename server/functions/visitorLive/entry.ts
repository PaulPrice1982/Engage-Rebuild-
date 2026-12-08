// v0.7 handoff stream: widget calls. 'poll' returns the team member's messages while a live handover is waiting or live;
// 'open' records that the visitor opened the assistant (pipeline reporting). Neither touches the visitor reply path.
import {createClientFromRequest} from '../../runtime/client.ts';
import {entity} from '../../runtime/store.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {widgetAccess,digestToken} from '../../shared/guardrails.ts';
import {visitorView} from '../../shared/live-handover.ts';
import {recordOpen} from '../../shared/pipeline.ts';
import {assistantOffReason} from '../../shared/kill-switch.ts';
import {featureEntitled} from '../../shared/entitlements.ts';
export default async function(req:Request){try{
 const body:any=await req.json().catch(()=>({})),client=createClientFromRequest(req);
 const ws=await findWorkspaceByKey(client,body.key);
 // REVIEW-STAFF 14: the same three switches as every other visitor call (platform, Detent per customer, customer's
 // own switch, plus a suspended or onboarding account), not only the Detent switch.
 if(!ws||await assistantOffReason(client.asServiceRole,ws)||!await widgetAccess(client,ws,req,body.hostOrigin,body._pilotSession))fail(403,'Assistant unavailable.');
 if(body.action==='open')return Response.json({recorded:await recordOpen(ws,{visitorKey:body.visitorId,pageUrl:body.pageUrl,channel:body.channel})});
 if(body.action!=='poll')fail(400,'Unknown action.');
 // v0.7 day-one gating: without Live conversations there is never a team member's message to deliver.
 if(!featureEntitled(ws,'live_handover_v1'))return Response.json({handover:null,messages:[]});
 const conversation=await entity('Conversation').get(String(body.conversationId||'')).catch(()=>null);
 if(!conversation||conversation.workspace_id!==ws.id||!body.sessionToken||conversation.session_digest!==await digestToken(String(body.sessionToken))||(conversation.access_version||'')!==(ws.access_version||'')||!(Date.parse(conversation.expires_at)>Date.now()))fail(403,'This chat session has expired.');
 return Response.json(await visitorView({workspace:ws,conversation,after:body.after}));
}catch(error){const status=error instanceof HttpError?error.status:500;return Response.json({error:status<500?(error as Error).message:'Please retry.'},{status});}}
