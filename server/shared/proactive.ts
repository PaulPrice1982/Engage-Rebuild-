// v0.7 Proactive messages (console: Growth > Proactive messages). A business writes short messages the assistant shows
// on its website when a visitor matches conditions (page, time, scroll, exit intent, campaign, device, opening hours and
// so on). Everything here is pure or a single read, so it can be tested without a browser:
//  - validation of what the console saves (limits, condition types, operators, plain-text only);
//  - the six ready-made templates;
//  - the compact configuration sent with the existing widget configuration (no extra request per page view). The
//    visitor's browser evaluates it in the embed script (src/lib/proactiveRuntime.js); the server never sees page events;
//  - impression, open, reply and lead counts per message and A/B variant.
// Nothing here logs message text, visitor data or credentials.
import {readPlatformSwitch,offReason} from './kill-switch.ts';
import {featureEntitled} from './entitlements.ts';
import {normaliseHours,settingsOf,DEFAULT_HOURS,validTimezone} from './calendar.ts';
import {memoryDigest,findMemorySource} from './visitor-memory.ts';
import {readState,currentFact} from './conversation-state.ts';

export const PROACTIVE_LIMITS={messages:20,name:80,text:280,quickReplies:4,quickReply:40,conditions:12,value:200,cooldownDays:365,priority:999};
// A typical configuration (a handful of messages) stays well under this; the hard cap protects page weight.
export const CONFIG_BUDGET_BYTES=5120;
export const CONFIG_HARD_CAP_BYTES=16384;
export const VARIANTS=['a','b'] as const;
export const EVENTS=['impression','open','reply','lead'] as const;
const EVENT_FIELD:Record<string,string>={impression:'impressions',open:'opens',reply:'replies',lead:'leads'};

const TEXT_OPS=['equals','contains','starts_with','pattern'];
const NUMBER_OPS=['gte','lte','eq'];
// Every condition the embed script understands. value: 'text' | 'number' | 'none' | list of allowed choices.
export const CONDITION_TYPES:Record<string,{label:string,ops:string[],value:any,max?:number,group:string}>={
 url:{label:'Page URL',ops:TEXT_OPS,value:'text',group:'Page'},
 title:{label:'Page title',ops:TEXT_OPS,value:'text',group:'Page'},
 referrer:{label:'Referrer',ops:[...TEXT_OPS,'present'],value:'text',group:'Page'},
 time_on_page:{label:'Time on page (seconds)',ops:['gte'],value:'number',max:3600,group:'Behaviour'},
 scroll:{label:'Scroll depth (%)',ops:['gte'],value:'number',max:100,group:'Behaviour'},
 exit_intent:{label:'Exit intent',ops:['is'],value:'none',group:'Behaviour'},
 idle:{label:'Idle time (seconds)',ops:['gte'],value:'number',max:3600,group:'Behaviour'},
 visitor:{label:'Visitor',ops:['is'],value:['new','returning'],group:'Visitor'},
 visits:{label:'Number of visits',ops:NUMBER_OPS,value:'number',max:1000,group:'Visitor'},
 pages:{label:'Pages viewed this visit',ops:NUMBER_OPS,value:'number',max:1000,group:'Visitor'},
 utm_source:{label:'Campaign source (utm_source)',ops:['equals','contains','present'],value:'text',group:'Campaign'},
 utm_medium:{label:'Campaign medium (utm_medium)',ops:['equals','contains','present'],value:'text',group:'Campaign'},
 utm_campaign:{label:'Campaign name (utm_campaign)',ops:['equals','contains','present'],value:'text',group:'Campaign'},
 utm_content:{label:'Campaign content (utm_content)',ops:['equals','contains','present'],value:'text',group:'Campaign'},
 ad_click:{label:'Ad click ID present',ops:['is'],value:['any','gclid','fbclid','li_fat_id'],group:'Campaign'},
 device:{label:'Device',ops:['is'],value:['mobile','tablet','desktop'],group:'Visitor'},
 basket:{label:'Basket abandonment (idle seconds)',ops:['gte'],value:'number',max:3600,group:'Commerce'},
 hours:{label:'Opening hours',ops:['is'],value:['inside','outside'],group:'Business'},
};
export const OPERATOR_LABELS:Record<string,string>={equals:'is',contains:'contains',starts_with:'starts with',pattern:'matches pattern (* means anything)',present:'is present',gte:'at least',lte:'at most',eq:'exactly',is:'is'};
export const VALUE_LABELS:Record<string,string>={new:'New visitor',returning:'Returning visitor',any:'Any ad click ID',gclid:'Google Ads (gclid)',fbclid:'Meta (fbclid)',li_fat_id:'LinkedIn (li_fat_id)',mobile:'Mobile',tablet:'Tablet',desktop:'Desktop',inside:'Inside opening hours',outside:'Outside opening hours'};
export const TOKENS=['{{page_title}}','{{business_name}}','{{first_name|there}}'];

