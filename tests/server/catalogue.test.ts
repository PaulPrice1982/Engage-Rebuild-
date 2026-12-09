// Listings catalogue: the items (properties, vehicles, courses, rooms, holidays) the assistant can show to visitors as
// cards. This gate covers the fixed search interface (keywords, price, attribute filters, "at least" counts, workspace
// isolation, hidden items and unsafe addresses), the CSV preview and import with per-row errors and upserts, the feed
// refresh with its network safety, the manual add, edit, hide and delete, who may use the page, the audit, the customer
// data export and the whole-customer erasure. The last test runs search and import on the real store (SQLite).
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';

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
async function fixture({user=OWNER as any,seed={} as any}={}){
 const f=memoryService({Workspace:structuredClone(workspaces),CatalogueItem:structuredClone(SEED),StaffAuditEvent:[],...seed});
 const service=withAudit(f.service);
 const file='server/functions/manageCatalogue/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user};
  else if(ref.endsWith('/runtime/store.ts'))deps[ref]={atomic:f.lock};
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
  'F4,Bad price,https://agent.example.co.uk/f4,,about 300k,GBP,,3,York',
  'F5,Plain web link,http://agent.example.co.uk/f5,,100,GBP,,3,York',
  'F6,Insecure image,https://agent.example.co.uk/f6,http://img.example.co.uk/f6.jpg,,,,4,York'].join('\r\n');
 const preview=await f.call({action:'previewCsv',csv});
 assert.equal(preview.status,200,JSON.stringify(preview.data));
 assert.deepEqual(preview.data.counts,{valid:2,errors:4,add:2,update:0,room:1000});
 const byLine=Object.fromEntries(preview.data.rows.map((row:any)=>[row.line,row]));
 assert.match(byLine[3].errors.join(' '),/title is missing/);
 assert.match(byLine[4].errors.join(' '),/link \(url\) is missing/);
 assert.match(byLine[5].errors.join(' '),/price "about 300k" is not a number/);
 assert.match(byLine[6].errors.join(' '),/starting with https:\/\//);
 assert.match(byLine[7].warnings.join(' '),/image was left out/);
 assert.deepEqual(byLine[2].attributes,{bedrooms:'2',location:'Leeds'},'extra columns become details');
 assert.equal(byLine[2].price,245000,'a price with a pound sign and commas is read');
 assert.equal(f.tables.CatalogueItem.length,0,'a preview saves nothing');
 const imported=await f.call({action:'importCsv',csv});
 assert.equal(imported.status,200);
 assert.equal(imported.data.result.created,2);assert.equal(imported.data.result.errors.length,4);
 assert.match(imported.data.message,/2 items added, 0 items updated, 4 rows skipped/);
 assert.equal(f.tables.CatalogueItem.length,2);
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
 assert.equal(f.tables.CatalogueItem.length,3,'no duplicates');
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
 assert.equal(first.last_status,'partial');assert.deepEqual(first.last_counts,{created:2,updated:1,removed:0,skipped:1});
 assert.deepEqual([tables.CatalogueItem.find((row:any)=>row.id==='mine').price,tables.CatalogueItem.find((row:any)=>row.id==='mine').source],[99,'manual'],'the feed updates a hand-added item with the same link but does not take it over');
 assert.equal(requests[0].allowedHost,'feeds.example.co.uk','only the feed\'s own host may be reached');
 assert.ok(requests[0].timeoutMs<=15000&&requests[0].maxBytes<=FEED_MAX_BYTES&&requests[0].byteLimit===FEED_MAX_BYTES,'time and size limits are passed to the checked request');
 assert.equal(tables.Workspace[0].catalogue_feed.next_run_at,'2026-12-10T10:00:00.000Z','the next read is a day later');
 const l1=tables.CatalogueItem.find((row:any)=>row.source_key==='L1');
 assert.deepEqual([l1.title,l1.source,l1.attributes],['Flat one','feed',{bedrooms:'2',town:'Leeds'}]);
 body=JSON.stringify([{id:'L1',title:'Flat one',url:'https://agent.example.co.uk/l1',price:195000}]);
 const second=await refreshFeed(service,tables.Workspace[0],{fetcher,now:new Date('2026-12-10T10:00:00Z')});
 assert.deepEqual(second.last_counts,{created:0,updated:1,removed:1,skipped:0});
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
 assert.equal(bad.status,400);assert.match(bad.data.error,/title is missing.*https:\/\/.*not a number/);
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
