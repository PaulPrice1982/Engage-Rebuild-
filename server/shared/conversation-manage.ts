// Command Centre > Conversations (product owner, 09/12/2026: "Conversations has no search or delete, and shows at most
// 50"). Three things the business owner can now do, all inside one workspace and its normal history window:
//
//  listConversations    50 a page, newest activity first, with a key cursor (last updated_date and id), so every
//                       conversation inside the retention window can be reached with Load more.
//  searchConversations  case-insensitive search of the visitor's details where they are stored (leads, bookings and
//                       contacts linked to the conversation), the conversation's topics, first message and page, and
//                       message text. Every scan is bounded (see the caps below) and every row read is checked against
//                       the workspace again, so another customer's rows are never returned.
//  deleteConversation   the business deletes one conversation early. It follows the same rule as normal retention
//                       (shared/retention.ts), which already anonymises a conversation when its history window ends:
//                       the readable transcript goes, a minimal counts-only record stays for billing and reporting, and
//                       leads, bookings and callbacks made from it stay as separate business records. On top of what
//                       retention removes, it also removes what one person's erasure (shared/subject-request.ts) removes
//                       for a conversation and that is not a business record: encrypted archive copies, Detent Action
//                       runs, live handovers, content sends and shop baskets (DELETED_WITH_CONVERSATION), visitor
//                       questions quoted as learning evidence, the handover brief (written from the transcript) on the
//                       kept lead and callback request, and the browser key on that visitor's pipeline opens.
//                       Kept: the staff audit log (hash chained), the conversation's redacted complaint audit events
//                       (REG-06), usage records, shop orders, leads with their contact details and answers, lead
//                       answers, bookings, callback requests and contacts. Billing is unchanged: the counts-only record
//                       keeps each billable reply's time (billable_reply_at). Refused while the account is on a legal
//                       hold. Details already carried into a later conversation by returning-visitor memory stay there.
//
// Nothing here logs a visitor's details or message text.
import {allRows,DAY_MS} from './daily-maintenance.ts';
import {billableReplyTimes} from './billing.ts';
import {topicsSummary} from './conversation-threads.ts';

const list=(value:any)=>Array.isArray(value)?value:value?.items||[];
export const PAGE_SIZE=50;
// Search bounds: at most this many conversations, linked business records and matching messages are read per search.
export const SEARCH_LIMITS={conversations:2000,records:2000,messages:500,batch:500,inBatch:400};
export const QUERY_MIN=2,QUERY_MAX=100;

// The normal history window, 1 to 30 days (the same clamp as getWorkspaceData and shared/retention.ts).
export const retentionDays=(workspace:any)=>Math.min(30,Math.max(1,Number(workspace?.conversation_retention_days)||30));
export const retentionCutoff=(workspace:any,now=new Date())=>new Date(now.getTime()-retentionDays(workspace)*DAY_MS).toISOString();

// The record normal retention leaves when a conversation's history window ends (shared/retention.ts uses this too):
// counts only, no transcript, browser identifier, page or session fields. Review finding 9: billable_reply_count is
// what billing counted; test_harness and voice_used are kept so a later recalculation neither bills a test
// conversation nor reads a voice conversation as text.
export function anonymisedConversation(current:any,messages:any[],usage:any[],now=new Date()){
 const visitors=messages.filter(row=>row.role==='visitor'),answers=messages.filter(row=>row.role==='agent'&&!row.clarification);
 // billable_reply_at: the time of each billable reply (timestamps only), so billing after the messages go is unchanged.
 const billed=billableReplyTimes(current,messages,usage);
 return {workspace_id:current.workspace_id,anonymised:true,last_activity_at:current.updated_date,message_count:messages.length,visitor_message_count:visitors.length,
  agent_reply_count:answers.length,billable_reply_count:billed.length,billable_reply_at:billed,...(current.test_harness===true?{test_harness:true}:{}),
  ...(current.voice_used===true?{voice_used:true}:{}),grounded_answer_count:answers.filter(row=>row.grounded===true).length,engaged:visitors.length>=2,expires_at:now.toISOString()};
}

// What the screen gets for one conversation (unchanged from the original list, plus the topics line).
const shape=(row:any)=>({...row,topics:topicsSummary(row)});

