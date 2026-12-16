// Product, listing and page cards in the conversation (2026-12-09). The assistant brings pages from the business's own
// website, listings from its catalogue and products from its store into typed chat and voice, as cards stored on the
// reply. This gate holds the rules: cards come only from this tenant's own records and approved domains, an invented
// link is never shown, filters work, tenants never see each other's cards, products come from the store connector,
// Add to basket uses the shop panel's basket, an upsell is offered once and never after a decline, commerce off gives
// view-only products, cards persist on the message and reach the transcript, and voice tool results produce cards.
// The model is simulated (useLiveTurn, a fake Realtime socket); the store is the built-in test store. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {EventEmitter} from 'node:events';

const dir=mkdtempSync(join(tmpdir(),'engage-chat-cards-'));
// Voice runs on the local SQLite store (live-voice.ts reads it directly); typed chat and the endpoints use the in-memory
// service. Live is on (a stub key; every model call below is simulated) and commerce is available to tenants that have it.
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 OPENAI_API_KEY:'sk-stub-not-a-key',ENGAGE_CAPABILITIES:'commerce_v1,live_voice',ANSWER_CACHE:'off',ANSWER_WARM:'off'});
const store=await import('../../server/runtime/store.ts');
const {loadSource}=await import('./helpers/load-source.ts');
const {memoryService}=await import('./helpers/memory-service.ts');
const {fixture:chatFixture,withNonGuidedOrigin}=await import('./helpers/chat-fixture.ts');
const cards=await import('../../server/shared/cards.ts');
const {searchCatalogue,catalogueAvailable}=await import('../../server/shared/catalogue.ts');
const {registerCardTools,cardInstructions,finishCardTurn,useCardDeps,CARDS_RULE}=await import('../../server/shared/live-cards.ts');
const {useLiveTurn}=await import('../../server/shared/live-chat.ts');
const {TOOLS,buildInstructions,pageLinksRule,SHOW_LINKS_TOOL}=await import('../../server/shared/live-brain.ts');
const {commerceEnv}=await import('../../server/shared/commerce/env.ts');
const {storeWebsitePage}=await import('../../server/shared/website-refresh.ts');
const {stripHtml}=await import('../../server/shared/knowledge.ts');
const {contentHash}=await import('../../server/shared/website-workflow.ts');
const guardrails=await import('../../server/shared/guardrails.ts');
test.after(async()=>{useLiveTurn(null);useCardDeps(null);await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

const OWN='https://www.gardens.example';
const page=(id:string,workspace_id:string,url:string,meta:any={},extra:any={})=>({id,workspace_id,type:'website',title:meta.title||id,source_url:url,approved:true,status:'ready',page_meta:{title:'',description:'',image_url:'',canonical_url:'',...meta},...extra});
const PAGES=(ws:string)=>[
 page('p-delivery',ws,OWN+'/delivery',{title:'Delivery and installation',description:'How we deliver and install garden rooms across Surrey.',image_url:OWN+'/img/van.jpg'}),
 page('p-returns',ws,OWN+'/returns',{title:'Returns policy',description:'Returns within 30 days.',image_url:'http://www.gardens.example/img/returns.jpg'}),
 page('p-offsite',ws,'https://evil.example/delivery',{title:'Delivery deals',description:'Cheap delivery elsewhere.'}),
 page('p-pending',ws,OWN+'/delivery-old',{title:'Old delivery page'},{approved:false}),
 page('p-cdn',ws,OWN+'/studios',{title:'Garden studios',description:'Insulated studios.',image_url:'https://cdn.images-elsewhere.example/studio.jpg'}),
];
const LISTINGS=(ws:string)=>[
 {id:ws+'-l1',workspace_id:ws,title:'Three bedroom house, Headingley',url:OWN+'/homes/1',image_url:OWN+'/homes/1.jpg',price:350000,currency:'GBP',summary:'Victorian terrace near the park.',attributes:{bedrooms:'3',area:'Headingley'},status:'active'},
 {id:ws+'-l2',workspace_id:ws,title:'Three bedroom house, Roundhay',url:OWN+'/homes/2',image_url:'https://elsewhere.example/2.jpg',price:450000,currency:'GBP',summary:'Detached house with garden.',attributes:{bedrooms:'3',area:'Roundhay'},status:'active'},
 {id:ws+'-l3',workspace_id:ws,title:'Two bedroom flat, Headingley',url:OWN+'/homes/3',image_url:'',price:300000,currency:'GBP',summary:'Flat over two floors.',attributes:{bedrooms:'2',area:'Headingley'},status:'active'},
 {id:ws+'-l4',workspace_id:ws,title:'Three bedroom house, sold',url:OWN+'/homes/4',image_url:'',price:320000,currency:'GBP',summary:'Sold house.',attributes:{bedrooms:'3'},status:'withdrawn'},
];
const WS=(id:string,extra:any={})=>({id,owner_email:'owner@example.com',status:'active',business_name:'Synthetic Gardens '+id,website_url:OWN,allowed_origins:[OWN],cards_enabled:true,...extra});

// The fixture pattern from screen-actions.test.ts: the real handler, with the client, the signed-in user and any named
// module replaced, and every other import the shipped module.
async function handlerFor(name:string,f:any,{user=null as any,extra={} as any}={}){
 const file='server/functions/'+name+'/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user,revokePilotEmails:async()=>{}};
  else if(extra[ref.split('/').pop()])deps[ref]=extra[ref.split('/').pop()];
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 return async(body:any)=>{const response=await handler(new Request('https://engage.example.invalid/api/test',{method:'POST',body:JSON.stringify(body)}));return {status:response.status,data:await response.json()};};
}
const memoryLock=()=>{let chain=Promise.resolve();return (_key:string,work:()=>Promise<any>)=>{const run=chain.then(work,work);chain=run.then(()=>{},()=>{});return run;};};
const envFor=(lock=memoryLock())=>(service:any,workspaceId:string)=>commerceEnv(service,workspaceId,{lock,baseUrl:'https://engage.example.invalid'});
const shopSettings=(workspace_id:string,extra:any={})=>({id:'cs-'+workspace_id,workspace_id,purchases_enabled:true,store_provider:'test',payment_mode:'test_payment',reservation_minutes:15,payment_timeout_minutes:30,upsell_enabled:true,...extra});

// A Live tool set as liveChatTurn makes it, with the card tools registered. live.said is the visitor's latest message
// (set it before a basket change: basket_add must match the visitor's own words); live.current can be set to false to
// make the turn stale.
async function liveFor(service:any,workspace:any,{conversation={id:'conv-'+workspace.id,workspace_id:workspace.id} as any,channel='text' as 'text'|'voice',search=undefined as any}={}){
 const live:any={run:async(name:string)=>({base:name}),said:{id:'v0',text:''},current:true};
 const defs=await registerCardTools(live,{service,workspace,conversation,channel,search,visitor:()=>live.said,stillCurrent:async()=>live.current});
 return {live,defs,names:defs.map((d:any)=>d.name)};
}

test('page metadata is read from the crawled page, and a refresh adds it to a page stored before cards existed',async()=>{
 const html='<html><head><title>Delivery | Gardens</title><meta name="description" content="How we deliver &amp; install."><meta property="og:image" content="/img/van.jpg"><link rel="canonical" href="https://www.gardens.example/delivery"></head><body><header><img src="/logo.png"></header><p>'+'We deliver garden rooms across Surrey. '.repeat(4)+'</p></body></html>';
 assert.deepEqual(cards.pageMeta(html,OWN+'/delivery?utm=1'),{title:'Delivery | Gardens',description:'How we deliver & install.',image_url:OWN+'/img/van.jpg',canonical_url:OWN+'/delivery'});
 assert.equal(cards.pageMeta('<title>X</title><body><header><img src="/logo.png"></header><img src="/a/hero.jpg" width="800"></body>',OWN+'/').image_url,OWN+'/a/hero.jpg','The first suitable image when there is no og:image');
 // Existing rows get it on the next refresh, even when the text has not changed.
 const site='https://www.example.com/delivery',text=stripHtml(html,site).text.trim();
 const f=memoryService({KnowledgeSource:[{id:'old',workspace_id:'A',type:'website',source_url:site,approved:true,status:'ready',content_hash:await contentHash(text)}]});
 const response=await storeWebsitePage({asServiceRole:f.service},{id:'A'},f.tables.KnowledgeSource[0],{url:site,html});
 assert.equal((await response.json()).status,'unchanged');
 assert.equal(f.tables.KnowledgeSource[0].page_meta.description,'How we deliver & install.');
});

test('page cards come only from this tenant\'s own approved pages on its approved domains, with safe images',async()=>{
 const f=memoryService({KnowledgeSource:[...PAGES('A'),page('b-delivery','B',OWN+'/b-delivery',{title:'Delivery for B'})]});
 const shown=await cards.pageCards(f.service,WS('A'),'delivery please',{limit:6});
 assert.deepEqual(shown.map(c=>c.id),['p-delivery'],'Not the off-site page, the unapproved page or another tenant\'s page');
 assert.equal(shown[0].url,OWN+'/delivery');assert.equal(shown[0].image_url,OWN+'/img/van.jpg');assert.equal(shown[0].action,'open');
 const returns=await cards.pageCards(f.service,WS('A'),'returns');
 assert.equal(returns[0].image_url,'','An http image is dropped and the card shows without it');
 const studio=await cards.pageCards(f.service,WS('A'),'garden studios');
 assert.equal(studio[0].image_url,'','An image on a host the business has not allowed is dropped');
 const allowed=await cards.pageCards(f.service,WS('A',{card_image_hosts:['cdn.images-elsewhere.example']}),'garden studios');
 assert.equal(allowed[0].image_url,'https://cdn.images-elsewhere.example/studio.jpg','Allowed once the business adds the image host');
 assert.deepEqual(await cards.pageCards(f.service,WS('A',{allowed_origins:[],website_url:''}),'delivery'),[],'No approved domain, no page cards');
});

test('an invented link is never shown: not as a card, not as a tool argument, not in the reply text',async()=>{
 const f=memoryService({KnowledgeSource:PAGES('A')});
 const ws=WS('A');
 const checked=cards.checkedCards([{type:'page',id:'x',title:'Made up',url:'https://evil.example/deal'},{type:'product',id:'p',title:'Mug',url:'https://evil.example/mug',image_url:'javascript:alert(1)',price:'£1'},{type:'listing',id:'l',title:'Home',url:OWN+'/homes/1',image_url:'https://evil.example/i.jpg'}],ws);
 assert.deepEqual(checked.map(c=>[c.type,c.url,c.image_url]),[['product','',''],['listing',OWN+'/homes/1','']],'The made-up page is dropped; outside links and images are removed');
 const {live}=await liveFor(f.service,ws);
 const result=await live.run('show_pages',{query:'delivery',url:'https://evil.example/delivery'});
 assert.ok(!JSON.stringify(result).includes('evil.example'));
 assert.ok(live.cards.every((c:any)=>c.url.startsWith(OWN)),'Only the business\'s own pages');
 const cleaned=cards.withoutOutsideLinks('See [our deals](https://evil.example/deal) or https://evil.example/x, and '+OWN+'/delivery.',ws);
 assert.equal(cleaned.removed,2);assert.ok(!cleaned.text.includes('evil.example'));assert.ok(cleaned.text.includes(OWN+'/delivery'));
});

// Product links (2026-12-09, second step): a product card links to the product's page. Shopify's own online store
// address is used when it gives one, otherwise the shop's primary domain plus /products/<handle>. The store's domains
// count as approved for product links only.
test('a Shopify product with a handle gets its product page address, on the shop\'s primary domain',async()=>{
 const {shopifyConnector}=await import('../../server/shared/commerce/connectors/shopify.ts');
 const variant=(id:string)=>({id:'gid://shopify/ProductVariant/'+id,title:'Default Title',sku:'S'+id,price:'24.00',availableForSale:true,inventoryQuantity:5,inventoryPolicy:'DENY',product:{id:'p',title:'x'}});
 const product=(id:string,extra:any)=>({id:'gid://shopify/Product/'+id,title:'Product '+id,description:'Synthetic.',status:'ACTIVE',featuredImage:{url:'https://cdn.shopify.com/s/files/'+id+'.jpg'},variants:{nodes:[variant(id)]},...extra});
 const fetch=(async(_url:string,init:any)=>{const {query}=JSON.parse(init.body);
  if(query.includes('shop {'))return Response.json({data:{shop:{currencyCode:'GBP',primaryDomain:{url:'https://www.gardens-shop.example'}}}});
  if(query.includes('products(first'))return Response.json({data:{products:{nodes:[product('1',{handle:'linen-apron',onlineStoreUrl:null}),product('2',{handle:'oak-tray',onlineStoreUrl:'https://www.gardens-shop.example/products/oak-serving-tray'}),product('3',{handle:'',onlineStoreUrl:null})]}}});
  return Response.json({errors:[{message:'unexpected'}]});}) as any;
 const shopify=shopifyConnector({shop:'gardens.myshopify.com',token:'shpat_test0000000000',fetch});
 const products=await shopify.searchProducts('apron',4);
 assert.deepEqual(products.map(p=>p.url),['https://www.gardens-shop.example/products/linen-apron','https://www.gardens-shop.example/products/oak-serving-tray',''],
  'The handle on the primary domain; Shopify\'s own online store address when it gives one; no handle, no address');
 assert.deepEqual(await shopify.productHosts!(),['gardens.myshopify.com','www.gardens-shop.example']);
 // Through the live card tool, with the real tool runner: the card carries the link; with no address, no link.
 const f=memoryService({CommerceSettings:[shopSettings('A',{store_provider:'shopify',shopify_shop_domain:'gardens.myshopify.com'})]});
 const settings=f.tables.CommerceSettings[0];
 useCardDeps({commerceEnv:async()=>({service:f.service,lock:memoryLock(),settings,baseUrl:'https://engage.example.invalid',connectors:{store:shopify,payment:null}})});
 try{
  const {live}=await liveFor(f.service,WS('A',{capabilities:['commerce_v1']}));
  const result=await live.run('search_products',{query:'apron',limit:3});
  assert.equal(result.ok,true);assert.ok(!JSON.stringify(result).includes('/products/'),'Addresses go on the cards, not to the model');
  const {cards:shown}=finishCardTurn(live,WS('A'));
  assert.deepEqual(shown.map(c=>[c.id,c.url,c.image_url]),[
   ['gid://shopify/Product/1','https://www.gardens-shop.example/products/linen-apron','https://cdn.shopify.com/s/files/1.jpg'],
   ['gid://shopify/Product/2','https://www.gardens-shop.example/products/oak-serving-tray','https://cdn.shopify.com/s/files/2.jpg'],
   ['gid://shopify/Product/3','','https://cdn.shopify.com/s/files/3.jpg']]);
 }finally{useCardDeps(null);}
 // The test store gives every product a fixed address on its own domain.
 const {testConnectors}=await import('../../server/shared/commerce/connectors/test-store.ts');
 const t=testConnectors({service:memoryService({}).service,workspaceId:'A'}).store;
 assert.deepEqual((await t.searchProducts('teapot',2)).map(p=>p.url),['https://test-store.example/products/teapot']);
});

test('a product address on a foreign host is dropped, and the store\'s domain is approved for product links only',()=>{
 const ws=WS('A'),productHosts=['gardens.myshopify.com','www.gardens-shop.example'];
 const p=(url:string)=>({product_id:'p',title:'Linen apron',description:'',image_url:'',url,variants:[{variant_id:'v',variant_title:'',price:'£24.00',available:5,purchasable:true}]});
 assert.equal(cards.productCardFrom(p('https://evil.example/products/linen-apron'),{workspace:ws,purchases:true,productHosts}).url,'','A foreign host is dropped');
 assert.equal(cards.productCardFrom(p('javascript:alert(1)'),{workspace:ws,purchases:true,productHosts}).url,'');
 const kept=cards.productCardFrom(p('https://www.gardens-shop.example/products/linen-apron'),{workspace:ws,purchases:true,productHosts});
 assert.equal(kept.url,'https://www.gardens-shop.example/products/linen-apron');assert.equal(kept.action,'add','The link sits beside Add to basket');
 assert.equal(cards.productCardFrom(p(OWN+'/shop/apron'),{workspace:ws,purchases:true}).url,OWN+'/shop/apron','The business\'s own site is fine without a store');
 assert.equal(cards.productCardFrom(p('https://www.gardens-shop.example/products/linen-apron'),{workspace:ws,purchases:true}).url,'','Without the store\'s hosts, its domain is not approved');
 const checked=cards.checkedCards([
  {type:'product',id:'a',title:'Apron',url:'https://www.gardens-shop.example/products/linen-apron'},
  {type:'product',id:'b',title:'Tray',url:'https://evil.example/products/tray'},
  {type:'page',id:'c',title:'Store page',url:'https://www.gardens-shop.example/pages/about'},
  {type:'listing',id:'d',title:'Store listing',url:'https://gardens.myshopify.com/homes/1'}],ws,{productHosts});
 assert.deepEqual(checked.map(c=>[c.id,c.url]),[['a','https://www.gardens-shop.example/products/linen-apron'],['b',''],['d','']],
  'Product links on the store\'s domain stay; a foreign one is removed; a page or listing on the store\'s domain is not approved');
 assert.ok(cards.withoutOutsideLinks('See https://www.gardens-shop.example/products/linen-apron',ws).removed===1,'The store address is never typed into the reply');
});

test('search_catalogue: price and bedroom filters from the visitor\'s words, active rows only, one tenant only',async()=>{
 assert.deepEqual(cards.filtersFromText('3 bed house in Headingley under £400k'),{filters:{price_max:400000,attributes:{bedrooms:'3'}},query:'house in Headingley'});
 assert.deepEqual(cards.filtersFromText('between £300,000 and £1.2m').filters,{price_min:300000,price_max:1200000});
 assert.deepEqual(cards.checkedFilters({price_max:'£400k',attributes:{Bedrooms:'3','<script>':''}}),{price_max:400000,attributes:{bedrooms:'3'}});
 const f=memoryService({CatalogueItem:[...LISTINGS('A'),...LISTINGS('B').map(r=>({...r,title:'B '+r.title}))]});
 assert.equal(await catalogueAvailable(f.service,'A'),true);assert.equal(await catalogueAvailable(f.service,'C'),false);
 const direct=await searchCatalogue(f.service,'A','house',{price_max:400000,attributes:{bedrooms:'3'}},6);
 assert.deepEqual(direct.map(r=>r.id),['A-l1'],'Over budget, wrong bedrooms and withdrawn rows are left out');
 const {live,names}=await liveFor(f.service,WS('A'));
 assert.ok(names.includes('search_catalogue'));
 const result=await live.run('search_catalogue',{query:'3 bed house under £400k'});
 assert.deepEqual(live.cards.map((c:any)=>c.id),['A-l1']);
 assert.deepEqual(live.cards[0],{type:'listing',id:'A-l1',title:'Three bedroom house, Headingley',description:'Victorian terrace near the park.',image_url:OWN+'/homes/1.jpg',price:'£350,000',
  facts:[{label:'Bedrooms',value:'3'},{label:'Area',value:'Headingley'}],url:OWN+'/homes/1',action:'details'});
 assert.equal(result.listings[0].price,'£350,000');
 live.cards=[];await live.run('search_catalogue',{query:'3 bed',price_min:400000});
 // Changed 2026-12-09: this asserted the old rule, that a catalogue photo off the business's own hosts is dropped. The
 // product owner changed the rule for catalogue items only: a listing card uses the photo the business stored on that
 // item, on any https host. Page and product images keep the old rule (see the page card and product tests above).
 assert.equal(live.cards[0].image_url,'https://elsewhere.example/2.jpg','A catalogue item\'s own https photo is kept, whatever its host');
 // Tenant B's tools never see A's rows, and a workspace with no catalogue is not offered the tool.
 const b=await liveFor(f.service,WS('B'));await b.live.run('search_catalogue',{query:'house'});
 assert.ok(b.live.cards.length&&b.live.cards.every((c:any)=>c.id.startsWith('B-')));
 assert.ok(!(await liveFor(f.service,WS('C'))).names.includes('search_catalogue'));
});

// Catalogue links (2026-12-09): the catalogue is knowledge the business keeps itself, so a listing card uses the link and
// photo stored on that item, on any https host (a property portal). The link comes only from the stored row the search
// returned, matched by id at the last check; the model can neither supply nor alter one. Page and product cards keep the
// own-site rule.
test('a listing card uses its catalogue item\'s own https link and photo on any host; nothing the model gives is used',async()=>{
 const PORTAL='https://www.portal-homes.example/property/12345';
 const row=(id:string,extra:any)=>({id,workspace_id:'A',title:'Home '+id,url:PORTAL+'?ref='+id,image_url:'https://media.portal-homes.example/'+id+'.jpg',price:300000,currency:'GBP',summary:'A home.',attributes:{bedrooms:'3'},status:'active',...extra});
 const f=memoryService({CatalogueItem:[
  row('portal',{}),
  row('httpimg',{image_url:'http://media.portal-homes.example/2.jpg'}),
  row('credimg',{image_url:'https://agent:secret@media.portal-homes.example/3.jpg'}),
  // Rows the import would refuse, written straight to the table: the search never offers them.
  row('http',{url:'http://www.portal-homes.example/property/2'}),
  row('creds',{url:'https://agent:secret@www.portal-homes.example/property/3'}),
  row('long',{url:PORTAL+'?q='+'x'.repeat(2100)})]});
 const ws=WS('A');
 const {live}=await liveFor(f.service,ws);
 // The model passes a link of its own; it is not a tool parameter and is never used.
 const result=await live.run('search_catalogue',{query:'home',url:'https://evil.example/fake',image_url:'https://evil.example/fake.jpg'});
 assert.ok(!JSON.stringify(result).includes('portal-homes')&&!JSON.stringify(result).includes('evil.example'),'No link goes to the model, and none comes back from it');
 const {cards:shown}=finishCardTurn(live,ws);
 const byId=Object.fromEntries(shown.map(c=>[c.id,c]));
 assert.equal(byId.portal.url,PORTAL+'?ref=portal','A portal https link is kept exactly as stored, with nothing added');
 assert.equal(byId.portal.image_url,'https://media.portal-homes.example/portal.jpg','The item\'s own https photo is kept');
 assert.equal(byId.portal.action,'details');
 assert.deepEqual([byId.httpimg.url,byId.httpimg.image_url],[PORTAL+'?ref=httpimg',''],'An http photo is dropped and the card shows without it');
 assert.equal(byId.credimg.image_url,'','A photo address with a user name and password is dropped');
 assert.ok(!byId.http&&!byId.creds&&!byId.long,'A stored row whose link is http, has credentials or is too long is never offered');
 // The card builder applies the same rule to a row on its own: the card shows, without the link.
 const built=(url:string)=>cards.listingCardFrom({id:'b',title:'Home',url},ws)!;
 assert.deepEqual([built('http://www.portal-homes.example/property/2').url,built('http://www.portal-homes.example/property/2').action],['','view'],'An http link is dropped');
 assert.equal(built('https://agent:secret@www.portal-homes.example/property/3').url,'','A link with a user name and password is dropped');
 assert.equal(built(PORTAL+'?q='+'x'.repeat(2100)).url,'','A link over 2,000 characters is dropped, never cut short');
 assert.equal(built('javascript:alert(1)').url,'');
 assert.ok(!JSON.stringify(shown).includes('evil.example'));
 // A card whose link or photo differs from the stored row for its id (as if altered on the way) meets the page rules.
 live.cards=[];await live.run('search_catalogue',{query:'home'});
 live.cards=live.cards.map((c:any)=>c.id==='portal'?{...c,url:'https://www.portal-homes.example/property/99999',image_url:'https://evil.example/i.jpg'}:c);
 // An invented card that reuses another item's stored link and photo under a new id.
 live.cards.push({type:'listing',id:'made-up',title:'Invented home',url:PORTAL+'?ref=credimg',image_url:'https://media.portal-homes.example/portal.jpg',action:'details'});
 const altered=finishCardTurn(live,ws).cards;
 assert.deepEqual(altered.filter(c=>['portal','made-up'].includes(c.id)).map(c=>[c.id,c.url,c.image_url]),[['portal','',''],['made-up','','']],
  'Only the exact stored link and photo, for that id, from this turn\'s search');
 // The stored links are cleared with the turn: next turn, the same card without a fresh search meets the page rules.
 live.cards=[{type:'listing',id:'portal',title:'Home portal',url:PORTAL+'?ref=portal'}];
 assert.equal(finishCardTurn(live,ws).cards[0].url,'');
 // With an own-site link the card is unchanged from before.
 assert.equal(cards.listingCardFrom({id:'x',title:'Own',url:OWN+'/homes/1',image_url:OWN+'/homes/1.jpg'},ws)!.url,OWN+'/homes/1');
 // Page and product cards keep the own-site rule, even for a link on the same portal.
 const checked=cards.checkedCards([
  {type:'page',id:'p',title:'Portal page',url:PORTAL},
  {type:'product',id:'q',title:'Portal product',url:PORTAL,image_url:'https://media.portal-homes.example/portal.jpg'},
  {type:'page',id:'portal',title:'Same id as the listing',url:PORTAL+'?ref=portal'}],ws,{listingLinks:new Map([['portal',{url:PORTAL+'?ref=portal',image_url:'https://media.portal-homes.example/portal.jpg'}],['q',{url:PORTAL,image_url:'https://media.portal-homes.example/portal.jpg'}]])});
 assert.deepEqual(checked.map(c=>[c.type,c.id,c.url,c.image_url]),[['product','q','','']],'A page on the portal is dropped; a product keeps no portal link or photo; a stored listing link never applies to another kind of card');
 // The widget opens a card link in a new tab without a referrer, and loads the photo without one, at a fixed size, leaving it out if it fails.
 const widget=fs.readFileSync('src/components/widget/ChatCards.jsx','utf8');
 assert.match(widget,/target="_blank" rel="noopener noreferrer"/);
 assert.match(widget,/<img [^>]*width=\{240\} height=\{112\}[^>]*referrerPolicy="no-referrer" onError=\{\(\)=>setImageOk\(false\)\}/);
 assert.match(widget,/const httpsUrl=/,'The widget shows only https photos');
});

test('cross-tenant isolation: pages, catalogue and basket are each bound to one workspace',async()=>{
 const f=memoryService({KnowledgeSource:[...PAGES('A'),page('b1','B','https://www.b-shop.example/delivery',{title:'Delivery at B'})],CatalogueItem:LISTINGS('A'),
  CommerceSettings:[shopSettings('A'),shopSettings('B')]});
 const b=WS('B',{website_url:'https://www.b-shop.example',allowed_origins:['https://www.b-shop.example'],capabilities:['commerce_v1']});
 const shown=await cards.pageCards(f.service,b,'delivery');
 assert.deepEqual(shown.map(c=>c.id),['b1']);
 // A's own approved page under B's name is still not B's: the workspace id is checked as well as the domain.
 assert.deepEqual((await cards.pageCards(f.service,b,'delivery',{sources:PAGES('A')})).map(c=>c.id),[]);
 assert.deepEqual(await searchCatalogue(f.service,'B','house'),[]);
 useCardDeps({commerceEnv:envFor()});
 try{
  const a=await liveFor(f.service,WS('A',{capabilities:['commerce_v1']}),{conversation:{id:'conv-a'}});
  await a.live.run('search_products',{query:'mug'});a.live.said={id:'v1',text:'Add a blue mug'};
  assert.equal((await a.live.run('basket_add',{variant_id:'test-mug-blue',quantity:1})).ok,true);
  const other=await liveFor(f.service,b,{conversation:{id:'conv-a'}});
  const basket=await other.live.run('get_basket',{});
  assert.equal(basket.basket?.items||0,0,'B\'s basket for the same conversation id is B\'s own, empty');
  assert.equal(f.tables.CommerceBasket.filter((r:any)=>r.workspace_id==='A').length,1);
 }finally{useCardDeps(null);}
});

test('typed chat: product cards from the store connector, Add to basket from the conversation, the same basket as the shop panel, cards on the message, resume and transcript',()=>withNonGuidedOrigin(async()=>{
 const lock=memoryLock();useCardDeps({commerceEnv:envFor(lock)});
 const ctx=await chatFixture({workspaceExtra:{website_url:OWN,allowed_origins:['https://synthetic.example.invalid',OWN],cards_enabled:true,capabilities:['commerce_v1']},
  seed:{KnowledgeSource:[{id:'source-1',workspace_id:'ws-synthetic',title:'Services',approved:true,status:'ready'},...PAGES('ws-synthetic')],CommerceSettings:[shopSettings('ws-synthetic')]}});
 let seen:any=null;
 try{
  useLiveTurn(async(args:any)=>{seen=args;const found=await args.tools('search_products',{query:'mug'});
   return {reply:'We have a stoneware mug at £12.50. Details at https://evil.example/mug.',calls:[{name:'search_products'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:5,total_ms:9}};});
  const first=await (await ctx.post(ctx.chat,{message:'Do you sell mugs?'})).json();
  assert.ok(seen.toolDefinitions.some((t:any)=>t.name==='search_products')&&seen.toolDefinitions.some((t:any)=>t.name==='show_pages'));
  assert.ok(seen.instructions.includes(CARDS_RULE),'The card rules are in the instructions when cards are on');
  const mug=first.cards.find((c:any)=>c.id==='test-mug');
  assert.equal(mug.type,'product');assert.equal(mug.action,'add');assert.equal(mug.price,'£12.50');
  assert.deepEqual(mug.variants.map((v:any)=>[v.variant_id,v.purchasable]),[['test-mug-blue',true],['test-mug-green',false]],'Stock from the store, not the model');
  assert.ok(!first.answer.includes('evil.example'),'A link the model typed to another site is removed');
  const stored=ctx.tables.Message.find((m:any)=>m.id===first.messageId);
  assert.deepEqual(stored.cards,first.cards,'Cards are stored on the message');
  // Add to basket from the conversation: the reply carries the basket, and the shop panel reads the same basket.
  useLiveTurn(async(args:any)=>{const added=await args.tools('basket_add',{variant_id:'test-mug-blue',quantity:2});
   return {reply:'Done, two blue mugs are in your basket.',calls:[{name:'basket_add'}],lookups:[JSON.stringify(added)],timings:{first_text_ms:5,total_ms:9}};});
  const second=await (await ctx.post(ctx.chat,{message:'Add two blue mugs please',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
  assert.equal(second.commerce.enabled,true);assert.equal(second.commerce.basket.lines[0].quantity,2);
  const shop=await handlerFor('shopWithAgent',{service:ctx.service},{extra:{'access.ts':{findWorkspaceByKey:async()=>structuredClone(ctx.tables.Workspace[0])},'guardrails.ts':{...guardrails,widgetAccess:async()=>true},'env.ts':{commerceEnv:envFor(lock)}}});
  const panel=await shop({action:'state',key:'synthetic-key',conversationId:first.conversationId,sessionToken:first.sessionToken});
  assert.equal(panel.status,200,JSON.stringify(panel.data));
  assert.equal(panel.data.commerce.basket.id,second.commerce.basket.id,'One basket for the conversation and the shop panel');
  assert.equal(panel.data.commerce.basket.lines[0].quantity,2);
  // A card's Add to basket button goes through the same endpoint and tools.
  const added=await shop({action:'tool',tool:'basket_add',args:{variant_id:'test-coasters-natural',quantity:1,upsell:true},key:'synthetic-key',conversationId:first.conversationId,sessionToken:first.sessionToken});
  assert.equal(added.data.result.ok,true);assert.equal(added.data.commerce.basket.lines.length,2);
  assert.equal(ctx.tables.Conversation[0].commerce_active,true);
  // Survives a reload and resume, and appears in the Command Centre transcript.
  const resumed=await (await ctx.post(ctx.resume,{conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
  assert.deepEqual(resumed.messages.find((m:any)=>m.id===first.messageId).cards,first.cards);
  const data=await handlerFor('getWorkspaceData',{service:ctx.service},{user:{role:'admin',email:'staff@example.invalid'},extra:{'access.ts':{authorizeWorkspace:async()=>({workspace:ctx.tables.Workspace[0]})}}});
  const transcript=await data({workspaceId:'ws-synthetic',action:'messages',conversationId:first.conversationId});
  assert.deepEqual(transcript.data.items.find((m:any)=>m.id===first.messageId).cards,first.cards);
 }finally{useLiveTurn(null);useCardDeps(null);}
}));

test('an upsell is offered once, as one card with Add, and never again after the visitor declines',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A')]});
 useCardDeps({commerceEnv:envFor()});
 try{
  const ws=WS('A',{capabilities:['commerce_v1']});
  // Changed with the basket_add guard (2026-12-09 audit): this test used to add test-mug-blue to a conversation that had
  // never shown it. The model may now only add an item shown in this conversation, so each item is shown first and the
  // visitor's words are set. The upsell behaviour checked below is unchanged.
  const {live}=await liveFor(f.service,ws,{conversation:{id:'conv-up'}});
  await live.run('search_products',{query:'mug'});live.cards=[];
  live.said={id:'v1',text:'Add a blue mug please'};
  const added=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(added.suggested_extra?.title,'Cork coasters (set of 4)',JSON.stringify(added));
  assert.equal(added.suggested_extra.title,'Cork coasters (set of 4)');
  const offer=finishCardTurn(live,ws).cards;
  assert.equal(offer.length,1);assert.deepEqual([offer[0].upsell,offer[0].action,offer[0].variants[0].variant_id],[true,'add','test-coasters-natural']);
  // Offered once: another item with the same related product does not bring it back.
  await live.run('search_products',{query:'teapot'});live.cards=[];live.said={id:'v2',text:'Add the teapot too'};
  const again=await live.run('basket_add',{variant_id:'test-teapot-white',quantity:1});
  assert.equal(again.suggested_extra,undefined,'Not repeated');
  // After a decline, nothing more is suggested in this conversation.
  const other=await liveFor(f.service,ws,{conversation:{id:'conv-decline'}});
  await other.live.run('search_products',{query:'teapot'});
  other.live.said={id:'v1',text:'I will take the teapot'};
  assert.equal((await other.live.run('basket_add',{variant_id:'test-teapot-white',quantity:1})).ok,true);
  await other.live.run('decline_offer',{});
  await other.live.run('search_products',{query:'mug'});other.live.cards=[];other.live.said={id:'v2',text:'Add a blue mug'};
  const after=await other.live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(after.suggested_extra,undefined);assert.equal(other.live.cards.length,0);
  assert.equal(f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-decline').offers_declined,true);
  // A decline before anything was offered (nothing in offered_variants) still stops every suggestion: offers_declined
  // alone is enough.
  const early=await liveFor(f.service,ws,{conversation:{id:'conv-early-decline'}});
  await early.live.run('search_products',{query:'mug'});
  await early.live.run('decline_offer',{});
  assert.equal((f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-early-decline').offered_variants||[]).length,0);
  early.live.cards=[];early.live.said={id:'v1',text:'Add a blue mug'};
  const quiet=await early.live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(quiet.ok,true);assert.equal(quiet.suggested_extra,undefined,'No suggestion after an early decline');assert.equal(early.live.cards.length,0);
 }finally{useCardDeps(null);}
});

// 2026-12-09 audit fixes. Each test below fails if the line it names is removed (checked by removing it).
test('basket_add from the model passes the shop guard: shown items only, an option named, the visitor\'s own quantity, current turn only',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A')],Workspace:[WS('A',{capabilities:['commerce_v1']})]});
 useCardDeps({commerceEnv:envFor()});
 try{
  const ws=WS('A',{capabilities:['commerce_v1']});
  const {live}=await liveFor(f.service,ws,{conversation:{id:'conv-guard'}});
  await live.run('search_products',{query:'mug'});
  live.said={id:'v1',text:'Add the oak tray'};
  const unshown=await live.run('basket_add',{variant_id:'test-tray-oak',quantity:1});
  assert.equal(unshown.ok,false);assert.equal(unshown.code,'needs_visitor','An item never shown in this conversation is refused');
  live.said={id:'v2',text:'Add the blue mug'};
  const invented=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:5});
  assert.equal(invented.ok,false);assert.match(invented.message,/How many/,'A quantity the visitor never said is refused');
  live.said={id:'v3',text:'I\'d like two blue mugs please'};
  const corrected=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:5});
  assert.equal(corrected.ok,true);assert.equal(corrected.basket.lines[0].quantity,2,'The visitor\'s own number, not the model\'s');
  // Several options and none named: ask which (the green mug is back in stock for this check).
  const g=memoryService({CommerceSettings:[shopSettings('G')],CommerceTestRecord:[{id:'faults',workspace_id:'G',kind:'faults',ref:'faults',payload:{stock:{'MUG-GRN':5}}}]});
  const two=await liveFor(g.service,WS('G',{capabilities:['commerce_v1']}),{conversation:{id:'conv-opt'}});
  await two.live.run('search_products',{query:'mug'});two.live.said={id:'v1',text:'Add a mug'};
  const which=await two.live.run('basket_add',{variant_id:'test-mug-green',quantity:1});
  assert.equal(which.ok,false);assert.match(which.message,/Which option/);
  // A stale turn (a newer message arrived, or in voice the visitor spoke again) changes nothing.
  live.said={id:'v4',text:'Add a blue mug'};live.current=false;
  const stale=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(stale.code,'superseded');live.current=true;
  const voice=await liveFor(f.service,ws,{conversation:{id:'conv-guard'},channel:'voice'});
  voice.live.said={id:'s1',text:'Add a blue mug'};
  const realRun=voice.live.run;voice.live.run=async(name:string,args:any)=>{const out=realRun(name,args);voice.live.said={id:'s2',text:'Actually wait'};return out;};
  assert.equal((await voice.live.run('basket_add',{variant_id:'test-mug-blue',quantity:1})).code,'superseded');
  assert.equal(f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-guard').lines[0].quantity,2,'Nothing more was added');
 }finally{useCardDeps(null);}
});

test('order status with cards and Live on: typed, and with commerce_active set, the shop path answers it (Live has no order lookup)',()=>withNonGuidedOrigin(async()=>{
 useCardDeps({commerceEnv:envFor()});
 const ctx=await chatFixture({dynamicImports:true,workspaceExtra:{website_url:OWN,allowed_origins:['https://synthetic.example.invalid',OWN],cards_enabled:true,capabilities:['commerce_v1']},
  seed:{KnowledgeSource:[{id:'source-1',workspace_id:'ws-synthetic',title:'Services',approved:true,status:'ready'}],CommerceSettings:[shopSettings('ws-synthetic')]}});
 let liveCalls=0;
 try{
  useLiveTurn(async()=>{liveCalls++;return {reply:'I cannot look up orders.',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:9}};});
  const first=await (await ctx.post(ctx.chat,{message:'Where is my order #1234, a@b.com'})).json();
  assert.match(first.answer,/could not find an order matching/,JSON.stringify(first));assert.equal(liveCalls,0);
  const conv=ctx.tables.Conversation.find((c:any)=>c.id===first.conversationId);
  conv.commerce_active=true;
  const again=await (await ctx.post(ctx.chat,{message:'What is my order status? Order 5678, a@b.com',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
  assert.match(again.answer,/could not find an order matching/);assert.equal(liveCalls,0);
 }finally{useLiveTurn(null);useCardDeps(null);}
}));

test('consentOnly: with cards on, the shop path handles only consent and order status; everything else goes to Live',async()=>{
 const {commerceChatTurn}=await import('../../server/shared/commerce/chat.ts');
 const f=memoryService({CommerceSettings:[shopSettings('A')]});
 const env=await envFor()(f.service,'A');
 const base={env,workspace:WS('A',{capabilities:['commerce_v1']}),conversation:{id:'conv-consent'},channel:'text' as const};
 assert.equal(await commerceChatTurn({...base,text:'Do you sell mugs?',consentOnly:true}),null,'A product question is left to Live');
 assert.ok((await commerceChatTurn({...base,text:'Do you sell mugs?'}))?.answer.includes('Stoneware mug'),'Without consentOnly the shop path answers it');
 const order=await commerceChatTurn({...base,text:'Where is my order #1234, a@b.com',consentOnly:true});
 assert.deepEqual(order?.tools,['order_status']);
});

test('a refresh with changed text leaves the approved page\'s metadata alone; the new metadata waits on the replacement',async()=>{
 const html=(title:string,words:string)=>'<html><head><title>'+title+'</title><meta property="og:image" content="data:image/png;base64,AAAA"></head><body><p>'+words.repeat(4)+'</p></body></html>';
 assert.equal(cards.pageMeta(html('X','y'),OWN+'/').image_url,'','A data: og:image is dropped');
 assert.equal(cards.pageMeta('<link rel="canonical" href="javascript:alert(1)">',OWN+'/').canonical_url,'');
 assert.equal(cards.pageMeta('<meta property="og:image" content="https://www.gardens.example/'+'a'.repeat(700)+'.jpg">',OWN+'/').image_url,'','Over 600 characters is dropped');
 const site='https://www.example.com/delivery',oldText=stripHtml(html('Old','We deliver garden rooms across Surrey. '),site).text.trim();
 const approvedMeta={title:'Old',description:'',image_url:'',canonical_url:''};
 const f=memoryService({KnowledgeSource:[{id:'old',workspace_id:'A',type:'website',title:'Old',source_url:site,approved:true,status:'ready',content_hash:await contentHash(oldText),page_meta:approvedMeta}],KnowledgeChunk:[]});
 const response=await storeWebsitePage({asServiceRole:f.service},{id:'A',owner_email:'owner@example.com'},f.tables.KnowledgeSource[0],{url:site,html:html('New offer','We now deliver garden rooms across all of Kent too. ')});
 const body=await response.json();
 assert.equal(body.status,'changed');
 assert.deepEqual(f.tables.KnowledgeSource.find((s:any)=>s.id==='old').page_meta,approvedMeta,'The approved source keeps what was approved');
 const replacement=f.tables.KnowledgeSource.find((s:any)=>s.replaces_source_id==='old');
 assert.equal(replacement.approved,false);assert.equal(replacement.page_meta.title,'New offer');
});

test('voice: commerce settings are read on every tool call, so purchases switched off mid-call stop basket tools; a failed connection is not kept',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A')],Workspace:[WS('A',{capabilities:['commerce_v1']})]});
 let builds=0,fail=true;
 const real=envFor();
 useCardDeps({commerceEnv:async(service:any,id:string)=>{builds++;if(fail){fail=false;throw new Error('store down');}return real(service,id);}});
 try{
  const {live}=await liveFor(f.service,WS('A',{capabilities:['commerce_v1']}),{conversation:{id:'conv-voice-off'},channel:'voice'});
  const down=await live.run('search_products',{query:'mug'});
  assert.equal(down.ok,false);
  assert.equal((await live.run('search_products',{query:'mug'})).ok,true,'The next call builds the connection again');
  live.said={id:'s1',text:'Add a blue mug'};
  assert.equal((await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1})).ok,true);
  f.tables.CommerceSettings[0].purchases_enabled=false;
  live.said={id:'s2',text:'And another blue mug'};
  const off=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(off.ok,false);assert.equal(off.code,'purchases_off','Switched off mid-call: refused at once');
  assert.ok(builds>=3);
 }finally{useCardDeps(null);}
});

test('link checks hold: subdomains only, no credentials, markdown links of any target, one workspace\'s pages',async()=>{
 assert.equal(cards.hostAllowed('evil-example.com',['example.com']),false);assert.equal(cards.hostAllowed('notexample.com',['example.com']),false);
 assert.equal(cards.hostAllowed('shop.example.com',['example.com']),true);
 assert.equal(cards.safeLink('https://user:pw@www.gardens.example/delivery',['gardens.example']),'','An address with credentials is refused');
 assert.equal(cards.safeLink('https://www.gardens.example/delivery',['gardens.example']),'https://www.gardens.example/delivery');
 const ws=WS('A');
 const md=cards.withoutOutsideLinks('See [our deals](https://evil.example/deal), [this](javascript:alert(1)) and [that](//evil.example/x).',ws);
 assert.equal(md.text,'See our deals, this and that.');assert.equal(md.removed,3);
 assert.equal(cards.withoutOutsideLinks('Book at https://evil.example/book.',ws).text,'Book.');
 assert.equal(cards.withoutOutsideLinks('Read [delivery]('+OWN+'/delivery).',ws).text,'Read [delivery]('+OWN+'/delivery).');
 // Another workspace's approved page on this workspace's own domain: refused by workspace_id, not by the domain.
 const f=memoryService({KnowledgeSource:PAGES('B')});
 assert.deepEqual(await cards.pageCards(f.service,ws,'delivery',{sources:PAGES('B')}),[]);
 assert.ok((await cards.pageCards(f.service,WS('B'),'delivery',{sources:PAGES('B')})).some(c=>c.id==='p-delivery'),'The same pages are shown to their own workspace');
});

test('Shopify: a token or API version that rejects the link fields still searches, without links, and stops asking',async()=>{
 const {shopifyConnector,resetShopifyLinkFields}=await import('../../server/shared/commerce/connectors/shopify.ts');resetShopifyLinkFields();
 const queries:string[]=[];
 const node={id:'gid://shopify/Product/1',title:'Linen apron',description:'',status:'ACTIVE',featuredImage:null,variants:{nodes:[{id:'gid://shopify/ProductVariant/1',title:'Default Title',sku:'A',price:'24.00',availableForSale:true,inventoryQuantity:5,inventoryPolicy:'DENY'}]}};
 const fetch=(async(_url:string,init:any)=>{const {query}=JSON.parse(init.body);queries.push(query);
  if(/handle|onlineStoreUrl|primaryDomain/.test(query))return Response.json({errors:[{message:"Field 'onlineStoreUrl' doesn't exist on type 'Product'"},{message:"Field 'primaryDomain' doesn't exist on type 'Shop'"}]});
  if(query.includes('shop {'))return Response.json({data:{shop:{currencyCode:'GBP'}}});
  if(query.includes('products(first'))return Response.json({data:{products:{nodes:[node]}}});
  return Response.json({errors:[{message:'unexpected'}]});}) as any;
 const shopify=shopifyConnector({shop:'rejecting.myshopify.com',token:'shpat_test0000000000',fetch});
 const first=await shopify.searchProducts('apron',2);
 assert.equal(first.length,1);assert.equal(first[0].url,'');
 const before=queries.length;
 await shopify.searchProducts('apron',2);
 assert.ok(queries.slice(before).every(q=>!/handle|onlineStoreUrl|primaryDomain/.test(q)),'Remembered for the connection');
 assert.equal(queries.filter(q=>/handle|onlineStoreUrl|primaryDomain/.test(q)).length,1,'Tried once');
 // Any other error still fails as before.
 const broken=shopifyConnector({shop:'broken.myshopify.com',token:'shpat_test0000000000',fetch:(async()=>Response.json({errors:[{message:'Throttled'}]})) as any});
 await assert.rejects(()=>broken.searchProducts('apron',2));
});

// Re-audit fixes (2026-12-09, second pass). Each test fails on ab32ab9 or when the line it names is removed.
test('every basket write waits for a current turn; adding needs the visitor to ask; the suggested extra must be named or accepted, with the visitor\'s quantity',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A')]});
 useCardDeps({commerceEnv:envFor()});
 try{
  const ws=WS('A',{capabilities:['commerce_v1']});
  const {live}=await liveFor(f.service,ws,{conversation:{id:'conv-writes'}});
  await live.run('search_products',{query:'mug'});
  live.said={id:'v1',text:'How much is the blue mug?'};
  const asked=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(asked.ok,false);assert.equal(asked.code,'needs_visitor','A question about the price does not add the item');
  live.said={id:'v2',text:'Add a blue mug please'};
  const added=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(added.ok,true);assert.equal(added.suggested_extra.title,'Cork coasters (set of 4)');
  const basket=()=>f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-writes');
  const lineId=basket().lines[0].line_id;
  // The suggested extra: not added from words that do not name it or accept it, nor with a quantity nobody said.
  live.said={id:'v3',text:'Add a teapot'};
  assert.equal((await live.run('basket_add',{variant_id:'test-coasters-natural',quantity:1,upsell:true})).code,'needs_visitor');
  live.said={id:'v4',text:'Yes please'};
  const many=await live.run('basket_add',{variant_id:'test-coasters-natural',quantity:3,upsell:true});
  assert.equal(many.ok,false);assert.match(many.message,/how many/i,'A quantity the visitor never said is refused for the extra too');
  live.said={id:'v5',text:'Yes, two please'};
  const extra=await live.run('basket_add',{variant_id:'test-coasters-natural',quantity:3,upsell:true});
  assert.equal(extra.ok,true);assert.equal(basket().lines.find((l:any)=>l.variant_id==='test-coasters-natural').quantity,2);
  // A stale turn changes nothing, whichever write it is.
  live.current=false;
  for(const [name,args] of [['basket_update',{line_id:lineId,quantity:4}],['basket_remove',{line_id:lineId}],['get_quote',{}],['decline_offer',{}]] as const){
   const result=await live.run(name,args);assert.equal(result.code,'superseded',name);
  }
  assert.equal(basket().lines.find((l:any)=>l.line_id===lineId).quantity,1);assert.ok(!basket().quote,'No summary was built');
  live.current=true;
  assert.equal((await live.run('basket_update',{line_id:lineId,quantity:2})).ok,true);
 }finally{useCardDeps(null);}
});

test('voice: a basket change from a reply the visitor has since talked over ("actually wait") is refused',async()=>{
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const E=(name:string)=>store.entity(name);
 const workspace=await E('Workspace').create(WS('voice-shop',{id:undefined,embed_key:'voice-shop-key',access_mode:'public',capabilities:['commerce_v1']}));
 await E('CommerceSettings').create({...shopSettings(workspace.id),id:undefined});
 const conversation=await E('Conversation').create({workspace_id:workspace.id,message_count:0});
 let socket:any;const sent:any[]=[];
 class FakeRealtime extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 useCardDeps({commerceEnv:envFor()});
 const result:any=await startLiveVoice(new Request('https://engage.example.invalid/api/functions/manageLiveVoice'),{sdp:'offer',key:'voice-shop-key',sessionToken:'chat-secret'},{apiKey:'stub-key',workspace},conversation,
  {Socket:FakeRealtime,openLiveCall:async()=>({url:'wss://realtime.invalid/call',sdp:'answer',hangup:async()=>{}})});
 const entry:any=findLiveVoice(result.id,result.secret,workspace.id,conversation.id);
 try{
  const emit=async(event:any,wait=50)=>{socket.emit('message',Buffer.from(JSON.stringify(event)));await new Promise(r=>setTimeout(r,wait));};
  const call=(id:string,callId:string,name:string,args:any)=>emit({type:'response.done',response:{id,status:'completed',output:[{type:'function_call',name,call_id:callId,arguments:JSON.stringify(args)}]}},300);
  const output=(callId:string)=>sent.find(e=>e.item?.type==='function_call_output'&&e.item.call_id===callId)?.item.output||'';
  await emit({type:'input_audio_buffer.speech_started'});
  await emit({type:'conversation.item.input_audio_transcription.completed',transcript:'Show me your mugs'});
  await emit({type:'response.created',response:{id:'r1'}});
  await call('r1','c1','search_products',{query:'mug'});
  assert.match(output('c1'),/Stoneware mug/);
  await emit({type:'input_audio_buffer.speech_started'});
  await emit({type:'conversation.item.input_audio_transcription.completed',transcript:'Add a blue mug'});
  await emit({type:'response.created',response:{id:'r2'}});
  await emit({type:'input_audio_buffer.speech_started'});// "actually wait", not yet transcribed
  await call('r2','c2','basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.match(output('c2'),/superseded/,'The add from the earlier reply is refused');
  const basket=(await E('CommerceBasket').filter({workspace_id:workspace.id,conversation_id:conversation.id},'-created_date',1))[0];
  assert.equal((basket?.lines||[]).length,0,'Nothing was added');
  // The next reply, after the visitor finished speaking, may add it.
  await emit({type:'conversation.item.input_audio_transcription.completed',transcript:'Actually yes, add a blue mug'});
  await emit({type:'response.created',response:{id:'r3'}});
  await call('r3','c3','basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.match(output('c3'),/"ok":true/);
 }finally{entry?.close?.();useCardDeps(null);}
});

test('voice: the cards and shop switches are read on every tool call',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A')],Workspace:[WS('A',{capabilities:['commerce_v1']})],KnowledgeSource:PAGES('A')});
 useCardDeps({commerceEnv:envFor()});
 try{
  const {live}=await liveFor(f.service,WS('A',{capabilities:['commerce_v1']}),{conversation:{id:'conv-switch'},channel:'voice'});
  assert.equal((await live.run('search_products',{query:'mug'})).ok,true);
  f.tables.Workspace[0].capabilities=[];
  const shopOff=await live.run('search_products',{query:'mug'});
  assert.equal(shopOff.code,'shop_off','The shop removed mid-call: no more shop tools');
  assert.ok((await live.run('show_pages',{query:'delivery'})).pages,'Pages still work');
  f.tables.Workspace[0].cards_enabled=false;
  assert.equal((await live.run('show_pages',{query:'delivery'})).code,'cards_off','Cards switched off mid-call');
 }finally{useCardDeps(null);}
});

test('link removal tidies only where an address was removed',()=>{
 const ws=WS('A');
 assert.equal(cards.withoutOutsideLinks('Our 2 2-bed flats in Bora Bora are listed at https://evil.example/x.',ws).text,'Our 2 2-bed flats in Bora Bora are listed.');
 assert.equal(cards.withoutOutsideLinks('We have had had enquiries about Bora Bora, see https://evil.example/x',ws).text,'We have had had enquiries about Bora Bora,');
 assert.equal(cards.withoutOutsideLinks('Garden rooms (see https://evil.example/x) are ready.',ws).text,'Garden rooms are ready.');
 assert.equal(cards.withoutOutsideLinks('Visit the https://evil.example/x the shop.',ws).text,'Visit the shop.');
 assert.equal(cards.withoutOutsideLinks('Our 2 2-bed flats in Bora Bora.',ws).text,'Our 2 2-bed flats in Bora Bora.');
});

test('loadSource resolves dynamic imports only when asked, and routes a listed one to its stub',async()=>{
 const folder=join(dir,'load-source');fs.mkdirSync(folder,{recursive:true});
 fs.writeFileSync(join(folder,'dep.ts'),'export const value=\'real\';\n');
 fs.writeFileSync(join(folder,'main.ts'),'export const go=()=>import(\'./dep.ts\').then(m=>m.value);\n');
 const plain=await loadSource(join(folder,'main.ts'),{});
 await assert.rejects(()=>plain.go(),'Without the option a module loads exactly as before');
 assert.equal(await (await loadSource(join(folder,'main.ts'),{},{dynamic:true})).go(),'real');
 assert.equal(await (await loadSource(join(folder,'main.ts'),{'./dep.ts':{value:'stub'}},{dynamic:true})).go(),'stub');
});

test('an order status turn with cards on runs order_status only, even when the model proposes a basket change',async()=>{
 const {commerceChatTurn}=await import('../../server/shared/commerce/chat.ts');
 const f=memoryService({CommerceSettings:[shopSettings('A')]});
 const env=await envFor()(f.service,'A');
 const base={env,workspace:WS('A',{capabilities:['commerce_v1']}),conversation:{id:'conv-order-only'},channel:'text' as const};
 await commerceChatTurn({...base,text:'Do you sell mugs?'});
 const model=async()=>({tool_calls:[{name:'basket_add',arguments_json:JSON.stringify({variant_id:'test-mug-blue',quantity:1})},{name:'order_status',arguments_json:JSON.stringify({order_number:'#1234',email:'a@b.com'})}],clarifying_question:''});
 const turn=await commerceChatTurn({...base,text:'Where is my order #1234, a@b.com',consentOnly:true,model});
 assert.deepEqual(turn?.tools,['order_status']);
 assert.equal((f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-order-only').lines||[]).length,0,'The proposed basket change is dropped');
});

test('a refresh that finds the change already waiting for approval puts the new metadata on that replacement',async()=>{
 const site='https://www.example.com/delivery';
 const html='<html><head><title>New offer</title><meta name="description" content="Now across Kent."></head><body><p>'+'We now deliver garden rooms across all of Kent too. '.repeat(4)+'</p></body></html>';
 const newHash=await contentHash(stripHtml(html,site).text.trim());
 const old={title:'Old',description:'',image_url:'',canonical_url:''};
 const f=memoryService({KnowledgeSource:[{id:'old',workspace_id:'A',type:'website',source_url:site,approved:true,status:'ready',content_hash:'different',page_meta:old},
  {id:'pending',workspace_id:'A',type:'website',source_url:site,approved:false,status:'ready',content_hash:newHash,replaces_source_id:'old',page_meta:old}]});
 const body=await (await storeWebsitePage({asServiceRole:f.service},{id:'A'},f.tables.KnowledgeSource[0],{url:site,html})).json();
 assert.equal(body.status,'awaiting_approval');
 assert.equal(f.tables.KnowledgeSource.find((s:any)=>s.id==='pending').page_meta.description,'Now across Kent.');
 assert.deepEqual(f.tables.KnowledgeSource.find((s:any)=>s.id==='old').page_meta,old);
});

test('Shopify: only an error naming a link field turns the link fields off; the choice is kept per shop for six hours',async()=>{
 const {shopifyConnector,resetShopifyLinkFields,LINK_FIELDS_RETRY_MS}=await import('../../server/shared/commerce/connectors/shopify.ts');resetShopifyLinkFields();
 const node={id:'gid://shopify/Product/1',title:'Linen apron',handle:'linen-apron',onlineStoreUrl:null,description:'',status:'ACTIVE',featuredImage:null,variants:{nodes:[{id:'gid://shopify/ProductVariant/1',title:'Default Title',sku:'A',price:'24.00',availableForSale:true,inventoryQuantity:5,inventoryPolicy:'DENY'}]}};
 let throttle=true;const queries:string[]=[];
 const fetch=(async(_url:string,init:any)=>{const {query}=JSON.parse(init.body);queries.push(query);
  if(throttle)return Response.json({errors:[{message:'Throttled'}]});
  if(query.includes('shop {'))return Response.json({data:{shop:{currencyCode:'GBP',primaryDomain:{url:'https://www.apron-shop.example'}}}});
  return Response.json({data:{products:{nodes:[node]}}});}) as any;
 const shopify=shopifyConnector({shop:'throttled.myshopify.com',token:'shpat_test0000000000',fetch});
 await assert.rejects(()=>shopify.searchProducts('apron',2),'Another error still fails, and is not retried without the fields');
 assert.equal(queries.length,1);
 throttle=false;
 assert.equal((await shopify.searchProducts('apron',2))[0].url,'https://www.apron-shop.example/products/linen-apron','The link fields are still asked for');
 // Rejected fields are remembered for the shop: a connector built later does not repeat the failed query, until six hours pass.
 let t=Date.parse('2026-12-09T10:00:00Z');const now=()=>t;const asked:string[]=[];
 const rejecting=(async(_url:string,init:any)=>{const {query}=JSON.parse(init.body);asked.push(query);
  if(/handle|onlineStoreUrl|primaryDomain/.test(query))return Response.json({errors:[{message:"Field 'primaryDomain' doesn't exist on type 'Shop'"}]});
  if(query.includes('shop {'))return Response.json({data:{shop:{currencyCode:'GBP'}}});
  return Response.json({data:{products:{nodes:[{...node,handle:undefined}]}}});}) as any;
 await shopifyConnector({shop:'old-api.myshopify.com',token:'shpat_test0000000000',fetch:rejecting,now}).searchProducts('apron',2);
 const linkQueries=()=>asked.filter(q=>/handle|onlineStoreUrl|primaryDomain/.test(q)).length;
 assert.equal(linkQueries(),1);
 await shopifyConnector({shop:'old-api.myshopify.com',token:'shpat_test0000000000',fetch:rejecting,now}).searchProducts('apron',2);
 assert.equal(linkQueries(),1,'A rebuilt connector for the same shop does not ask again');
 t+=LINK_FIELDS_RETRY_MS+1;
 await shopifyConnector({shop:'old-api.myshopify.com',token:'shpat_test0000000000',fetch:rejecting,now}).searchProducts('apron',2);
 assert.equal(linkQueries(),2,'After six hours it tries once more');
});

test('a question is not a request to add, and a yes followed by a different question does not accept the extra',async()=>{
 const {addIntent,acceptsOffer}=await import('../../server/shared/live-cards.ts');
 for(const text of ['Add a blue mug please','I\'d like two blue mugs please','I will take the teapot','Can you add a blue mug?','I want the blue one','Put the teapot in my basket','Could I order two blue mugs?'])
  assert.equal(addIntent(text),true,text);
 for(const text of ['How much is the blue mug?','I want to know how much the blue mug is','I\'d like to know if it comes in green','Is the blue mug in stock?','What sizes does the teapot come in?','I would like more details on the tray?','How long does an order take?'])
  assert.equal(addIntent(text),false,text);
 for(const text of ['Yes please','Yes, two please','Go on then','Sure, why not'])assert.equal(acceptsOffer(text),true,text);
 for(const text of ['Ok, and what time do you close?','Yes but is it in stock?','Sure, how much is delivery','Yes I want to know the price','No thanks'])assert.equal(acceptsOffer(text),false,text);
 // Through the tool: neither adds anything.
 const f=memoryService({CommerceSettings:[shopSettings('A')]});
 useCardDeps({commerceEnv:envFor()});
 try{
  const {live}=await liveFor(f.service,WS('A',{capabilities:['commerce_v1']}),{conversation:{id:'conv-questions'}});
  await live.run('search_products',{query:'mug'});
  live.said={id:'v1',text:'I want to know how much the blue mug is'};
  assert.equal((await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1})).code,'needs_visitor');
  live.said={id:'v2',text:'Add a blue mug please'};
  assert.equal((await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1})).ok,true);
  live.said={id:'v3',text:'Ok, and what time do you close?'};
  assert.equal((await live.run('basket_add',{variant_id:'test-coasters-natural',quantity:1,upsell:true})).code,'needs_visitor');
  assert.equal(f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-questions').lines.length,1,'Only the mug the visitor asked for');
 }finally{useCardDeps(null);}
});

test('commerce off: products are view only; no commerce capability, no shop tools; cards off, no tools and no rules',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A',{purchases_enabled:false})],KnowledgeSource:PAGES('A')});
 useCardDeps({commerceEnv:envFor()});
 try{
  const ws=WS('A',{capabilities:['commerce_v1']});
  const {live}=await liveFor(f.service,ws);
  const found=await live.run('search_products',{query:'mug'});
  assert.ok(found.note.includes('off'));
  assert.ok(live.cards.length&&live.cards.every((c:any)=>c.action==='view'),'View only while buying is switched off');
  const refused=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(refused.ok,false);assert.equal(refused.code,'purchases_off');
  const noShop=await liveFor(f.service,WS('A'));
  assert.deepEqual(noShop.names,['show_pages'],'Without commerce_v1 only pages (and the catalogue, when there is one)');
  const off=await liveFor(f.service,WS('A',{cards_enabled:false,capabilities:['commerce_v1']}));
  assert.deepEqual(off.names,[]);assert.equal(cardInstructions(off.live),'');
  assert.equal(await off.live.run('show_pages',{query:'delivery'}).then((r:any)=>r.base),'show_pages','Not handled when cards are off');
  // The shared tool list and the base instructions are unchanged, so the model input baseline is unchanged.
  assert.deepEqual(TOOLS.map(t=>t.name),['search_knowledge','conversation_guidance','record_details','booking_options']);
  assert.ok(!buildInstructions({workspace:ws}).includes('CARDS:'));
 }finally{useCardDeps(null);}
});

test('the Product and page cards setting saves, and image hosts are checked',async()=>{
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'}]});
 const call=await handlerFor('updateAgentSettings',f,{user:{role:'user',email:'owner@example.com'},extra:{'access.ts':{authorizeWorkspace:async()=>({workspace:f.tables.Workspace[0]})}}});
 const saved=await call({workspaceId:'A',settings:{cards_enabled:true,card_image_hosts:'images.example.com, https://cdn.example.net/x'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.equal(f.tables.Workspace[0].cards_enabled,true);assert.deepEqual(f.tables.Workspace[0].card_image_hosts,['images.example.com','cdn.example.net']);
 assert.equal((await call({workspaceId:'A',settings:{cards_enabled:'yes'}})).status,400);
 assert.equal((await call({workspaceId:'A',settings:{card_image_hosts:'not a host!'}})).status,400);
});

test('voice: a card tool result puts cards on screen with the spoken reply, and they are stored on the message',async()=>{
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const E=(name:string)=>store.entity(name);
 const workspace=await E('Workspace').create(WS('voice-ws',{id:undefined,embed_key:'voice-key',access_mode:'public'}));
 for(const row of PAGES(workspace.id).map(({id,...rest})=>({...rest,workspace_id:workspace.id})))await E('KnowledgeSource').create(row);
 const conversation=await E('Conversation').create({workspace_id:workspace.id,message_count:0});
 let socket:any;const sent:any[]=[];
 class FakeRealtime extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const result:any=await startLiveVoice(new Request('https://engage.example.invalid/api/functions/manageLiveVoice'),{sdp:'offer',key:'voice-key',sessionToken:'chat-secret'},{apiKey:'stub-key',workspace},conversation,
  {Socket:FakeRealtime,openLiveCall:async()=>({url:'wss://realtime.invalid/call',sdp:'answer',hangup:async()=>{}})});
 const entry:any=findLiveVoice(result.id,result.secret,workspace.id,conversation.id);
 try{
  const emit=async(event:any)=>{socket.emit('message',Buffer.from(JSON.stringify(event)));await new Promise(r=>setTimeout(r,50));};
  await emit({type:'conversation.item.input_audio_transcription.completed',transcript:'How does delivery work?'});
  await emit({type:'response.done',response:{status:'completed',output:[{type:'function_call',name:'show_pages',call_id:'c1',arguments:JSON.stringify({query:'delivery'})}]}});
  await emit({type:'response.done',response:{status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'I have put our delivery page on your screen.'}]}]}});
  for(let i=0;i<60&&!entry.turns.length;i++)await new Promise(r=>setTimeout(r,50));
  const output=sent.find(e=>e.item?.type==='function_call_output'&&e.item.call_id==='c1');
  assert.ok(output,'The tool answered Live');assert.match(output.item.output,/on their screen/,'Live is told to give a short spoken summary');
  const turn=entry.turns[0];
  assert.deepEqual(turn.reply.cards.map((c:any)=>[c.type,c.id,c.url]),[['page',turn.reply.cards[0].id,OWN+'/delivery']]);
  const message=await E('Message').get(turn.reply.messageId);
  assert.deepEqual(message.cards,turn.reply.cards);
 }finally{entry?.close?.();}
});

// Build two integration (catalogue and cards merged): the real listings catalogue (server/shared/catalogue.ts, not a
// placeholder) behind a typed chat turn. A workspace with catalogue items and cards on asks "3 bed under £400k in Leeds";
// the model's search_catalogue call reaches the real searchCatalogue and the reply carries listing cards for this
// workspace's shown Leeds homes with three or more bedrooms within budget, stored on the message.
test('end to end: a typed "3 bed under £400k in Leeds" gets listing cards from the real catalogue search',()=>withNonGuidedOrigin(async()=>{
 assert.doesNotMatch(fs.readFileSync('server/shared/catalogue.ts','utf8'),/placeholder/i,'The real catalogue module is merged');
 const home=(id:string,extra:any)=>({id,workspace_id:'ws-synthetic',url:OWN+'/homes/'+id,image_url:OWN+'/homes/'+id+'.jpg',currency:'GBP',summary:'A family home.',status:'active',source:'manual',updated_date:'2026-12-01T10:00:00.000Z',...extra});
 const items=[
  home('leeds-3',{title:'Three bedroom terrace, Leeds',price:350000,attributes:{bedrooms:'3',location:'Leeds, West Yorkshire'},updated_date:'2026-12-02T10:00:00.000Z'}),
  home('leeds-4',{title:'Four bedroom semi, Leeds',price:395000,attributes:{bedrooms:'4',location:'Leeds'}}),
  home('leeds-over',{title:'Three bedroom detached, Leeds',price:450000,attributes:{bedrooms:'3',location:'Leeds'}}),
  home('leeds-2',{title:'Two bedroom flat, Leeds',price:250000,attributes:{bedrooms:'2',location:'Leeds'}}),
  home('york-3',{title:'Three bedroom terrace, York',price:300000,attributes:{bedrooms:'3',location:'York'}}),
  home('leeds-hidden',{title:'Three bedroom cottage, Leeds',price:320000,attributes:{bedrooms:'3',location:'Leeds'},status:'hidden'}),
  home('leeds-noprice',{title:'Three bedroom house, Leeds',price:null,attributes:{bedrooms:'3',location:'Leeds'}}),
  {...home('other-3',{title:'Three bedroom terrace, Leeds',price:300000,attributes:{bedrooms:'3',location:'Leeds'}}),workspace_id:'ws-other'},
 ];
 const ctx=await chatFixture({workspaceExtra:{website_url:OWN,allowed_origins:['https://synthetic.example.invalid',OWN],cards_enabled:true},
  seed:{KnowledgeSource:[{id:'source-1',workspace_id:'ws-synthetic',title:'Services',approved:true,status:'ready'}],CatalogueItem:items}});
 let seen:any=null,found:any=null;
 try{
  useLiveTurn(async(args:any)=>{seen=args;found=await args.tools('search_catalogue',{query:'3 bed under £400k in Leeds'});
   return {reply:'Here are two homes in Leeds with three or more bedrooms under £400,000.',calls:[{name:'search_catalogue'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:5,total_ms:9}};});
  const res=await (await ctx.post(ctx.chat,{message:'3 bed under £400k in Leeds'})).json();
  assert.ok(seen.toolDefinitions.some((t:any)=>t.name==='search_catalogue'),'A workspace with shown catalogue items is offered search_catalogue');
  assert.equal(found.filters.price_max,400000);assert.equal(found.filters.attributes.bedrooms,'3');
  const listings=(res.cards||[]).filter((c:any)=>c.type==='listing');
  assert.deepEqual(listings.map((c:any)=>c.id).sort(),['leeds-3','leeds-4'],'Shown Leeds homes with 3+ bedrooms within budget, this workspace only');
  const direct=await searchCatalogue(ctx.service,'ws-synthetic','3 bed under £400k in Leeds');
  assert.deepEqual(direct.map(c=>c.id).sort(),['leeds-3','leeds-4'],'The catalogue reads the visitor\'s own words the same way');
  const first=listings.find((c:any)=>c.id==='leeds-3');
  assert.equal(first.price,'£350,000');assert.equal(first.url,OWN+'/homes/leeds-3');assert.equal(first.image_url,OWN+'/homes/leeds-3.jpg');assert.equal(first.action,'details');
  assert.ok(first.facts.some((f:any)=>f.label==='Bedrooms'&&f.value==='3')&&first.facts.some((f:any)=>f.label==='Location'&&f.value==='Leeds, West Yorkshire'));
  const stored=ctx.tables.Message.find((m:any)=>m.id===res.messageId);
  assert.deepEqual(stored.cards,res.cards,'Listing cards are stored on the message');
 }finally{useLiveTurn(null);}
}));

// Delivery choice in Live (2026-12-09): choose_delivery is a card tool, guarded like basket_add by the visitor's words.
test('Live: choose_delivery changes the option only on a clear choice, never on a question',async()=>{
 const f=memoryService({CommerceSettings:[shopSettings('A')]});
 useCardDeps({commerceEnv:envFor()});
 try{
  const ws=WS('A',{capabilities:['commerce_v1']});
  const {live,names}=await liveFor(f.service,ws,{conversation:{id:'conv-delivery'}});
  assert.ok(names.includes('choose_delivery'));
  await live.run('search_products',{query:'mug'});
  live.said={id:'v1',text:'Add a blue mug please'};assert.equal((await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1})).ok,true);
  live.said={id:'v2',text:'What is the total?'};const quoted=await live.run('get_quote',{});
  assert.deepEqual(quoted.basket.delivery_options,['Standard delivery £3.95','Express delivery £7.95']);
  const option=()=>f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-delivery').quote?.totals?.delivery_option;
  live.said={id:'v3',text:'Is express faster?'};
  const asked=await live.run('choose_delivery',{option:'Express delivery'});
  assert.equal(asked.code,'needs_visitor');assert.equal(option(),'Standard delivery','A question does not change the delivery');
  live.said={id:'v4',text:'Express please'};
  const chosen=await live.run('choose_delivery',{option:'Express delivery'});
  assert.equal(chosen.ok,true);assert.equal(option(),'Express delivery');assert.match(chosen.instruction,/delivery is now Express delivery/);
 }finally{useCardDeps(null);}
});

// 6.1.1 page links with cards off (product owner, 16/12/2026): a business without cards still gives the visitor the page
// they asked for, from its approved knowledge. Typed: the address is in the reply, as a link. Voice: show_links puts it on
// screen and it is never read aloud. Only an address on the business's own domains that appears in approved text is kept.
test('6.1.1 page links, cards off: only approved addresses on the business\'s own domains stay, at most three',()=>{
 const ws=WS('A',{cards_enabled:false});
 const approved=cards.approvedLinkKeys(['Veils are at '+OWN+'/veils.',JSON.stringify({results:[{text:'x',page:OWN+'/gowns/'}]}),'Elsewhere: https://evil.example/veils'],ws);
 // 2026.12.16v0.77: keys are compared without "www." (the same page however it is written), so the key has none.
 const key=(url:string)=>url.replace('://www.','://');
 assert.ok(approved.has(key(OWN+'/veils'))&&approved.has(key(OWN+'/gowns')),'Addresses in approved text on the own domain are approved');
 assert.ok(![...approved].some(k=>k.includes('evil.example')),'Another site is never approved, even when knowledge mentions it');
 const kept=cards.withApprovedLinks('Our veils: '+OWN+'/veils. Gowns: [our gowns]('+OWN+'/gowns). Sale: '+OWN+'/made-up and https://evil.example/x.',ws,approved);
 assert.ok(kept.text.includes(OWN+'/veils')&&kept.text.includes('our gowns ('+OWN+'/gowns)'),'Approved addresses stay; a markdown link shows its words and its address');
 assert.ok(!kept.text.includes('made-up')&&!kept.text.includes('evil.example'),'An invented address on the own domain and another site are both removed');
 assert.equal(kept.removed,2);assert.equal(kept.links,2);
 const many=cards.approvedLinkKeys([1,2,3,4].map(n=>OWN+'/p'+n),ws);
 const capped=cards.withApprovedLinks([1,2,3,4].map(n=>OWN+'/p'+n).join(' '),ws,many);
 assert.equal(capped.links,3);assert.ok(!capped.text.includes(OWN+'/p4'),'At most three links');
 assert.deepEqual(cards.approvedPageLinks([OWN+'/veils',OWN+'/veils/','https://evil.example/veils',OWN+'/made-up'],ws,approved),[OWN+'/veils'],'show_links keeps only approved addresses, once each');
});

const VEILS=(ws:string)=>[page('p-veils',ws,OWN+'/veils',{title:'Veils'},{content:'Our cathedral and fingertip veils are handmade in Surrey.'})];

test('6.1.1 page links: a crawled page\'s knowledge carries its addresses; a typed note or file does not',async()=>{
 const {workspaceKnowledgeChunks}=await import('../../server/shared/knowledge-review.ts');
 const sources=[...VEILS('A'),page('p-canon','A',OWN+'/gowns?ref=x',{canonical_url:OWN+'/gowns'},{content:'Our gowns.'}),{id:'note',workspace_id:'A',type:'text',title:'Note',approved:true,status:'ready',content:'Opening hours.'}];
 const chunks=await workspaceKnowledgeChunks(memoryService({}).service,'A',sources);
 const by=(id:string)=>chunks.find((c:any)=>c.source_id===id);
 assert.deepEqual(by('p-veils').page_urls,[OWN+'/veils']);
 assert.deepEqual(by('p-canon').page_urls,[OWN+'/gowns',OWN+'/gowns?ref=x'],'The canonical address first');
 assert.equal(by('note').page_urls,undefined,'Only crawled website pages carry an address');
});

test('6.1.1 page links, typed, cards off: the reply gives the approved page from knowledge as a link, an invented one is removed, no question after it',()=>withNonGuidedOrigin(async()=>{
 const ctx=await chatFixture({workspaceExtra:{website_url:OWN,allowed_origins:['https://synthetic.example.invalid',OWN],cards_enabled:false,assistant_behaviour:{pace:'helpful_first'}},
  seed:{KnowledgeSource:[...VEILS('ws-synthetic')]}});
 let seen:any=null,found:any=null;
 try{
  // The fixture's knowledge search is a stub, so the lookup text stands in for a search result from the crawled page
  // (the result's page address is tested in the voice test below, and the chunk's addresses in the knowledge test).
  useLiveTurn(async(args:any)=>{seen=args;found={results:[{source:'Veils',text:'Our veils are handmade in Surrey.',page:OWN+'/veils'}]};
   return {reply:'Here are our veils: '+OWN+'/veils and the sale page '+OWN+'/veils-sale. Is there a length you prefer?',calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:5,total_ms:9}};});
  const reply=await (await ctx.post(ctx.chat,{message:'Can you send me a link to your veils?'})).json();
  assert.ok(seen.instructions.includes(pageLinksRule('text')),'The page links rule is in the instructions when cards are off');
  assert.ok(!seen.toolDefinitions.some((t:any)=>['show_pages','show_links'].includes(t.name)),'Typed chat has no card or show_links tool when cards are off');
  assert.ok(reply.answer.includes(OWN+'/veils'),'The approved page is in the reply');
  assert.ok(!reply.answer.includes('veils-sale'),'An address not in the knowledge is removed');
  assert.ok(!reply.answer.trim().endsWith('?'),'The link is the answer: no question after it');
 }finally{useLiveTurn(null);}
}));

test('6.1.1 page links, cards on: unchanged from 6.1 (no page in results, no page links rule, the 6.1 outside-link check)',()=>withNonGuidedOrigin(async()=>{
 const ctx=await chatFixture({workspaceExtra:{website_url:OWN,allowed_origins:['https://synthetic.example.invalid',OWN],cards_enabled:true},
  seed:{KnowledgeSource:[...VEILS('ws-synthetic')]}});
 let seen:any=null,found:any=null;
 try{
  useLiveTurn(async(args:any)=>{seen=args;found=await args.tools('search_knowledge',{query:'veils'});
   return {reply:'Our veils are handmade. See '+OWN+'/veils-sale or https://evil.example/x.',calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:5,total_ms:9}};});
  const reply=await (await ctx.post(ctx.chat,{message:'Do you have veils?'})).json();
  assert.ok(!seen.instructions.includes('PAGE LINKS:'),'No page links rule when cards are on');
  assert.ok(!seen.toolDefinitions.some((t:any)=>t.name==='show_links'));
  assert.ok(reply.answer.includes(OWN+'/veils-sale')&&!reply.answer.includes('evil.example'),'Own-domain addresses stay and other sites go, as in 6.1');
 }finally{useLiveTurn(null);}
}));

