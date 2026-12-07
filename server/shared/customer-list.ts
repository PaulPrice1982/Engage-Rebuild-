// v0.7 scale: the staff Customers list, searched, filtered, sorted and paged on the server.
//
// Before v0.7 the page loaded the newest 100 workspaces (whole documents) and filtered them in the browser, so with
// more than 100 customers the rest could not be found at all, and the company-record summaries stopped at 1,000.
// Now the server reads only the few fields the filters and sorts need, for every customer (a few hundred bytes each,
// key-paged), applies the same rules as the page did (src/pages/AdminCustomers.jsx matchesRecord), and returns one
// page of whole workspaces with their company-record summaries.
import {customerSummary} from './customer-record.ts';

export const PAGE_SIZES=[25,50,100];
export const LIST_SORTS=['newest','oldest','name','health'];
const WORKSPACE_FIELDS=['business_name','owner_email','contact_email','customer_state','status','onboarding','business_address','primary_contact_name','contact_phone','website_url','sector'];
const PROFILE_FIELDS=['workspace_id','legal_name','trading_name','account_manager','tags','lifecycle_stage','region'];
const RANK:Record<string,number>={red:0,amber:1,green:2,unknown:3};

// Every row matching `filter`, a page of `size` at a time by id (no OFFSET), with only `fields`.
export async function selectAll(entity:any,filter:any,fields:string[],size=2000){
 const out:any[]=[];let last='';
 for(;;){const rows=await entity.select(last?{...filter,id:{$gt:last}}:filter,fields,'id',size);out.push(...rows);if(rows.length<size)return out;last=String(rows[rows.length-1].id);}
}
export const stateFilter=(state:string)=>state==='archived'?{customer_state:{$in:['archived','deleted']}}:state==='suspended'?{customer_state:'suspended'}:{customer_state:{$nin:['archived','deleted']}};

export type ListQuery={search?:string,state?:string,stage?:string,manager?:string,tag?:string,region?:string,riskOnly?:boolean,sort?:string,page?:number,pageSize?:number};
export function cleanQuery(raw:any):Required<ListQuery>{
 const text=(v:any,n=120)=>String(v??'').trim().slice(0,n);
 const pageSize=PAGE_SIZES.includes(Number(raw?.pageSize))?Number(raw.pageSize):50;
 return {search:text(raw?.search,200),state:['current','suspended','archived'].includes(raw?.state)?raw.state:'current',stage:text(raw?.stage,40),manager:text(raw?.manager,254),tag:text(raw?.tag,40),region:text(raw?.region,20),
  riskOnly:raw?.riskOnly===true,sort:LIST_SORTS.includes(raw?.sort)?raw.sort:'newest',page:Math.max(1,Math.floor(Number(raw?.page))||1),pageSize};
}
// The page's rule, unchanged (src/pages/AdminCustomers.jsx matchesRecord).
export function matches(ws:any,r:any,q:Required<ListQuery>){
 if(q.stage&&r.lifecycle_stage!==q.stage)return false;
 if(q.manager&&(q.manager==='none'?!!r.account_manager:r.account_manager!==q.manager))return false;
 if(q.tag&&!(r.tags||[]).some((item:string)=>item.toLowerCase()===q.tag.toLowerCase()))return false;
 if(q.region&&r.region!==q.region)return false;
 return [ws.business_name,ws.owner_email,r.trading_name,r.legal_name,r.account_manager,...(r.tags||[])].join(' ').toLowerCase().includes(q.search.toLowerCase());
}
export const atRiskHealth=(h:any)=>h?.rating==='red'||h?.at_risk_suggested===true;

export async function listCustomers(service:any,raw:any){
 const q=cleanQuery(raw),E=service.entities;
 const [workspaces,profiles,health]=await Promise.all([
  selectAll(E.Workspace,stateFilter(q.state),WORKSPACE_FIELDS),
  selectAll(E.CustomerProfile,{},PROFILE_FIELDS),
  selectAll(E.CustomerHealth,{},['workspace_id','rating','score','at_risk_suggested']),
 ]);
 const profileOf=new Map<string,any>();for(const p of profiles)if(!profileOf.has(p.workspace_id)||String(p.created_date)>String(profileOf.get(p.workspace_id).created_date))profileOf.set(p.workspace_id,p);
 const healthOf=new Map<string,any>(health.map((h:any)=>[h.workspace_id,h]));
 const summaries=new Map<string,any>(workspaces.map((ws:any)=>[ws.id,customerSummary(ws,profileOf.get(ws.id))]));
 let rows=workspaces.filter((ws:any)=>matches(ws,summaries.get(ws.id),q)&&(!q.riskOnly||atRiskHealth(healthOf.get(ws.id))));
 const created=(a:any,b:any)=>String(b.created_date).localeCompare(String(a.created_date))||String(a.id).localeCompare(String(b.id));
 if(q.sort==='oldest')rows.sort((a,b)=>-created(a,b));
 else if(q.sort==='name')rows.sort((a,b)=>String(a.business_name||'').localeCompare(String(b.business_name||''),'en',{sensitivity:'base'})||created(a,b));
 else if(q.sort==='health')rows.sort((a,b)=>{const x=healthOf.get(a.id),y=healthOf.get(b.id);return (RANK[x?.rating||'unknown']-RANK[y?.rating||'unknown'])||((Number(x?.score)>=0?Number(x.score):101)-(Number(y?.score)>=0?Number(y.score):101))||created(a,b);});
 else rows.sort(created);
 const total=rows.length,pages=Math.max(1,Math.ceil(total/q.pageSize)),page=Math.min(q.page,pages);
 const ids=rows.slice((page-1)*q.pageSize,page*q.pageSize).map((ws:any)=>ws.id);
 const full=ids.length?await E.Workspace.filter({id:{$in:ids}},'id',ids.length):[];
 const byId=new Map<string,any>(full.map((ws:any)=>[ws.id,ws]));
 const tags=[...new Set([...summaries.values()].flatMap((s:any)=>s.tags||[]))].sort((a:string,b:string)=>a.localeCompare(b));
 return {items:ids.map(id=>byId.get(id)).filter(Boolean),records:ids.map(id=>summaries.get(id)),total,page,pages,pageSize:q.pageSize,tags,query:q};
}
