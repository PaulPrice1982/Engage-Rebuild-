// v0.7 staff console: a customer's company record, staff-only notes and timeline. Detent staff only; customers never
// reach this function. Every change is written to the staff audit log.
//
// Actions:
//  get        the company record (saved, or prefilled from the workspace) and the staff who can be account manager
//  save       save the company record (revision-checked); a lifecycle stage change is recorded in its history
//  summaries  lifecycle, account manager, tags and region for every customer, for the Customers list
//  notes      the customer's staff notes, pinned first
//  addNote    add a note; editNote  edit your own note; pinNote  pin or unpin a note
//  timeline   notes, staff audit events and lifecycle events for the customer, newest first
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {requireStaffRole,auditStaff,changedFields,AUDIT_ACTION_LABELS} from '../../shared/staff-governance.ts';
import {RecordError,profileInput,viewProfile,staffDirectory,buildTimeline,customerSummary,LIFECYCLE_STAGES,LIFECYCLE_LABELS,REGIONS,REGION_LABELS,COMPANY_SIZES} from '../../shared/customer-record.ts';
import {readFields} from '../../shared/scan-rows.ts';// v0.7 scale
import {auditOrder} from '../../shared/staff-audit.ts';
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const SUMMARY_WORKSPACE_FIELDS=['business_name','owner_email','contact_email','business_address','primary_contact_name','contact_phone','website_url','sector'],SUMMARY_PROFILE_FIELDS=['workspace_id','legal_name','trading_name','account_manager','tags','lifecycle_stage','region'];
const PROFILE_FIELDS=['legal_name','trading_name','company_number','vat_number','registered_address','billing_address','billing_contact','website','sector','company_size','account_manager','tags','lifecycle_stage','region'];
async function savedProfile(service:any,workspaceId:string){return rows(await service.entities.CustomerProfile.filter({workspace_id:workspaceId},'-created_date',1))[0]||null;}
const sortNotes=(notes:any[])=>notes.toSorted((a,b)=>(b.pinned?1:0)-(a.pinned?1:0)||String(b.created_date).localeCompare(String(a.created_date)));
export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  const denied=requireStaffRole(user);if(denied)return denied;
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole,action=String(body.action||'get');
  if(action==='summaries'){
   // v0.7 scale: every customer (it stopped at the newest 1,000 workspaces and company records), key-paged, with only
   // the fields the summary uses. The newest company record per customer wins, as before.
   const [workspaces,profiles]=await Promise.all([readFields(service.entities.Workspace,{},SUMMARY_WORKSPACE_FIELDS),readFields(service.entities.CustomerProfile,{},SUMMARY_PROFILE_FIELDS)]);
   const byWorkspace=new Map();for(const profile of profiles){const held=byWorkspace.get(profile.workspace_id);if(!held||String(profile.created_date)>String(held.created_date))byWorkspace.set(profile.workspace_id,profile);}
   return Response.json({items:workspaces.map((ws:any)=>customerSummary(ws,byWorkspace.get(ws.id))),staff:await staffDirectory(service)});
  }
  const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
  if(!workspace)return Response.json({error:'Customer not found.'},{status:404});
  const options={lifecycle:LIFECYCLE_STAGES.map(value=>({value,label:LIFECYCLE_LABELS[value]})),regions:REGIONS.map(value=>({value,label:REGION_LABELS[value]})),sizes:COMPANY_SIZES};
  if(action==='get'){const saved=await savedProfile(service,workspace.id);return Response.json({profile:viewProfile(workspace,saved),staff:await staffDirectory(service),options});}
  if(action==='save'){
   const saved=await savedProfile(service,workspace.id),current=viewProfile(workspace,saved);
   if(Number(body.revision??-1)!==current.revision)return Response.json({error:'Someone else changed this record. Reload it and make your change again.'},{status:409});
   const staff=await staffDirectory(service),values=profileInput(body.values,new Set(staff.map(item=>item.email)));
   const diff=changedFields(current,values,PROFILE_FIELDS);
   if(!diff.changed.length&&saved)return Response.json({profile:current,notice:'No changes to save.'});
   const stamp=new Date().toISOString(),reason=String(body.lifecycleReason||'').trim().slice(0,500);
   const history=[...(current.lifecycle_history||[])];
   if(values.lifecycle_stage!==current.lifecycle_stage)history.push({from:current.lifecycle_stage,to:values.lifecycle_stage,at:stamp,by:user.email,reason});
   const record={...values,workspace_id:workspace.id,lifecycle_history:history.slice(-100),revision:current.revision+1,updated_by:user.email};
   const stored=saved?await service.entities.CustomerProfile.update(saved.id,record):await service.entities.CustomerProfile.create(record);
   const {lifecycle_stage:fromStage,...before}=diff.before,{lifecycle_stage:toStage,...after}=diff.after;
   if(Object.keys(after).length||!saved)await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.profile_updated',before:saved?before:null,after});
   if('lifecycle_stage' in diff.after)await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.lifecycle_changed',before:{lifecycle_stage:fromStage},after:{lifecycle_stage:toStage},reason});
   return Response.json({profile:viewProfile(workspace,stored),notice:'Company details saved.'});
  }
  if(action==='notes')return Response.json({notes:sortNotes(rows(await service.entities.StaffNote.filter({workspace_id:workspace.id},'-created_date',500))),me:String(user.email||'').toLowerCase()});
  if(action==='addNote'||action==='editNote'){
   const text=String(body.body||'').trim();
   if(!text)return Response.json({error:'Write the note first.'},{status:400});
   if(text.length>5000)return Response.json({error:'Keep a note under 5,000 characters.'},{status:400});
   if(action==='addNote'){
    const note=await service.entities.StaffNote.create({workspace_id:workspace.id,author:String(user.email||'').toLowerCase(),body:text,pinned:body.pinned===true});
    await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.note_added',after:{note:note.id,pinned:body.pinned===true,length:text.length}});
    return Response.json({note});
   }
   const note=await service.entities.StaffNote.get(String(body.noteId||'')).catch(()=>null);
   if(!note||note.workspace_id!==workspace.id)return Response.json({error:'Note not found.'},{status:404});
   if(String(note.author).toLowerCase()!==String(user.email||'').toLowerCase())return Response.json({error:'You can only edit your own notes.'},{status:403});
   const updated=await service.entities.StaffNote.update(note.id,{body:text,edited_at:new Date().toISOString()});
   await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.note_edited',before:{note:note.id,body:note.body},after:{note:note.id,body:text}});
   return Response.json({note:updated});
  }
  if(action==='pinNote'){
   const note=await service.entities.StaffNote.get(String(body.noteId||'')).catch(()=>null);
   if(!note||note.workspace_id!==workspace.id)return Response.json({error:'Note not found.'},{status:404});
   const pinned=body.pinned===true;
   if(!!note.pinned===pinned)return Response.json({note});
   const updated=await service.entities.StaffNote.update(note.id,{pinned,pinned_by:pinned?String(user.email||''):''});
   await auditStaff(service,user,{workspaceId:workspace.id,action:pinned?'customer.note_pinned':'customer.note_unpinned',after:{note:note.id}});
   return Response.json({note:updated});
  }
  if(action==='timeline'){
   const [saved,notes,events]=await Promise.all([savedProfile(service,workspace.id),service.entities.StaffNote.filter({workspace_id:workspace.id},'-created_date',500),service.entities.StaffAuditEvent.filter({workspace_id:workspace.id},'-created_date',500)]);
   return Response.json({items:buildTimeline(workspace,saved,rows(notes),auditOrder(rows(events)),AUDIT_ACTION_LABELS)});
  }
  return Response.json({error:'Unknown action.'},{status:400});
 }catch(error){
  if(error instanceof RecordError||(error as any)?.name==='RecordError')return Response.json({error:error.message},{status:error.status});
  return Response.json({error:'The customer record could not be updated. Please try again.'},{status:500});
 }
}
