// CH08 coverage: Conversation Web validation, deterministic routing and traversal, approved response variants
// and the guarded runtime hook in chat. Synthetic tenant data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as web from '../../server/shared/conversation-web.ts';
import {recordFacts} from '../../server/shared/conversation-state.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import * as closing from '../../server/shared/closing-message.ts';
import {readState} from '../../server/shared/conversation-state.ts';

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

// Engage 6.1.1: the optional closing message after a completed form, booking or callback. The step's own wording first,
// then the workspace default, then nothing (6.1 behaviour). Validation limits apply on the step and the default alike.
test('closing message: a step\'s length and web address limits are checked when the graph is validated',()=>{
 const withClosing=(text:any)=>{const g:any=graph();g.nodes[0].closing_message=text;return web.validateGraph(g,{sourceIds:new Set(['source-1'])});};
 assert.equal(withClosing('It has been great talking to you.').valid,true);
 assert.equal(withClosing('').valid,true,'blank is allowed: it uses the workspace default');
 assert.equal(withClosing('x'.repeat(closing.CLOSING_LIMITS.text)).valid,true,'exactly the limit is allowed');
 const long=withClosing('x'.repeat(closing.CLOSING_LIMITS.text+1));
 assert.equal(long.valid,false);assert.match(long.errors.join(' '),/Node price: Keep the closing message to 400 characters or fewer\./);
 assert.match(withClosing('See you soon at https://example.invalid/visit').errors.join(' '),/cannot include a web address/);
 assert.match(withClosing('See www.example.invalid').errors.join(' '),/cannot include a web address/);
 assert.match(withClosing(42).errors.join(' '),/must be text/);
 assert.equal(closing.closingProblem(undefined),'');assert.equal(closing.closingProblem('   '),'');
});

test('closing message: the step\'s message is used, then the workspace default, and both blank adds nothing',()=>withEnvironment('conversation_web_v1',async()=>{
 const g:any=graph();g.nodes[0].closing_message='  We look forward to meeting you in person.  ';
 const config={meta:{conversation_web:g}};
 const at=(node:string)=>({id:'c1',workspace_id:'w1',conversation_state:web.setWebPosition(readState({}),{version:1,route:'pricing',node,stack:[]})});
 const workspace={id:'w1',capabilities:[web.CAPABILITY],closing_message:{text:'It has been great talking to you.'}};
 assert.deepEqual(closing.closingFor({workspace,config,conversation:at('price')}),{text:'We look forward to meeting you in person.',source:'step'},'the step\'s own wording, trimmed, used as written');
 assert.deepEqual(closing.closingFor({workspace,config,conversation:at('times')}),{text:'It has been great talking to you.',source:'default'},'a step without one uses the default');
 assert.deepEqual(closing.closingFor({workspace,config:null,conversation:null}),{text:'It has been great talking to you.',source:'default'},'a completion outside a flow uses the default');
 assert.equal(closing.closingFor({workspace:{id:'w1',capabilities:[web.CAPABILITY]},config,conversation:at('times')}),null,'both blank: nothing is added, as in 6.1');
 assert.equal(closing.closingFor({workspace:{id:'w1',closing_message:{text:'   '}},config:null,conversation:null}),null,'a blank default is off');
 // The Conversation Web switched off for the business: its steps are not read, the default still applies.
 assert.deepEqual(closing.closingFor({workspace:{...workspace,capabilities:[],capabilities_off:[web.CAPABILITY]},config,conversation:at('price')}),{text:'It has been great talking to you.',source:'default'});
}));

test('closing message: in voice it is said once, after the confirmation, never across it or twice',()=>{
 const said={id:'m9',text:'We look forward to meeting you.',from:'step'};
 const reply={answer:'Your appointment request has been saved. The team will confirm a time.',messageId:'m8'};
 // The server speaks the reply itself (Live voice, the speech engine): one utterance, the closing at the end.
 const joined=closing.voiceClosingReply(reply,said,{serverSpeaks:true});
 assert.equal(joined.answer,reply.answer+' '+said.text);
 assert.equal(joined.answer.split(said.text).length-1,1,'spoken once');
 assert.ok(joined.answer.indexOf(said.text)>joined.answer.indexOf('confirm a time'),'after the confirmation');
 assert.equal(closing.voiceClosingReply(joined,said,{serverSpeaks:true}).answer,joined.answer,'never joined twice');
 assert.equal(joined.nextStep,undefined,'not also played as a separate clip');
 // The browser plays it as the next step, only once the confirmation has finished playing.
 const browser=closing.voiceClosingReply(reply,said);
 assert.equal(browser.answer,reply.answer,'the confirmation is unchanged');
 assert.deepEqual(browser.nextStep,{messageId:'m9',text:said.text,spoken:said.text,closing:'step'});
 assert.equal(closing.voiceClosingReply(reply,null),reply,'no closing message: the reply is exactly as before');
 assert.equal(closing.serverSpeaksReply({onAnswerReady:()=>{}}),true);
 assert.equal(closing.serverSpeaksReply({settleConfirmation:undefined}),true);
 assert.equal(closing.serverSpeaksReply({admission:{}}),false);
});
