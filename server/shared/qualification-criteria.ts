// LEAD-01 intent and LEAD-02 qualification (Master Requirements v1.0). Each customer chooses which of six criteria
// matter (service, urgency, location, scope, timing and budget where relevant), which answers supply them and which are
// needed before an enquiry counts as a ready buyer. The outcome is a route, never a denial:
//  urgent        an urgent need, or a policy escalation in the conversation: the team sees it first
//  ready_buyer   every criterion the customer marked as needed is known and the visitor is ready to go ahead
//  research      everything else, including any unknown or declined answer: no pressure, follow up only on request
// Only answers the visitor confirmed are used (inferred values never count), a missing answer stays unknown, and a
// refusal to answer is recorded as declined and never lowers the route below research or blocks contact.
import {conceptFor} from './conversation-state.ts';

export const DIMENSIONS=['service','urgency','location','scope','timing','budget'] as const;
export type Dimension=typeof DIMENSIONS[number];
export const DIMENSION_LABELS:Record<Dimension,string>={service:'Service',urgency:'Urgency',location:'Location',scope:'Scope',timing:'Timing',budget:'Budget'};
const DEFAULT_KEYS:Record<Dimension,string[]>={service:['need','product','intended_use','service'],urgency:['urgency'],location:['handover_location','location','postcode'],
 scope:['scope','project_size','quantity'],timing:['timeframe','preferred_time'],budget:['budget_range','budget']};
export const DEFAULT_CRITERIA={version:1,dimensions:{
 service:{enabled:true,needed_for_ready:true,keys:DEFAULT_KEYS.service},
 urgency:{enabled:true,needed_for_ready:false,keys:DEFAULT_KEYS.urgency},
 location:{enabled:false,needed_for_ready:false,keys:DEFAULT_KEYS.location,service_area:[] as string[]},
 scope:{enabled:false,needed_for_ready:false,keys:DEFAULT_KEYS.scope},
 timing:{enabled:true,needed_for_ready:true,keys:DEFAULT_KEYS.timing},
 budget:{enabled:false,needed_for_ready:false,keys:DEFAULT_KEYS.budget},
},urgent_words:['urgent','emergency','today','asap','as soon as possible','immediately','same day'],
ready_words:['ready','right away','now','soon','this week','this month','within 1','1-3 months','1–3 months'],
research_words:['exploring','just looking','comparing','later','not sure','unsure','researching']};

// Answers that act as proxies for protected characteristics are never qualification criteria (LEAD-02).
const PROTECTED=/\b(?:age|date_of_birth|dob|gender|sex|race|ethnic|ethnicity|religion|faith|disab|pregnan|maternity|sexual|orientation|marital|nationality|health)\b/i;
const cleanList=(value:any,limit=12,max=60)=>(Array.isArray(value)?value:[]).map((item:any)=>String(item??'').trim().toLowerCase().slice(0,max)).filter(Boolean).slice(0,limit);

export function normaliseCriteria(raw:any){
 const errors:string[]=[];const base=DEFAULT_CRITERIA;const dimensions:any={};
 for(const key of DIMENSIONS){
  const input=raw?.dimensions?.[key]||{},fallback:any=base.dimensions[key];
  const keys=input.keys===undefined?fallback.keys:cleanList(input.keys,8,40).map(k=>k.replace(/[^a-z0-9_]/g,'_'));
  if(keys.some((k:string)=>PROTECTED.test(k.replace(/_/g,' '))))errors.push(DIMENSION_LABELS[key]+': answers about protected characteristics cannot be used to qualify enquiries.');
  if(input.enabled!==false&&input.enabled!==undefined&&!keys.length)errors.push(DIMENSION_LABELS[key]+': choose at least one answer that supplies it, or switch it off.');
  dimensions[key]={enabled:input.enabled===undefined?fallback.enabled:input.enabled===true,needed_for_ready:input.needed_for_ready===undefined?fallback.needed_for_ready:input.needed_for_ready===true,keys,
   ...(key==='location'?{service_area:input.service_area===undefined?[]:cleanList(input.service_area,40,60)}:{})};
  if(dimensions[key].needed_for_ready&&!dimensions[key].enabled)dimensions[key].needed_for_ready=false;
 }
 const words=(name:'urgent_words'|'ready_words'|'research_words')=>raw?.[name]===undefined?base[name]:cleanList(raw[name],20,40);
 return {criteria:{version:Math.max(1,Math.floor(Number(raw?.version)||1)),dimensions,urgent_words:words('urgent_words'),ready_words:words('ready_words'),research_words:words('research_words')},errors};
}
export const workspaceCriteria=(workspace:any)=>normaliseCriteria(workspace?.qualification_criteria||DEFAULT_CRITERIA).criteria;

