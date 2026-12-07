// Master Requirements v1.0 controls for one workspace.
//  get              qualification criteria (LEAD-01/02), sector policy packs and the recorded compliance approver (REG-01)
//  saveCriteria     customer: which criteria qualify an enquiry and which answers supply them
//  recordApproval   customer or staff: record the customer's compliance approver for one exact DRAFT pack version
//  activatePack     Detent staff: switch a pack on. A DRAFT pack needs a recorded approver for that exact version
//  deactivatePack   Detent staff: return the workspace to the platform baseline pack
//  exportAudit      Detent staff: the redacted audit record of one conversation, for a complaint (REG-06)
// Every change and every export is written to the staff audit log (server/shared/staff-audit.ts).
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {POLICY_PACKS,findPack,packSummaries,approvalMatches,workspacePack,POLICY_ACTIONS} from '../../shared/policy-packs.ts';
import {normaliseCriteria,workspaceCriteria,DEFAULT_CRITERIA,DIMENSIONS,DIMENSION_LABELS,ROUTES} from '../../shared/qualification-criteria.ts';
import {exportConversationAudit} from '../../shared/conversation-audit.ts';

const clean=(value:any,max:number)=>String(value??'').trim().slice(0,max);
const json=(body:any,status=200)=>Response.json(body,{status});

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),body:any=await req.json().catch(()=>({}));
  const user=await requestUser(client,req);if(!user)return json({error:'Sign in to manage these settings.'},401);
  const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return json({error:auth.error},auth.status);
  const service=client.asServiceRole,staff=user.role==='admin',actor=String(user.email||user.id||'unknown');
  let workspace=auth.workspace;
  const view=()=>({criteria:workspaceCriteria(workspace),defaults:DEFAULT_CRITERIA,dimensions:DIMENSIONS.map(key=>({key,label:DIMENSION_LABELS[key]})),
   routes:Object.entries(ROUTES).map(([key,route])=>({key,...route})),packs:packSummaries(workspace),activePack:{id:workspacePack(workspace).id,version:workspacePack(workspace).version},
   approval:workspace.compliance_approval||null,isStaff:staff,actions:POLICY_ACTIONS});
  if(body.action==='get')return json(view());
  if(body.action==='saveCriteria'){
   const {criteria,errors}=normaliseCriteria(body.criteria);if(errors.length)return json({error:errors.join(' '),errors},400);
   const before=workspace.qualification_criteria||null,next={...criteria,version:(Number(before?.version)||0)+1,updated_at:new Date().toISOString(),updated_by:actor};
   workspace=await service.entities.Workspace.update(workspace.id,{qualification_criteria:next});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'qualification_criteria_saved',before,after:next});
   return json(view());
  }
  if(body.action==='recordApproval'){
   const pack=findPack(clean(body.approval?.pack_id,40));if(!pack||!pack.approvalRequired)return json({error:'Choose a draft policy pack that needs approval.'},400);
   const approval={pack_id:pack.id,pack_version:pack.version,name:clean(body.approval?.name,120),role:clean(body.approval?.role,120),email:clean(body.approval?.email,254).toLowerCase(),
    statement:clean(body.approval?.statement,600),approved_at:new Date().toISOString(),recorded_by:actor};
   if(approval.name.length<2||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(approval.email)||approval.role.length<2)return json({error:'Enter the compliance approver’s name, role and email address.'},400);
   if(body.approval?.confirmed!==true)return json({error:'Confirm that this person approved this exact pack version for your business.'},400);
   const before=workspace.compliance_approval||null;
   workspace=await service.entities.Workspace.update(workspace.id,{compliance_approval:approval});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'compliance_approver_recorded',before,after:approval});
   return json(view());
  }
  if(['activatePack','deactivatePack','exportAudit'].includes(body.action)&&!staff)return json({error:'Detent staff access is required.'},403);
  if(body.action==='activatePack'){
   const pack=findPack(clean(body.packId,40));if(!pack)return json({error:'Unknown policy pack.'},400);
   const reason=clean(body.reason,500);if(reason.length<5)return json({error:'Give a reason for this change.'},400);
   if(pack.approvalRequired&&!approvalMatches(workspace.compliance_approval,pack))return json({error:'This is a draft pack. Record the customer’s compliance approver for version '+pack.version+' before it can be switched on.'},409);
   const before=workspace.policy_pack||null,after={id:pack.id,version:pack.version,status:'active',activated_at:new Date().toISOString(),activated_by:actor};
   workspace=await service.entities.Workspace.update(workspace.id,{policy_pack:after});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'policy_pack_activated',before,after,reason});
   return json(view());
  }
  if(body.action==='deactivatePack'){
   const reason=clean(body.reason,500);if(reason.length<5)return json({error:'Give a reason for this change.'},400);
   const before=workspace.policy_pack||null;
   workspace=await service.entities.Workspace.update(workspace.id,{policy_pack:{id:'general',version:'1.0',status:'active',activated_at:new Date().toISOString(),activated_by:actor}});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'policy_pack_deactivated',before,after:workspace.policy_pack,reason});
   return json(view());
  }
  if(body.action==='exportAudit'){
   const reason=clean(body.reason,500);if(reason.length<5)return json({error:'Give the complaint or case reference for this export.'},400);
   const record=await exportConversationAudit(service,workspace,clean(body.conversationId,80));if(!record)return json({error:'Conversation not found in this workspace.'},404);
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'conversation_audit_exported',after:{conversation_id:record.conversation.id},reason});
   return json({record});
  }
  return json({error:'Unknown action.'},400);
 }catch{return json({error:'These settings could not be loaded. Please try again.'},500);}
}
export const PACK_IDS=POLICY_PACKS.map(pack=>pack.id);
