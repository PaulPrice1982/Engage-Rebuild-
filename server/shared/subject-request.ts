// RC2.1 (auditor #44): one person's subject access or erasure request, inside one customer, from the staff console.
// Platform owners only (server/functions/manageSubjectRequest). This is docs/PRIVACY-REQUESTS.md sections 2, 3, 5 and 7
// as code: the same tables, found the same way, erased in the same order (children first) in one transaction, with the
// same subject line written to privacy-subject-erasures.jsonl. The manual procedure stays as the fallback.
//
// Privacy rules for this file: the person's email address and phone number are used only to find their records. They
// are never logged, never written to the staff audit log and never put in the subject ledger (which holds a SHA-256
// digest only). Every lookup is scoped to one workspace, and every row read is checked against it again.
import {createHash} from 'node:crypto';
import {redact} from './staff-governance.ts';

const list=(value:any)=>Array.isArray(value)?value:value?.items||[];
const PAGE=1000,SCAN_CAP=200_000,IN_BATCH=400,MENTION_LIMIT=200;
const EMAIL=/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

export const normaliseEmail=(value:any)=>String(value||'').trim().toLowerCase();
// Phone numbers are stored as typed. Compare digits only, with +44 and 0044 read as the national 0.
export function phoneDigits(value:any){
 let digits=String(value||'').replace(/\D+/g,'');
 if(digits.startsWith('0044'))digits='0'+digits.slice(4);
 else if(digits.startsWith('44')&&digits.length===12)digits='0'+digits.slice(2);
 return digits;
}
// The identifiers given by the platform owner. Returns an error message for the screen, or the identifiers.
export function subjectIdentifiers(input:any):{error:string}|{email:string,phone:string,phoneDigits:string}{
 const email=normaliseEmail(input?.email),phone=String(input?.phone||'').trim().slice(0,64),digits=phoneDigits(phone);
 if(!email&&!phone)return {error:'Enter the person’s email address, phone number or both.'};
 if(email&&(email.length>254||!EMAIL.test(email)))return {error:'Enter a valid email address.'};
 if(phone&&(digits.length<7||digits.length>15))return {error:'Enter a phone number with 7 to 15 digits.'};
 return {email,phone,phoneDigits:digits};
}
const emailMatches=(value:any,email:string)=>!!email&&normaliseEmail(value)===email;
const phoneMatches=(value:any,digits:string)=>!!digits&&phoneDigits(value)===digits;
// The subject ledger's key: SHA-256 of the lower-cased email, or of the phone as given (docs/PRIVACY-REQUESTS.md step 7).
export const subjectKey=(ids:{email:string,phone:string})=>createHash('sha256').update(ids.email||ids.phone).digest('hex');
// CommerceOrder.customer_email_digest (shared/commerce/orders.ts emailDigest), repeated here so this file has no
// commerce import; tests/server/staff-billing-audit.test.ts checks the two agree.
export const orderEmailDigest=(email:string)=>createHash('sha256').update('engage-order-email|'+normaliseEmail(email)).digest('hex');
// DetentActionRun.visitor_key is a shortened digest of the browser id (shared/detent-actions.ts).
export const actionVisitorKey=(visitor:string)=>createHash('sha256').update(visitor).digest('hex').slice(0,32);

