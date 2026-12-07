// v0.7 handoff stream: team calendars and meeting routing.
//
// Named people (existing users, or bookable staff without a login) each have their own working hours, the services or
// meeting types they take, and either their own connected calendar (Outlook or Google, through the same per-account
// connection the callback calendar already uses) or an internal Engage calendar of their own.
// Routing, in order: the named owner when the visitor is a known lead with an owner; the first matching rule (by service
// or meeting type, or by a visitor answer such as location, budget band or existing customer); otherwise round-robin
// among every active person who takes the service. The routed person is pinned on the conversation, so the slots
// offered and the booking made come from the same person.
// With no team calendars set (routing off or no active people) the callback config is returned unchanged: the existing
// single-calendar behaviour stays the default.
import {entity,atomic} from '../runtime/store.ts';
import {hoursText,validTimezone} from './calendar.ts';
import {readState,currentContacts} from './conversation-state.ts';
import {sendEmail} from '../runtime/integrations.ts';
import {fail} from '../runtime/errors.ts';

const clean=(value:any,max=120)=>String(value??'').trim().slice(0,max);
const lower=(value:any)=>clean(value,254).toLowerCase();
const EMAIL=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID=/^[A-Za-z0-9_-]{1,64}$/;
export const PROVIDERS=['outlook','google-calendar'];

// ---------------------------------------------------------------- validation

export function normalisePerson(input:any){
 const name=clean(input.name),email=lower(input.email),userEmail=lower(input.user_email);
 if(!name)fail(400,'Enter a name for each person.');
 if(email&&!EMAIL.test(email))fail(400,name+': enter a valid email address.');
 if(userEmail&&!EMAIL.test(userEmail))fail(400,name+': enter a valid sign-in email.');
 const timezone=input.timezone?validTimezone(input.timezone):'';if(input.timezone&&!timezone)fail(400,name+': choose a valid time zone, such as Europe/London.');
 const calendar=input.calendar==='own'?'own':'workspace',provider=PROVIDERS.includes(input.calendar_provider)?input.calendar_provider:'';
 if(calendar==='own'&&(!userEmail||!provider))fail(400,name+': choose the sign-in and calendar for their own connected calendar.');
 return {name,email,user_email:userEmail,active:input.active!==false,timezone,hours:hoursText(input.hours||[]),
  services:[...new Set<string>((Array.isArray(input.services)?input.services:[]).map((s:any)=>clean(s,80)).filter(Boolean))].slice(0,30),calendar,calendar_provider:calendar==='own'?provider:''};
}
export function normaliseRules(rules:any[],personIds:string[]){
 return (Array.isArray(rules)?rules:[]).slice(0,40).map((rule:any,index:number)=>{
  const type=['service','answer'].includes(rule?.type)?rule.type:fail(400,'Rule '+(index+1)+': choose a rule type.');
  const people=[...new Set<string>((rule.people||[]).map(String))].filter(id=>personIds.includes(id));
  if(!people.length)fail(400,'Rule '+(index+1)+': choose at least one person.');
  const out:any={id:ID.test(String(rule.id||''))?String(rule.id):'r'+(index+1),type,people};
  if(type==='service'){out.service=clean(rule.service,80);if(!out.service)fail(400,'Rule '+(index+1)+': enter the service or meeting type.');}
  else{out.question_key=clean(rule.question_key,60);out.answer=clean(rule.answer,120);if(!out.question_key||!out.answer)fail(400,'Rule '+(index+1)+': enter the question and the answer to match.');}
  return out;
 });
}

// ---------------------------------------------------------------- routing (pure)

const same=(a:any,b:any)=>lower(a)!==''&&lower(a)===lower(b);
const takes=(person:any,service:string)=>!person.services?.length||!service||person.services.some((s:any)=>same(s,service));
export function pickRoundRobin(eligible:any[],previousId:string){
 if(!eligible.length)return null;
 const index=eligible.findIndex(p=>p.id===previousId);
 return eligible[(index+1)%eligible.length];
}
// Returns {person,reason,cursorKey,eligible} or null when nobody is eligible (the default calendar is used).
export function routeMeeting({people,routing,service='',answers={},ownerEmail='',cursors={}}:any){
 const active=(people||[]).filter((p:any)=>p.active!==false);
 if(!active.length)return null;
 if(ownerEmail){const owner=active.find((p:any)=>same(p.email,ownerEmail)||same(p.user_email,ownerEmail));if(owner)return {person:owner,reason:'owner',cursorKey:'',eligible:[owner]};}
 for(const rule of routing?.rules||[]){
  const matched=rule.type==='service'?same(rule.service,service):Object.entries(answers||{}).some(([key,value])=>same(key,rule.question_key)&&(same(value,rule.answer)||lower(value).includes(lower(rule.answer))));
  if(!matched)continue;
  const eligible=active.filter((p:any)=>rule.people.includes(p.id));
  if(eligible.length)return {person:pickRoundRobin(eligible,cursors[rule.id]||''),reason:rule.type==='service'?'service':'answer',cursorKey:rule.id,eligible};
 }
 if(routing?.fallback==='none')return null;
 const eligible=active.filter((p:any)=>takes(p,service));
 if(!eligible.length)return null;
 const key='all:'+lower(service||'any');
 return {person:pickRoundRobin(eligible,cursors[key]||''),reason:'round_robin',cursorKey:key,eligible};
}