// Six ready-made templates. Text is plain UK English; every template can be edited before it is turned on.
export const PROACTIVE_TEMPLATES=[
 {key:'pricing-help',name:'Pricing page help',text_a:'Comparing options? I can help you choose the right one.',text_b:'Questions about our prices? Ask me and I will answer straight away.',
  quick_replies:['Which option suits me?','Talk to someone'],match:'all',conditions:[{type:'url',op:'contains',value:'pricing'},{type:'time_on_page',op:'gte',value:20}],once_per_visitor:false,once_per_session:true,cooldown_days:3},
 {key:'returning-welcome',name:'Returning visitor welcome back',text_a:'Welcome back, {{first_name|there}}. Can I help you pick up where you left off?',text_b:'',
  quick_replies:['Yes, please'],match:'all',conditions:[{type:'visitor',op:'is',value:'returning'},{type:'time_on_page',op:'gte',value:5}],once_per_visitor:false,once_per_session:true,cooldown_days:7},
 {key:'exit-intent',name:'Exit intent: before you go',text_a:'Before you go, is there anything I can help you with?',text_b:'Leaving already? I can answer a quick question before you go.',
  quick_replies:['I have a question','Request a callback'],match:'all',conditions:[{type:'exit_intent',op:'is',value:''},{type:'pages',op:'gte',value:2}],once_per_visitor:false,once_per_session:true,cooldown_days:7},
 {key:'campaign-welcome',name:'Campaign landing welcome',text_a:'Welcome to {{business_name}}. Looking for something in particular? I can point you in the right direction.',text_b:'',
  quick_replies:[],match:'any',conditions:[{type:'utm_campaign',op:'present',value:''},{type:'ad_click',op:'is',value:'any'}],once_per_visitor:false,once_per_session:true,cooldown_days:1},
 {key:'idle-product',name:'Idle on product page',text_a:'Still deciding? I can answer any questions about {{page_title}}.',text_b:'',
  quick_replies:['Tell me more'],match:'all',conditions:[{type:'url',op:'contains',value:'product'},{type:'idle',op:'gte',value:30}],once_per_visitor:false,once_per_session:true,cooldown_days:2},
 {key:'out-of-hours',name:'Out of hours',text_a:'We are closed right now, but I can answer questions and arrange a callback for when we are open.',text_b:'',
  quick_replies:['Request a callback'],match:'all',conditions:[{type:'hours',op:'is',value:'outside'},{type:'time_on_page',op:'gte',value:10}],once_per_visitor:false,once_per_session:true,cooldown_days:1},
];

const list=(value:any)=>Array.isArray(value)?value:value?.items||[];
const clean=(value:any,limit:number)=>String(value??'').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim().slice(0,limit);
const plain=(value:any,limit:number)=>clean(value,limit).replace(/[<>]/g,'');
const whole=(value:any,min:number,max:number,fallback:number)=>{const n=Number(value);return Number.isFinite(n)?Math.min(max,Math.max(min,Math.round(n))):fallback;};

// Validates one condition. Returns {rule} or {error}.
export function validateCondition(input:any){
 const type=String(input?.type||''),spec=CONDITION_TYPES[type];
 if(!spec)return {error:'Choose a condition from the list.'};
 const op=String(input?.op||spec.ops[0]);
 if(!spec.ops.includes(op))return {error:'Choose how "'+spec.label+'" is compared.'};
 if(spec.value==='none'||op==='present')return {rule:{type,op,value:''}};
 if(spec.value==='number'){
  const n=Number(input?.value);
  if(!Number.isFinite(n)||n<0)return {error:'"'+spec.label+'" needs a number of 0 or more.'};
  return {rule:{type,op,value:Math.min(spec.max||100000,Math.round(n))}};
 }
 if(Array.isArray(spec.value)){
  const value=String(input?.value||'');
  if(!spec.value.includes(value))return {error:'Choose a value for "'+spec.label+'".'};
  return {rule:{type,op,value}};
 }
 const value=plain(input?.value,PROACTIVE_LIMITS.value);
 if(!value)return {error:'Enter a value for "'+spec.label+'".'};
 return {rule:{type,op,value}};
}

