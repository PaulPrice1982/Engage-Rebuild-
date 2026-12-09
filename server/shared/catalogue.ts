// Listings catalogue: the customer's own non-shop items (properties, vehicles, courses, rooms, holidays) that the
// assistant can show to a visitor as cards. The live assistant tools call searchCatalogue and catalogueAvailable (the
// signatures below are fixed: the chat cards are built against them). The Command Centre's Catalogue page
// (functions/manageCatalogue) adds items by CSV upload, by a feed the worker refreshes, or by hand.
//
// Limits, so a search never costs more than one bounded read:
//  - CATALOGUE_MAX_ITEMS (1,000) items per workspace, active and hidden together. Imports stop at the limit and say so.
//  - SEARCH_SCAN_CAP (1,000): searchCatalogue reads at most this many active rows of the one workspace, newest first,
//    in one capped query on the indexed workspace_id column, then scores them in memory.
//  - A CSV upload or a feed body is at most 1 MB; a feed is fetched with a 15 second limit.
//
// The catalogue is the customer's own data, so an item may link to any https address (an item on a property portal,
// say), not only the website domains approved for the assistant. Addresses are still checked: the item's link must be
// https, its image must be https or it is left out, and javascript: and data: addresses are never stored or shown.
import {parseCsv} from './knowledge-files.ts';
import {scanRows} from './scan-rows.ts';
import {secureRequest} from './detent-actions-net.ts';

export type CatalogueCard={type:'listing';id:string;title:string;url:string;image_url:string;price:number|null;currency:string;summary:string;facts:{label:string;value:string}[]};
export type CatalogueFilters={price_min?:number;price_max?:number;attributes?:Record<string,string>};

export const CATALOGUE_MAX_ITEMS=1000;
export const SEARCH_SCAN_CAP=1000;
export const CSV_MAX_BYTES=1_000_000;
export const FEED_MAX_BYTES=1_000_000;
export const FEED_TIMEOUT_MS=15_000;
export const FEED_INTERVALS=[6,12,24,168];// hours: every 6 hours, every 12 hours, daily, weekly
export const DEFAULT_FEED_INTERVAL=24;
export const MAX_ATTRIBUTES=30;
const MAX_FACTS=4,TITLE_MAX=200,SUMMARY_MAX=1000,CARD_SUMMARY_MAX=240,URL_MAX=2000,ATTR_KEY_MAX=40,ATTR_VALUE_MAX=200;
export const TEMPLATE_HEADERS=['source_key','title','url','image_url','price','currency','summary','bedrooms','property_type','location'];
export const CATALOGUE_TEMPLATE=TEMPLATE_HEADERS.join(',')+'\r\n'+
 'FLAT-12,Two bedroom flat by the river,https://www.example.co.uk/listings/flat-12,https://www.example.co.uk/images/flat-12.jpg,245000,GBP,"Bright second floor flat with a balcony, a short walk from the station.",2,Flat,Leeds\r\n'+
 'HOUSE-7,Three bedroom family house,https://www.example.co.uk/listings/house-7,,375000,GBP,Semi-detached house with a garden and off-street parking.,3,House,Harrogate\r\n';
const STANDARD=['title','url','image_url','price','currency','summary','source_key','status'];
// Other names a spreadsheet or feed often uses for the standard columns.
const ALIASES:Record<string,string>={name:'title',link:'url',page_url:'url',listing_url:'url',image:'image_url',image_link:'image_url',photo:'image_url',photo_url:'image_url',
 description:'summary',id:'source_key',ref:'source_key',reference:'source_key',sku:'source_key'};
// Facts on a card come first from these keys, in this order, then any other attributes in alphabetical order.
const FACT_ORDER=['bedrooms','bathrooms','property_type','type','location','area','sleeps','guests','duration','start_date','dates','mileage','year','fuel','transmission','level'];

// ---- Addresses ----

