// LEAD-05 handoff (Master Requirements v1.0). Once a visitor's callback or booking request is saved, the qualification
// outcome (LEAD-01/02) is stored on the request and an approved summary is emailed to the expert the team handover
// assigned (or the workspace's handoff contact, or the owner). The summary carries the route, the explanation and the
// known answers only: no contact details, no transcript and no internal notes, and a link to the request, which needs
// a signed-in workspace user to open. The visitor is shown the confirmed next step for their route.
// Runs after the request is saved and never delays the visitor's confirmation; it is sent at most once per request.
import {evaluateQualification,workspaceCriteria,ROUTES,DIMENSION_LABELS} from './qualification-criteria.ts';
import {readState} from './conversation-state.ts';
import {recordConversationAudit} from './conversation-audit.ts';
import {topicsSummary} from './conversation-threads.ts';

export function handoffRecipient(workspace:any,row:any){
 const candidates=[row?.team_handover?.memberEmail,row?.owner_host,workspace?.handoff_email,workspace?.owner_email].map(v=>String(v||'').trim().toLowerCase());
 return candidates.find(v=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))||'';
}
// v0.7 threads: `topics` lists every interest the visitor raised (conversation-threads.ts), so staff see them all.
export function handoffSummaryText(workspace:any,row:any,outcome:any,kind:string,topics=''){
 const route=ROUTES[outcome.route]||ROUTES.research;
 const known=Object.entries(outcome.dimensions||{}).filter(([,d]:any)=>d.status==='known').map(([key,d]:any)=>'- '+DIMENSION_LABELS[key as keyof typeof DIMENSION_LABELS]+': '+d.value);
 const when=row.start?new Intl.DateTimeFormat('en-GB',{timeZone:row.timezone||'Europe/London',dateStyle:'full',timeStyle:'short'}).format(new Date(row.start))+' ('+(row.timezone||'Europe/London')+')':'No time booked yet. Arrange one with the visitor.';
 const link=(process.env.PUBLIC_ORIGIN||'')+'/portal?workspace='+encodeURIComponent(workspace.id)+'&section=leads';
 return {subject:'['+route.label+'] New '+(kind==='LeadRequest'?'enquiry':row.appointment_kind==='appointment'?'appointment':'callback')+' for '+workspace.business_name+' (ref '+row.id+')',
  body:['A visitor asked to talk to the team.','','Route: '+route.label,'What to do: '+route.teamAction,'Time: '+when,'Visitor first name: '+String(row.name||'').split(/\s+/)[0],...(topics?['Interests in this conversation: '+topics]:[]),'',
   'Why this route:',...outcome.explanation.map((line:string)=>'- '+line),'',...(known.length?['What the visitor told us:',...known,'']:[]),
   'Contact details and the conversation are in Leads. Sign in to see them: '+link,'','This summary was prepared by the AI assistant from the visitor’s confirmed answers. Check the details with the visitor.'].join('\n')};
}

// kind: 'CallbackRequest' or 'LeadRequest'. send: the email sender (runtime/integrations.ts sendEmail in production).
// Stores the qualification outcome and route on the saved request (fast; awaited so the visitor sees the next step).
export async function qualifyHandoff(service:any,{workspace,conversation,kind,row,answers={}}:{workspace:any,conversation:any,kind:'CallbackRequest'|'LeadRequest',row:any,answers?:Record<string,any>,send?:(message:any)=>Promise<any>}){
 const fresh=await service.entities[kind].get(row.id).catch(()=>row);
 if(fresh.workspace_id!==workspace.id)return null;
 const outcome=evaluateQualification(workspaceCriteria(workspace),{answers:{...answers,...(fresh.answers||{})},state:readState(conversation),conversation});
 const route=ROUTES[outcome.route]||ROUTES.research;
 const updated=await service.entities[kind].update(fresh.id,{qualification_outcome:outcome,priority:route.priority,route_next_step:route.teamAction,visitor_next_step:route.visitorStep});
 await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:'qualification',action:'route_assigned',reason:outcome.route,outcome:outcome.explanation[0],
  consent:{consent_at:fresh.consent_at||'',marketing_opt_in:fresh.marketing_opt_in===true}}).catch(()=>null);
 return {row:updated,outcome,route};
}
// Sends the summary at most once. Call without awaiting from a request handler; it never throws.
export async function sendHandoffSummary(service:any,{workspace,conversation,kind,row,outcome,send}:any){
 const fresh=await service.entities[kind].get(row.id).catch(()=>row);const route=ROUTES[outcome.route]||ROUTES.research;let updated=fresh;
 if(['sent','sending'].includes(fresh.handoff_summary_state))return updated;
 const to=handoffRecipient(workspace,updated);
 if(!to)return service.entities[kind].update(fresh.id,{handoff_summary_state:'no_recipient'});
 updated=await service.entities[kind].update(fresh.id,{handoff_summary_state:'sending'});
 let sent=false;
 try{await send({to,...handoffSummaryText(workspace,updated,outcome,kind,topicsSummary(conversation))});sent=true;}catch{/* SMTP errors are never shown to a visitor or logged with content */}
 updated=await service.entities[kind].update(fresh.id,{handoff_summary_state:sent?'sent':'failed',...(sent?{handoff_summary_sent_at:new Date().toISOString(),handoff_summary_to:to}:{})});
 const action=sent?'Handoff summary sent to '+to:'Handoff summary could not be sent';
 if(kind==='CallbackRequest')await service.entities.CallbackActivity.create({workspace_id:workspace.id,request_id:fresh.id,action,actor_id:'system',detail:'Route: '+route.label}).catch(()=>null);
 else await service.entities.LeadActivity.create({workspace_id:workspace.id,owner_email:workspace.owner_email,lead_id:fresh.id,actor:'assistant',action:sent?'Handoff summary sent':'Handoff summary failed',detail:(sent?to+'. ':'')+'Route: '+route.label,at:new Date().toISOString()}).catch(()=>null);
 await recordConversationAudit(service,{workspaceId:workspace.id,conversationId:conversation.id,kind:'handoff',action:sent?'summary_sent':'summary_failed',reason:outcome.route,outcome:sent?'Expert notified; visitor shown: '+route.visitorStep:'Team must follow up from Leads.'}).catch(()=>null);
 return updated;
}
export async function completeHandoff(service:any,input:any){
 const prepared=await qualifyHandoff(service,input);if(!prepared)return null;
 return sendHandoffSummary(service,{...input,row:prepared.row,outcome:prepared.outcome});
}
