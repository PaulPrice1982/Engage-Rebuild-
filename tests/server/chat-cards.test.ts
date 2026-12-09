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
const {TOOLS,buildInstructions}=await import('../../server/shared/live-brain.ts');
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

// A Live tool set as liveChatTurn makes it, with the card tools registered.
async function liveFor(service:any,workspace:any,{conversation={id:'conv-'+workspace.id,workspace_id:workspace.id} as any,channel='text' as 'text'|'voice',search=undefined as any}={}){
 const live:any={run:async(name:string)=>({base:name})};
 const defs=await registerCardTools(live,{service,workspace,conversation,channel,search});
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
 assert.equal(live.cards[0].image_url,'','An image off the business\'s hosts is dropped');
 // Tenant B's tools never see A's rows, and a workspace with no catalogue is not offered the tool.
 const b=await liveFor(f.service,WS('B'));await b.live.run('search_catalogue',{query:'house'});
 assert.ok(b.live.cards.length&&b.live.cards.every((c:any)=>c.id.startsWith('B-')));
 assert.ok(!(await liveFor(f.service,WS('C'))).names.includes('search_catalogue'));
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
  await a.live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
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
  const {live}=await liveFor(f.service,ws,{conversation:{id:'conv-up'}});
  const added=await live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(added.suggested_extra.title,'Cork coasters (set of 4)');
  const offer=finishCardTurn(live,ws).cards;
  assert.equal(offer.length,1);assert.deepEqual([offer[0].upsell,offer[0].action,offer[0].variants[0].variant_id],[true,'add','test-coasters-natural']);
  // Offered once: another item with the same related product does not bring it back.
  const again=await live.run('basket_add',{variant_id:'test-teapot-white',quantity:1});
  assert.equal(again.suggested_extra,undefined,'Not repeated');
  // After a decline, nothing more is suggested in this conversation.
  const other=await liveFor(f.service,ws,{conversation:{id:'conv-decline'}});
  await other.live.run('basket_add',{variant_id:'test-teapot-white',quantity:1});
  await other.live.run('decline_offer',{});
  other.live.cards=[];
  const after=await other.live.run('basket_add',{variant_id:'test-mug-blue',quantity:1});
  assert.equal(after.suggested_extra,undefined);assert.equal(other.live.cards.length,0);
  assert.equal(f.tables.CommerceBasket.find((b:any)=>b.conversation_id==='conv-decline').offers_declined,true);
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
