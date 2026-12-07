// v0.7 cost (spec v3.2 B1, P5, P6): estimated and actual provider cost, for the Provider costs page and the margin
// view built by the billing stream.
//
//  estimatedCost(service, workspaceId, month, currency)
//    Estimated provider cost of one customer for one calendar month in the customer's time zone (P4): every
//    AgentUsage and VoiceUsage record of the month, priced at the rate valid on the day it was recorded (provider
//    rate table), split into voice, text and unclassified. Records that cannot be priced are counted in
//    unpricedCount and never added as zero. USD is converted at the daily ECB reference rate (P6); rateDate is the
//    date of that rate. Where the customer has its own OpenAI project, `actual` carries the imported OpenAI cost.
//
//  platformCosts(service, month, currency)
//    Platform actual OpenAI spend (imported from the Costs API) against the platform estimate of OpenAI usage, per UTC
//    day and for the month, with the gap as a percentage of actual; plus each customer's estimate for the month.
//
// Staff only (Command Centre). Nothing here runs on a visitor's request.
import {usageChannel,usageCostUsd,usageExchangeRate,usdTo,type ExchangeRate} from './usage-cost.ts';
import {loadRateTable,modelKey,type RateTable} from './provider-rates.ts';
import {adminKeyConfigured} from './openai-costs.ts';

export const CHANNELS=['voice','text','unclassified'] as const;
const MONTH=/^(\d{4})-(0[1-9]|1[0-2])$/;
export const validMonth=(month:unknown)=>typeof month==='string'&&MONTH.test(month);
export const currentMonth=(now=new Date())=>now.toISOString().slice(0,7);

// Offset of a time zone from UTC at an instant, in milliseconds.
function zoneOffset(instant:number,timeZone:string){
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone,hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(new Date(instant)).map(p=>[p.type,p.value]));
 return Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day),Number(parts.hour),Number(parts.minute),Number(parts.second))-Math.floor(instant/1000)*1000;
}
const zonedMidnight=(year:number,month:number,timeZone:string)=>{const guess=Date.UTC(year,month-1,1);let at=guess-zoneOffset(guess,timeZone);at=guess-zoneOffset(at,timeZone);return at;};
// The month as UTC instants: from local midnight on the 1st to local midnight on the 1st of the next month.
export function monthBounds(month:string,timeZone='Europe/London'){
 if(!validMonth(month))throw Error('Choose a month.');
 let zone=timeZone;try{new Intl.DateTimeFormat('en-GB',{timeZone:zone});}catch{zone='Europe/London';}
 const [year,m]=month.split('-').map(Number),next=m===12?[year+1,1]:[year,m+1];
 return {from:new Date(zonedMidnight(year,m,zone)).toISOString(),to:new Date(zonedMidnight(next[0],next[1],zone)).toISOString(),timeZone:zone};
}
export const utcMonthBounds=(month:string)=>monthBounds(month,'UTC');
export function monthDays(month:string){const [y,m]=month.split('-').map(Number),count=new Date(Date.UTC(y,m,0)).getUTCDate();return Array.from({length:count},(_,i)=>month+'-'+String(i+1).padStart(2,'0'));}

export async function readRows(entity:any,filter:any,cap=200000){const rows:any[]=[];for(let skip=0;skip<cap;skip+=1000){const batch=await entity.filter(filter,'id',1000,skip);rows.push(...batch);if(batch.length<1000)return {rows,truncated:false};}return {rows,truncated:true};}

type Bucket={usd:number,priced:number,unpriced:number};
const bucket=():Bucket=>({usd:0,priced:0,unpriced:0});
// Prices usage records. VoiceUsage rows (legacy standard voice requests) carry no measurement, so they are always
// Unpriced voice usage.
export function estimateUsage(usage:any[],voice:any[],table:RateTable){
 const perChannel=Object.fromEntries(CHANNELS.map(c=>[c,bucket()])) as Record<typeof CHANNELS[number],Bucket>;
 const unpriced=new Map<string,{provider:string,model:string,operation:string,count:number}>();
 const miss=(provider:string,model:string,operation:string)=>{const key=provider+'|'+model+'|'+operation;const row=unpriced.get(key)||{provider,model,operation,count:0};row.count++;unpriced.set(key,row);};
 for(const row of usage){
  const channel=perChannel[usageChannel(row)],cost=usageCostUsd(row,table);
  if(cost===null){channel.unpriced++;miss(String(row.provider||''),modelKey(row.model),String(row.operation||''));}
  else{channel.usd+=cost;channel.priced++;}
 }
 for(const row of voice){perChannel.voice.unpriced++;miss('openai','standard voice',String(row.operation||'voice'));}
 const totalUsd=CHANNELS.reduce((n,c)=>n+perChannel[c].usd,0),unpricedCount=CHANNELS.reduce((n,c)=>n+perChannel[c].unpriced,0);
 return {totalUsd,perChannel,unpricedCount,unpricedByModel:[...unpriced.values()].sort((a,b)=>b.count-a.count)};
}

