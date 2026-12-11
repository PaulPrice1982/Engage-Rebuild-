// v0.7 staff console: Detent staff roles and the audited write path for staff actions.
//
// Roles (as in Revenue Office): a platform owner and a platform administrator. Owners manage staff, archive or erase
// customers, export a customer's data, edit plans and prices and approve discounts. Administrators do everything
// else. New staff are issued as administrators unless an owner chooses otherwise.
// v0.7 fix-staff (RC2 audit): a staff account with no staff_role is an administrator, not an owner, so a forgotten or
// lost role never grants owner powers. Owners are the accounts explicitly marked owner (the bootstrap account is), plus
// every email in ENGAGE_PLATFORM_OWNERS, which are always owners whatever is stored: the operator's guarantee that the
// platform always has at least one owner and can never be locked out of owner-only actions.
import {recordStaffAudit} from './staff-audit.ts';

export const STAFF_ROLES=['owner','administrator'] as const;
export type StaffRole=typeof STAFF_ROLES[number];
export const STAFF_ROLE_LABELS:Record<StaffRole,string>={owner:'Platform owner',administrator:'Administrator'};
// What only an owner may do. Other streams check these with requireStaffRole(user,'owner').
export const OWNER_ONLY=['manage staff','archive or erase customers','export customer data','edit plans and prices','approve discounts','lift a legal hold','switch the platform off or on'];

export const isStaff=(user:any)=>!!user&&user.role==='admin'&&!user.pilot_workspace_id&&!user.disabled;
export const configuredOwners=(env:any=process.env)=>new Set(String(env.ENGAGE_PLATFORM_OWNERS||'').split(',').map(item=>item.trim().toLowerCase()).filter(Boolean));
// Stored value (and the account's email) to role: explicit 'owner', or a configured platform owner, is an owner;
// anything else, including a missing value, is an administrator.
export const storedStaffRole=(value:any,email:any=''):StaffRole=>value==='owner'||configuredOwners().has(String(email||'').trim().toLowerCase())?'owner':'administrator';
export function staffRole(user:any):StaffRole|null{
 if(!isStaff(user))return null;
 return storedStaffRole(user.staff_role,user.email);
}

// Returns null when allowed, otherwise the Response to send. Use: const denied=requireStaffRole(user,'owner');if(denied)return denied;
export function requireStaffRole(user:any,role:StaffRole='administrator'){
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 const current=staffRole(user);
 if(!current)return Response.json({error:'Detent staff access required.'},{status:403});
 if(role==='owner'&&current!=='owner')return Response.json({error:'Only a platform owner can do this. Ask a platform owner.'},{status:403});
 return null;
}

// Never let a credential, token, card detail or password into the audit trail.
const SECRET_KEY=/(password|secret|salt|hash|api_?key|embed_key|access_version|session_version|token_digest|access_token|refresh_token|credential|card|cvv|iban|sort_code)/i;
export function redact(value:any,depth=0):any{
 if(value===null||value===undefined)return value??null;
 if(depth>6)return '[nested]';
 if(Array.isArray(value))return value.slice(0,50).map(item=>redact(item,depth+1));
 if(typeof value==='object'){const out:any={};for(const [key,item] of Object.entries(value)){out[key]=SECRET_KEY.test(key)?'[redacted]':redact(item,depth+1);}return out;}
 if(typeof value==='string')return value.length>2000?value.slice(0,2000)+'…':value;
 return value;
}
// The before and after of only the fields that changed (keys limited to `keys` when given).
export function changedFields(before:any,after:any,keys?:string[]){
 const names=keys||[...new Set([...Object.keys(before||{}),...Object.keys(after||{})])];
 const b:any={},a:any={};
 for(const key of names){const x=before?.[key],y=after?.[key];if(JSON.stringify(x??null)!==JSON.stringify(y??null)){b[key]=x??null;a[key]=y??null;}}
 return {before:b,after:a,changed:Object.keys(a)};
}

// Records one staff action. The real store always has StaffAuditEvent; an older test double without it records
// nothing. In the API the call runs inside the request transaction, so a failed audit write rolls the change back.
// Two events in the same millisecond would sort ambiguously by created_date (which recordStaffAudit uses to find the
// previous event), so one process never records two events within one millisecond.
let lastAuditAt=0;
export async function auditStaff(service:any,user:any,input:{workspaceId?:string,action:string,before?:any,after?:any,reason?:string,by?:string}){
 // A store without the audit table's create and list (a narrow test double) cannot chain an event, so none is written.
 const events=service?.entities?.StaffAuditEvent;
 if(typeof events?.create!=='function'||typeof events?.list!=='function')return null;
 while(Date.now()<=lastAuditAt)await new Promise(resolve=>setTimeout(resolve,1));
 lastAuditAt=Date.now();
 return recordStaffAudit(service,{workspaceId:input.workspaceId,actor:String(user?.email||user?.id||'system').toLowerCase(),action:input.action,
  before:redact(input.before??null),after:redact(input.after??null),reason:String(input.reason||'').trim(),...(input.by?{by:input.by}:{})});
}

