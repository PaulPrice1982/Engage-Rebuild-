// v0.7 handoff stream: conversation and pipeline reporting.
//
// Funnel: visitors who opened the assistant, conversations, qualified leads, meetings booked, meetings held, won.
// The figures are computed in the background into one PipelineSummary per workspace: a small cube of daily counts by
// channel (text or voice), entry page and assigned person. Reports, filters and the CSV export read only that cube, so
// a dashboard request never scans conversations, and a visitor's reply is never slowed by reporting.
import {entity,atomic} from '../runtime/store.ts';
import {zoneParts,validTimezone} from './calendar.ts';
import {fail} from '../runtime/errors.ts';

export const STEPS=[['opened','Opened the assistant'],['conversations','Conversations'],['qualified','Qualified leads'],['booked','Meetings booked'],['held','Meetings held'],['won','Won']] as const;
export const STALE_MS=15*60000;
const WINDOW_DAYS=400;
const clean=(value:any,max=200)=>String(value??'').trim().slice(0,max);
const money=(value:any)=>{const n=Number(value);return Number.isFinite(n)&&n>=0?Math.round(n*100)/100:0;};
export const SYMBOLS:Record<string,string>={GBP:'£',EUR:'€',USD:'$'};
export const formatMoney=(value:number,currency='GBP')=>(SYMBOLS[currency]||currency+' ')+Number(value||0).toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});

