// A bridal test workspace for the booking and callback end-to-end checks (scripts/e2e-booking.mjs and
// tests/server/e2e-booking.test.ts). It is written straight into the store the API is using, so it only ever runs
// against a scratch database: open Monday to Saturday (Saturday 10:00 to 16:00), closed Sunday, an internal calendar in
// Europe/London with an appointment type question (bridal appointment, fitting), callbacks on, the enquiry questions a
// business set up before v0.7 (including the time zone the booking form must carry), approved opening hours, and an
// owner who can sign in to the console.
import {entity} from '../server/runtime/store.ts';
import {defaultBank,rowFor} from '../server/shared/bd.ts';
import {passwordHash,secret} from '../server/runtime/auth.ts';

export const BRIDAL_HOURS=['1:09:00-17:30','2:09:00-17:30','3:09:00-17:30','4:09:00-17:30','5:09:00-17:30','6:10:00-16:00'];
export const BRIDAL_OWNER='owner@bridal-e2e.invalid';
export const BRIDAL_PASSWORD='bridal-e2e-password-1';
// Release candidate 2: appointment types with their own lengths. Callbacks keep the calendar's single length (15).
export const BRIDAL_TYPES=[{label:'Bridal try-on',duration:90},{label:'Fitting',duration:45},{label:'Accessories visit',duration:30}];

// types:[{label,duration}] publishes appointment types (callbacks then last 15 minutes).
// calendar:false leaves the calendar settings unpublished, the state of a business that has not chosen to take bookings:
// appointments then arrive as requests for the team to confirm.
export async function seedBridalWorkspace({origin,embedKey='ek_bridal_e2e_'+secret().slice(0,12),duration=90,owner=BRIDAL_OWNER,calendar=true,types}:{origin:string,embedKey?:string,duration?:number,owner?:string,calendar?:boolean,types?:{label:string,duration:number}[]}){
 const workspace=await entity('Workspace').create({business_name:'Ivory Lane Bridal',owner_email:owner,contact_email:owner,status:'active',customer_state:'active',agent_name:'Ivy',
  embed_key:embedKey,onboarding:{status:'complete'},daily_message_limit:1000,access_mode:'public',allowed_origins:[origin],access_version:'',
  voice_enabled:true,voice_provider:'openai',display_timezone:'Europe/London',time_format:'24h',
  assistant_behaviour:{goal:'qualify_and_book',requestType:'appointment',opening:'Hello, welcome to Ivory Lane Bridal. How can I help?'}});
 await entity('BDConfigVersion').create({workspace_id:workspace.id,owner_email:owner,version:1,status:'published',goal:'qualify_and_book',booking_mode:'callback_request',published_at:new Date().toISOString()});
 for(const question of defaultBank())await entity('BDQuestion').create(rowFor(workspace,question,1,'published',owner));
 await entity('KnowledgeSource').create({workspace_id:workspace.id,title:'Opening hours and appointments',approved:true,status:'ready',type:'text',
  content:'Ivory Lane Bridal is open Monday to Friday 09:00 to 17:30 and Saturday 10:00 to 16:00. We are closed on Sunday. A bridal appointment lasts 90 minutes and a fitting lasts 45 minutes. Appointments are free.'});
 if(calendar)await entity('CallbackConfig').create({workspace_id:workspace.id,kind:'published',version:1,inherit:false,config:{schema_version:1,name_enabled:true,
  privacy_text:'Your details and this conversation will be shared with Ivory Lane Bridal to arrange your appointment.',timezone:'Europe/London',duration,buffer:0,notice_hours:2,horizon_days:21,
  hours:BRIDAL_HOURS,provider:'internal',host_account_id:'internal:'+workspace.id,
  // With types the form asks the type itself; without them (as before) a plain question records it.
  ...(types?{duration:15,appointment_types:types,fields:[]}:{fields:[{key:'appointment_type',label:'Appointment type',type:'single_select',required:true,options:['Bridal appointment','Fitting']}]})}});
 const account=await entity('AuthAccount').create({email:owner,password_hash:await passwordHash(BRIDAL_PASSWORD),role:'user',verified:true,session_version:secret(),full_name:'Ivory Lane owner'});
 return {workspace,account};
}
