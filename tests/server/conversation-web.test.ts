// CH08 coverage: Conversation Web validation, deterministic routing and traversal, approved response variants
// and the guarded runtime hook in chat. Synthetic tenant data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as web from '../../server/shared/conversation-web.ts';
import {recordFacts} from '../../server/shared/conversation-state.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

const PRICE_QUOTE='Garden offices start from £18,000 excluding VAT.';
const sources=[{id:'source-1',workspace_id:'ws-synthetic',approved:true,status:'ready'},{id:'source-old',workspace_id:'ws-synthetic',approved:true,status:'ready',archived:true}];
const chunks=[{source_id:'source-1',content:'Services. '+PRICE_QUOTE+' Installation takes two weeks.'}];

function graph(){
 return {
  routes:[{id:'pricing',label:'Pricing',entry:'price'},{id:'availability',label:'Availability',entry:'times'}],
  nodes:[
   {id:'price',purpose:'Answer price questions from approved prices.',intents:['pricing'],phrases:['How much does it cost?','What are your prices?'],follow_up_concepts:['purchase.timeframe'],
    variants:[{id:'v1',text:'Garden offices start from £18,000 excluding VAT.',evidence:[{source_id:'source-1',quote:PRICE_QUOTE}],required_conditions:['excluding VAT']},
              {id:'v2',text:'Prices start at £18,000, excluding VAT.',evidence:[{source_id:'source-1',quote:PRICE_QUOTE}],required_conditions:['excluding VAT']}]},
   {id:'price_followup',purpose:'Offer a time once the need is known.',follow_up_concepts:['booking.preferred_time']},
   {id:'times',purpose:'Check availability for a requested day.',intents:['availability'],phrases:['Can you do Thursday?','When are you available?'],follow_up_concepts:['booking.preferred_time']},
  ],
  edges:[{id:'price_next',from:'price',to:'price_followup',priority:10,on:'visitor_input',when:[{fact:'service.need',op:'exists'}]}],
 };
}

test('AT38 a valid graph passes; each structural fault is named and blocks it',()=>{
 assert.deepEqual(web.validateGraph(graph(),{sourceIds:new Set(['source-1'])}),{valid:true,errors:[]});
 const broken=graph();
 broken.edges.push({id:'to_nowhere',from:'price',to:'missing_node',priority:5});
 broken.nodes.push({id:'orphan',purpose:'Never reached.'});
 broken.nodes[0].variants.push({id:'v3',text:'Only £9,999 today!'});
 broken.edges.push({id:'bad_op',from:'times',to:'price',priority:1,when:[{fact:'purchase.budget',op:'javascript',value:'1'}]});
 const {valid,errors}=web.validateGraph(broken,{sourceIds:new Set(['source-1'])});
 assert.equal(valid,false);
 assert.ok(errors.some(e=>e.includes('to_nowhere')&&e.includes('missing node')));
 assert.ok(errors.some(e=>e.includes('Node orphan')&&e.includes('cannot be reached')));
 assert.ok(errors.some(e=>e.includes('response v3')&&e.includes('figure without approved evidence')));
 assert.ok(errors.some(e=>e.includes('bad_op')&&e.includes('unsupported operator')));
});

test('AT32 tied priorities and automatic loops are rejected; traversal is deterministic and bounded',()=>{
 const tied=graph();tied.edges.push({id:'price_alt',from:'price',to:'times',priority:10});
 assert.ok(web.validateGraph(tied,{sourceIds:new Set(['source-1'])}).errors.some(e=>e.includes('share priority 10')));
 const loop=graph();loop.edges.push({id:'a',from:'times',to:'price',priority:1},{id:'b',from:'price',to:'times',priority:2});
 assert.ok(web.validateGraph(loop,{sourceIds:new Set(['source-1'])}).errors.some(e=>e.includes('loop with no visitor turn')));
 const state=recordFacts(null,[{concept:'service.need',value:'A home office'}]).state;
 assert.equal(web.advance(graph(),'price',state,{visitorInput:true}).node.id,'price_followup');
 assert.equal(web.advance(graph(),'price',state,{visitorInput:false}).node.id,'price','A visitor-input connection waits for the visitor');
 assert.equal(web.advance(graph(),'price',null,{visitorInput:true}).node.id,'price','Unmet conditions do not move the route');
 const spin={...graph(),edges:[{id:'x',from:'price',to:'times',priority:1},{id:'y',from:'times',to:'price',priority:1}]};
 assert.equal(web.advance(spin,'price',null).bounded,true,'A runtime loop guard stops traversal even if a bad graph slipped through');
});

test('AT29 and AT55 equivalent phrasing enters the same route, and intents come from a fixed list',()=>{
 for(const message of ['How much does it cost?','What are your prices?','what is the price of an office'])assert.equal(web.selectRoute(graph(),{message,intent:web.classifyIntent(message)})?.id,'pricing',message);
 assert.equal(web.selectRoute(graph(),{message:'Can you do Thursday?',intent:'availability'})?.id,'availability');
 assert.equal(web.selectRoute(graph(),{message:'Tell me a joke'}),null);
 assert.equal(web.classifyIntent('Should I sue my builder?'),'regulated_advice');
 assert.equal(web.classifyIntent('Actually make it Friday'),'correction');
});

