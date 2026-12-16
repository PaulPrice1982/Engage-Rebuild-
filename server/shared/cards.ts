// Product, listing and page cards in the conversation (2026-12-09). The assistant may put up to six cards under a reply:
// a page on the business's own website, a product from its connected store, or a listing from its catalogue (a home, a
// car, a course, a room). Every card is built here, on the server, from this workspace's own records: the crawled page
// (title, description, image, address), the store's live product read, or the catalogue row. The model only names what
// to look for; it never supplies a link, an image, a price or stock, and anything it could invent is dropped.
// Page and product links must be on the business's approved website domains (a product may also link to the connected
// store's domain); their images must be https and on an allowed host, otherwise the card is shown without an image.
// A listing card is different (2026-12-09): the catalogue is knowledge the business keeps itself, so a listing uses the
// link and photo the business gave that item, on any https host (a property portal, a booking site), exactly as stored.
// Pure functions apart from pageCards, which reads this workspace's sources.
import {approvedWorkspaceSources} from './knowledge-review.ts';
import {safeHttps} from './catalogue.ts';
import {formatMoney} from './commerce/money.ts';

export const MAX_CARDS=6,DEFAULT_CARDS=3;
export type CardFact={label:string;value:string};
export type CardVariant={variant_id:string;label:string;price:string;available:number|null;purchasable:boolean};
export type Card={type:'page'|'product'|'listing';id:string;title:string;description:string;image_url:string;price:string;facts:CardFact[];url:string;
 action:'open'|'view'|'details'|'add';variants?:CardVariant[];upsell?:boolean};

// "Product and page cards" (Command Centre, Assistant). Off unless the business switches it on.
export const cardsEnabled=(workspace:any)=>workspace?.cards_enabled===true;