// The erasure order and action, docs/PRIVACY-REQUESTS.md section 3 rows 1 to 20 (children first). 'anonymise' keeps the
// record (for accounts or billing) with the fields named in ANONYMISE cleared.
export const SUBJECT_TABLES=[
 {entity:'Message',action:'delete',label:'Conversation messages'},
 {entity:'ConversationArchive',action:'delete',label:'Encrypted conversation archive copies'},
 {entity:'ConversationAuditEvent',action:'delete',label:'Conversation audit events'},
 {entity:'LiveHandover',action:'delete',label:'Live handovers'},
 {entity:'DetentActionRun',action:'delete',label:'Detent Action runs'},
 {entity:'ContentSend',action:'delete',label:'Content sends'},
 {entity:'PipelineEvent',action:'delete',label:'Pipeline events'},
 {entity:'CommerceBasket',action:'delete',label:'Shop baskets'},
 {entity:'CommerceOrder',action:'anonymise',label:'Shop orders (kept for accounts, customer details removed)'},
 {entity:'CommerceOrderEvent',action:'anonymise',label:'Shop order events (kept, detail removed)'},
 {entity:'LeadAnswer',action:'delete',label:'Lead answers'},
 {entity:'LeadActivity',action:'delete',label:'Lead activity'},
 {entity:'CallbackActivity',action:'delete',label:'Callback activity'},
 {entity:'Booking',action:'delete',label:'Bookings'},
 {entity:'CallbackRequest',action:'delete',label:'Callback requests'},
 {entity:'LeadRequest',action:'delete',label:'Leads'},
 {entity:'Contact',action:'delete',label:'Contacts'},
 {entity:'CommunicationLog',action:'delete',label:'Emails sent to the person'},
 {entity:'AgentUsage',action:'anonymise',label:'Usage records (kept for billing, conversation link removed)'},
 {entity:'Conversation',action:'delete',label:'Conversations'},
] as const;
export const ANONYMISE:Record<string,any>={
 CommerceOrder:{customer:{},customer_email_digest:'',conversation_id:null},
 CommerceOrderEvent:{detail:null},
 AgentUsage:{conversation_id:null},
};
// Every other table with an email, phone or visitor column, and why the action leaves it. The drift test in
// tests/server/staff-billing-audit.test.ts fails when a new table with such a column is in neither list.
const CUSTOMER_USERS='The customer’s own users and staff, not visitors: removed on the customer’s Users page (PRIVACY-REQUESTS.md section 3).';
const OWNER_EMAIL='owner_email is the customer’s workspace owner (a business contact), not the visitor.';
export const SUBJECT_NOT_ERASED:Record<string,string>={
 AdminCredential:'Detent staff sign-in credentials (Detent’s own record, not a customer’s).',
 AuthAccount:CUSTOMER_USERS,AuthChallenge:CUSTOMER_USERS+' One-time codes expire after 15 minutes.',PilotGrant:CUSTOMER_USERS,TeamPerson:CUSTOMER_USERS,TeamAvailability:CUSTOMER_USERS,Workspace:CUSTOMER_USERS,
 CalendarConnection:'The business’s own calendar account and hosts: disconnected in the customer’s Calendar settings, not erased here.',
 CalendarException:'Diary exceptions for the business’s own hosts (host_email), not visitors.',
 BDConfigVersion:'Enquiry setup: host_email and owner_email are the business’s own staff.',
 AgentGuidance:OWNER_EMAIL,BDQuestion:OWNER_EMAIL,KnowledgeChunk:OWNER_EMAIL,KnowledgeSource:OWNER_EMAIL,VoiceUsage:OWNER_EMAIL,
 LearningInsight:OWNER_EMAIL+' Its evidence is free text, searched by hand (PRIVACY-REQUESTS.md step 4).',
 DetentActionPolicy:'per_visitor_per_hour is a number (a setting), not personal data.',
 ProactiveMessage:'once_per_visitor is a setting, not personal data.',
 LiveHandoverSettings:'email_alerts is a setting, not personal data.',
};
// Kept, and why (shown on the screen and in the export).
export const SUBJECT_KEPT=[
 'Detent’s staff audit log (hash chained; it records this request with record ids and counts only).',
 'Shop orders and their events, with the customer details removed, for the business’s accounts.',
 'Usage records, with the conversation link removed, for billing. Daily usage summaries are counts only.',
 'Backups, until they expire. The subject ledger lets an erasure be repeated after a restore.',
];
// What still needs a person (docs/PRIVACY-REQUESTS.md steps 4 and 5).
export const SUBJECT_MANUAL=[
 'Cancel any future diary appointment for the person in the business’s calendar before erasing (a booking row only records it).',
 'Search learning insights, transcript imports, support requests and Detent Memory for the person’s name and details (PRIVACY-REQUESTS.md step 4).',
 'If the person is one of the customer’s own users, remove them on the customer’s Users page.',
];