const conversion=(currency:string,fx:ExchangeRate|null)=>{
 const code=String(currency||'GBP').toUpperCase();
 if(!['GBP','EUR','AUD','USD'].includes(code))throw Error('Choose GBP, EUR, AUD or USD.');
 const factor=usdTo(code,fx);
 return {currency:code,factor,rateDate:code==='USD'?null:fx?.date||null,available:factor!==null};
};
const money=(usd:number,factor:number|null)=>factor===null?null:usd*factor;

// Sum of imported actual cost rows (USD only; any other currency is reported separately, not converted twice).
export function sumActual(rows:any[]){let usd=0,other=0;for(const row of rows){if(String(row.currency||'usd').toLowerCase()==='usd')usd+=Number(row.amount)||0;else other++;}return {usd,otherCurrencyRows:other};}

export async function estimatedCost(service:any,workspaceId:string,month:string,currency='GBP',opts:{rates?:RateTable,fx?:ExchangeRate|null,lock?:any}={}){
 const workspace=await service.entities.Workspace.get(workspaceId);
 const {from,to,timeZone}=monthBounds(month,workspace?.display_timezone||'Europe/London');
 const range={workspace_id:workspaceId,created_date:{$gte:from,$lt:to}};
 const [usage,voice]=await Promise.all([readRows(service.entities.AgentUsage,range),readRows(service.entities.VoiceUsage,range)]);
 const table=opts.rates||await loadRateTable(service,{lock:opts.lock});
 const fx=opts.fx!==undefined?opts.fx:await usageExchangeRate();
 const conv=conversion(currency,fx);
 const estimate=estimateUsage(usage.rows,voice.rows,table);
 let actual=null;
 if(workspace?.openai_project_id){
  const days=monthDays(month);
  const rows=(await readRows(service.entities.ProviderCostDaily,{provider:'openai',project_id:workspace.openai_project_id,date:{$gte:days[0],$lte:days[days.length-1]}})).rows;
  const sum=sumActual(rows);
  actual={projectId:workspace.openai_project_id,totalUsd:sum.usd,total:money(sum.usd,conv.factor),days:new Set(rows.map(r=>r.date)).size,otherCurrencyRows:sum.otherCurrencyRows,note:'OpenAI only, by UTC day.'};
 }
 const perChannel=Object.fromEntries(CHANNELS.map(c=>[c,{amount:money(estimate.perChannel[c].usd,conv.factor),usd:estimate.perChannel[c].usd,priced:estimate.perChannel[c].priced,unpriced:estimate.perChannel[c].unpriced}]));
 return {workspaceId,month,timeZone,period:{from,to},currency:conv.currency,currencyAvailable:conv.available,
  total:money(estimate.totalUsd,conv.factor),voice:money(estimate.perChannel.voice.usd,conv.factor),text:money(estimate.perChannel.text.usd,conv.factor),
  totalUsd:estimate.totalUsd,perChannel,unpricedCount:estimate.unpricedCount,unpricedByModel:estimate.unpricedByModel,
  rateDate:conv.rateDate,exchangeRate:conv.factor,actual,truncated:usage.truncated||voice.truncated};
}

