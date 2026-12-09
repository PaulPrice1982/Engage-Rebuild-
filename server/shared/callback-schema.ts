// Callback field definitions are independent of AI output and the advisory qualification bank.
import {createHash} from 'node:crypto';
import {bookingLinkUrl,bookingLinkLabel} from './booking-method.ts';
export const CALLBACK_STATUSES=['New','Scheduled','Contacted','Completed','Cancelled','Needs follow-up'];
export const FIELD_TYPES=['short_text','long_text','email','phone','single_select','multi_select','yes_no','date'];
export const clean=(v:any,max=300)=>String(v??'').trim().slice(0,max);
export const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
export const emailValue=(v:any)=>clean(v,254).toLowerCase();
export const phoneValue=(v:any)=>clean(v,60).replace(/[\s().-]/g,'');
export const validPhone=(v:string)=>/^(?:\+[1-9]\d{7,14}|\d{8,15})$/.test(v);
export const DEFAULT_CALLBACK={schema_version:1,name_enabled:true,privacy_text:'Your details and this conversation will be shared with this business to arrange your callback. Please avoid sensitive information.',timezone:'Europe/London',duration:15,buffer:10,notice_hours:2,horizon_days:14,hours:['1:09:00-17:00','2:09:00-17:00','3:09:00-17:00','4:09:00-17:00','5:09:00-17:00','6:09:00-17:00','0:09:00-17:00'],provider:'internal',host_account_id:'',fields:[]};
export function visible(field:any,values:any){return !field.condition||String(values[field.condition.key]??'')===String(field.condition.equals);}
export function validateConfig(raw:any){
 const c={...DEFAULT_CALLBACK,...raw,schema_version:1};
 if(!['internal','manual','outlook','google-calendar'].includes(c.provider))throw Error('Choose a supported calendar provider.');
 try{new Intl.DateTimeFormat('en',{timeZone:c.timezone});}catch{throw Error('Enter a valid IANA timezone, such as Europe/London.');}
 for(const [key,min,max]of [['duration',5,120],['buffer',0,120],['notice_hours',1,168],['horizon_days',1,30]] as const){if(!Number.isInteger(c[key])||c[key]<min||c[key]>max)throw Error('Invalid '+key.replaceAll('_',' ')+'.');}
 c.name_enabled=true;c.privacy_text=clean(c.privacy_text,800);if(!c.privacy_text)throw Error('Privacy wording is required.');
 if(!Array.isArray(c.hours)||!c.hours.length||c.hours.length>14)throw Error('Set between 1 and 14 weekly callback windows.');
 c.hours=c.hours.map((s:any)=>{const m=String(s).match(/^([0-6]):([0-2]\d):([0-5]\d)-([0-2]\d):([0-5]\d)$/);if(!m||+m[2]>23||+m[4]>23||(+m[4]*60+ +m[5])<=(+m[2]*60+ +m[3]))throw Error('Use weekly windows such as 1:09:00-17:00 (Monday).');return s;});
 c.appointment_types=validTypes(c.appointment_types);
 if(!Array.isArray(c.fields)||c.fields.length>20)throw Error('Use at most 20 website questions.');
 const keys=new Set(['name','email','phone','timezone','details','company','__proto__','prototype','constructor']);
 c.fields=c.fields.map((f:any)=>{
  const key=clean(f.key,40);if(!/^[a-z][a-z0-9_]{0,39}$/.test(key)||keys.has(key))throw Error('Question keys must be unique, start with a letter and use lowercase letters, numbers or underscores.');
  if(!FIELD_TYPES.includes(f.type))throw Error('Choose a supported question type.');
  const label=clean(f.label,120);if(!label)throw Error('Each question needs a label.');
  const condition=f.condition?{key:clean(f.condition.key,40),equals:clean(f.condition.equals,120)}:null;
  if(condition&&(!keys.has(condition.key)||['__proto__','prototype','constructor'].includes(condition.key)))throw Error('Conditions must refer to an earlier question.');
  const options=Array.isArray(f.options)?f.options.map((v:any)=>clean(v,80)).filter(Boolean):[];
  if(['single_select','multi_select'].includes(f.type)&&(options.length<2||options.length>20||new Set(options).size!==options.length))throw Error('Choice fields need 2–20 distinct options.');
  keys.add(key);return {key,label,type:f.type,required:f.required===true,help:clean(f.help,300),max_length:f.type==='long_text'?Math.min(2000,Math.max(1,Number(f.max_length)||2000)):Math.min(300,Math.max(1,Number(f.max_length)||300)),options,condition};
 });
 return c;
}
// Appointment types with their own length (release candidate 2). The shape is deliberately plain so a business, or a
// set of sector defaults, can fill it in: appointment_types:[{label:'Bridal try-on',duration:90},{label:'Fitting',duration:45}].
// With no types (the default) every appointment uses the one `duration`, exactly as before. With one type, it is used
// without asking. With two or more, the appointment form asks "Appointment type" first (field key appointment_type)
// and the times offered, the reservation and the diary event all use that type's length. Callbacks keep `duration`.
export const TYPE_KEY='appointment_type';
// An appointment (not a callback): a voice form booking into the internal calendar, or a Live-opened appointment form.
export function appointmentConversation(conversation:any,config:any){return (conversation?.voice_form?.kind==='appointment'&&conversation.voice_form?.bookInCalendar===true&&config.provider==='internal')||(!!conversation?.live_booking_at&&conversation.guided_request_type==='appointment'&&config.provider!=='manual');}
// How appointment requests are handled: the customer's choice in the Command Centre (Calendar), one per workspace, kept
// in the Workspace record's JSON data as appointment_handling {mode, changed_at, changed_by} (no schema change):
//  - 'diary': "Book into our Outlook diary". Visitors pick a real free time and it is written into the connected diary
//    (callbacks too). Chosen only after the diary is connected and a test read succeeds (server/shared/appointment-handling.ts).
//  - 'enquiry': "Enquiry form only". No times are ever offered; the visitor fills in the enquiry form and the team follows up.
// While a connected diary needs reconnecting (calendar_health, server/shared/calendar-health.ts) visitors get the enquiry
// form automatically, whatever was chosen. Not chosen yet: an Outlook or Google diary gets the enquiry form (the default);
// Engage's own internal calendar keeps offering times as before, as it has no outside sign-in to fail.
// Booking options (09/12/2026): a third choice, 'link' ("Send my booking link"), sits beside the two. The visitor is
// qualified as normal and then given a Book button that opens the business's own booking page; the page address and the
// button wording are kept with the choice (link_url, link_label) and the record is marked schema:2. A request form that
// is still needed under 'link' (no valid link, or a "Collect details for my team" step) carries no times.
export const APPOINTMENT_HANDLING=['diary','enquiry','link'] as const;
export const chosenHandling=(workspace:any):''|'diary'|'enquiry'|'link'=>{const mode=workspace?.appointment_handling?.mode;return mode==='diary'||mode==='enquiry'||mode==='link'?mode:'';};
export function appointmentHandling(workspace:any,config:any):'diary'|'enquiry'{
 const chosen=chosenHandling(workspace),provider=config?.provider;
 if(chosen==='enquiry'||chosen==='link')return 'enquiry';
 if(provider!=='internal'&&workspace?.calendar_health?.state==='reconnect_needed')return 'enquiry';
 if(chosen==='diary')return 'diary';
 return provider==='internal'?'diary':'enquiry';
}
// "Enquiry form only" means no self-booking anywhere, so the business's own booking link is not offered either while it
// applies: when the customer chose it, or when it applies to a connected Outlook or Google diary (the default, or while
// that diary needs reconnecting). A business with no diary keeps its link only until it chooses Enquiry form only.
export function bookingLinkAllowed(workspace:any,config:any){
 if(chosenHandling(workspace)==='link')return true;
 if(appointmentHandling(workspace,config)!=='enquiry')return true;
 return !(chosenHandling(workspace)==='enquiry'||['outlook','google-calendar'].includes(config?.provider));
}
// The booking settings with the link taken out: bookingMethod then gives the enquiry form instead (booking-method.ts).
export const withoutBookingLink=(meta:any)=>({...(meta||{}),booking_link_url:''});
// The business's one booking choice, as the Command Centre shows it: 'enquiry' (Enquiry form only: collect details with
// a form, your team confirms), 'diary' (book into your calendar) or 'link' (send my booking link). A choice saved by the
// three-way setting (schema:2, or 'link') is read as it is. An older record is read the way it behaved: "Send my booking
// link" saved in Enquiry setup (booking_mode) applied wherever the link was allowed, otherwise the diary switch, and with
// nothing chosen an internal calendar offers times and a connected Outlook or Google diary gets the form.
export function bookingChoice(workspace:any,meta:any,config:any):'enquiry'|'diary'|'link'{
 const saved=workspace?.appointment_handling,chosen=chosenHandling(workspace);
 if(chosen==='link'||(chosen&&saved?.schema===2))return chosen;
 if(meta?.booking_mode==='booking_link'&&bookingLinkUrl(meta?.booking_link_url)&&bookingLinkAllowed(workspace,config))return 'link';
 if(chosen)return chosen;
 return config?.provider==='internal'?'diary':'enquiry';
}
// The booking link to use: the one saved with the choice, else the one an older Enquiry setup saved. '' when none is valid.
export function savedBookingLink(workspace:any,meta:any){
 const saved=workspace?.appointment_handling,own=bookingLinkUrl(saved?.link_url);
 if(own)return {url:own,label:bookingLinkLabel(saved?.link_label)};
 const old=bookingLinkUrl(meta?.booking_link_url);
 return old?{url:old,label:bookingLinkLabel(meta?.booking_link_label)}:{url:'',label:bookingLinkLabel('')};
}
// The booking settings a turn uses (bookingMethod in booking-method.ts reads them), for typed chat and voice alike: the
// business-wide method follows the one choice, the link is the saved one, and the link is taken out wherever it is not
// allowed (Enquiry form only, or a connected diary's default), so a flow step cannot offer it there either.
export function bookingSettings(workspace:any,meta:any,config:any){
 const choice=bookingChoice(workspace,meta,config),link=savedBookingLink(workspace,meta),base=meta||{};
 const booking_mode=choice==='link'?'booking_link':base.booking_mode==='booking_link'?'callback_request':(base.booking_mode||'callback_request');
 return {...base,booking_mode,booking_link_url:bookingLinkAllowed(workspace,config)?link.url:'',booking_link_label:link.label};
}
// The visitor side of the choice: under the enquiry form the calendar settings are treated as manual (no times).
export const enquiryOnly=(config:any)=>({...config,provider:'manual',host_account_id:''});
export function validTypes(raw:any){
 if(raw==null||raw==='')return [];
 if(!Array.isArray(raw)||raw.length>10)throw Error('Use at most 10 appointment types.');
 const seen=new Set<string>();
 return raw.map((t:any)=>{const label=clean(t?.label,60),duration=Number(t?.duration);
  if(!label)throw Error('Each appointment type needs a name.');
  if(seen.has(label.toLowerCase()))throw Error('Appointment type names must be different.');seen.add(label.toLowerCase());
  if(!Number.isInteger(duration)||duration<5||duration>240)throw Error('Appointment lengths must be whole minutes from 5 to 240.');
  return {label,duration};});
}
export function appointmentTypes(config:any){try{return validTypes(config?.appointment_types);}catch{return [];}}
// The config for an appointment: the type question added when there is a choice to make.
export function withAppointmentTypes(config:any){
 const types=appointmentTypes(config);if(types.length<2)return config;
 const field={key:TYPE_KEY,label:'Appointment type',type:'single_select',required:true,help:'',max_length:300,options:types.map(t=>t.label),condition:null};
 return {...config,fields:[field,...(config.fields||[]).filter((f:any)=>f.key!==TYPE_KEY)]};
}
// The config for one chosen type: its length replaces `duration`. Unknown or missing type: the config is unchanged
// apart from appointment_type:'' so callers can tell that a choice is still needed.
export function forAppointmentType(config:any,label:any){
 const types=appointmentTypes(config);if(!types.length)return config;
 const chosen=types.length===1?types[0]:types.find(t=>t.label.toLowerCase()===String(label??'').trim().toLowerCase());
 return chosen?{...config,duration:chosen.duration,appointment_type:chosen.label}:{...config,appointment_type:''};
}
export function typeDuration(config:any,label:any){return forAppointmentType(config,label).duration;}
export function typedAnswers(config:any,raw:any){
 const errors:any={},values:any={};
 for(const f of config.fields){if(!visible(f,values))continue;let value=raw?.[f.key];
  if(value==null||value===''||(Array.isArray(value)&&!value.length)){if(f.required)errors[f.key]='This answer is required.';continue;}
  if(f.type==='multi_select'){if(!Array.isArray(value)||value.length>20||value.some((v:any)=>!f.options.includes(v))){errors[f.key]='Choose valid options.';continue;}value=[...new Set(value)];}
  else if(f.type==='yes_no'){if(typeof value!=='boolean'){errors[f.key]='Choose yes or no.';continue;}}
  else{if(typeof value!=='string'||value.length>f.max_length){errors[f.key]='Check the answer and its length.';continue;}value=value.trim();if(!value&&f.required)errors[f.key]='This answer is required.';
   if(f.type==='email'){value=emailValue(value);if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value))errors[f.key]='Enter a valid email.';}
   if(f.type==='phone'){value=phoneValue(value);if(!validPhone(value))errors[f.key]='Enter a valid phone number.';}
   if(f.type==='single_select'&&!f.options.includes(value))errors[f.key]='Choose a valid option.';
   if(f.type==='date'&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value+'T00:00:00Z'))||new Date(value+'T00:00:00Z').toISOString().slice(0,10)!==value))errors[f.key]='Enter a valid date.';
  }values[f.key]=value;
 }
 return {errors,values};
}
export function contactInput(body:any){const errors:any={};const email=emailValue(body.email),phone=phoneValue(body.phone),name=clean(body.name,100);
 if(!name||String(body.name||'').length>100)errors.name='Enter your name (up to 100 characters).';
 if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||String(body.email||'').length>254)errors.email='Enter a valid email address.';
 if(!validPhone(phone))errors.phone='Enter a valid phone number.';
 return {errors,name,email,phone};}
