// Command Centre > Conversations: the business deletes one conversation (09/12/2026). Listing, paging and search are
// read-only and stay in getWorkspaceData (action 'conversations'); deleting is here so it runs inside the API's
// workspace transaction (runtime/lock-policy.ts: not unlocked, so the whole call is one transaction and a failed audit
// write rolls the deletion back).
//
// Who: the workspace's owner or one of its admins (shared/access.ts), signed in as themselves. Refused for a pilot
// user who is not the customer admin, and for Detent staff who are not on the workspace: staff erase one person's
// data through the subject request in the staff console (manageSubjectRequest), which has its own checks and ledger.
// What is removed and what is kept: shared/conversation-manage.ts deleteConversation.
// Audit: one staff audit event (conversation.deleted) with ids and counts only. Never a visitor's details or words.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {auditStaff} from '../../shared/staff-governance.ts';
import {deleteConversation} from '../../shared/conversation-manage.ts';

const ownerOrAdmin=(user:any,workspace:any)=>{
 const email=String(user?.email||'').trim().toLowerCase();
 if(!email)return false;
 if(user?.pilot_workspace_id&&user.pilot_role!=='customer_admin')return false;
 return email===String(workspace.owner_email||'').trim().toLowerCase()||(Array.isArray(workspace.admin_emails)?workspace.admin_emails:[]).some((value:any)=>String(value).trim().toLowerCase()===email);
};

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in to manage conversations.'},{status:401});
  const body:any=await req.json().catch(()=>({}));
  if(body.action!=='delete')return Response.json({error:'Unsupported request.'},{status:400});
  const auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const workspace=auth.workspace,service=base44.asServiceRole;
  if(!ownerOrAdmin(user,workspace))return Response.json({error:'Only the business owner or an admin can delete conversations.'},{status:403});
  if(body.confirm!==true)return Response.json({error:'Confirm the deletion first.'},{status:400});
  const conversationId=String(body.conversationId||'').slice(0,64);
  if(!conversationId)return Response.json({error:'Choose a conversation to delete.'},{status:400});
  const result=await deleteConversation(service,workspace,conversationId);
  if(result.status==='not_found')return Response.json({error:'This conversation was not found. It may have been deleted already. Refresh the page.'},{status:404});
  if(result.status==='legal_hold')return Response.json({error:'Conversations cannot be deleted while your account is on a legal hold. Contact Detent if you need help.'},{status:409});
  await auditStaff(service,user,{workspaceId:workspace.id,action:'conversation.deleted',
   before:{conversation_id:result.conversation.id,created_date:result.conversation.created_date,last_activity_at:result.conversation.last_activity_at,message_count:result.removed.messages},
   after:{removed:result.removed,kept:result.kept},reason:'Deleted by the business on the Conversations page.'});
  const kept=result.kept.leads+result.kept.bookings+result.kept.callbacks;
  return Response.json({deleted:true,conversationId:result.conversation.id,removed:result.removed,kept:result.kept,
   notice:'Conversation deleted.'+(kept?' The lead or booking made from it is still in Leads, without the transcript.':'')});
 }catch{
  // Never log the request body or the conversation: it may hold a visitor's details.
  console.error(JSON.stringify({event:'conversation_delete_failed'}));
  return Response.json({error:'The conversation could not be deleted. Nothing was changed. Please try again.'},{status:500});
 }
}