const clean=(value:any,max=200)=>String(value??'').replace(/[\u0000-\u001f\u007f]+/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const decode=(text:string)=>String(text||'').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,'\'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&nbsp;/g,' ').replace(/&#(\d+);/g,(_m,n)=>String.fromCharCode(Number(n)));

// A host name, lower case, without "www.". Empty when the value is not a plain public host.
export function bareHost(value:any){
 const raw=String(value||'').trim().toLowerCase();if(!raw)return '';
 let host='';try{host=new URL(/^[a-z]+:\/\//.test(raw)?raw:'https://'+raw).hostname;}catch{return '';}
 host=host.replace(/^www\./,'').replace(/\.$/,'');
 return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host)&&!/^\d+(?:\.\d+){3}$/.test(host)?host:'';
}
// The business's approved website domains: the origins its widget is allowed on and its website address.
export function tenantHosts(workspace:any){
 return [...new Set([...(Array.isArray(workspace?.allowed_origins)?workspace.allowed_origins:[]),workspace?.website_url].map(bareHost).filter(Boolean))];
}
// Extra hosts the business allows for card images (an image CDN), set beside the cards switch. Up to ten.
export function imageHosts(workspace:any,extra:string[]=[]){
 const own=Array.isArray(workspace?.card_image_hosts)?workspace.card_image_hosts:[];
 return [...new Set([...tenantHosts(workspace),...own.slice(0,10).map(bareHost),...extra.map(bareHost)].filter(Boolean))];
}
export const hostAllowed=(host:string,hosts:string[])=>{const h=bareHost(host);return !!h&&hosts.some(allowed=>h===allowed||h.endsWith('.'+allowed));};
// A link the visitor may open: http(s), no credentials, on an allowed host.
export function safeLink(raw:any,hosts:string[]){
 try{const url=new URL(String(raw||'').trim());if(!/^https?:$/.test(url.protocol)||url.username||url.password||!hostAllowed(url.hostname,hosts))return '';return url.href.slice(0,600);}catch{return '';}
}
// An image the widget may load: https only, on an allowed host, not an inline or script address.
export function safeImage(raw:any,hosts:string[]){
 try{const url=new URL(String(raw||'').trim());if(url.protocol!=='https:'||url.username||url.password||!hostAllowed(url.hostname,hosts))return '';return url.href.slice(0,600);}catch{return '';}
}

// What a crawled page says about itself, kept on its knowledge source for page cards: the title, the meta description,
// the og:image (or the first suitable image in the page) and the canonical address. Relative addresses are resolved.
export function pageMeta(html:any,pageUrl:string){
 const text=String(html||'').slice(0,600000);
 const attr=(tag:string,name:string)=>{const m=new RegExp('\\b'+name+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(tag);return m?decode(m[1]??m[2]??''):'';};
 const metas=[...text.matchAll(/<meta\b[^>]*>/gi)].map(m=>m[0]);
 const meta=(...keys:string[])=>{for(const key of keys){const tag=metas.find(t=>[attr(t,'name'),attr(t,'property')].some(v=>v.toLowerCase()===key));if(tag){const value=attr(tag,'content').trim();if(value)return value;}}return '';};
 // Only an http(s) address of at most 600 characters is kept (never data:, javascript: or similar).
 const resolve=(value:string)=>{if(!value)return '';try{const url=new URL(value,pageUrl);return /^https?:$/.test(url.protocol)&&url.href.length<=600?url.href:'';}catch{return '';}};
 const canonicalTag=[...text.matchAll(/<link\b[^>]*>/gi)].map(m=>m[0]).find(t=>/\bcanonical\b/i.test(attr(t,'rel')));
 const titleTag=/<title[^>]*>([\s\S]*?)<\/title>/i.exec(text);
 let image=meta('og:image','og:image:secure_url','twitter:image');
 if(!image){
  const body=text.replace(/<head\b[\s\S]*?<\/head>/i,' ').replace(/<(?:header|nav|footer)\b[\s\S]*?<\/(?:header|nav|footer)>/gi,' ');
  for(const m of body.matchAll(/<img\b[^>]*>/gi)){const src=attr(m[0],'src');if(!src||/^data:|\.svg(?:$|\?)|logo|icon|sprite|pixel|spacer/i.test(src))continue;const w=Number(attr(m[0],'width'));if(w&&w<120)continue;image=src;break;}
 }
 return {title:clean(decode(meta('og:title')||titleTag?.[1]||''),140),description:clean(decode(meta('description','og:description','twitter:description')),300),
  image_url:resolve(image),canonical_url:resolve(canonicalTag?attr(canonicalTag,'href'):'')};
}

const STOP=new Set('a an and are about any at be can could do does for from get have i in is it me my of on or our please show the there to us we what where which with you your page pages info information more details'.split(' '));
const tokens=(text:any)=>String(text||'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').split(/\s+/).filter(w=>w.length>1&&!STOP.has(w)).map(w=>w.replace(/(?<=..)s$/,''));
const overlap=(query:string[],text:string)=>{const have=new Set(tokens(text));return query.filter(w=>have.has(w)).length;};

// Page cards for a question: this workspace's approved, current website sources only, ranked by the words of the question
// against their title, description and address, with a lift for pages the knowledge search also found. A page whose
// address is not on an approved domain is never shown.
export async function pageCards(service:any,workspace:any,query:string,{search,limit=DEFAULT_CARDS,sources}:{search?:(q:string,n:number)=>Promise<any[]>|any[],limit?:number,sources?:any[]}={}){
 const hosts=tenantHosts(workspace),images=imageHosts(workspace);
 if(!hosts.length)return [] as Card[];
 const rows=(sources||await approvedWorkspaceSources(service,workspace.id)).filter((s:any)=>s?.workspace_id===workspace.id&&s.type==='website'&&s.source_url);
 if(!rows.length)return [] as Card[];
 const words=tokens(query);
 const found=search?await Promise.resolve(search(query,10)).catch(()=>[]):[];
 const hitRank=new Map<string,number>();(Array.isArray(found)?found:[]).forEach((chunk:any,i:number)=>{const id=String(chunk?.source_id||'');if(id&&!hitRank.has(id))hitRank.set(id,i);});
 const scored=rows.map((s:any)=>{const meta=s.page_meta||{};let path='';try{path=new URL(s.source_url).pathname.replace(/[-_/]+/g,' ');}catch{}
  const score=overlap(words,[meta.title||s.title,meta.description,path].join(' '))*2+(hitRank.has(s.id)?3-Math.min(2,hitRank.get(s.id)!/4):0);return {s,meta,score};})
  .filter(x=>x.score>0).sort((a,b)=>b.score-a.score);
 const out:Card[]=[],seen=new Set<string>();
 for(const {s,meta} of scored){
  const url=safeLink(meta.canonical_url,hosts)||safeLink(s.source_url,hosts);
  if(!url||seen.has(url))continue;seen.add(url);
  out.push({type:'page',id:String(s.id),title:clean(meta.title||s.title,120)||bareHost(url),description:clean(meta.description,200),image_url:safeImage(meta.image_url,images),price:'',facts:[],url,action:'open'});
  if(out.length>=Math.min(MAX_CARDS,limit))break;
 }
 return out;
}

// A product card from a store read (commerce/tools.ts productCard). With purchases off, or nothing purchasable, it is
// view only. Prices and stock are the store's, read in this call. The "View product" link is the product's page on the
// business's own website or on its connected store's domain (productHosts); anywhere else, the card has no link.
export function productCardFrom(p:any,{workspace,purchases,storeHosts=[],productHosts=[],upsell=false}:{workspace:any,purchases:boolean,storeHosts?:string[],productHosts?:string[],upsell?:boolean}){
 const variants:CardVariant[]=(Array.isArray(p?.variants)?p.variants:[]).slice(0,12).map((v:any)=>({variant_id:String(v.variant_id),label:clean(v.variant_title,60)||'Standard',price:clean(v.price,20),available:typeof v.available==='number'?v.available:null,purchasable:v.purchasable!==false}));
 const prices=[...new Set(variants.map(v=>v.price).filter(Boolean))];
 const sellable=variants.some(v=>v.purchasable);
 const stock=!sellable?'Out of stock':variants.length===1&&variants[0].available!==null&&variants[0].available<=5?'Only '+variants[0].available+' left':'In stock';
 return {type:'product',id:String(p?.product_id||''),title:clean(p?.title,120),description:clean(p?.description,200),image_url:safeImage(p?.image_url,imageHosts(workspace,storeHosts)),
  price:prices.length>1?'From '+prices[0]:prices[0]||'',facts:[{label:'Stock',value:stock}],url:safeLink(p?.url,[...tenantHosts(workspace),...productHosts.map(bareHost)]),
  action:purchases&&sellable?'add':'view',variants,...(upsell?{upsell:true}:{})} as Card;
}

// A listing card from the catalogue (server/shared/catalogue.ts CatalogueCard). Price as entered, in its currency.
// A listing card from one stored catalogue row. The link and photo are the row's own, on whatever https host the
// business entered: https only, no user name or password, at most 2,000 characters, and never changed or added to (so
// nothing about the visitor goes into the address). Anything else and the card shows without it.
export function listingCardFrom(item:any,_workspace?:any):Card|null{
 const url=safeHttps(item?.url);
 const title=clean(item?.title,120);if(!title)return null;
 const price=typeof item?.price==='number'&&Number.isFinite(item.price)?formatMoney(Math.round(item.price*100),String(item.currency||'GBP').toUpperCase()).replace(/\.00$/,''):'';
 return {type:'listing',id:String(item?.id||''),title,description:clean(item?.summary,200),image_url:safeHttps(item?.image_url),price,
  facts:(Array.isArray(item?.facts)?item.facts:[]).slice(0,4).map((f:any)=>({label:clean(f?.label,30),value:clean(f?.value,60)})).filter((f:CardFact)=>f.label&&f.value),url,action:url?'details':'view'};
}

// The last check before cards are stored or sent: shape, sizes, links and images re-validated against this workspace,
// so no card that bypassed the builders above can show an outside link or image. The connected store's domain counts
// as approved for product links only; page links must be on the business's own domains. A listing card keeps an
// outside link or photo only when it is exactly the one stored on the catalogue row the search returned for that card's
// id (listingLinks, filled by search_catalogue from the stored rows); any other listing link or photo meets the page
// rules. So the model can never supply or alter a link: it only names what to search for.
export type ListingLinks=Map<string,{url:string,image_url:string}>;
export function checkedCards(cards:any[],workspace:any,{storeHosts=[],productHosts=[],listingLinks}:{storeHosts?:string[],productHosts?:string[],listingLinks?:ListingLinks}={}):Card[]{
 const links=tenantHosts(workspace),productLinks=[...links,...productHosts.map(bareHost)],images=imageHosts(workspace,storeHosts);
 const out:Card[]=[],seen=new Set<string>();
 for(const c of Array.isArray(cards)?cards:[]){
  if(!c||!['page','product','listing'].includes(c.type)||!clean(c.title))continue;
  const key=c.type+':'+(c.id||c.url||c.title);if(seen.has(key))continue;seen.add(key);
  const stored=c.type==='listing'&&listingLinks instanceof Map?listingLinks.get(String(c.id||'')):undefined;
  const ownLink=(value:any,kept:string|undefined)=>!!kept&&String(value||'')===kept&&safeHttps(kept)===kept;
  const url=!c.url?'':ownLink(c.url,stored?.url)?String(c.url):safeLink(c.url,c.type==='product'?productLinks:links);
  if(c.type==='page'&&!url)continue;
  const image_url=!c.image_url?'':ownLink(c.image_url,stored?.image_url)?String(c.image_url):safeImage(c.image_url,images);
  out.push({type:c.type,id:clean(c.id,200),title:clean(c.title,120),description:clean(c.description,200),image_url,price:clean(c.price,40),
   facts:(Array.isArray(c.facts)?c.facts:[]).slice(0,4).map((f:any)=>({label:clean(f?.label,30),value:clean(f?.value,60)})).filter((f:CardFact)=>f.label&&f.value),url,
   action:(['open','view','details','add'].includes(c.action)?c.action:'view') as Card['action'],
   ...(c.type==='product'&&Array.isArray(c.variants)?{variants:c.variants.slice(0,12).map((v:any)=>({variant_id:clean(v?.variant_id,200),label:clean(v?.label,60),price:clean(v?.price,20),available:typeof v?.available==='number'?v.available:null,purchasable:v?.purchasable!==false}))}:{}),
   ...(c.upsell===true?{upsell:true}:{})});
  if(out.length>=MAX_CARDS)break;
 }
 return out;
}

// Filters taken from the visitor's words: "3 bed under £400k in Leeds" gives a maximum price of 400,000 and 3 bedrooms.
// Numbers only from the words themselves; the rest of the words stay as the search text.
const WORD_NUMBERS:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8};
const amount=(digits:string,unit:string)=>{const n=Number(String(digits).replace(/,/g,''));if(!Number.isFinite(n))return null;const u=String(unit||'').toLowerCase();return u==='k'||u==='thousand'?n*1000:u==='m'||u==='million'||u==='mil'?n*1000000:n;};
const MONEY='£?\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|m|mil|million|thousand)?\\b';
export function filtersFromText(text:any){
 let rest=String(text||'');const filters:{price_min?:number,price_max?:number,attributes?:Record<string,string>}={};
 const take=(re:RegExp,fn:(m:RegExpExecArray)=>void)=>{const m=re.exec(rest);if(m){fn(m);rest=rest.replace(m[0],' ');}};
 take(new RegExp('\\bbetween\\s+'+MONEY+'\\s+and\\s+'+MONEY,'i'),m=>{const a=amount(m[1],m[2]),b=amount(m[3],m[4]);if(a!==null&&b!==null){filters.price_min=Math.min(a,b);filters.price_max=Math.max(a,b);}});
 take(new RegExp('\\b(?:under|below|less than|up to|no more than|max(?:imum)?(?: of)?|budget(?: of| is)?|within)\\s+'+MONEY,'i'),m=>{const v=amount(m[1],m[2]);if(v!==null)filters.price_max=v;});
 take(new RegExp('\\b(?:over|above|more than|at least|min(?:imum)?(?: of)?|from)\\s+£\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*(k|m|mil|million|thousand)?\\b','i'),m=>{const v=amount(m[1],m[2]);if(v!==null)filters.price_min=v;});
 take(/\b(\d{1,2}|one|two|three|four|five|six|seven|eight)\s*-?\s*(?:bed(?:room)?s?|br)\b/i,m=>{const n=WORD_NUMBERS[m[1].toLowerCase()]??Number(m[1]);if(Number.isInteger(n)&&n>0)filters.attributes={...(filters.attributes||{}),bedrooms:String(n)};});
 return {filters,query:rest.replace(/\b(?:in|at|near|around)\s*$/i,'').replace(/\s+/g,' ').trim()};
}
// Filters the model passed, checked: numbers only for prices, short plain strings for attributes (at most eight).
export function checkedFilters(raw:any){
 const out:{price_min?:number,price_max?:number,attributes?:Record<string,string>}={};
 const num=(v:any)=>{const n=typeof v==='number'?v:typeof v==='string'&&/^\s*£?\s*[\d,.]+\s*[km]?\s*$/i.test(v)?amount(v.replace(/[£\s]/g,'').replace(/[km]$/i,''),(/[km]$/i.exec(v.trim())||[''])[0]):null;return typeof n==='number'&&Number.isFinite(n)&&n>=0&&n<1e12?n:undefined;};
 const min=num(raw?.price_min),max=num(raw?.price_max);if(min!==undefined)out.price_min=min;if(max!==undefined)out.price_max=max;
 const attrs=raw?.attributes&&typeof raw.attributes==='object'&&!Array.isArray(raw.attributes)?Object.entries(raw.attributes).slice(0,8):[];
 const kept=attrs.map(([k,v])=>[clean(k,40).toLowerCase().replace(/[^a-z0-9_ ]/g,'').replace(/\s+/g,'_'),clean(v,60)]).filter(([k,v])=>k&&v);
 if(kept.length)out.attributes=Object.fromEntries(kept);
 return out;
}

// With cards on, a typed reply never carries a web address the business has not approved: a link the model typed to
// any other site is removed. A markdown link keeps its words whatever its target (javascript:, //host, another site).
// Addresses on the business's own domains stay; a product page on the store's domain is linked from its card, never
// typed in the reply. Only the place where an address was removed is tidied: a dangling "at" or "see", the same word
// on both sides of it, brackets left empty ("(see )"). The rest of the reply is left exactly as written.
// 2026.12.16v0.77 (release audit): a web address in a reply is any of: scheme://... (any scheme, so an obfuscated
// "hxxps://" goes with the address it is part of), www...., or a bare host with a path ("tdrbridal.co.uk/lace-gowns").
// Not after a letter, digit, "/", ".", "@", ":" or "-", so an email address, a decimal ("£1.5", "3.5/5") or the middle of
// another address is never taken for one. A bare host with no path ("tdrbridal.co.uk") is not an address here.
// 2026.12.16v0.78 (release audit): also "javascript:..." and a protocol-relative "//host/path".
export const WEB_ADDRESS_SOURCE='(?<![\\w/.@:-])(?:[a-z][a-z0-9+.-]{1,7}:\\/\\/[^\\s<>"\']+|javascript:[^\\s<>"\']+|\\/\\/[a-z0-9-]+(?:\\.[a-z0-9-]+)+[^\\s<>"\']*|www\\.[^\\s<>"\']+|(?:[a-z0-9-]+\\.)+[a-z]{2,}\\/[^\\s<>"\')\\]]*)';
export const hasWebAddress=(text:any)=>new RegExp(WEB_ADDRESS_SOURCE,'i').test(String(text||''));
// The address as a URL to check: https:// is assumed for www. and bare forms.
const asUrl=(raw:string)=>/^[a-z][a-z0-9+.-]{1,7}:\/\//i.test(raw)?raw:/^\/\//.test(raw)?'https:'+raw:'https://'+raw;
// When removing addresses leaves nothing, the reply is never an address: every address (in the same pattern) is taken
// out, and if nothing is left a fixed line is used (the business's own "don't know" line when it has one).
export const NO_PAGE_LINE='I can\'t find a page for that.';
export const withoutAnyAddress=(text:any,line='')=>String(text||'').replace(new RegExp(WEB_ADDRESS_SOURCE,'gi'),' ').replace(/[ \t]{2,}/g,' ').replace(/\s+([.,;:!?])/g,'$1').trim().replace(/^[^\p{L}\p{N}]+$/u,'')||line||NO_PAGE_LINE;
// Text with no letter or digit left (")", ".") counts as nothing.
export const hasWords=(text:any)=>/[\p{L}\p{N}]/u.test(String(text||''));
export function withoutOutsideLinks(text:string,workspace:any,keep?:(url:string)=>boolean){
 const hosts=tenantHosts(workspace);
 const allowed=keep||((raw:string)=>!!safeLink(raw.replace(/[.,;:!?)]+$/,''),hosts));
 let removed=0;const GAP='\u0000';
 const out=String(text||'')
  .replace(/\[([^\]]{1,200})\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))*)>?(?:\s+"[^"]*")?\s*\)/g,(whole,words,url)=>/^https?:\/\//i.test(url)&&allowed(url)?whole:(removed++,words))
  .replace(new RegExp(WEB_ADDRESS_SOURCE,'gi'),match=>{const url=match.replace(/[.,;:!?)]+$/,''),trail=match.slice(url.length);return allowed(asUrl(url))?match:(removed++,GAP+trail);})
  .replace(/<\u0000>|\(\s*(?:see|at|via|from|on|here)?\s*\u0000\s*\)/gi,GAP)
  .replace(/[ \t]+(?:at|on|here|via|from|visit|see|or|and)[ \t]*\u0000(?=[ \t]*(?:[.,;:!?]|$))/gi,GAP)
  .replace(/\b(\w+)[ \t]+\u0000[ \t]*\1\b/gi,'$1')
  .replace(/[ \t]*\u0000[ \t]*([.,;:!?])/g,'$1')
  .replace(/[ \t]*\u0000[ \t]*/g,' ')
  .trim();
 return {text:out,removed};
}