// v0.7 booking reliability (L5): whole words only (a plural "s" is allowed), and a word straight after a negation does
// not count: "not now", "nowhere near" and "not today" are not ready or urgent.
const NEGATED=/(?:^| )(?:not|no|never|dont|don t|isnt|isn t|wont|won t|cant|can t)(?: [a-z0-9]+)? $/;
export const mentions=(value:string,words:string[])=>{const text=' '+String(value??'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9–\- ]+/g,' ').replace(/\s+/g,' ')+' ';
 return words.some(word=>{const w=String(word||'').toLowerCase().replace(/[’']/g,'').trim();if(!w)return false;
  for(const form of [' '+w+' ',' '+w+'s ']){let i=text.indexOf(form);while(i>=0){if(!NEGATED.test(text.slice(Math.max(0,i-24),i+1)))return true;i=text.indexOf(form,i+1);}}
  return false;});};
const readable=(value:any)=>Array.isArray(value)?value.join(', '):String(value??'').trim();

// answers: confirmed answers by question key (knownAnswers().map); state: the conversation's visitor state;
// conversation: for a policy escalation flag (urgent_at) or a safeguarding route.
export function evaluateQualification(criteria:any,{answers={},state=null,conversation=null}:{answers?:Record<string,any>,state?:any,conversation?:any}){
 const c=normaliseCriteria(criteria).criteria,facts=state?.facts||{};const dims:any={};const explanation:string[]=[];
 for(const key of DIMENSIONS){
  const config=c.dimensions[key];if(!config.enabled)continue;
  const found=config.keys.find((k:string)=>readable(answers[k]));
  const declined=!found&&config.keys.some((k:string)=>facts[conceptFor({key:k})]?.status==='declined');
  const value=found?readable(answers[found]).slice(0,200):'';
  dims[key]={status:found?'known':declined?'declined':'unknown',value,source:found||'',needed_for_ready:config.needed_for_ready};
  explanation.push(DIMENSION_LABELS[key]+': '+(found?'"'+value+'" (from '+found+')':declined?'the visitor preferred not to say; this does not count against them':'unknown; not asked or not answered yet'));
  if(key==='location'&&found&&config.service_area?.length&&!config.service_area.some((area:string)=>value.toLowerCase().includes(area)))explanation.push('Location is outside the listed service area, so the team should confirm whether they can help. It does not stop the enquiry.');
 }
 const stage=readable(answers.buying_stage).toLowerCase();
 const timing=dims.timing?.value||'',urgency=dims.urgency?.value||'';
 const urgent=!!conversation?.urgent_at||mentions(urgency,c.urgent_words)||mentions(timing,c.urgent_words);
 const missing=DIMENSIONS.filter(key=>dims[key]?.needed_for_ready&&dims[key].status!=='known');
 const researching=mentions(stage,c.research_words)||mentions(timing,c.research_words);
 const ready=!missing.length&&!researching&&(mentions(stage,c.ready_words)||mentions(timing,c.ready_words)||!dims.timing);
 const route=conversation?.safeguarding?'safe_escalation':urgent?'urgent':ready?'ready_buyer':'research';
 const why=route==='safe_escalation'?'A safeguarding signal was recorded, so the team should contact the visitor carefully and without any sales follow-up.':
  route==='urgent'?(conversation?.urgent_at?'The conversation was escalated as urgent under the sector policy.':'The visitor described the need as urgent.'):
  route==='ready_buyer'?'Every criterion needed for a ready buyer is known and the visitor is ready to go ahead.':
  missing.length?'Still unknown or not given: '+missing.map(key=>DIMENSION_LABELS[key]).join(', ')+'. Treated as research, not refused.':'The visitor is still exploring. Treated as research, not refused.';
 return {route,criteria_version:c.version,dimensions:dims,missing,explanation:[why,...explanation],evaluated_at:new Date().toISOString()};
}

// What each route means for the team and what the visitor is told (the confirmed next step, LEAD-05).
export const ROUTES:Record<string,{label:string,priority:'high'|'normal'|'low',teamAction:string,visitorStep:string}>={
 safe_escalation:{label:'Handle with care',priority:'high',teamAction:'Contact the visitor carefully. No sales follow-up.',visitorStep:'A member of the team will contact you. Nothing else is needed from you.'},
 urgent:{label:'Urgent',priority:'high',teamAction:'Contact the visitor first, today if possible.',visitorStep:'Your request is marked as urgent, so the team will see it first.'},
 ready_buyer:{label:'Ready to go ahead',priority:'normal',teamAction:'Confirm the booking or callback and next step with the visitor.',visitorStep:'The team will contact you to confirm the next step.'},
 // v0.7 QA D5: a time the calendar confirmed is a booking, high intent, not research.
 booked:{label:'Booked',priority:'normal',teamAction:'Get ready for the booked time and confirm anything they asked about.',visitorStep:'Your time is booked and confirmed. The team looks forward to speaking with you.'},
 research:{label:'Researching',priority:'low',teamAction:'Answer what the visitor asked. No pressure to commit.',visitorStep:'There is no obligation. The team will only follow up about what you asked.'},
};
