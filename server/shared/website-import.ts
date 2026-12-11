// Build five website imports: a customer's website is read in the background, on the durable job lane (shared/jobs.ts,
// runtime/job-runner.ts), never inside the web request. One job type, 'website_import', with three modes:
//   site     start at one address and follow links on the same site (and the sitemaps robots.txt names), up to a page cap
//   pages    the pages the customer selected after Discover pages, no link following
//   refresh  Check for updates: every imported page is read again through the same save as the daily check
//
// Rules, in the order they apply to every address:
//   - same site only: the start address's host, with or without "www."; http and https count as the same site
//   - public addresses only: websiteUrl() refuses IP literals, custom ports, credentials and local names, and
//     fetchWebsite() refuses a host that resolves to a private or reserved address, at every redirect and at the
//     address the reader finally read the page from
//   - robots.txt is read once per host and obeyed (our own group "DetentEngage" if present, otherwise "*"); its
//     Crawl-delay is honoured up to MAX_CRAWL_DELAY_MS. If robots.txt cannot be read at all, only the start address is
//     read (nothing is followed), and the job says so
//   - polite rate: one page at a time per job, DELAY_MS between requests (or the site's Crawl-delay if longer), and the
//     usual job limits (one job per customer at a time, ENGAGE_JOBS_GLOBAL across the platform)
//   - page cap: max_pages per job (default 50, at most the platform ceiling, default 200); a page counts when it is read
//   - one page, one source: redirects are followed, the page's canonical link is used, and addresses that differ only
//     by trailing slash, fragment, index file, "www.", scheme, parameter order or tracking parameters are the same page
//     (website-workflow.ts pageKey). A page already stored keeps its source id: it is checked as on refresh, so changed
//     text becomes a replacement awaiting approval and the approved source keeps what was approved.
//
// Progress (pages read, cap, counts, per-page outcome) is saved on the job after every page, so the customer sees it
// and a worker restart resumes from the last page (the queue and the pages done are in the checkpoint). Cancel stops
// after the current page; pages already saved stay on the Knowledge page (awaiting approval unless the workspace
// approves imports itself). Running the same import again is safe: stored pages are matched, never copied.
//
// After the pages are saved, a retrievability check asks the workspace's own knowledge search (the same search the
// assistant uses, read only) each new or changed page's title and main heading, and reports whether that page comes
// back. It changes nothing: ranking, chunking and what existing knowledge returns are untouched.
import {fetchWebsite,fetchWebsiteText,readPublicHtml,websiteUrl} from './website.ts';
import {saveWebsitePage} from './website-refresh.ts';
import {cleanPageUrl,pageKey,sameSite,siteHost,activeSources,list} from './website-workflow.ts';
import {stripHtml,readableChunks,decodeEntities} from './knowledge.ts';
import {buildKnowledgeSearch,directKnowledgeSearch} from './knowledge-search.ts';
import {workspaceKnowledgeChunks} from './knowledge-review.ts';
import {LeaseLost,mutateJob,runCheckpointedJob} from './jobs.ts';

export const WEBSITE_IMPORT='website_import';
// Build five audit (I-4): every website page save (this job, the single-page import, manageWebsite and the daily check)
// takes this lock through exclusive(), never the workspace key that lead forms, bookings and visitor memory use, so a
// crawl never makes a visitor wait. exclusive() locks even inside an open request transaction.
export const websitePagesLock=(workspaceId:string)=>'website-pages:'+workspaceId;
export const AGENT='DetentEngage';
// The number of passages the assistant's knowledge lookup returns (live-brain.ts SEARCH_RESULTS); a test keeps them equal.
export const SEARCH_RESULTS=10;
export const MAX_CRAWL_DELAY_MS=10_000;
export const MAX_RULE_CHARS=500,MAX_RULES=500;
// A reader rate limit (HTTP 429) puts the page back in the queue, due after the reader's Retry-After (at most
// MAX_RETRY_AFTER_MS; 10 s when it gives none), up to MAX_PAGE_RETRIES times. It is not counted as a page read.
export const MAX_RETRY_AFTER_MS=120_000,MAX_PAGE_RETRIES=5;
export const importLimits=(env:any=process.env)=>{
 const ceiling=Math.min(1000,Math.max(1,Math.floor(Number(env.ENGAGE_WEBSITE_IMPORT_MAX_PAGES))||200));
 return {
  ceiling,
  defaultPages:Math.min(ceiling,50),
  // Wait between two requests for the same job. Never below 250 ms outside tests.
  delayMs:env.ENGAGE_WEBSITE_IMPORT_DELAY_MS!=null&&env.ENGAGE_WEBSITE_IMPORT_DELAY_MS!==''&&Number.isFinite(Number(env.ENGAGE_WEBSITE_IMPORT_DELAY_MS))?Math.max(0,Math.floor(Number(env.ENGAGE_WEBSITE_IMPORT_DELAY_MS))):2000,
  maxDepth:5,
  queueLimit:ceiling*5,
 };
};
export const pageCap=(value:any,env:any=process.env)=>{const {ceiling,defaultPages}=importLimits(env);const n=Math.floor(Number(value));return Number.isFinite(n)&&n>0?Math.min(ceiling,n):defaultPages;};