// 6.1.1 page links with cards off (product owner, 16/12/2026): a business without cards still gives the visitor the
// page they asked for, as a link in the reply. Only an address that is on the business's own domains AND appears in
// this turn's approved text (the core knowledge, a lookup, including the page a crawled source was read from, an
// approved answer or a preferred response) is kept; the model can never invent or alter one. At most three.
export const MAX_PAGE_LINKS=3;
// Compared without a fragment, a trailing "/" or "www.", so the same page matches however it is written.
const linkKey=(raw:string,hosts:string[])=>{const href=safeLink(asUrl(raw),hosts);return href?href.replace(/#.*$/,'').replace(/\/$/,'').replace(/^(https?:\/\/)www\./i,'$1'):'';};
// The business's own home page (an approved domain with no path) is always approved.
const homePage=(key:string)=>{try{const u=new URL(key);return (u.pathname==='/'||u.pathname==='')&&!u.search;}catch{return false;}};
export function approvedLinkKeys(texts:any[],workspace:any){
 const hosts=tenantHosts(workspace),keys=new Set<string>();
 for(const text of texts)for(const m of String(text||'').matchAll(new RegExp(WEB_ADDRESS_SOURCE,'gi'))){const key=linkKey(m[0].replace(/[.,;:!?)\]\\]+$/,''),hosts);if(key)keys.add(key);}
 return keys;
}
// The approved page addresses among those given (the voice show_links tool), in order, without repeats, at most three.
export function approvedPageLinks(urls:any,workspace:any,approved:Set<string>){
 const hosts=tenantHosts(workspace),out:string[]=[];
 for(const raw of Array.isArray(urls)?urls:[]){const url=String(raw||'').trim().replace(/[.,;:!?)]+$/,'');const key=linkKey(url,hosts);
  if(key&&(approved.has(key)||homePage(key))&&!out.some(u=>linkKey(u,hosts)===key))out.push(safeLink(asUrl(url),hosts));if(out.length>=MAX_PAGE_LINKS)break;}
 return out;
}
// A typed reply with cards off: a markdown link becomes its words and its address (the widget shows the address as a
// link), and any address that is not approved, or beyond the third, is removed and the place tidied as above.
export function withApprovedLinks(text:string,workspace:any,approved:Set<string>){
 const hosts=tenantHosts(workspace),kept:string[]=[];
 const plain=String(text||'').replace(/\[([^\]]{1,200})\]\(\s*<?((?:[^\s()<>]|\([^\s()]*\))*)>?(?:\s+"[^"]*")?\s*\)/g,(_whole,words,url)=>/^https?:\/\//i.test(url)?words+' ('+url+')':words);
 const keep=(raw:string)=>{const key=linkKey(raw.replace(/[.,;:!?)]+$/,''),hosts);if(!key||!(approved.has(key)||homePage(key)))return false;if(kept.includes(key))return true;if(kept.length>=MAX_PAGE_LINKS)return false;kept.push(key);return true;};
 const out=withoutOutsideLinks(plain,workspace,keep);
 // A kept www. or bare address is written with https:// so the widget shows it as a link.
 const linked=out.text.replace(new RegExp(WEB_ADDRESS_SOURCE,'gi'),(match:string)=>asUrl(match));
 return {text:linked,removed:out.removed,links:kept.length};
}
