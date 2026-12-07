// REG-06 audit and complaints (Master Requirements v1.0). One ConversationAuditEvent row per decision the server made
// on a visitor's behalf: which policy pack and version applied, which approved sources were used, what action was taken
// or refused, why, what consent was given, when, and the outcome. Rows hold categories, identifiers and redacted text
// only. Never a credential, token, card number, prompt, model reasoning or the visitor's sensitive words.
//
// exportConversationAudit rebuilds one conversation for a complaint from those rows plus what Engage already keeps
// (messages with their source IDs, callback and lead consent records), redacted, and without hidden reasoning.
import {redactCardNumbers} from './policy-packs.ts';

export const AUDIT_KINDS=['policy','safeguarding','user_control','person_request','handoff','qualification','consent'] as const;
export type AuditInput={workspaceId:string,conversationId:string,kind:typeof AUDIT_KINDS[number],action:string,reason:string,outcome:string,
 policy?:{id:string,version:string}|null,sourceIds?:string[],consent?:Record<string,unknown>|null,actor?:string,detail?:string};

// Contact details and card numbers are masked; everything is length-limited.
export function redact(text:unknown,limit=2000){
 return redactCardNumbers(String(text??''))
  .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi,'[email removed]')
  .replace(/(?:\+44\s?|\b0)(?:\d[\s-]?){9,10}\b/g,'[phone removed]')
  .replace(/\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}\b/g,'[key removed]')
  .slice(0,limit);
}

export async function recordConversationAudit(service:any,input:AuditInput){
 if(!input.workspaceId||!input.conversationId)return null;
 return service.entities.ConversationAuditEvent.create({workspace_id:input.workspaceId,conversation_id:input.conversationId,at:new Date().toISOString(),
  kind:input.kind,action:String(input.action).slice(0,80),reason:String(input.reason).slice(0,200),outcome:String(input.outcome).slice(0,200),
  policy_id:input.policy?.id||'',policy_version:input.policy?.version||'',source_ids:(input.sourceIds||[]).map(String).slice(0,40),
  consent:input.consent||null,actor:String(input.actor||'system').slice(0,120),detail:redact(input.detail||'',400)});
}

const list=(value:any)=>Array.isArray(value)?value:value?.items||[];
// Fields that are never exported: secrets, digests, prompts, traces and model reasoning.
const MESSAGE_FIELDS=['id','role','created_date','grounded','answer_status','callback_request_id'];

export async function exportConversationAudit(service:any,workspace:any,conversationId:string){
 const conversation=await service.entities.Conversation.get(conversationId).catch(()=>null);
 if(!conversation||conversation.workspace_id!==workspace.id)return null;
 const [messages,events,callbacks,leads]=await Promise.all([
  service.entities.Message.filter({workspace_id:workspace.id,conversation_id:conversation.id},'created_date',500).then(list),
  service.entities.ConversationAuditEvent.filter({workspace_id:workspace.id,conversation_id:conversation.id},'created_date',500).then(list).catch(()=>[]),
  service.entities.CallbackRequest.filter({workspace_id:workspace.id,conversation_id:conversation.id},'created_date',20).then(list).catch(()=>[]),
  service.entities.LeadRequest.filter({workspace_id:workspace.id,conversation_id:conversation.id},'created_date',20).then(list).catch(()=>[]),
 ]);
 const timeline=messages.map((m:any)=>({...Object.fromEntries(MESSAGE_FIELDS.filter(k=>m[k]!==undefined).map(k=>[k,m[k]])),
  content:redact(m.content),source_ids:[...new Set([...(Array.isArray(m.sources)?m.sources:[]),...(Array.isArray(m.turn_trace?.evidence)?m.turn_trace.evidence:[])].map(String))].slice(0,40),
  channel:m.turn_trace?.channel||'',delivery:m.turn_trace?.delivery||''}));
 const consent=[
  ...callbacks.map((r:any)=>({record:'callback',id:r.id,consent_at:r.consent_at||'',marketing_opt_in:r.marketing_opt_in===true,status:r.status||'',reservation_state:r.reservation_state||'',qualification:r.qualification_outcome?{route:r.qualification_outcome.route,explanation:r.qualification_outcome.explanation}:null,handoff_summary:r.handoff_summary_state||''})),
  ...leads.map((r:any)=>({record:'lead',id:r.id,consent_at:r.consent_at||'',marketing_opt_in:r.marketing_opt_in===true,stage:r.stage||'',qualification:r.qualification_outcome?{route:r.qualification_outcome.route,explanation:r.qualification_outcome.explanation}:null,handoff_summary:r.handoff_summary_state||''})),
  ...(conversation.memory_consent_at?[{record:'visitor_memory',consent_at:conversation.memory_consent_at}]:[]),
 ];
 return {format:'detent-engage-conversation-audit',version:1,exported_at:new Date().toISOString(),
  conversation:{id:conversation.id,workspace_id:workspace.id,started_at:conversation.created_date,last_activity_at:conversation.updated_date,host_origin:conversation.host_origin||'',
   message_count:conversation.message_count||0,safeguarding:conversation.safeguarding?{category:conversation.safeguarding.category,at:conversation.safeguarding.at}:null,
   visitor_control:conversation.visitor_control||null,person_requested_at:conversation.person_requested_at||''},
  policy:{current:workspace.policy_pack||{id:'general',version:'1.0',status:'active'},applied:[...new Set(events.filter((e:any)=>e.policy_id).map((e:any)=>e.policy_id+'-'+e.policy_version))]},
  timeline,events:events.map((e:any)=>({at:e.at||e.created_date,kind:e.kind,action:e.action,reason:e.reason,outcome:e.outcome,policy:e.policy_id?{id:e.policy_id,version:e.policy_version}:null,source_ids:e.source_ids||[],consent:e.consent||null,actor:e.actor||'',detail:redact(e.detail||'',400)})),
  consent,
  excluded:'Session tokens, memory keys, prompts, model reasoning, test traces, callback idempotency keys and card details are never stored in or exported from this record. Email addresses and phone numbers are masked.'};
}
