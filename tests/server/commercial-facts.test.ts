// P2-05 structured commercial evidence: typed price facts from approved knowledge, product resolution that copes
// with incomplete names, spoken variants and recognition errors, and a deterministic check that every stated price
// belongs to the product asked about and keeps its price type, VAT, basis, exclusions and eligibility. Synthetic data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {priceFacts,resolveProduct,checkPriceClaims,commercialFallback,productKey,amountsIn} from '../../server/shared/commercial-facts.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

const CATALOGUE='Our Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks. The Garden Studio 4x5 starts from £24,500 excluding VAT. Design consultations cost £150 per hour. Available to new customers in Surrey only.';
const facts=priceFacts([{quote:CATALOGUE,sourceId:'source-1',sourceVersion:'2026-11-01T00:00:00Z',updatedAt:'2026-11-01T00:00:00Z'}]);

test('P2-05 approved prices become typed facts with product, amount, currency, type, VAT, basis, exclusions, eligibility and source',()=>{
 const studio=facts.find(f=>f.key==='garden studio 3x4');
 assert.deepEqual({amounts:studio.amounts,type:studio.price_type,tax:studio.tax,basis:studio.basis,exclusions:studio.exclusions,source:studio.source_id,version:studio.source_version},
  {amounts:[{amount:18000,currency:'GBP'}],type:'from',tax:'exc',basis:'one_off',exclusions:['This excludes groundworks.'],source:'source-1',version:'2026-11-01T00:00:00Z'});
 const consult=facts.find(f=>f.key==='design consultation');
 assert.deepEqual([consult.basis,consult.price_type,consult.tax,consult.eligibility],['per_hour','fixed','unstated',['Available to new customers in Surrey only.']]);
 assert.deepEqual(amountsIn('€1,250.50 or 300 pounds').map(a=>[a.amount,a.currency]),[[1250.5,'EUR'],[300,'GBP']]);
});

test('P2-05 product names resolve through incomplete names, spoken sizes and recognition errors, never by guessing',()=>{
 const name=(mention:string)=>{const r=resolveProduct(mention,facts);return [r.status,r.candidates.map((f:any)=>f.product)];};
 assert.deepEqual(name('How much is the studio?'),['ambiguous',['Garden Studio 3x4','Garden Studio 4x5']]);
 assert.deepEqual(name('price of the garden studdio three by four'),['match',['Garden Studio 3x4']],'A misheard word and a spoken size');
 assert.deepEqual(name('the four by five'),['match',['Garden Studio 4x5']]);
 assert.deepEqual(name('garden studio 5x6'),['none',[]],'A size that does not exist matches nothing');
 assert.deepEqual(name('do you sell saunas'),['none',[]]);
 assert.equal(productKey('The Garden Studios, three by four'),productKey('garden studio 3 x 4'));
});

test('P2-05 a price must belong to the requested product and keep every qualification',()=>{
 const requested=resolveProduct('garden studio three by four',facts).fact;
 const check=(answer:string,options:any={requested})=>checkPriceClaims(answer,facts,options).map(p=>p.code);
 assert.deepEqual(check('The Garden Studio 3x4 starts from £18,000 excluding VAT, not including groundworks.'),[]);
 assert.deepEqual(check('The Garden Studio 3x4 starts from £24,500 excluding VAT.'),['wrong_product'],'Another product’s price');
 assert.deepEqual(check('It costs £18,000.'),['missing_price_type','missing_tax','missing_exclusion']);
 assert.deepEqual(check('It starts from £19,000 excluding VAT.'),['unknown_amount']);
 assert.deepEqual(check('Design consultations cost £150.',{}),['missing_basis','missing_eligibility']);
 assert.deepEqual(check('Design consultations cost £150 per hour, for new customers in Surrey only.',{}),[]);
 assert.deepEqual(check('It starts from £18,000 excluding VAT, excluding groundworks.',{requested,maxAgeDays:30,now:Date.parse('2026-12-20T00:00:00Z')}),['stale_price'],'A price older than the business allows is not stated');
});

test('P2-05 the fallback is the approved wording, a question, or nothing',()=>{
 assert.equal(commercialFallback(facts,resolveProduct('3x4 studio',facts)).answer,'Our Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks.');
 assert.equal(commercialFallback(facts,resolveProduct('the studio',facts)).answer,'Which one do you mean: Garden Studio 3x4 or Garden Studio 4x5?');
 assert.equal(commercialFallback(facts,{status:'none',candidates:[]}).kind,'unavailable');
});

