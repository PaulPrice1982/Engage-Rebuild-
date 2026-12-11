// Build five website imports: a whole site read in the background on the job lane, one source per page, robots.txt,
// a page cap and a polite rate, public addresses only, visible progress, cancel, resume after a worker restart, safe
// re-runs, Check for updates through the existing approval rule, and a retrievability report for new pages.
// Every site here is a local fixture: the DNS lookup and the page reader are replaced, nothing leaves the process.
// Runs on the local SQLite engine and the real job functions (shared/jobs.ts). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-website-import-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_JOB_LEASE_MS:'5000'});
const store=await import('../../server/runtime/store.ts');
const jobs=await import('../../server/shared/jobs.ts');
const website=await import('../../server/shared/website.ts');
const workflow=await import('../../server/shared/website-workflow.ts');
const refresh=await import('../../server/shared/website-refresh.ts');
const imp=await import('../../server/shared/website-import.ts');
const {loadSource}=await import('./helpers/load-source.ts');
const {pageMeta}=await import('../../server/shared/cards.ts');
const {stripHtml:stripHtmlOf}=await import('../../server/shared/knowledge.ts');
const pageMetaOf=(html:string)=>pageMeta(html,'https://bridal-fixture.co.uk/').canonical_url;
const service={entities:store.entities('test')};
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const owner={email:'owner@example.invalid',role:'user'};
const SITE='https://bridal-fixture.co.uk';
const page=(title:string,body:string,extra='')=>`<html><head><title>${title}</title>${extra}</head><body><main><h1>${title.split(' | ')[0]}</h1>${body}</main></body></html>`;
const filler=(topic:string)=>`<p>${topic} at Bridal Fixture is described here in plain words so the page has enough readable text to keep.</p>`;

// A local fixture website. Each entry is a page (html), a redirect (location), a reader-reported final address (url),
// or a failure. Hosts resolve to a public test address unless listed as private.
function fixtureSite(pages:Record<string,any>,{privateHosts=['intranet-fixture.co.uk']}:{privateHosts?:string[]}={}){
 const requests:string[]=[],texts:string[]=[];
 const lookup=async(host:string)=>privateHosts.includes(host)?['10.0.0.7']:['93.184.216.34'];
 const read=async(url:URL)=>{
  requests.push(url.href);
  const entry=pages[url.href];
  if(!entry)throw new Error('This page could not be read. It may block automated access or require sign-in.');
  if(entry.fail)throw new Error(entry.fail);
  if(entry.location)return {location:entry.location};
  return {html:entry.html,...(entry.url?{url:entry.url}:{})};
 };
 const fetchPage=(url:string)=>website.fetchWebsite(url,{lookup,read});
 // The rendered-HTML request (X-Return-Format: html): entry.head when given, otherwise the page's own HTML.
 const heads:string[]=[];
 const fetchHead=(url:string)=>website.fetchWebsite(url,{lookup,read:async(u:URL)=>{heads.push(u.href);const entry=pages[u.href];if(!entry||entry.fail||entry.location)throw new Error('This page could not be read.');return {html:entry.head??entry.html};}});
 const fetchText=(url:string)=>website.fetchWebsiteText(url,{lookup,read:async(u:URL)=>{texts.push(u.href);const entry=pages[u.href];if(!entry||entry.fail)throw new Error('This file could not be read.');return entry.text;}});
 return {requests,texts,heads,fetchPage,fetchHead,fetchText,pages};
}
// A fake clock: waiting moves it on, so the polite rate is checked without slowing the tests.
function fakeTime(){let now=Date.parse('2026-12-11T09:00:00Z');const waits:number[]=[];return {waits,clock:()=>now,wait:async(ms:number)=>{waits.push(ms);now+=ms;},tick:(ms:number)=>{now+=ms;}};}

const BASE_PAGES=()=>({
 [SITE+'/robots.txt']:{text:'User-agent: *\nDisallow: /private\nAllow: /private/ok\nCrawl-delay: 3\nSitemap: '+SITE+'/sitemap.xml\n\nUser-agent: OtherBot\nDisallow: /\n'},
 ['https://www.bridal-fixture.co.uk/robots.txt']:{text:'User-agent: *\nDisallow: /private\n'},
 [SITE+'/']:{html:page('Bridal Fixture | Home',filler('Welcome')+`
  <a href="/about/">About</a> <a href="/about?utm_source=news&utm_medium=email">About again</a> <a href="${SITE}/about#team">Team</a>
  <a href="/services">Services</a> <a href="/private/secret">Secret</a> <a href="/private/ok">Ok</a> <a href="/old-prices">Prices</a>
  <a href="https://other-fixture.co.uk/page">Elsewhere</a> <a href="mailto:hello@bridal-fixture.co.uk">Mail</a> <a href="/logo.png">Logo</a>
  <a href="/moved-away">Moved</a> <a href="https://www.bridal-fixture.co.uk/dresses?ref_src=ad&fbclid=1">Dresses</a> <a href="/reader-moved">Reader moved</a>`)},
 [SITE+'/about']:{html:page('About our bridal studio | Bridal Fixture',filler('Our studio')+'<p>Founded in 2009 by two seamstresses in Canterbury.</p>',`<link rel="canonical" href="${SITE}/about/">`)},
 [SITE+'/services']:{html:page('Our services | Bridal Fixture',filler('Alterations and fittings'),`<link rel="canonical" href="${SITE}/our-services">`)},
 [SITE+'/our-services']:{html:page('Our services | Bridal Fixture',filler('Alterations and fittings'),`<link rel="canonical" href="${SITE}/our-services">`)},
 [SITE+'/old-prices']:{location:'/prices'},
 [SITE+'/prices']:{html:page('Gown prices | Bridal Fixture',filler('Gown prices')+'<p>Gowns start at £1,450.</p>')},
 [SITE+'/private/ok']:{html:page('Visiting the studio | Bridal Fixture',filler('Visiting'))},
 [SITE+'/private/secret']:{html:page('Secret',filler('Secret'))},
 [SITE+'/moved-away']:{location:'https://intranet-fixture.co.uk/admin'},
 [SITE+'/reader-moved']:{html:page('Moved',filler('Moved')),url:'https://intranet-fixture.co.uk/x'},
 ['https://www.bridal-fixture.co.uk/dresses']:{html:page('Wedding dresses | Bridal Fixture',filler('Our dresses'))},
 [SITE+'/sitemap.xml']:{html:`<urlset><url><loc>${SITE}/our-services</loc></url><url><loc>${SITE}/opening-hours</loc></url><url><loc>https://other-fixture.co.uk/x</loc></url></urlset>`},
 [SITE+'/opening-hours']:{html:page('Opening hours | Bridal Fixture',filler('Opening hours')+'<p>Open Tuesday to Saturday, 10am to 5pm.</p>')},
});

