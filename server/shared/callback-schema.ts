// Callback field definitions are independent of AI output and the advisory qualification bank.
import {createHash} from 'node:crypto';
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