test('6.1.1 page links, voice, cards off: show_links puts approved pages on screen and the address is never read aloud',async()=>{
 const {liveTools}=await import('../../server/shared/live-chat.ts');
 const f=memoryService({Conversation:[{id:'c1',workspace_id:'w1'}]});
 const chunk={id:'k1',workspace_id:'w1',source_id:'p-veils',source_title:'Veils',content:'Our veils are handmade.',page_urls:[OWN+'/veils']};
 const make=(extra:any)=>liveTools({service:f.service,workspace:{id:'w1',business_name:'Synthetic Bridal',website_url:OWN,allowed_origins:[OWN],...extra},conversation:{id:'c1',workspace_id:'w1'},engagement:null,calendarLive:false,
  search:async()=>[chunk],channel:'voice',visitor:()=>({id:'v1',text:'Where can I see your veils?',at:0})}) as any;
 const live=make({cards_enabled:false});live.linkBase=()=>['Core knowledge with no addresses.'];
 const found=await live.run('search_knowledge',{query:'veils'});
 assert.equal(found.results[0].page,OWN+'/veils');
 const shown=await live.run('show_links',{urls:[OWN+'/veils','https://evil.example/veils',OWN+'/veils-sale']});
 assert.equal(shown.shown,1);assert.ok(/never read the address aloud/.test(shown.tell_visitor));
 assert.deepEqual(live.links,[OWN+'/veils'],'Only the approved page goes on screen');
 const none=await make({cards_enabled:false}).run('show_links',{urls:[OWN+'/veils']});
 assert.equal(none.shown,0,'An address no lookup or approved text gave this turn is not shown');
 assert.deepEqual(await make({cards_enabled:true}).run('show_links',{urls:[OWN+'/veils']}),{error:'Unknown lookup.'},'With cards on there is no show_links');
 const voice=buildInstructions({workspace:{business_name:'Synthetic Bridal'},channel:'voice',pageLinks:true});
 assert.ok(voice.includes(pageLinksRule('voice'))&&/Never read an address aloud/.test(pageLinksRule('voice'))&&/call show_links/.test(pageLinksRule('voice')));
 assert.equal(SHOW_LINKS_TOOL.name,'show_links');
 assert.ok(!buildInstructions({workspace:{business_name:'Synthetic Bridal'},channel:'voice'}).includes('PAGE LINKS:'),'Off unless the caller says cards are off');
});