async function scan(entity:any,workspaceId:string,keep:(row:any)=>boolean){
 const out:any[]=[];
 for(let skip=0;skip<SCAN_CAP;skip+=PAGE){
  const batch=list(await entity.filter({workspace_id:workspaceId},'id',PAGE,skip));
  for(const row of batch)if(row?.workspace_id===workspaceId&&keep(row))out.push(row);
  if(batch.length<PAGE)break;
 }
 return out;
}
// fold: compare case-insensitively (email columns). SQL Server's collation already matches any case; the SQLite local
// copy compares case-sensitively, so a value stored in mixed case is found there only by the scans above.
async function byField(entity:any,workspaceId:string,field:string,values:Iterable<string>,fold=false){
 const wanted=[...new Set([...values].filter(Boolean).map(String))],out=new Map<string,any>();
 const same=(value:any,part:string[])=>fold?part.includes(normaliseEmail(value)):part.includes(String(value??''));
 for(let i=0;i<wanted.length;i+=IN_BATCH){
  const part=wanted.slice(i,i+IN_BATCH);
  for(let skip=0;skip<SCAN_CAP;skip+=PAGE){
   const batch=list(await entity.filter({workspace_id:workspaceId,[field]:{$in:part}},'id',PAGE,skip));
   for(const row of batch)if(row?.workspace_id===workspaceId&&same(row[field],part))out.set(row.id,row);
   if(batch.length<PAGE)break;
  }
 }
 return [...out.values()];
}
const merge=(...groups:any[][])=>{const out=new Map<string,any>();for(const group of groups)for(const row of group)out.set(row.id,row);return [...out.values()];};
const ids=(rows:any[])=>new Set(rows.map(row=>String(row.id)));
const escapeSearch=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');