// ---------- robots.txt ----------
type Rule={allow:boolean,path:string};
export type Robots={status:'read'|'unreadable',rules:Rule[],crawlDelayMs:number,sitemaps:string[]};
export function parseRobots(text:string,agent=AGENT):Robots{
 const groups:{agents:string[],rules:Rule[],delay:number}[]=[];const sitemaps:string[]=[];
 let current:any=null,lastWasAgent=false,ruleCount=0;
 for(const raw of String(text||'').slice(0,500_000).split(/\r?\n/)){
  const line=raw.replace(/#.*$/,'').trim();if(!line)continue;
  const at=line.indexOf(':');if(at<0)continue;
  const field=line.slice(0,at).trim().toLowerCase(),value=line.slice(at+1).trim();
  if(field==='sitemap'){if(value)sitemaps.push(value);continue;}
  if(field==='user-agent'){if(!lastWasAgent||!current){current={agents:[],rules:[],delay:0};groups.push(current);}current.agents.push(value.toLowerCase());lastWasAgent=true;continue;}
  lastWasAgent=false;if(!current)continue;
  // Caps (belt and braces): rules longer than MAX_RULE_CHARS are ignored, and at most MAX_RULES rules are kept.
  if(field==='allow'||field==='disallow'){if(value&&value.length<=MAX_RULE_CHARS&&ruleCount<MAX_RULES){ruleCount++;current.rules.push({allow:field==='allow',path:value});}else if(field==='disallow'){/* "Disallow:" allows everything */}}
  else if(field==='crawl-delay'){const seconds=Number(value);if(Number.isFinite(seconds)&&seconds>0)current.delay=Math.round(seconds*1000);}
 }
 const name=agent.toLowerCase();
 const own=groups.filter(g=>g.agents.some(a=>a!=='*'&&a&&name.includes(a)));
 const chosen=own.length?own:groups.filter(g=>g.agents.includes('*'));
 return {status:'read',rules:chosen.flatMap(g=>g.rules),crawlDelayMs:Math.min(MAX_CRAWL_DELAY_MS,Math.max(0,...chosen.map(g=>g.delay))),sitemaps:[...new Set(sitemaps)].slice(0,10)};
}
// Build five audit: no RegExp. A robots.txt comes from any site a customer enters, and a backtracking pattern such as
// /*a*a*a*a*ab could hold the event loop for minutes. This is the two-pointer wildcard match (one backtrack point, the
// last '*'), O(path x pattern) at worst: '*' matches any run of characters, a final '$' anchors the end, and without
// '$' a rule matches any path that starts with it (as if it ended in '*').
export function ruleMatch(pattern:string,path:string){
 const anchored=pattern.endsWith('$');
 const p=anchored?pattern.slice(0,-1):pattern+'*';
 let i=0,j=0,star=-1,mark=0;
 while(i<path.length){
  if(j<p.length&&p[j]!=='*'&&p[j]===path[i]){i++;j++;}
  else if(j<p.length&&p[j]==='*'){star=j++;mark=i;}
  else if(star>=0){j=star+1;i=++mark;}
  else return false;
 }
 while(j<p.length&&p[j]==='*')j++;
 return j===p.length;
}
// Longest matching rule wins; Allow wins a tie; no matching rule means allowed.
export function robotsAllow(robots:Robots|null|undefined,raw:string){
 if(!robots||robots.status!=='read')return true;
 let path='/';try{const url=new URL(raw);path=url.pathname+url.search;}catch{return false;}
 let best:Rule|null=null;
 for(const rule of robots.rules){
  if(!ruleMatch(rule.path,path))continue;
  if(!best||rule.path.length>best.path.length||(rule.path.length===best.path.length&&rule.allow&&!best.allow))best=rule;
 }
 return !best||best.allow;
}

// ---------- links ----------
const ASSET=/\.(png|jpe?g|gif|svg|webp|avif|ico|bmp|tiff?|css|js|mjs|json|pdf|zip|gz|rar|7z|mp4|mov|avi|webm|mp3|wav|ogg|woff2?|ttf|eot|docx?|xlsx?|pptx?|csv|txt|rss|atom|dmg|exe)$/i;
export const isSitemap=(raw:string)=>{try{return /\.xml$/i.test(new URL(raw).pathname);}catch{return false;}};
// Links on a page (HTML links, the reader's Markdown links, sitemap <loc> entries and plain addresses) on the same site.
// Build five audit (I-2): a site's rendered HTML is hostile input. Only its first MAX_PARSE_CHARS characters are parsed,
// tags are found with forward searches (no pattern rescans the text from every unclosed '<'), and a tag longer than
// MAX_TAG_CHARS before its '>' is ignored. Linear in the text.
export const MAX_PARSE_CHARS=300_000,MAX_TAG_CHARS=2000;
function* tagsNamed(html:string,name:string){
 const opener=new RegExp('<'+name+'\\b','gi');
 for(let at=0;;){
  opener.lastIndex=at;const found=opener.exec(html);if(!found)return;
  const gt=html.indexOf('>',found.index);if(gt<0)return;
  at=found.index+1;
  if(gt-found.index<=MAX_TAG_CHARS)yield {tag:html.slice(found.index,gt+1),end:gt+1};
 }
}
const attribute=(tag:string,name:string)=>{const m=new RegExp('\\s'+name+'\\s*=\\s*(?:"([^"]{0,2000})"|\'([^\']{0,2000})\'|([^\\s>]{1,2000}))','i').exec(tag);return m?decodeEntities(m[1]??m[2]??m[3]??'').trim():'';};
// The page's canonical link (<link rel="canonical" href="...">), resolved against the page address; '' when none.
export function canonicalLink(html:string,base:string){
 const text=String(html||'').slice(0,MAX_PARSE_CHARS);
 for(const {tag} of tagsNamed(text,'link')){
  if(!/(^|\s)canonical(\s|$)/i.test(attribute(tag,'rel')))continue;
  const href=attribute(tag,'href');if(!href)return '';
  try{const url=new URL(href,base);return /^https?:$/.test(url.protocol)&&url.href.length<=600?url.href:'';}catch{return '';}
 }
 return '';
}
// Links on a page (HTML links, the reader's Markdown links, sitemap <loc> entries and plain addresses) on the same site.
export function pageLinks(html:string,base:string,site:string){
 const found=new Map<string,string>();
 const source=String(html||'').slice(0,MAX_PARSE_CHARS);
 const text=stripHtml(source,base).text;
 const add=(raw:string)=>{
  try{
   const url=new URL(decodeEntities(String(raw||'').trim()),base);
   if(!['http:','https:'].includes(url.protocol)||!sameSite(url.href,site)||ASSET.test(url.pathname))return;
   const clean=cleanPageUrl(url.href);const key=pageKey(clean.href);
   if(key&&!found.has(key))found.set(key,clean.href);
  }catch{/* not a usable address */}
 };
 for(const {tag} of tagsNamed(source,'a')){const href=attribute(tag,'href');if(href&&!href.startsWith('#'))add(href);}
 for(const m of text.matchAll(/\]\(((?:https?:\/\/|\/)[^\s()[\]]{1,2000})\)/g))add(m[1]);
 for(const m of text.matchAll(/<loc>\s*([^<\s]{1,2000})\s*<\/loc>/gi))add(m[1]);
 for(const m of text.matchAll(/https?:\/\/[^\s<>"'\])]{1,2000}/g))add(m[0]);
 return [...found.values()];
}
const looksLikeSitemap=(raw:string,html:string)=>isSitemap(raw)||/<(urlset|sitemapindex)\b/i.test(stripHtml(String(html||'').slice(0,2000),raw).text);

// The heading a visitor would most likely ask about: the first <h1> with a closing tag, else the first Markdown
// heading, else ''.
export function mainHeading(html:string,base:string){
 const text=String(html||'').slice(0,MAX_PARSE_CHARS);
 for(const {end} of tagsNamed(text,'h1')){
  const closer=/<\/h1>/gi;closer.lastIndex=end;const close=closer.exec(text);if(!close)break;
  const inner=text.slice(end,Math.min(close.index,end+2000));
  return decodeEntities(inner.replace(/<[^>]{0,2000}>/g,' ')).replace(/\s+/g,' ').trim().slice(0,160);
 }
 const md=/^#{1,2}\s+(.+)$/m.exec(stripHtml(text,base).text);
 return md?md[1].replace(/[#*_`]/g,'').trim().slice(0,160):'';
}
// A title without the site name after it ("Opening hours | Example Bridal" -> "Opening hours").
export const titleQuestion=(title:string)=>String(title||'').split(/\s+[|–—-]\s+/)[0].trim().slice(0,160);

// ---------- retrievability ----------
// Read only. Builds the same knowledge search the assistant uses, over the knowledge as it would be once these pages are
// approved (pending pages counted as approved, the versions they replace left out), and asks each page's own title and
// heading. A page passes when one of its passages is among the SEARCH_RESULTS passages returned.
export async function retrievalCheck(service:any,workspaceId:string,pages:{source_id:string,url:string,title:string,heading?:string}[]){
 const checked=pages.filter(p=>p.source_id).slice(0,500);
 if(!checked.length)return {checked:0,found:0,pages:[]};
 const rows:any[]=[];for(let skip=0;;skip+=500){const batch=list(await service.entities.KnowledgeSource.filter({workspace_id:workspaceId},'-created_date',500,skip));rows.push(...batch);if(batch.length<500)break;}
 const pending=new Set(checked.map(p=>p.source_id));
 const sources=activeSources(rows.filter(s=>s.workspace_id===workspaceId).map(s=>pending.has(s.id)&&s.status==='ready'&&!s.archived?{...s,approved:true}:s));
 const readable=readableChunks(await workspaceKnowledgeChunks(service,workspaceId,sources));
 const search=buildKnowledgeSearch(readable)||directKnowledgeSearch(readable);
 const out=checked.map(page=>{
  const queries=[...new Set([titleQuestion(page.title),page.heading||''].map(q=>q.trim()).filter(q=>q.length>=3))];
  let rank=0,query=queries[0]||'';
  for(const q of queries){const at=search(q,false,SEARCH_RESULTS).findIndex((c:any)=>c.source_id===page.source_id);if(at>=0){rank=at+1;query=q;break;}}
  return {source_id:page.source_id,url:page.url,title:page.title,query,found:rank>0,rank:rank||null,in_knowledge:sources.some((s:any)=>s.id===page.source_id)};
 });
 return {checked:out.length,found:out.filter(p=>p.found).length,pages:out};
}

// ---------- the job ----------
// Thrown between pages on the job lane. It is a LeaseLost, so runCheckpointedJob passes it up without finishing the job;
// runWebsiteImportJob then puts the job back in the queue, due when the next request may be made.
export class CrawlYield extends LeaseLost{constructor(readonly dueAt:number){super('website import waits for its next page');}}
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const SAFE=/^(Private or reserved|Use a public|Enter a valid|Too many website redirects|This page|Website extraction is busy|The public-page extraction service|The extraction service|The website returned no|Website lookup timed out)/;
const safeReason=(error:any)=>{const m=String(error?.message||'');return SAFE.test(m)?m.slice(0,200):'This page could not be read.';};
// A page refused by policy (not a public address) is reported, never retried; any other read failure is retried by Retry.
const REFUSED=/^(Private or reserved|Use a public|Enter a valid)/;
const failedOutcome=(error:any)=>REFUSED.test(String(error?.message||''))?'refused':'failed';
const OUTCOME:Record<string,string>={imported:'imported',changed:'updated',awaiting_approval:'awaiting_approval',unchanged:'unchanged',existing:'unchanged',unreadable:'failed'};

export type ImportDeps={yieldBetweenPages?:boolean,fetchPage?:(url:string)=>Promise<{url:string,html:string}>,fetchHead?:(url:string)=>Promise<{url:string,html:string}>,fetchText?:(url:string)=>Promise<string>,wait?:(ms:number)=>Promise<void>,clock?:()=>number,lock?:(key:string,work:()=>Promise<any>)=>Promise<any>,env?:any};

export async function runWebsiteImport(service:any,workspace:any,job:any,context:any,deps:ImportDeps={}){
 const env=deps.env||process.env,limits=importLimits(env);
 const fetchPage=deps.fetchPage||((url:string)=>fetchWebsite(url));
 // The rendered HTML, for the canonical link and links the readable text does not keep (same public-address checks).
 const fetchHead=deps.fetchHead||((url:string)=>fetchWebsite(url,{read:readPublicHtml}));
 const fetchText=deps.fetchText||((url:string)=>fetchWebsiteText(url));
 const wait=deps.wait||sleep,clock=deps.clock||Date.now,lock=deps.lock||(async(_key:string,work:()=>Promise<any>)=>work());
 const payload=context.payload||job.payload||{},mode=['pages','refresh'].includes(payload.mode)?payload.mode:'site';
 const cap=mode==='refresh'?Number.MAX_SAFE_INTEGER:pageCap(payload.max_pages,env);
 let cp:any={...(context.checkpoint||{})};
 const client={asServiceRole:service};

 if(!cp.started){
  let queue:{url:string,depth:number,source_id?:string,retries?:number}[]=[];
  if(mode==='refresh'){
   const rows:any[]=[];for(let skip=0;;skip+=500){const batch=list(await service.entities.KnowledgeSource.filter({workspace_id:workspace.id,type:'website'},'-created_date',500,skip));rows.push(...batch);if(batch.length<500)break;}
   // The pages Check for updates has always covered: current versions and approved ones, once per address.
   const current=rows.filter(s=>!s.archived&&s.source_url&&(!s.replaces_source_id||s.approved===true));
   const byKey=new Map<string,any>();for(const s of current){const key=pageKey(s.source_url);if(key&&!byKey.has(key))byKey.set(key,s);}
   queue=[...byKey.values()].slice(0,limits.queueLimit).map(s=>({url:s.source_url,depth:0,source_id:s.id}));
  }else{
   const urls=(mode==='pages'?(Array.isArray(payload.urls)?payload.urls:[]):[payload.start_url]).map(String).slice(0,limits.ceiling);
   const seen=new Set<string>();
   for(const raw of urls){try{const url=cleanPageUrl(raw).href,key=pageKey(url);if(key&&!seen.has(key)){seen.add(key);queue.push({url,depth:0});}}catch{/* refused when the job was queued */}}
  }
  cp={started:true,mode,site:mode==='site'?queue[0]?.url||'':'',queue,seen:queue.map(q=>pageKey(q.url)),done_keys:[],pages:[],robots:{},read:0,last_request_at:0,phase:'reading'};
  await context.step('starting',{done:0,total:Math.max(1,Math.min(cap,queue.length)),checkpoint:cp});
 }
 // Retry (QA-2): a finished import that had failed pages runs again for those pages only. Refused pages are not retried.
 if(cp.started&&cp.phase==='done'){
  const again=cp.pages.filter((p:any)=>p.outcome==='failed');
  cp.pages=cp.pages.filter((p:any)=>p.outcome!=='failed');
  for(const p of again){
   const url=p.requested_url||p.url,key=pageKey(url);
   cp.done_keys=cp.done_keys.filter((k:string)=>k!==key&&k!==p.key);
   cp.queue.push({url,depth:Number(p.depth)||0,...((p.source_id||p.refresh_source_id)&&mode==='refresh'?{source_id:p.refresh_source_id||p.source_id}:{})});
  }
  cp.read=Math.max(0,cp.read-again.length);cp.phase='reading';cp.retried=(Number(cp.retried)||0)+1;
  await context.step('retrying '+again.length+' pages',{done:cp.read,total:Math.max(1,cp.read+cp.queue.length),checkpoint:cp});
 }
 const counts=()=>{const c:any={pages_read:cp.read,imported:0,updated:0,awaiting_approval:0,unchanged:0,skipped:0,refused:0,failed:0,duplicates:0};for(const p of cp.pages)if(c[p.outcome]!==undefined)c[p.outcome]++;else if(p.outcome==='duplicate')c.duplicates++;return c;};
 const total=()=>Math.max(1,Math.min(cap,cp.read+cp.queue.length));
 const save=(stage:string)=>context.step(stage,{done:Math.min(cp.read,total()),total:total(),checkpoint:cp});
 const record=(page:any)=>{cp.pages.push(page);if(cp.pages.length>limits.ceiling*3)cp.pages=cp.pages.slice(-limits.ceiling*3);};

 const robotsFor=async(raw:string):Promise<Robots|null>=>{
  if(mode!=='site')return null;// a selected page or a refresh is a page the customer chose, as before
  const host=new URL(raw).host.toLowerCase();
  if(cp.robots[host])return cp.robots[host];
  let robots:Robots;
  try{robots=parseRobots(await fetchText(new URL('/robots.txt',raw).href));}
  catch{robots={status:'unreadable',rules:[],crawlDelayMs:0,sitemaps:[]};}
  cp.robots[host]=robots;
  // The sitemaps robots.txt names are followed like links (same site only).
  for(const sitemap of robots.sitemaps)enqueue(sitemap,1);
  await save('reading robots.txt');
  return robots;
 };
 const enqueue=(raw:string,depth:number)=>{
  if(cp.queue.length>=limits.queueLimit||depth>limits.maxDepth)return;
  let url;try{url=cleanPageUrl(raw).href;}catch{return;}
  if(!sameSite(url,cp.site))return;
  const key=pageKey(url);if(!key||cp.seen.includes(key))return;
  cp.seen.push(key);cp.queue.push({url,depth});
 };

 while(cp.queue.length&&cp.read<cap){
  if(context.cancelled())break;
  const item=cp.queue[0];
  const robots=await robotsFor(item.url);
  if(context.cancelled())break;
  if(mode==='site'&&robots?.status==='unreadable'&&item.depth>0){cp.queue.shift();record({url:item.url,outcome:'skipped',reason:'robots_unreadable'});continue;}
  if(!robotsAllow(robots,item.url)){cp.queue.shift();record({url:item.url,outcome:'skipped',reason:'robots'});await save('skipping '+item.url);continue;}
  // Polite rate: wait out the gap since the last request (longer when the site's Crawl-delay, on either host, asks for it).
  const gap=Math.max(limits.delayMs,...Object.values(cp.robots).map((r:any)=>Number(r.crawlDelayMs)||0)),due=Math.max((Number(cp.last_request_at)||0)+gap,Number(cp.not_before)||0)-clock();
  if(due>0){
   // On the job lane the job gives its lane back while it waits, so a crawl never holds up other customers' jobs.
   if(deps.yieldBetweenPages){await save('waiting before the next page');throw new CrawlYield(clock()+due);}
   await wait(due);
  }
  await save('reading '+item.url);
  if(context.cancelled())break;
  cp.queue.shift();cp.read++;cp.last_request_at=clock();
  let page:{url:string,html:string};
  try{page=await fetchPage(item.url);}
  catch(error){
   if(error instanceof LeaseLost)throw error;// this worker no longer holds the job: stop, another resumes it
   // The reader is rate limiting (429): the page goes back to the front of the queue, due after the reader's
   // Retry-After; it is not a page read and not a failure until MAX_PAGE_RETRIES are used.
   const retryAfter=Number((error as any)?.retryAfterMs);
   if(Number.isFinite(retryAfter)&&(Number(item.retries)||0)<MAX_PAGE_RETRIES){cp.read--;cp.queue.unshift({...item,retries:(Number(item.retries)||0)+1});cp.not_before=clock()+Math.min(MAX_RETRY_AFTER_MS,Math.max(0,retryAfter));await save('the reader is busy; trying again shortly');continue;}
   record({url:item.url,outcome:failedOutcome(error),reason:safeReason(error),depth:item.depth,...(item.source_id?{source_id:item.source_id}:{})});
   if(item.source_id)await service.entities.KnowledgeSource.update(item.source_id,{last_checked_at:new Date(clock()).toISOString(),refresh_error:'Could not extract this public page. Retry shortly; the existing knowledge is retained.'}).catch(()=>{});
   await save('could not read '+item.url);continue;
  }
  let final:string;
  try{final=cleanPageUrl(page.url||item.url).href;}catch(error){record({url:item.url,outcome:failedOutcome(error),reason:safeReason(error),depth:item.depth});await save('could not read '+item.url);continue;}
  if(mode==='site'&&!sameSite(final,cp.site)){record({url:item.url,outcome:'skipped',reason:'other_site',final_url:final});await save('skipping '+item.url);continue;}
  if(mode==='site'&&final!==cleanPageUrl(item.url).href){const finalRobots=await robotsFor(final);if(!robotsAllow(finalRobots,final)){record({url:item.url,outcome:'skipped',reason:'robots',final_url:final});await save('skipping '+item.url);continue;}}
  // The page's own canonical address, when it names one on the same site. The reader's readable text has no <head>, so
  // when the page came back without any <link> tag the rendered HTML is read too (a second reader request for the same
  // page, made straight after; if it fails the page is kept under the address it was read from, as before).
  let head=page.html;
  if(mode!=='refresh'&&!/<link\b[^>]*\brel\s*=/i.test(page.html)){
   try{const rendered=await fetchHead(final);if(typeof rendered?.html==='string'&&/<(head|link|a)\b/i.test(rendered.html))head=rendered.html;}
   catch(error){if(error instanceof LeaseLost)throw error;}
  }
  let address=final;
  const canonical=canonicalLink(head,final);
  if(canonical&&sameSite(canonical,final)){try{websiteUrl(canonical);address=cleanPageUrl(canonical).href;}catch{/* not a usable address: keep the address read */}}
  const key=pageKey(address);
  for(const k of [pageKey(final),key])if(k&&!cp.seen.includes(k))cp.seen.push(k);
  if(mode==='site'&&item.depth<limits.maxDepth&&!(robots?.status==='unreadable'))for(const link of new Set([...pageLinks(page.html,final,cp.site),...(head!==page.html?pageLinks(head,final,cp.site):[])]))enqueue(link,item.depth+1);
  if(mode==='site'&&looksLikeSitemap(final,page.html)){record({url:address,outcome:'sitemap'});await save('read sitemap '+address);continue;}
  if(cp.done_keys.includes(key)){record({url:item.url,outcome:'duplicate',same_as:address});await save('same page as '+address);continue;}
  cp.done_keys.push(key);
  let result:any;
  try{
   result=await lock(websitePagesLock(workspace.id),async()=>{
    const original=item.source_id?await service.entities.KnowledgeSource.get(item.source_id).catch(()=>null):null;
    if(item.source_id&&(!original||original.archived||original.workspace_id!==workspace.id))return {status:'gone'};
    return saveWebsitePage(client,workspace,original,{url:address,html:page.html},new Date(clock()).toISOString(),{matchExisting:true});
   });
  }catch(error){if(error instanceof LeaseLost)throw error;result={status:'unreadable',error:safeReason(error)};}
  if(result.status==='gone'){record({url:address,outcome:'skipped',reason:'removed'});await save('skipping '+address);continue;}
  // A changed page is 'updated' only when its new version is in use; a replacement waiting for approval says so.
  const outcome=result.status==='changed'&&result.source?.approved!==true?'awaiting_approval':OUTCOME[result.status]||'failed';
  const readable=stripHtml(page.html,address);
  record({url:address,key,outcome,depth:item.depth,...(item.source_id?{refresh_source_id:item.source_id}:{}),...(result.error?{reason:'Too little readable text on this page.'}:{}),source_id:result.source?.id||'',title:String(result.source?.title||readable.title||'').slice(0,160),
   heading:mainHeading(head,address)||mainHeading(page.html,address),approved:result.source?.approved===true,...(address!==cleanPageUrl(item.url).href?{requested_url:item.url}:{})});
  await save('saved '+address);
 }

 const cancelled=context.cancelled();
 const unread=cp.queue.length;
 let retrieval:any={checked:0,found:0,pages:[]};
 if(!cancelled){
  cp.phase='checking';await save('checking new pages can be found');
  const fresh=cp.pages.filter((p:any)=>['imported','updated','awaiting_approval'].includes(p.outcome)&&p.source_id);
  retrieval=await retrievalCheck(service,workspace.id,fresh).catch(()=>({checked:0,found:0,pages:[],error:'The check could not run.'}));
  if(retrieval.checked)console.log(JSON.stringify({event:'website_import_retrieval',workspace:workspace.id,job:job.id,checked:retrieval.checked,found:retrieval.found}));
 }
 cp.phase='done';await save(cancelled?'cancelled':'finished');
 const robotsNote=Object.values(cp.robots).some((r:any)=>r.status==='unreadable')?'robots_unreadable':'';
 return {mode,start_url:cp.site,max_pages:mode==='refresh'?null:cap,delay_ms:limits.delayMs,
  pages:cp.pages.map(({heading:_h,...p}:any)=>p),cap_reached:mode!=='refresh'&&cp.read>=cap&&unread>0,not_read:unread,robots:robotsNote,retrieval,
  approved_any:cp.pages.some((p:any)=>p.approved&&['imported','updated'].includes(p.outcome)),
  counts:counts()};
}

// Checks a start address or a list of selected pages before a job is queued, so a bad address is refused at once.
export function importRequest(body:any,env:any=process.env){
 const limits=importLimits(env);
 if(body.action==='refresh_all')return {payload:{mode:'refresh'},total:1};
 if(body.action==='import_pages'){
  const raw=Array.isArray(body.urls)?body.urls:[];
  if(!raw.length)return {error:'Select at least one page.'};
  if(raw.length>limits.ceiling)return {error:'Import up to '+limits.ceiling+' pages at a time.'};
  const urls:string[]=[];for(const value of raw){try{urls.push(cleanPageUrl(String(value)).href);}catch(error:any){return {error:String(error?.message||'Use public website addresses.')};}}
  if(new Set(urls.map(u=>siteHost(new URL(u).hostname))).size>1)return {error:'Import pages from one website at a time.'};
  return {payload:{mode:'pages',urls},total:urls.length};
 }
 let start;const raw=String(body.url||'').trim();
 try{start=cleanPageUrl(raw&&!/^https?:\/\//i.test(raw)?'https://'+raw:raw).href;}catch(error:any){return {error:String(error?.message||'Use a public website address.')};}
 const max_pages=pageCap(body.maxPages,env);
 return {payload:{mode:'site',start_url:start,max_pages},total:max_pages};
}

// QA-2: an import with pages that could not be read finishes as partly failed (Retry reads those pages again), or as
// failed when nothing could be imported; a job whose only pages were refused (not a public address, or robots.txt)
// finishes as failed with that reason. Otherwise it stays completed.
export function jobOutcome(counts:any={}){
 const good=['imported','updated','awaiting_approval','unchanged'].reduce((n,k)=>n+(Number(counts[k])||0),0);
 const failed=Number(counts.failed)||0,refused=(Number(counts.refused)||0)+(Number(counts.skipped)||0);
 if(failed)return {status:good?'partially_failed':'failed',retryable:true,error:failed+(failed===1?' page':' pages')+' could not be read. Retry reads '+(failed===1?'it':'them')+' again; pages already saved are kept.'};
 // QA-F1: nothing here can be retried (refused or robots-blocked pages only), so no Retry is offered.
 if(!good&&refused)return {status:'failed',retryable:false,error:'Nothing could be imported: the address is not a public website address, or the site\'s robots.txt asks us not to read it.'};
 return null;
}
async function settleOutcome(done:any){
 const outcome=jobOutcome(done.result?.counts);
 if(!outcome)return done;
 return mutateJob(done.id,(row:any)=>row.status==='completed'?{status:outcome.status,stage:outcome.status,error:outcome.error,retryable:outcome.retryable,event:{kind:outcome.status}}:null);
}

// Build five: the job lane handler. Each claim reads at most one page per polite interval and then gives the lane back:
// the job returns to the queue (available_at = when the next request may be made, attempts reset because it made
// progress), so a long crawl never holds one of the platform's job lanes while it waits, and handover emails and
// uploads for other customers are claimed in between. The checkpoint carries the crawl across claims and restarts.
export async function runWebsiteImportJob(job:any,{service,owner,deps={}}:{service:any,owner:string,deps?:ImportDeps}){
 try{
  const done=await runCheckpointedJob(job,{service,owner,failure:'The website could not be imported. Pages already saved are kept; try again.',
   work:(workspace:any,context:any)=>runWebsiteImport(service,workspace,job,context,{...deps,yieldBetweenPages:true})});
  return done?.status==='completed'?settleOutcome(done):done;
 }catch(error){
  if(!(error instanceof CrawlYield))throw error;
  const now=new Date().toISOString();
  return mutateJob(job.id,(row:any)=>row.lease_owner!==owner?null:row.status==='cancel_requested'
   ?{status:'cancelled',stage:'cancelled',lease_owner:'',lease_expires_at:'',finished_at:now,event:{kind:'cancelled'}}
   :{status:'queued',stage:row.stage,lease_owner:'',lease_expires_at:'',available_at:new Date(error.dueAt).toISOString(),queued_at:now,attempts:0});
 }
}
