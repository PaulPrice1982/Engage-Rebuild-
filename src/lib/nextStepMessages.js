// Build six: console helpers for next-step messages (Enquiry setup). Pure functions only, so they can be unit tested
// without React. The server (server/shared/next-step-messages.ts, manageNextStepMessages) is the authority on limits,
// matching and firing; these mirror its limits so a customer sees a problem before saving.

export const NEXT_STEP_LIMITS={messages:50,triggers:30,trigger:300,message:1500,spoken:400,name:80,repeatsMin:2,repeatsMax:5};

export const NEXT_STEP_TIMINGS=[
 {value:'immediate',label:'Send straight away'},
 {value:'after_repeats',label:'Send after the visitor has asked about this several times'},
 {value:'conversation_end',label:'Send when the conversation is ending'},
];

export const NEXT_STEP_STATUS={draft:'Draft',live:'Live',paused:'Paused'};
export const NEXT_STEP_BADGE={draft:'ep-badge ep-review',live:'ep-badge ep-live',paused:'ep-badge ep-disabled'};

export const PACE_OPTIONS=[
 {value:'helpful_first',label:'Helpful first (recommended)',detail:'The assistant helps first. It asks one of your qualifying questions only when the visitor shows interest in booking, prices or availability, or after they have asked three questions, and it offers a booking once.'},
 {value:'book_actively',label:'Book actively',detail:'The assistant asks your qualifying questions and offers a booking from early in the conversation, as it has until now.'},
];
// Pace applies to these goals only. An assistant that only answers questions never works towards a booking.
export const PACE_GOALS=['qualify_and_book','qualify_only'];
export const paceOf=value=>value==='book_actively'?'book_actively':'helpful_first';

export const SPOKEN_SUFFIX='I\'ve put the details on screen.';

const plural=(n,one,many)=>n===1?one:many;
const DATE=/^\d{4}-\d{2}-\d{2}$/;

export function emptyNextStep(){
 return {name:'',triggers:[],strict:false,timing:'immediate',repeats:2,message:'',spoken:'',active_from:'',active_to:'',status:'draft'};
}

// URLs written in a message become links. Trailing punctuation that ends a sentence stays text.
const URL_PATTERN=/https?:\/\/[^\s<>"']+/gi;
export function splitLinks(text){
 const value=String(text||'');const parts=[];let last=0;
 for(const match of value.matchAll(URL_PATTERN)){
  let url=match[0];
  while(/[.,!?;:)\]]$/.test(url)&&!(url.endsWith(')')&&url.includes('(')))url=url.slice(0,-1);
  if(!url||!/^https?:\/\/[^/]+\.[^/]/i.test(url+'/'))continue;
  if(match.index>last)parts.push({type:'text',value:value.slice(last,match.index)});
  parts.push({type:'link',value:url});
  last=match.index+url.length;
 }
 if(last<value.length)parts.push({type:'text',value:value.slice(last)});
 return parts;
}
export const linksIn=text=>splitLinks(text).filter(part=>part.type==='link').map(part=>part.value);

// The words spoken in voice when the customer leaves the spoken version empty: the first sentence of the message,
// without any web address, then "I've put the details on screen."
export function defaultSpoken(message){
 const value=String(message||'').replace(/\s+/g,' ').trim();
 const sentence=(value.match(/^.*?[.!?](?=\s|$)/)||[value])[0];
 const plain=splitLinks(sentence).filter(part=>part.type==='text').map(part=>part.value).join(' ')
  .replace(/\s+/g,' ').replace(/\s+([.,!?;:])/g,'$1').trim().replace(/[:,;]+([.!?]?)$/,'$1');
 const first=plain&&!/[.!?]$/.test(plain)?plain+'.':plain;
 return [first,SPOKEN_SUFFIX].filter(Boolean).join(' ');
}

const key=value=>String(value||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

// Pasting several lines adds one trigger per line. Blank lines, duplicates (ignoring capitals and punctuation) and
// anything beyond the limit are left out; the result says how many were added and skipped.
export function addTriggerLines(existing,text){
 const current=Array.isArray(existing)?[...existing]:[];
 const seen=new Set(current.map(key));let skipped=0,added=0;
 for(const raw of String(text||'').split(/\r?\n/)){
  const line=raw.replace(/^\s*(?:[-*•]|\d+[.)])\s+/,'').trim();
  if(!line)continue;
  const k=key(line);
  if(!k||seen.has(k)||current.length>=NEXT_STEP_LIMITS.triggers||line.length>NEXT_STEP_LIMITS.trigger){skipped++;continue;}
  seen.add(k);current.push(line);added++;
 }
 return {triggers:current,added,skipped};
}