// Finds everything linked to the person in one workspace (docs/PRIVACY-REQUESTS.md step 2 and the section 3 table).
// include adds conversations that only mention the person; exclude leaves out conversations (a shared device).
export async function findSubject(service:any,workspaceId:string,subject:{email:string,phone:string,phoneDigits:string},{include=[],exclude=[]}:{include?:string[],exclude?:string[]}={}){
 const e=service.entities,ws=String(workspaceId);
 const person=(emailFields:string[],phoneFields:string[])=>(row:any)=>emailFields.some(f=>emailMatches(row[f],subject.email))||phoneFields.some(f=>phoneMatches(row[f],subject.phoneDigits));
 const leads=await scan(e.LeadRequest,ws,person(['email','email_normalized'],['phone']));
 const contacts=await scan(e.Contact,ws,person(['email'],['phone']));
 const bookingsByPerson=await scan(e.Booking,ws,person(['visitor_email'],['visitor_phone']));
 const leadIds=ids(leads),contactIds=ids(contacts);
 // Callback requests by contact, and (from RC2.1) by the email, email_normalized or phone saved on the request itself.
 const callbacksByContact=merge(await byField(e.CallbackRequest,ws,'contact_id',contactIds),await scan(e.CallbackRequest,ws,person(['email','email_normalized'],['phone'])));
 // Conversations and how each was found.
 const found=new Map<string,Set<string>>();
 const add=(id:any,how:string)=>{if(!id)return;const key=String(id);(found.get(key)||found.set(key,new Set()).get(key)!).add(how);};
 for(const lead of leads){add(lead.conversation_id,'lead');for(const id of Array.isArray(lead.conversation_ids)?lead.conversation_ids:[])add(id,'lead');}
 for(const booking of bookingsByPerson)add(booking.conversation_id,'booking');
 for(const callback of callbacksByContact)add(callback.conversation_id,'callback');
 for(const row of await byField(e.Conversation,ws,'lead_id',leadIds))add(row.id,'lead');
 let conversations=await byField(e.Conversation,ws,'id',found.keys());
 // The same browser (visitor id) as a linked conversation. Shown on the preview so the owner can leave one out.
 const browsers=new Set(conversations.map(row=>String(row.visitor_id||'')).filter(Boolean));
 for(const row of await byField(e.Conversation,ws,'visitor_id',browsers))if(!found.has(String(row.id)))add(row.id,'browser');
 // Conversations whose messages mention the email or phone: offered on the preview, included only when chosen.
 const mentions=new Set<string>();
 for(const needle of [subject.email,subject.phone].filter(Boolean)){
  const rows=list(await Promise.resolve(e.Message.filter({workspace_id:ws,content:{$regex:escapeSearch(needle)}},'-created_date',MENTION_LIMIT)).catch(()=>[]));
  for(const row of rows)if(row?.workspace_id===ws&&row.conversation_id&&String(row.content||'').toLowerCase().includes(needle.toLowerCase()))mentions.add(String(row.conversation_id));
 }
 for(const id of mentions)if(!found.has(id))add(id,'mention');
 const candidates=await byField(e.Conversation,ws,'id',found.keys());
 const excluded=new Set(exclude.map(String)),included=new Set(include.map(String));
 const selected=(row:any)=>{const how=found.get(String(row.id))||new Set();if(excluded.has(String(row.id)))return false;return how.size>1||!how.has('mention')||included.has(String(row.id));};
 conversations=candidates.filter(selected);
 const conversationIds=ids(conversations);
 const visitors=new Set(conversations.map(row=>String(row.visitor_id||row.id)));
 const callbacks=merge(callbacksByContact,await byField(e.CallbackRequest,ws,'conversation_id',conversationIds));
 const callbackIds=ids(callbacks);
 const emails=subject.email?[subject.email]:[];
 const orders=merge(await byField(e.CommerceOrder,ws,'conversation_id',conversationIds),subject.email?await byField(e.CommerceOrder,ws,'customer_email_digest',[orderEmailDigest(subject.email)]):[]);
 const rows:Record<string,any[]>={
  Message:await byField(e.Message,ws,'conversation_id',conversationIds),
  ConversationArchive:await byField(e.ConversationArchive,ws,'conversation_id',conversationIds),
  ConversationAuditEvent:await byField(e.ConversationAuditEvent,ws,'conversation_id',conversationIds),
  LiveHandover:merge(await byField(e.LiveHandover,ws,'conversation_id',conversationIds),await byField(e.LiveHandover,ws,'lead_id',leadIds)),
  DetentActionRun:merge(await byField(e.DetentActionRun,ws,'conversation_id',conversationIds),await byField(e.DetentActionRun,ws,'visitor_key',[...visitors].map(actionVisitorKey))),
  ContentSend:merge(await byField(e.ContentSend,ws,'conversation_id',conversationIds),await byField(e.ContentSend,ws,'lead_id',leadIds),
   await byField(e.ContentSend,ws,'recipient',emails,true),await byField(e.ContentSend,ws,'visitor_key',visitors)),
  PipelineEvent:await byField(e.PipelineEvent,ws,'visitor_key',visitors),
  CommerceBasket:await byField(e.CommerceBasket,ws,'conversation_id',conversationIds),
  CommerceOrder:orders,
  CommerceOrderEvent:await byField(e.CommerceOrderEvent,ws,'order_id',ids(orders)),
  LeadAnswer:merge(await byField(e.LeadAnswer,ws,'lead_id',leadIds),await byField(e.LeadAnswer,ws,'conversation_id',conversationIds)),
  LeadActivity:await byField(e.LeadActivity,ws,'lead_id',leadIds),
  CallbackActivity:await byField(e.CallbackActivity,ws,'request_id',callbackIds),
  Booking:merge(bookingsByPerson,await byField(e.Booking,ws,'lead_id',leadIds),await byField(e.Booking,ws,'conversation_id',conversationIds)),
  CallbackRequest:callbacks,
  LeadRequest:leads,
  Contact:contacts,
  CommunicationLog:await byField(e.CommunicationLog,ws,'recipient',emails,true),
  AgentUsage:await byField(e.AgentUsage,ws,'conversation_id',conversationIds),
  Conversation:conversations,
 };
 const conversationList=candidates.map(row=>({id:String(row.id),created_date:String(row.created_date||''),last_activity_at:String(row.last_activity_at||''),found_by:[...(found.get(String(row.id))||[])].sort(),selected:selected(row)}))
  .sort((a,b)=>a.created_date.localeCompare(b.created_date));
 return {workspaceId:ws,rows,conversations:conversationList};
}