// Validates what the console saves. Returns {message} (fields to store) or {error}.
export function validateMessage(input:any,{routes=[] as any[]}:{routes?:any[]}={}){
 const name=plain(input?.name,PROACTIVE_LIMITS.name);
 if(!name)return {error:'Give the message a name.'};
 const text_a=plain(input?.text_a,PROACTIVE_LIMITS.text);
 if(text_a.length<2)return {error:'Write the message visitors will see.'};
 if(String(input?.text_a||'').trim().length>PROACTIVE_LIMITS.text)return {error:'Keep the message under '+PROACTIVE_LIMITS.text+' characters.'};
 const ab_test=input?.ab_test===true;
 const text_b=ab_test?plain(input?.text_b,PROACTIVE_LIMITS.text):'';
 if(ab_test&&text_b.length<2)return {error:'Write the second version (B) of the message, or turn off the A/B test.'};
 const rawReplies=(Array.isArray(input?.quick_replies)?input.quick_replies:String(input?.quick_replies||'').split('\n')).map((item:any)=>plain(item,PROACTIVE_LIMITS.quickReply)).filter(Boolean);
 if(rawReplies.length>PROACTIVE_LIMITS.quickReplies)return {error:'Use at most '+PROACTIVE_LIMITS.quickReplies+' quick-reply buttons.'};
 const quick_replies=[...new Set(rawReplies)];
 const rawConditions=Array.isArray(input?.conditions)?input.conditions:[];
 if(!rawConditions.length)return {error:'Add at least one condition, so the message is not shown to every visitor straight away.'};
 if(rawConditions.length>PROACTIVE_LIMITS.conditions)return {error:'Use at most '+PROACTIVE_LIMITS.conditions+' conditions.'};
 const conditions=[];
 for(const item of rawConditions){const checked=validateCondition(item);if(checked.error)return {error:checked.error};conditions.push(checked.rule);}
 let journey_route='',journey_label='';
 if(input?.journey_route){
  const route=routes.find((item:any)=>item?.id===input.journey_route);
  if(!route)return {error:'That Conversation Web journey is no longer published. Choose another journey or none.'};
  journey_route=String(route.id);journey_label=plain(route.label,80);
 }
 return {message:{
  name,enabled:input?.enabled===true,priority:whole(input?.priority,1,PROACTIVE_LIMITS.priority,10),
  text_a,text_b,ab_test,quick_replies,journey_route,journey_label,voice_invite:input?.voice_invite===true,
  match:input?.match==='any'?'any':'all',conditions,
  once_per_visitor:input?.once_per_visitor===true,once_per_session:input?.once_per_session!==false,
  cooldown_days:whole(input?.cooldown_days,0,PROACTIVE_LIMITS.cooldownDays,0),
  template_key:PROACTIVE_TEMPLATES.some(item=>item.key===input?.template_key)?String(input.template_key):'',
 }};
}

export function fromTemplate(key:string){
 const template=PROACTIVE_TEMPLATES.find(item=>item.key===key);
 if(!template)return null;
 const {key:template_key,...rest}=template;
 return {...structuredClone(rest),template_key,enabled:false,ab_test:!!template.text_b,priority:10,journey_route:'',voice_invite:false};
}

// ------------------------------------------------------------------ kill switch guard
// KILL-SWITCH GUARD (v0.7). The "kill" stream adds an assistant kill switch at the same time as this feature. Until its
// field name is merged, every likely spelling is honoured here, and a paused or non-active workspace counts as off.
// Proactive messages are never sent to a browser while this returns true. Replace the field list with the real field
// when the kill switch lands.
export function assistantSwitchedOff(workspace:any){
 if(!workspace||workspace.status!=='active')return true;
 if(workspace.customer_state&&workspace.customer_state!=='active')return true;
 // REVIEW-STAFF 14: the customer's own switch (Assistant on website) and an unfinished onboarding count too.
 if(offReason(workspace))return true;
 return workspace.assistant_enabled===false||workspace.enabled===false||workspace.kill_switch===true||workspace.assistant_off===true||workspace.killed===true;
}

