import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {leadFilters} from '../../shared/lead-workspace.ts';
import {LEAD_STATUSES,combineLeads,personHandoverLead} from '../../shared/unified-leads.ts';
import {confirmedRecipients} from '../../shared/handover.ts';
export default async function(req:Request){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});
 if(body.type&&!['all','Appointment','Callback','Enquiry','Handover'].includes(body.type))return Response.json({error:'Choose a valid lead type.'},{status:400});
 if(body.status&&!['all',...LEAD_STATUSES].includes(body.status))return Response.json({error:'Choose a valid status.'},{status:400});
 let range;try{range=leadFilters({dateFrom:body.dateFrom,dateTo:body.dateTo},[],[]);}catch(e){return Response.json({error:e.message},{status:400});}
 const query:any={workspace_id:auth.workspace.id,...range};const text=String(body.search||'').trim().slice(0,80);if(text){const escaped=text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');query.$or=['name','email','phone','details'].map(key=>({[key]:{$regex:escaped,$options:'i'}}));}
 const service=client.asServiceRole;const [callbacks,leads]=await Promise.all([service.entities.CallbackRequest.filter(query,'-created_date',1000),service.entities.LeadRequest.filter(text?{...query,$or:[...query.$or,...['company','need','product'].map(key=>({[key]:{$regex:text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'),$options:'i'}}))]}:query,'-created_date',1000)]);
 const people=text?[]:(await service.entities.LiveHandover.filter({workspace_id:auth.workspace.id,handover_kind:'person',...range},'-created_date',200)).map(personHandoverLead);
 const rows=[...combineLeads(callbacks,leads),...people].filter(row=>(!body.type||body.type==='all'||row.type===body.type)&&(!body.status||body.status==='all'||row.status===body.status)).sort((a,b)=>Number(!!b.urgent)-Number(!!a.urgent)||b.createdAt.localeCompare(a.createdAt)||a.id.localeCompare(b.id))/* v0.7 M6: urgent first */;
 const shown=rows.slice(0,200);return Response.json({items:shown,handoverAddressConfirmed:confirmedRecipients(auth.workspace).length>0,counts:{shown:shown.length,appointments:shown.filter(row=>row.type==='Appointment').length,urgent:shown.filter(row=>!!row.urgent).length,callbacks:shown.filter(row=>row.type==='Callback').length,enquiries:shown.filter(row=>row.type==='Enquiry').length,handovers:shown.filter(row=>row.type==='Handover').length,followUp:shown.filter(row=>['New','Qualified','Needs follow-up','Pending'].includes(row.status)).length},limited:rows.length>200||callbacks.length===1000||leads.length===1000,statuses:LEAD_STATUSES});
}catch{return Response.json({error:'Leads could not be loaded. Please retry.'},{status:500});}}
