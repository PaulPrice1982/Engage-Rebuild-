// Product, listing and page cards in ChatGPT Live, typed and spoken (2026-12-09). registerCardTools adds the card tools
// to a Live tool set made by liveTools() (server/shared/live-chat.ts), the same way registerDetentActionTools adds Detent
// Actions: it wraps live.run, so nothing else in the Live wiring needs to know about cards.
//
// - show_pages: pages from this business's own crawled website (approved sources, approved domains only).
// - search_catalogue: listings from this business's catalogue (server/shared/catalogue.ts), with price and attribute filters.
// - the commerce model tools (search_products, get_product, basket_add, basket_update, basket_remove, get_basket,
//   get_quote, choose_delivery, decline_offer) when commerce is available: the same validated runTool, the same basket and the same
//   purchases switch as the shop panel.
//
// The model gets a short summary of each result; the cards themselves are built on the server from this workspace's own
// records and kept on live.cards, which the caller stores on the reply message and sends to the widget.
// Cost to an ordinary reply: nothing unless the business has switched cards on. With cards on, one cached tool list
// (the definitions below are constants) and, only when the catalogue or store is used, the reads that tool needs.
import {cardsEnabled,pageCards,productCardFrom,listingCardFrom,checkedCards,filtersFromText,checkedFilters,DEFAULT_CARDS,MAX_CARDS,bareHost} from './cards.ts';
import {searchCatalogue,catalogueAvailable} from './catalogue.ts';
import {commerceAvailable,readSettings} from './commerce/settings.ts';

const COMMERCE_TOOL_NAMES=['search_products','get_product','basket_add','basket_update','basket_remove','get_basket','get_quote','choose_delivery','decline_offer'];
export const CARD_TOOL_NAMES=new Set(['show_pages','search_catalogue',...COMMERCE_TOOL_NAMES]);

// Tool definitions are constants so the Live session's tool list stays the same from turn to turn (it is only re-sent
// when the set of names changes).
const limitProp={type:'integer',minimum:1,maximum:MAX_CARDS,description:'How many to show. Leave out for 3.'};
export const PAGE_TOOL={type:'function',name:'show_pages',description:'Show the visitor cards linking to pages on this business\'s own website that match what they want (for example delivery, returns, a service or a contact page).',
 parameters:{type:'object',properties:{query:{type:'string',description:'What the page should be about, in plain words.'},limit:limitProp},required:['query']}};
export const CATALOGUE_TOOL={type:'function',name:'search_catalogue',description:'Search this business\'s listings (for example properties, cars, courses or rooms) and show the best matches as cards.',
 parameters:{type:'object',properties:{query:{type:'string',description:'What the visitor wants, in their words, for example "3 bed house in Headingley under £400k".'},
  price_min:{type:'number'},price_max:{type:'number'},attributes:{type:'object',description:'Exact features the visitor asked for, for example {"bedrooms":"3"}.',additionalProperties:{type:'string'}},limit:limitProp},required:['query']}};
