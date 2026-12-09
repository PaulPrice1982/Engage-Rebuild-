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
import {scanRows,forEachPage} from './scan-rows.ts';
import {recordStaffAudit} from './staff-audit.ts';
import {secureRequest} from './detent-actions-net.ts';

export type CatalogueCard={type:'listing';id:string;title:string;url:string;image_url:string;price:number|null;currency:string;summary:string;facts:{label:string;value:string}[]};
export type CatalogueFilters={price_min?:number|string;price_max?:number|string;attributes?:Record<string,string>};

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

// An https address without a user name or password, on a public web name, or '' when it is anything else (http,
// javascript:, data:, garbage, or a host that is not a public web name: see privateHost).
export function safeHttps(raw:unknown){
 const text=String(raw??'').trim();
 if(!text||text.length>URL_MAX||/[\s<>"']/.test(text))return '';
 let url:URL;try{url=new URL(text);}catch{return '';}
 if(url.protocol!=='https:'||url.username||url.password||privateHost(url.hostname))return '';
 return url.href;
}
// True for a host a card or feed must never use: an IP address (IPv4 in any form the URL parser accepts, which it
// rewrites to dotted decimal, or bracketed IPv6), a single name with no dot, a name ending in a dot, localhost, or a
// name under .localhost, .local or .internal.
export function privateHost(rawHost:string){
 const host=String(rawHost||'').toLowerCase();
 if(!host||host.startsWith('[')||host.includes(':')||/^\d{1,3}(\.\d{1,3}){3}$/.test(host))return true;
 if(host.endsWith('.')||!host.includes('.'))return true;
 return host==='localhost'||/\.(localhost|local|internal)$/.test(host);
}
// Which of the two messages fits a refused address: the host one when it is otherwise a valid https address.
const hostRefused=(raw:string)=>{try{const url=new URL(raw);return url.protocol==='https:'&&!url.username&&!url.password&&privateHost(url.hostname);}catch{return false;}};

// ---- Normalising one item ----

const clean=(value:unknown,max:number)=>String(value??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').replace(/\s+/g,' ').trim().slice(0,max);
export const attributeKey=(raw:unknown)=>String(raw??'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_+|_+$/g,'').slice(0,ATTR_KEY_MAX);
const headerKey=(raw:unknown)=>{const key=attributeKey(raw);return ALIASES[key]||key;};
// Reads the price from text as written in listings: '£350,000', '350000.00', '1,250 pcm', '245000 GBP', 'Offers over
// £400,000', 'Guide price £350,000', '400k' and '1.5m' are all read. A pound sign that arrived as the replacement
// character (a Windows-1252 file read as UTF-8, as Excel's UK CSV export is) counts as a currency sign. Rules:
//  - a percentage is never a price ('Reduced 10% £300,000' is 300,000);
//  - when amounts carry a currency sign (£ $ € or the replacement character), only those are candidates: the one after
//    "now" if there is one ('Was £350,000 now £300,000'), the last one when the text says was, reduced from or
//    previously, otherwise the first ('Sleeps 6, £900 pw' is 900, '12 months £500' is 500);
//  - with no currency sign, a single amount is the price; several amounts with none marked as the price are not
//    guessed;
//  - a negative amount is not a price.
// A price Engage cannot read is never an error: the item is kept with no price and a warning, so one odd price never
// drops a listing (or, for a feed, deletes it).
const PRICE_AMOUNTS=/(-\s*)?([£$€�]\s*)?(\d+(?:\.\d+)?)\s*(k|m|mn|million|thousand|%|per\s*cent|percent)?(?![a-z0-9])/g;
export function readPrice(raw:unknown):{price:number|null,warning?:string}{
 const noPrice=(text:string,why='has no amount Engage can read')=>({price:null,warning:'The price "'+clean(text,30)+'" '+why+', so the item is shown without a price.'});
 if(raw===null||raw===undefined)return {price:null};
 if(typeof raw==='number')return Number.isFinite(raw)&&raw>=0&&raw<=1e12?{price:Math.round(raw*100)/100}:noPrice(String(raw));
 const text=String(raw).trim();if(!text)return {price:null};
 const plain=text.toLowerCase().replace(/(?<=\d)[,\s](?=\d{3}(?!\d))/g,'');
 const amounts=[...plain.matchAll(PRICE_AMOUNTS)].map(m=>({index:m.index||0,negative:!!m[1],marked:!!m[2],number:Number(m[3]),unit:(m[4]||'').replace(/\s+/g,'')}))
  .filter(a=>a.unit!=='%'&&a.unit!=='percent');
 if(!amounts.length)return noPrice(text);
 const marked=amounts.filter(a=>a.marked);
 let pick;
 if(marked.length){
  const now=/\bnow\b/.exec(plain);
  pick=(now&&marked.find(a=>a.index>now.index))||(/\b(was|reduced from|previously)\b/.test(plain)?marked[marked.length-1]:marked[0]);
 }else if(amounts.length===1)pick=amounts[0];
 else return noPrice(text,'has more than one amount and none is marked with a currency sign');
 if(pick.negative)return noPrice(text,'is below zero');
 const value=pick.number*(pick.unit==='k'||pick.unit==='thousand'?1e3:pick.unit?1e6:1);
 return Number.isFinite(value)&&value<=1e12?{price:Math.round(value*100)/100}:noPrice(text);
}

// ref holds the row's own reference and link even when the row has errors, so a feed never deletes an item that is
// still listed but has a problem this time (applyImport).
export type ItemCheck={item?:any,errors:string[],warnings:string[],ref?:{source_key:string,url:string}};
// Checks one item from a CSV row, a feed entry or the manual form. Unknown fields become attributes.
// The link and image are what a listing card in the conversation shows, on whatever https host the business uses (its
// own site or a portal), so both must be https with no user name or password. A CSV row or feed item with a bad image
// is kept without it (a note); in the item editor (imageRequiredValid) the person is asked to fix it instead.
export const LINK_ERROR='The link must be a full address starting with https:// (not http://), with no spaces and no user name or password.';
export const IMAGE_WARNING='The image was left out: its address must be a full address starting with https:// (not http://). The item is shown without a photo.';
export const LINK_HOST_ERROR='The link must use a public web address such as https://www.example.co.uk/, not an IP address, localhost, a local or internal name, or a name without a dot.';
export const IMAGE_HOST_ERROR='The image address must use a public web address such as https://www.example.co.uk/photo.jpg, not an IP address, localhost, a local or internal name, or a name without a dot.';
export const IMAGE_HOST_WARNING='The image was left out: its address must use a public web address, not an IP address, localhost, a local or internal name, or a name without a dot. The item is shown without a photo.';
export const IMAGE_ERROR='The image address must be a full address starting with https:// (not http://), with no spaces and no user name or password, or leave it empty.';
export function normaliseItem(input:Record<string,unknown>,{imageRequiredValid=false}:{imageRequiredValid?:boolean}={}):ItemCheck{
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
 else if(!url)errors.push(hostRefused(rawUrl)?LINK_HOST_ERROR:LINK_ERROR);
 const rawImage=clean(fields.image_url,URL_MAX+1),image_url=safeHttps(rawImage);
 if(rawImage&&!image_url){const host=hostRefused(rawImage);if(imageRequiredValid)errors.push(host?IMAGE_HOST_ERROR:IMAGE_ERROR);else warnings.push(host?IMAGE_HOST_WARNING:IMAGE_WARNING);}
 const priced=readPrice(fields.price);if(priced.warning)warnings.push(priced.warning);
 const currencyText=clean(fields.currency,10).toUpperCase(),currency=currencyText||'GBP';
 if(!/^[A-Z]{3}$/.test(currency))errors.push('The currency must be a three-letter code such as GBP.');
 const status=clean(fields.status,10).toLowerCase();
 if(status&&!['active','hidden'].includes(status))warnings.push('The status "'+status+'" was not recognised, so the item is shown.');
 if(Object.keys(attributes).length>MAX_ATTRIBUTES){warnings.push('Only the first '+MAX_ATTRIBUTES+' extra columns are kept.');for(const key of Object.keys(attributes).slice(MAX_ATTRIBUTES))delete attributes[key];}
 const ref={source_key:clean(fields.source_key,120),url:url||rawUrl};
 if(errors.length)return {errors,warnings,ref};
 return {errors,warnings,ref,item:{title,url,image_url,price:priced.price,currency,summary:clean(fields.summary,SUMMARY_MAX),attributes,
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

const lower=(value:unknown)=>String(value??'').toLowerCase();
const identity=(item:any)=>item.source_key?'key:'+lower(item.source_key):'url:'+lower(item.url);
export const FEED_OWNED_ERROR='This item comes from your feed, so the upload skipped it. Change it in the feed, or hide it here.';
export const fullError=()=>'The catalogue is full ('+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+' items). Delete items you no longer need, then import again.';
export async function workspaceItems(service:any,workspaceId:string){
 return (await scanRows(service.entities.CatalogueItem,{workspace_id:workspaceId},{pageSize:500,cap:CATALOGUE_MAX_ITEMS+50})).filter((row:any)=>row?.workspace_id===workspaceId);
}
// Finds an existing item by its source_key, otherwise by its link. The index is kept current as rows are written.
function itemIndex(rows:any[]){
 const bySource=new Map<string,any>(),byUrl=new Map<string,any>();
 const add=(row:any)=>{if(row.source_key)bySource.set(lower(row.source_key),row);byUrl.set(lower(row.url),row);};
 const drop=(row:any)=>{if(row.source_key&&bySource.get(lower(row.source_key))?.id===row.id)bySource.delete(lower(row.source_key));if(byUrl.get(lower(row.url))?.id===row.id)byUrl.delete(lower(row.url));};
 rows.forEach(add);
 return {add,drop,find:(item:any)=>(item.source_key&&bySource.get(lower(item.source_key)))||byUrl.get(lower(item.url))};
}
export async function previewImport(service:any,workspaceId:string,rows:Array<{line:number}&ItemCheck>){
 const existing=await workspaceItems(service,workspaceId),index=itemIndex(existing);
 let add=0,update=0,skipped=0;const seen=new Set<string>();
 const out=rows.map(row=>{
  if(!row.item)return {line:row.line,errors:row.errors,warnings:row.warnings};
  const match=index.find(row.item);
  if(match?.source==='feed'){skipped++;return {line:row.line,errors:[FEED_OWNED_ERROR],warnings:row.warnings};}
  const key=identity(row.item),repeat=seen.has(key);seen.add(key);
  const action=match||repeat?'update':'add';if(action==='add')add++;else update++;
  return {line:row.line,action,title:row.item.title,url:row.item.url,price:row.item.price,currency:row.item.currency,attributes:row.item.attributes,errors:[],warnings:[...row.warnings,...(repeat?['This item appears more than once; the last row is used.']:[])]};
 });
 const room=CATALOGUE_MAX_ITEMS-existing.length;
 return {rows:out,counts:{valid:add+update,errors:rows.filter(row=>!row.item).length+skipped,add,update,room},full:add>room};
}
// Adds or updates the valid rows: an item matches an existing one by its source_key, otherwise by its link.
//  - A CSV upload never removes anything, and skips a row that matches an item from the feed (the feed owns it; a
//    later read would undo the change), saying why.
//  - A feed is the full list. Items that came from the feed before and are missing now are removed FIRST, so a feed at
//    the 1,000 item limit that replaces listings frees their places before the new ones are added. An item is kept
//    when a row that failed its checks this time names its source_key or link (it is still listed, just with a
//    problem), and nothing is removed unless the feed has at least one usable row.
//  - Mass-removal guard: when one read would remove more than half of the items that came from the feed, and more
//    than MASS_REMOVAL_MIN of them, they are kept (counted as `held`) and the read is marked partial, because a feed
//    that suddenly lists far fewer items is more often broken or cut short than really emptied. The owner confirms with
//    "Read the feed and remove the missing items" on the page (allowMassRemoval).
//  - A feed that lists an item you uploaded or added by hand updates it but does not take it over.
//  - A matched item keeps its hidden or shown state. A CSV upload may set it with a status column; a feed never shows
//    an item you hid.
export const MASS_REMOVAL_MIN=10;
export async function applyImport(service:any,workspaceId:string,rows:Array<{line:number}&ItemCheck>,{source,actor='',now=new Date().toISOString(),allowMassRemoval=false}:{source:'csv'|'feed',actor?:string,now?:string,allowMassRemoval?:boolean}){
 const entity=service.entities.CatalogueItem,existing=await workspaceItems(service,workspaceId),index=itemIndex(existing);
 let total=existing.length,created=0,updated=0,removed=0,full=0,held=0,feedItems=0;const errors:Array<{line:number,errors:string[]}>=[];
 const usable=rows.filter(row=>row.item);
 if(source==='feed'&&usable.length){
  const listed=new Set<string>();for(const row of usable){const match=index.find(row.item);if(match)listed.add(match.id);}
  const stillNamed=new Set<string>();
  for(const row of rows)if(!row.item&&row.ref){if(row.ref.source_key)stillNamed.add('key:'+lower(row.ref.source_key));if(row.ref.url)stillNamed.add('url:'+lower(row.ref.url));}
  const fromFeed=existing.filter((row:any)=>row.source==='feed');feedItems=fromFeed.length;
  const stale=fromFeed.filter((row:any)=>!listed.has(row.id)&&!((row.source_key&&stillNamed.has('key:'+lower(row.source_key)))||stillNamed.has('url:'+lower(row.url))));
  if(!allowMassRemoval&&stale.length>MASS_REMOVAL_MIN&&stale.length*2>fromFeed.length)held=stale.length;
  else for(const row of stale){await entity.delete(row.id);index.drop(row);removed++;total--;}
 }
 for(const row of rows){
  if(!row.item){errors.push({line:row.line,errors:row.errors});continue;}
  const item=row.item,match=index.find(item);
  if(match&&source==='csv'&&match.source==='feed'){errors.push({line:row.line,errors:[FEED_OWNED_ERROR]});continue;}
  const fields:any={title:item.title,url:item.url,image_url:item.image_url,price:item.price,currency:item.currency,summary:item.summary,attributes:item.attributes,source_key:item.source_key||'',source,updated_by:actor,...(item.status?{status:item.status}:{})};
  if(match){
   if(!fields.source_key&&match.source_key)fields.source_key=match.source_key;
   if(source==='feed'&&match.source&&match.source!=='feed')fields.source=match.source;
   if(source==='feed'&&match.status==='hidden')delete fields.status;
   await entity.update(match.id,fields);updated++;
   index.drop(match);index.add({...match,...fields});
   continue;
  }
  if(total>=CATALOGUE_MAX_ITEMS){errors.push({line:row.line,errors:[fullError()]});full++;continue;}
  const saved=await entity.create({workspace_id:workspaceId,status:'active',...fields});total++;created++;
  index.add(saved);
 }
 return {created,updated,removed,errors,full,held,feedItems,at:now};
}

// ---- Feeds ----

export function checkFeedUrl(raw:unknown){
 const text=String(raw??'').trim();
 if(!text)return {error:'Enter the address of your feed.'};
 // 'feeds.example.co.uk.' and 'feeds.example.co.uk' are the same host: the final dot goes before the address is checked.
 let given=text;try{const first=new URL(text);if(first.hostname.endsWith('.')){first.hostname=first.hostname.replace(/\.+$/,'');given=first.href;}}catch{}
 const url=safeHttps(given);
 if(!url)return {error:hostRefused(given)?'The feed address must use a public web address, not an IP address, localhost, a local or internal name, or a name without a dot.':'The feed address must be a full address starting with https://.'};
 const parsed=new URL(url);
 if(parsed.port&&parsed.port!=='443')return {error:'The feed address cannot use a custom port.'};
 return {url:parsed.href};
}
export const feedInterval=(value:unknown)=>{const hours=Number(value);return FEED_INTERVALS.includes(hours)?hours:hours===0?0:DEFAULT_FEED_INTERVAL;};
export const REFRESH_COOLDOWN_MS=60_000;
const FEED_ERRORS:Record<string,string>={
 https_only:'The feed address must start with https://.',
 host_not_allowed:'The feed address is not valid.',
 invalid_url:'The feed address is not valid.',
 dns_failed:'The feed address could not be found. Check it is spelt correctly.',
 blocked_address:'The feed address points to a private or internal network address, so it was refused.',
 response_too_large:'The feed is larger than 1 MB. Split it or remove items you no longer list.',
 timeout:'The feed took longer than 15 seconds to load. Try again later, or ask whoever runs it to make it faster.',
 too_many_redirects:'The feed address redirects too many times. Use the final address.',
 redirect_blocked:'The feed address redirects to a different website or port, so it was refused. Use the final address.',
 tls_failed:'The feed\'s secure connection could not be checked, so it was refused.',
 connection_failed:'The feed could not be reached. Try again later.',
};
// Fetches the feed through the same checked network layer as Detent Actions (shared/detent-actions-net.ts): https
// only, every address the host resolves to must be public (private, loopback and link-local addresses are refused),
// the connection is pinned to the checked address, redirects only to the same host and port, a time limit and a size
// limit (byteLimit raises that layer's ceiling to the feed's 1 MB). The feed address and body are never logged.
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
const plural=(n:number,word:string)=>n.toLocaleString('en-GB')+' '+word+(n===1?'':'s');
const listErrors=(errors:Array<{line:number,errors:string[]}>)=>errors.slice(0,3).map(row=>'Item '+row.line+': '+row.errors.join(' ')).join(' ');
// The plain words saved as last_error after a read that skipped items: the reason the catalogue was full comes first.
export function heldMessage(held:number,total:number){
 return 'This read would have removed '+plural(held,'item')+' of the '+plural(total,'item')+' that came from your feed, more than half, so they were kept in case the feed is broken or cut short. If the feed really is shorter now, select Read the feed and remove the missing items.';
}
export function skippedMessage(result:{errors:Array<{line:number,errors:string[]}>,full:number}){
 if(!result.errors.length)return '';
 const full=fullError(),other=result.errors.filter(row=>!row.errors.includes(full));
 return plural(result.errors.length,'item')+(result.errors.length===1?' was':' were')+' skipped.'+
  (result.full?' '+plural(result.full,'new item')+(result.full===1?' was':' were')+' not added because your catalogue is full ('+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+' items). Remove items you no longer list from the feed, or delete items you uploaded or added by hand.':'')+
  (other.length?' '+listErrors(other):'');
}
type Lock=(key:string,work:()=>Promise<any>)=>Promise<any>;
const noLock:Lock=async(_key,work)=>work();
// Reads the feed and imports it. The network read happens first, outside any lock, so no transaction is held open
// while the feed loads. Then, inside lock('catalogue:<workspace>'), the workspace is read again: if the feed address
// was changed or removed meanwhile, nothing is imported or written (the new address keeps its own schedule). Otherwise
// the import, the feed status (next read worked out from the interval saved now, not when the read began) and one
// audit event per read, failed reads included (counts or the reason, and the feed's host only), are written under the
// same lock that saveFeed, removeFeed and the page's changes take. Returns the feed summary.
export async function refreshFeed(service:any,workspace:any,{lock=noLock,fetcher,now=new Date(),actor='catalogue-feed',allowMassRemoval=false}:{lock?:Lock,fetcher?:typeof secureRequest,now?:Date,actor?:string,allowMassRemoval?:boolean}={}){
 const feed=workspace?.catalogue_feed||{};
 if(!feed.url)return {...feed,last_status:'failed',last_error:'No feed address is saved.'};
 const fetched=await fetchFeed(feed.url,{fetcher});
 return lock('catalogue:'+workspace.id,async()=>{
  const current=await service.entities.Workspace.get(workspace.id).catch(()=>null);
  if(!current||current.catalogue_feed?.url!==feed.url)return {...(current?.catalogue_feed||{}),last_status:'replaced',last_error:'The feed address changed while it was being read, so this read was not used.'};
  const interval=feedInterval(current.catalogue_feed.interval_hours),nextRun=interval?new Date(now.getTime()+interval*3_600_000).toISOString():'';
  const finish=async(patch:any)=>{
   const next={...current.catalogue_feed,last_run_at:now.toISOString(),next_run_at:nextRun,refresh_started_at:'',...patch};
   await service.entities.Workspace.update(workspace.id,{catalogue_feed:next});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'catalogue.feed_import',after:{host:feedHost(feed.url),status:next.last_status,...(patch.last_counts||{}),
    ...(next.last_status==='failed'?{reason:String(next.last_error||'').slice(0,300)}:{})}}).catch(()=>{});
   return next;
  };
  if('error' in fetched)return finish({last_status:'failed',last_error:fetched.error});
  const parsed=parseFeedBody(fetched.body,fetched.contentType);
  if(parsed.error)return finish({last_status:'failed',last_error:parsed.error});
  if(!parsed.rows.some(row=>row.item))return finish({last_status:'failed',last_error:parsed.rows.length?'No item in the feed could be used, so your catalogue was left as it was. '+listErrors(parsed.rows.filter(row=>!row.item)):'The feed has no items, so your catalogue was left as it was.'});
  const result=await applyImport(service,workspace.id,parsed.rows,{source:'feed',actor,now:now.toISOString(),allowMassRemoval});
  const counts={created:result.created,updated:result.updated,removed:result.removed,skipped:result.errors.length,held:result.held};
  const message=[result.held?heldMessage(result.held,result.feedItems):'',skippedMessage(result)].filter(Boolean).join(' ');
  return finish({last_status:result.errors.length||result.held?'partial':'ok',last_error:message,last_counts:counts});
 });
}
export const feedHost=(url:string)=>{try{return new URL(url).hostname;}catch{return '';}};

// The worker's periodic job: refreshes every feed that is due, at most `max` per run, oldest first. Only the id, the
// feed settings and the customer state of each workspace are read (one narrow column read per page with the real
// store), not whole workspace records. A feed whose read throws is marked failed and tried again after its usual
// interval (at least 6 hours), so a few broken feeds cannot take every place in each run.
export async function refreshDueFeeds({service,lock,fetcher,now=new Date(),max=20}:{service:any,lock?:Lock,fetcher?:typeof secureRequest,now?:Date,max?:number}){
 const report={due:0,ok:0,failed:0};
 const candidates:any[]=[];
 await forEachPage(service.entities.Workspace,{},rows=>{for(const ws of rows){const feed=ws?.catalogue_feed;
  if(feed?.url&&feedInterval(feed.interval_hours)>0&&(!ws.customer_state||ws.customer_state==='active')&&(!feed.next_run_at||Date.parse(feed.next_run_at)<=now.getTime()))candidates.push({id:ws.id,catalogue_feed:feed});}},
  {fields:['catalogue_feed','customer_state'],pageSize:500});
 const due=candidates.sort((a,b)=>String(a.catalogue_feed.next_run_at||'').localeCompare(String(b.catalogue_feed.next_run_at||''))).slice(0,max);
 for(const ws of due){
  report.due++;
  try{const result=await refreshFeed(service,ws,{lock,fetcher,now});if(result.last_status==='failed')report.failed++;else report.ok++;}
  catch{
   report.failed++;
   const hours=Math.max(6,feedInterval(ws.catalogue_feed.interval_hours));
   await (lock||noLock)('catalogue:'+ws.id,async()=>{
    const current=await service.entities.Workspace.get(ws.id);
    if(current?.catalogue_feed?.url!==ws.catalogue_feed.url)return;
    await service.entities.Workspace.update(ws.id,{catalogue_feed:{...current.catalogue_feed,last_run_at:now.toISOString(),next_run_at:new Date(now.getTime()+hours*3_600_000).toISOString(),
     last_status:'failed',last_error:'The feed could not be imported this time. Engage will try again at the next scheduled read.'}});
   }).catch(()=>{});
  }
 }
 return report;
}

// ---- Search ----

const fold=(value:unknown)=>String(value??'').normalize('NFKD').replace(/[̀-ͯ]/g,'').toLowerCase();
const STOP=new Set(['a','an','and','any','are','at','be','can','do','for','from','have','i','im','in','is','it','looking','me','my','near','of','on','or','please','show','some','that','the','there','to','want','we','what','with','you','your','got','like','would','need','find','under','over','around','about','between',
 'least','most','than','more','less','max','maximum','min','minimum','upto','below','above','budget','cheaper','price']);
const NUMBER_WORDS:Record<string,string>={one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9',ten:'10',eleven:'11',twelve:'12'};
const wordNumbers=(text:string)=>text.replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,word=>NUMBER_WORDS[word]);
const terms=(query:string)=>[...new Set(fold(query).split(/[^a-z0-9]+/).filter(word=>word.length>=2&&!STOP.has(word)&&!/^\d+(?:k|m|mn)?$/.test(word)).map(word=>word.length>3&&word.endsWith('s')&&!word.endsWith('ss')?word.slice(0,-1):word))].slice(0,12);
const firstNumber=(value:unknown)=>{const match=/-?\d+(?:\.\d+)?/.exec(wordNumbers(String(value??'')).replace(/,/g,''));return match?Number(match[0]):NaN;};
const singular=(key:string)=>key.endsWith('s')&&!key.endsWith('ss')?key.slice(0,-1):key;
// Attribute filter rule (tolerant matching):
//  - keys match case-insensitively, treating spaces and punctuation as "_" and ignoring a final "s", so "Bedrooms",
//    "bedroom" and "BEDROOMS" are the same key;
//  - a wanted number may be written as digits or a word up to twelve, and may end with its unit: "3", "three", "3 bed",
//    "3 bedrooms", "3+ beds" and "at least three" are all read as the number 3;
//  - a count key (bedrooms, bathrooms, rooms, receptions, seats, doors, guests, sleeps, berths, spaces, people,
//    capacity, or a key starting "number_of_" or "min_") with a whole-number value means AT LEAST that many: "3" finds
//    3, 4 and 5 bedrooms; "3+" or "at least 3" means the same for any key;
//  - any other number must be equal ("2020" for year finds 2020 only);
//  - text matches case-insensitively when the item's value equals it or contains it as a word or phrase ("leeds"
//    finds "Leeds, West Yorkshire");
//  - an item without the attribute does not match. An empty wanted value is ignored.
const COUNT_KEY=/(^|_)(bed|bath|bedroom|bathroom|room|reception|seat|door|guest|sleep|berth|space|parking_space|people|person|occupant|capacity|car_parking)s?$|^(number_of|num|min|minimum)_/;
const UNIT=/\s*\b(?:bed|beds|bedroom|bedrooms|bed rooms|br|bath|baths|bathroom|bathrooms|room|rooms|reception|receptions|guest|guests|people|person|persons|seat|seats|door|doors|berth|berths|space|spaces|sleeps?)$/;
export const isCountKey=(key:string)=>COUNT_KEY.test(attributeKey(key));
export function attributeMatches(attributes:Record<string,unknown>,rawKey:string,rawWanted:unknown){
 const want=fold(rawWanted).trim();if(!want)return true;
 const key=singular(attributeKey(rawKey));if(!key)return true;
 const found=Object.entries(attributes||{}).find(([name])=>singular(attributeKey(name))===key);
 if(!found)return false;
 const have=fold(found[1]).trim();
 const numeric=wordNumbers(want).replace(UNIT,'').trim();
 const atLeast=/^(?:at\s+least\s+|min(?:imum)?\s+)?(\d+(?:\.\d+)?)\s*(\+|or more|plus)?$/.exec(numeric);
 if(atLeast){
  const wanted=Number(atLeast[1]),value=firstNumber(have);
  if(!Number.isFinite(value))return false;
  if(atLeast[2]||/^(at least|min)/.test(numeric)||(isCountKey(rawKey)&&Number.isInteger(wanted)))return value>=wanted;
  return value===wanted;
 }
 if(have===want)return true;
 return (' '+have.replace(/[^a-z0-9]+/g,' ')+' ').includes(' '+want.replace(/[^a-z0-9]+/g,' ').trim()+' ');
}
// Keyword score: each query word found in the title scores 3, in an attribute value 2, in the summary 1; the whole
// query found in the title scores 2 more. Words of three letters or more match from the start of a word, so "flat"
// finds "flats" and "Flat"; a one or two letter word ("St", "NW") must be the whole word, so "St" never finds
// "Studio". Common words (the, with, show, near ...) and bare numbers are ignored.
export function keywordScore(row:any,words:string[],phrase=''){
 if(!words.length)return 0;
 const title=' '+fold(row.title).replace(/[^a-z0-9]+/g,' ')+' ',summary=' '+fold(row.summary).replace(/[^a-z0-9]+/g,' ')+' ';
 const values=' '+Object.values(row.attributes||{}).map(v=>fold(v).replace(/[^a-z0-9]+/g,' ')).join(' ')+' ';
 let score=0;
 for(const word of words){const needle=' '+word+(word.length<=2?' ':'');if(title.includes(needle))score+=3;if(values.includes(needle))score+=2;if(summary.includes(needle))score+=1;}
 const whole=fold(phrase).replace(/[^a-z0-9]+/g,' ').trim();
 if(score&&whole.length>=4&&title.includes(' '+whole))score+=2;
 return score;
}
// A visitor's own words, when the assistant passes no filters: "3 bed", "3-4 bed", "three bedrooms" or "at least 3
// bedrooms" becomes a bedrooms filter (at least the lower number), and "under £400k", "up to 400,000", "budget
// £400k", "£400k max", "over £250,000", "£250k+" or "between £300k and £400k" becomes a price range. Each phrase is
// tried at every place it occurs until one is a price, so "up to 4 guests under £500" reads 500. A number is a price
// only with a pound sign, a k or m, or when it is 1,000 or more; never when a unit follows it ("1500 sq ft", "5 miles",
// "4 guests"), and a bare year after "from" ("from 2015") is a year. The words used are taken out of the keywords. A
// filter the assistant passes always wins.
const AMOUNT='(£?\\s*\\d[\\d,]*(?:\\.\\d+)?\\s*(?:k|m|mn|million|thousand)?)(?![a-z0-9])';
const NOT_MONEY=/^\s*(?:sq\b|sq\.|square|ft\b|feet|foot|m2|sqm|acres?|hectares?|miles?|mi\b|mins?|minutes?|km|kilomet|metres?|meters?|years?|yrs?|guests?|people|persons?|adults?|children|beds?\b|bedrooms?|baths?|bathrooms?|rooms?|nights?|weeks?|months?|days?|hours?|seats?|doors?|berths?)/;
const looksLikePrice=(text:string)=>/£|\d\s*(k|m|mn|million|thousand)$/.test(text.trim())||firstNumber(text)>=1000;
const isBareYear=(text:string)=>/^\s*(19|20)\d\d\s*$/.test(text);
export function queryHints(query:string){
 let text=wordNumbers(fold(query));const hints:{bedrooms?:number,price_min?:number,price_max?:number}={};
 // Tries every match of the pattern in turn; the first one `use` accepts is taken out of the text.
 const take=(pattern:string,use:(match:RegExpExecArray,after:string)=>boolean)=>{
  const all=new RegExp(pattern,'g');let match:RegExpExecArray|null;
  while((match=all.exec(text))){
   if(use(match,text.slice(match.index+match[0].length))){text=text.slice(0,match.index)+' '+text.slice(match.index+match[0].length);return;}
   if(!match[0])all.lastIndex++;
  }
 };
 const price=(amount:string,after:string)=>looksLikePrice(amount)&&!NOT_MONEY.test(after)?readPrice(amount).price:null;
 take('\\bbetween\\s+'+AMOUNT+'\\s+(?:and|to|-)\\s+'+AMOUNT,(m,after)=>{if(!looksLikePrice(m[1])&&!looksLikePrice(m[2]))return false;if(NOT_MONEY.test(after))return false;
  const a=readPrice(m[1]).price,b=readPrice(m[2]).price;if(a===null||b===null)return false;hints.price_min=Math.min(a,b);hints.price_max=Math.max(a,b);return true;});
 take('\\b(?:under|below|less than|up to|upto|max(?:imum)?|no more than|at most|cheaper than|within|budget(?:\\s+(?:of|is|around|about))?)\\s+'+AMOUNT,(m,after)=>{const p=price(m[1],after);if(p===null)return false;hints.price_max=p;return true;});
 take('(?<![\\d.,£])'+AMOUNT+'\\s*(?:max(?:imum)?|or less|or under|tops|at most)(?![a-z0-9])',(m)=>{if(hints.price_max!==undefined)return false;const p=price(m[1],'');if(p===null)return false;hints.price_max=p;return true;});
 take('\\b(over|above|more than|at least|from|min(?:imum)?|starting at)\\s+'+AMOUNT,(m,after)=>{if(m[1]==='from'&&isBareYear(m[2]))return false;const p=price(m[2],after);if(p===null)return false;hints.price_min=p;return true;});
 take('(?<![\\d.,£])'+AMOUNT+'\\s*(?:\\+|or more|plus|upwards)(?![a-z0-9])',(m,after)=>{if(hints.price_min!==undefined)return false;const p=price(m[1],after);if(p===null)return false;hints.price_min=p;return true;});
 take('\\b(?:at least\\s+|min(?:imum)?\\s+)?(\\d{1,2})(?:\\s*(?:-|to)\\s*\\d{1,2})?\\s*(?:\\+|plus)?\\s*(?:or more\\s+)?(?:-\\s*)?(?:bed|beds|bedroom|bedrooms|bedroomed|br)\\b',m=>{hints.bedrooms=Number(m[1]);return true;});
 return {hints,rest:text};
}
// The number of bedrooms of an item: its bedrooms detail, otherwise "3 bedroom" or "three bed" in its title or summary.
function itemBedrooms(row:any){
 const found=Object.entries(row.attributes||{}).find(([name])=>['bedroom','bed'].includes(singular(attributeKey(name))));
 if(found){const value=firstNumber(found[1]);if(Number.isFinite(value))return value;}
 const match=/\b(\d{1,2})\s*(?:-\s*)?(?:bed|beds|bedroom|bedrooms|bedroomed)\b/.exec(wordNumbers(fold(row.title+' '+(row.summary||''))));
 return match?Number(match[1]):NaN;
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

// Search rules: only this workspace's active items (checked again on every row read, whatever the store returns);
// price_min and price_max keep items whose price is within the range, and are read like a listing price ('400k',
// '£400,000'); a price filter that cannot be read returns no items rather than being ignored; an item with no price is
// left out once a price filter is given. Attribute filters use attributeMatches. Without filters, a bedroom count or a
// price range in the visitor's words (queryHints) is applied the same way. Keywords use keywordScore, and when the
// query has keywords only items that score are returned. Results are sorted by score, then most recently updated.
// limit is 1 to 10 (default 5).
export async function searchCatalogue(service:any,workspaceId:string,query:string,filters?:CatalogueFilters,limit?:number):Promise<CatalogueCard[]>{
 const id=String(workspaceId||'');if(!id)return [];
 const given=(value:unknown)=>value!==undefined&&value!==null&&String(value).trim()!=='';
 const bound=(value:unknown)=>{if(!given(value))return {set:false,value:NaN};const read=readPrice(value);return {set:true,value:read.price===null||read.warning?NaN:read.price};};
 let min=bound(filters?.price_min),max=bound(filters?.price_max);
 if((min.set&&!Number.isFinite(min.value))||(max.set&&!Number.isFinite(max.value)))return [];
 const wanted=Object.entries(filters?.attributes||{}).filter(([key,value])=>attributeKey(key)&&String(value??'').trim());
 const {hints,rest}=queryHints(String(query||''));
 if(!min.set&&!max.set){if(hints.price_min!==undefined)min={set:true,value:hints.price_min};if(hints.price_max!==undefined)max={set:true,value:hints.price_max};}
 const bedrooms=hints.bedrooms!==undefined&&!wanted.some(([key])=>['bedroom','bed'].includes(singular(attributeKey(key))))?hints.bedrooms:undefined;
 const words=terms(rest);
 const rows=await service.entities.CatalogueItem.filter({workspace_id:id,status:'active'},'-updated_date',SEARCH_SCAN_CAP);
 const list=(Array.isArray(rows)?rows:rows?.items||[]).filter((row:any)=>row?.workspace_id===id&&row?.status==='active');
 const scored:Array<{row:any,score:number}>=[];
 for(const row of list){
  if(min.set||max.set){const price=typeof row.price==='number'?row.price:NaN;if(!Number.isFinite(price)||(min.set&&price<min.value)||(max.set&&price>max.value))continue;}
  if(!wanted.every(([key,value])=>attributeMatches(row.attributes||{},key,value)))continue;
  if(bedrooms!==undefined&&!(itemBedrooms(row)>=bedrooms))continue;
  const score=keywordScore(row,words,rest);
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