// ---------------------------------------------------------------- data

export const peopleFor=(workspaceId:string)=>entity('TeamPerson').filter({workspace_id:workspaceId},'name',200);
export const routingFor=async(workspaceId:string)=>(await entity('TeamRouting').filter({workspace_id:workspaceId},'-created_date',1))[0]||null;
export async function teamCalendarsActive(workspaceId:string){
 const routing=await routingFor(workspaceId);
 if(routing?.enabled!==true)return false;
 return (await peopleFor(workspaceId)).some((p:any)=>p.active!==false);
}
// The calendar a routed person's bookings go into.
export async function personCalendar(workspace:any,person:any){
 if(person.calendar==='own'&&person.calendar_account_id&&PROVIDERS.includes(person.calendar_provider)){
  const connected=(await entity('OAuthConnection').filter({account_id:person.calendar_account_id,provider:person.calendar_provider},undefined,1)).length>0;
  if(connected)return {provider:person.calendar_provider,host_account_id:person.calendar_account_id,own:true};
 }
 return {provider:'internal',host_account_id:'internal:'+workspace.id+':'+person.id,own:false};
}

// A known lead with an owner: the most recent request from the same email in this workspace that has an owner.
export async function leadOwner(workspaceId:string,email:string){
 const address=lower(email);if(!EMAIL.test(address))return '';
 for(const kind of ['CallbackRequest','LeadRequest']){
  const rows=await entity(kind).filter({workspace_id:workspaceId,email:address},'-created_date',20).catch(()=>[]);
  const owned=rows.find((r:any)=>r.owner_host);if(owned)return lower(owned.owner_host);
 }
 return '';
}

// Routes once per conversation and pins the result (round-robin cursors advance once, under the workspace routing lock).
export async function assignMeetingRoute(workspace:any,conversationId:string,{service='',answers={},email=''}:any){
 return atomic('team-routing:'+workspace.id,async()=>{
  const conversation=await entity('Conversation').get(conversationId);
  const people=await peopleFor(workspace.id),routing=await routingFor(workspace.id);
  if(routing?.enabled!==true)return null;
  const pinned=conversation.team_route?.person_id&&people.find((p:any)=>p.id===conversation.team_route.person_id&&p.active!==false);
  if(pinned)return {person:pinned,reason:conversation.team_route.reason};
  const ownerEmail=await leadOwner(workspace.id,email);
  const route=routeMeeting({people,routing,service,answers,ownerEmail,cursors:routing.cursors||{}});
  if(!route)return null;
  if(route.cursorKey)await entity('TeamRouting').update(routing.id,{cursors:{...(routing.cursors||{}),[route.cursorKey]:route.person.id}});
  await entity('Conversation').update(conversation.id,{team_route:{person_id:route.person.id,name:route.person.name,email:route.person.email||route.person.user_email||'',reason:route.reason,at:new Date().toISOString()}});
  return route;
 });
}

const serviceOf=(conversation:any,answers:any)=>clean(answers?.service||answers?.meeting_type||answers?.service_type||conversation?.team_route_service||conversation?.service_label||conversation?.guided_request_type||'',80);

// Hook for the callback and booking path (manageCallbacks): the config for the routed person, or the config unchanged.
export async function routedCallbackConfig(workspace:any,conversation:any,config:any,answers:any={}){
 if(!await teamCalendarsActive(workspace.id))return config;
 const contacts=currentContacts(readState(conversation));
 const route=await assignMeetingRoute(workspace,conversation.id,{service:serviceOf(conversation,answers),answers,email:answers?.email||contacts.email||''});
 if(!route)return config;
 const person=route.person,assigned={id:person.id,name:person.name,email:person.email||person.user_email||'',reason:route.reason};
 if(config.provider==='manual')return {...config,assigned_person:assigned};
 const calendar=await personCalendar(workspace,person);
 return {...config,provider:calendar.provider,host_account_id:calendar.host_account_id,hours:person.hours?.length?person.hours:config.hours,timezone:person.timezone||config.timezone,assigned_person:assigned};
}