// The list cursor is the last row's updated_date and id, so a conversation deleted on an earlier page never makes the
// next page skip one. It is opaque to the screen.
export function listCursor(row:any){return Buffer.from(JSON.stringify({u:String(row.updated_date||''),i:String(row.id||'')})).toString('base64url');}
export function readListCursor(value:any):{u:string,i:string}|null|'invalid'{
 if(value===undefined||value===null||value==='')return null;
 try{
  const parsed=JSON.parse(Buffer.from(String(value).slice(0,400),'base64url').toString('utf8'));
  const u=String(parsed?.u||''),i=String(parsed?.i||'');
  if(!u||u.length>40||!Number.isFinite(Date.parse(u))||!i||i.length>64)return 'invalid';
  return {u,i};
 }catch{return 'invalid';}
}

export async function listConversations(service:any,workspace:any,{cursor=null,now=new Date()}:{cursor?:{u:string,i:string}|null,now?:Date}={}){
 const e=service.entities,ws=String(workspace.id),since=retentionCutoff(workspace,now);
 const base={workspace_id:ws,anonymised:{$ne:true}};
 let rows:any[]=[];
 if(!cursor)rows=list(await e.Conversation.filter({...base,updated_date:{$gte:since}},'-updated_date,-id',PAGE_SIZE+1));
 else if(cursor.u>=since){
  // Rows with the same last activity as the cursor row come first (lower id), then older rows.
  const ties=list(await e.Conversation.filter({...base,updated_date:cursor.u,id:{$lt:cursor.i}},'-id',PAGE_SIZE+1));
  const older=ties.length>PAGE_SIZE?[]:list(await e.Conversation.filter({...base,updated_date:{$gte:since,$lt:cursor.u}},'-updated_date,-id',PAGE_SIZE+1-ties.length));
  rows=[...ties,...older];
 }
 rows=rows.filter(row=>row?.workspace_id===ws&&row.anonymised!==true&&String(row.updated_date||'')>=since);
 const page=rows.slice(0,PAGE_SIZE);
 return {items:page.map(shape),nextCursor:rows.length>PAGE_SIZE&&page.length?listCursor(page[page.length-1]):null};
}

// ---------- search ----------
export function searchTerm(value:any):{error:string}|{term:string}{
 const term=String(value??'').replace(/\s+/g,' ').trim();
 if(term.length<QUERY_MIN)return {error:'Type at least 2 characters to search.'};
 if(term.length>QUERY_MAX)return {error:'Search for 100 characters or fewer.'};
 return {term};
}
const escapeSearch=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
// Phone numbers are stored as typed: compare digits only, with +44 and 0044 read as the national 0 (as subject-request.ts).
function digitsOf(value:any){
 let digits=String(value||'').replace(/\D+/g,'');
 if(digits.startsWith('0044'))digits='0'+digits.slice(4);
 else if(digits.startsWith('44')&&digits.length===12)digits='0'+digits.slice(2);
 return digits;
}
export const MATCH_LABELS:Record<string,string>={visitor:'Visitor details',topic:'Topics or first message',message:'Message text'};

// Search results are ranked newest activity first (updated_date, then id, both descending). The next page starts after
// the last row shown, by that key, so a conversation deleted from an earlier page never makes the next page skip one
// (an offset would). The same key format as the list cursor.
export const searchCursor=listCursor;
export const readSearchCursor=readListCursor;
const newestFirst=(a:any,b:any)=>{const au=String(a.updated_date||''),bu=String(b.updated_date||'');if(au!==bu)return au<bu?1:-1;const ai=String(a.id),bi=String(b.id);return ai===bi?0:ai<bi?1:-1;};
const after=(row:any,cursor:{u:string,i:string})=>{const u=String(row.updated_date||'');return u<cursor.u||(u===cursor.u&&String(row.id)<cursor.i);};

async function bounded(entity:any,query:any,sort:string,cap:number){
 const out:any[]=[];let capped=false;
 for(let skip=0;skip<cap;skip+=SEARCH_LIMITS.batch){
  const batch=list(await entity.filter(query,sort,SEARCH_LIMITS.batch,skip));
  out.push(...batch);
  if(batch.length<SEARCH_LIMITS.batch)return {rows:out,capped};
  if(skip+SEARCH_LIMITS.batch>=cap)capped=true;
 }
 return {rows:out,capped};
}

