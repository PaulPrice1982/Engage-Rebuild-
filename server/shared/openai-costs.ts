// v0.7 cost (spec v3.2 B1, P5b): actual OpenAI spend from the organisation Costs API.
//   GET https://api.openai.com/v1/organization/costs?start_time=&end_time=&bucket_width=1d&group_by=project_id&group_by=line_item
// The response is a page ({object:'page', data:[bucket], has_more, next_page}); each bucket has start_time and
// end_time (Unix seconds, one UTC day) and results [{amount:{value,currency}, line_item, project_id}].
//
// The admin key comes from OPENAI_ADMIN_KEY in the environment only. It is passed in the Authorization header and
// nowhere else: never logged, never stored, never put in an error message, a prompt or the database.
// Imported rows (ProviderCostDaily) are one per day, project and line item. Each run re-imports the last few days in
// full (OpenAI revises recent days), replacing that day's rows, so running it twice changes nothing.
export const COSTS_URL='https://api.openai.com/v1/organization/costs';
const DAY=86400;
export const adminKeyConfigured=(env:any=process.env)=>typeof env.OPENAI_ADMIN_KEY==='string'&&env.OPENAI_ADMIN_KEY.trim().length>0;

export type CostLine={date:string,project_id:string,line_item:string,amount:number,currency:string};
// Turns one Costs API page into per-day lines. Throws on a response that is not the documented shape.
export function parseCostsPage(page:any):{days:string[],lines:CostLine[],hasMore:boolean,nextPage:string|null}{
 if(!page||page.object!=='page'||!Array.isArray(page.data))throw Error('The OpenAI Costs API returned an unexpected response.');
 const days:string[]=[],lines:CostLine[]=[];
 for(const bucket of page.data){
  if(!Number.isFinite(bucket?.start_time))throw Error('The OpenAI Costs API returned a bucket without a start time.');
  const date=new Date(bucket.start_time*1000).toISOString().slice(0,10);days.push(date);
  for(const result of Array.isArray(bucket.results)?bucket.results:[]){
   const amount=Number(result?.amount?.value);if(!Number.isFinite(amount))continue;
   lines.push({date,project_id:String(result.project_id||''),line_item:String(result.line_item||''),amount,currency:String(result?.amount?.currency||'usd').toLowerCase()});
  }
 }
 return {days,lines,hasMore:page.has_more===true,nextPage:typeof page.next_page==='string'&&page.next_page?page.next_page:null};
}
// Sums lines with the same day, project, line item and currency (a page boundary can split a day's results).
export function mergeLines(lines:CostLine[]){
 const map=new Map<string,CostLine>();
 for(const line of lines){const key=[line.date,line.project_id,line.line_item,line.currency].join('|');const prev=map.get(key);map.set(key,prev?{...prev,amount:prev.amount+line.amount}:{...line});}
 return [...map.values()];
}
export function costsRequestUrl(startTime:number,endTime:number,page?:string|null){
 const params=new URLSearchParams({start_time:String(startTime),end_time:String(endTime),bucket_width:'1d',limit:'31'});
 params.append('group_by','project_id');params.append('group_by','line_item');
 if(page)params.set('page',page);
 return COSTS_URL+'?'+params.toString();
}
// Fetches every page for the window. Errors name the HTTP status only.
export async function fetchCosts({key,fetchImpl=fetch,startTime,endTime,maxPages=20}:{key:string,fetchImpl?:typeof fetch,startTime:number,endTime:number,maxPages?:number}){
 const days:string[]=[],lines:CostLine[]=[];let page:string|null=null;
 for(let n=0;n<maxPages;n++){
  let response:Response;
  try{response=await fetchImpl(costsRequestUrl(startTime,endTime,page),{headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},signal:AbortSignal.timeout(30000)});}
  catch{throw Error('The OpenAI Costs API could not be reached.');}
  if(!response.ok)throw Error('The OpenAI Costs API returned HTTP '+response.status+(response.status===401||response.status===403?' (check that OPENAI_ADMIN_KEY is an organisation admin key).':'.'));
  let body:any;try{body=await response.json();}catch{throw Error('The OpenAI Costs API returned an unreadable response.');}
  const parsed=parseCostsPage(body);days.push(...parsed.days);lines.push(...parsed.lines);
  if(!parsed.hasMore||!parsed.nextPage)return {days:[...new Set(days)].sort(),lines:mergeLines(lines)};
  page=parsed.nextPage;
 }
 throw Error('The OpenAI Costs API returned more pages than expected.');
}
// Stores the lines: for every day the API returned a bucket for, that day's rows are replaced.
export async function storeCosts(service:any,{days,lines}:{days:string[],lines:CostLine[]},now=new Date()){
 const imported_at=now.toISOString();let rows=0;
 for(const date of days){
  await service.entities.ProviderCostDaily.deleteMany({provider:'openai',date});
  for(const line of lines.filter(item=>item.date===date)){
   await service.entities.ProviderCostDaily.create({key:['openai',date,line.project_id,line.line_item,line.currency].join('|'),provider:'openai',date,project_id:line.project_id,line_item:line.line_item,amount:line.amount,currency:line.currency,imported_at});rows++;
  }
 }
 return rows;
}
// One import run: the last `days` UTC days up to the end of today. Records the run (never the key) in
// ProviderCostImport. Returns the run record.
export async function importOpenAICosts(service:any,{env=process.env,fetchImpl=fetch,now=new Date(),days=7,trigger='schedule',lock=(_key:string,work:()=>Promise<any>)=>work()}:{env?:any,fetchImpl?:typeof fetch,now?:Date,days?:number,trigger?:string,lock?:(key:string,work:()=>Promise<any>)=>Promise<any>}={}){
 if(!adminKeyConfigured(env))return {status:'pending_key'};
 const today=Math.floor(now.getTime()/1000/DAY)*DAY,span=Math.max(1,Math.min(31,Math.round(days)||7)),startTime=today-(span-1)*DAY,endTime=today+DAY;
 const from_date=new Date(startTime*1000).toISOString().slice(0,10),to_date=new Date((endTime-DAY)*1000).toISOString().slice(0,10);
 const clock=Date.now(),finished=()=>new Date(now.getTime()+Date.now()-clock).toISOString();
 const run=await service.entities.ProviderCostImport.create({provider:'openai',status:'running',started_at:now.toISOString(),from_date,to_date,trigger});
 try{
  const fetched=await fetchCosts({key:String(env.OPENAI_ADMIN_KEY).trim(),fetchImpl,startTime,endTime});
  const rows=await lock('provider-costs:openai',()=>storeCosts(service,fetched,now));
  return service.entities.ProviderCostImport.update(run.id,{status:'ok',finished_at:finished(),buckets:fetched.days.length,rows});
 }catch(error:any){
  // Messages are written above and never contain the key; anything else is replaced by a generic message.
  const message=/^The OpenAI Costs API /.test(String(error?.message))?String(error.message):'The OpenAI cost import failed.';
  return service.entities.ProviderCostImport.update(run.id,{status:'failed',finished_at:finished(),error:message});
 }
}