export const subjectCounts=(plan:any)=>Object.fromEntries(SUBJECT_TABLES.map(t=>[t.entity,(plan.rows[t.entity]||[]).length]));
export const subjectTotal=(plan:any)=>SUBJECT_TABLES.reduce((n,t)=>n+(plan.rows[t.entity]||[]).length,0);
// What the screen shows: counts by table, the conversations and how each was found. No email, phone or message text.
export function subjectPreview(plan:any){
 const counts=subjectCounts(plan);
 return {tables:SUBJECT_TABLES.map(t=>({entity:t.entity,label:t.label,action:t.action,count:counts[t.entity]})),total:subjectTotal(plan),
  conversations:plan.conversations,kept:SUBJECT_KEPT,manual:SUBJECT_MANUAL};
}
// The subject access export: every record found, with credentials removed by the same redaction as the whole-customer
// export. The encrypted archive is counted, not exported (it is read through the archive review, which records why).
export function subjectExport(plan:any,workspace:any,subject:{email:string,phone:string},now=new Date()){
 const records:Record<string,any[]>={};
 for(const t of SUBJECT_TABLES){if(t.entity==='ConversationArchive')continue;records[t.entity]=(plan.rows[t.entity]||[]).map((row:any)=>redact(row));}
 return {kind:'engage-subject-access-export',version:1,workspace_id:String(workspace.id),business_name:String(workspace.business_name||''),generated_at:now.toISOString(),
  searched_for:{email:subject.email||null,phone:subject.phone||null},counts:subjectCounts(plan),records,
  left_out:{ConversationArchive:(plan.rows.ConversationArchive||[]).length+' encrypted archive copies. Read them through the archive review in the Command Centre, which records the purpose.'},
  kept:SUBJECT_KEPT};
}

// Erases what findSubject found, children first, inside lock (one database transaction in the API). Returns counts.
export async function eraseSubject(service:any,plan:any,lock:(key:string,work:()=>Promise<any>)=>Promise<any>,before:()=>Promise<void>=async()=>{}){
 return lock(String(plan.workspaceId),async()=>{
  await before();
  const done:Record<string,number>={};
  for(const t of SUBJECT_TABLES){
   const entity=service.entities[t.entity];let n=0;
   for(const row of plan.rows[t.entity]||[]){
    if(row?.workspace_id!==plan.workspaceId)throw new Error('A record outside this customer was found. Nothing was erased.');
    if(t.action==='delete')await entity.delete(row.id);else await entity.update(row.id,ANONYMISE[t.entity]);
    n++;
   }
   done[t.entity]=n;
  }
  return done;
 });
}
// The audit detail: record ids and counts only.
export function subjectAuditDetail(plan:any,extra:any={}){
 const counts=subjectCounts(plan);
 return {counts:Object.fromEntries(Object.entries(counts).filter(([,n])=>n>0)),total:subjectTotal(plan),
  conversation_ids:(plan.rows.Conversation||[]).map((row:any)=>row.id).slice(0,50),lead_ids:(plan.rows.LeadRequest||[]).map((row:any)=>row.id).slice(0,50),
  contact_ids:(plan.rows.Contact||[]).map((row:any)=>row.id).slice(0,50),...extra};
}
// True when free text (a reason) contains the person's email or phone, which must never reach the audit log.
export function mentionsSubject(text:any,subject:{email:string,phoneDigits:string}){
 const value=String(text||'');
 if(subject.email&&value.toLowerCase().includes(subject.email))return true;
 if(subject.phoneDigits){const digits=value.replace(/\D+/g,'');const tail=subject.phoneDigits.slice(-7);if(digits.length>=7&&(digits.includes(subject.phoneDigits)||digits.includes(tail)))return true;}
 return false;
}
export const UK_DATE=/^(0[1-9]|[12]\d|3[01])\/(0[1-9]|1[0-2])\/(20\d\d)$/;
export function validUkDate(value:any,now=new Date()){
 const m=UK_DATE.exec(String(value||'').trim());if(!m)return false;
 const date=new Date(Date.UTC(Number(m[3]),Number(m[2])-1,Number(m[1])));
 return date.getUTCDate()===Number(m[1])&&date.getTime()<=now.getTime();
}
// The subject ledger line (docs/PRIVACY-REQUESTS.md step 7). No readable identifier.
export function subjectLedgerLine({workspaceId,subject,erasedAt,requestReceived,by,checkedBy}:{workspaceId:string,subject:{email:string,phone:string},erasedAt:string,requestReceived:string,by:string,checkedBy:string}){
 return JSON.stringify({kind:'subject',workspace_id:workspaceId,subject_key:subjectKey(subject),erased_at:erasedAt,request_received:requestReceived,by,checked_by:checkedBy});
}