export async function searchConversations(service:any,workspace:any,term:string,{cursor=null,now=new Date()}:{cursor?:{u:string,i:string}|null,now?:Date}={}){
 const e=service.entities,ws=String(workspace.id),since=retentionCutoff(workspace,now),needle=term.toLowerCase();
 const digits=/^[\d\s()+.-]+$/.test(term)?digitsOf(term):'';
 const has=(value:any)=>!!value&&String(value).toLowerCase().includes(needle);
 const phone=(value:any)=>digits.length>=5&&digitsOf(value).includes(digits);
 let limited=false;
 // 1. The conversations that can be returned: this workspace, not anonymised, inside the history window.
 const scanned=await bounded(e.Conversation,{workspace_id:ws,anonymised:{$ne:true},updated_date:{$gte:since}},'-updated_date,-id',SEARCH_LIMITS.conversations);
 limited||=scanned.capped;
 const candidates=new Map<string,any>();
 for(const row of scanned.rows)if(row?.workspace_id===ws&&row.anonymised!==true&&String(row.updated_date||'')>=since)candidates.set(String(row.id),row);
 const found=new Map<string,Set<string>>();
 const add=(id:any,how:string)=>{const key=String(id||'');if(!key||!candidates.has(key))return;(found.get(key)||found.set(key,new Set()).get(key)!).add(how);};
 // 2. Topics, first message and page address.
 for(const row of candidates.values())if(has(row.preview)||has(topicsSummary(row))||has(row.page_url))add(row.id,'topic');
 // 3. The visitor's details, where they are stored: leads, bookings, and contacts with their callback requests.
 const byLead=new Map<string,string[]>();
 for(const row of candidates.values())if(row.lead_id)(byLead.get(String(row.lead_id))||byLead.set(String(row.lead_id),[]).get(String(row.lead_id))!).push(String(row.id));
 const linked=(record:any)=>{
  add(record.conversation_id,'visitor');
  for(const id of Array.isArray(record.conversation_ids)?record.conversation_ids:[])add(id,'visitor');
  for(const id of byLead.get(String(record.lead_id||record.__lead||''))||[])add(id,'visitor');
 };
 const leads=await bounded(e.LeadRequest,{workspace_id:ws},'-updated_date',SEARCH_LIMITS.records);limited||=leads.capped;
 for(const lead of leads.rows)if(lead?.workspace_id===ws&&(has(lead.name)||has(lead.email)||has(lead.company)||phone(lead.phone)))linked({...lead,__lead:lead.id});
 const bookings=await bounded(e.Booking,{workspace_id:ws},'-updated_date',SEARCH_LIMITS.records);limited||=bookings.capped;
 for(const booking of bookings.rows)if(booking?.workspace_id===ws&&(has(booking.visitor_name)||has(booking.visitor_email)||phone(booking.visitor_phone)))linked(booking);
 const contacts=await bounded(e.Contact,{workspace_id:ws},'-updated_date',SEARCH_LIMITS.records);limited||=contacts.capped;
 const contactIds=contacts.rows.filter(row=>row?.workspace_id===ws&&(has(row.name)||has(row.email)||phone(row.phone))).map(row=>String(row.id));
 for(let i=0;i<contactIds.length;i+=SEARCH_LIMITS.inBatch){
  const callbacks=list(await e.CallbackRequest.filter({workspace_id:ws,contact_id:{$in:contactIds.slice(i,i+SEARCH_LIMITS.inBatch)}},'-created_date',SEARCH_LIMITS.batch));
  for(const callback of callbacks)if(callback?.workspace_id===ws)add(callback.conversation_id,'visitor');
 }
 // 4. Message text: one indexed, case-insensitive query in this workspace, newest first, then checked again here.
 const messages=list(await e.Message.filter({workspace_id:ws,content:{$regex:escapeSearch(term)}},'-created_date',SEARCH_LIMITS.messages));
 if(messages.length>=SEARCH_LIMITS.messages)limited=true;
 for(const row of messages)if(row?.workspace_id===ws&&has(row.content))add(row.conversation_id,'message');
 // Newest activity first, the same order as the list; the page starts after the cursor row.
 const matches=[...candidates.values()].filter(row=>found.has(String(row.id))).sort(newestFirst);
 const rest=cursor?matches.filter(row=>after(row,cursor)):matches;
 const page=rest.slice(0,PAGE_SIZE);
 return {items:page.map(row=>({...shape(row),matched:[...found.get(String(row.id))!].sort().map(key=>MATCH_LABELS[key])})),
  total:matches.length,nextCursor:rest.length>PAGE_SIZE?searchCursor(page[page.length-1]):null,limited};
}

// ---------- delete ----------
const sameText=(value:any)=>String(value??'').replace(/\s+/g,' ').trim().toLowerCase();
// shared/learning.ts quotes a visitor question whitespace-collapsed and cut to 240 characters, so both forms are matched.
export const EVIDENCE_LIMIT=240;
export function quoteKeys(content:any){
 const collapsed=String(content??'').replace(/\s+/g,' ').trim();
 return collapsed?[collapsed.toLowerCase(),collapsed.slice(0,EVIDENCE_LIMIT).toLowerCase()]:[];
}
// Records linked to the conversation that hold its content and are not business records: deleted, by workspace_id and
// conversation_id, as subject-request.ts does for a person's conversations.
export const DELETED_WITH_CONVERSATION=['ConversationArchive','DetentActionRun','LiveHandover','ContentSend','CommerceBasket'] as const;