// Entry page: the path of the page the conversation started on (or the site), never a query string.
export function entryPage(value:any){
 const text=clean(value,500);if(!text)return 'Unknown';
 try{const url=new URL(text);return (url.host+(url.pathname&&url.pathname!=='/'?url.pathname.replace(/\/$/,''):'')).slice(0,120);}catch{return text.split(/[?#]/)[0].slice(0,120)||'Unknown';}
}
const channelOf=(conversation:any)=>(conversation.chat_turns||[]).some((t:any)=>t?.channel==='voice')||conversation.voice_session||conversation.channel==='voice'?'voice':'text';

// Pure: daily cube rows from records. Dimensions are day, channel, page and person.
export function buildCube({opens=[],conversations=[],callbacks=[],leads=[],timezone='Europe/London',averageDealValue=0}:any){
 const tz=validTimezone(timezone)||'Europe/London',cells=new Map<string,any>();
 const dayOf=(iso:any)=>{const t=Date.parse(iso);return Number.isFinite(t)?zoneParts(new Date(t),tz).date:'';};
 const cell=(day:string,channel:string,page:string,person:string)=>{const key=[day,channel,page,person].join('\u0001');
  if(!cells.has(key))cells.set(key,{day,channel,page,person,opened:0,conversations:0,qualified:0,booked:0,held:0,no_show:0,won:0,pipeline_value:0,won_value:0});return cells.get(key);};
 for(const open of opens){const day=open.day||dayOf(open.created_date);if(day)cell(day,open.channel==='voice'?'voice':'text',entryPage(open.page_url),'').opened++;}
 const byConversation=(rows:any[])=>{const map=new Map<string,any[]>();for(const r of rows){if(!r.conversation_id)continue;if(!map.has(r.conversation_id))map.set(r.conversation_id,[]);map.get(r.conversation_id).push(r);}return map;};
 const callbackMap=byConversation(callbacks),leadMap=byConversation(leads);
 for(const c of conversations){
  if(c.test_harness||!(Number(c.message_count)>0||Number(c.visitor_message_count)>0))continue;
  const day=dayOf(c.created_date);if(!day)continue;
  const cbs=callbackMap.get(c.id)||[],lds=leadMap.get(c.id)||[];
  const person=clean(cbs.find((r:any)=>r.assigned_person_name)?.assigned_person_name||cbs.find((r:any)=>r.owner_host_name)?.owner_host_name||lds.find((r:any)=>r.owner_host_name)?.owner_host_name||c.team_route?.name||'',120);
  const row=cell(day,channelOf(c),entryPage(c.page_url||c.host_origin),person);
  row.conversations++;
  const records=[...cbs,...lds];
  if(!records.length)continue;
  row.qualified++;
  const lost=records.some((r:any)=>r.pipeline_outcome==='lost');
  const value=money(records.find((r:any)=>Number(r.deal_value)>0)?.deal_value)||money(averageDealValue);
  const booked=cbs.find((r:any)=>r.start&&r.status!=='Cancelled');
  if(booked){row.booked++;if(booked.meeting_outcome==='held')row.held++;if(booked.meeting_outcome==='no_show')row.no_show++;}
  if(records.some((r:any)=>r.pipeline_outcome==='won')){row.won++;row.won_value+=value;}
  else if(!lost)row.pipeline_value+=value;
 }
 return [...cells.values()].map(r=>({...r,pipeline_value:money(r.pipeline_value),won_value:money(r.won_value)})).sort((a,b)=>a.day<b.day?-1:a.day>b.day?1:0);
}

// Pure: the funnel for some cube rows, with the conversion rate from each step to the next.
export function funnel(rows:any[]){
 const totals:any={pipeline_value:0,won_value:0,no_show:0};for(const [key] of STEPS)totals[key]=0;
 for(const r of rows){for(const [key] of STEPS)totals[key]+=Number(r[key])||0;totals.pipeline_value+=Number(r.pipeline_value)||0;totals.won_value+=Number(r.won_value)||0;totals.no_show+=Number(r.no_show)||0;}
 const steps=STEPS.map(([key,label],index)=>{const previous=index?totals[STEPS[index-1][0]]:null;
  return {key,label,count:totals[key],conversion:index===0?null:previous>0?Math.round(totals[key]/previous*1000)/10:null};});
 return {steps,no_show:totals.no_show,pipeline_value:money(totals.pipeline_value),won_value:money(totals.won_value),overall:totals.opened>0?Math.round(totals.won/totals.opened*1000)/10:null};
}

export function periodStart(day:string,period:'week'|'month'){
 if(period==='month')return day.slice(0,7)+'-01';
 const date=new Date(day+'T12:00:00Z'),weekday=date.getUTCDay()||7;date.setUTCDate(date.getUTCDate()-weekday+1);return date.toISOString().slice(0,10);
}
const ddmmyyyy=(day:string)=>day.slice(8,10)+'/'+day.slice(5,7)+'/'+day.slice(0,4);
export function periodLabel(start:string,period:'week'|'month'){return period==='month'?new Date(start+'T12:00:00Z').toLocaleDateString('en-GB',{month:'long',year:'numeric',timeZone:'UTC'}):'Week of '+ddmmyyyy(start);}

// Pure: groups of the cube by period and an optional dimension (channel, page or person).
export function report(cube:any[],{period='week',dimension='',from='',to=''}:any={}){
 const p=period==='month'?'month':'week',dim=['channel','page','person'].includes(dimension)?dimension:'';
 const rows=cube.filter(r=>(!from||r.day>=from)&&(!to||r.day<=to)),groups=new Map<string,any[]>();
 for(const r of rows){const key=periodStart(r.day,p)+'\u0001'+(dim?(r[dim]||(dim==='person'?'Unassigned':'Unknown')):'All');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
 return {total:funnel(rows),groups:[...groups.entries()].map(([key,list])=>{const [start,group]=key.split('\u0001');return {period:start,label:periodLabel(start,p),group,...funnel(list)};}).sort((a,b)=>a.period<b.period?1:a.period>b.period?-1:a.group.localeCompare(b.group))};
}

const csvCell=(value:any)=>{const text=String(value??'');return /[",\r\n]/.test(text)?'"'+text.replace(/"/g,'""')+'"':text;};
export function reportCsv(result:any,currency='GBP'){
 const head=['Period','Group',...STEPS.map(([,label])=>label),...STEPS.slice(1).map(([,label],i)=>STEPS[i][1]+' to '+label.toLowerCase()+' (%)'),'No-shows','Pipeline value','Won value'];
 const line=(label:string,group:string,f:any)=>[label,group,...f.steps.map((s:any)=>s.count),...f.steps.slice(1).map((s:any)=>s.conversion===null?'':s.conversion.toFixed(1)),f.no_show,formatMoney(f.pipeline_value,currency),formatMoney(f.won_value,currency)];
 return [head,...result.groups.map((g:any)=>line(g.label,g.group,g)),line('Total','All',result.total)].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

// ---------------------------------------------------------------- background summary

const summaryRow=async(workspaceId:string)=>(await entity('PipelineSummary').filter({workspace_id:workspaceId},'-created_date',1))[0]||null;
export const pipelineSettings=(workspace:any)=>({average_deal_value:money(workspace.pipeline_average_deal_value),currency:['GBP','EUR','USD'].includes(workspace.pipeline_currency)?workspace.pipeline_currency:'GBP'});

export async function computeSummary(workspaceId:string,now=new Date()){
 return atomic('pipeline:'+workspaceId,async()=>{
  const workspace=await entity('Workspace').get(workspaceId),settings=pipelineSettings(workspace);
  const since=new Date(now.getTime()-WINDOW_DAYS*86400000).toISOString();
  const recent={workspace_id:workspaceId,created_date:{$gte:since}};
  const [opens,conversations,callbacks,leads]=await Promise.all([entity('PipelineEvent').filter(recent,'created_date',10000),entity('Conversation').filter(recent,'created_date',10000),entity('CallbackRequest').filter(recent,'created_date',10000),entity('LeadRequest').filter(recent,'created_date',10000)]);
  const cube=buildCube({opens,conversations,callbacks,leads,timezone:workspace.display_timezone||'Europe/London',averageDealValue:settings.average_deal_value});
  const meetings=callbacks.filter((r:any)=>r.start&&r.status!=='Cancelled'&&Date.parse(r.start)<=now.getTime()).sort((a:any,b:any)=>a.start<b.start?1:-1).slice(0,40)
   .map((r:any)=>({id:r.id,name:clean(r.name,120),start:r.start,timezone:r.timezone||'Europe/London',person:clean(r.assigned_person_name||r.owner_host_name||'',120),meeting_outcome:r.meeting_outcome||'',pipeline_outcome:r.pipeline_outcome||'',deal_value:money(r.deal_value)}));
  const values={workspace_id:workspaceId,computed_at:now.toISOString(),cube,meetings,currency:settings.currency,average_deal_value:settings.average_deal_value,source_counts:{conversations:conversations.length,callbacks:callbacks.length,leads:leads.length,opens:opens.length}};
  const before=await summaryRow(workspaceId);
  return before?entity('PipelineSummary').update(before.id,values):entity('PipelineSummary').create(values);
 });
}
const refreshing=new Map<string,Promise<any>>();
// Starts a background refresh unless one is already running in this process.
export function refreshInBackground(workspaceId:string){
 if(refreshing.has(workspaceId))return refreshing.get(workspaceId);
 const job=computeSummary(workspaceId).catch(()=>{console.warn(JSON.stringify({event:'pipeline_summary_failed',workspaceId}));return null;}).finally(()=>refreshing.delete(workspaceId));
 refreshing.set(workspaceId,job);return job;
}
// Reads the stored summary. A stale summary is returned as it is and refreshed in the background; only a workspace that
// has never had one waits for the first computation.
export async function readSummary(workspaceId:string,now=Date.now()){
 const row=await summaryRow(workspaceId);
 if(!row)return computeSummary(workspaceId);
 if(!(Date.parse(row.computed_at)>now-STALE_MS))refreshInBackground(workspaceId);
 return row;
}

// Staff or customer marks a meeting held or no-show, or a lead won or lost, with an optional value.
export async function markOutcome(workspace:any,{kind,id,meetingOutcome,pipelineOutcome,dealValue}:any){
 const entityName=kind==='lead'?'LeadRequest':'CallbackRequest';
 const row=await entity(entityName).get(String(id||'')).catch(()=>null);
 if(!row||row.workspace_id!==workspace.id)fail(404,'Record not found.');
 const values:any={};
 if(meetingOutcome!==undefined){if(kind==='lead'||!['held','no_show',''].includes(meetingOutcome))fail(400,'Choose held or no-show.');values.meeting_outcome=meetingOutcome;}
 if(pipelineOutcome!==undefined){if(!['won','lost',''].includes(pipelineOutcome))fail(400,'Choose won or lost.');values.pipeline_outcome=pipelineOutcome;}
 if(dealValue!==undefined){const n=Number(dealValue);if(dealValue!==''&&dealValue!==null&&(!Number.isFinite(n)||n<0||n>100000000))fail(400,'Enter a value of 0 or more.');values.deal_value=dealValue===''||dealValue===null?0:money(n);}
 if(!Object.keys(values).length)fail(400,'Nothing to change.');
 const after=await entity(entityName).update(row.id,values);
 refreshInBackground(workspace.id);
 return {before:{meeting_outcome:row.meeting_outcome||'',pipeline_outcome:row.pipeline_outcome||'',deal_value:money(row.deal_value)},after:{meeting_outcome:after.meeting_outcome||'',pipeline_outcome:after.pipeline_outcome||'',deal_value:money(after.deal_value)}};
}

// The widget reports that a visitor opened the assistant, at most once per visitor per day.
export async function recordOpen(workspace:any,{visitorKey,pageUrl,channel}:any,now=new Date()){
 const visitor=clean(visitorKey,64);if(!/^[A-Za-z0-9_-]{6,64}$/.test(visitor))return false;
 const day=zoneParts(now,validTimezone(workspace.display_timezone)||'Europe/London').date;
 return atomic('pipeline-open:'+workspace.id+':'+visitor,async()=>{
  if((await entity('PipelineEvent').filter({workspace_id:workspace.id,kind:'open',visitor_key:visitor,day},undefined,1)).length)return false;
  await entity('PipelineEvent').create({workspace_id:workspace.id,kind:'open',visitor_key:visitor,day,page_url:clean(pageUrl,500),channel:channel==='voice'?'voice':'text'});return true;
 });
}
