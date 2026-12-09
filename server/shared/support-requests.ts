// v0.7 staff console (item 15): the support queue with SLA timers, ported from the Revenue Office design
// (server/services/support.ts there). Customers raise a request from the portal; Detent staff see one queue across
// customers, reply (the customer sees it in the portal and is emailed), assign, change severity, close and reopen.
// Each severity has a first-response and a resolution deadline, in UK business hours (09:00 to 17:00, Monday to
// Friday) or around the clock, from the owner-tunable settings in shared/customer-care-settings.ts.
import {randomBytes} from 'node:crypto';
import {mkdir,readFile,rm,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {SEVERITY_IDS,SEVERITY_LABELS,type CareSettings,type Severity} from './customer-care-settings.ts';
export const SUPPORT_CATEGORIES:Record<string,string>={question:'A question',fault:'Something is not working',voice:'Voice or the website launcher',leads:'Leads, callbacks or the calendar',account:'Access or account',feature:'A suggestion',other:'Something else'};
export const SUPPORT_TZ='Europe/London';
const DAY_START=9*60,DAY_END=17*60,STEP=15*60*1000;
const local=new Intl.DateTimeFormat('en-GB',{timeZone:SUPPORT_TZ,weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function businessMinute(at:Date){
 const parts=Object.fromEntries(local.formatToParts(at).map(p=>[p.type,p.value]));
 if(parts.weekday==='Sat'||parts.weekday==='Sun')return false;
 const minutes=Number(parts.hour)*60+Number(parts.minute);
 return minutes>=DAY_START&&minutes<DAY_END;
}
// Adds hours on the request's clock. Business hours step in quarter hours, as Revenue Office does.
export function addSupportHours(start:Date,hours:number,clock:'business'|'24x7'){
 if(clock==='24x7')return new Date(start.getTime()+hours*3600000);
 let remaining=Math.round(hours*4),t=new Date(Math.ceil(start.getTime()/STEP)*STEP),guard=0;
 while(remaining>0&&guard++<200000){if(businessMinute(t))remaining--;t=new Date(t.getTime()+STEP);}
 return t;
}
export function supportHoursBetween(a:Date,b:Date,clock:'business'|'24x7'){
 if(clock==='24x7')return Math.max(0,(b.getTime()-a.getTime())/3600000);
 let n=0;for(let t=new Date(Math.ceil(a.getTime()/STEP)*STEP);t<b&&n<80000;t=new Date(t.getTime()+STEP))if(businessMinute(t))n++;
 return n/4;
}
export function deadlines(from:Date,severity:Severity,settings:CareSettings){
 const target=settings.support.severities[severity];
 return {first_response_due_at:addSupportHours(from,target.first_response_hours,target.clock).toISOString(),resolution_due_at:addSupportHours(from,target.resolution_hours,target.clock).toISOString()};
}
// A first view of severity from the customer's words; staff can change it. Same idea as Revenue Office classify().
export function classifySeverity(text:string,category=''):Severity{
 const s=String(text||'').toLowerCase();
 if(/(another|someone else'?s|other compan\w*'?s?) (customer'?s? )?(data|leads|conversations)|data (breach|leak)|security (incident|issue)|(assistant|launcher|chat|site|widget) is (down|offline|not (showing|loading))|nobody can (log ?in|sign ?in)|wrong (prices?|facts?)/.test(s))return 'P1';
 if(category==='feature'||/(feature request|would be (nice|good|great)|suggest|could you add|can you add|wish(list)?|idea)/.test(s))return 'P4';
 if(/(error|broken|not working|doesn'?t work|failing|failed|won'?t (load|open|connect)|stopped|stuck|no (leads|emails|bookings))/.test(s))return 'P2';
 return 'P3';
}
const clean=(value:any,max:number)=>String(value??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,'').trim().slice(0,max);
export function requestInput(raw:any){
 const subject=clean(raw?.subject,160).replace(/\n+/g,' '),description=clean(raw?.description,5000),category=String(raw?.category||'');
 if(subject.length<4)return {error:'Give the request a short subject.'};
 if(description.length<10)return {error:'Describe what happened in a sentence or two.'};
 if(!(category in SUPPORT_CATEGORIES))return {error:'Choose what the request is about.'};
 return {subject,description,category};
}
// In-console help (09/12/2026): "Talk to a person" in Ask Detent raises an ordinary support request (source
// 'ask_detent'). The help conversation and the screen the customer was on are sanitised and length-bounded here, and
// written into the description so the request reads the same in the staff queue, the customer's Support page and the
// staff alert. handoff_key is a per-attempt id from the browser: a second press or a retry returns the same request.
export const HANDOFF_TURNS=12,HANDOFF_TURN_CHARS=1200,HANDOFF_EXTRA_CHARS=2000;
export function helpHandoff(raw:any,screenName:(id:string)=>string=()=>''){
 const key=String(raw?.handoffKey||'');
 if(!/^[A-Za-z0-9-]{16,80}$/.test(key))return {error:'Start the request again from Ask Detent.'};
 const screen=/^[a-z]{2,20}$/.test(String(raw?.screen||''))&&screenName(String(raw.screen))?String(raw.screen):'';
 // The transcript comes from the customer's browser, not from a server record, so the request labels it that way.
 const transcript=(Array.isArray(raw?.transcript)?raw.transcript:[]).slice(-HANDOFF_TURNS).map((turn:any)=>({role:turn?.role==='assistant'?'assistant':'customer',text:clean(turn?.content??turn?.text,HANDOFF_TURN_CHARS)})).filter((turn:any)=>turn.text);
 if(!transcript.some((turn:any)=>turn.role==='customer'))return {error:'Ask your question in Ask Detent first, so Detent can see what you need.'};
 const extra=clean(raw?.extra,HANDOFF_EXTRA_CHARS);
 const head=['Raised from Ask Detent, the help assistant in the portal.',screen?'Screen: '+screenName(screen)+'.':'',extra?'\nMore detail from the customer:\n'+extra:''].filter(Boolean).join('\n');
 const lines=transcript.map((turn:any)=>(turn.role==='assistant'?'Ask Detent: ':'Customer: ')+turn.text);
 // Oldest turns go first when the description would pass 5,000 characters; the latest question always stays.
 while(lines.length>1&&(head+'\n\nAsk Detent conversation (as shown in the customer\'s browser):\n'+lines.join('\n\n')).length>5000)lines.shift();
 const description=(head+'\n\nAsk Detent conversation (as shown in the customer\'s browser):\n'+lines.join('\n\n')).slice(0,5000);
 // Severity is suggested from the customer's own words, never the help text Ask Detent quoted back.
 const customerWords=[extra,...transcript.filter((turn:any)=>turn.role==='customer').map((turn:any)=>turn.text)].join(' ');
 return {key,screen,transcript,description,customerWords};
}
// Where a request stands against both deadlines.
export function slaView(row:any,settings:CareSettings,now=new Date()){
 const severity=(SEVERITY_IDS as readonly string[]).includes(row.severity)?row.severity as Severity:'P3';
 const target=settings.support.severities[severity],created=new Date(row.created_date||row.raised_at||now);
 const leg=(dueAt:string,doneAt:string,hours:number)=>{
  const due=dueAt?new Date(dueAt):null,done=doneAt?new Date(doneAt):null,end=done||now;
  const used=Math.round(supportHoursBetween(created,end,target.clock)*100)/100;
  return {target_hours:hours,due_at:due?.toISOString()||'',done_at:done?.toISOString()||'',hours_used:used,met:done&&due?done<=due:null,breached:due?end>due:false,
   remaining_hours:due&&!done?Math.max(0,Math.round((hours-used)*100)/100):null,warning:!done&&!!due&&end<=due&&used>=hours*settings.support.warn_at/100};
 };
 return {severity,clock:target.clock,first_response:leg(row.first_response_due_at,row.first_response_at,target.first_response_hours),resolution:leg(row.resolution_due_at,row.resolved_at,target.resolution_hours)};
}
export const referenceFor=(now=new Date())=>'SR-'+now.toISOString().slice(2,10).replaceAll('-','')+'-'+randomBytes(3).toString('hex').toUpperCase();
export function newMessage(author:string,role:'customer'|'staff',body:string){
 return {id:randomBytes(8).toString('hex'),author:clean(author,254),role,body:clean(body,5000),at:new Date().toISOString()};
}
// Screenshots go to private storage (STORAGE_PATH/support/<workspace>/), never into the database. PNG, JPEG or WebP,
// checked by their first bytes, up to 3 MB.
export const SCREENSHOT_MAX=3*1024*1024;
const supportRoot=()=>path.resolve(process.env.STORAGE_PATH||'var/uploads','support');
function imageType(bytes:Buffer){
 if(bytes.length>8&&bytes.subarray(0,8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])))return 'png';
 if(bytes.length>3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'jpg';
 if(bytes.length>12&&bytes.subarray(0,4).toString('ascii')==='RIFF'&&bytes.subarray(8,12).toString('ascii')==='WEBP')return 'webp';
 return '';
}
const safeWorkspace=(id:string)=>/^[A-Za-z0-9_-]{1,80}$/.test(id)?id:'';
export async function saveScreenshot(workspaceId:string,dataUrl:any){
 const match=/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl||''));
 if(!match||!safeWorkspace(workspaceId))return {error:'Attach a PNG, JPEG or WebP screenshot.'};
 const bytes=Buffer.from(match[2],'base64');
 if(bytes.length>SCREENSHOT_MAX)return {error:'The screenshot must be 3 MB or smaller.'};
 const type=imageType(bytes);if(!type)return {error:'Attach a PNG, JPEG or WebP screenshot.'};
 const key=randomBytes(24).toString('hex')+'.'+type,dir=path.join(supportRoot(),workspaceId);
 await mkdir(dir,{recursive:true});await writeFile(path.join(dir,key),bytes,{flag:'wx'});
 return {key};
}
export async function readScreenshot(workspaceId:string,key:string){
 if(!safeWorkspace(workspaceId)||!/^[a-f0-9]{48}\.(png|jpg|webp)$/.test(String(key||'')))return null;
 const bytes=await readFile(path.join(supportRoot(),workspaceId,key)).catch(()=>null);if(!bytes)return null;
 const mime=key.endsWith('.png')?'image/png':key.endsWith('.webp')?'image/webp':'image/jpeg';
 return 'data:'+mime+';base64,'+bytes.toString('base64');
}
// Audit #45: a whole-customer erasure removes the customer's screenshot folder.
export async function purgeSupportScreenshots(workspaceId:string){
 if(!safeWorkspace(String(workspaceId||'')))throw Error('Invalid workspace.');
 await rm(path.join(supportRoot(),workspaceId),{recursive:true,force:true});
}
// The view a customer gets: their own request, the conversation and the deadlines, without staff assignment details.
export function customerView(row:any,settings:CareSettings,now=new Date()){
 const sla=slaView(row,settings,now);
 return {id:row.id,reference:row.reference,subject:row.subject,description:row.description,category:row.category,severity:row.severity,status:row.status,raised_by:row.raised_by,created_date:row.created_date,
  has_screenshot:!!row.screenshot_key,source:row.source||'',help_screen:row.help_screen||'',messages:(row.messages||[]).map((m:any)=>({id:m.id,role:m.role,author:m.role==='staff'?'Detent support':m.author,body:m.body,at:m.at})),
  first_response_due_at:row.first_response_due_at,resolved_at:row.resolved_at||'',closed_at:row.closed_at||'',awaiting:row.awaiting||'',response_breached:sla.first_response.breached&&!row.first_response_at};
}
export function staffView(row:any,settings:CareSettings,now=new Date(),names:Record<string,string>={}){
 return {...row,business_name:names[row.workspace_id]||'',has_screenshot:!!row.screenshot_key,screenshot_key:undefined,sla:slaView(row,settings,now)};
}
const hours=(ms:number)=>Math.round(ms/36000)/100;
const median=(values:number[])=>{if(!values.length)return null;const s=[...values].sort((a,b)=>a-b),m=Math.floor(s.length/2);return Math.round((s.length%2?s[m]:(s[m-1]+s[m])/2)*100)/100;};
// 90-day performance: first response and resolution against the SLA, by severity. Times are in the request's clock
// hours (business hours for business-hours severities), so they compare directly with the targets.
export function supportPerformance(rows:any[],settings:CareSettings,now=new Date(),days=90){
 const since=now.getTime()-days*86400000;
 const out:Record<string,any>={};
 for(const id of SEVERITY_IDS)out[id]={severity:id,name:SEVERITY_LABELS[id].name,target_first_hours:settings.support.severities[id].first_response_hours,target_resolution_hours:settings.support.severities[id].resolution_hours,clock:settings.support.severities[id].clock,
  raised:0,responded:0,first_met:0,first_hours:[] as number[],resolved:0,resolution_met:0,resolution_hours:[] as number[],open_breached:0};
 for(const row of rows){
  if(Date.parse(row.created_date)<since)continue;
  const v=slaView(row,settings,now),o=out[v.severity];o.raised++;
  if(row.first_response_at){o.responded++;if(v.first_response.met)o.first_met++;o.first_hours.push(v.first_response.hours_used);}
  if(row.resolved_at){o.resolved++;if(v.resolution.met)o.resolution_met++;o.resolution_hours.push(v.resolution.hours_used);}
  if(row.status!=='closed'&&((!row.first_response_at&&v.first_response.breached)||v.resolution.breached))o.open_breached++;
 }
 const bySeverity=SEVERITY_IDS.map(id=>{const o=out[id];return {...o,first_hours:undefined,resolution_hours:undefined,median_first_hours:median(o.first_hours),median_resolution_hours:median(o.resolution_hours),
  first_on_time_percent:o.responded?Math.round(o.first_met/o.responded*100):null,resolution_on_time_percent:o.resolved?Math.round(o.resolution_met/o.resolved*100):null};});
 const sum=(key:string)=>bySeverity.reduce((n,o:any)=>n+o[key],0);
 return {days,bySeverity,totals:{raised:sum('raised'),responded:sum('responded'),first_met:sum('first_met'),resolved:sum('resolved'),resolution_met:sum('resolution_met'),open_breached:sum('open_breached'),
  first_on_time_percent:sum('responded')?Math.round(sum('first_met')/sum('responded')*100):null,resolution_on_time_percent:sum('resolved')?Math.round(sum('resolution_met')/sum('resolved')*100):null}};
}
export {hours as msToHours};
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
// Background tick: marks first-response and resolution breaches once each and tells the staff alert addresses.
export async function tickSupport(service:any,settings:CareSettings,{now=new Date(),notify}:{now?:Date,notify?:(subject:string,lines:string[],relatedId:string)=>Promise<void>}={}){
 let flagged=0;
 for(const status of ['open','answered']){
  for(const row of list(await service.entities.SupportRequest.filter({status},'id',1000))){
   const v=slaView(row,settings,now),patch:any={};
   if(!row.first_response_at&&v.first_response.breached&&!row.first_response_breached_at)patch.first_response_breached_at=now.toISOString();
   if(!row.resolved_at&&v.resolution.breached&&!row.resolution_breached_at)patch.resolution_breached_at=now.toISOString();
   if(!row.first_response_at&&v.first_response.warning&&!row.first_response_warned_at)patch.first_response_warned_at=now.toISOString();
   if(!Object.keys(patch).length)continue;
   await service.entities.SupportRequest.update(row.id,patch);flagged++;
   if(notify&&(patch.first_response_breached_at||patch.resolution_breached_at))await notify('SLA missed: support request '+row.reference+' ('+row.severity+')',[patch.first_response_breached_at?'The first response time for '+row.reference+' has passed without a reply.':'The resolution time for '+row.reference+' has passed.','Open Support in the Command Centre to reply.'],row.id).catch(()=>{});
  }
 }
 return flagged;
}
