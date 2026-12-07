// v0.7 handoff stream: the customer console's Live conversations inbox (polled every few seconds while open).
import {createClientFromRequest} from '../../runtime/client.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {teamContext,audit} from '../../shared/team-access.ts';
import {featureEntitled,notEntitledBody} from '../../shared/entitlements.ts';
import {inbox,handoverDetail,acceptLiveHandover,personMessage,handBack,setAvailability,saveLiveSettings,liveSettings} from '../../shared/live-handover.ts';
export default async function(req:Request){try{
 const body:any=await req.json().catch(()=>({})),client=createClientFromRequest(req);
 const {user,workspace,admin}=await teamContext(client,req,body.workspaceId,{members:true});
 // v0.7 day-one gating: only for customers Detent staff have given Live conversations (shared/entitlements.ts).
 if(!featureEntitled(workspace,'live_handover_v1'))return Response.json(notEntitledBody('live_handover_v1'),{status:403});
 const action=String(body.action||'inbox');
 if(action==='inbox')return Response.json(await inbox({workspace,user}));
 if(action==='detail')return Response.json(await handoverDetail({workspace,handoverId:body.handoverId}));
 if(action==='accept')return Response.json({handover:{id:(await acceptLiveHandover({workspace,handoverId:body.handoverId,user})).id,status:'live'}});
 if(action==='send')return Response.json({message:{id:(await personMessage({workspace,handoverId:body.handoverId,user,text:body.text})).id}});
 if(action==='handBack')return Response.json({handover:{id:(await handBack({workspace,handoverId:body.handoverId,user})).id,status:'returned'}});
 if(action==='availability'){const row=await setAvailability(workspace,user,String(body.status||''));return Response.json({status:row.status});}
 if(action==='settings')return Response.json({settings:await liveSettings(workspace.id)});
 if(action==='saveSettings'){
  if(!admin)fail(403,'Only workspace admins can change live handover settings.');
  const result=await saveLiveSettings(workspace,body.settings||{},user.email);
  await audit(user,workspace.id,'live_handover.settings',result.before,result.after);
  return Response.json({settings:result.after});
 }
 fail(400,'Unknown action.');
}catch(error){const status=error instanceof HttpError?error.status:500;if(status>=500)console.error(JSON.stringify({event:'live_handover_failed',status}));return Response.json({error:status<500?(error as Error).message:'Live conversations could not be loaded. Please retry.'},{status});}}