// ------------------------------------------------------------------ compact configuration for the embed script

// Opening hours from the existing working hours (Calendar). With several hosts, any host's hours count as open.
// Without a calendar connection the calendar's own defaults apply (Monday to Friday, 09:00 to 17:00).
export function compactHours(connections:any[],workspace:any={}){
 const rows=connections.length?connections:[{working_hours:DEFAULT_HOURS,timezone:workspace.display_timezone}];
 const zone=validTimezone(rows[0]?.timezone)||validTimezone(workspace.display_timezone)||'Europe/London';
 const windows=new Set<string>();
 for(const row of rows)for(const item of settingsOf(row).working_hours)windows.add(item.weekday+','+item.start+','+item.end);
 if(!windows.size)for(const item of normaliseHours(DEFAULT_HOURS))windows.add(item.weekday+','+item.start+','+item.end);
 return {z:zone,w:[...windows].map(text=>text.split(',').map(Number)).sort((a,b)=>a[0]-b[0]||a[1]-b[1])};
}

const compactRule=(rule:any)=>rule.value===''?[rule.type,rule.op]:[rule.type,rule.op,rule.value];
export function compactMessage(row:any){
 const out:any={id:String(row.id),c:{a:row.match==='any'?'any':'all',r:(row.conditions||[]).map(compactRule)},t:row.ab_test&&row.text_b?[row.text_a,row.text_b]:[row.text_a]};
 if(row.quick_replies?.length)out.q=row.quick_replies;
 if(row.journey_route)out.j=row.journey_route;
 if(row.voice_invite)out.vo=1;
 out.f=[row.once_per_visitor?1:0,row.once_per_session===false?0:1,Number(row.cooldown_days)||0];
 return out;
}
export const configBytes=(config:any)=>Buffer.byteLength(JSON.stringify(config),'utf8');

// Builds the configuration from stored rows. Only enabled messages, highest priority first (1 is first); ties keep the
// oldest first. If an unusually large set passes the hard cap, the lowest-priority messages are left out.
export function buildProactiveConfig({workspace,messages,connections=[],firstName=''}:{workspace:any,messages:any[],connections?:any[],firstName?:string}){
 if(assistantSwitchedOff(workspace))return null;
 const enabled=messages.filter(row=>row&&row.enabled===true&&row.workspace_id===workspace.id&&row.text_a&&Array.isArray(row.conditions)&&row.conditions.length)
  .sort((a,b)=>(Number(a.priority)||10)-(Number(b.priority)||10)||String(a.created_date||'').localeCompare(String(b.created_date||'')))
  .slice(0,PROACTIVE_LIMITS.messages);
 if(!enabled.length)return null;
 const config:any={v:1,on:true,biz:plain(workspace.business_name,80),m:enabled.map(compactMessage)};
 if(enabled.some(row=>(row.conditions||[]).some((rule:any)=>rule.type==='hours')))config.h=compactHours(connections,workspace);
 while(config.m.length>1&&configBytes(config)>CONFIG_HARD_CAP_BYTES)config.m.pop();
 if(firstName)config.fn=firstName;
 return config;
}

