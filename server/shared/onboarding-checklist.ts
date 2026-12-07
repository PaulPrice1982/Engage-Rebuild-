// v0.7 staff console (item 21): a managed onboarding checklist on top of the onboarding wizard and its readiness
// review. Each item has a staff owner, a due date, a status (to do, done, blocked with a reason) and is ticked
// automatically when the wizard step it mirrors is complete. Time to go live runs from the start of onboarding to
// the day the assistant first went live with onboarding complete.
export const CHECKLIST_TEMPLATE=[
 {key:'business',label:'Business details and customer admin',step:'business'},
 {key:'access',label:'Customer access set up',step:'access'},
 {key:'assistant',label:'Assistant settings agreed',step:'assistant'},
 {key:'knowledge',label:'Knowledge added and approved',step:'knowledge'},
 {key:'enquiries',label:'Enquiry setup and qualification questions',step:'enquiries'},
 {key:'team',label:'Team handover routing',step:'team'},
 {key:'calendar',label:'Callback calendar',step:'calendar'},
 {key:'review',label:'Readiness review passed',step:'review'},
 {key:'embed',label:'Assistant installed on the customer’s website',step:''},
 {key:'golive',label:'Assistant live',step:''},
];
export const ITEM_STATUSES=['todo','done','blocked'] as const;
const day=86400000;
const clean=(value:any,max:number)=>String(value??'').replace(/[\r\n\t]+/g,' ').trim().slice(0,max);
const isDate=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+'T00:00:00Z'));
const isEmail=(value:string)=>/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value)&&value.length<=254;
export const isLive=(workspace:any)=>workspace?.status==='active'&&(!workspace.onboarding||workspace.onboarding.status==='complete');
// What the wizard and the workspace already show as done, without staff ticking it.
export function autoDone(workspace:any,key:string){
 const step=CHECKLIST_TEMPLATE.find(item=>item.key===key)?.step;
 const completed=workspace?.onboarding?.completed||[];
 if(step&&(completed.includes(step)||workspace?.onboarding?.status==='complete'))return true;
 if(!workspace?.onboarding&&step&&isLive(workspace))return true;
 if(key==='embed')return (workspace?.allowed_origins||[]).length>0&&isLive(workspace);
 if(key==='golive')return isLive(workspace);
 return false;
}
export function newChecklist(workspace:any,now=new Date()){
 return {workspace_id:workspace.id,owner:'',started_at:workspace.created_date||now.toISOString(),target_go_live:'',went_live_at:'',
  items:CHECKLIST_TEMPLATE.map(item=>({key:item.key,label:item.label,owner:'',due_date:'',status:'todo',blocked_reason:'',done_at:'',custom:false}))};
}
export function checklistView(workspace:any,row:any,now=new Date()){
 const base=row||newChecklist(workspace,now),today=now.toISOString().slice(0,10);
 const items=(base.items||[]).map((item:any)=>{const auto=autoDone(workspace,item.key),done=item.status==='done'||auto;
  return {...item,status:done?'done':item.status,auto:auto&&item.status!=='done',overdue:!done&&!!item.due_date&&item.due_date<today};});
 const done=items.filter((i:any)=>i.status==='done').length;
 const started=Date.parse(base.started_at||workspace.created_date||now.toISOString());
 const live=base.went_live_at?Date.parse(base.went_live_at):null;
 return {workspace_id:workspace.id,owner:base.owner||'',started_at:base.started_at||workspace.created_date||'',target_go_live:base.target_go_live||'',went_live_at:base.went_live_at||'',items,
  progress:{done,total:items.length,percent:items.length?Math.round(done/items.length*100):0,overdue:items.filter((i:any)=>i.overdue).length,blocked:items.filter((i:any)=>i.status==='blocked').length},
  target_overdue:!live&&!!base.target_go_live&&base.target_go_live<today,
  days_to_go_live:live?Math.max(0,Math.round((live-started)/day)):null,days_in_onboarding:live?null:Math.max(0,Math.floor((now.getTime()-started)/day)),saved:!!row};
}
// Validates one item change. Returns {items} or {error}.
export function changeItem(items:any[],key:string,patch:any,now=new Date()){
 const index=items.findIndex(item=>item.key===key);if(index<0)return {error:'That checklist item no longer exists. Refresh the page.'};
 const next={...items[index]};
 if('owner' in patch){const owner=clean(patch.owner,254).toLowerCase();if(owner&&!isEmail(owner))return {error:'Choose a staff member as the owner.'};next.owner=owner;}
 if('due_date' in patch){const due=clean(patch.due_date,10);if(due&&!isDate(due))return {error:'Enter the due date as a date.'};next.due_date=due;}
 if('status' in patch){
  if(!(ITEM_STATUSES as readonly string[]).includes(patch.status))return {error:'Choose to do, done or blocked.'};
  const reason=clean(patch.blocked_reason??next.blocked_reason,500);
  if(patch.status==='blocked'&&reason.length<3)return {error:'Say why this step is blocked.'};
  next.status=patch.status;next.blocked_reason=patch.status==='blocked'?reason:'';next.done_at=patch.status==='done'?(next.done_at||now.toISOString()):'';
 }else if('blocked_reason' in patch&&next.status==='blocked'){const reason=clean(patch.blocked_reason,500);if(reason.length<3)return {error:'Say why this step is blocked.'};next.blocked_reason=reason;}
 if('label' in patch&&next.custom){const label=clean(patch.label,160);if(label.length<3)return {error:'Name the step.'};next.label=label;}
 return {items:items.map((item,i)=>i===index?next:item),before:items[index],after:next};
}
export function addItem(items:any[],label:any){
 const name=clean(label,160);if(name.length<3)return {error:'Name the step.'};if(items.length>=40)return {error:'A checklist can hold at most 40 steps.'};
 const key='custom_'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
 return {items:[...items,{key,label:name,owner:'',due_date:'',status:'todo',blocked_reason:'',done_at:'',custom:true}],key};
}
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
export async function readChecklist(service:any,workspaceId:string){return list(await service.entities.OnboardingChecklist.filter({workspace_id:workspaceId},'-updated_date',1).catch(()=>[]))[0]||null;}
// Background: records the day a customer first went live, so time to go live survives later pauses.
export async function recordGoLive(service:any,workspaces:any[],now=new Date()){
 let recorded=0;
 for(const workspace of workspaces){
  if(!isLive(workspace)||!workspace.onboarding)continue;
  const row=await readChecklist(service,workspace.id);if(row?.went_live_at)continue;
  const at=workspace.onboarding?.activated_at||workspace.onboarding?.completed_at||now.toISOString();
  if(row)await service.entities.OnboardingChecklist.update(row.id,{went_live_at:at});else await service.entities.OnboardingChecklist.create({...newChecklist(workspace,now),went_live_at:at});
  recorded++;
 }
 return recorded;
}