export const COMMERCE_TOOLS=[
 {type:'function',name:'search_products',description:'Search the store\'s products and show them as cards with price and stock.',parameters:{type:'object',properties:{query:{type:'string'},limit:limitProp},required:['query']}},
 {type:'function',name:'get_product',description:'Check one product shown earlier: its options, price and stock now.',parameters:{type:'object',properties:{product_id:{type:'string'}},required:['product_id']}},
 {type:'function',name:'basket_add',description:'Add an item to the visitor\'s basket. Only when they ask for it.',parameters:{type:'object',properties:{variant_id:{type:'string'},quantity:{type:'integer',minimum:1,maximum:20},upsell:{type:'boolean'}},required:['variant_id','quantity']}},
 {type:'function',name:'basket_update',description:'Change the quantity of a basket line.',parameters:{type:'object',properties:{line_id:{type:'string'},quantity:{type:'integer',minimum:0,maximum:20}},required:['line_id','quantity']}},
 {type:'function',name:'basket_remove',description:'Remove a line from the basket.',parameters:{type:'object',properties:{line_id:{type:'string'}},required:['line_id']}},
 {type:'function',name:'get_basket',description:'What is in the visitor\'s basket now.',parameters:{type:'object',properties:{}}},
 {type:'function',name:'get_quote',description:'The order summary with delivery and total, when the visitor is ready to buy.',parameters:{type:'object',properties:{}}},
 {type:'function',name:'choose_delivery',description:'Change the delivery option to one the order summary offers. Only when the visitor clearly chooses it, never for a question about the options.',parameters:{type:'object',properties:{option:{type:'string',description:'The exact name of an offered delivery option.'}},required:['option']}},
 {type:'function',name:'decline_offer',description:'The visitor said no to the suggested extra item. Never suggest it again.',parameters:{type:'object',properties:{}}},
];

// 6.1.1: a request for links, pages, products or photos is searched in that turn; a question first only when nothing
// in it could be searched for (it said "ask one short question before searching" whenever unclear).
export const CARDS_RULE='CARDS: show_pages, search_catalogue and search_products put cards on the visitor\'s screen. Recommend only what these return; never invent a product, listing, price, stock level, page or link, and never type a web address. Show at most 3 unless the visitor asks for more. When the visitor asks for links, pages, products or photos, call the tool in this turn with what they said; ask a question first only if they named nothing you could search for. In a spoken reply, give a one-sentence summary and say the details are on screen; never read out links or long lists.';
export const BASKET_RULE='BASKET: add to the basket only when the visitor asks. If the result includes one suggested extra item, mention it once in a few words; if they say no, call decline_offer and do not suggest it again. Checkout and payment happen only on the secure checkout the basket opens, never in this conversation; the PAYMENTS rule about card details still applies.';

// Tools that change the basket or its summary. None of them runs once the turn that asked for it is no longer current.
const WRITE_TOOLS=new Set(['basket_add','basket_update','basket_remove','get_quote','choose_delivery','decline_offer']);
// The visitor's own words must ask for the item: "How much is the blue mug?" or "I'd like to know if it comes in green"
// never adds it. A clear verb aimed at the item (add, buy, put it in, I'll take, order two) counts even in a question
// ("Can you add a blue mug?"); a softer "I want" or "I'd like" counts only when the sentence is not a question.
const ADD_VERB=/\b(?:add|buy|purchase|i'?ll (?:take|have|get)|i will (?:take|have|get)|get me|put (?:it|them|that|this|one|two|three|a|an|the [a-z ]{1,30}) in|(?:i(?:'d| would)? (?:like to )?|let me |can i |could i |i want to )order|order (?:a|an|one|two|three|four|five|\d+|the|it|them|this|that|some))\b/i;
const SOFT_WISH=/\b(?:i(?:'d| would) like|i want|we want|i(?:'d| would) love)\b/i;
const WANTS_TO_KNOW=/\b(?:want|like|love|wish|need|wanted) to (?:know|ask|check|see|find out|understand|hear)\b|\b(?:tell me|wondering|wonder)\b/i;
const QUESTION=/\?|^\s*(?:how|what|which|when|where|why|who|is|are|does|do|did|can|could|would|will|has|have)\b/i;
export function addIntent(text:string){
 const said=String(text||'');
 if(WANTS_TO_KNOW.test(said))return false;
 if(ADD_VERB.test(said))return true;
 return SOFT_WISH.test(said)&&!QUESTION.test(said);
}
// A clear yes to the suggested extra ("yes please", "go on then", "yes, two please"), not a yes followed by something
// else ("Ok, and what time do you close?", "Yes but is it in stock?").
const YES_START=/^\s*(?:yes|yeah|yep|yup|sure|ok(?:ay)?|go on|go ahead|please do|why not|definitely|absolutely)\b/i;
export function acceptsOffer(text:string){
 const said=String(text||'');
 if(!YES_START.test(said)||said.includes('?'))return false;
 const rest=said.replace(YES_START,'').replace(/\bwhy not\b/gi,'');
 return !/\b(?:but|however|instead|actually|what|when|where|how|why|which|who|is it|are they|does|do you|can you|could you|tell me)\b/i.test(rest)&&!WANTS_TO_KNOW.test(rest);
}

