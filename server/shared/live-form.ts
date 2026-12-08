// Form-aware Live (v0.7 RC1). When booking_options puts the callback form or the appointment request form on the
// visitor's screen, the conversation records that a form is open, which one, and its fields (key and label only, never
// a visitor's value). Every later Live turn reads it from the conversation row it already has, so the assistant knows
// the form is there, does not ask in chat for anything the form collects, and, once the visitor sends it, knows their
// details have gone to the team. Plain object and string work only: no extra model call and no extra database read.
import {asksForContactDetails} from './form-details.ts';
import {conceptForDetail} from './live-brain.ts';
import {conceptLabel} from './live-labels.ts';
import {currentContacts,currentFact} from './conversation-state.ts';
import {formPrefill} from './form-details.ts';

export type FormField={key:string,label:string,concept:string,type?:string,options?:string[]};
export type LiveForm={status:'open'|'sent',kind:'callback'|'appointment',channel:'text'|'voice',fields:FormField[],opened_at:string,sent_at?:string,reminders?:number};

const CONTACT_FIELDS:FormField[]=[{key:'name',label:'Name',concept:'contact.name'},{key:'email',label:'Email address',concept:'contact.email'},{key:'phone',label:'Phone number',concept:'contact.phone'}];
// The appointment request form (src/components/widget/EnquiryForm.jsx).
export const APPOINTMENT_FORM_FIELDS:FormField[]=[...CONTACT_FIELDS,{key:'preferredTime',label:'Preferred day or time',concept:'booking.preferred_time'},{key:'details',label:'What they need',concept:'service.need'}];
const clean=(value:any,max:number)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);

// The callback form (src/components/widget/BdCallbackForm.jsx): contact details, the business's own callback questions
// (Settings > Callbacks), a notes box and, on its second step, a preferred day or time.
export function callbackFormFields(config:any,questions:any[]=[]):FormField[]{
 const own=(Array.isArray(config?.fields)?config.fields:[]).filter((f:any)=>f?.key&&f?.label).slice(0,20).map((f:any)=>({key:clean(f.key,40),label:clean(f.label,120),
  concept:conceptForDetail(clean(f.label,80),questions).concept,type:clean(f.type,20),...(Array.isArray(f.options)&&f.options.length?{options:f.options.slice(0,20).map((o:any)=>clean(o,80))}:{})}));
 return [...CONTACT_FIELDS,...own,{key:'details',label:'Anything else the team should know',concept:'handoff.notes'},{key:'preferredTime',label:'Preferred day or time',concept:'booking.preferred_time'}];
}

export function openForm({kind,channel,fields}:{kind:'callback'|'appointment',channel:'text'|'voice',fields:FormField[]}):LiveForm{
 return {status:'open',kind,channel,fields,opened_at:new Date().toISOString(),reminders:0};
}

// The form recorded on the conversation, with a form the visitor has since sent marked as sent. Both ways of sending
// it (manageLeadRequest for the appointment form, the callback service for the callback form) set bd_state to
// "requested", and a Live turn that opens a form sets it back to "details_required".
export function readLiveForm(conversation:any):{form:LiveForm|null,justSent:boolean}{
 const raw=conversation?.live_form;
 if(!raw||typeof raw!=='object'||!Array.isArray(raw.fields)||!['open','sent'].includes(raw.status))return {form:null,justSent:false};
 const form:LiveForm={...raw,fields:raw.fields.filter((f:any)=>f?.key&&f?.label).slice(0,30)};
 if(form.status==='open'&&conversation?.bd_state==='requested')return {form:{...form,status:'sent',sent_at:new Date().toISOString()},justSent:true};
 return {form,justSent:false};
}

const words=(text:string)=>new Set(String(text||'').toLowerCase().match(/[a-z]{3,}/g)||[]);
const SKIP=new Set(['the','and','your','you','what','for','any','anything','else','should','know','team','they','their','day','preferred','details']);
const sameThing=(a:string,b:string)=>{
 const x=String(a||'').toLowerCase().trim(),y=String(b||'').toLowerCase().trim();
 if(!x||!y)return false;if(x===y||x.includes(y)||y.includes(x))return true;
 const left=[...words(x)].filter(w=>!SKIP.has(w)),right=words(y);
 return left.length>0&&left.every(w=>right.has(w));
};
// The form field a detail or a flow question is about: the same concept, or the same words.
export function formFieldFor(form:LiveForm|null,{concept='',label=''}:{concept?:string,label?:string}){
 if(!form)return null;
 return form.fields.find(f=>(concept&&f.concept===concept)||(label&&(sameThing(label,f.label)||sameThing(label,f.key.replace(/_/g,' ')))))||null;
}