const chatWith=(answer:string,extra:any={})=>fixture({render:async()=>({method:'paraphrase',answer}),...extra});
const trace=(ctx:any)=>ctx.tables.Message.filter((row:any)=>row.role==='agent'&&row.turn_trace).at(-1).turn_trace;

test('P2-05 in chat, another product’s price is replaced by the requested product’s approved wording',()=>withNonGuidedOrigin(async()=>{
 const ctx=await chatWith('The Garden Studio 3x4 starts from £24,500 excluding VAT.');ctx.setPassage(CATALOGUE);
 const data=await (await ctx.post(ctx.chat,{message:'How much is the garden studdio three by four?'})).json();
 assert.equal(data.answer,'Our Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks.');
 assert.equal(data.grounded,true);assert.equal(trace(ctx).commercial,'replaced:wrong_product');
}));

test('P2-05 in chat, an incomplete product name gets a question instead of one product’s price',()=>withNonGuidedOrigin(async()=>{
 const ctx=await chatWith('The Garden Studio 3x4 starts from £18,000 excluding VAT, excluding groundworks.');ctx.setPassage(CATALOGUE);
 const data=await (await ctx.post(ctx.chat,{message:'How much is the studio?'})).json();
 assert.equal(data.answer,'Which one do you mean: Garden Studio 3x4 or Garden Studio 4x5?');
 assert.equal(data.answerStatus,'clarification');assert.equal(data.grounded,false);
}));

test('P2-05 in chat, a compliant price answer is kept as written and an unqualified one is replaced',()=>withNonGuidedOrigin(async()=>{
 let ctx=await chatWith('The Garden Studio 3x4 starts from £18,000 excluding VAT, excluding groundworks.');ctx.setPassage(CATALOGUE);
 let data=await (await ctx.post(ctx.chat,{message:'What does the 3x4 garden studio cost?'})).json();
 assert.equal(data.answer,'The Garden Studio 3x4 starts from £18,000 excluding VAT, excluding groundworks.');assert.equal(trace(ctx).commercial,'ok');
 ctx=await chatWith('The Garden Studio 3x4 is £18,000.');ctx.setPassage(CATALOGUE);
 data=await (await ctx.post(ctx.chat,{message:'What does the 3x4 garden studio cost?'})).json();
 assert.match(data.answer,/starts from £18,000 excluding VAT\. This excludes groundworks\./);
 assert.equal(trace(ctx).commercial,'replaced:missing_price_type.missing_tax.missing_exclusion');
}));

test('P2-05 in chat, a price older than the business allows is not stated',()=>withNonGuidedOrigin(async()=>{
 const ctx=await chatWith('The Garden Studio 3x4 starts from £18,000 excluding VAT, excluding groundworks.',{workspaceExtra:{price_max_age_days:30},
  seed:{KnowledgeSource:[{id:'source-1',workspace_id:'ws-synthetic',title:'Prices',approved:true,status:'ready',updated_date:'2025-01-01T00:00:00Z'}]}});
 ctx.setPassage(CATALOGUE);
 const data=await (await ctx.post(ctx.chat,{message:'What does the 3x4 garden studio cost?'})).json();
 assert.match(data.answer,/can’t confirm that price/);assert.equal(data.grounded,false);assert.doesNotMatch(data.answer,/£/);
}));

test('P2-05 another business’s price for the same product name is never stated',()=>withNonGuidedOrigin(async()=>{
 const ctx=await chatWith('The Garden Studio 3x4 starts from £9,000 excluding VAT.',{seed:{KnowledgeSource:[
  {id:'source-1',workspace_id:'ws-synthetic',title:'Prices',approved:true,status:'ready'},
  {id:'other-tenant',workspace_id:'ws-other',title:'Rival prices',approved:true,status:'ready',content:'Our Garden Studio 3x4 starts from £9,000 excluding VAT.'}]}});
 ctx.setPassage(CATALOGUE);
 const data=await (await ctx.post(ctx.chat,{message:'How much is the 3x4 garden studio?'})).json();
 assert.doesNotMatch(data.answer,/9,000/);
 assert.equal(data.answer,'Our Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks.');
 assert.equal(trace(ctx).commercial,'replaced:unknown_amount');
}));

test('P2-05 a passage retrieved twice gives one fact, so a loosely named but unique price is kept',()=>{
 const twice=priceFacts([{quote:'Individual lessons cost £45.'},{quote:'Individual lessons cost £45.'},{quote:'Beginner group courses cost £120.'}]);
 assert.equal(twice.length,2);
 assert.deepEqual(checkPriceClaims('You can book one-to-one lessons for £45 or join a beginner group for £120.',twice,{}),[]);
});