// Tests replace the store connection (the commerce environment) and the tool runner; production uses the real ones.
let testDeps:any=null;
export const useCardDeps=(deps:any)=>{testDeps=deps||null;};

// visitor: the visitor's latest words (typed chat: this turn's message; voice: the last thing they said), so a basket
// change names exactly what they asked for. stillCurrent: false once a newer message has replaced this turn.
export async function registerCardTools(live:any,{service,workspace,conversation,channel,search,visitor,stillCurrent,deps=testDeps||{}}:{service:any,workspace:any,conversation:any,channel:'text'|'voice',
 search?:(query:string,limit:number)=>Promise<any[]>|any[],visitor?:()=>{id?:string,text?:string},stillCurrent?:()=>Promise<boolean>,
 deps?:{commerceEnv?:(service:any,workspaceId:string)=>Promise<any>,runTool?:(session:any,name:string,args:any)=>Promise<any>}}){
 live.cards=[];live.cardTools=[];live.commerce=null;live.commerceTouched=false;live.storeHosts=[];live.productHosts=[];live.listingLinks=new Map();
 if(!cardsEnabled(workspace))return live.cardTools;
 const shop=commerceAvailable(workspace);
 const listings=await catalogueAvailable(service,workspace.id).catch(()=>false);
 live.cardTools=[PAGE_TOOL,...(listings?[CATALOGUE_TOOL]:[]),...(shop?COMMERCE_TOOLS:[])];
 // The store is reached only when a commerce tool is called, so a page or listing question never pays for it. The
 // settings are read again on every tool call (one row), so switching purchases off, or changing the store, takes effect
 // at once even in a long voice call; the connection is rebuilt when they change, and a failed build is not kept.
 let cached:{key:string,promise:Promise<any>}|null=null;
 const env=async()=>{
  const settings=await readSettings(service,workspace.id);
  const key=JSON.stringify([settings.purchases_enabled===true,settings.store_provider,settings.shopify_shop_domain||'',settings.payment_mode,settings.updated_at||'']);
  if(!cached||cached.key!==key){
   const make=deps.commerceEnv||(await import('./commerce/env.ts')).commerceEnv;
   const entry={key,promise:Promise.resolve(make(service,workspace.id)).then((built:any)=>{
    live.storeHosts=built?.settings?.store_provider==='shopify'?['cdn.shopify.com',bareHost(built.settings.shopify_shop_domain)].filter(Boolean):[];
    live.productHosts=[];return built;})};
   cached=entry;entry.promise.catch(()=>{if(cached===entry)cached=null;});
  }
  return cached.promise;
 };
 const run=async(builtEnv:any,name:string,args:any)=>(deps.runTool||(await import('./commerce/tools.ts')).runTool)({env:builtEnv,workspaceId:workspace.id,conversationId:conversation.id,channel,origin:'model'},name,args);
 // basket_add from the model passes the same guard as the shop's own chat path (commerce/chat.ts guardProposal): the item
 // must have been shown in this conversation, an option must be named when there are several, and the quantity comes
 // from the visitor's words. A suggested extra (upsell) must be the one on offer now. Nothing runs once the turn is stale.
 const guardAdd=async(builtEnv:any,a:any,said:{id?:string,text?:string}):Promise<{args:any}|{refuse:string}>=>{
  const text=String(said.text||'');
  // Loaded only when the model adds to the basket, like the rest of the shop code.
  const [{guardProposal},{getBasket},{quantityIn,nameScore}]=await Promise.all([import('./commerce/chat.ts'),import('./commerce/basket.ts'),import('./commerce/intent.ts')]);
  const basket=await getBasket(builtEnv,workspace.id,conversation.id).catch(()=>null);
  let args:any;
  const offer=a.upsell===true?(basket?.offers||[]).find((o:any)=>o.variant_id===a.variant_id):null;
  // The suggested extra: the visitor said yes to it, or named it while asking to add it.
  if(offer&&!(acceptsOffer(text)||(addIntent(text)&&nameScore(text,String(offer.title||''))>0)))return {refuse:'Do they want the '+String(offer.title||'suggested item').toLowerCase()+'?'};
  if(!offer&&!addIntent(text))return {refuse:'Would they like it added to the basket?'};
  if(offer){const q=quantityIn(text);if(q===null&&Number(a.quantity)!==1)return {refuse:'Ask how many they would like.'};args={variant_id:offer.variant_id,quantity:q??1,upsell:true};}
  else{const guarded:any=guardProposal({name:'basket_add',args:{variant_id:a.variant_id,quantity:a.quantity}},text,basket);
   if('clarify' in guarded)return {refuse:guarded.clarify};
   args={variant_id:guarded.args.variant_id,quantity:guarded.args.quantity};}
  return {args};
 };
 // The turn that asked for a write is still the visitor's latest (typed: the conversation revision; voice: no newer
 // speech since the reply that made the call), and they have not said anything newer since the tool was called.
 const current=async(said:{id?:string})=>{
  if(stillCurrent&&!await stillCurrent().catch(()=>false))return false;
  return !(said.id&&visitor&&visitor()?.id!==said.id);
 };
 const add=(cards:any[])=>{for(const c of cards)if(c&&live.cards.length<MAX_CARDS)live.cards.push(c);};
 const limitOf=(a:any)=>Math.max(1,Math.min(MAX_CARDS,Number(a?.limit)||DEFAULT_CARDS));
 const onScreen=(n:number,what:string)=>n?(channel==='voice'?'Say in one short sentence that '+n+' '+what+(n===1?' is':' are')+' on their screen.':n+' '+what+' shown as cards under your reply; do not repeat links.'):'Nothing matched. Say so and ask one short question to narrow it down, or offer the team.';
 const base=live.run;
 live.run=async(name:string,args:any)=>{
  if(!CARD_TOOL_NAMES.has(String(name))||!live.cardTools.some((t:any)=>t.name===name))return base(name,args);
  const a=args&&typeof args==='object'?args:{};
  const heard={...(visitor?.()||{})};// what the visitor had said when the model called the tool
  // A voice call can last a long time: the switches are read again on every tool call (one row), so turning cards or
  // the shop off takes effect at once. Typed chat reads the workspace fresh on every turn already.
  if(channel==='voice'){
   const fresh=await service.entities.Workspace.get(workspace.id).catch(()=>null);
   if(!fresh||!cardsEnabled(fresh))return {ok:false,code:'cards_off',message:'Cards are switched off now. Answer without them.'};
   if(COMMERCE_TOOL_NAMES.includes(name)&&!commerceAvailable(fresh))return {ok:false,code:'shop_off',message:'The shop is not available now. Do not quote prices or stock.'};
  }
  if(name==='show_pages'){
   const cards=await pageCards(service,workspace,String(a.query||'').slice(0,200),{search,limit:limitOf(a)}).catch(()=>[]);
   add(cards);
   return {pages:cards.map(c=>({title:c.title,description:c.description})),instruction:onScreen(cards.length,cards.length===1?'page':'pages')};
  }
  if(name==='search_catalogue'){
   const parsed=filtersFromText(a.query),given=checkedFilters(a);
   const filters={...parsed.filters,...given,attributes:{...(parsed.filters.attributes||{}),...(given.attributes||{})}};
   if(!Object.keys(filters.attributes).length)delete (filters as any).attributes;
   const rows=await searchCatalogue(service,workspace.id,parsed.query||String(a.query||''),filters,limitOf(a)).catch(()=>[]);
   const cards=rows.map(r=>listingCardFrom(r,workspace)).filter(Boolean) as any[];
   // The link and photo each card may carry, from the stored row the search returned, matched by id at the last check.
   if(!(live.listingLinks instanceof Map))live.listingLinks=new Map();
   for(const card of cards)live.listingLinks.set(card.id,{url:card.url,image_url:card.image_url});
   add(cards);
   return {listings:cards.map(c=>({title:c.title,price:c.price,summary:c.description,facts:c.facts})),filters,instruction:onScreen(cards.length,cards.length===1?'listing':'listings')};
  }
  // Commerce: the same validated runner the shop panel uses (origin 'model', so consent and checkout are never reachable).
  const commerceEnvNow=await env().catch(()=>null);
  if(!commerceEnvNow)return {ok:false,message:'The shop cannot be reached just now. Do not guess prices or stock.'};
  let callArgs:any=name==='search_products'?{query:String(a.query||'').slice(0,80),limit:limitOf(a)}:a;
  const stale={ok:false,code:'superseded',message:'The visitor has said something newer. Nothing was changed; answer their latest message.'};
  // With buying switched off the runner refuses basket changes itself (purchases_off), so that is what the visitor hears.
  if(name==='basket_add'&&commerceEnvNow.settings?.purchases_enabled){
   const checked=await guardAdd(commerceEnvNow,a,heard);
   if('refuse' in checked)return {ok:false,code:'needs_visitor',message:'Nothing was added. Ask the visitor: '+checked.refuse};
   callArgs=checked.args;
  }
  // A delivery change passes the same guard as the shop's own chat path: the visitor's latest words must clearly choose
  // one offered option (a question about the options never changes it).
  if(name==='choose_delivery'&&commerceEnvNow.settings?.purchases_enabled){
   const [{guardProposal},{getBasket}]=await Promise.all([import('./commerce/chat.ts'),import('./commerce/basket.ts')]);
   const basket=await getBasket(commerceEnvNow,workspace.id,conversation.id).catch(()=>null);
   const guarded:any=guardProposal({name:'choose_delivery',args:{option:String(a.option||'')}},String(heard.text||''),basket);
   if('clarify' in guarded)return {ok:false,code:'needs_visitor',message:'The delivery was not changed. Ask the visitor: '+guarded.clarify};
   callArgs={option:guarded.args.option};
  }
  if(WRITE_TOOLS.has(name)&&!await current(heard))return stale;
  const result=await run(commerceEnvNow,name,callArgs).catch(()=>({ok:false,message:'That could not be completed just now.'}));
  const purchases=!!commerceEnvNow.settings?.purchases_enabled;
  if(result?.basket!==undefined){live.commerce={enabled:true,purchases_enabled:purchases,basket:result.basket};live.commerceTouched=true;}
  if(result?.ok&&(name==='search_products'||name==='get_product')){
   // Where the store's product pages are (Shopify: its .myshopify.com and primary domains), read from the connector
   // after the search, so it costs nothing extra (the shop details are already cached by the search).
   if(!live.productHosts.length)live.productHosts=await Promise.resolve(commerceEnvNow.connectors?.store?.productHosts?.()).then((h:any)=>Array.isArray(h)?h.map(bareHost).filter(Boolean):[]).catch(()=>[]);
   const cards=(result.data?.products||[]).slice(0,limitOf(a)).map((p:any)=>productCardFrom(p,{workspace,purchases,storeHosts:live.storeHosts,productHosts:live.productHosts}));
   add(cards);
   return {ok:true,products:(result.data?.products||[]).slice(0,limitOf(a)).map((p:any)=>({product_id:p.product_id,title:p.title,description:String(p.description||'').slice(0,160),
    variants:(p.variants||[]).map((v:any)=>({variant_id:v.variant_id,option:v.variant_title,price:v.price,in_stock:!!v.purchasable}))})),...(purchases?{}:{note:'Buying through the assistant is off: the visitor can view products but not add them.'}),instruction:onScreen(cards.length,cards.length===1?'product':'products')};
  }
  if(result?.ok&&name==='basket_add'){
   // One complementary item, offered once (commerce/tools.ts never offers again after decline_offer).
   // Only an item suggested by this addition (result.offered), never one still showing from an earlier one.
   const offer=(result.basket?.offers||[]).find((o:any)=>(result.offered||[]).includes(o.variant_id));
   if(offer){add([{type:'product',id:String(offer.product_id||offer.variant_id),title:offer.title,description:offer.reason||'',image_url:'',price:offer.price,facts:[],url:'',action:purchases?'add':'view',
    variants:[{variant_id:offer.variant_id,label:offer.variant_title||'Standard',price:offer.price,available:null,purchasable:true}],upsell:true}]);}
   return {ok:true,added:result.data?.added,basket:{items:result.basket?.item_count,lines:(result.basket?.lines||[]).map((l:any)=>({line_id:l.line_id,title:l.title,option:l.variant_title,quantity:l.quantity,line_total:l.line_total}))},
    ...(offer?{suggested_extra:{title:offer.title,price:offer.price,reason:offer.reason}}:{}),instruction:'Confirm what was added. The basket is on their screen.'+(offer?' Mention the suggested extra once, briefly; an Add button is on screen.':'')};
  }
  if(result?.ok&&result.basket){const b=result.basket;
   return {ok:true,basket:{items:b.item_count,lines:(b.lines||[]).map((l:any)=>({line_id:l.line_id,title:l.title,option:l.variant_title,quantity:l.quantity,line_total:l.line_total})),...(b.quote?{total:b.quote.total,delivery:b.quote.delivery,...(b.quote.delivery_estimate_text?{estimated_delivery:b.quote.delivery_estimate_text}:{}),...((b.quote.delivery_options||[]).length>1?{delivery_option:b.quote.delivery_option,delivery_options:b.quote.delivery_options.map((o:any)=>o.title+' '+o.price)}:{})}:{})},
    // An estimated delivery is passed on only when the business set transit days for this option (2026-12-09).
    instruction:name==='get_quote'||name==='choose_delivery'?(name==='choose_delivery'?'Say the delivery is now '+String(b.quote?.delivery_option||'changed')+' and give the new total. ':'')+'Give the total. To buy, the visitor presses the checkout button on screen; never ask for card details.'+(b.quote?.delivery_estimate_text?' Say the estimated delivery exactly as given and call it an estimate.':''):'The basket is on their screen.'};}
  return {ok:!!result?.ok,message:result?.message||'',code:result?.code||''};
 };
 return live.cardTools;
}

// Instructions added only when card tools are offered (cards switched on).
export const cardInstructions=(live:any)=>!live?.cardTools?.length?'':'\n\n'+CARDS_RULE+(live.cardTools.some((t:any)=>t.name==='basket_add')?'\n'+BASKET_RULE:'');

// The cards for this reply, checked once more against this workspace, and the basket when a commerce tool touched it.
// Clears them so the next reply starts empty.
export function finishCardTurn(live:any,workspace:any){
 const cards=live?.cards?.length?checkedCards(live.cards,workspace,{storeHosts:live.storeHosts||[],productHosts:live.productHosts||[],listingLinks:live.listingLinks}):[];
 const commerce=live?.commerceTouched?live.commerce:null;
 if(live){live.cards=[];live.commerceTouched=false;live.listingLinks=new Map();}
 return {cards,commerce};
}
