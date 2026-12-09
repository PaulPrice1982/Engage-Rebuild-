// v0.7 handover stream: handover email addresses (Settings > Connections) and each handover in Leads.
// Customers (owner and admins) and Detent staff (from the staff view, audited through recordStaffAudit).
//
// Actions:
//  settings            the handover addresses with their state (pending or confirmed) and who receives handovers now
//  add                 add one or more addresses (each is emailed a confirmation link; pending until confirmed)
//  resendConfirmation  email a new confirmation link to a pending address
//  remove              remove an address
//  record              one handover: brief, prospect details, conversation history and email status
//  resend              send the handover email again (a new round to the current recipients)
//  regenerate          write the brief again (the earlier version is kept)
//  forConversation     the handover saved from a conversation, if any (Conversations view)
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {addRecipients,resendConfirmation,removeRecipient,publicRecipients,handoverRecipients,handoverView,handoverForConversation,queueHandover,KINDS} from '../../shared/handover.ts';
const fail=(error:string,status=400)=>Response.json({error},{status});
export default async function(req:Request){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return fail('Sign in.',401);
 const body:any=await req.json().catch(()=>({}));
 const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return fail(auth.error,auth.status);
 const service=client.asServiceRole,action=String(body.action||'');let workspace=auth.workspace;
 const email=String(user.email||'').toLowerCase();
 const staff=user.role==='admin'&&email!==String(workspace.owner_email||'').toLowerCase()&&!(workspace.admin_emails||[]).some((v:any)=>String(v).toLowerCase()===email);
 const audit=(name:string,before:any,after:any)=>staff?recordStaffAudit(service,{workspaceId:workspace.id,actor:email,action:name,before,after,reason:String(body.reason||'').slice(0,300)}):Promise.resolve(null);
 const settings=(ws:any)=>{const now=handoverRecipients(ws,{});return {recipients:publicRecipients(ws),receivingNow:now.recipients,fallback:now.fallback,noticeTo:now.noticeTo,staff};};
 if(action==='settings')return Response.json(settings(workspace));
 if(action==='add'){
  const result:any=await addRecipients(service,workspace,body.emails??body.email,{actor:email});if(result.error)return fail(result.error);
  await audit('handover.address_added',{recipients:result.before},{recipients:result.recipients});
  return Response.json({...settings(result.workspace),notice:result.failed.length?'Saved, but the confirmation email could not be sent to '+result.failed.join(', ')+'. Use Resend.':'Saved. We have emailed a confirmation link. Handovers go to an address once it is confirmed.'});
 }
 if(action==='resendConfirmation'){
  const result:any=await resendConfirmation(service,workspace,body.email);if(result.error)return fail(result.error);
  workspace=await service.entities.Workspace.get(workspace.id);
  await audit('handover.confirmation_resent',null,{email:String(body.email||'').toLowerCase()});
  return Response.json({...settings(workspace),notice:'A new confirmation link has been sent.'});
 }
 if(action==='remove'){
  const result:any=await removeRecipient(service,workspace,body.email);if(result.error)return fail(result.error);
  await audit('handover.address_removed',{recipients:result.before},{recipients:result.recipients});
  return Response.json({...settings(result.workspace),notice:'Address removed.'});
 }
 if(action==='forConversation')return Response.json({handover:await handoverForConversation(service,workspace,String(body.conversationId||''))});
 const source=String(body.source||''),id=String(body.id||'');
 if(!KINDS[source]||!id)return fail('Choose a handover.');
 const view=await handoverView(service,workspace,{source,id});
 if(!view)return fail('Handover not found.',404);
 if(action==='record')return Response.json({handover:view});
 // 09/12 audit: a visitor who asked for a person can be marked as dealt with, so the lead stops counting as to follow up.
 if((action==='close'||action==='reopen')&&source==='handover'){
  await service.entities.LiveHandover.update(id,{followup_state:action==='close'?'closed':'open',followup_by:email,followup_at:new Date().toISOString()});
  if(staff)await audit('handover.'+action,null,{source,id});
  return Response.json({handover:await handoverView(service,workspace,{source,id}),notice:action==='close'?'Marked as dealt with.':'Opened again.'});
 }
 if(action==='resend'||action==='regenerate'){
  const resend=action==='resend';
  if(resend&&!view.would_send_to.length)return fail('There is no address to send this handover to. Add a handover email address in Settings, Connections.');
  if(resend&&view.email.state==='sending')return fail('This handover is being sent now. Refresh in a moment.',409);
  await queueHandover({workspaceId:workspace.id,kind:KINDS[source],id,resend,regenerate:!resend,requestId:'handover:'+KINDS[source]+':'+id+':'+action+':'+Date.now(),actor:email});
  if(staff)await audit('handover.'+action,null,{source,id});
  return Response.json({handover:await handoverView(service,workspace,{source,id}),notice:resend?'Handover queued to send again.':'The brief is being written again. Refresh in a moment.'});
 }
 return fail('Unknown handover action.');
}catch{return Response.json({error:'The handover could not be loaded. Please retry.'},{status:500});}}