// Runs one website job the way the worker does: claimed under a lease, checkpointed, finished on the job row.
async function runJob(ws:any,payload:any,site:any,time:any,{env={ENGAGE_WEBSITE_IMPORT_DELAY_MS:'2000'},hooks={}}:{env?:any,hooks?:any}={}){
 const {job}=await jobs.enqueueJob({workspace:ws,user:owner,type:'website_import',payload,total:1});
 const claimed=await jobs.claimNextJob({types:['website_import']});
 assert.equal(claimed.id,job.id);
 return runClaimed(claimed,site,time,{env,hooks});
}
async function runClaimed(claimed:any,site:any,time:any,{env={ENGAGE_WEBSITE_IMPORT_DELAY_MS:'2000'},hooks={}}:{env?:any,hooks?:any}={}){
 return jobs.runCheckpointedJob(claimed,{service,owner:claimed.lease_owner,work:(workspace:any,context:any)=>imp.runWebsiteImport(service,workspace,claimed,context,{
  fetchPage:async(url:string)=>{await hooks.beforePage?.(url);return site.fetchPage(url);},fetchHead:site.fetchHead,fetchText:site.fetchText,wait:time.wait,clock:time.clock,env,lock:(key:string,work:any)=>store.atomic(key,work)})});
}
const sourcesOf=async(id:string)=>(await service.entities.KnowledgeSource.filter({workspace_id:id,type:'website'},'created_date',500));
const newWorkspace=(name:string,extra:any={})=>service.entities.Workspace.create({business_name:name,owner_email:owner.email,status:'active',...extra});

test('page identity: trailing slash, fragment, index file, www, scheme, parameter order and tracking parameters are one page',()=>{
 const same=['https://bridal-fixture.co.uk/about','https://bridal-fixture.co.uk/about/','http://www.bridal-fixture.co.uk/about#team','https://Bridal-Fixture.co.uk/about/?utm_source=x&gclid=1','https://bridal-fixture.co.uk/about/index.html'];
 assert.equal(new Set(same.map(workflow.pageKey)).size,1);
 assert.equal(workflow.pageKey('https://bridal-fixture.co.uk/shop?b=2&a=1'),workflow.pageKey('https://bridal-fixture.co.uk/shop?a=1&b=2&fbclid=z'));
 assert.notEqual(workflow.pageKey('https://bridal-fixture.co.uk/shop?a=1'),workflow.pageKey('https://bridal-fixture.co.uk/shop?a=2'),'real parameters keep pages apart');
 assert.equal(workflow.cleanPageUrl('https://bridal-fixture.co.uk/about/?utm_campaign=x#top').href,'https://bridal-fixture.co.uk/about');
 assert.ok(workflow.sameSite('https://www.bridal-fixture.co.uk/a','http://bridal-fixture.co.uk/b'));
 assert.ok(!workflow.sameSite('https://shop.bridal-fixture.co.uk/a','https://bridal-fixture.co.uk/b'),'another host is another site');
 for(const bad of ['http://10.0.0.1/','https://localhost/x','https://bridal-fixture.co.uk:8443/','https://user:pw@bridal-fixture.co.uk/'])assert.throws(()=>workflow.cleanPageUrl(bad));
});

