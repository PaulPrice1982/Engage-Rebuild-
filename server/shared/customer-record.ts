// v0.7 staff console: the customer's company record (CustomerProfile), staff notes and the customer timeline.
// Staff only. A customer without a saved record is shown one prefilled from its workspace (business name, contact
// email, phone, address, website and sector) until staff save it.
import {storedStaffRole} from './staff-governance.ts';

export const LIFECYCLE_STAGES=['onboarding','live','at_risk','churned'] as const;
export const LIFECYCLE_LABELS:Record<string,string>={onboarding:'Onboarding',live:'Live',at_risk:'At risk',churned:'Churned'};
export const REGIONS=['UK','EU','US_CA','APAC'] as const;
export const REGION_LABELS:Record<string,string>={UK:'UK',EU:'EU',US_CA:'US/CA',APAC:'APAC'};
export const COMPANY_SIZES=['1-9','10-49','50-249','250-999','1000+'] as const;
const ADDRESS_KEYS=['line1','line2','city','postcode','country'] as const;
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const text=(value:any,max:number)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];

export class RecordError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;this.name='RecordError';}}

// Lifecycle stage suggested by the workspace while staff have not set one.
export function derivedLifecycle(workspace:any){
 const state=workspace?.customer_state||'active';
 if(['archived','deleted'].includes(state))return 'churned';
 if(state==='suspended')return 'at_risk';
 if(workspace?.onboarding?.status==='draft')return 'onboarding';
 return workspace?.status==='active'?'live':'onboarding';
}
const blankAddress=()=>({line1:'',line2:'',city:'',postcode:'',country:''});
export function prefillProfile(workspace:any){
 return {workspace_id:workspace.id,legal_name:text(workspace.business_name,160),trading_name:text(workspace.business_name,160),company_number:'',vat_number:'',
  registered_address:{...blankAddress(),line1:text(workspace.business_address,120)},billing_address:blankAddress(),
  billing_contact:{name:text(workspace.primary_contact_name,120),email:text(workspace.contact_email||workspace.owner_email,254).toLowerCase(),phone:text(workspace.contact_phone,30)},
  website:text(workspace.website_url,300),sector:text(workspace.sector,80),company_size:'',account_manager:'',tags:[],
  lifecycle_stage:derivedLifecycle(workspace),lifecycle_history:[],region:'',revision:0};
}
export function viewProfile(workspace:any,saved:any){
 const base=prefillProfile(workspace);
 if(!saved)return {...base,saved:false};
 const out:any={...base,saved:true,id:saved.id,updated_date:saved.updated_date||'',updated_by:saved.updated_by||''};
 for(const key of Object.keys(base))if(saved[key]!==undefined&&saved[key]!==null)out[key]=saved[key];
 out.registered_address={...blankAddress(),...(saved.registered_address||{})};out.billing_address={...blankAddress(),...(saved.billing_address||{})};
 out.billing_contact={name:'',email:'',phone:'',...(saved.billing_contact||{})};out.tags=Array.isArray(saved.tags)?saved.tags:[];
 out.lifecycle_history=Array.isArray(saved.lifecycle_history)?saved.lifecycle_history:[];out.revision=Number(saved.revision)||0;
 return out;
}