const gap=(estimated:number,actual:number)=>actual>0?(estimated-actual)/actual*100:null;
const utcDay=(value:string)=>new Date(value).toISOString().slice(0,10);
export async function platformCosts(service:any,month:string,currency='GBP',opts:{rates?:RateTable,fx?:ExchangeRate|null,lock?:any,env?:any}={}){
 if(!validMonth(month))throw Error('Choose a month.');
 const table=opts.rates||await loadRateTable(service,{lock:opts.lock});
 const fx=opts.fx!==undefined?opts.fx:await usageExchangeRate();
 const conv=conversion(currency,fx),days=monthDays(month);
 // Read a little either side of the UTC month so each customer's own time-zone month is complete.
 const utc=utcMonthBounds(month),wideFrom=new Date(Date.parse(utc.from)-15*3600000).toISOString(),wideTo=new Date(Date.parse(utc.to)+15*3600000).toISOString();
 const [usage,voice,actualRows,workspaces,imports]=await Promise.all([
  readRows(service.entities.AgentUsage,{created_date:{$gte:wideFrom,$lt:wideTo}}),
  readRows(service.entities.VoiceUsage,{created_date:{$gte:wideFrom,$lt:wideTo}}),
  readRows(service.entities.ProviderCostDaily,{provider:'openai',date:{$gte:days[0],$lte:days[days.length-1]}}),
  readRows(service.entities.Workspace,{},20000),
  service.entities.ProviderCostImport.filter({provider:'openai'},'-created_date',5).catch(()=>[]),
 ]);
 // Daily: platform-wide OpenAI estimate (every workspace, shared platform calls included) against OpenAI actual.
 const byDay=new Map(days.map(date=>[date,{date,estimatedUsd:0,unpriced:0,actualUsd:0,imported:false}]));
 const inUtcMonth=(row:any)=>row.created_date>=utc.from&&row.created_date<utc.to;
 const openaiRows=usage.rows.filter(row=>row.provider==='openai'&&inUtcMonth(row));
 for(const row of openaiRows){const day=byDay.get(utcDay(row.created_date));if(!day)continue;const cost=usageCostUsd(row,table);if(cost===null)day.unpriced++;else day.estimatedUsd+=cost;}
 // A day is imported when a successful run covered it, even if OpenAI reported no cost that day.
 const okRuns=await service.entities.ProviderCostImport.filter({provider:'openai',status:'ok'},'-created_date',500).catch(()=>[]);
 for(const day of byDay.values())if(okRuns.some((run:any)=>run.from_date<=day.date&&day.date<=run.to_date))day.imported=true;
 for(const row of actualRows.rows){const day=byDay.get(row.date);if(!day)continue;day.imported=true;if(String(row.currency||'usd').toLowerCase()==='usd')day.actualUsd+=Number(row.amount)||0;}
 const dailyRows=[...byDay.values()].map(day=>({...day,estimated:money(day.estimatedUsd,conv.factor),actual:day.imported?money(day.actualUsd,conv.factor):null,gapPercent:day.imported?gap(day.estimatedUsd,day.actualUsd):null}));
 const imported=dailyRows.filter(day=>day.imported);
 const monthEstimatedUsd=dailyRows.reduce((n,d)=>n+d.estimatedUsd,0),importedEstimateUsd=imported.reduce((n,d)=>n+d.estimatedUsd,0),monthActualUsd=imported.reduce((n,d)=>n+d.actualUsd,0);
 // Customers: each on its own time-zone month.
 const projectActual=new Map<string,number>();for(const row of actualRows.rows)if(row.project_id&&String(row.currency||'usd').toLowerCase()==='usd')projectActual.set(row.project_id,(projectActual.get(row.project_id)||0)+(Number(row.amount)||0));
 const unprojected=actualRows.rows.filter(row=>!row.project_id).reduce((n,row)=>n+(String(row.currency||'usd').toLowerCase()==='usd'?Number(row.amount)||0:0),0);
 const customers=workspaces.rows.filter(ws=>ws.id&&ws.customer_state!=='deleted').map(ws=>{
  const {from,to}=monthBounds(month,ws.display_timezone||'Europe/London');const own=(row:any)=>row.workspace_id===ws.id&&row.created_date>=from&&row.created_date<to;
  const estimate=estimateUsage(usage.rows.filter(own),voice.rows.filter(own),table);
  const actualUsd=ws.openai_project_id?projectActual.get(ws.openai_project_id)??0:null;
  return {id:ws.id,name:ws.business_name||ws.id,openaiProjectId:ws.openai_project_id||'',totalUsd:estimate.totalUsd,total:money(estimate.totalUsd,conv.factor),
   voice:money(estimate.perChannel.voice.usd,conv.factor),text:money(estimate.perChannel.text.usd,conv.factor),unclassified:money(estimate.perChannel.unclassified.usd,conv.factor),
   unpricedCount:estimate.unpricedCount,actualUsd,actual:actualUsd===null?null:money(actualUsd,conv.factor)};
 }).sort((a,b)=>b.totalUsd-a.totalUsd||String(a.name).localeCompare(String(b.name)));
 const unpricedOpenAI=estimateUsage(openaiRows,[],table).unpricedByModel;
 const last=imports[0]||null,lastOk=imports.find((row:any)=>row.status==='ok')||null;
 return {month,currency:conv.currency,currencyAvailable:conv.available,rateDate:conv.rateDate,exchangeRate:conv.factor,
  days:dailyRows,
  totals:{estimatedUsd:monthEstimatedUsd,estimated:money(monthEstimatedUsd,conv.factor),importedDays:imported.length,
   comparedEstimatedUsd:importedEstimateUsd,comparedEstimated:money(importedEstimateUsd,conv.factor),
   actualUsd:monthActualUsd,actual:imported.length?money(monthActualUsd,conv.factor):null,
   gapPercent:imported.length?gap(importedEstimateUsd,monthActualUsd):null,unpriced:dailyRows.reduce((n,d)=>n+d.unpriced,0),
   unattributedActualUsd:unprojected,unattributedActual:money(unprojected,conv.factor)},
  unpricedByModel:unpricedOpenAI,customers,
  importStatus:{keyConfigured:adminKeyConfigured(opts.env||process.env),last:last&&{status:last.status,started_at:last.started_at,finished_at:last.finished_at||'',error:last.error||'',from_date:last.from_date,to_date:last.to_date,rows:last.rows??null},lastSuccessAt:lastOk?.finished_at||''},
  truncated:usage.truncated||voice.truncated||actualRows.truncated};
}
