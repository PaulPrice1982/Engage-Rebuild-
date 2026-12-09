// v0.7 staff console (item 20): the communications log. One row for every platform email sent to a customer
// (alerts, invitations, sign-in codes, support replies, statements when billing sends them) with the recipient, the
// template, the time and the delivery status the SMTP sender reported. The message body is never stored: invitations
// and sign-in emails carry one-time links and codes, so only the template name and a short subject are kept.
// 'booking': a booking's own emails to the visitor, the diary owner and the team (a moved booking, for example).
export const COMMUNICATION_CATEGORIES=['alert','invitation','account','support','statement','staff_alert','booking','other'] as const;
export type CommunicationMeta={workspace_id?:string,template:string,category?:string,related_id?:string};
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
const clean=(value:any,max:number)=>String(value??'').replace(/[\r\n\t]+/g,' ').trim().slice(0,max);
// A subject could in theory carry a code or a link; anything that looks like one is masked before it is stored.
export const safeSubject=(value:any)=>clean(value,200).replace(/https?:\/\/\S+/gi,'[link]').replace(/\b\d{5,}\b/g,'[number]').replace(/\b[a-f0-9]{24,}\b/gi,'[token]');
// Finds the customer an address belongs to (owner, then customer admins, then members) when the caller did not say.
export async function workspaceForRecipient(service:any,email:string){
 const address=clean(email,254).toLowerCase();if(!address)return '';
 for(const filter of [{owner_email:address},{admin_emails:{$in:[address]}},{member_emails:{$in:[address]}}]){
  const row=list(await service.entities.Workspace.filter(filter,'-created_date',1).catch(()=>[]))[0];
  if(row?.id)return row.id;
 }
 return '';
}
export async function recordCommunication(service:any,{to,subject,meta,status,error=''}:{to:string,subject?:string,meta:CommunicationMeta,status:'sent'|'failed'|'local',error?:string}){
 try{
  const recipient=clean(to,254).toLowerCase();
  const workspace_id=clean(meta.workspace_id,80)||(meta.category==='staff_alert'?'':await workspaceForRecipient(service,recipient));
  const category=(COMMUNICATION_CATEGORIES as readonly string[]).includes(String(meta.category))?String(meta.category):'other';
  return await service.entities.CommunicationLog.create({workspace_id,recipient,template:clean(meta.template,60)||'unnamed',category,subject:safeSubject(subject),status,error:clean(error,200),sent_at:new Date().toISOString(),related_id:clean(meta.related_id,80)});
 }catch{console.error(JSON.stringify({event:'communication_log_failed'}));return null;}
}
// Sends through `send` and records the outcome. Rethrows a delivery failure so callers keep their own handling.
export async function sendRecorded(service:any,send:(message:any)=>Promise<any>,message:any,meta:CommunicationMeta){
 try{const result=await send(message);await recordCommunication(service,{to:message.to,subject:message.subject,meta,status:result?.local?'local':'sent'});return result;}
 catch(error:any){await recordCommunication(service,{to:message.to,subject:message.subject,meta,status:'failed',error:error?.message||'Delivery failed.'});throw error;}
}
export function publicCommunication(row:any){
 return {id:row.id,workspace_id:row.workspace_id||'',recipient:row.recipient,template:row.template,category:row.category,subject:row.subject||'',status:row.status,error:row.error||'',sent_at:row.sent_at||row.created_date,related_id:row.related_id||''};
}
export async function listCommunications(service:any,{workspaceId='',failures=false,limit=200}:{workspaceId?:string,failures?:boolean,limit?:number}={}){
 const filter:any={};if(workspaceId)filter.workspace_id=workspaceId;if(failures)filter.status='failed';
 return list(await service.entities.CommunicationLog.filter(filter,'-created_date',Math.min(500,Math.max(1,limit)))).map(publicCommunication);
}