test('robots.txt: our own group over *, longest rule wins, Allow wins a tie, wildcards, Crawl-delay capped, sitemaps',()=>{
 const r=imp.parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\nDisallow: /search?\nCrawl-delay: 60\nSitemap: https://a.co.uk/s.xml\n# comment\nUser-agent: DetentEngage\nUser-agent: other\nDisallow: /only-us\n');
 assert.deepEqual(r.rules,[{allow:false,path:'/only-us'}],'a group naming us replaces the * group');
 const star=imp.parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/ok\nDisallow: /*.pdf$\nDisallow: /search?\nCrawl-delay: 60\nSitemap: https://a.co.uk/s.xml');
 assert.equal(star.crawlDelayMs,imp.MAX_CRAWL_DELAY_MS);assert.deepEqual(star.sitemaps,['https://a.co.uk/s.xml']);
 const allow=(p:string)=>imp.robotsAllow(star,'https://a.co.uk'+p);
 assert.equal(allow('/private/x'),false);assert.equal(allow('/private/ok'),true);assert.equal(allow('/files/a.pdf'),false);
 assert.equal(allow('/files/a.pdf?x=1'),true);assert.equal(allow('/search?q=1'),false);assert.equal(allow('/search'),true);assert.equal(allow('/'),true);
 assert.equal(imp.robotsAllow(imp.parseRobots('User-agent: *\nDisallow:\n'),'https://a.co.uk/x'),true,'an empty Disallow allows everything');
 assert.equal(imp.robotsAllow(imp.parseRobots('User-agent: *\nDisallow: /\n'),'https://a.co.uk/x'),false);
});

test('the reader\'s final address after redirects must also be public; a public one becomes the page address',async()=>{
 const lookup=async(host:string)=>host==='intranet-fixture.co.uk'?['192.168.1.4']:['93.184.216.34'];
 await assert.rejects(()=>website.fetchWebsite('https://bridal-fixture.co.uk/a',{lookup,read:async()=>({html:'x',url:'https://intranet-fixture.co.uk/'})}),/Private or reserved/);
 await assert.rejects(()=>website.fetchWebsite('https://bridal-fixture.co.uk/a',{lookup,read:async()=>({html:'x',url:'http://127.0.0.1/'})}),/public HTTP/);
 const ok=await website.fetchWebsite('https://bridal-fixture.co.uk/a',{lookup,read:async()=>({html:'page',url:'https://bridal-fixture.co.uk/b'})});
 assert.equal(ok.url,'https://bridal-fixture.co.uk/b');
 await assert.rejects(()=>website.fetchWebsiteText('https://intranet-fixture.co.uk/robots.txt',{lookup,read:async()=>'User-agent: *'}),/Private or reserved/);
});

test('a whole site is imported in the background: same site, robots.txt, canonical links, redirects, no duplicates, polite rate',async()=>{
 const ws=await newWorkspace('Site import');
 const site=fixtureSite(BASE_PAGES()),time=fakeTime();
 const done=await runJob(ws,{mode:'site',start_url:SITE+'/',max_pages:50},site,time);
 assert.equal(done.status,'completed');
 const r=done.result;
 const stored=await sourcesOf(ws.id);
 const keys=stored.map((s:any)=>workflow.pageKey(s.source_url)).sort();
 assert.deepEqual(keys,['bridal-fixture.co.uk/','bridal-fixture.co.uk/about','bridal-fixture.co.uk/dresses','bridal-fixture.co.uk/opening-hours','bridal-fixture.co.uk/our-services','bridal-fixture.co.uk/prices','bridal-fixture.co.uk/private/ok']);
 assert.equal(new Set(keys).size,stored.length,'one source per page');
 // Nothing outside the site, nothing robots.txt forbids, no asset files, no private host reached through a redirect.
 assert.ok(!site.requests.some(u=>/other-fixture|intranet-fixture|private\/secret|logo\.png/.test(u)),site.requests.join('\n'));
 assert.equal(site.texts.filter(u=>u.endsWith('/robots.txt')).length,2,'robots.txt read once per host (with and without www)');
 const outcome=(url:string)=>r.pages.find((p:any)=>p.url===url||p.requested_url===url||p.url===workflow.cleanPageUrl(url).href);
 assert.equal(r.pages.find((p:any)=>p.url===SITE+'/private/secret').reason,'robots');
 assert.match(r.pages.find((p:any)=>p.url===SITE+'/moved-away').reason,/Private or reserved/);
 assert.match(r.pages.find((p:any)=>p.url===SITE+'/reader-moved').reason,/Private or reserved/);
 assert.equal(outcome(SITE+'/old-prices').url,SITE+'/prices','a redirect is stored under the address it ends at');
 assert.equal(stored.find((s:any)=>s.source_url===SITE+'/our-services').title,'Our services | Bridal Fixture');
 assert.ok(r.pages.some((p:any)=>p.outcome==='duplicate'&&p.same_as===SITE+'/our-services'),'the canonical page reached twice is stored once');
 assert.ok(r.pages.some((p:any)=>p.outcome==='sitemap'),'the sitemap robots.txt names is followed');
 assert.ok(stored.every((s:any)=>s.approved!==true),'nothing goes live without approval');
 assert.equal(r.counts.imported,7);assert.equal(r.counts.pages_read,r.pages.filter((p:any)=>!['skipped'].includes(p.outcome)).length);
 // Polite rate: the site's Crawl-delay (3 s) is longer than the default 2 s, and every request after the first waits.
 assert.ok(time.waits.length>=r.counts.pages_read-1&&time.waits.every(ms=>ms===3000),JSON.stringify(time.waits));
 assert.equal(done.progress.done,done.progress.total);
 // The retrievability check asks each new page its own title and heading, through the assistant's search.
 assert.equal(r.retrieval.checked,7);
 const about=r.retrieval.pages.find((p:any)=>p.url===SITE+'/about');
 assert.equal(about.found,true);assert.equal(about.query,'About our bridal studio');
 assert.equal(r.retrieval.pages.find((p:any)=>p.url===SITE+'/opening-hours').found,true);
});

test('the page cap stops reading, and the job says pages were left',async()=>{
 const ws=await newWorkspace('Capped import');
 const site=fixtureSite(BASE_PAGES()),time=fakeTime();
 const done=await runJob(ws,{mode:'site',start_url:SITE,max_pages:3},site,time);
 assert.equal(done.result.counts.pages_read,3);
 assert.equal(site.requests.length,3,'only three page requests');
 assert.equal(done.result.cap_reached,true);assert.ok(done.result.not_read>0);
 assert.equal(imp.pageCap(5000),200,'the platform ceiling applies');assert.equal(imp.pageCap(undefined),50,'default 50 pages');
});

test('running the same import again keeps every source id; a changed page waits for approval and the approved one stays',async()=>{
 const ws=await newWorkspace('Rerun import');
 const pages=BASE_PAGES(),site=fixtureSite(pages),time=fakeTime();
 await runJob(ws,{mode:'site',start_url:SITE,max_pages:50},site,time);
 const first=await sourcesOf(ws.id);
 for(const source of first)await workflow.approveSource(service,source,owner.email);
 time.tick(60_000);
 const again=await runJob(ws,{mode:'site',start_url:SITE+'/?utm_source=x',max_pages:50},site,time);
 assert.equal(again.status,'completed');
 assert.equal(again.result.counts.imported,0);assert.equal(again.result.counts.unchanged,7);
 const second=await sourcesOf(ws.id);
 assert.deepEqual(second.map((s:any)=>s.id).sort(),first.map((s:any)=>s.id).sort(),'no new sources, same ids');
 // The about page changes: a replacement waits for approval; the approved version keeps its id, text and approval.
 pages[SITE+'/about']={html:page('About our bridal studio | Bridal Fixture',filler('Our studio')+'<p>Founded in 2010 by three seamstresses in Whitstable.</p>')};
 time.tick(60_000);
 const changed=await runJob(ws,{mode:'site',start_url:SITE,max_pages:50},site,time);
 assert.equal(changed.result.counts.awaiting_approval+changed.result.counts.updated,1);
 const rows=await sourcesOf(ws.id);
 const original=rows.find((s:any)=>s.id===first.find((f:any)=>f.source_url===SITE+'/about').id);
 const replacement=rows.find((s:any)=>s.replaces_source_id===original.id);
 assert.equal(original.approved,true);assert.equal(original.archived,false);
 assert.equal(replacement.approved,false);
 assert.equal(changed.result.retrieval.checked,1,'only the changed page is checked');
 // A fourth run with the same change does not make a second replacement.
 time.tick(60_000);
 await runJob(ws,{mode:'site',start_url:SITE,max_pages:50},site,time);
 assert.equal((await sourcesOf(ws.id)).filter((s:any)=>s.replaces_source_id===original.id&&!s.archived).length,1);
});

test('Check for updates runs in the background on the same save as the daily check',async()=>{
 const ws=await newWorkspace('Refresh job');
 const pages=BASE_PAGES(),site=fixtureSite(pages),time=fakeTime();
 await runJob(ws,{mode:'pages',urls:[SITE+'/prices',SITE+'/opening-hours']},site,time);
 const before=await sourcesOf(ws.id);
 for(const source of before)await workflow.approveSource(service,source,owner.email);
 pages[SITE+'/prices']={html:page('Gown prices | Bridal Fixture',filler('Gown prices')+'<p>Gowns start at £1,550.</p>')};
 time.tick(60_000);
 const done=await runJob(ws,{mode:'refresh'},site,time);
 assert.equal(done.status,'completed');
 assert.equal(done.result.counts.unchanged,1);assert.equal(done.result.counts.awaiting_approval+done.result.counts.updated,1);
 const prices=(await sourcesOf(ws.id)).filter((s:any)=>workflow.pageKey(s.source_url)==='bridal-fixture.co.uk/prices'&&!s.archived);
 assert.equal(prices.length,2);
 assert.equal(prices.find((s:any)=>!s.replaces_source_id).approved,true,'the approved version keeps what was approved');
 assert.ok(!site.texts.length,'Check for updates reads only the pages already chosen');
});

test('cancel stops after the current page; pages already saved stay',async()=>{
 const ws=await newWorkspace('Cancel import');
 const site=fixtureSite(BASE_PAGES()),time=fakeTime();
 let seen=0,jobId='';
 const {job}=await jobs.enqueueJob({workspace:ws,user:owner,type:'website_import',payload:{mode:'site',start_url:SITE,max_pages:50},total:1});jobId=job.id;
 const claimed=await jobs.claimNextJob({types:['website_import']});
 const done=await runClaimed(claimed,site,time,{hooks:{beforePage:async()=>{if(++seen===2)await jobs.cancelJob(jobId);}}});
 assert.equal(done.status,'cancelled');
 assert.equal(site.requests.length,2,'no page is read after the cancel is seen');
 const saved=await sourcesOf(ws.id);
 assert.ok(saved.length>=1,'the pages saved before the cancel stay');
 const row=await store.entity('BackgroundJob').get(jobId);
 assert.equal(saved.length,row.checkpoint.pages.filter((p:any)=>p.outcome==='imported').length);
});

test('a worker restart resumes from the last saved page without reading or storing a page twice',async()=>{
 const ws=await newWorkspace('Resume import');
 const site=fixtureSite(BASE_PAGES()),time=fakeTime();
 const {job}=await jobs.enqueueJob({workspace:ws,user:owner,type:'website_import',payload:{mode:'site',start_url:SITE,max_pages:50},total:1});
 const claimed=await jobs.claimNextJob({types:['website_import']});
 let n=0;
 // The worker "dies" while reading its fourth page: the lease is lost and nothing more is written by it.
 await assert.rejects(()=>runClaimed(claimed,site,time,{hooks:{beforePage:async()=>{if(++n===4)throw new jobs.LeaseLost('worker stopped');}}}),jobs.LeaseLost);
 const mid=await store.entity('BackgroundJob').get(job.id);
 assert.equal(mid.status,'processing');assert.equal(mid.checkpoint.pages.length>=3,true);
 assert.ok(jobs.publicJob(mid).progress.percent<100,'progress is shown and never 100 before the end');
 const readBefore=site.requests.length;
 // Another worker picks it up once the lease has expired.
 await store.entity('BackgroundJob').update(job.id,{lease_expires_at:new Date(Date.now()-1000).toISOString()});
 const again=await jobs.claimNextJob({types:['website_import']});
 assert.equal(again.id,job.id);
 const done=await runClaimed(again,site,time);
 assert.equal(done.status,'completed');
 const firstRun=site.requests.slice(0,readBefore);
 assert.deepEqual(site.requests.slice(readBefore).filter(u=>firstRun.includes(u)),[],'pages read before the restart are not read again');
 const stored=await sourcesOf(ws.id);
 assert.equal(stored.length,7);assert.equal(new Set(stored.map((s:any)=>workflow.pageKey(s.source_url))).size,7);
});

test('robots.txt that cannot be read: only the start page is read, and the job says why',async()=>{
 const ws=await newWorkspace('No robots');
 const pages=BASE_PAGES();pages[SITE+'/robots.txt']={fail:'unreachable'};
 const site=fixtureSite(pages),time=fakeTime();
 const done=await runJob(ws,{mode:'site',start_url:SITE,max_pages:50},site,time);
 assert.deepEqual(site.requests,[SITE+'/']);
 assert.equal(done.result.robots,'robots_unreadable');
 assert.equal((await sourcesOf(ws.id)).length,1);
});

test('the single-page import and Import selected find a stored page under another address form',async()=>{
 const ws=await newWorkspace('Single page');
 const client={asServiceRole:service};
 const html=page('Gown prices | Bridal Fixture',filler('Gown prices'));
 const first=await (await refresh.storeWebsitePage(client,ws,null,{url:SITE+'/prices',html})).json();
 assert.equal(first.status,'imported');
 const second=await (await refresh.storeWebsitePage(client,ws,null,{url:SITE+'/prices/?utm_source=x',html})).json();
 assert.equal(second.status,'existing');assert.equal(second.source.id,first.source.id);
 const unreadable=await refresh.storeWebsitePage(client,ws,null,{url:SITE+'/empty',html:'<p>short</p>'});
 assert.equal(unreadable.status,422);
});

test('manageWebsite queues the import and answers at once; bad addresses are refused; a second request returns the running job',async()=>{
 const ws=await newWorkspace('Handler');
 const queued:any[]=[];
 const {default:handler}=await loadSource('server/functions/manageWebsite/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>owner},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:ws})}},{dynamic:true});
 const call=(body:any)=>handler(new Request('https://engage.example/api/functions/manageWebsite',{method:'POST',body:JSON.stringify({workspaceId:ws.id,...body})}),{enqueue:async(input:any)=>{queued.push(input);return jobs.enqueueJob(input);}});
 const res=await call({action:'crawl',url:'bridal-fixture.co.uk/?utm_source=x',maxPages:20});
 assert.equal(res.status,202);
 const body=await res.json();
 assert.equal(body.job.type,'website_import');assert.equal(body.job.status,'queued');
 assert.deepEqual(queued[0].payload,{mode:'site',start_url:SITE+'/',max_pages:20});
 const twice=await call({action:'crawl',url:SITE});
 assert.equal(twice.status,200);assert.equal((await twice.json()).job.id,body.job.id,'one website job at a time per customer');
 for(const url of ['http://10.0.0.1/','https://localhost/','http://192.168.0.1:8080/','ftp://bridal-fixture.co.uk/'])assert.equal((await call({action:'crawl',url})).status,400,url);
 assert.equal((await call({action:'import_pages',urls:[]})).status,400);
 assert.equal((await call({action:'import_pages',urls:[SITE+'/a','https://other-fixture.co.uk/b']})).status,400,'one site at a time');
 assert.equal(queued.length,2);
 assert.deepEqual(imp.importRequest({action:'import_pages',urls:[SITE+'/a/','https://www.bridal-fixture.co.uk/b#x']}).payload,{mode:'pages',urls:[SITE+'/a','https://www.bridal-fixture.co.uk/b']});
 assert.deepEqual(imp.importRequest({action:'refresh_all'}).payload,{mode:'refresh'});
});

test('the retrievability check only reads: knowledge rows are unchanged and it uses the assistant\'s result count',async()=>{
 const {SEARCH_RESULTS}=await import('../../server/shared/live-brain.ts');
 assert.equal(imp.SEARCH_RESULTS,SEARCH_RESULTS);
 const ws=await newWorkspace('Read only');
 const client={asServiceRole:service};
 const saved=await refresh.saveWebsitePage(client,ws,null,{url:SITE+'/opening-hours',html:page('Opening hours | Bridal Fixture',filler('Opening hours'))});
 const before=JSON.stringify(await sourcesOf(ws.id));
 const chunksBefore=JSON.stringify(await service.entities.KnowledgeChunk.filter({workspace_id:ws.id},'created_date',500));
 const report=await imp.retrievalCheck(service,ws.id,[{source_id:saved.source.id,url:SITE+'/opening-hours',title:'Opening hours | Bridal Fixture'}]);
 assert.equal(report.found,1);assert.equal(report.pages[0].rank,1);
 assert.equal(JSON.stringify(await sourcesOf(ws.id)),before);
 assert.equal(JSON.stringify(await service.entities.KnowledgeChunk.filter({workspace_id:ws.id},'created_date',500)),chunksBefore);
 assert.equal(imp.titleQuestion('Opening hours | Bridal Fixture'),'Opening hours');
 assert.equal(imp.mainHeading('<h1>Our <b>gowns</b></h1>','https://a.co.uk'),'Our gowns');
});

test('the single-page import checks a page it already has instead of copying it',async()=>{
 const ws=await newWorkspace('Single page handler');
 const {default:ingest}=await loadSource('server/functions/ingestWebsite/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>owner},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:ws})}});
 const send=async(body:any)=>(await ingest(new Request('https://engage.example/api/functions/ingestWebsite',{method:'POST',body:JSON.stringify({workspaceId:ws.id,...body})}))).json();
 const text='Our fitting appointments last about an hour and are free of charge for every bride.';
 const first=await send({url:SITE+'/fittings',content:text,requestId:'a1'});
 const again=await send({url:SITE+'/fittings/?utm_source=mail#book',content:text,requestId:'a2'});
 assert.equal(again.source.id,first.source.id);assert.equal(again.status,'unchanged');
 const changed=await send({url:'http://www.bridal-fixture.co.uk/fittings',content:text+' Bring your own shoes.',requestId:'a3'});
 assert.equal(changed.status,'changed');assert.notEqual(changed.source.id,first.source.id);
 const rows=await sourcesOf(ws.id);
 assert.equal(rows.length,2);const replacement=rows.find((s:any)=>s.id===changed.source.id);
 assert.equal(replacement.replaces_source_id,first.source.id,'the change waits as a replacement');assert.equal(replacement.approved,false);
 assert.equal(replacement.source_url,'http://www.bridal-fixture.co.uk/fittings');
});

test('on the job lane a crawl reads one page per claim and gives the lane back, so other customers\' jobs run in between',async()=>{
 const ws=await newWorkspace('Lane crawl'),other=await newWorkspace('Other customer');
 const site=fixtureSite(BASE_PAGES());
 // Jobs other tests left waiting are cleared, so the claims below are this test's own.
 for(const left of await store.entity('BackgroundJob').filter({type:'website_import',status:{$in:['queued','processing','cancel_requested']}},'created_date',100))
  await jobs.mutateJob(left.id,()=>({status:'cancelled',stage:'cancelled',lease_owner:'',lease_expires_at:''}));
 const {job}=await jobs.enqueueJob({workspace:ws,user:owner,type:'website_import',payload:{mode:'pages',urls:[SITE+'/prices',SITE+'/opening-hours',SITE+'/about']},total:3});
 let now=Date.now();
 const deps={fetchPage:site.fetchPage,fetchHead:site.fetchHead,fetchText:site.fetchText,clock:()=>now,env:{ENGAGE_WEBSITE_IMPORT_DELAY_MS:'2000'},lock:(key:string,work:any)=>store.atomic(key,work)};
 let claimed=await jobs.claimNextJob({types:['website_import']});
 assert.equal(claimed.id,job.id);
 let row=await imp.runWebsiteImportJob(claimed,{service,owner:claimed.lease_owner,deps});
 assert.equal(row.status,'queued','back in the queue after one page');assert.equal(site.requests.length,1);
 assert.equal(Date.parse(row.available_at),now+2000,'due only when the next polite request may be made');
 assert.equal(row.lease_owner,'');assert.equal(row.attempts,0);
 assert.equal(jobs.publicJob(row).progress.done,1,'progress stays visible between pages');
 // Meanwhile another customer's job is claimed at once: the crawl is not due yet.
 const {job:otherJob}=await jobs.enqueueJob({workspace:other,user:owner,type:'website_import',payload:{mode:'pages',urls:[SITE+'/prices']},total:1});
 const next=await jobs.claimNextJob({types:['website_import']});
 assert.equal(next.id,otherJob.id);
 await jobs.mutateJob(otherJob.id,()=>({status:'cancelled',stage:'cancelled',lease_owner:'',lease_expires_at:''}));
 for(let i=0;i<10&&row.status==='queued';i++){
  now=Date.parse(row.available_at)+10;
  claimed=await jobs.claimNextJob({types:['website_import'],at:now});
  row=await imp.runWebsiteImportJob(claimed,{service,owner:claimed.lease_owner,deps});
 }
 assert.equal(row.status,'completed');assert.equal(row.result.counts.imported,3);assert.equal(site.requests.length,3);
 // Cancel while it waits between pages: it stops at once and keeps what was saved.
 const {job:third}=await jobs.enqueueJob({workspace:other,user:owner,type:'website_import',payload:{mode:'pages',urls:[SITE+'/about',SITE+'/prices']},total:2});
 now+=60_000;claimed=await jobs.claimNextJob({types:['website_import'],at:now});assert.equal(claimed.id,third.id);
 row=await imp.runWebsiteImportJob(claimed,{service,owner:claimed.lease_owner,deps});
 assert.equal(row.status,'queued');
 assert.equal((await jobs.cancelJob(third.id)).status,'cancelled');
 assert.equal((await sourcesOf(other.id)).length,1);
});

test('IPv6: only global unicast addresses are public; private, loopback, link-local, unique-local and mapped addresses are refused at every hop',async()=>{
 for(const ip of ['2606:4700:4700::1111','2a00:1450:4009:81f::200e','2001:4860:4860::8888'])assert.equal(website.publicIPv6(ip),true,ip);
 for(const ip of ['::','::1','fe80::1','fe80::1%eth0','fc00::1','fd12:3456::1','ff02::1','::ffff:10.0.0.1','::ffff:93.184.216.34','::ffff:7f00:1','::10.0.0.1','64:ff9b::a00:1','2001:db8::1','2001:0:4136::1','2002:a00:1::1','100::1','not-an-ip'])
  assert.equal(website.publicIPv6(ip),false,ip);
 assert.equal(website.publicAddress('93.184.216.34'),true);assert.equal(website.publicAddress('10.1.2.3'),false);assert.equal(website.publicAddress('fd00::5'),false);
 // A host with a public IPv4 address but a private IPv6 one is refused, on the first request and after a redirect.
 const lookup=async(host:string)=>host==='dual-fixture.co.uk'?['93.184.216.34','fd00::5']:host==='v6-fixture.co.uk'?['2606:4700:4700::1111']:['93.184.216.34'];
 await assert.rejects(()=>website.fetchWebsite('https://dual-fixture.co.uk/',{lookup,read:async()=>({html:'x'})}),/Private or reserved/);
 await assert.rejects(()=>website.fetchWebsite('https://bridal-fixture.co.uk/',{lookup,read:async()=>({location:'https://dual-fixture.co.uk/'})}),/Private or reserved/);
 await assert.rejects(()=>website.fetchWebsite('https://bridal-fixture.co.uk/',{lookup,read:async()=>({html:'x',url:'https://dual-fixture.co.uk/'})}),/Private or reserved/);
 await assert.rejects(()=>website.fetchWebsiteText('https://dual-fixture.co.uk/robots.txt',{lookup,read:async()=>''}),/Private or reserved/);
 assert.equal((await website.fetchWebsite('https://v6-fixture.co.uk/',{lookup,read:async()=>({html:'ok'})})).html,'ok','a public IPv6-only site is read');
});

test('a crawl and a manual import of the same page at the same moment make one source',async()=>{
 const ws=await newWorkspace('Race');
 let release:any;const gate=new Promise(resolve=>{release=resolve;});
 const html=page('Gown prices | Bridal Fixture',filler('Gown prices'));
 const site=fixtureSite({[SITE+'/prices']:{html}}),time=fakeTime();
 // Both saves pause at their duplicate lookup until the other one arrives (or 150 ms pass). Without a shared lock both
 // would see no stored page and both would add it; with the lock the second lookup only starts after the first save.
 let arrivals=0,meet:any;const met=new Promise(resolve=>{meet=resolve;});
 const KnowledgeSource=new Proxy(service.entities.KnowledgeSource,{get:(target:any,name)=>name!=='filter'?target[name]:async(query:any,...rest:any[])=>{
  if(query?.type==='website'&&!rest[2]){if(++arrivals>=2)meet();await Promise.race([met,new Promise(r=>setTimeout(r,150))]);}
  return target.filter(query,...rest);}});
 const racing={...service,entities:new Proxy(service.entities,{get:(target:any,name)=>name==='KnowledgeSource'?KnowledgeSource:target[name]})};
 // The crawl reads the page and then waits at the gate, so both saves are ready together.
 const {job}=await jobs.enqueueJob({workspace:ws,user:owner,type:'website_import',payload:{mode:'pages',urls:[SITE+'/prices']},total:1});
 const claimed=await jobs.claimNextJob({types:['website_import']});assert.equal(claimed.id,job.id);
 const crawl=jobs.runCheckpointedJob(claimed,{service,owner:claimed.lease_owner,work:(workspace:any,context:any)=>imp.runWebsiteImport(racing,workspace,claimed,context,{
  fetchPage:async(url:string)=>{const p=await site.fetchPage(url);await gate;return p;},fetchHead:site.fetchHead,fetchText:site.fetchText,wait:time.wait,clock:time.clock,lock:(key:string,work:any)=>store.exclusive(key,work)})});
 const {default:handler}=await loadSource('server/functions/manageWebsite/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{...racing,atomic:store.atomic,exclusive:store.exclusive}})},'../../shared/pilot.ts':{requestUser:async()=>owner},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:ws})}},{dynamic:true});
 const manual=handler(new Request('https://engage.example/api/functions/manageWebsite',{method:'POST',body:JSON.stringify({workspaceId:ws.id,action:'import',url:SITE+'/prices/',content:'Gown prices at Bridal Fixture is described here in plain words so the page has enough readable text to keep.',title:'Gown prices | Bridal Fixture'})}));
 release();
 const [done,response]=await Promise.all([crawl,manual]);
 assert.equal(done.status,'completed');assert.equal(response.status,200);
 const rows=(await sourcesOf(ws.id)).filter((s:any)=>!s.archived&&!s.replaces_source_id);
 assert.equal(rows.length,1,'one source for the page');
});

// What the extraction service really returns for a page: its title and the readable text as Markdown, no <head>, no
// <link>. readerPage() wraps that as <title>..</title><main>escaped text</main>. The rendered HTML comes from a second
// request with X-Return-Format: html. This fixture answers both ways, as the service does.
const readerStyle=(title:string,markdown:string)=>{const esc=(v:string)=>v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');return '<title>'+esc(title)+'</title><main>'+esc(markdown)+'</main>';};
test('reader-style pages: the canonical link comes from the rendered HTML, so two addresses of one page make one source',async()=>{
 const ws=await newWorkspace('Reader style');
 const words=' Alterations and fittings at Bridal Fixture are described here in plain words so the page has enough readable text.';
 const rendered=(canonical:string,links='')=>'<html><head><title>Our services | Bridal Fixture</title><link rel="canonical" href="'+canonical+'"></head><body><h1>Our services</h1><p>'+words+'</p>'+links+'</body></html>';
 const pages:any={
  [SITE+'/robots.txt']:{text:'User-agent: *\nAllow: /\n'},
  [SITE+'/']:{html:readerStyle('Bridal Fixture','# Welcome\n\nWelcome to Bridal Fixture, a bridal studio with plenty of readable words on its home page for visitors.'),
   head:'<html><head><title>Bridal Fixture</title></head><body><a href="/services">Services</a> <a href="/our-services">Our services</a></body></html>'},
  [SITE+'/services']:{html:readerStyle('Our services | Bridal Fixture','# Our services\n\n'+words),head:rendered(SITE+'/our-services')},
  [SITE+'/our-services']:{html:readerStyle('Our services | Bridal Fixture','# Our services\n\n'+words),head:rendered(SITE+'/our-services')},
 };
 const site=fixtureSite(pages),time=fakeTime();
 // Without the rendered HTML (the defect QA found) the two addresses would both be stored.
 assert.equal(pageMetaOf(pages[SITE+'/services'].html),'','the readable text alone carries no canonical link');
 const done=await runJob(ws,{mode:'site',start_url:SITE,max_pages:10},site,time);
 assert.equal(done.status,'completed');
 const stored=(await sourcesOf(ws.id)).map((s:any)=>s.source_url).sort();
 assert.deepEqual(stored,[SITE+'/',SITE+'/our-services']);
 assert.ok(done.result.pages.some((p:any)=>p.outcome==='duplicate'&&p.same_as===SITE+'/our-services'));
 assert.ok(site.requests.length>=3&&site.heads.length>=3,'each page read twice: readable text and rendered HTML');
 // The links found only in the rendered HTML were followed, and the stored text is the readable text.
 const ourServices=(await sourcesOf(ws.id)).find((s:any)=>s.source_url===SITE+'/our-services');
 const chunks=await service.entities.KnowledgeChunk.filter({workspace_id:ws.id,source_id:ourServices.id},'position',10);
 assert.match(chunks[0].content,/# Our services/);
 assert.equal(done.result.retrieval.pages.find((p:any)=>p.url===SITE+'/our-services').found,true);
});

test('reader-style pages: if the rendered HTML cannot be read, the page is still imported under the address read',async()=>{
 const ws=await newWorkspace('Reader style fallback');
 const pages:any={[SITE+'/robots.txt']:{text:'User-agent: *\nAllow: /\n'},
  [SITE+'/prices']:{html:readerStyle('Gown prices','# Gown prices\n\nGowns start at £1,450 at Bridal Fixture, with fittings included for every bride.'),head:undefined}};
 const site=fixtureSite(pages),time=fakeTime();
 site.fetchHead=async()=>{throw new Error('The public-page extraction service returned HTTP 500.');};
 const done=await runJob(ws,{mode:'pages',urls:[SITE+'/prices']},site,time);
 assert.equal(done.result.counts.imported,1);
 assert.equal((await sourcesOf(ws.id))[0].source_url,SITE+'/prices');
});

test('robots.txt matching takes linear time: 20 wildcards against a 2,000-character path finish in under 50 ms',()=>{
 const hostile='/'+'*a'.repeat(20)+'b';
 const path='/'+'a'.repeat(2000);
 const robots=imp.parseRobots('User-agent: *\nDisallow: '+hostile+'\n');
 const started=performance.now();
 const allowed=imp.robotsAllow(robots,'https://a.co.uk'+path);
 const took=performance.now()-started;
 assert.equal(allowed,true,'the hostile rule does not match');
 assert.ok(took<50,'took '+took.toFixed(1)+' ms');
 // Same semantics as before: prefix match, '*' anywhere, '$' anchors the end.
 assert.equal(imp.ruleMatch('/private','/private/x'),true);assert.equal(imp.ruleMatch('/private','/priv'),false);
 assert.equal(imp.ruleMatch('/*.pdf$','/a/b.pdf'),true);assert.equal(imp.ruleMatch('/*.pdf$','/a/b.pdf?x'),false);
 assert.equal(imp.ruleMatch('/*a*b','/xxaYYb/z'),true);assert.equal(imp.ruleMatch('/a*b$','/aXb'),true);assert.equal(imp.ruleMatch('/a*b$','/aXbc'),false);
 assert.equal(imp.ruleMatch('/','/'),true);assert.equal(imp.ruleMatch('*','/anything'),true);assert.equal(imp.ruleMatch('/x.y','/xzy'),false,'no regular-expression meaning');
 // Caps: an over-long rule is ignored, and at most 500 rules are kept.
 assert.deepEqual(imp.parseRobots('User-agent: *\nDisallow: /'+'x'.repeat(600)+'\n').rules,[]);
 assert.equal(imp.parseRobots('User-agent: *\n'+Array.from({length:800},(_,i)=>'Disallow: /p'+i).join('\n')).rules.length,imp.MAX_RULES);
});


test('a reader rate limit (429) puts the page back, due after its Retry-After (capped at 120 s), up to 5 times, never counted as read',async()=>{
 const ws=await newWorkspace('Rate limited');
 const pages=BASE_PAGES(),site=fixtureSite(pages),time=fakeTime();
 let busy=2;
 const fetchPage=site.fetchPage;
 site.fetchPage=async(url:string)=>{if(url===SITE+'/prices'&&busy-->0){const error:any=new Error('Website extraction is busy. Please try again shortly.');error.retryAfterMs=600_000;throw error;}return fetchPage(url);};
 const done=await runJob(ws,{mode:'pages',urls:[SITE+'/prices',SITE+'/opening-hours']},site,time);
 assert.equal(done.result.counts.imported,2);assert.equal(done.result.counts.failed,0);assert.equal(done.result.counts.pages_read,2,'a rate-limited attempt is not a page read');
 assert.equal(time.waits.filter(ms=>ms===120_000).length,2,'Retry-After capped at 120 s, twice: '+JSON.stringify(time.waits));
 // After 5 retries the page is a failure, not an endless wait.
 const ws2=await newWorkspace('Rate limited always');
 site.fetchPage=async(url:string)=>{if(url===SITE+'/prices'){const error:any=new Error('Website extraction is busy. Please try again shortly.');error.retryAfterMs=5_000;throw error;}return fetchPage(url);};
 const before=time.waits.length;
 const again=await runJob(ws2,{mode:'pages',urls:[SITE+'/prices']},site,time);
 assert.equal(again.result.counts.failed,1);assert.match(again.result.pages[0].reason,/busy/);
 assert.equal(time.waits.slice(before).filter(ms=>ms===5_000).length,imp.MAX_PAGE_RETRIES);
 // The reader's own error carries Retry-After in milliseconds; 10 s when it gives none.
 assert.equal(website.readerError(new Response('',{status:429,headers:{'retry-after':'7'}})).retryAfterMs,7000);
 assert.equal(website.readerError(new Response('',{status:429})).retryAfterMs,10_000);
 assert.equal(website.readerError(new Response('',{status:500})).retryAfterMs,undefined);
});

test('hostile markup: 300 KB of broken or deeply repeated tags is parsed in under 200 ms, and only the first 300 KB is read',()=>{
 const size=300_000;
 const hostile=['<a href="','<a ','<h1 ','<h1>','<link rel="canonical" ','<head','<script','<!--','<title','<','[x','<loc>','](/','<a\n'].map(unit=>unit.repeat(Math.ceil(size/unit.length)).slice(0,size));
 hostile.push('<a '+'x'.repeat(size)+'>');
 for(const html of hostile){
  const started=performance.now();
  imp.pageLinks(html,SITE+'/',SITE);imp.mainHeading(html,SITE+'/');imp.canonicalLink(html,SITE+'/');
  const took=performance.now()-started;
  assert.ok(took<200,JSON.stringify(html.slice(0,12))+' took '+took.toFixed(1)+' ms');
 }
 // stripHtml (knowledge.ts) is linear too: 2 MB of the same hostile text, well under a second.
 for(const unit of ['<head','<','<a href="','<title','<!--','<script']){
  const html=unit.repeat(Math.ceil(2_000_000/unit.length));
  const started=performance.now();stripHtmlOf(html,'');const took=performance.now()-started;
  assert.ok(took<1000,unit+' x 2 MB took '+took.toFixed(1)+' ms');
 }
 // Normal pages still give their canonical link, links and heading.
 const normal='<html><head><link href="/our-services" rel="alternate canonical"></head><body><h1>Our <em>services</em></h1><a href="/a">A</a> <a href=\'/b\'>B</a> <a href=/c>C</a> <a href="#top">Top</a></body></html>';
 assert.equal(imp.canonicalLink(normal,SITE+'/x'),SITE+'/our-services');
 assert.deepEqual(imp.pageLinks(normal,SITE+'/x',SITE),[SITE+'/a',SITE+'/b',SITE+'/c']);
 assert.equal(imp.mainHeading(normal,SITE+'/x'),'Our services');
 // Beyond the first 300 KB nothing is parsed.
 assert.equal(imp.canonicalLink(' '.repeat(imp.MAX_PARSE_CHARS)+'<link rel="canonical" href="/late">',SITE+'/'),'');
});

test('an import with pages that could not be read finishes partly failed, and Retry reads only those pages again',async()=>{
 const ws=await newWorkspace('Partly failed');
 const pages=BASE_PAGES();pages[SITE+'/opening-hours']={fail:'The public-page extraction service returned HTTP 503.'};
 const site=fixtureSite(pages);
 const deps={fetchPage:site.fetchPage,fetchHead:site.fetchHead,fetchText:site.fetchText,env:{ENGAGE_WEBSITE_IMPORT_DELAY_MS:'0'},lock:(key:string,work:any)=>store.atomic(key,work)};
 const run=async()=>{const claimed=await jobs.claimNextJob({types:['website_import'],at:Date.now()+600_000});return imp.runWebsiteImportJob(claimed,{service,owner:claimed.lease_owner,deps});};
 for(const left of await store.entity('BackgroundJob').filter({type:'website_import',status:{$in:['queued','processing','cancel_requested']}},'created_date',100))
  await jobs.mutateJob(left.id,()=>({status:'cancelled',stage:'cancelled',lease_owner:'',lease_expires_at:''}));
 const {job}=await jobs.enqueueJob({workspace:ws,user:owner,type:'website_import',payload:{mode:'pages',urls:[SITE+'/prices',SITE+'/opening-hours',SITE+'/moved-away']},total:3});
 let row=await run();
 assert.equal(row.id,job.id);assert.equal(row.status,'partially_failed');
 const view=jobs.publicJob(row);
 assert.equal(view.state,'partly_failed');assert.equal(view.can_retry,true);assert.match(row.error,/1 page could not be read/);
 assert.equal(row.result.counts.refused,1,'the private address is refused, not failed');
 // The page comes back; Retry reads only the failed page (not the refused one, not the saved one).
 pages[SITE+'/opening-hours']={html:page('Opening hours | Bridal Fixture',filler('Opening hours'))};
 const readBefore=site.requests.length;
 await jobs.retryJob(job.id);
 row=await run();
 assert.equal(row.status,'completed');
 assert.deepEqual(site.requests.slice(readBefore),[SITE+'/opening-hours']);
 assert.equal(row.result.counts.imported,2);assert.equal(row.result.counts.refused,1);assert.equal(row.result.counts.failed,0);
 assert.equal((await sourcesOf(ws.id)).length,2);
 // Only refused pages: the job fails with the reason, and nothing is retried.
 const ws2=await newWorkspace('Only refused');
 const {job:only}=await jobs.enqueueJob({workspace:ws2,user:owner,type:'website_import',payload:{mode:'pages',urls:[SITE+'/moved-away']},total:1});
 row=await run();
 assert.equal(row.id,only.id);assert.equal(row.status,'failed');assert.match(row.error,/not a public website address/);
 // QA-F1: nothing in it can be retried, so no Retry is offered and a retry request changes nothing.
 assert.equal(jobs.publicJob(row).can_retry,false);assert.equal(jobs.publicJob(row).can_remove,true);
 assert.equal((await jobs.retryJob(only.id)).status,'failed');
 assert.equal(jobs.publicJob(await store.entity('BackgroundJob').get(job.id)).can_retry,false,'the earlier job completed after its retry');
 assert.equal(imp.jobOutcome({imported:3}),null,'all read: completed');
 assert.equal(imp.jobOutcome({failed:2}).status,'failed','nothing read: failed');
});

test('Check for updates: a changed page waiting for approval is reported as waiting, not as updated',async()=>{
 const ws=await newWorkspace('Refresh wording');
 const pages=BASE_PAGES(),site=fixtureSite(pages),time=fakeTime();
 await runJob(ws,{mode:'pages',urls:[SITE+'/prices']},site,time);
 for(const source of await sourcesOf(ws.id))await workflow.approveSource(service,source,owner.email);
 pages[SITE+'/prices']={html:page('Gown prices | Bridal Fixture',filler('Gown prices')+'<p>Gowns start at £1,650.</p>')};
 time.tick(60_000);
 const done=await runJob(ws,{mode:'refresh'},site,time);
 assert.equal(done.result.counts.awaiting_approval,1);assert.equal(done.result.counts.updated,0);
 assert.equal(done.result.pages[0].outcome,'awaiting_approval');
 // With automatic approval the new version is in use, and only then is it 'updated'.
 const auto=await newWorkspace('Refresh wording auto',{auto_approve_sources:true});
 await runJob(auto,{mode:'pages',urls:[SITE+'/opening-hours']},site,time);
 pages[SITE+'/opening-hours']={html:page('Opening hours | Bridal Fixture',filler('Opening hours')+'<p>Now open on Mondays.</p>')};
 time.tick(60_000);
 const autoDone=await runJob(auto,{mode:'refresh'},site,time);
 assert.equal(autoDone.result.counts.updated,1);assert.equal(autoDone.result.counts.awaiting_approval,0);
});

test('a page save holding the website lock never makes a lead request or booking wait',async()=>{
 const ws=await newWorkspace('Lock split');
 assert.equal(imp.websitePagesLock(ws.id),'website-pages:'+ws.id);
 let release:any;const held=new Promise(resolve=>{release=resolve;});
 let saving=false;
 const save=store.exclusive(imp.websitePagesLock(ws.id),async()=>{saving=true;await held;});
 while(!saving)await new Promise(r=>setTimeout(r,1));
 // manageLeadRequest, calendarBooking and manageVisitorMemory run under the workspace key (runtime/lock-policy.ts).
 const {lockKeyFor}=await import('../../server/runtime/lock-policy.ts');
 for(const name of ['manageLeadRequest','calendarBooking','manageVisitorMemory'])assert.equal(lockKeyFor(name,{workspaceId:ws.id},'x'),ws.id,name);
 const started=performance.now();
 const lead=await Promise.race([store.atomic(ws.id,async()=>'lead saved'),new Promise(r=>setTimeout(()=>r('blocked'),1000))]);
 assert.equal(lead,'lead saved');assert.ok(performance.now()-started<200);
 // A second website save does wait for the first (one source per page).
 let second=false;const next=store.exclusive(imp.websitePagesLock(ws.id),async()=>{second=true;});
 await new Promise(r=>setTimeout(r,30));assert.equal(second,false);
 release();await save;await next;assert.equal(second,true);
 // manageWebsite no longer runs inside the workspace lock: its reads call the extraction service.
 assert.equal(lockKeyFor('manageWebsite',{workspaceId:ws.id},'x'),null);
});

// I-5: the linear stripHtml must give exactly what the regular-expression version gave. The previous implementation is
// kept here as the reference and both are run over random markup built from the awkward pieces.
const {decodeEntities}=await import('../../server/shared/knowledge.ts');
function stripHtmlBefore(html:any, baseUrl:any) {
  let body = String(html || '');
  const titleMatch = body.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1]).replace(/\s+/g, ' ').trim() : '';

  body = body
    .replace(/<head\b[\s\S]*?<\/head>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const links:string[] = [];
  const linkPattern = /<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>/gi;
  let match;
  while ((match = linkPattern.exec(body))) {
    try {
      links.push(new URL(match[1], baseUrl).toString());
    } catch {
      // ignore malformed links
    }
  }

  const text = decodeEntities(
    body
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return { title, text, links };
}
test('stripHtml is byte-identical to the previous implementation on random markup',()=>{
 const parts=['<','>','<a ','<a href="/x">','href=','"',"'",'#','<head>','</head>','<HEAD x>','<title>','</title>','<TiTle a=1>','<script>','</script>','<style>','</style>','<noscript>','<svg>','</svg>','<nav>','</nav>','<navbar>','<header>','</footer>','<!--','-->','<br/>','</p>','<p>','</div>','</h2>','text ',' ','\n','\t','&amp;','&nbsp;','&#39;','x','<a\nhref = \'/y\'>','<>','<<','\u00a0','http://a.b/c'];
 let seed=11;const rnd=(n:number)=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
 for(let i=0;i<20000;i++){
  let html='';for(let k=1+rnd(30);k>0;k--)html+=parts[rnd(parts.length)];
  assert.deepEqual(stripHtmlOf(html,SITE+'/'),stripHtmlBefore(html,SITE+'/'),JSON.stringify(html));
 }
});
