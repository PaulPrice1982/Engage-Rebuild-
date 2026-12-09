import {timeFormat} from './tenant-preferences.mjs';
import {entity,atomic} from '../runtime/store.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {randomBytes} from 'node:crypto';
export async function sendAppointmentConfirmation(requestId:string){
 const claim=await atomic('appointment-email:'+requestId,async()=>{
  const row=await entity('CallbackRequest').get(requestId);
  if(row.status!=='Scheduled'||row.reservation_state!=='reserved'||!row.start||!row.email)return null;
  if(row.confirmation_email_state==='sent'||(row.confirmation_email_state==='sending'&&Date.parse(row.confirmation_email_until)>Date.now()))return null;
  const token=randomBytes(16).toString('hex');return entity('CallbackRequest').update(row.id,{confirmation_email_state:'sending',confirmation_email_token:token,confirmation_email_until:new Date(Date.now()+300000).toISOString()});
 });
 if(!claim)return entity('CallbackRequest').get(requestId);
 let sent=false;
 try{
  const workspace=await entity('Workspace').get(claim.workspace_id);
  // 09/12 audit: the confirmation uses the business's time format (Voice & region), as the assistant does.
  const hour12=timeFormat(workspace?.time_format)==='12';
  const when=new Intl.DateTimeFormat('en-GB',{timeZone:claim.timezone,weekday:'long',day:'numeric',month:'long',year:'numeric',hour:'numeric',minute:'2-digit',hour12}).format(new Date(claim.start));
  const end=new Intl.DateTimeFormat('en-GB',{timeZone:claim.timezone,hour:'numeric',minute:'2-digit',hour12}).format(new Date(claim.end));
  const kind=claim.appointment_kind==='appointment'?'appointment':'callback';
  await sendEmail({to:claim.email,subject:'Your '+kind+' with '+workspace.business_name+' is confirmed',body:'Hi '+claim.name+',\n\nYour '+kind+' with '+workspace.business_name+' is confirmed.\n\n'+when+' – '+end+' ('+claim.timezone+').\n\nReference: '+claim.id+'\n\nPlease contact the business if you need to change this booking.'});sent=true;
 }catch{/* Do not expose provider credentials or SMTP errors to a customer. */}
 return atomic('appointment-email:'+requestId,async()=>{
  const fresh=await entity('CallbackRequest').get(requestId);if(fresh.confirmation_email_token!==claim.confirmation_email_token)return fresh;
  const row=await entity('CallbackRequest').update(requestId,{confirmation_email_state:sent?'sent':'failed',confirmation_email_until:'',...(sent?{confirmation_email_sent_at:new Date().toISOString()}: {})});
  await entity('CallbackActivity').create({workspace_id:row.workspace_id,request_id:row.id,action:sent?'Confirmation email sent':'Confirmation email failed',actor_id:'system'});return row;
 });
}