export async function deleteConversation(service:any,workspace:any,conversationId:string,{now=new Date()}:{now?:Date}={}){
 const e=service.entities,ws=String(workspace.id);
 const current=await e.Conversation.get(String(conversationId||'')).catch(()=>null);
 if(!current||current.workspace_id!==ws||current.anonymised===true)return {status:'not_found' as const};
 if(workspace.legal_hold===true)return {status:'legal_hold' as const};
 const mine=(row:any)=>row?.workspace_id===ws;
 const byConversation={workspace_id:ws,conversation_id:current.id};
 const messages=(await allRows(e.Message,byConversation)).filter(mine);
 const usage=e.AgentUsage?.filter?(await allRows(e.AgentUsage,byConversation).catch(()=>[])).filter(mine):[];
 const removed:Record<string,number>={messages:messages.length};
 for(const name of DELETED_WITH_CONVERSATION){
  let n=0;
  if(e[name]?.filter)for(const row of (await allRows(e[name],byConversation)).filter(mine)){await e[name].delete(row.id);n++;}
  removed[name]=n;
 }
 // Learning suggestions quote visitor questions as evidence (without a conversation link): remove any quote that is
 // one of this conversation's visitor messages, in full or as learning.ts cut it. The suggestion itself stays.
 const asked=new Set(messages.filter(row=>row.role==='visitor').flatMap(row=>quoteKeys(row.content)));
 let evidence=0;
 if(asked.size&&e.LearningInsight?.filter){
  for(const insight of list(await e.LearningInsight.filter({workspace_id:ws},'-created_date',200))){
   if(!mine(insight)||!Array.isArray(insight.evidence))continue;
   const keep=insight.evidence.filter((item:any)=>!asked.has(sameText(item)));
   if(keep.length!==insight.evidence.length){evidence+=insight.evidence.length-keep.length;await e.LearningInsight.update(insight.id,{evidence:keep});}
  }
 }
 removed.learning_quotes=evidence;
 // Pipeline opens keep their day and page for the funnel counts, without the browser key that ties them to the visitor.
 let pipeline=0;
 if(current.visitor_id&&e.PipelineEvent?.filter){
  for(const row of (await allRows(e.PipelineEvent,{workspace_id:ws,visitor_key:String(current.visitor_id)})).filter(mine)){await e.PipelineEvent.update(row.id,{visitor_key:''});pipeline++;}
 }
 removed.pipeline_visitor_keys=pipeline;
 // Kept business records: the lead, callback request and booking made from the conversation, with their contact
 // details and structured answers. The handover brief and its earlier versions are written from the transcript, so
 // they are cleared on the kept lead and callback request.
 const leads=new Map<string,any>();
 for(const row of list(await e.LeadRequest.filter(byConversation,'id',500)))if(mine(row))leads.set(String(row.id),row);
 if(current.lead_id){const row=await e.LeadRequest.get(String(current.lead_id)).catch(()=>null);if(mine(row))leads.set(String(row.id),row);}
 const callbacks=list(await e.CallbackRequest.filter(byConversation,'id',500)).filter(mine);
 let briefs=0;
 for(const [name,rows] of [['LeadRequest',[...leads.values()]],['CallbackRequest',callbacks]] as const){
  for(const row of rows as any[]){
   const handover=row.handover&&typeof row.handover==='object'?row.handover:null;
   if(handover&&(handover.brief||(Array.isArray(handover.brief_versions)&&handover.brief_versions.length))){await e[name].update(row.id,{handover:{...handover,brief:null,brief_versions:[]}});briefs++;}
  }
 }
 removed.handover_briefs=briefs;
 const bookings=list(await e.Booking.filter(byConversation,'id',500)).filter(mine).length;
 const kept={leads:leads.size,bookings,callbacks:callbacks.length};
 // The same record normal retention leaves, marked as deleted by the business, then the transcript goes.
 await e.Conversation.replace(current.id,{...anonymisedConversation(current,messages,usage,now),deleted_by_business_at:now.toISOString()});
 await e.Message.deleteMany(byConversation);
 return {status:'deleted' as const,conversation:{id:String(current.id),created_date:String(current.created_date||''),last_activity_at:String(current.updated_date||'')},removed,kept};
}