function address(raw:any,label:string){
 const out:any={};for(const key of ADDRESS_KEYS)out[key]=text(raw?.[key],key==='postcode'?16:120);
 if(out.postcode&&!/^[A-Za-z0-9 -]{2,16}$/.test(out.postcode))throw new RecordError('Check the '+label+' postcode.');
 if(out.postcode)out.postcode=out.postcode.toUpperCase();
 return out;
}
export function normaliseTags(value:any){
 const items=(Array.isArray(value)?value:String(value||'').split(',')).map((tag:any)=>text(tag,40)).filter(Boolean);
 const seen=new Set<string>(),out:string[]=[];
 for(const tag of items){const key=tag.toLowerCase();if(!seen.has(key)){seen.add(key);out.push(tag);}}
 if(out.length>20)throw new RecordError('Use up to 20 tags.');
 return out;
}
// Validates the editable company fields. staffEmails is the set of Detent staff an account manager may be.
export function profileInput(raw:any,staffEmails:Set<string>){
 const v=raw||{},out:any={};
 out.legal_name=text(v.legal_name,160);out.trading_name=text(v.trading_name,160);
 if(!out.legal_name&&!out.trading_name)throw new RecordError('Enter the legal name or the trading name.');
 out.company_number=text(v.company_number,20).toUpperCase().replace(/\s+/g,'');
 if(out.company_number&&!/^[A-Z0-9-]{2,20}$/.test(out.company_number))throw new RecordError('Use letters and numbers only for the company number.');
 out.vat_number=text(v.vat_number,20).toUpperCase().replace(/\s+/g,'');
 if(out.vat_number&&!/^[A-Z]{0,2}[A-Z0-9]{2,16}$/.test(out.vat_number))throw new RecordError('Use letters and numbers only for the VAT number.');
 out.registered_address=address(v.registered_address,'registered address');out.billing_address=address(v.billing_address,'billing address');
 const contact=v.billing_contact||{};
 out.billing_contact={name:text(contact.name,120),email:text(contact.email,254).toLowerCase(),phone:text(contact.phone,30)};
 if(out.billing_contact.email&&!EMAIL.test(out.billing_contact.email))throw new RecordError('Enter a valid billing contact email.');
 if(out.billing_contact.phone&&!/^[+0-9 ()-]{6,30}$/.test(out.billing_contact.phone))throw new RecordError('Enter a valid billing contact phone number.');
 let website=text(v.website,300);
 if(website){if(!/^https?:\/\//i.test(website))website='https://'+website;try{const url=new URL(website);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!url.hostname.includes('.'))throw Error();website=url.origin+(url.pathname==='/'?'':url.pathname);}catch{throw new RecordError('Enter a valid website address.');}}
 out.website=website;out.sector=text(v.sector,80);
 out.company_size=text(v.company_size,10);if(out.company_size&&!(COMPANY_SIZES as readonly string[]).includes(out.company_size))throw new RecordError('Choose a company size band.');
 out.account_manager=text(v.account_manager,254).toLowerCase();
 if(out.account_manager&&!staffEmails.has(out.account_manager))throw new RecordError('Choose an account manager from Detent staff.');
 out.tags=normaliseTags(v.tags);
 out.lifecycle_stage=text(v.lifecycle_stage,20);if(!(LIFECYCLE_STAGES as readonly string[]).includes(out.lifecycle_stage))throw new RecordError('Choose a lifecycle stage.');
 out.region=text(v.region,10);if(out.region&&!(REGIONS as readonly string[]).includes(out.region))throw new RecordError('Choose a region.');
 return out;
}

// Detent staff who can be an account manager: active issued super admins and staff accounts.
export async function staffDirectory(service:any){
 const now=Date.now(),out=new Map<string,{email:string,name:string,staff_role:string}>();
 const credentials=rows(await Promise.resolve(service.entities.AdminCredential?.filter?.({scope:'detent_admin'},'-created_date',200)).catch(()=>[])||[]);
 for(const row of credentials)if(row.revoked===false&&Date.parse(row.expires_at)>now)out.set(String(row.email).toLowerCase(),{email:String(row.email).toLowerCase(),name:row.full_name||row.email,staff_role:storedStaffRole(row.staff_role,row.email)});
 const accounts=rows(await Promise.resolve(service.entities.AuthAccount?.filter?.({role:'admin'},undefined,200)).catch(()=>[])||[]);
 for(const row of accounts)if(!row.disabled&&row.email)out.set(String(row.email).toLowerCase(),{email:String(row.email).toLowerCase(),name:row.full_name||row.email,staff_role:storedStaffRole(row.staff_role,row.email)});
 return [...out.values()].sort((a,b)=>a.email.localeCompare(b.email));
}

// Newest first: staff notes, staff audit events (note events are shown as the notes themselves) and lifecycle events
// from the workspace and the record's stage history. Older suspensions and archives that predate the audit log come
// from the workspace's own timestamps.
export function buildTimeline(workspace:any,profile:any,notes:any[],events:any[],labels:Record<string,string>={}){
 const items:any[]=[];
 for(const note of notes)items.push({id:'note:'+note.id,kind:'note',at:note.created_date,actor:note.author,title:note.pinned?'Pinned note':'Staff note',body:note.body,pinned:!!note.pinned,edited_at:note.edited_at||''});
 const audited=new Map<string,string[]>();
 for(const event of events){
  if(String(event.action).startsWith('customer.note_'))continue;
  items.push({id:'audit:'+event.id,kind:'audit',at:event.at||event.created_date,actor:event.actor,title:labels[event.action]||String(event.action||'').replace(/[._]+/g,' ').replace(/^./,(c:string)=>c.toUpperCase()),body:event.reason||'',action:event.action});
  (audited.get(event.action)||audited.set(event.action,[]).get(event.action)!).push(event.at||event.created_date);
 }
 const near=(action:string,at:string)=>(audited.get(action)||[]).some(stamp=>Math.abs(Date.parse(stamp)-Date.parse(at))<120_000);
 const lifecycle=(id:string,at:any,title:string,actor='',body='')=>{if(at&&Number.isFinite(Date.parse(at)))items.push({id:'life:'+id,kind:'lifecycle',at,actor,title,body});};
 lifecycle('created',workspace.created_date,'Customer created');
 if(workspace.onboarding?.status==='complete')lifecycle('onboarded',workspace.onboarding.completed_at||workspace.onboarding.updated_at,'Onboarding completed');
 if(workspace.suspended_at&&!near('customer.suspended',workspace.suspended_at))lifecycle('suspended',workspace.suspended_at,'Customer suspended',workspace.suspended_by||'',workspace.suspended_reason||'');
 if(workspace.archived_at&&!near('customer.archived',workspace.archived_at))lifecycle('archived',workspace.archived_at,'Customer archived',workspace.archived_by||'');
 if(workspace.restored_at&&!near('customer.restored',workspace.restored_at))lifecycle('restored',workspace.restored_at,'Customer restored',workspace.restored_by||'');
 for(const [index,change] of (profile?.lifecycle_history||[]).entries())lifecycle('stage-'+index,change.at,'Lifecycle stage: '+(LIFECYCLE_LABELS[change.from]||'not set')+' to '+(LIFECYCLE_LABELS[change.to]||change.to),change.by||'',change.reason||'');
 // Equal times keep the order given (staff audit events arrive newest first in chain order, see auditOrder), not a
 // random id order.
 return items.map((item,index)=>({item,index})).filter(({item})=>Number.isFinite(Date.parse(item.at))).sort((a,b)=>Date.parse(b.item.at)-Date.parse(a.item.at)||(a.item.kind==='audit'&&b.item.kind==='audit'?a.index-b.index:String(b.item.id).localeCompare(String(a.item.id)))).map(({item})=>item);
}

// One row per customer for the Customers list: lifecycle, account manager, tags and region (saved or prefilled).
export function customerSummary(workspace:any,saved:any){
 const view=viewProfile(workspace,saved);
 return {workspace_id:workspace.id,lifecycle_stage:view.lifecycle_stage,account_manager:view.account_manager,tags:view.tags,region:view.region,trading_name:view.trading_name,legal_name:view.legal_name,saved:view.saved};
}
