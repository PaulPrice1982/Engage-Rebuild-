// Listings catalogue: the items (properties, vehicles, courses, rooms, holidays) the assistant can show to visitors as
// cards. This gate covers the fixed search interface (keywords, price, attribute filters, "at least" counts, workspace
// isolation, hidden items and unsafe addresses), the CSV preview and import with per-row errors and upserts, the feed
// refresh with its network safety, the manual add, edit, hide and delete, who may use the page, the audit, the customer
// data export and the whole-customer erasure. The real store test runs search and import on SQLite. The tests after
// it answer the audit of 02b5103: the feed at the item limit, listing prices, search hints and filters, a feed address
// changed during a read, the worker's narrow read, back-off, audit and lock, and the page's lock, cooldown and feed
// address rules. Each was checked to fail with its guard removed. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import https from 'node:https';
import {execFileSync} from 'node:child_process';

const dir=mkdtempSync(path.join(tmpdir(),'engage-catalogue-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:path.join(dir,'engage.sqlite'),STORAGE_PATH:path.join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:path.join(dir,'local')});
const {loadSource}=await import('./helpers/load-source.ts');
const {memoryService}=await import('./helpers/memory-service.ts');
const catalogue=await import('../../server/shared/catalogue.ts');
const {EXPORT_PARTS}=await import('../../server/shared/customer-export.ts');
const {applyRetention}=await import('../../server/shared/retention.ts');
const {schemas,validate}=await import('../../server/runtime/schema.ts');
const net=await import('../../server/shared/detent-actions-net.ts');
const store=await import('../../server/runtime/store.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});
const {searchCatalogue,catalogueAvailable,refreshFeed,refreshDueFeeds,parseCatalogueCsv,applyImport,FEED_MAX_BYTES}=catalogue;

const OWNER={role:'user',email:'owner@example.com'};
const item=(id:string,extra:any={})=>({id,workspace_id:'A',status:'active',source:'manual',currency:'GBP',summary:'',attributes:{},image_url:'',price:null,updated_date:'2026-12-01T10:00:00.000Z',...extra});
const SEED=[
 item('flat',{title:'Two bedroom flat by the river',url:'https://agent.example.co.uk/flat',image_url:'https://img.example.co.uk/flat.jpg',price:245000,summary:'Bright flat with a balcony near the station.',attributes:{bedrooms:'2',property_type:'Flat',location:'Leeds'},updated_date:'2026-12-03T10:00:00.000Z'}),
 item('house',{title:'Three bedroom family house',url:'https://agent.example.co.uk/house',price:375000,summary:'Semi-detached with a garden.',attributes:{bedrooms:'3',property_type:'House',location:'Harrogate, North Yorkshire',bathrooms:'2',garden:'Yes',parking:'Driveway'}}),
 item('big',{title:'Five bedroom detached house',url:'https://agent.example.co.uk/big',price:695000,summary:'Large garden and a double garage.',attributes:{bedrooms:'5',property_type:'House',location:'Leeds'}}),
 item('cottage',{title:'Holiday cottage',url:'https://agent.example.co.uk/cottage',price:null,attributes:{bedrooms:'4',location:'Whitby'}}),
 item('hidden',{title:'Hidden four bedroom house',url:'https://agent.example.co.uk/hidden',status:'hidden',price:400000,attributes:{bedrooms:'4',property_type:'House'}}),
 item('other',{workspace_id:'B',title:'Other agency four bedroom house',url:'https://other.example.co.uk/x',price:390000,attributes:{bedrooms:'4',property_type:'House'}}),
 item('bad-link',{title:'Unsafe house link',url:'javascript:alert(1)',price:300000,attributes:{property_type:'House'}}),
 item('bad-image',{title:'Bungalow with a data image',url:'https://agent.example.co.uk/bungalow',image_url:'data:image/png;base64,AAAA',price:310000,attributes:{property_type:'Bungalow'}}),
 item('http-image',{title:'Maisonette with an http image',url:'https://agent.example.co.uk/maisonette',image_url:'http://img.example.co.uk/m.jpg',price:280000,attributes:{property_type:'Maisonette'}}),
];
const workspaces=[{id:'A',owner_email:'owner@example.com',admin_emails:['admin@example.com'],member_emails:['member@example.com'],status:'active'},{id:'B',owner_email:'b@example.com',status:'active'}];

// The staff audit writer reads the chain head with list(); the in-memory store has only filter().
function withAudit(service:any){
 return {...service,entities:new Proxy(service.entities,{get(target,name:string){const entity=target[name];return name==='StaffAuditEvent'?{...entity,list:(sort:string,limit:number)=>entity.filter({},sort,limit)}:entity;}})};
}
async function fixture({user=OWNER as any,seed={} as any,lock=null as any}={}){
 const f=memoryService({Workspace:structuredClone(workspaces),CatalogueItem:structuredClone(SEED),StaffAuditEvent:[],...seed});
 const service=withAudit(f.service);
 const file='server/functions/manageCatalogue/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user};
  else if(ref.endsWith('/runtime/store.ts'))deps[ref]={atomic:lock||f.lock};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageCatalogue',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 return {...f,service,call};
}
const ids=(cards:any[])=>cards.map(card=>card.id);

test('search: keywords score title, details and summary; only this workspace\'s active items with safe links are returned',async()=>{
 const {service}=memoryService({CatalogueItem:structuredClone(SEED)});
 const houses=await searchCatalogue(service,'A','Show me a house with a garden',undefined,10);
 assert.deepEqual(ids(houses).slice(0,2),['house','big'],'title and detail matches rank first; "garden" in the summary lifts the family house');
 assert.ok(!ids(houses).includes('hidden'),'a hidden item is never returned');
 assert.ok(!ids(houses).includes('other'),'another customer\'s item is never returned');
 assert.ok(!ids(houses).includes('bad-link'),'an item whose link is not https is never returned');
 assert.deepEqual(ids(await searchCatalogue(service,'A','FLATS')),['flat'],'case-insensitive, and a plural finds the singular');
 assert.deepEqual(ids(await searchCatalogue(service,'A','castle')),[],'no keyword match, no cards');
 assert.equal((await searchCatalogue(service,'A','',undefined,3)).length,3,'an empty query lists the newest items, up to the limit');
 assert.deepEqual(ids(await searchCatalogue(service,'B','house')),['other'],'workspace B sees only its own item');
 assert.deepEqual(await searchCatalogue(service,'','house'),[],'no workspace, nothing');
 const [card]=await searchCatalogue(service,'A','river flat');
 assert.deepEqual(card,{type:'listing',id:'flat',title:'Two bedroom flat by the river',url:'https://agent.example.co.uk/flat',image_url:'https://img.example.co.uk/flat.jpg',price:245000,currency:'GBP',
  summary:'Bright flat with a balcony near the station.',facts:[{label:'Bedrooms',value:'2'},{label:'Property type',value:'Flat'},{label:'Location',value:'Leeds'}]},'the card has the fixed shape');
 const [family]=await searchCatalogue(service,'A','family house');
 assert.deepEqual(family.facts.map((f:any)=>f.label),['Bedrooms','Bathrooms','Property type','Location'],'at most four facts, in a stable order (known keys first)');
});

test('search: price range, attribute filters and "at least" counts',async()=>{
 const {service}=memoryService({CatalogueItem:structuredClone(SEED)});
 assert.deepEqual(ids(await searchCatalogue(service,'A','house',{price_max:400000})),['house'],'price_max keeps items at or under the price');
 assert.deepEqual(ids(await searchCatalogue(service,'A','house',{price_min:400000})),['big'],'price_min keeps items at or over the price');
 assert.ok(!ids(await searchCatalogue(service,'A','',{price_min:0},10)).includes('cottage'),'an item with no price is left out once a price filter is given');
 assert.deepEqual(ids(await searchCatalogue(service,'A','',{attributes:{Bedrooms:'3'}},10)).sort(),['big','cottage','house'],'"3" bedrooms means at least 3 (a count key)');
 assert.deepEqual(ids(await searchCatalogue(service,'A','',{attributes:{bedroom:'4+'}},10)).sort(),['big','cottage'],'"4+" means at least 4, and the key matches without the final s');
 assert.deepEqual(ids(await searchCatalogue(service,'A','',{attributes:{location:'leeds'}},10)).sort(),['big','flat'],'text matches case-insensitively');
 assert.deepEqual(ids(await searchCatalogue(service,'A','',{attributes:{location:'north yorkshire'}},10)),['house'],'text matches a phrase inside the value');
 assert.deepEqual(ids(await searchCatalogue(service,'A','',{attributes:{property_type:'house',bedrooms:'4'}},10)),['big'],'every filter must match');
 assert.deepEqual(ids(await searchCatalogue(service,'A','',{attributes:{year:'2020'}},10)),[],'an item without the attribute does not match');
 assert.ok(catalogue.attributeMatches({year:'2020'},'year','2020')&&!catalogue.attributeMatches({year:'2021'},'year','2020'),'a number on a key that is not a count must be equal');
 assert.ok(catalogue.attributeMatches({floor:'5'},'floor','at least 3'),'"at least 3" works on any key');
});

test('search: images must be https or are left out; javascript: and data: addresses never reach a card',async()=>{
 const {service}=memoryService({CatalogueItem:structuredClone(SEED)});
 const [bungalow]=await searchCatalogue(service,'A','bungalow');
 assert.equal(bungalow.image_url,'','a data: image is emptied');
 const [maisonette]=await searchCatalogue(service,'A','maisonette');
 assert.equal(maisonette.image_url,'','an http image is emptied');
 for(const card of await searchCatalogue(service,'A','',undefined,10)){assert.match(card.url,/^https:\/\//);assert.ok(!card.image_url||/^https:\/\//.test(card.image_url));}
 assert.equal(catalogue.safeHttps('javascript:alert(1)'),'');assert.equal(catalogue.safeHttps('data:text/html,hi'),'');assert.equal(catalogue.safeHttps('https://user:pw@example.com/x'),'');
 assert.equal(await catalogueAvailable(service,'A'),true);
 assert.equal(await catalogueAvailable(service,'C'),false,'a workspace with no items has no catalogue');
 const hiddenOnly=memoryService({CatalogueItem:[item('h',{workspace_id:'H',title:'Hidden',url:'https://x.example.com/',status:'hidden'})]});
 assert.equal(await catalogueAvailable(hiddenOnly.service,'H'),false,'hidden items do not count');
});

test('CSV: preview reports each row\'s problem and saves nothing; import adds the good rows; a second upload updates by source_key or link',async()=>{
 const f=await fixture({seed:{CatalogueItem:[]}});
 const listed=await f.call({action:'list'});
 assert.equal(listed.status,200);assert.match(listed.data.template,/^source_key,title,url,image_url,price,currency,summary/,'the template names the columns');
 const csv=['ref,title,url,image_url,price,currency,summary,Bedrooms,Location',
  'F1,River flat,https://agent.example.co.uk/f1,https://img.example.co.uk/f1.jpg,"£245,000",GBP,Near the station,2,Leeds',
  'F2,,https://agent.example.co.uk/f2,,100,GBP,,1,Leeds',
  'F3,No link,,,100,GBP,,1,Leeds',
  'F4,Price on application,https://agent.example.co.uk/f4,,POA,GBP,,3,York',
  'F5,Plain web link,http://agent.example.co.uk/f5,,100,GBP,,3,York',
  'F6,Insecure image,https://agent.example.co.uk/f6,http://img.example.co.uk/f6.jpg,,,,4,York'].join('\r\n');
 const preview=await f.call({action:'previewCsv',csv});
 assert.equal(preview.status,200,JSON.stringify(preview.data));
 // Changed on purpose (audit item 2): a price with no amount, such as POA, no longer makes the row fail; the item is
 // kept with no price and a warning. Row F4 was "about 300k", which is now read as 300000, so it became POA.
 assert.deepEqual(preview.data.counts,{valid:3,errors:3,add:3,update:0,room:1000});
 const byLine=Object.fromEntries(preview.data.rows.map((row:any)=>[row.line,row]));
 assert.match(byLine[3].errors.join(' '),/title is missing/);
 assert.match(byLine[4].errors.join(' '),/link \(url\) is missing/);
 assert.deepEqual(byLine[5].errors,[]);assert.equal(byLine[5].price,null);assert.match(byLine[5].warnings.join(' '),/price "POA" has no amount Engage can read, so the item is shown without a price/);
 assert.match(byLine[6].errors.join(' '),/starting with https:\/\//);
 assert.match(byLine[7].warnings.join(' '),/image was left out/);
 assert.deepEqual(byLine[2].attributes,{bedrooms:'2',location:'Leeds'},'extra columns become details');
 assert.equal(byLine[2].price,245000,'a price with a pound sign and commas is read');
 assert.equal(f.tables.CatalogueItem.length,0,'a preview saves nothing');
 const imported=await f.call({action:'importCsv',csv});
 assert.equal(imported.status,200);
 assert.equal(imported.data.result.created,3);assert.equal(imported.data.result.errors.length,3);
 assert.match(imported.data.message,/3 items added, 0 items updated, 3 rows skipped/);
 assert.equal(f.tables.CatalogueItem.length,3);
 for(const row of f.tables.CatalogueItem)assert.doesNotThrow(()=>validate('CatalogueItem',row),'every saved item fits the table');
 const f6=f.tables.CatalogueItem.find((row:any)=>row.source_key==='F6');
 assert.equal(f6.image_url,'');assert.equal(f6.currency,'GBP');assert.equal(f6.price,null);assert.equal(f6.source,'csv');assert.equal(f6.status,'active');
 // Hide one, then upload again: F1 by its reference (with a new link), F6 by its link (reference dropped), one new.
 await f.call({action:'setStatus',id:f6.id,status:'hidden'});
 const again=['source_key,title,url,price','F1,River flat (reduced),https://agent.example.co.uk/f1-new,235000',',Insecure image renamed,https://agent.example.co.uk/f6,1','F9,New one,https://agent.example.co.uk/f9,9'].join('\n');
 const second=await f.call({action:'previewCsv',csv:again});
 assert.deepEqual([second.data.counts.add,second.data.counts.update],[1,2],'the preview says which rows update existing items');
 const done=await f.call({action:'importCsv',csv:again});
 assert.deepEqual([done.data.result.created,done.data.result.updated],[1,2]);
 assert.equal(f.tables.CatalogueItem.length,4,'no duplicates');
 const f1=f.tables.CatalogueItem.find((row:any)=>row.source_key==='F1');
 assert.equal(f1.title,'River flat (reduced)');assert.equal(f1.url,'https://agent.example.co.uk/f1-new');assert.equal(f1.price,235000);
 const renamed=f.tables.CatalogueItem.find((row:any)=>row.id===f6.id);
 assert.equal(renamed.title,'Insecure image renamed');assert.equal(renamed.source_key,'F6','the reference is kept');assert.equal(renamed.status,'hidden','a hidden item stays hidden after a re-import');
 assert.equal((await f.call({action:'previewCsv',csv:'name,price\nx,1'})).data.error,'The first row must name the columns, including title and url. Download the template to see the layout.');
 assert.equal((await f.call({action:'importCsv',csv:'x'.repeat(1_000_001)})).status,400,'a file over 1 MB is refused');
 const actions=f.tables.StaffAuditEvent.map((row:any)=>row.action);
 assert.ok(actions.filter((a:string)=>a==='catalogue.import').length===2&&actions.includes('catalogue.item_hide'),'imports and changes are audited');
});

test('feed: a stubbed fetch imports a JSON feed, a later read removes items no longer listed, and a failed read changes nothing',async()=>{
 const {service,tables}=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',catalogue_feed:{url:'https://feeds.example.co.uk/listings.json',interval_hours:24}}],CatalogueItem:[item('mine',{title:'Added by hand',url:'https://agent.example.co.uk/mine'})]});
 let body=JSON.stringify({listings:[{id:'L1',name:'Flat one',link:'https://agent.example.co.uk/l1',price:200000,bedrooms:2,town:'Leeds'},{id:'L2',title:'Flat two',url:'https://agent.example.co.uk/l2',price:'210000'},{title:'Added by hand',url:'https://agent.example.co.uk/mine',price:99},{title:'Broken',url:'ftp://x'}]});
 const requests:any[]=[];
 const fetcher:any=async(request:any)=>{requests.push(request);return {status:200,headers:{'content-type':'application/json'},body,bytes:Buffer.byteLength(body),url:request.url,redirects:0};};
 const now=new Date('2026-12-09T10:00:00Z');
 const first=await refreshFeed(service,tables.Workspace[0],{fetcher,now});
 assert.equal(first.last_status,'partial');assert.deepEqual(first.last_counts,{created:2,updated:1,removed:0,skipped:1,held:0});
 assert.deepEqual([tables.CatalogueItem.find((row:any)=>row.id==='mine').price,tables.CatalogueItem.find((row:any)=>row.id==='mine').source],[99,'manual'],'the feed updates a hand-added item with the same link but does not take it over');
 assert.equal(requests[0].allowedHost,'feeds.example.co.uk','only the feed\'s own host may be reached');
 assert.ok(requests[0].timeoutMs<=15000&&requests[0].maxBytes<=FEED_MAX_BYTES&&requests[0].byteLimit===FEED_MAX_BYTES,'time and size limits are passed to the checked request');
 assert.equal(tables.Workspace[0].catalogue_feed.next_run_at,'2026-12-10T10:00:00.000Z','the next read is a day later');
 const l1=tables.CatalogueItem.find((row:any)=>row.source_key==='L1');
 assert.deepEqual([l1.title,l1.source,l1.attributes],['Flat one','feed',{bedrooms:'2',town:'Leeds'}]);
 body=JSON.stringify([{id:'L1',title:'Flat one',url:'https://agent.example.co.uk/l1',price:195000}]);
 const second=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-10T10:00:00Z')});
 assert.deepEqual(second.last_counts,{created:0,updated:1,removed:1,skipped:0,held:0});
 assert.deepEqual(tables.CatalogueItem.map((row:any)=>row.title).sort(),['Added by hand','Flat one'],'the item dropped from the feed is removed; the hand-added item stays even though the feed no longer lists it');
 body='[]';
 const empty=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-11T10:00:00Z')});
 assert.equal(empty.last_status,'failed');assert.match(empty.last_error,/no items, so your catalogue was left as it was/);
 assert.equal(tables.CatalogueItem.length,2,'an empty feed never empties the catalogue');
 const big:any=async()=>({status:200,headers:{},body:'x',bytes:FEED_MAX_BYTES+1,url:'',redirects:0});
 const oversize=await refreshFeed(service,tables.Workspace[0],{fetcher:big,now:new Date('2026-12-12T10:00:00Z')});
 assert.equal(oversize.last_status,'failed');assert.match(oversize.last_error,/larger than 1 MB/);
 const tooLarge:any=async()=>{throw new net.ActionNetworkError('response_too_large');};
 assert.match((await refreshFeed(service,tables.Workspace[0],{fetcher:tooLarge})).last_error,/larger than 1 MB/,'the network layer\'s own size cap is reported the same way');
 assert.equal(tables.CatalogueItem.length,2,'a refused feed changes nothing');
 // The worker job reads only feeds that are due.
 tables.Workspace.push({id:'later',owner_email:'x@example.com',catalogue_feed:{url:'https://feeds.example.co.uk/b.csv',interval_hours:24,next_run_at:'2030-01-01T00:00:00.000Z'}},
  {id:'never',owner_email:'y@example.com',catalogue_feed:{url:'https://feeds.example.co.uk/c.csv',interval_hours:0}},
  {id:'gone',owner_email:'z@example.com',customer_state:'archived',catalogue_feed:{url:'https://feeds.example.co.uk/d.csv',interval_hours:6}});
 tables.Workspace[0].catalogue_feed.next_run_at='2026-12-01T00:00:00.000Z';
 requests.length=0;body=JSON.stringify([{id:'L1',title:'Flat one',url:'https://agent.example.co.uk/l1'}]);
 const report=await refreshDueFeeds({service,fetcher,now:new Date('2026-12-13T10:00:00Z')});
 assert.deepEqual(report,{due:1,ok:1,failed:0});assert.equal(requests.length,1,'only the due feed is read');
});

test('feed: the real checked request refuses a private network address and an http address, with nothing fetched',async()=>{
 const {service,tables}=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',catalogue_feed:{url:'https://feeds.example.co.uk/listings.csv',interval_hours:24}}],CatalogueItem:[]});
 for(const address of ['10.0.0.5','127.0.0.1','169.254.169.254','192.168.1.10','::1']){
  net.useDetentActionNetwork({lookup:async()=>[{address,family:address.includes(':')?6:4}]});
  try{
   const result=await refreshFeed(service,tables.Workspace[0]);
   assert.equal(result.last_status,'failed');assert.match(result.last_error,/private or internal network address/,address+' is refused');
  }finally{net.useDetentActionNetwork(null);}
 }
 assert.equal(tables.CatalogueItem.length,0);
 assert.match(String((await catalogue.fetchFeed('http://feeds.example.co.uk/x.csv') as any).error),/https:\/\//,'http is refused before any lookup');
 const f=await fixture({seed:{CatalogueItem:[]}});
 assert.equal((await f.call({action:'saveFeed',url:'http://feeds.example.co.uk/x.csv',interval:24})).status,400);
 assert.equal((await f.call({action:'saveFeed',url:'https://feeds.example.co.uk:8443/x.csv',interval:24})).status,400,'a custom port is refused');
 const saved=await f.call({action:'saveFeed',url:'https://feeds.example.co.uk/listings.csv?key=synthetic',interval:12});
 assert.equal(saved.status,200);assert.equal(saved.data.feed.interval_hours,12);
 const audit=f.tables.StaffAuditEvent.find((row:any)=>row.action==='catalogue.feed_saved');
 assert.ok(audit&&audit.detail.includes('feeds.example.co.uk')&&!audit.detail.includes('key=synthetic'),'the audit records the feed\'s host, never the full address');
 net.useDetentActionNetwork({lookup:async()=>[{address:'10.1.2.3',family:4}]});
 try{
  const refreshed=await f.call({action:'refreshFeed'});
  assert.equal(refreshed.status,200);assert.equal(refreshed.data.feedFailed,true);assert.match(refreshed.data.message,/private or internal network address/);
 }finally{net.useDetentActionNetwork(null);}
 const removed=await f.call({action:'removeFeed'});assert.equal(removed.data.feed,null);
});

test('manual: add, edit, hide, show and delete one item; another customer\'s item cannot be touched',async()=>{
 const f=await fixture();
 const bad=await f.call({action:'save',item:{title:'',url:'javascript:alert(1)',price:'lots'}});
 // Changed on purpose (audit item 2): a price with no amount is a warning, not an error, so only the title and link fail.
 assert.equal(bad.status,400);assert.match(bad.data.error,/title is missing.*https:\/\//);assert.doesNotMatch(bad.data.error,/price/);
 const added=await f.call({action:'save',item:{title:'Studio flat',url:'https://agent.example.co.uk/studio',price:'150000',currency:'gbp',summary:'Compact studio.',attributes:{Bedrooms:'1','Property type':'Studio'},status:'hidden',source:'feed'}});
 assert.equal(added.status,200,JSON.stringify(added.data));
 const studio=f.tables.CatalogueItem.find((row:any)=>row.title==='Studio flat');
 assert.deepEqual([studio.price,studio.currency,studio.status,studio.source,studio.attributes],[150000,'GBP','active','manual',{bedrooms:'1',property_type:'Studio'}],'only the form\'s fields are taken');
 assert.deepEqual(ids(await searchCatalogue(f.service,'A','studio')),[studio.id]);
 assert.equal((await f.call({action:'save',id:studio.id,item:{title:'Studio flat with parking',url:'https://agent.example.co.uk/studio',price:'',attributes:{Bedrooms:'1'}}})).status,200);
 assert.equal(f.tables.CatalogueItem.find((row:any)=>row.id===studio.id).price,null,'an empty price means no price');
 await f.call({action:'setStatus',id:studio.id,status:'hidden'});
 assert.deepEqual(await searchCatalogue(f.service,'A','studio'),[],'a hidden item is not offered to visitors');
 const listed=await f.call({action:'list'});
 assert.deepEqual(listed.data.counts,{total:9,active:7,hidden:2},'the count covers shown and hidden items (eight seeded items of A plus the studio, which is hidden)');
 await f.call({action:'setStatus',id:studio.id,status:'active'});
 assert.equal((await searchCatalogue(f.service,'A','studio')).length,1);
 assert.equal((await f.call({action:'delete',id:studio.id})).status,200);
 assert.ok(!f.tables.CatalogueItem.some((row:any)=>row.id===studio.id));
 for(const action of ['delete','setStatus'])assert.equal((await f.call({action,id:'other',status:'hidden'})).status,404,'another customer\'s item is out of reach ('+action+')');
 assert.equal((await f.call({action:'save',id:'other',item:{title:'Mine now',url:'https://x.example.com/'}})).status,404);
 assert.equal(f.tables.CatalogueItem.find((row:any)=>row.id==='other').title,'Other agency four bedroom house');
 const actions=f.tables.StaffAuditEvent.map((row:any)=>row.action);
 for(const action of ['catalogue.item_create','catalogue.item_update','catalogue.item_hide','catalogue.item_show','catalogue.item_delete'])assert.ok(actions.includes(action),action+' is audited');
});

test('authorisation: owner, customer administrators and Detent staff only',async()=>{
 assert.equal((await (await fixture({user:null})).call({action:'list'})).status,401,'signed out');
 assert.equal((await (await fixture({user:{role:'user',email:'member@example.com'}})).call({action:'list'})).status,403,'a team member who is not an administrator');
 assert.equal((await (await fixture({user:{role:'user',email:'b@example.com'}})).call({action:'list'})).status,403,'another customer\'s owner');
 const admin=await fixture({user:{role:'user',email:'ADMIN@example.com'}});
 assert.equal((await admin.call({action:'save',item:{title:'By admin',url:'https://agent.example.co.uk/a'}})).status,200,'a customer administrator');
 assert.equal(admin.tables.StaffAuditEvent.at(-1).actor,'ADMIN@example.com');
 const staff=await fixture({user:{role:'admin',email:'staff@detent.example'}});
 assert.equal((await staff.call({action:'save',item:{title:'By staff',url:'https://agent.example.co.uk/s'}})).status,200,'Detent staff');
 assert.equal(staff.tables.StaffAuditEvent.at(-1).actor,'staff@detent.example','a staff change is in the audit log');
 const suspended=await fixture({seed:{Workspace:[{...workspaces[0],customer_state:'suspended'}]}});
 assert.equal((await suspended.call({action:'list'})).status,403,'a suspended customer cannot change the catalogue');
 assert.equal((await (await fixture()).call({action:'list',workspaceId:'B'})).status,403,'the owner of A cannot open B');
});

test('data rights: catalogue items are in the customer data export and are erased with the customer',async()=>{
 assert.ok(EXPORT_PARTS.some(part=>part.entity==='CatalogueItem'),'the export includes the catalogue');
 const tenantEntities=Object.keys(schemas).filter(name=>schemas[name].properties.workspace_id);
 assert.ok(tenantEntities.includes('CatalogueItem'),'the whole-customer erasure list (runtime/retention.ts) includes the catalogue');
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',customer_state:'archived',purge_after:'2026-12-01T00:00:00.000Z'},{id:'B',owner_email:'b@example.com'}],
  CatalogueItem:structuredClone(SEED),CustomerErasure:[],StaffAuditEvent:[]});
 const service=withAudit(f.service);
 await applyRetention({service,lock:f.lock,now:new Date('2026-12-09T10:00:00Z'),tenantEntities:tenantEntities.filter(name=>name in f.tables),eraseFiles:async()=>{},processTranscripts:false});
 assert.deepEqual(f.tables.CatalogueItem.map((row:any)=>row.id),['other'],'every item of the erased customer is gone; the other customer\'s item stays');
});

test('real store (SQLite): items save, search filters on workspace and status, and re-import upserts',async()=>{
 const service={entities:store.entities('catalogue-test')};
 const a=await store.entity('Workspace').create({business_name:'Synthetic agency',owner_email:'owner@example.invalid',embed_key:'catalogue-test-a'});
 const b=await store.entity('Workspace').create({business_name:'Other agency',owner_email:'other@example.invalid',embed_key:'catalogue-test-b'});
 const parsed=parseCatalogueCsv('source_key,title,url,price,bedrooms\nR1,Riverside flat,https://agent.example.co.uk/r1,200000,2\nR2,Garden house,https://agent.example.co.uk/r2,350000,3\nR3,Hidden house,https://agent.example.co.uk/r3,360000,4');
 await store.atomic('catalogue:'+a.id,()=>applyImport(service,a.id,parsed.rows,{source:'csv'}));
 await store.entity('CatalogueItem').create({workspace_id:b.id,title:'Their house',url:'https://other.example.co.uk/h',price:300000,currency:'GBP',attributes:{bedrooms:'5'},status:'active',source:'manual'});
 const hidden=(await store.entity('CatalogueItem').filter({workspace_id:a.id,source_key:'R3'}))[0];
 await store.entity('CatalogueItem').update(hidden.id,{status:'hidden'});
 assert.deepEqual((await searchCatalogue(service,a.id,'house',{attributes:{bedrooms:'3'}})).map(card=>card.title),['Garden house']);
 assert.deepEqual((await searchCatalogue(service,b.id,'house')).map(card=>card.title),['Their house']);
 const again=parseCatalogueCsv('source_key,title,url,price\nR2,Garden house (reduced),https://agent.example.co.uk/r2,340000');
 const result=await store.atomic('catalogue:'+a.id,()=>applyImport(service,a.id,again.rows,{source:'csv'}));
 assert.deepEqual([result.created,result.updated],[0,1]);
 const [card]=await searchCatalogue(service,a.id,'garden',{price_max:345000});
 assert.equal(card.title,'Garden house (reduced)');assert.equal(card.price,340000);
 assert.equal(await catalogueAvailable(service,a.id),true);
 assert.equal((await store.entity('CatalogueItem').filter({workspace_id:a.id})).length,3);
});

// ---- Audit follow-up (NO-GO on 02b5103): each test below fails on that commit or when the guard it names is removed ----

const feedWorkspace=(extra:any={})=>({id:'A',owner_email:'owner@example.com',catalogue_feed:{url:'https://feeds.example.co.uk/listings.json',interval_hours:24},...extra});
const jsonFetcher=(get:()=>any):any=>async(request:any)=>{const body=JSON.stringify(get());return {status:200,headers:{'content-type':'application/json'},body,bytes:Buffer.byteLength(body),url:request.url,redirects:0};};
const listing=(key:string,extra:any={})=>({id:key,title:'Listing '+key,url:'https://agent.example.co.uk/'+key,price:200000,...extra});

test('feed at the 1,000 item limit: listings it replaces are removed first, so the new ones fit; a full catalogue says why in plain words',async()=>{
 const manual=Array.from({length:400},(_,i)=>item('m'+i,{title:'Hand '+i,url:'https://agent.example.co.uk/hand/'+i}));
 const fromFeed=Array.from({length:600},(_,i)=>item('f'+i,{title:'Old '+i,url:'https://agent.example.co.uk/old/'+i,source:'feed',source_key:'OLD-'+i}));
 const {service,tables}=memoryService({Workspace:[feedWorkspace()],CatalogueItem:[...manual,...fromFeed]});
 // The feed re-keys every listing (new references and links): sold listings must go and the new ones must arrive.
 let feed=Array.from({length:600},(_,i)=>listing('NEW-'+i));
 const fetcher=jsonFetcher(()=>feed);
 // Removing all 600 at once trips the mass-removal guard first (more than half of the feed's items): nothing is
 // removed until the owner confirms, which the page sends as allowMassRemoval.
 const guarded=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-09T09:00:00Z')});
 assert.equal(guarded.last_status,'partial');assert.equal(guarded.last_counts.held,600);
 assert.match(guarded.last_error,/^This read would have removed 600 items of the 600 items that came from your feed, more than half, so they were kept/);
 assert.ok(tables.CatalogueItem.filter((row:any)=>String(row.source_key).startsWith('OLD-')).length===600,'nothing removed without confirmation');
 const first=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-09T10:00:00Z'),allowMassRemoval:true});
 assert.equal(first.last_status,'ok',first.last_error);
 assert.deepEqual(first.last_counts,{created:600,updated:0,removed:600,skipped:0,held:0});
 assert.equal(tables.CatalogueItem.length,1000);
 assert.ok(!tables.CatalogueItem.some((row:any)=>String(row.source_key).startsWith('OLD-')),'no sold listing stays live');
 // At exactly 1,000 items, one listing replaced by another arrives in the same read, not a cycle later.
 feed=[...feed.slice(1),listing('NEW-600')];
 const swap=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-10T10:00:00Z')});
 assert.equal(swap.last_status,'ok',swap.last_error);assert.deepEqual(swap.last_counts,{created:1,updated:599,removed:1,skipped:0,held:0});
 // Five more listings than there is room for: the reason is in last_error, not just a count.
 feed=[...feed,...Array.from({length:5},(_,i)=>listing('EXTRA-'+i))];
 const over=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-11T10:00:00Z')});
 assert.equal(over.last_status,'partial');assert.equal(over.last_counts.skipped,5);
 assert.match(over.last_error,/^5 items were skipped\. 5 new items were not added because your catalogue is full \(1,000 items\)\./);
 assert.equal(tables.CatalogueItem.length,1000);
});

test('prices as listings write them: words, k and m, a trailing currency and a mangled pound sign are read; no amount means no price, never a failed row or a deleted listing',async()=>{
 const {readPrice}=catalogue;
 const cases:Array<[unknown,number|null]>=[['POA',null],['Price on application',null],['Offers over £400,000',400000],['Guide price £350,000',350000],['1.5m',1500000],['£1.2 million',1200000],
  ['245000 GBP',245000],['�245,000',245000],['£1,250 pcm',1250],['400k',400000],['350000.00',350000],[275000,275000],['',null]];
 for(const [raw,want] of cases)assert.equal(readPrice(raw).price,want,String(raw));
 assert.match(String(readPrice('POA').warning),/no amount Engage can read/);
 assert.equal(readPrice('£245,000').warning,undefined);
 // A feed item whose price becomes "POA" is kept and updated; an item whose row failed its checks this time (no title)
 // is still named by the feed, so it is kept too. Only the listing the feed no longer names is removed.
 const {service,tables}=memoryService({Workspace:[feedWorkspace()],CatalogueItem:[]});
 let feed:any[]=[listing('L1'),listing('L2'),listing('L3')];
 const fetcher=jsonFetcher(()=>feed);
 await refreshFeed(service,tables.Workspace[0],{fetcher});
 assert.equal(tables.CatalogueItem.length,3);
 feed=[listing('L1',{price:'POA'}),{id:'L2',url:'https://agent.example.co.uk/L2',title:''},{url:'https://agent.example.co.uk/L4',title:'',price:'x'}];
 const result=await refreshFeed(service,tables.Workspace[0],{fetcher});
 assert.deepEqual(result.last_counts,{created:0,updated:1,removed:1,skipped:2,held:0});
 assert.deepEqual(tables.CatalogueItem.map((row:any)=>row.source_key).sort(),['L1','L2'],'L3 is gone; L2 stays because a row still names it');
 assert.equal(tables.CatalogueItem.find((row:any)=>row.source_key==='L1').price,null,'POA is stored as no price');
 // The same protection works by link when the failed row has no reference.
 feed=[listing('L1'),{url:'https://agent.example.co.uk/L2'}];
 await refreshFeed(service,tables.Workspace[0],{fetcher});
 assert.ok(tables.CatalogueItem.some((row:any)=>row.source_key==='L2'),'kept: its link is named by a row that failed');
});

test('search: a price filter is read like a listing price and an unreadable one returns nothing; "3 bed" and "three" are counts; two-letter words are whole words; the visitor\'s own words filter when no filters are given',async()=>{
 const seed=[...structuredClone(SEED),
  item('leeds3',{title:'Three bedroom terrace',url:'https://agent.example.co.uk/leeds3',price:350000,attributes:{bedrooms:'3',property_type:'House',location:'Leeds'}}),
  item('studio',{title:'Studio flat',url:'https://agent.example.co.uk/studio',price:150000,attributes:{location:'York'}}),
  item('parkst',{title:'Flat on Park St',url:'https://agent.example.co.uk/parkst',price:160000,attributes:{location:'York'}}),
  item('titlebeds',{title:'Three bed semi',url:'https://agent.example.co.uk/semi',price:300000,attributes:{location:'Leeds'},updated_date:'2026-11-01T10:00:00.000Z'})];
 const {service}=memoryService({CatalogueItem:seed});
 const filters=(value:any)=>({price_max:value} as any);
 assert.deepEqual(ids(await searchCatalogue(service,'A','house',filters('400k'))),ids(await searchCatalogue(service,'A','house',{price_max:400000})),'"400k" is 400,000');
 assert.ok((await searchCatalogue(service,'A','house',filters('400k'))).length>0);
 assert.deepEqual(await searchCatalogue(service,'A','house',filters('lots')),[],'an unreadable price filter means no results, not no filter');
 assert.deepEqual(await searchCatalogue(service,'A','house',{price_min:'cheap'} as any),[]);
 for(const wanted of ['3','3 bed','3 beds','3 bedrooms','three','three bedrooms','3+ bed','at least three'])
  assert.ok(catalogue.attributeMatches({bedrooms:'4'},'bedrooms',wanted)&&!catalogue.attributeMatches({bedrooms:'2'},'bedrooms',wanted),wanted+' means at least 3');
 assert.ok(catalogue.attributeMatches({bedrooms:'Three'},'bedrooms','3'),'a count written as a word is read');
 assert.deepEqual(ids(await searchCatalogue(service,'A','St',undefined,10)),['parkst'],'"St" does not find "Studio"');
 assert.deepEqual(ids(await searchCatalogue(service,'A','studio',undefined,10)),['studio']);
 const leeds=ids(await searchCatalogue(service,'A','3 bed under £400k in Leeds',undefined,10));
 assert.equal(leeds[0],'leeds3','the three bedroom Leeds home under £400k comes first');
 assert.ok(!leeds.includes('flat')&&!leeds.includes('big'),'neither the two bedroom flat nor the £695,000 house is offered');
 assert.ok(leeds.includes('titlebeds'),'a bedroom count in the title is used when the item has no bedrooms detail');
 assert.deepEqual(ids(await searchCatalogue(service,'A','house between £300k and £400k',undefined,10)).sort(),['house','leeds3'].sort());
 const given=ids(await searchCatalogue(service,'A','3 bed under £400k',{price_max:700000},10));
 assert.ok(given.includes('big')&&!given.includes('flat'),'a given price filter wins over "under £400k", but the bedroom words still apply');
 assert.ok(ids(await searchCatalogue(service,'A','under £400k',{attributes:{bedrooms:'5'}},10)).length===0,'a given bedrooms filter wins; the price words still apply');
 assert.deepEqual(catalogue.queryHints('at least 3 bedrooms').hints,{bedrooms:3},'"at least 3" is a bedroom count here, not a price');
});

test('search: every row is checked again for this workspace and active status, whatever the store returns',async()=>{
 const everything={entities:{CatalogueItem:{filter:async()=>structuredClone(SEED)}}};
 const cards=await searchCatalogue(everything,'A','house',undefined,10);
 assert.ok(cards.length>0);
 assert.ok(!ids(cards).includes('other')&&!ids(cards).includes('hidden'),'another customer\'s item and a hidden item are dropped even when the read returns them');
 assert.equal(await catalogueAvailable({entities:{CatalogueItem:{filter:async()=>[item('x',{workspace_id:'B',title:'x',url:'https://x.example.com/'})]}}},'A'),false);
});

test('feed: a read that finishes after the address was changed writes nothing, and keeps the new address\'s own schedule',async()=>{
 const {service,tables}=memoryService({Workspace:[feedWorkspace()],CatalogueItem:[]});
 const replaced={url:'https://feeds.example.co.uk/new.json',interval_hours:6,next_run_at:'2026-12-09T10:05:00.000Z',last_status:'',last_error:'',last_counts:null,last_run_at:''};
 const fetcher:any=async(request:any)=>{tables.Workspace[0].catalogue_feed=structuredClone(replaced);const body=JSON.stringify([listing('OLD')]);return {status:200,headers:{},body,bytes:body.length,url:request.url,redirects:0};};
 const result=await refreshFeed(service,structuredClone(tables.Workspace[0]),{fetcher,now:new Date('2026-12-09T10:00:00Z')});
 assert.equal(result.last_status,'replaced');
 assert.deepEqual(tables.Workspace[0].catalogue_feed,replaced,'the new feed does not inherit the old read\'s status or schedule');
 assert.equal(tables.CatalogueItem.length,0,'the old address\'s items are not imported');
});

test('worker: only feed settings are read, a feed that throws backs off instead of taking a place every run, and each import is audited inside the lock',async()=>{
 const f=memoryService({Workspace:[feedWorkspace({id:'boom'}),feedWorkspace()],CatalogueItem:[],StaffAuditEvent:[]});
 let held=0;const lock=async(key:string,work:()=>Promise<any>)=>{held++;try{return await work();}finally{held--;}};
 const outside:string[]=[];
 const base=withAudit(f.service);
 const service={entities:new Proxy(base.entities,{get(target,name:string){
  const entity=target[name];
  if(name==='Workspace')return {...entity,filter:async()=>{throw new Error('whole workspace rows were read');},
   select:async(where:any,fields:string[],sort:string,limit:number)=>{assert.deepEqual(fields,['catalogue_feed','customer_state']);const rows=(await entity.filter(where&&Object.keys(where).length?where:{},sort,limit)).map((row:any)=>({id:row.id,created_date:row.created_date,catalogue_feed:row.catalogue_feed,customer_state:row.customer_state}));return rows;}};
  if(name==='CatalogueItem')return {...entity,filter:async(q:any,...rest:any[])=>{if(q?.workspace_id==='boom')throw new Error('store failure');return entity.filter(q,...rest);},
   create:async(row:any)=>{if(!held)outside.push('create');return entity.create(row);},delete:async(id:string)=>{if(!held)outside.push('delete');return entity.delete(id);}};
  if(name==='StaffAuditEvent')return {...entity,create:async(row:any)=>{if(!held)outside.push('audit');return entity.create(row);}};
  return entity;}})};
 const now=new Date('2026-12-09T10:00:00Z'),fetcher=jsonFetcher(()=>[listing('W1')]);
 const report=await refreshDueFeeds({service,lock,fetcher,now});
 assert.deepEqual(report,{due:2,ok:1,failed:1});
 assert.deepEqual(outside,[],'the import and its audit event are written inside the lock');
 const boom=f.tables.Workspace.find((row:any)=>row.id==='boom').catalogue_feed;
 assert.equal(boom.last_status,'failed');assert.ok(Date.parse(boom.next_run_at)>=now.getTime()+6*3_600_000,'tried again after its interval, not on the next run');
 const audit=f.tables.StaffAuditEvent.find((row:any)=>row.action==='catalogue.feed_import');
 assert.ok(audit&&audit.workspace_id==='A'&&audit.detail.includes('"created":1')&&audit.detail.includes('feeds.example.co.uk')&&!audit.detail.includes('listings.json'),'one audit event per import, with counts and the host only');
 const again=await refreshDueFeeds({service,lock,fetcher,now:new Date(now.getTime()+10*60_000)});
 assert.deepEqual(again,{due:0,ok:0,failed:0},'neither the failing feed nor the one just read is due ten minutes later');
});

test('worker schedule: the job passes the store\'s lock to the feed import',async(t)=>{
 const marker=async(_key:string,work:()=>Promise<any>)=>work();let seen:any=null;
 const file='server/runtime/catalogue-schedule.ts';
 const mod=await loadSource(file,{'./store.ts':{entities:()=>({}),atomic:marker},'./coordination.ts':{onlyOne:async(_name:string,_ms:number,fn:()=>Promise<any>)=>({ran:true,result:await fn()})},
  '../shared/catalogue.ts':{refreshDueFeeds:async(args:any)=>{seen=args;return {due:0};}}});
 t.mock.timers.enable({apis:['setTimeout','setInterval']});
 const stop=mod.startCatalogueFeeds();
 try{t.mock.timers.tick(90_000);for(let i=0;i<5;i++)await Promise.resolve();}finally{stop();t.mock.timers.reset();}
 assert.ok(seen,'the job ran');assert.equal(seen.lock,marker,'the import runs under the store lock');
});

test('import guards: a feed with no usable row removes nothing; a CSV upload skips a feed item with a reason; a feed never shows an item you hid',async()=>{
 const {service,tables}=memoryService({CatalogueItem:[item('f1',{title:'From feed',url:'https://agent.example.co.uk/f1',source:'feed',source_key:'F1'}),item('f2',{title:'Hidden by you',url:'https://agent.example.co.uk/f2',source:'feed',source_key:'F2',status:'hidden'})]});
 const broken=catalogue.parseFeedBody(JSON.stringify([{title:'',url:'https://agent.example.co.uk/other'}]));
 const none=await applyImport(service,'A',broken.rows,{source:'feed'});
 assert.equal(none.removed,0);assert.equal(tables.CatalogueItem.length,2,'nothing is removed when the feed has no usable row');
 const csv=parseCatalogueCsv('source_key,title,url\nF1,Changed by upload,https://agent.example.co.uk/f1\nN1,New,https://agent.example.co.uk/n1');
 const preview=await catalogue.previewImport(service,'A',csv.rows);
 assert.deepEqual([preview.counts.add,preview.counts.errors],[1,1]);assert.equal(preview.rows[0].errors[0],catalogue.FEED_OWNED_ERROR);
 const uploaded=await applyImport(service,'A',csv.rows,{source:'csv'});
 assert.deepEqual([uploaded.created,uploaded.updated,uploaded.errors.length],[1,0,1]);
 const f1=tables.CatalogueItem.find((row:any)=>row.id==='f1');assert.deepEqual([f1.title,f1.source],['From feed','feed'],'the upload did not take over the feed item');
 const feed=catalogue.parseFeedBody(JSON.stringify([{id:'F1',title:'From feed',url:'https://agent.example.co.uk/f1'},{id:'F2',title:'Hidden by you',url:'https://agent.example.co.uk/f2',status:'active'}]));
 await applyImport(service,'A',feed.rows,{source:'feed'});
 assert.equal(tables.CatalogueItem.find((row:any)=>row.id==='f2').status,'hidden','hiding survives a refresh');
});

test('page: every change takes the catalogue lock, so two adds at 999 items cannot pass 1,000; Refresh now waits a minute between reads; feed host loses its final dot',async()=>{
 const many=Array.from({length:999},(_,i)=>item('n'+i,{title:'Item '+i,url:'https://agent.example.co.uk/n/'+i}));
 const f=await fixture({seed:{CatalogueItem:many}});
 // A lock that really serialises, with a slow read, as the real store's transaction lock does.
 const keys:string[]=[];let tail:Promise<any>=Promise.resolve();
 let held=0;const auditsOutside:string[]=[];
 const serial=(key:string,work:()=>Promise<any>)=>{keys.push(key);const inside=async()=>{held++;try{return await work();}finally{held--;}};const run=tail.then(inside,inside);tail=run.catch(()=>{});return run;};
 const entities=f.service.entities;
 const slowService={...f.service,entities:new Proxy(entities,{get(target,name:string){const entity=target[name];if(name==='StaffAuditEvent')return {...entity,create:async(row:any)=>{if(!held)auditsOutside.push(row.action);return entity.create(row);}};
  return name==='CatalogueItem'?{...entity,filter:async(...args:any[])=>{await new Promise(r=>setTimeout(r,5));return entity.filter(...args);}}:entity;}})};
 const file='server/functions/manageCatalogue/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:slowService})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>OWNER};
  else if(ref.endsWith('/runtime/store.ts'))deps[ref]={atomic:serial};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageCatalogue',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 const both=await Promise.all([call({action:'save',item:{title:'One',url:'https://agent.example.co.uk/one'}}),call({action:'save',item:{title:'Two',url:'https://agent.example.co.uk/two'}})]);
 assert.deepEqual(both.map(r=>r.status).sort(),[200,400],'only one of two simultaneous adds fits');
 assert.equal(f.tables.CatalogueItem.filter((row:any)=>row.workspace_id==='A').length,1000);
 const id=f.tables.CatalogueItem.find((row:any)=>row.workspace_id==='A').id;
 keys.length=0;
 await call({action:'importCsv',csv:'title,url\nX,https://agent.example.co.uk/x'});
 await call({action:'setStatus',id,status:'hidden'});
 await call({action:'delete',id});
 const saved=await call({action:'saveFeed',url:'https://feeds.example.co.uk./listings.csv',interval:24});
 assert.equal(saved.data.feed.url,'https://feeds.example.co.uk/listings.csv','the final dot of the host is not kept');
 assert.equal(catalogue.checkFeedUrl('https://feeds.example.co.uk./x.csv').url,'https://feeds.example.co.uk/x.csv');
 net.useDetentActionNetwork({lookup:async()=>[{address:'10.1.2.3',family:4}]});
 try{
  const first=await call({action:'refreshFeed'});assert.equal(first.status,200);
  const second=await call({action:'refreshFeed'});
  assert.equal(second.status,429);assert.match(second.data.error,/less than a minute ago/);
 }finally{net.useDetentActionNetwork(null);}
 await call({action:'removeFeed'});
 assert.deepEqual(keys,Array(8).fill('catalogue:A'),'upload, hide, delete, save feed, each Refresh now claim (two), the read\'s import and remove feed each take the lock');
 assert.deepEqual(auditsOutside,[],'every audit event, the CSV import\'s included, is written inside the lock');
});

test('feed over the real checked request: byteLimit lets a feed past the 256 KB action ceiling, up to 1 MB and no more; a redirect may not change port',async()=>{
 execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',path.join(dir,'key.pem'),'-out',path.join(dir,'cert.pem'),'-days','1','-subj','/CN=feeds.catalogue.test',
  '-addext','subjectAltName=DNS:feeds.catalogue.test'],{stdio:'ignore'});
 const cert=fs.readFileSync(path.join(dir,'cert.pem')),key=fs.readFileSync(path.join(dir,'key.pem'));
 const rows=(count:number)=>'title,url\n'+Array.from({length:count},(_,i)=>'Listing number '+i+' '+'x'.repeat(200)+',https://agent.example.co.uk/l/'+i).join('\n');
 const medium=rows(1300),large=rows(4600);
 assert.ok(Buffer.byteLength(medium)>net.MAX_RESPONSE_BYTES&&Buffer.byteLength(medium)<FEED_MAX_BYTES&&Buffer.byteLength(large)>FEED_MAX_BYTES);
 let port=0;
 const server=https.createServer({cert,key},(req,res)=>{
  if(req.url==='/medium.csv'){res.writeHead(200,{'content-type':'text/csv'});return res.end(medium);}
  if(req.url==='/large.csv'){res.writeHead(200,{'content-type':'text/csv'});return res.end(large);}
  if(req.url==='/moved.csv'){res.writeHead(302,{location:'/medium.csv'});return res.end();}
  if(req.url==='/other-port.csv'){res.writeHead(302,{location:'https://feeds.catalogue.test:'+(port+1)+'/medium.csv'});return res.end();}
  res.writeHead(404);res.end();
 });
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',()=>r()));port=(server.address() as any).port;
 net.useDetentActionNetwork({ca:cert,lookup:async()=>[{address:'127.0.0.1',family:4}],isBlocked:(address:string)=>address==='127.0.0.1'?false:net.blockedAddress(address)});
 // The saved address cannot carry a port, so the test reaches its local server by adding the port to the request.
 const local:any=(request:any)=>net.secureRequest({...request,url:request.url.replace('feeds.catalogue.test/','feeds.catalogue.test:'+port+'/')});
 try{
  const ok=await catalogue.fetchFeed('https://feeds.catalogue.test/medium.csv',{fetcher:local});
  assert.ok('body' in ok&&ok.body.length===medium.length,'a feed over 256 KB and under 1 MB is read whole');
  const big=await catalogue.fetchFeed('https://feeds.catalogue.test/large.csv',{fetcher:local});
  assert.match(String((big as any).error),/larger than 1 MB/,'a feed over 1 MB is cut off by the network layer');
  assert.ok('body' in await catalogue.fetchFeed('https://feeds.catalogue.test/moved.csv',{fetcher:local}),'a redirect on the same host and port is followed');
  const moved=await catalogue.fetchFeed('https://feeds.catalogue.test/other-port.csv',{fetcher:local});
  assert.match(String((moved as any).error),/redirects to a different website or port/,'a redirect to another port on the same host is refused');
 }finally{net.useDetentActionNetwork(null);server.close();}
});

// ---- Second audit follow-up (GO on d5b3842, fixes before release): each test fails on d5b3842 ----

test('prices: percentages are never prices, a currency sign marks the price, "now" wins over "was", several unmarked amounts and negatives give no price',async()=>{
 const {readPrice}=catalogue;
 const cases:Array<[unknown,number|null]>=[['Reduced 10% £300,000',300000],['Sleeps 6, £900 pw',900],['12 months £500',500],['Was £350,000 now £300,000',300000],
  ['Reduced from £400,000 to £375,000',375000],['Now £300,000, was £350,000',300000],['Reduced 10%',null],['10 per cent off £200',200],['£300,000 - £350,000',300000],['-5',null],['-£5',null],['Sleeps 6, 900 pw',null],[-1,null],['�1,250 pcm',1250]];
 for(const [raw,want] of cases)assert.equal(readPrice(raw).price,want,String(raw));
 assert.match(String(readPrice('Sleeps 6, 900 pw').warning),/more than one amount and none is marked with a currency sign/);
 assert.match(String(readPrice('-5').warning),/below zero/);
});

test('visitor\'s words: every phrase is tried until one is a price; ranges, years, areas, budgets and "max" are read as people write them',async()=>{
 const {queryHints}=catalogue;
 assert.deepEqual(queryHints('up to 4 guests under £500').hints,{price_max:500});
 const miles=queryHints('under 5 miles from the station under £300k');
 assert.deepEqual(miles.hints,{price_max:300000});assert.ok(!miles.rest.includes('300k'),'the price is not left as a keyword');
 assert.deepEqual(queryHints('3-4 bed in Leeds').hints,{bedrooms:3},'"3-4 bed" means at least 3');
 assert.deepEqual(queryHints('cars from 2015').hints,{},'a year after "from" is not a price');
 assert.deepEqual(queryHints('cars from £2015').hints,{price_min:2015});
 assert.deepEqual(queryHints('over 1500 sq ft').hints,{},'an area is not a price');
 assert.deepEqual(queryHints('budget £400k').hints,{price_max:400000});
 assert.deepEqual(queryHints('£400k max').hints,{price_max:400000});
 assert.deepEqual(queryHints('£250k+ house').hints,{price_min:250000});
 const {service}=memoryService({CatalogueItem:structuredClone(SEED)});
 assert.deepEqual(ids(await searchCatalogue(service,'A','house budget £400k',undefined,10)),['house'],'budget is a price limit and not a keyword');
});

test('feed: the next read is worked out from the interval saved when the read finishes, and a failed read is audited with the host only',async()=>{
 const f=memoryService({Workspace:[feedWorkspace()],CatalogueItem:[],StaffAuditEvent:[]});
 const service=withAudit(f.service);
 const now=new Date('2026-12-09T10:00:00Z');
 const fetcher:any=async(request:any)=>{f.tables.Workspace[0].catalogue_feed.interval_hours=6;const body=JSON.stringify([listing('N1')]);return {status:200,headers:{},body,bytes:body.length,url:request.url,redirects:0};};
 await refreshFeed(service,structuredClone(f.tables.Workspace[0]),{fetcher,now});
 assert.equal(f.tables.Workspace[0].catalogue_feed.next_run_at,'2026-12-09T16:00:00.000Z','six hours, the interval saved during the read');
 const down:any=async()=>({status:503,headers:{},body:'',bytes:0,url:'',redirects:0});
 const failed=await refreshFeed(service,f.tables.Workspace[0],{fetcher:down,now:new Date('2026-12-09T17:00:00Z')});
 assert.equal(failed.last_status,'failed');
 const events=f.tables.StaffAuditEvent.filter((row:any)=>row.action==='catalogue.feed_import');
 assert.equal(events.length,2,'the successful read and the failed read are both audited');
 const last=JSON.parse(events[1].detail).after;
 assert.equal(last.status,'failed');assert.equal(last.host,'feeds.example.co.uk');assert.match(last.reason,/HTTP 503/);
 assert.ok(!events[1].detail.includes('listings.json'),'never the full address');
});

test('feed: the mass-removal guard keeps the items when a read would remove more than half (and more than 10), until the owner confirms',async()=>{
 const seedFeed=(count:number)=>Array.from({length:count},(_,i)=>item('g'+i,{title:'Feed '+i,url:'https://agent.example.co.uk/g/'+i,source:'feed',source_key:'G'+i}));
 // 10 of 15 missing: not more than 10, so they go.
 let m=memoryService({Workspace:[feedWorkspace()],CatalogueItem:seedFeed(15)});
 let r=await refreshFeed(m.service,m.tables.Workspace[0],{fetcher:jsonFetcher(()=>Array.from({length:5},(_,i)=>listing('G'+i,{url:'https://agent.example.co.uk/g/'+i})))});
 assert.deepEqual([r.last_status,r.last_counts.removed,r.last_counts.held],['ok',10,0]);
 // 11 of 30 missing: not more than half, so they go.
 m=memoryService({Workspace:[feedWorkspace()],CatalogueItem:seedFeed(30)});
 r=await refreshFeed(m.service,m.tables.Workspace[0],{fetcher:jsonFetcher(()=>Array.from({length:19},(_,i)=>listing('G'+i,{url:'https://agent.example.co.uk/g/'+i})))});
 assert.deepEqual([r.last_status,r.last_counts.removed,r.last_counts.held],['ok',11,0]);
 // 11 of 20 missing: more than half and more than 10, so they are kept and the read is partial.
 m=memoryService({Workspace:[feedWorkspace()],CatalogueItem:seedFeed(20)});
 const nine=jsonFetcher(()=>Array.from({length:9},(_,i)=>listing('G'+i,{url:'https://agent.example.co.uk/g/'+i})));
 r=await refreshFeed(m.service,m.tables.Workspace[0],{fetcher:nine});
 assert.deepEqual([r.last_status,r.last_counts.removed,r.last_counts.held],['partial',0,11]);
 assert.match(r.last_error,/would have removed 11 items of the 20 items that came from your feed, more than half, so they were kept.*Read the feed and remove the missing items/);
 assert.equal(m.tables.CatalogueItem.length,20);
 r=await refreshFeed(m.service,m.tables.Workspace[0],{fetcher:nine,allowMassRemoval:true});
 assert.deepEqual([r.last_status,r.last_counts.removed],['ok',11]);assert.equal(m.tables.CatalogueItem.length,9);
});

test('page: Refresh now claims the read inside the lock, so two at once cannot both read; confirming a large removal may follow at once',async()=>{
 // A lock that really serialises, as the real store's transaction lock does.
 let tail:Promise<any>=Promise.resolve();
 const serial=(_key:string,work:()=>Promise<any>)=>{const run=tail.then(work,work);tail=run.catch(()=>{});return run;};
 const f=await fixture({lock:serial,seed:{CatalogueItem:Array.from({length:20},(_,i)=>item('g'+i,{title:'Feed '+i,url:'https://agent.example.co.uk/g/'+i,source:'feed',source_key:'G'+i})),
  Workspace:[{...workspaces[0],catalogue_feed:{url:'https://feeds.example.co.uk/listings.json',interval_hours:24}},workspaces[1]]}});
 let fetches=0;
 net.useDetentActionNetwork({lookup:async()=>{fetches++;await new Promise(r=>setTimeout(r,30));return [{address:'10.1.2.3',family:4}];}});
 try{
  const both=await Promise.all([f.call({action:'refreshFeed'}),f.call({action:'refreshFeed'})]);
  assert.deepEqual(both.map(r=>r.status).sort(),[200,429],'only one of two simultaneous Refresh now reads runs');
  assert.equal(fetches,1,'the feed was fetched once');
  assert.match(both.find(r=>r.status===429)!.data.error,/being read now|less than a minute ago/);
  assert.equal(f.tables.Workspace[0].catalogue_feed.refresh_started_at,'','the claim is cleared when the read finishes');
 }finally{net.useDetentActionNetwork(null);}
 // A read held back 11 of 20 items; "Read the feed and remove the missing items" may run straight away.
 Object.assign(f.tables.Workspace[0].catalogue_feed,{last_run_at:new Date().toISOString(),last_counts:{held:11}});
 const confirmed=await f.call({action:'refreshFeed',confirmRemoval:true});
 assert.equal(confirmed.status,200,'confirming is not held back by the one-minute wait');
 assert.equal((await f.call({action:'refreshFeed'})).status,429,'a plain Refresh now still is');
});

// Catalogue links (2026-12-09): the business keeps its catalogue itself, so a listing card in the conversation uses the
// link and photo given for each item, on any https host (a property portal). Every way in checks both fields the same
// way: https only, no user name or password, at most 2,000 characters, with a message that says so. The form refuses a
// bad image address; a CSV row or feed item keeps the item without its photo and says why.
test('link and image fields: any https host is accepted, http or a user name and password is refused with a clear message, on every path',async()=>{
 const PORTAL='https://www.portal-homes.example/property/12345?from=agent';
 const f=await fixture({seed:{CatalogueItem:[]}});
 // The form.
 const saved=await f.call({action:'save',item:{title:'Portal home',url:PORTAL,image_url:'https://media.portal-homes.example/12345.jpg',price:'300000'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row=f.tables.CatalogueItem.find((r:any)=>r.title==='Portal home');
 assert.equal(row.url,PORTAL,'a portal link is stored exactly as given');assert.equal(row.image_url,'https://media.portal-homes.example/12345.jpg');
 const card=catalogue.toCard(row)!;
 assert.equal(card.url,PORTAL);assert.equal(card.image_url,'https://media.portal-homes.example/12345.jpg','the search returns the stored link and photo');
 for(const [given,message] of [
  [{url:'http://www.portal-homes.example/property/1'},catalogue.LINK_ERROR],
  [{url:'https://agent:secret@www.portal-homes.example/property/1'},catalogue.LINK_ERROR],
  [{url:'https://www.portal-homes.example/'+'x'.repeat(2001)},catalogue.LINK_ERROR],
  [{url:PORTAL,image_url:'http://media.portal-homes.example/1.jpg'},catalogue.IMAGE_ERROR],
  [{url:PORTAL,image_url:'https://agent:secret@media.portal-homes.example/1.jpg'},catalogue.IMAGE_ERROR],
  [{url:PORTAL,image_url:'data:image/png;base64,AAAA'},catalogue.IMAGE_ERROR]] as Array<[any,string]>){
  const refused=await f.call({action:'save',item:{title:'Refused',...given}});
  assert.equal(refused.status,400,JSON.stringify(given));assert.equal(refused.data.error,message);
 }
 assert.ok(!f.tables.CatalogueItem.some((r:any)=>r.title==='Refused'),'nothing refused is saved');
 assert.match(catalogue.LINK_ERROR,/starting with https:\/\/ \(not http:\/\/\).*user name or password/);
 assert.match(catalogue.IMAGE_ERROR,/starting with https:\/\/ \(not http:\/\/\).*or leave it empty/);
 // A CSV upload.
 const csv=['source_key,title,url,image_url,price',
  'P1,Portal home,'+PORTAL+',https://media.portal-homes.example/p1.jpg,300000',
  'P2,Plain web link,http://www.portal-homes.example/p2,,300000',
  'P3,Link with a password,https://agent:secret@www.portal-homes.example/p3,,300000',
  'P4,Insecure photo,https://www.portal-homes.example/p4,http://media.portal-homes.example/p4.jpg,300000'].join('\r\n');
 const preview=await f.call({action:'previewCsv',csv});
 const lines=Object.fromEntries(preview.data.rows.map((r:any)=>[r.line,r]));
 assert.deepEqual(lines[2].errors,[],'a portal link is accepted from a CSV file');
 assert.deepEqual(lines[3].errors,[catalogue.LINK_ERROR]);assert.deepEqual(lines[4].errors,[catalogue.LINK_ERROR]);
 assert.deepEqual([lines[5].errors,lines[5].warnings],[[],[catalogue.IMAGE_WARNING]],'a CSV row with an http photo is kept, and the preview says why');
 const parsed=parseCatalogueCsv(csv).rows;
 assert.deepEqual(parsed.map(r=>[r.item?.url||'',r.item?.image_url||'']),[[PORTAL,'https://media.portal-homes.example/p1.jpg'],['',''],['',''],['https://www.portal-homes.example/p4','']],
  'the portal link and photo are kept as given; the http photo is left out');
 // A feed (the same checks; JSON here, CSV through the same parser).
 const feed=catalogue.parseFeedBody(JSON.stringify([{id:'F1',title:'Portal home',link:PORTAL,image:'https://media.portal-homes.example/f1.jpg'},{id:'F2',title:'Plain web link',link:'http://www.portal-homes.example/f2'},{id:'F3',title:'Insecure photo',link:PORTAL,image:'http://media.portal-homes.example/f3.jpg'}]),'application/json');
 assert.deepEqual(feed.rows.map(r=>[r.errors,r.item?.url||'',r.item?.image_url||'',r.warnings]),[
  [[],PORTAL,'https://media.portal-homes.example/f1.jpg',[]],[[catalogue.LINK_ERROR],'','',[]],[[],PORTAL,'',[catalogue.IMAGE_WARNING]]]);
});

// Audit of ac36517: a link or photo address must be on a public web name. IP addresses (IPv4 and IPv6, bracketed),
// single names, names ending in a dot, localhost and names under .local, .internal and .localhost are refused on every
// path, with a message that says why; the search and the card builder never use one already stored.
test('link and image addresses: IP addresses, single names, a final dot and local or internal names are refused',async()=>{
 const refused=['https://127.0.0.1/x.png','https://192.168.1.1/admin','https://localhost./x','https://[::1]/x','https://intranet/x',
  'https://localhost/x','https://printer.local/x','https://db.internal/x','https://app.localhost/x','https://www.example.co.uk./x',
  'https://[fe80::1]/x','https://0x7f.1/x','https://2130706433/x','https://10.0.0.5:443/x'];
 for(const address of refused)assert.equal(catalogue.safeHttps(address),'',address+' is refused');
 for(const address of ['https://www.portal-homes.example/property/1','https://media.example.co.uk/1.jpg','https://localhost.example.co.uk/x','https://internal.example.com/x','https://local.example.com/x'])
  assert.equal(catalogue.safeHttps(address),address,address+' is a public web name');
 const f=await fixture({seed:{CatalogueItem:[]}});
 for(const address of ['https://127.0.0.1/x.png','https://192.168.1.1/admin','https://localhost./x','https://[::1]/x','https://intranet/x']){
  const link=await f.call({action:'save',item:{title:'Refused link',url:address}});
  assert.equal(link.status,400,address);assert.equal(link.data.error,catalogue.LINK_HOST_ERROR,address);
  const image=await f.call({action:'save',item:{title:'Refused image',url:'https://www.portal-homes.example/1',image_url:address}});
  assert.equal(image.status,400,address);assert.equal(image.data.error,catalogue.IMAGE_HOST_ERROR,address);
  const [csvRow]=parseCatalogueCsv('title,url,image_url\r\nHome,'+address+',\r\n').rows;
  assert.deepEqual(csvRow.errors,[catalogue.LINK_HOST_ERROR],'CSV link '+address);
  const [feedRow]=catalogue.parseFeedBody(JSON.stringify([{title:'Home',url:'https://www.portal-homes.example/1',image:address}]),'application/json').rows;
  assert.deepEqual([feedRow.errors,feedRow.item?.image_url,feedRow.warnings],[[],'',[catalogue.IMAGE_HOST_WARNING]],'feed photo '+address);
  assert.match(String(catalogue.checkFeedUrl(address).error),/public web address/,'feed address '+address);
 }
 assert.ok(!f.tables.CatalogueItem.length,'nothing refused is saved');
 assert.match(catalogue.LINK_HOST_ERROR,/not an IP address, localhost, a local or internal name, or a name without a dot/);
 // A row already stored with such an address (written before this rule) is never offered, and its photo is never shown.
 assert.equal(catalogue.toCard({id:'x',title:'Old',url:'https://192.168.1.1/admin'}),null);
 assert.equal(catalogue.toCard({id:'y',title:'Old',url:'https://www.portal-homes.example/1',image_url:'https://127.0.0.1/x.png'})!.image_url,'');
 // A feed address with a final dot on a public name is still read as the same host.
 assert.equal(catalogue.checkFeedUrl('https://feeds.example.co.uk./x.csv').url,'https://feeds.example.co.uk/x.csv'); // The help tells the business what a photo on another site means for its visitors.
 const help=JSON.parse(fs.readFileSync('server/content/engage-help.json','utf8'));
 for(const key of ['catalogue-overview','catalogue-visitor-cards'])
  assert.ok(help.find((a:any)=>a.key===key).body.includes("so that site can see the visitor's IP address and browser (Engage sends no page address with it). If you use photos from another site, mention it in your privacy notice."),key);
});