// An https address without a user name or password, or '' when it is anything else (http, javascript:, data:, garbage).
export function safeHttps(raw:unknown){
 const text=String(raw??'').trim();
 if(!text||text.length>URL_MAX||/[\s<>"']/.test(text))return '';
 let url:URL;try{url=new URL(text);}catch{return '';}
 if(url.protocol!=='https:'||url.username||url.password||!url.hostname.includes('.'))return '';
 return url.href;
}

// ---- Normalising one item ----

const clean=(value:unknown,max:number)=>String(value??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim().slice(0,max);
export const attributeKey=(raw:unknown)=>String(raw??'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,ATTR_KEY_MAX);
const headerKey=(raw:unknown)=>{const key=attributeKey(raw);return ALIASES[key]||key;};
// '£350,000', '350000.00' and '1,250 pcm' are read as numbers; an empty price is null (no price).
export function readPrice(raw:unknown):{price:number|null}|{error:string}{
 if(raw===null||raw===undefined)return {price:null};
 if(typeof raw==='number')return Number.isFinite(raw)&&raw>=0?{price:Math.round(raw*100)/100}:{error:'The price must be a number of 0 or more.'};
 const text=String(raw).trim();if(!text)return {price:null};
 const digits=text.replace(/^[£$€]|^(gbp|eur|usd)\s*/i,'').replace(/\s*(pcm|pw|pa|per\s+\w+)$/i,'').replace(/,/g,'').trim();
 if(!/^\d+(\.\d+)?$/.test(digits))return {error:'The price "'+clean(text,30)+'" is not a number. Use digits only, for example 245000.'};
 const value=Number(digits);return value<=1e12?{price:Math.round(value*100)/100}:{error:'The price is too large.'};
}

export type ItemCheck={item?:any,errors:string[],warnings:string[]};
// Checks one item from a CSV row, a feed entry or the manual form. Unknown fields become attributes.
export function normaliseItem(input:Record<string,unknown>):ItemCheck{
 const errors:string[]=[],warnings:string[]=[],fields:Record<string,unknown>={},attributes:Record<string,string>={};
 for(const [rawKey,value] of Object.entries(input||{})){
  const key=headerKey(rawKey);if(!key)continue;
  if(STANDARD.includes(key)){if(fields[key]===undefined||fields[key]==='')fields[key]=value;continue;}
  if(key==='attributes'&&value&&typeof value==='object'&&!Array.isArray(value)){for(const [k,v] of Object.entries(value as any))addAttribute(attributes,k,v);continue;}
  addAttribute(attributes,key,value);
 }
 const title=clean(fields.title,TITLE_MAX);if(!title)errors.push('The title is missing.');
 const rawUrl=clean(fields.url,URL_MAX+1),url=safeHttps(rawUrl);
 if(!rawUrl)errors.push('The link (url) is missing.');
 else if(!url)errors.push('The link must be a full address starting with https://.');
 const rawImage=clean(fields.image_url,URL_MAX+1),image_url=safeHttps(rawImage);
 if(rawImage&&!image_url)warnings.push('The image was left out: its address must start with https://.');
 const priced=readPrice(fields.price);if('error' in priced)errors.push(priced.error);
 const currencyText=clean(fields.currency,10).toUpperCase(),currency=currencyText||'GBP';
 if(!/^[A-Z]{3}$/.test(currency))errors.push('The currency must be a three-letter code such as GBP.');
 const status=clean(fields.status,10).toLowerCase();
 if(status&&!['active','hidden'].includes(status))warnings.push('The status "'+status+'" was not recognised, so the item is shown.');
 if(Object.keys(attributes).length>MAX_ATTRIBUTES){warnings.push('Only the first '+MAX_ATTRIBUTES+' extra columns are kept.');for(const key of Object.keys(attributes).slice(MAX_ATTRIBUTES))delete attributes[key];}
 if(errors.length)return {errors,warnings};
 return {errors,warnings,item:{title,url,image_url,price:'price' in priced?priced.price:null,currency,summary:clean(fields.summary,SUMMARY_MAX),attributes,
  source_key:clean(fields.source_key,120),...(status==='hidden'||status==='active'?{status}:{})}};
}
function addAttribute(attributes:Record<string,string>,rawKey:string,value:unknown){
 const key=attributeKey(rawKey);if(!key||STANDARD.includes(key)||key==='attributes')return;
 if(value===null||value===undefined||typeof value==='object')return;
 const text=clean(value,ATTR_VALUE_MAX);if(text)attributes[key]=text;
}

// ---- CSV and feeds ----

export function parseCatalogueCsv(text:string):{rows:Array<{line:number}&ItemCheck>,error?:string}{
 if(Buffer.byteLength(String(text||''),'utf8')>CSV_MAX_BYTES)return {rows:[],error:'The file is larger than 1 MB. Split it into smaller files.'};
 const table=parseCsv(String(text||'')).filter(row=>row.some(cell=>String(cell).trim()));
 if(!table.length)return {rows:[],error:'The file is empty.'};
 const headers=table[0].map(headerKey);
 if(!headers.includes('title')||!headers.includes('url'))return {rows:[],error:'The first row must name the columns, including title and url. Download the template to see the layout.'};
 if(table.length-1>CATALOGUE_MAX_ITEMS)return {rows:[],error:'The file has more than '+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+' items. The catalogue holds up to '+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+'.'};
 return {rows:table.slice(1).map((cells,index)=>({line:index+2,...normaliseItem(Object.fromEntries(headers.map((key,i)=>[key||'column_'+(i+1),cells[i]??''])))}))};
}

// A feed is a CSV file or a JSON array of objects (or an object holding one under items, listings, results or data).
export function parseFeedBody(body:string,contentType=''):{rows:Array<{line:number}&ItemCheck>,error?:string}{
 const text=String(body||'').replace(/^﻿/,'').trim();
 if(/json/i.test(contentType)||text.startsWith('[')||text.startsWith('{')){
  let data:any;try{data=JSON.parse(text);}catch{return {rows:[],error:'The feed is not valid JSON.'};}
  const list=Array.isArray(data)?data:['items','listings','results','data'].map(key=>data?.[key]).find(Array.isArray);
  if(!list)return {rows:[],error:'The feed must be a JSON array of items.'};
  if(list.length>CATALOGUE_MAX_ITEMS)return {rows:[],error:'The feed has more than '+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+' items. The catalogue holds up to '+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+'.'};
  return {rows:list.map((entry:any,index:number)=>({line:index+1,...(entry&&typeof entry==='object'&&!Array.isArray(entry)?normaliseItem(entry):{errors:['This entry is not an item.'],warnings:[]})}))};
 }
 return parseCatalogueCsv(text);
}

// ---- Saving ----

const identity=(item:any)=>item.source_key?'key:'+String(item.source_key).toLowerCase():'url:'+String(item.url).toLowerCase();
export async function workspaceItems(service:any,workspaceId:string){
 return (await scanRows(service.entities.CatalogueItem,{workspace_id:workspaceId},{pageSize:500,cap:CATALOGUE_MAX_ITEMS+50})).filter((row:any)=>row?.workspace_id===workspaceId);
}
export async function previewImport(service:any,workspaceId:string,rows:Array<{line:number}&ItemCheck>){
 const existing=await workspaceItems(service,workspaceId),bySource=new Map(),byUrl=new Map();
 for(const row of existing){if(row.source_key)bySource.set(String(row.source_key).toLowerCase(),row);byUrl.set(String(row.url).toLowerCase(),row);}
 let add=0,update=0;const seen=new Set<string>();
 const out=rows.map(row=>{
  if(!row.item)return {line:row.line,errors:row.errors,warnings:row.warnings};
  const match=(row.item.source_key&&bySource.get(String(row.item.source_key).toLowerCase()))||byUrl.get(String(row.item.url).toLowerCase());
  const key=identity(row.item),repeat=seen.has(key);seen.add(key);
  const action=match||repeat?'update':'add';if(action==='add')add++;else update++;
  return {line:row.line,action,title:row.item.title,url:row.item.url,price:row.item.price,currency:row.item.currency,attributes:row.item.attributes,errors:[],warnings:[...row.warnings,...(repeat?['This item appears more than once; the last row is used.']:[])]};
 });
 const room=CATALOGUE_MAX_ITEMS-existing.length;
 return {rows:out,counts:{valid:add+update,errors:rows.filter(row=>!row.item).length,add,update,room},full:add>room};
}
// Adds or updates the valid rows: an item matches an existing one by its source_key, otherwise by its link. A matched
// item keeps its hidden or shown state unless the import gives a status. For a feed, items that came from the feed
// before and are missing now are removed (the feed is the full list); a CSV upload never removes anything.
export async function applyImport(service:any,workspaceId:string,rows:Array<{line:number}&ItemCheck>,{source,actor='',now=new Date().toISOString()}:{source:'csv'|'feed',actor?:string,now?:string}){
 const entity=service.entities.CatalogueItem,existing=await workspaceItems(service,workspaceId);
 const bySource=new Map(),byUrl=new Map();
 for(const row of existing){if(row.source_key)bySource.set(String(row.source_key).toLowerCase(),row);byUrl.set(String(row.url).toLowerCase(),row);}
 let total=existing.length,created=0,updated=0,removed=0;const errors:Array<{line:number,errors:string[]}>=[],touched=new Set<string>();
 for(const row of rows){
  if(!row.item){errors.push({line:row.line,errors:row.errors});continue;}
  const item=row.item,match=(item.source_key&&bySource.get(String(item.source_key).toLowerCase()))||byUrl.get(String(item.url).toLowerCase());
  const fields={title:item.title,url:item.url,image_url:item.image_url,price:item.price,currency:item.currency,summary:item.summary,attributes:item.attributes,source_key:item.source_key||'',source,updated_by:actor,...(item.status?{status:item.status}:{})};
  if(match){
   if(!fields.source_key&&match.source_key)fields.source_key=match.source_key;
   // A feed that lists an item you uploaded or added by hand updates it but does not take it over, so a later read
   // without it never deletes it.
   if(source==='feed'&&match.source&&match.source!=='feed')fields.source=match.source;
   await entity.update(match.id,fields);touched.add(match.id);updated++;
   if(match.url!==item.url)byUrl.delete(String(match.url).toLowerCase());
   const saved={...match,...fields};byUrl.set(String(item.url).toLowerCase(),saved);if(saved.source_key)bySource.set(String(saved.source_key).toLowerCase(),saved);
   continue;
  }
  if(total>=CATALOGUE_MAX_ITEMS){errors.push({line:row.line,errors:['The catalogue is full ('+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+' items). Delete items you no longer need, then import again.']});continue;}
  const saved=await entity.create({workspace_id:workspaceId,status:'active',...fields});total++;created++;touched.add(saved.id);
  byUrl.set(String(item.url).toLowerCase(),saved);if(saved.source_key)bySource.set(String(saved.source_key).toLowerCase(),saved);
 }
 if(source==='feed'&&touched.size)for(const row of existing)if(row.source==='feed'&&!touched.has(row.id)){await entity.delete(row.id);removed++;}
 return {created,updated,removed,errors,at:now};
}

// ---- Feeds ----

export function checkFeedUrl(raw:unknown){
 const text=String(raw??'').trim();
 if(!text)return {error:'Enter the address of your feed.'};
 const url=safeHttps(text);
 if(!url)return {error:'The feed address must be a full address starting with https://.'};
 const parsed=new URL(url);
 if(parsed.port&&parsed.port!=='443')return {error:'The feed address cannot use a custom port.'};
 return {url};
}
export const feedInterval=(value:unknown)=>{const hours=Number(value);return FEED_INTERVALS.includes(hours)?hours:hours===0?0:DEFAULT_FEED_INTERVAL;};
const FEED_ERRORS:Record<string,string>={
 https_only:'The feed address must start with https://.',
 host_not_allowed:'The feed address is not valid.',
 invalid_url:'The feed address is not valid.',
 dns_failed:'The feed address could not be found. Check it is spelt correctly.',
 blocked_address:'The feed address points to a private or internal network address, so it was refused.',
 response_too_large:'The feed is larger than 1 MB. Split it or remove items you no longer list.',
 timeout:'The feed took longer than 15 seconds to load. Try again later, or ask whoever runs it to make it faster.',
 too_many_redirects:'The feed address redirects too many times. Use the final address.',
 redirect_blocked:'The feed address redirects to a different website, so it was refused. Use the final address.',
 tls_failed:'The feed\'s secure connection could not be checked, so it was refused.',
 connection_failed:'The feed could not be reached. Try again later.',
};
// Fetches the feed through the same checked network layer as Detent Actions (shared/detent-actions-net.ts): https
// only, every address the host resolves to must be public (private, loopback and link-local addresses are refused),
// the connection is pinned to the checked address, redirects only to the same host, a time limit and a size limit.
// The feed address and body are never logged.
export async function fetchFeed(rawUrl:string,{fetcher=secureRequest}:{fetcher?:typeof secureRequest}={}):Promise<{body:string,contentType:string}|{error:string}>{
 const checked=checkFeedUrl(rawUrl);if('error' in checked)return {error:String(checked.error)};
 const host=new URL(checked.url).hostname.toLowerCase();
 try{
  const response=await fetcher({url:checked.url,method:'GET',headers:{accept:'text/csv, application/json;q=0.9, */*;q=0.5'},allowedHost:host,timeoutMs:FEED_TIMEOUT_MS,maxBytes:FEED_MAX_BYTES,byteLimit:FEED_MAX_BYTES});
  if(response.status<200||response.status>=300)return {error:'The feed address answered with an error (HTTP '+response.status+'). Check the address works in a browser.'};
  if(Number(response.bytes)>FEED_MAX_BYTES||Buffer.byteLength(String(response.body||''),'utf8')>FEED_MAX_BYTES)return {error:FEED_ERRORS.response_too_large};
  return {body:String(response.body||''),contentType:String(response.headers?.['content-type']||'')};
 }catch(error:any){return {error:FEED_ERRORS[String(error?.code||'')]||FEED_ERRORS.connection_failed};}
}
// Reads the feed and imports it. The import runs inside lock(key, work); the network read happens before it, so no
// transaction is held open while the feed loads. Returns the summary saved on the workspace as catalogue_feed.
export async function refreshFeed(service:any,workspace:any,{lock=async(_key:string,work:()=>Promise<any>)=>work(),fetcher,now=new Date(),actor='catalogue-feed'}:{lock?:(key:string,work:()=>Promise<any>)=>Promise<any>,fetcher?:typeof secureRequest,now?:Date,actor?:string}={}){
 const feed=workspace?.catalogue_feed||{};
 const interval=feedInterval(feed.interval_hours),nextRun=interval?new Date(now.getTime()+interval*3_600_000).toISOString():'';
 const finish=async(patch:any)=>{
  const current=await service.entities.Workspace.get(workspace.id).catch(()=>workspace);
  const next={...(current.catalogue_feed||feed),last_run_at:now.toISOString(),next_run_at:nextRun,...patch};
  await service.entities.Workspace.update(workspace.id,{catalogue_feed:next});return next;
 };
 if(!feed.url)return {...feed,last_status:'failed',last_error:'No feed address is saved.'};
 const fetched=await fetchFeed(feed.url,{fetcher});
 if('error' in fetched)return finish({last_status:'failed',last_error:fetched.error});
 const parsed=parseFeedBody(fetched.body,fetched.contentType);
 if(parsed.error)return finish({last_status:'failed',last_error:parsed.error});
 if(!parsed.rows.some(row=>row.item))return finish({last_status:'failed',last_error:parsed.rows.length?'No item in the feed could be used, so your catalogue was left as it was. '+firstErrors(parsed.rows):'The feed has no items, so your catalogue was left as it was.'});
 const result=await lock('catalogue:'+workspace.id,()=>applyImport(service,workspace.id,parsed.rows,{source:'feed',actor,now:now.toISOString()}));
 return finish({last_status:result.errors.length?'partial':'ok',last_error:result.errors.length?result.errors.length+' item'+(result.errors.length===1?' was':'s were')+' skipped. '+firstErrors(parsed.rows):'',
  last_counts:{created:result.created,updated:result.updated,removed:result.removed,skipped:result.errors.length}});
}
const firstErrors=(rows:Array<{line:number}&ItemCheck>)=>rows.filter(row=>!row.item).slice(0,3).map(row=>'Item '+row.line+': '+row.errors.join(' ')).join(' ');

// The worker's periodic job: refreshes every feed that is due, at most `max` per run, oldest first.
export async function refreshDueFeeds({service,lock,fetcher,now=new Date(),max=20}:{service:any,lock?:any,fetcher?:typeof secureRequest,now?:Date,max?:number}){
 const report={due:0,ok:0,failed:0};
 const workspaces=(await scanRows(service.entities.Workspace,{},{pageSize:500})).filter((ws:any)=>ws?.catalogue_feed?.url&&feedInterval(ws.catalogue_feed.interval_hours)>0
  &&(!ws.customer_state||ws.customer_state==='active')&&(!ws.catalogue_feed.next_run_at||Date.parse(ws.catalogue_feed.next_run_at)<=now.getTime()))
  .sort((a:any,b:any)=>String(a.catalogue_feed.next_run_at||'').localeCompare(String(b.catalogue_feed.next_run_at||''))).slice(0,max);
 for(const ws of workspaces){
  report.due++;
  try{const result=await refreshFeed(service,ws,{lock,fetcher,now});if(result.last_status==='failed')report.failed++;else report.ok++;}
  catch{report.failed++;}
 }
 return report;
}

// ---- Search ----

const fold=(value:unknown)=>String(value??'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase();
const STOP=new Set(['a','an','and','any','are','at','be','can','do','for','from','have','i','im','in','is','it','looking','me','my','near','of','on','or','please','show','some','that','the','there','to','want','we','what','with','you','your','got','like','would','need','find','under','over','around','about','between']);
const terms=(query:string)=>[...new Set(fold(query).split(/[^a-z0-9]+/).filter(word=>word.length>=2&&!STOP.has(word)&&!/^\d+$/.test(word)).map(word=>word.length>3&&word.endsWith('s')&&!word.endsWith('ss')?word.slice(0,-1):word))].slice(0,12);
const firstNumber=(value:unknown)=>{const match=/-?\d+(?:\.\d+)?/.exec(String(value??'').replace(/,/g,''));return match?Number(match[0]):NaN;};
const singular=(key:string)=>key.endsWith('s')&&!key.endsWith('ss')?key.slice(0,-1):key;
// Attribute filter rule (tolerant matching):
//  - keys match case-insensitively, treating spaces and punctuation as "_" and ignoring a final "s", so "Bedrooms",
//    "bedroom" and "BEDROOMS" are the same key;
//  - a count key (bedrooms, bathrooms, rooms, receptions, seats, doors, guests, sleeps, berths, spaces, people,
//    capacity, or a key starting "number_of_" or "min_") with a whole-number value means AT LEAST that many: "3" finds
//    3, 4 and 5 bedrooms; "3+" or "at least 3" means the same for any key;
//  - any other number must be equal ("2020" for year finds 2020 only);
//  - text matches case-insensitively when the item's value equals it or contains it as a word or phrase ("leeds"
//    finds "Leeds, West Yorkshire");
//  - an item without the attribute does not match. An empty wanted value is ignored.
const COUNT_KEY=/(^|_)(bed|bath|bedroom|bathroom|room|reception|seat|door|guest|sleep|berth|space|parking_space|people|person|occupant|capacity|car_parking)s?$|^(number_of|num|min|minimum)_/;
export const isCountKey=(key:string)=>COUNT_KEY.test(attributeKey(key));
export function attributeMatches(attributes:Record<string,unknown>,rawKey:string,rawWanted:unknown){
 const want=fold(rawWanted).trim();if(!want)return true;
 const key=singular(attributeKey(rawKey));if(!key)return true;
 const found=Object.entries(attributes||{}).find(([name])=>singular(attributeKey(name))===key);
 if(!found)return false;
 const have=fold(found[1]).trim();
 const atLeast=/^(?:at\s+least\s+|min(?:imum)?\s+)?(\d+(?:\.\d+)?)\s*(\+|or more|plus)?$/.exec(want);
 if(atLeast){
  const wanted=Number(atLeast[1]),value=firstNumber(have);
  if(!Number.isFinite(value))return false;
  if(atLeast[2]||/^(at least|min)/.test(want)||(isCountKey(rawKey)&&Number.isInteger(wanted)))return value>=wanted;
  return value===wanted;
 }
 if(have===want)return true;
 return (' '+have.replace(/[^a-z0-9]+/g,' ')+' ').includes(' '+want.replace(/[^a-z0-9]+/g,' ').trim()+' ');
}
// Keyword score: each query word found in the title scores 3, in an attribute value 2, in the summary 1; the whole
// query found in the title scores 2 more. Words are matched case-insensitively from the start of a word, so "flat"
// finds "flats" and "Flat". Common words (the, with, show, near ...) and bare numbers are ignored.
export function keywordScore(row:any,words:string[],phrase=''){
 if(!words.length)return 0;
 const title=' '+fold(row.title).replace(/[^a-z0-9]+/g,' ')+' ',summary=' '+fold(row.summary).replace(/[^a-z0-9]+/g,' ')+' ';
 const values=' '+Object.values(row.attributes||{}).map(v=>fold(v).replace(/[^a-z0-9]+/g,' ')).join(' ')+' ';
 let score=0;
 for(const word of words){const needle=' '+word;if(title.includes(needle))score+=3;if(values.includes(needle))score+=2;if(summary.includes(needle))score+=1;}
 const whole=fold(phrase).replace(/[^a-z0-9]+/g,' ').trim();
 if(score&&whole.length>=4&&title.includes(' '+whole))score+=2;
 return score;
}
const humanise=(key:string)=>{const text=String(key).replace(/_/g,' ').trim();return text?text[0].toUpperCase()+text.slice(1):'';};
export function cardFacts(attributes:Record<string,unknown>){
 const keys=Object.keys(attributes||{}).filter(key=>String(attributes[key]??'').trim());
 const ordered=[...FACT_ORDER.filter(key=>keys.includes(key)),...keys.filter(key=>!FACT_ORDER.includes(key)).sort()];
 return ordered.slice(0,MAX_FACTS).map(key=>({label:humanise(key).slice(0,40),value:clean(attributes[key],60)}));
}
export function toCard(row:any):CatalogueCard|null{
 const url=safeHttps(row?.url);if(!url||!row?.id||!String(row.title||'').trim())return null;
 const price=typeof row.price==='number'&&Number.isFinite(row.price)?row.price:null;
 const summary=clean(row.summary,SUMMARY_MAX);
 return {type:'listing',id:String(row.id),title:clean(row.title,TITLE_MAX),url,image_url:safeHttps(row.image_url),price,currency:/^[A-Z]{3}$/.test(String(row.currency||''))?String(row.currency):'GBP',
  summary:summary.length>CARD_SUMMARY_MAX?summary.slice(0,CARD_SUMMARY_MAX-1).replace(/\s+\S*$/,'')+'…':summary,facts:cardFacts(row.attributes||{})};
}

// Search rules: only this workspace's active items; price_min and price_max keep items whose price is within the
// range (an item with no price is left out once a price filter is given); attribute filters use attributeMatches;
// keywords use keywordScore, and when the query has keywords only items that score are returned. Results are sorted by
// score, then most recently updated. limit is 1 to 10 (default 5).
export async function searchCatalogue(service:any,workspaceId:string,query:string,filters?:CatalogueFilters,limit?:number):Promise<CatalogueCard[]>{
 const id=String(workspaceId||'');if(!id)return [];
 const rows=await service.entities.CatalogueItem.filter({workspace_id:id,status:'active'},'-updated_date',SEARCH_SCAN_CAP);
 const list=(Array.isArray(rows)?rows:rows?.items||[]).filter((row:any)=>row?.workspace_id===id&&row?.status==='active');
 const min=Number(filters?.price_min),max=Number(filters?.price_max),hasMin=filters?.price_min!==undefined&&filters?.price_min!==null&&Number.isFinite(min),hasMax=filters?.price_max!==undefined&&filters?.price_max!==null&&Number.isFinite(max);
 const wanted=Object.entries(filters?.attributes||{}).filter(([key,value])=>attributeKey(key)&&String(value??'').trim());
 const words=terms(String(query||''));
 const scored:Array<{row:any,score:number}>=[];
 for(const row of list){
  if(hasMin||hasMax){const price=typeof row.price==='number'?row.price:NaN;if(!Number.isFinite(price)||(hasMin&&price<min)||(hasMax&&price>max))continue;}
  if(!wanted.every(([key,value])=>attributeMatches(row.attributes||{},key,value)))continue;
  const score=keywordScore(row,words,query);
  if(words.length&&!score)continue;
  scored.push({row,score});
 }
 scored.sort((a,b)=>b.score-a.score||String(b.row.updated_date||'').localeCompare(String(a.row.updated_date||'')));
 const count=Math.min(10,Math.max(1,Math.floor(Number(limit))||5)),cards:CatalogueCard[]=[];
 for(const {row} of scored){const card=toCard(row);if(card)cards.push(card);if(cards.length>=count)break;}
 return cards;
}

// True when the workspace has at least one active item (one capped read).
export async function catalogueAvailable(service:any,workspaceId:string):Promise<boolean>{
 const id=String(workspaceId||'');if(!id)return false;
 const rows=await service.entities.CatalogueItem.filter({workspace_id:id,status:'active'},'-updated_date',1).catch(()=>[]);
 return (Array.isArray(rows)?rows:rows?.items||[]).some((row:any)=>row?.workspace_id===id&&row?.status==='active');
}