// 2026.12.16v0.77 (release audit of v0.72): an address written without https:// or www. ("tdrbridal.co.uk/lace-gowns")
// is checked like any other; an obfuscated scheme goes with its address; decimals, ratings and email addresses are not
// addresses; a bare domain with no path, and the business's home page, may stay.
test('6.1.1 page links: bare host-and-path addresses are checked, with no debris and no false positives',()=>{
 const ws=WS('A',{cards_enabled:false});const host=OWN.replace('https://www.','');
 const approved=cards.approvedLinkKeys(['Lace gowns are at '+host+'/lace-gowns.'],ws);
 assert.ok(approved.has('https://'+host+'/lace-gowns'),'A bare address in approved text is approved');
 const kept=cards.withApprovedLinks('See '+host+'/lace-gowns or '+OWN+'/lace-gowns for lace.',ws,approved);
 assert.equal(kept.text,'See https://'+host+'/lace-gowns or '+OWN+'/lace-gowns for lace.','Approved, with or without www.; a bare one is written as a link');
 const made=cards.withApprovedLinks('Visit '+host+'/made-up-sale for lace.',ws,approved);
 assert.equal(made.removed,1);assert.ok(!made.text.includes('made-up-sale'),'An invented bare address is removed: '+made.text);
 assert.equal(cards.withApprovedLinks('See hxxps://'+host+'/fake today.',ws,approved).text,'See today.','An obfuscated scheme leaves no debris');
 assert.equal(cards.withoutOutsideLinks('See hxxps://www.evil.example/fake today.',WS('A')).text,'See today.');
 for(const text of ['Gowns from £1.5k, rated 3.5/5 by brides.','Email hello@'+host+' or hello@'+host+'/team.','Our website is '+host+'.','Our home page is '+OWN+'/.'])
  assert.equal(cards.withApprovedLinks(text,ws,approved).text,text,'Not removed: '+text);
 const on=cards.withoutOutsideLinks('Rentals at evil.example/hire and '+host+'/lace-gowns.',WS('A')).text;
 assert.ok(!on.includes('evil.example')&&on.includes(host+'/lace-gowns'),'Cards on: a bare address on another site is removed, the own domain stays: '+on);
});