test('AT31 crossing from pricing to availability suspends and resumes the route without re-asking settled concepts',()=>{
 const stack=web.suspendRoute([],{route:'pricing',node:'price'});
 const state=recordFacts(null,[{concept:'booking.preferred_time',value:'Thursday'}]).state;
 assert.deepEqual(web.allowedFollowUps(graph().nodes[2],state),[],'A preference already given is not asked for');
 assert.deepEqual(web.resumeRoute(stack),{resume:{route:'pricing',node:'price'},stack:[]});
 assert.equal(web.suspendRoute(Array.from({length:9},(_,i)=>({route:'r'+i,node:'n'})),{route:'z',node:'n'}).length,web.LIMITS.stack);
});

test('AT30 AT35 AT40 AT51 variants keep approved facts and conditions; unsupported, withdrawn or foreign evidence is never used',()=>{
 const node=graph().nodes[0];
 const first=web.selectVariant(node,{sources,chunks,turn:0}),second=web.selectVariant(node,{sources,chunks,turn:1});
 assert.notEqual(first.id,second.id,'Wording varies across turns');
 for(const variant of [first,second]){assert.match(variant.text,/£18,000/);assert.match(variant.text,/excluding VAT/);}
 assert.deepEqual(web.validateVariant({text:'Offices start from £15,000.',evidence:[{source_id:'source-1',quote:PRICE_QUOTE}]},{sources,chunks}).reasons,['unsupported_figure:£15000'],'A historical or invented price is blocked');
 assert.ok(web.validateVariant({text:'Offices start from £18,000.',evidence:[{source_id:'source-1',quote:PRICE_QUOTE}],required_conditions:['excluding VAT']},{sources,chunks}).reasons.includes('missing_condition:excluding VAT'));
 assert.ok(web.validateVariant({text:'We install offices.',evidence:[{source_id:'source-1',quote:'A quote that is not in the source.'}]},{sources,chunks}).reasons.includes('quote_not_in_source'));
 assert.equal(web.selectVariant({variants:[{id:'w',text:'Offices start from £18,000 excluding VAT.',evidence:[{source_id:'source-old',quote:PRICE_QUOTE}]}]},{sources,chunks}),null,'A withdrawn source stops the claim immediately');
 assert.ok(web.validateVariant({text:'Offices.',evidence:[{source_id:'other-tenant-source',quote:'x'}]},{sources,chunks}).reasons.includes('source_inactive'));
 assert.ok(web.validateGraph(graph(),{sourceIds:new Set(['other-tenant-source'])}).errors.some(e=>e.includes('not approved for this business')));
});

test('existing published supporting answers map into approved variants backed by their enquiry-bank record',()=>{
 const variants=web.variantsFromSupportingAnswers({version:3,meta:{workspace_id:'ws'},questions:[{key:'need',supporting_answer:'We design garden offices.'},{key:'off',enabled:false,supporting_answer:'Hidden'}]},'ws');
 assert.deepEqual(variants,[{id:'bank_need',node_hint:'need',text:'We design garden offices.',evidence:[{source_id:'bank_3_need',quote:'We design garden offices.'}]}]);
 assert.deepEqual(web.variantsFromSupportingAnswers({version:3,meta:{workspace_id:'other'},questions:[{key:'need',supporting_answer:'x'}]},'ws'),[]);
});

// CH11: the environment must allow the capability (ENGAGE_CAPABILITIES) as well as the tenant opting in.
async function withEnvironment(value:string|undefined,work:()=>Promise<void>){const previous=process.env.ENGAGE_CAPABILITIES;if(value===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=value;try{await work();}finally{if(previous===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=previous;}}
// v0.13: an empty list means switched off for the business (the feature is otherwise on by default).
const webFixture=(capabilities:string[])=>fixture({workspaceExtra:{capabilities,...(capabilities.length?{}:{capabilities_off:[web.CAPABILITY]})},configExtra:{conversation_web:graph()},seed:{KnowledgeChunk:[{id:'chunk-x',workspace_id:'ws-synthetic',source_id:'source-1',position:1,content:chunks[0].content}]}});

test('the chat runtime tracks the route, limits follow-ups to the node and answers from an approved variant when retrieval fails',()=>withNonGuidedOrigin(()=>withEnvironment(web.CAPABILITY,async()=>{
 const ctx=await webFixture([web.CAPABILITY]);
 ctx.setAnswerUnavailable(true);
 const data=await (await ctx.post(ctx.chat,{message:'How much does a garden office cost?'})).json();
 assert.equal(data.grounded,true);
 assert.match(data.answer,/£18,000/);assert.match(data.answer,/excluding VAT/);
 const position=web.webPosition(ctx.tables.Conversation[0]);
 assert.deepEqual({route:position.route,node:position.node,version:position.version},{route:'pricing',node:'price',version:1});
 ctx.setAnswerUnavailable(false);
 const second=await (await ctx.post(ctx.chat,{message:'What are your prices for offices?',conversationId:data.conversationId,sessionToken:data.sessionToken})).json();
 assert.notEqual(second.bd?.question?.key,'need','The pricing node only allows a timeframe follow-up, so the need question is not asked here');
})));

test('without both the environment and the tenant capability the Conversation Web has no effect',()=>withNonGuidedOrigin(async()=>{
 for(const [environment,tenant] of [[web.CAPABILITY,[]],[undefined,[web.CAPABILITY]],['guided_handoff',[web.CAPABILITY]]] as const){
  await withEnvironment(environment,async()=>{
   const ctx=await webFixture([...tenant]);
   ctx.setAnswerUnavailable(true);
   const data=await (await ctx.post(ctx.chat,{message:'How much does a garden office cost?'})).json();
   assert.equal(data.grounded,false,String(environment)+' / '+tenant.join(','));
   assert.equal(web.webPosition(ctx.tables.Conversation[0]).route,'');
  });
 }
}));
