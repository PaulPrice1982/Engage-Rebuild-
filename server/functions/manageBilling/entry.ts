// v0.7 billing (spec v3.2 A1, A2, A3, B1 plan editor). Customer actions (workspace owner and customer administrators,
// and Detent staff): overview (allowance, overage, forecast), charges (statement), saveAlerts. Detent staff only:
// catalogue, saveTier, subscription, saveSubscription, platform (MRR, ARR and each customer's plan). Every staff or
// customer-admin change is audited with recordStaffAudit. Customers never receive tokens, models or provider cost.
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {requireStaffRole} from '../../shared/staff-governance.ts';
import {billingOverview,chargesStatement,planCatalogue,buildTerms,validateTier,capSettingsRow,capSettingsOn,validateCapSettings,nextCapSettings,subscriptionFor,applySubscriptionChange,settlePending,monthFirst,monthOf,localDay,validTimeZone,monthlyValue,recurringRevenue,round2} from '../../shared/billing.ts';

const listOf=(result:any)=>Array.isArray(result)?result:result?.items||[];
const bad=(error:string,status=400)=>Response.json({error},{status});
export default async function(req:Request,{lock=atomic,now=undefined}:any={}){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return bad('Sign in.',401);
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole,action=String(body.action||''),at=now||new Date();
  const staff=user.role==='admin',actor=String(user.email||'staff');
  if(['catalogue','saveTier','saveCap','platform'].includes(action)){
   if(!staff)return bad('Detent staff access required.',403);
   // v0.7 security review: editing plans and prices is owner-only (shared/staff-governance.ts OWNER_ONLY).
   const londonDay=localDay(at,'Europe/London');
   // Editing plans and prices (the catalogue and the conversation cap) is for platform owners only.
   if(action==='saveTier'||action==='saveCap'){const denied=requireStaffRole(user,'owner');if(denied)return denied;}
   if(action==='catalogue'){const [tiers,capRow]=await Promise.all([planCatalogue(service,{lock}),capSettingsRow(service)]);return Response.json({tiers,cap:{...capSettingsOn(capRow,londonDay),from:londonDay,history:capRow?.cap_history||[]},canEdit:!requireStaffRole(user,'owner')});}
   if(action==='saveCap'){
    // Conversation cap amounts per currency and the resume gap: a staff-edited platform setting, applied from today.
    const checked=validateCapSettings(body.cap||{});if('error' in checked)return bad(checked.error);
    const reason=String(body.reason||'').trim().slice(0,1000);
    // v0.7 fix-staff (review finding 12): every change here and its audit entry commit together under the same lock (one
    // transaction on SQL Server), so a failed audit write rolls the change back.
    const result=await lock('plan-catalogue',async()=>{const existing=await capSettingsRow(service),record=nextCapSettings(existing,checked.value,londonDay,actor);
     const saved=existing?await service.entities.PlanTier.update(existing.id,record):await service.entities.PlanTier.create(record);
     await recordStaffAudit(service,{actor,action:'plan_catalogue.cap',before:existing?capSettingsOn(existing,londonDay):null,after:checked.value,reason});
     return {existing,saved};});
    return Response.json({cap:{...capSettingsOn(result.saved,londonDay),from:londonDay,history:result.saved.cap_history||[]}});
   }
   if(action==='saveTier'){
    const tiers=await planCatalogue(service,{lock}),existing=body.id?tiers.find((row:any)=>row.id===body.id):null;
    if(body.id&&!existing)return bad('That plan was not found.',404);
    const checked=validateTier(body.tier||{},existing);if('error' in checked)return bad(checked.error);
    if(tiers.some((row:any)=>row.key===checked.value.key&&row.id!==existing?.id))return bad('Another plan already uses that key.');
    const reason=String(body.reason||'').trim();
    const saved=await lock('plan-catalogue',async()=>{const row=existing?await service.entities.PlanTier.update(existing.id,{...checked.value,source:'staff',updated_by:actor}):await service.entities.PlanTier.create({...checked.value,source:'staff',updated_by:actor});
     await recordStaffAudit(service,{actor,action:existing?'plan_catalogue.update':'plan_catalogue.create',before:existing,after:row,reason});return row;});
    return Response.json({tier:saved});
   }
   const [workspaces,subscriptions]=await Promise.all([service.entities.Workspace.filter({customer_state:{$nin:['deleted','archived']}},'-created_date',1000),service.entities.CustomerSubscription.filter({},'-created_date',5000)]);
   const byWorkspace=new Map();for(const row of listOf(subscriptions))if(!byWorkspace.has(row.workspace_id))byWorkspace.set(row.workspace_id,row);
   const customers=listOf(workspaces).map((ws:any)=>{const subscription=byWorkspace.get(ws.id),day=localDay(at,validTimeZone(ws.display_timezone)),value=monthlyValue(subscription,day);
    return {id:ws.id,name:ws.business_name,plan:value?.tier_name||subscription?.tier_name||'',status:subscription?(value?'active':subscription.status==='cancelled'?'cancelled':'not started'):'no plan',billing_cycle:value?.billing_cycle||subscription?.billing_cycle||'',currency:value?.currency||subscription?.currency||'',monthly_value:value?.amount??0};});
   const active=listOf(workspaces).map((ws:any)=>({ws,subscription:byWorkspace.get(ws.id)})).filter((item:any)=>item.subscription);
   const day=localDay(at,'Europe/London');
   return Response.json({customers,revenue:recurringRevenue(active.map((item:any)=>item.subscription),day),asOf:day});
  }
  const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return bad(auth.error,auth.status);
  const workspace=auth.workspace,timeZone=validTimeZone(workspace.display_timezone),today=localDay(at,timeZone);
  if(action==='overview'){
   const overview=await billingOverview(service,workspace,{now:at,lock});
   const subscription=await subscriptionFor(service,workspace.id);
   return Response.json({...overview,alerts:subscription?{enabled:subscription.alerts?.enabled!==false,overage_spend_amount:Number(subscription.alerts?.overage_spend_amount)||0}:null});
  }
  if(action==='charges'){
   const statement=await chargesStatement(service,workspace,{now:at,lock}),subscription=await subscriptionFor(service,workspace.id);
   return Response.json({...statement,alerts:subscription?{enabled:subscription.alerts?.enabled!==false,overage_spend_amount:Number(subscription.alerts?.overage_spend_amount)||0}:null});
  }
  if(action==='saveAlerts'){
   const subscription=await subscriptionFor(service,workspace.id);if(!subscription)return bad('Alerts start once Detent has set up your plan.');
   const amount=Number(body.overage_spend_amount||0);if(!Number.isFinite(amount)||amount<0||amount>1_000_000)return bad('Enter an overage alert amount of 0 or more. Use 0 for no spend alert.');
   const alerts={enabled:body.enabled!==false,overage_spend_amount:round2(amount)};
   const saved=await lock('billing:'+workspace.id,async()=>{const row=await service.entities.CustomerSubscription.update(subscription.id,{alerts});
    await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'billing.alerts',before:subscription.alerts||null,after:alerts,reason:staff?String(body.reason||''):'Customer changed their usage alerts.'});return row;});
   return Response.json({alerts:saved.alerts});
  }
  if(!staff)return bad('Detent staff manage plans and prices.',403);
  if(action==='subscription'){
   const [stored,tiers,statement]=await Promise.all([subscriptionFor(service,workspace.id),planCatalogue(service,{lock}),chargesStatement(service,workspace,{now:at,lock})]);
   // v0.7 fix-staff (review finding 7): staff edit the terms that apply today, with any due pending change folded in.
   const due=settlePending(stored,today),subscription=due?{...stored,...due}:stored;
   return Response.json({subscription,closedBefore:monthFirst(monthOf(today)),tiers,statement,today,timeZone,canPrice:!requireStaffRole(user,'owner')});
  }
  if(action==='saveSubscription'){
   // v0.7 fix-staff: an administrator may only assign a catalogue plan at catalogue prices (or re-save the prices an
   // owner already approved); a discount, a customer-specific price or anything not a valid catalogue plan needs a
   // platform owner (OWNER_ONLY: edit plans and prices, approve discounts). Restating closed months is owner-only.
   if(requireStaffRole(user,'administrator'))return requireStaffRole(user,'administrator');
   const tiers=await planCatalogue(service,{lock}),input=body.subscription||{},tier=tiers.find((row:any)=>row.key===input.tier_key);
   const reason=String(body.reason||'').trim().slice(0,1000);
   // An administrator assigns catalogue plans; a discount or a customer-specific price needs a platform owner.
   const priced=(t:any)=>JSON.stringify({discount_pct:Number(t?.discount_pct)||0,discount_end_date:t?.discount_end_date||'',overrides:t?.overrides||{}});
   const result=await lock('billing:'+workspace.id,async()=>{
    // v0.7 fix-staff (review finding 7): a pending change whose date has arrived is folded in first, so this save keeps it.
    const stored=await subscriptionFor(service,workspace.id),due=settlePending(stored,today),existing=due?{...stored,...due}:stored;
    // Review finding 8: restating closed months needs a reason the audit log can show.
    if(input.restate===true&&reason.length<5)return {error:'Say why the closed months are being restated.',status:400};
    if(requireStaffRole(user,'owner')){const built=buildTerms(input,tier);if(input.restate===true||'error' in built||![existing?.terms,existing?.pending_change?.terms].some(t=>t&&priced(t)===priced(built.terms))&&!(!existing&&priced(built.terms)===priced({})))return {error:'Only a platform owner can approve a discount or a customer-specific price. Ask a platform owner.',status:403};}
    const change=applySubscriptionChange(existing,{...input,workspace_id:workspace.id,updated_by:actor},tier,today);
    if('error' in change)return change;
    const saved=existing?await service.entities.CustomerSubscription.update(existing.id,change.record):await service.entities.CustomerSubscription.create(change.record);
    if(due)await recordStaffAudit(service,{workspaceId:workspace.id,actor:'system',action:'plan.change_applied',before:{tier:stored.terms?.tier_name,from:stored.terms_from},after:{tier:due.terms?.tier_name,from:due.terms_from},reason:'Scheduled plan change took effect.'});
    await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:existing?(input.restate===true&&String(input.effective_date||'')<monthFirst(monthOf(today))?'plan.restated':'plan.update'):'plan.assign',before:stored,after:saved,reason});
    return {saved,existing};
   });
   if('error' in result)return bad(result.error,(result as any).status||400);
   return Response.json({subscription:result.saved});
  }
  return bad('Unknown action.');
 }catch{return bad('Plans and charges could not be loaded. Retry shortly.',500);}
}
