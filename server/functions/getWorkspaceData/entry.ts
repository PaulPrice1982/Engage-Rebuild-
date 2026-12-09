import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {sectorTemplates,effectiveProfile,adoptedGuidance} from '../../shared/persona.ts';
import {reviewWorkspaceKnowledge} from '../../shared/knowledge-review.ts';
import {allRows} from '../../shared/daily-maintenance.ts';
import {guidedHandoffEnabled} from '../../shared/handoff.ts';
// v0.7 day-one gating: the portal menu and pages follow the features Detent staff have given this customer.
import {workspaceEntitlements} from '../../shared/entitlements.ts';
const withEntitlements=ws=>ws?{...ws,entitlements:workspaceEntitlements(ws)}:ws;
import {listConversations,searchConversations,searchTerm,readListCursor,readSearchCursor} from '../../shared/conversation-manage.ts';
const list=value=>Array.isArray(value)?value:value?.items||[];
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),service=base44.asServiceRole,email=String(user.email||'').toLowerCase();
 // The workspace's owner or an admin listed on it: the business itself (teamMember in booking-move.ts). Anyone else
 // who manages the workspace here (Detent staff listed as a member, a pilot share-link user) is marked staff:true,
 // which hides what only the business may do, such as moving a customer's booking (the server refuses them too).
 const businessTeam=ws=>!!email&&[ws?.owner_email,...(ws?.admin_emails||[])].some(v=>String(v||'').trim().toLowerCase()===email);
 if(body.action==='workspaces'&&user.pilot_workspace_id){const ws=await service.entities.Workspace.get(user.pilot_workspace_id);const canManage=user.pilot_role==='customer_admin',team=businessTeam(ws);return Response.json({workspaces:[{workspace:canManage?withEntitlements(ws):{id:ws.id,business_name:ws.business_name,embed_key:ws.embed_key,agent_name:ws.agent_name},accessRole:canManage?'customer_admin':'agent_user',...(canManage&&!team?{staff:true}:{})}]});}
 if(body.action==='workspaces'){
 const groups=await Promise.all([
 service.entities.Workspace.filter({owner_email:email},undefined,100),
 service.entities.Workspace.filter({admin_emails:{$in:[email]}},undefined,100),
 service.entities.Workspace.filter({member_emails:{$in:[email]}},undefined,100)]);
 const seen=new Map();for(const item of groups.flatMap(list))seen.set(item.id,item);
 return Response.json({workspaces:[...seen.values()].filter(ws=>!ws.customer_state||ws.customer_state==='active').map(ws=>{
 const team=businessTeam(ws),canManage=team||user.role==='admin';
 return canManage?{workspace:withEntitlements(ws),accessRole:'customer_admin',...(team?{}:{staff:true})}:{workspace:{id:ws.id,business_name:ws.business_name,embed_key:ws.embed_key,agent_name:ws.agent_name},accessRole:'agent_user'};
 })});
 }
 const auth=await authorizeWorkspace(base44,user,body.workspaceId);
 if(auth.error)return Response.json({error:auth.error},{status:auth.status});
 const workspaceId=auth.workspace.id;
 if(body.action==='knowledgeReview'){
  if(!guidedHandoffEnabled())return Response.json({error:'Knowledge review is available in Engage Dev only.'},{status:404});
  return Response.json(await reviewWorkspaceKnowledge(service,auth.workspace));
 }
 if(body.action==='sources')return Response.json({items:await allRows(service.entities.KnowledgeSource,{workspace_id:workspaceId},'-created_date')});
 // 09/12/2026: 50 a page with Load more (a key cursor), and search (body.query) across visitor details, topics and
 // message text, bounded and inside this workspace and its history window (shared/conversation-manage.ts).
 if(body.action==='conversations'){
  if(String(body.query??'').trim()){
   const search=searchTerm(body.query);if('error' in search)return Response.json({error:search.error},{status:400});
   const cursor=readSearchCursor(body.cursor);if(cursor==='invalid')return Response.json({error:'This list is out of date. Refresh the page.'},{status:400});
   return Response.json({...await searchConversations(service,auth.workspace,search.term,{cursor}),query:search.term});
  }
  const cursor=readListCursor(body.cursor);if(cursor==='invalid')return Response.json({error:'This list is out of date. Refresh the page.'},{status:400});
  return Response.json(await listConversations(service,auth.workspace,{cursor}));
 }
 if(body.action==='messages'){
 const conversation=await service.entities.Conversation.get(String(body.conversationId||'')).catch(()=>null);
 if(!conversation||conversation.workspace_id!==workspaceId)return Response.json({error:'Conversation not found.'},{status:404});
 // Messages saved in the same millisecond keep a stable order: time, then the visitor's message before the reply (as the
 // chat's own resume does), then id.
 const turnOrder=(row:any)=>row.role==='visitor'?0:1;
 const items=list(await service.entities.Message.filter({workspace_id:workspaceId,conversation_id:conversation.id},'created_date,id',200));
 return Response.json({items:items.sort((a:any,b:any)=>String(a.created_date||'').localeCompare(String(b.created_date||''))||turnOrder(a)-turnOrder(b)||(String(a.id)<String(b.id)?-1:String(a.id)>String(b.id)?1:0))});
 }
 if(body.action==='profile')return Response.json({sectors:sectorTemplates(),profile:effectiveProfile(auth.workspace,await adoptedGuidance(service,workspaceId))});
 return Response.json({error:'Unsupported request.'},{status:400});
 }catch{return Response.json({error:'Workspace data could not be loaded.'},{status:500});}
}