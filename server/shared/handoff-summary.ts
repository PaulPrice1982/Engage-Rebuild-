// LEAD-05 handoff (Master Requirements v1.0). Once a visitor's callback or booking request is saved, the qualification
// outcome (LEAD-01/02) is stored on the request and the visitor is shown the confirmed next step for their route.
// The team's email is now the full handover (shared/handover.ts): the written brief, the prospect's contact details,
// the conversation history and a link to the record. Until 07/12/2026 this email deliberately carried only the route,
// the explanation, the known answers and the first name, with no contact details and no transcript. The product owner
// decided on 07/12/2026 that, with no CRM connection, the handover email must carry the contact details and the
// transcript so the team never has to re-qualify the visitor. Card numbers stay redacted.
// It runs after the request is saved, in the background job runner, and never delays the visitor's confirmation; it is
// sent at most once per request.
import {evaluateQualification,workspaceCriteria,ROUTES} from './qualification-criteria.ts';
import {readState} from './conversation-state.ts';
import {recordConversationAudit} from './conversation-audit.ts';
import {queueHandover} from './handover.ts';

export function handoffRecipient(workspace:any,row:any){
 const candidates=[row?.team_handover?.memberEmail,row?.owner_host,workspace?.handoff_email,workspace?.owner_email].map(v=>String(v||'').trim().toLowerCase());
 return candidates.find(v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))||'';
}
// kind: 'CallbackRequest' or 'LeadRequest'.
// Stores the qualification outcome and route on the saved request (fast; awaited so the visitor sees the next step).
export async function qualifyHandoff(service:any,{workspace,conversation,kind,row,answers={}}:{workspace:any,conversation:any,kind:'CallbackRequest'|'LeadRequest',row:any,answers?:Record<string,any>,send?:(message:any)=>Promise<any>}){
 const fresh=await service.entities[kind].get(row.id).catch(()=>row);
 if(fresh.workspace_id!==workspace.id)return null;
 const outcome:any=evaluateQualification(workspaceCriteria(workspace),{answers:{...answers,...(fresh.answers||{})},state:readState(conversation),conversation});
 // v0.7 QA D5: a booking the calendar confirmed is routed as Booked (it was "Researching", low priority, with "no
 // obligation" wording); safeguarding and urgent routes still win.
 if(kind==='CallbackRequest'&&fresh.start&&fresh.reservation_state==='reserved'&&fresh.status!=='Cancelled'&&['research','ready_buyer'].includes(outcome.route))
  Object.assign(outcome,{route:'booked',explanation:['The visitor booked a time and the calendar confirmed it.',...outcome.explanation]});
 const route=ROUTES[outcome.route]||ROUTES.research;
 const updated=await service.entities[kind].update(fresh.id,{qualification_outcome:outcome,priority:route.priority,route_next_step:route.teamAction,visitor_next_step:route.visitorStep});
 await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:'qualification',action:'route_assigned',reason:outcome.route,outcome:outcome.explanation[0],
  consent:{consent_at:fresh.consent_at||'',marketing_opt_in:fresh.marketing_opt_in===true}}).catch(()=>null);
 return {row:updated,outcome,route};
}
// Queues the handover (brief and email) for the saved request. Call without awaiting from a request handler; it never
// throws. `send` is accepted for older callers and ignored: the job runner sends with runtime/integrations.ts.
export async function sendHandoffSummary(_service:any,{workspace,kind,row}:any){
 return queueHandover({workspaceId:workspace.id,kind,id:row.id});
}
export async function completeHandoff(service:any,input:any){
 const prepared=await qualifyHandoff(service,input);if(!prepared)return null;
 return sendHandoffSummary(service,{...input,row:prepared.row,outcome:prepared.outcome});
}