// Problems with a message being edited, by field. others: the workspace's other messages (to check name clashes).
export function validateNextStep(draft,others=[]){
 const L=NEXT_STEP_LIMITS,errors={};
 const name=String(draft?.name||'').trim();
 if(!name)errors.name='Give the message a name.';
 else if(name.length>L.name)errors.name='Keep the name to '+L.name+' characters or fewer.';
 else if(others.some(other=>other.id!==draft.id&&key(other.name)===key(name)))errors.name='Another next-step message already has this name.';
 const triggers=(Array.isArray(draft?.triggers)?draft.triggers:[]).map(t=>String(t||'').trim());
 if(!triggers.filter(Boolean).length)errors.triggers='Add at least one question or statement.';
 else if(triggers.length>L.triggers)errors.triggers='A message can have up to '+L.triggers+' triggers.';
 else if(triggers.some(t=>!t))errors.triggers='Fill in or remove the empty trigger.';
 else if(triggers.some(t=>t.length>L.trigger))errors.triggers='Keep each trigger to '+L.trigger+' characters or fewer.';
 else if(new Set(triggers.map(key)).size!==triggers.length)errors.triggers='Each trigger must be different.';
 const message=String(draft?.message||'');
 if(!message.trim())errors.message='Write the message visitors will see.';
 else if(message.length>L.message)errors.message='Keep the message to '+L.message.toLocaleString('en-GB')+' characters or fewer.';
 const spoken=String(draft?.spoken||'');
 if(spoken.length>L.spoken)errors.spoken='Keep the spoken version to '+L.spoken+' characters or fewer.';
 else if(linksIn(spoken).length||/\bwww\./i.test(spoken))errors.spoken='The spoken version is read aloud, so leave out web addresses. The links are shown on screen.';
 if(draft?.timing==='after_repeats'){const n=Number(draft.repeats);if(!Number.isInteger(n)||n<L.repeatsMin||n>L.repeatsMax)errors.repeats='Choose between '+L.repeatsMin+' and '+L.repeatsMax+' times.';}
 else if(!NEXT_STEP_TIMINGS.some(t=>t.value===draft?.timing))errors.timing='Choose when to send the message.';
 const from=String(draft?.active_from||''),to=String(draft?.active_to||'');
 if(from&&!DATE.test(from))errors.dates='Enter the first date in full.';
 else if(to&&!DATE.test(to))errors.dates='Enter the last date in full.';
 else if(from&&to&&from>to)errors.dates='The last date must be on or after the first date.';
 return errors;
}

// What the server needs to save a message: only the fields the customer edits.
export function savePayload(draft){
 const out={name:String(draft.name||'').trim(),triggers:(draft.triggers||[]).map(t=>String(t).trim()).filter(Boolean),strict:draft.strict===true,
  timing:draft.timing,repeats:draft.timing==='after_repeats'?Number(draft.repeats)||2:Number(draft.repeats)||2,message:String(draft.message||''),
  spoken:String(draft.spoken||'').trim(),active_from:draft.active_from||'',active_to:draft.active_to||''};
 if(draft.id)out.id=draft.id;
 return out;
}

export function timingSummary(item){
 if(item?.timing==='after_repeats')return 'After asked '+(Number(item.repeats)||2)+' times';
 if(item?.timing==='conversation_end')return 'When the conversation is ending';
 return 'Straight away';
}

const ukDate=value=>DATE.test(String(value||''))?value.slice(8,10)+'/'+value.slice(5,7)+'/'+value.slice(0,4):'';
export function dateWindow(item){
 const from=ukDate(item?.active_from),to=ukDate(item?.active_to);
 if(from&&to)return from+' to '+to;
 if(from)return 'From '+from;
 if(to)return 'Until '+to;
 return 'Any date';
}

export const triggerCount=item=>{const n=Array.isArray(item?.triggers)?item.triggers.length:0;return n+' '+plural(n,'trigger','triggers');};
export const firesText=n=>n==null?'Fires not available':n+' '+plural(n,'fire','fires')+' in the last 30 days';

// Clash warnings from save. The server names the other message; this wording is fixed by the product brief.
export function clashText(clash){
 const name=clash?.other_name||clash?.name||'another message';
 const winner=clash?.winner_name||name;
 return 'This trigger is very close to one in '+name+'. Visitors saying this will get '+winner+'.';
}
export const clashTarget=clash=>clash?.other_id||clash?.id||'';

// The Test box result in plain words.
export function testSummary(result){
 const match=result?.match;
 if(!match)return {fires:false,title:'No next-step message would be sent for this wording.',detail:''};
 const reason=String(match.reason||'').trim();
 if(match.would_fire)return {fires:true,title:'Sends '+match.name,detail:reason};
 return {fires:false,title:'Matches '+match.name+', but it would not be sent now',detail:reason};
}
export const scoreText=score=>{const n=Number(score);return Number.isFinite(n)?Math.round((n<=1?n*100:n))+'% similar':'';};

// Versions newest first, each with a readable line.
export function historyRows(item){
 const rows=Array.isArray(item?.history)?[...item.history]:[];
 rows.sort((a,b)=>Number(b.version)-Number(a.version));
 return rows.map(row=>{const at=row.at?new Date(row.at):null;const when=at&&!Number.isNaN(at.getTime())?at.toLocaleDateString('en-GB')+' '+at.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}):'';
  return {version:row.version,line:'Version '+row.version+(when?', saved '+when:'')+(row.by?' by '+row.by:''),snapshot:row.snapshot||{}};});
}

export function filterMessages(messages,{query='',status='all'}={}){
 const needle=key(query);
 return (Array.isArray(messages)?messages:[]).filter(item=>(status==='all'||item.status===status)
  &&(!needle||key([item.name,...(item.triggers||[]),item.message].join(' ')).includes(needle)));
}