// The booking and the lead record the assigned person, and the person gets the confirmation by email.
export async function recordAssignment(workspace:any,row:any,assigned:any){
 if(!assigned?.id||!row?.id||row.assigned_person_id===assigned.id)return row;
 const updated=await entity('CallbackRequest').update(row.id,{assigned_person_id:assigned.id,assigned_person_name:assigned.name,assigned_person_email:assigned.email,assignment_reason:assigned.reason||'',owner_host:assigned.email||row.owner_host||'',owner_host_name:assigned.name});
 await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:'Assigned to '+assigned.name,actor_id:'system'});
 if(assigned.email&&EMAIL.test(assigned.email)){
  const when=row.start?new Intl.DateTimeFormat('en-GB',{timeZone:row.timezone||'Europe/London',dateStyle:'full',timeStyle:'short'}).format(new Date(row.start))+' ('+(row.timezone||'Europe/London')+')':'no time chosen yet; please arrange one';
  const kind=row.appointment_kind==='appointment'?'appointment':'callback';
  try{await sendEmail({to:assigned.email,subject:'New '+kind+' booked with you: '+clean(row.name||'Website visitor'),body:'Hello '+assigned.name+',\n\nA '+kind+' from the '+clean(workspace.business_name||'website',120)+' assistant has been assigned to you.\n\nWhen: '+when+'\nName: '+clean(row.name)+'\nEmail: '+clean(row.email,254)+'\nTelephone: '+clean(row.phone,40)+'\n\nReference: '+row.id});
   await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:'Assigned person notified by email',actor_id:'system'});}
  catch{await entity('CallbackActivity').create({workspace_id:workspace.id,request_id:row.id,action:'Assigned person email failed',actor_id:'system'});}
 }
 return updated;
}

// ---------------------------------------------------------------- settings

export async function teamSettings(workspace:any){
 const [people,routing]=await Promise.all([peopleFor(workspace.id),routingFor(workspace.id)]);
 const connections=await Promise.all(people.map(async(p:any)=>p.calendar==='own'?(await personCalendar(workspace,p)).own:false));
 return {people:people.map((p:any,i:number)=>({id:p.id,name:p.name,email:p.email||'',user_email:p.user_email||'',active:p.active!==false,timezone:p.timezone||'',hours:p.hours||[],services:p.services||[],calendar:p.calendar||'workspace',calendar_provider:p.calendar_provider||'',calendar_connected:connections[i]})),
  routing:{enabled:routing?.enabled===true,rules:routing?.rules||[],fallback:routing?.fallback||'round_robin'}};
}
// Own calendars use the per-account calendar connection; only a workspace user can lend theirs.
async function accountFor(workspace:any,email:string){
 const team=[workspace.owner_email,...(workspace.admin_emails||[]),...(workspace.member_emails||[])].map(lower);
 if(!team.includes(lower(email)))fail(400,'Only a workspace user can connect their own calendar.');
 const account=(await entity('AuthAccount').filter({email:lower(email)},undefined,1))[0];
 return account?.id||'';
}
export async function savePerson(workspace:any,input:any,actor:string){
 const values:any={...normalisePerson(input),workspace_id:workspace.id,updated_by:clean(actor,254)};
 values.calendar_account_id=values.calendar==='own'?await accountFor(workspace,values.user_email):'';
 return atomic('team-routing:'+workspace.id,async()=>{
  if(input.id){const before=await entity('TeamPerson').get(String(input.id)).catch(()=>null);if(!before||before.workspace_id!==workspace.id)fail(404,'Person not found.');return {before,after:await entity('TeamPerson').update(before.id,values)};}
  if((await peopleFor(workspace.id)).length>=100)fail(400,'A workspace can have up to 100 team calendar people.');
  return {before:null,after:await entity('TeamPerson').create(values)};
 });
}
export async function removePerson(workspace:any,id:string){
 return atomic('team-routing:'+workspace.id,async()=>{
  const before=await entity('TeamPerson').get(String(id)).catch(()=>null);if(!before||before.workspace_id!==workspace.id)fail(404,'Person not found.');
  await entity('TeamPerson').delete(before.id);
  const routing=await routingFor(workspace.id);
  if(routing)await entity('TeamRouting').update(routing.id,{rules:(routing.rules||[]).map((r:any)=>({...r,people:r.people.filter((p:string)=>p!==before.id)})).filter((r:any)=>r.people.length)});
  return before;
 });
}
export async function saveRouting(workspace:any,input:any,actor:string){
 return atomic('team-routing:'+workspace.id,async()=>{
  const ids=(await peopleFor(workspace.id)).map((p:any)=>p.id),before=await routingFor(workspace.id);
  const values={workspace_id:workspace.id,enabled:input.enabled===true,rules:normaliseRules(input.rules||[],ids),fallback:input.fallback==='none'?'none':'round_robin',updated_by:clean(actor,254)};
  const after=before?await entity('TeamRouting').update(before.id,values):await entity('TeamRouting').create({...values,cursors:{}});
  return {before,after};
 });
}