// Returning visitor first name: only when the visitor ticked "Remember this conversation on this device" (the memory
// token is sent), the earlier conversation is still inside retention and not forgotten, and the visitor gave a name
// there. Only the first word, letters only. Never stored on the business's website.
export function firstNameFrom(value:any){
 const first=String(value||'').trim().split(/\s+/)[0]||'';
 return /^[\p{L}][\p{L}'-]{0,29}$/u.test(first)?first:'';
}

export async function rememberedFirstName(service:any,workspace:any,memoryToken:any){
 const digest=await memoryDigest(memoryToken);
 if(!digest)return '';
 const source=await findMemorySource(service,workspace,digest);
 return source?firstNameFrom(currentFact(readState(source),'contact.name')):'';
}

// A short in-process cache, so a busy page does not re-read the same settings on every page view. A save in this
// process clears it at once; other processes pick a change up within PROACTIVE_CACHE_MS.
export const PROACTIVE_CACHE_MS=30_000;
const cache=new Map<string,{at:number,rows:any[],connections:any[]}>();
export const clearProactiveCache=(workspaceId?:string)=>{if(workspaceId)cache.delete(workspaceId);else cache.clear();};
export async function readProactiveRows(service:any,workspace:any,{now=Date.now()}:any={}){
 const hit=cache.get(workspace.id);
 if(hit&&now-hit.at<PROACTIVE_CACHE_MS)return hit;
 const rows=list(await service.entities.ProactiveMessage.filter({workspace_id:workspace.id},'priority',PROACTIVE_LIMITS.messages*2).catch(()=>[]));
 const needsHours=rows.some((row:any)=>row.enabled===true&&(row.conditions||[]).some((rule:any)=>rule.type==='hours'));
 const connections=needsHours?list(await service.entities.CalendarConnection.filter({workspace_id:workspace.id},'-created_date',20).catch(()=>[])):[];
 const entry={at:now,rows,connections};
 if(cache.size>5000)cache.clear();
 cache.set(workspace.id,entry);
 return entry;
}

// ------------------------------------------------------------------ Conversation Web journey start

// The published Conversation Web routes a message can start. Labels only; the graph itself stays on the server.
export function journeyRoutes(config:any){
 const graph=config?.meta?.conversation_web;
 return (Array.isArray(graph?.routes)?graph.routes:[]).filter((route:any)=>route?.id&&route?.entry).map((route:any)=>({id:String(route.id),label:String(route.label||route.id)}));
}
// When a visitor engages with a proactive message linked to a journey, the first turn enters that route, unless the
// conversation is already on a route or the visitor's own words chose one. Returns the route or null.
export function proactiveRouteEntry(graph:any,proactive:any,position:any){
 const id=typeof proactive?.route==='string'?proactive.route:'';
 if(!id||position?.route)return null;
 const route=(graph?.routes||[]).find((item:any)=>item?.id===id);
 return route&&(graph?.nodes||[]).some((node:any)=>node?.id===route.entry)?route:null;
}

// ------------------------------------------------------------------ counts

export const emptyStats=()=>({a:{impressions:0,opens:0,replies:0,leads:0},b:{impressions:0,opens:0,replies:0,leads:0}});
export function statsByMessage(rows:any[]){
 const out:Record<string,any>={};
 for(const row of rows){
  if(!row?.message_id||!VARIANTS.includes(row.variant))continue;
  const entry=out[row.message_id]||=emptyStats();
  for(const field of Object.values(EVENT_FIELD))entry[row.variant][field]+=Number(row[field])||0;
 }
 return out;
}
// Adds one event under a per-message lock, so concurrent visitors never overwrite each other's counts.
export async function recordProactiveEvent(service:any,{workspaceId,messageId,variant,event,lock=(_key:string,work:any)=>work()}:any){
 const field=EVENT_FIELD[event];
 if(!field||!VARIANTS.includes(variant))return {error:'Unknown event.',status:400};
 return lock('proactive-stat:'+messageId,async()=>{
  const existing=list(await service.entities.ProactiveStat.filter({workspace_id:workspaceId,message_id:messageId,variant},'-created_date',1))[0];
  const now=new Date().toISOString();
  if(existing)await service.entities.ProactiveStat.update(existing.id,{[field]:(Number(existing[field])||0)+1,updated_at:now});
  else await service.entities.ProactiveStat.create({workspace_id:workspaceId,message_id:messageId,variant,impressions:0,opens:0,replies:0,leads:0,[field]:1,updated_at:now});
  return {ok:true};
 });
}

// What getWidgetConfig adds to the existing widget configuration. Null when nothing is switched on, the assistant is
// off, or anything fails: proactive messages must never stop the chat from loading.
export async function proactiveForWidget(service:any,workspace:any,{memoryToken=undefined}:any={}){
 try{
  // v0.7 day-one gating: only for customers Detent staff have given Proactive messages, and never while the platform
  // switch is off (REVIEW-STAFF 14).
  if(assistantSwitchedOff(workspace)||!featureEntitled(workspace,'proactive_v1'))return null;
  if(!(await readPlatformSwitch(service)).on)return null;
  const {rows,connections}=await readProactiveRows(service,workspace);
  if(!rows.some((row:any)=>row.enabled===true))return null;
  const usesName=rows.some((row:any)=>row.enabled===true&&/\{\{\s*first_name/.test(String(row.text_a||'')+String(row.text_b||'')));
  const firstName=usesName&&memoryToken?await rememberedFirstName(service,workspace,memoryToken).catch(()=>''):'';
  return buildProactiveConfig({workspace,messages:rows,connections,firstName});
 }catch{return null;}
}