// conversation_guidance while a form is open: a step's follow-up question whose answer goes in the form is not asked;
// the step says the form collects it instead.
export function formAwareFollowUps(form:LiveForm|null,concepts:string[]){
 if(!form||form.status!=='open')return {ask:concepts,collected:[] as string[]};
 const ask:string[]=[],collected:string[]=[];
 for(const concept of concepts){
  const field=concept.startsWith('contact.')?form.fields.find(f=>f.concept===concept)||{label:conceptLabel(concept)}:formFieldFor(form,{concept,label:conceptLabel(concept)});
  if(field)collected.push(field.label);else ask.push(concept);
 }
 return {ask,collected};
}

// What the open form starts with: contact details and any other field the visitor has already told the assistant, for
// them to check. Values go to the widget only, never into the model's instructions.
export function formPrefillFor(form:LiveForm|null,state:any){
 const prefill:any=formPrefill(currentContacts(state));
 if(!form||form.status!=='open')return prefill;
 const answers:Record<string,string>={};
 for(const field of form.fields){
  if(field.concept.startsWith('contact.'))continue;
  const value=clean(currentFact(state,field.concept)||currentFact(state,'form.'+field.key.toLowerCase().replace(/[^a-z0-9_]/g,'_')),field.key==='details'?2000:300);
  if(!value)continue;
  if(field.key==='details'||field.key==='preferredTime'){prefill[field.key]=value.slice(0,field.key==='preferredTime'?150:2000);continue;}
  if(field.type==='date'){if(/^\d{4}-\d{2}-\d{2}$/.test(value))answers[field.key]=value;continue;}
  if(field.type==='single_select'){const option=(field.options||[]).find(o=>o.toLowerCase()===value.toLowerCase());if(option)answers[field.key]=option;continue;}
  if(['short_text','long_text','email','phone',''].includes(String(field.type||'')))answers[field.key]=value;
 }
 if(Object.keys(answers).length)prefill.answers=answers;
 return prefill;
}

const formName=(form:LiveForm)=>form.kind==='callback'?'callback request form':'appointment request form';
const labels=(form:LiveForm)=>form.fields.map(f=>f.label).join(', ');

// The block every Live turn's instructions carry about the form. Labels only, never a value the visitor gave.
export function formInstructions(form:LiveForm|null,channel:'text'|'voice',{justSent=false}:{justSent?:boolean}={}){
 if(!form)return '';
 if(form.status==='sent')return 'FORM SENT: the visitor has sent the '+formName(form)+', so their details ('+labels(form)+') have gone to the team, who will contact them. '
  +(justSent?'In this reply, confirm briefly and warmly that the team has their details and will be in touch. ':'You have already confirmed this; mention it again only if they ask. ')
  +'Do not ask for any of these details again and do not offer the form again, unless the visitor asks to change something. Keep answering their questions about the business normally.';
 if(channel==='voice'){
  // v0.7 (auditor B5): whichever channel opened it, a form on screen is pointed to and its fields are never asked aloud.
  return 'FORM ON SCREEN: the '+formName(form)+' is on the visitor\'s screen, with: '+labels(form)+'. Point to the form; do not ask for any of its fields aloud, even if a flow step, script or example says to. If they say one of these anyway, save it with record_details and do not ask for it again.';
 }
 const reminders=Number(form.reminders)||0;
 return 'FORM ON SCREEN: the '+formName(form)+' is on the visitor\'s screen. It collects: '+labels(form)+'. While it is open:'
  +'\n- Do not ask any question whose answer goes in this form, even if a flow step, script, guidance or example says to. When conversation_guidance lists form_collects, those are collected by the form: skip them.'
  +'\n- If the visitor tells you one of these anyway, call record_details with it so it is put into the form for them to check, thank them briefly and do not ask for it again.'
  +'\n- Keep answering their questions about the business normally.'
  +(reminders>=2?'\n- You have already encouraged them to send the form. Do not mention it again unless they ask.'
   :'\n- At a natural point, and only once, gently encourage them to complete and send the form so the team can contact them. Never be pushy.');
}

// True when a reply points the visitor to the form (counted so the gentle reminder is given once).
export const mentionsForm=(text:any)=>/\bform\b/i.test(String(text??''));

// v0.7 (auditor B5): sentences in a reply that ask for something the open form collects: a contact detail, or a question
// naming one of the form's other fields (for example "When is your wedding date?" when the form has a wedding date box).
const STOP_WORDS=new Set(['your','the','and','for','with','what','anything','else','should','know','team','preferred','other','details']);
export function formFieldQuestions(text:any,form:LiveForm|null){
 if(!form||form.status!=='open')return [] as string[];
 const words=form.fields.filter(f=>!String(f.concept||'').startsWith('contact.')).flatMap(f=>String(f.label||'').toLowerCase().match(/[a-z]{4,}/g)||[]).filter(w=>!STOP_WORDS.has(w));
 return String(text??'').split(/(?<=[.?!])\s+|\n+/).map(s=>s.trim()).filter(Boolean).filter(sentence=>
  !/\bform\b/i.test(sentence)&&(asksForContactDetails(sentence)||(/\?\s*$/.test(sentence)&&words.some(w=>new RegExp('\\b'+w+'\\b','i').test(sentence)))));
}
