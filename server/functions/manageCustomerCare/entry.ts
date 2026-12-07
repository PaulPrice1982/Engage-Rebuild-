// v0.7 staff console (items 14, 20, 21, 22): customer care for Detent staff (admin role) only. Everything here reads
// results the background schedule (runtime/customer-care.ts) already worked out; nothing is calculated on request.
// Every change is written to the staff audit log.
//
// Actions:
//  customers          health, onboarding progress and open support for every customer (Customers list columns)
//  health             one customer's score, reasons, signals, history and "At risk" suggestion
//  dismissSuggestion  dismiss the "At risk" suggestion (a reason is required); the stage itself is not changed
//  onboarding         one customer's onboarding checklist
//  saveOnboarding     change an item (owner, due date, status, blocked reason), the checklist owner or target date
//  addOnboardingItem  add a custom step
//  communications     the communications log, for one customer or the platform, optionally failures only
//  operations         the latest operations snapshot, for one customer or the platform with every customer
//  settings           health weights, support SLA defaults, operations thresholds and alert addresses
//  saveSettings       change them
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {staffRole} from '../../shared/staff-governance.ts';
import {readCareSettings,saveCareSettings,DEFAULT_CARE_SETTINGS,SEVERITY_IDS,SEVERITY_LABELS} from '../../shared/customer-care-settings.ts';
import {HEALTH_SIGNALS,publicHealth} from '../../shared/customer-health.ts';
import {addItem,changeItem,checklistView,newChecklist,readChecklist} from '../../shared/onboarding-checklist.ts';
import {listCommunications} from '../../shared/communications.ts';
import {ALERT_LABELS,providerKeys,readOperations} from '../../shared/operations.ts';
import {scanRows,readFields} from '../../shared/scan-rows.ts';// v0.7 scale
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
const fail=(error:string,status=400)=>Response.json({error},{status});
const all=(entity:any,filter:any={})=>scanRows(entity,filter);// v0.7 scale: key-paged with no ceiling (it stopped at 20,000 rows)
// Staff who may change platform-wide settings. Today every Detent staff member (admin); when owner and administrator
// roles land (v0.7 staff stream) this is the one place to require the owner.
export const canTuneSettings=(user:any)=>staffRole(user)==='owner';// v0.7: owner role from the staff console stream
export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return fail('Sign in.',401);
  if(user.role!=='admin')return fail('Detent staff access required.',403);
  const body:any=await req.json().catch(()=>({})),service=base44.asServiceRole,action=String(body.action||''),now=new Date();
  if(action==='customers'){
   // v0.7 scale: the paged Customers list asks only for its page's customers (indexed reads), not every customer's.
   const ids=Array.isArray(body.workspaceIds)?[...new Set(body.workspaceIds.map(String))].slice(0,500):null,scoped=ids?{workspace_id:{$in:ids}}:{};
   if(ids&&!ids.length)return Response.json({customers:[]});
   const [health,checklists,workspaces,support]=await Promise.all([all(service.entities.CustomerHealth,scoped),all(service.entities.OnboardingChecklist,scoped),all(service.entities.Workspace,ids?{id:{$in:ids}}:{}),all(service.entities.SupportRequest,{...scoped,status:{$in:['open','answered']}})]);
   const byWs=(rows:any[])=>new Map(rows.map(r=>[r.workspace_id,r]));
   const h=byWs(health),c=byWs(checklists);
   return Response.json({customers:workspaces.map((w:any)=>{const open=support.filter(r=>r.workspace_id===w.id);const ob=checklistView(w,c.get(w.id)||null,now);
    return {workspace_id:w.id,health:publicHealth(h.get(w.id)),onboarding:{...ob.progress,live:!!ob.went_live_at||ob.items.find((i:any)=>i.key==='golive')?.status==='done',target_overdue:ob.target_overdue,owner:ob.owner,days_to_go_live:ob.days_to_go_live},
     support:{open:open.length,breached:open.filter(r=>(r.first_response_breached_at&&!r.first_response_at)||r.resolution_breached_at).length},
     // v0.7 booking reliability: the diary needs reconnecting (shared/calendar-health.ts), read from the workspace already loaded.
     booking:{reconnect_needed:w.calendar_health?.state==='reconnect_needed'}};})});
  }
  if(action==='settings'){
   return Response.json({settings:await readCareSettings(service),defaults:DEFAULT_CARE_SETTINGS,signals:HEALTH_SIGNALS.map(s=>({key:s.key,label:s.label})),severities:SEVERITY_IDS.map(id=>({id,...SEVERITY_LABELS[id]})),canEdit:canTuneSettings(user)});
  }
  if(action==='saveSettings'){
   if(!canTuneSettings(user))return fail('Only the account owner can change these settings.',403);
   const saved:any=await saveCareSettings(service,body.settings,user.email);if(saved.error)return fail(saved.error);
   await recordStaffAudit(service,{actor:user.email,action:'care.settings_changed',before:saved.before,after:saved.settings,reason:String(body.reason||'')});
   return Response.json({settings:saved.settings,notice:'Settings saved. Health scores use them from the next daily run, SLA deadlines for new requests and severity changes, alerts from the next operations run.'});
  }
  if(action==='communications'){
   return Response.json({communications:await listCommunications(service,{workspaceId:String(body.workspaceId||''),failures:body.failures===true,limit:Number(body.limit)||200})});
  }
  if(action==='operations'){
   const settings=await readCareSettings(service);
   if(body.workspaceId)return Response.json({snapshot:await readOperations(service,String(body.workspaceId)),thresholds:settings.operations,labels:ALERT_LABELS});
   const rows=await readOperations(service),names=Object.fromEntries((await readFields(service.entities.Workspace,{},['business_name'])).map((w:any)=>[w.id,w.business_name]));
   const platform=rows.find((r:any)=>r.scope==='platform')||null;
   return Response.json({platform,providersNow:providerKeys(),customers:rows.filter((r:any)=>r.scope!=='platform'&&names[r.workspace_id]).map((r:any)=>({...r,business_name:names[r.workspace_id]})),thresholds:settings.operations,labels:ALERT_LABELS,alertEmails:settings.alert_emails.length});
  }
  const workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
  if(!workspace)return fail('Customer not found.',404);
  const audit=(name:string,before:any,after:any,reason='')=>recordStaffAudit(service,{workspaceId:workspace.id,actor:user.email,action:name,before,after,reason});
  if(action==='health'){
   const row=list(await service.entities.CustomerHealth.filter({workspace_id:workspace.id},'-updated_date',1))[0];
   return Response.json({health:publicHealth(row),stage:workspace.lifecycle_stage||''});
  }
  if(action==='dismissSuggestion'){
   const reason=String(body.reason||'').trim();if(reason.length<3)return fail('Say why the suggestion does not apply.');
   const row=list(await service.entities.CustomerHealth.filter({workspace_id:workspace.id},'-updated_date',1))[0];
   if(!row?.at_risk_suggested)return fail('There is no "At risk" suggestion for this customer.',409);
   const updated=await service.entities.CustomerHealth.update(row.id,{at_risk_suggested:false,suggestion_dismissed_at:now.toISOString(),suggestion_dismissed_by:user.email});
   await audit('health.suggestion_dismissed',{at_risk_suggested:true,rating:row.rating,score:row.score},{at_risk_suggested:false},reason);
   return Response.json({health:publicHealth(updated),notice:'Suggestion dismissed. It returns if the customer turns red again.'});
  }
  if(action==='onboarding'){
   const staff=list(await service.entities.User.filter({role:'admin'},undefined,200)).map((u:any)=>({email:u.email,name:u.full_name||u.email}));
   return Response.json({checklist:checklistView(workspace,await readChecklist(service,workspace.id),now),staff});
  }
  if(action==='saveOnboarding'||action==='addOnboardingItem'){
   const existing=await readChecklist(service,workspace.id),base=existing||newChecklist(workspace,now);
   let patch:any={},before:any,after:any,name='onboarding.item_changed';
   if(action==='addOnboardingItem'){const added:any=addItem(base.items||[],body.label);if(added.error)return fail(added.error);patch.items=added.items;after={added:String(body.label).trim().slice(0,160)};name='onboarding.item_added';}
   else if(body.itemKey){const changed:any=changeItem(base.items||[],String(body.itemKey),body.changes||{},now);if(changed.error)return fail(changed.error);patch.items=changed.items;before=changed.before;after=changed.after;}
   else{
    const owner=String(body.changes?.owner??base.owner??'').trim().toLowerCase(),target=String(body.changes?.target_go_live??base.target_go_live??'').trim();
    if(owner&&!list(await service.entities.User.filter({email:owner,role:'admin'},undefined,1)).length)return fail('Choose a Detent staff member as the onboarding owner.');
    if(target&&!/^\d{4}-\d{2}-\d{2}$/.test(target))return fail('Enter the target go-live date as a date.');
    patch={owner,target_go_live:target};before={owner:base.owner||'',target_go_live:base.target_go_live||''};after=patch;name='onboarding.owner_changed';
   }
   if(patch.items){for(const item of patch.items)if(item.owner&&!list(await service.entities.User.filter({email:item.owner,role:'admin'},undefined,1)).length&&item.owner!==(base.items||[]).find((i:any)=>i.key===item.key)?.owner)return fail('Choose a Detent staff member as the step owner.');}
   const saved=existing?await service.entities.OnboardingChecklist.update(existing.id,patch):await service.entities.OnboardingChecklist.create({...base,...patch});
   await audit(name,before??null,after);
   return Response.json({checklist:checklistView(workspace,saved,now),notice:'Onboarding checklist saved.'});
  }
  return fail('Unknown customer care action.');
 }catch{return Response.json({error:'Customer care could not be loaded. Please retry.'},{status:500});}
}