// Puts events in chain order (each after the event whose hash it names) before verifyStaffAudit walks them, so two
// events that share a timestamp are still checked in the order they were written. Events that are not reachable
// from the start of the chain (a removed or altered link) follow in time order, where verification stops on them.
export function chainOrder(events:any[]){
 const byPrev=new Map<string,any[]>();
 for(const event of events){const key=String(event.prev_hash||'');(byPrev.get(key)||byPrev.set(key,[]).get(key)!).push(event);}
 const ordered:any[]=[],seen=new Set<any>();let prev='';
 for(;;){const candidates=(byPrev.get(prev)||[]).filter(event=>!seen.has(event));if(candidates.length!==1)break;seen.add(candidates[0]);ordered.push(candidates[0]);prev=String(candidates[0].hash||'');}
 return [...ordered,...events.filter(event=>!seen.has(event))];
}

export const AUDIT_ACTION_LABELS:Record<string,string>={
 'customer.suspended':'Customer suspended','customer.reactivated':'Customer reactivated','customer.archived':'Customer archived','customer.restored':'Customer restored',
 'customer.profile_updated':'Company details updated','customer.lifecycle_changed':'Lifecycle stage changed',
 'customer.note_added':'Staff note added','customer.note_edited':'Staff note edited','customer.note_pinned':'Staff note pinned','customer.note_unpinned':'Staff note unpinned',
 'customer.export_requested':'Data export requested','customer.export_downloaded':'Data export downloaded',
 'customer.subject_exported':'One person’s data exported (subject access)','customer.subject_erased':'One person’s data erased',
 'customer.user_added':'Customer user added','customer.user_role_changed':'Customer user role changed','customer.user_removed':'Customer user removed',
 'customer.owner_transferred':'Primary admin transferred','customer.user_invited':'Invitation sent','customer.invitation_withdrawn':'Invitation withdrawn','customer.user_deactivated':'Customer user deactivated','customer.user_reactivated':'Customer user reactivated',
 'customer.staff_controls_saved':'Staff controls saved','customer.feature_on':'Feature switched on for this customer','customer.feature_off':'Feature switched off for this customer','customer.commerce_live_checks':'Shop and payments switched on: live checks status recorded','customer.answers_cleared':'Kept answers cleared','customer.answers_refreshed':'Kept answers refreshed',
 'customer.ai_settings_saved':'AI and voice settings saved','customer.usage_settings_saved':'Usage and data settings saved','customer.commercial_request_status':'Upgrade or credit request status changed',
 'customer.pilot_issued':'Pilot access issued','customer.pilot_revoked':'Pilot access revoked','customer.settings_saved_by_staff':'Assistant settings saved by staff',
 'platform.pilot_toggled':'Pilot access switched','platform.speed_reference_saved':'Speed reference saved','platform.guardrails_saved':'Guardrails saved',
 'staff.access_issued':'Staff access issued','staff.access_revoked':'Staff access revoked','staff.role_changed':'Staff role changed',
 // e2e-staff: every action other streams record, so the audit log and timeline never show a raw code.
 'customer.created':'Customer created (onboarding started)','customer.purged':'Customer erased (30-day purge)','customer.legal_hold_lifted':'Legal hold lifted','customer.onboarding_finished':'Onboarding finished',
 'kill_switch.platform.off':'Platform switch: every assistant off','kill_switch.platform.on':'Platform switch: assistants back on','kill_switch.platform.refused':'Platform switch change refused (not a platform owner)',
 'kill_switch.detent.off':'Detent switch off for this customer','kill_switch.detent.on':'Detent switch on for this customer',
 'kill_switch.customer.off':'Customer switched their assistant off','kill_switch.customer.on':'Customer switched their assistant on',
 'plan.assign':'Plan assigned','plan.update':'Plan changed','plan.restated':'Plan changed with closed months restated','plan.change_applied':'Scheduled plan change applied','billing.alerts':'Usage alerts changed',
 'plan_catalogue.create':'Plan added to the catalogue','plan_catalogue.update':'Catalogue plan changed','plan_catalogue.cap':'Conversation cap changed',
 'care.settings_changed':'Health and alert settings changed','onboarding.item_added':'Onboarding checklist item added','onboarding.item_changed':'Onboarding checklist item changed','onboarding.owner_changed':'Onboarding owner changed',
 'commerce.settings_saved':'Shop and payments settings saved','commerce.shopify_connected':'Shopify connected','commerce.stripe_connected':'Stripe connected','commerce.exception_resolved':'Order exception resolved','commerce.reconciliation_run':'Order reconciliation run',
 'detent_actions.set_policy':'Detent Actions policy changed','proactive_message.create':'Proactive message added','proactive_message.update':'Proactive message changed','proactive_message.delete':'Proactive message removed',
 'provider_rate.create':'Provider rate added','provider_rate.update':'Provider rate changed','provider_rate.delete':'Provider rate removed','provider_costs.import':'Provider costs imported',
 'logo.upload':'Logo uploaded','logo.remove':'Logo removed','workspace.openai_project':'OpenAI project changed',
 // 09/12/2026: the business deleted one conversation on its Conversations page (functions/manageConversations).
 'conversation.deleted':'Conversation deleted by the business',
};
// A readable name for any action, including one recorded by a stream that has not added a label yet.
export function auditLabel(action:string){
 if(AUDIT_ACTION_LABELS[action])return AUDIT_ACTION_LABELS[action];
 const text=String(action||'').replace(/[._]+/g,' ').trim();return text?text[0].toUpperCase()+text.slice(1):'Staff action';
}