// 2026.12.16v0.78 (release audit): a reply that is only an address it may not show never falls back to that address.
// javascript: and protocol-relative "//host/path" addresses are removed too; if nothing is left, a fixed line is used.
test('6.1.1 page links: a reply that is only an unapproved address gets a fixed line, never the address',()=>withNonGuidedOrigin(async()=>{
 const host=OWN.replace('https://www.','');
 for(const t of ['javascript:alert(1)','//evil.example/x','See //evil.example/x now'])assert.ok(cards.hasWebAddress(t),t);
 assert.equal(cards.withoutOutsideLinks('See //evil.example/x and javascript:alert(1) now.',WS('A')).removed,2);
 assert.equal(cards.withoutAnyAddress(host+'/lace-gowns'),cards.NO_PAGE_LINE);
 assert.equal(cards.withoutAnyAddress('ftp://evil.example/x','Sorry, that is not something we cover.'),'Sorry, that is not something we cover.');
 for(const [cardsOn,reply] of [[false,host+'/lace-gowns'],[false,'ftp://evil.example/files'],[true,'ftp://evil.example/files'],[false,'javascript:alert(1)'],[true,'//evil.example/x']] as [boolean,string][]){
  const ctx=await chatFixture({workspaceExtra:{website_url:OWN,allowed_origins:['https://synthetic.example.invalid',OWN],cards_enabled:cardsOn},seed:{KnowledgeSource:[]}});
  try{
   useLiveTurn(async()=>({reply,calls:[],lookups:[],timings:{first_text_ms:5,total_ms:9}}));
   const body=await (await ctx.post(ctx.chat,{message:'Where are your lace gowns?'})).json();
   assert.equal(body.answer,cards.NO_PAGE_LINE,(cardsOn?'cards on: ':'cards off: ')+reply+' gave '+body.answer);
  }finally{useLiveTurn(null);}
 }
}));
