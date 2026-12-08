// One tenant-scoped view of lead types; original requests retain their own workflows.
export const LEAD_STATUSES=['New','Qualifying','Qualified','Pending','Scheduled','Contacted','Needs follow-up','Completed','Converted','Closed','Cancelled','No show'];
// v0.7 handover review H2: an appointment request is listed as an Appointment (it was listed as an Enquiry). RC2.1: a
// visitor who chose A callback in the request form is listed as a Callback (the form's source is 'enquiry').
export function leadType(row:any){return row.appointment_request===true?'Appointment':row.request_type==='callback'?'Callback':row.request_type==='enquiry'||row.source==='enquiry'?'Enquiry':'Callback';}
export function leadStatus(row:any){if(row.stage==='converted')return 'Converted';if(row.stage==='closed'||row.status==='closed')return 'Closed';const callback={confirmed:'Scheduled',cancelled:'Cancelled',completed:'Completed',no_show:'No show',pending:'Pending'}[row.callback_state];if(callback)return callback;
 // v0.7 QA D6: an appointment request still waiting for the team to confirm a time is Pending (in To follow up), not Qualified.
 if(row.appointment_request===true&&row.status!=='contacted')return 'Pending';if(row.stage==='follow_up')return 'Needs follow-up';if(row.status==='contacted')return 'Contacted';return {qualified:'Qualified',qualifying:'Qualifying'}[row.stage]||'New';}
// v0.7 QA D6: a booking's appointment type, so the Request column is never blank for an appointment.
// The default service label of a plain callback is not a type.
export const appointmentTypeOf=(row:any)=>{const v=row?.answers?.appointment_type??row?.appointment_type??(row?.service_label&&row.service_label!=='specialist callback'?row.service_label:'');return (typeof v==='string'?v:Array.isArray(v)?v.join(', '):'').trim().slice(0,80);};
// v0.7 handover M6: the urgency saved with the handover ("Urgent: wedding on 18/01/2027", "Urgent: callback today"), shown
// and sorted first in Leads while it still applies: until the wedding date or the end of that day (UK time), and not
// once the lead is closed. Safeguarding handovers are never marked urgent (handover.ts urgency).
const DONE=['Closed','Cancelled','Completed','Converted','No show'];
export function activeUrgency(urgent:any,status:string,now=new Date()){
 if(!urgent?.text||DONE.includes(status))return '';
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
 return urgent.until&&String(urgent.until)<today?'':String(urgent.text).slice(0,80);
}
// Leads, Add lead (shared/manual-lead.ts): a request the business added by hand is a CallbackRequest with source 'manual';
// an enquiry added that way is listed as an Enquiry, and a time the visitor asked for is a requested time (no booking).
export function normaliseLead(row:any,source:string){return {id:source+':'+row.id,requestId:row.id,source,type:source==='callback'?(row.appointment_kind==='appointment'?'Appointment':row.request_type==='enquiry'?'Enquiry':'Callback'):leadType(row),status:source==='callback'?row.status||'New':leadStatus(row),name:row.name||'',email:row.email||'',phone:row.phone||'',teamHandover:row.team_handover||null,ownerName:row.owner_host_name||'',company:row.company||'',summary:row.need||row.product||row.details||appointmentTypeOf(row)||'',appointmentType:appointmentTypeOf(row),preferredTime:row.preferred_time||'',requestedTime:row.requested_start||'',addedBy:row.source==='manual'?row.added_by||'your team':'',start:row.start||'',timezone:row.timezone||'',urgent:activeUrgency(row.handover?.urgent,source==='callback'?row.status||'New':leadStatus(row)),handover:row.handover?{state:row.handover.email?.state||'queued',brief:!!row.handover.brief,safeguarding:!!row.handover.safeguarding}:null,createdAt:row.created_date||'',updatedAt:row.last_activity_at||row.updated_date||row.created_date||''};}

export function combineLeads(callbacks:any[],leads:any[]){const linked=new Map();for(const row of callbacks)if(row.lead_id&&!linked.has(row.lead_id))linked.set(row.lead_id,row);const ids=new Set(leads.map(row=>row.id));return [...callbacks.filter(row=>!row.lead_id||!ids.has(row.lead_id)).map(row=>normaliseLead(row,'callback')),...leads.map(row=>{const lead=normaliseLead(row,'enquiry'),booking=linked.get(row.id);return booking?{...lead,start:booking.start||'',timezone:booking.timezone||lead.timezone,status:booking.status||lead.status}:lead;})];}
// v0.7 handover: a visitor who asked for a person when nobody was free (LiveHandover, handover_kind 'person').
export function personHandoverLead(row:any){return {id:'handover:'+row.id,requestId:row.id,source:'handover',type:'Handover',status:row.handover?.email?.state==='covered'?'Closed':'New',name:'',email:'',phone:'',teamHandover:null,ownerName:'',company:'',summary:row.handover?.email?.state==='covered'?'Asked for a person, then left a request':'Asked to speak to a person',preferredTime:'',start:'',timezone:'',urgent:activeUrgency(row.handover?.urgent,row.handover?.email?.state==='covered'?'Closed':'New'),handover:row.handover?{state:row.handover.email?.state||'queued',brief:!!row.handover.brief,safeguarding:!!row.handover.safeguarding}:{state:'queued',brief:false,safeguarding:false},createdAt:row.created_date||'',updatedAt:row.updated_date||row.created_date||''};}
