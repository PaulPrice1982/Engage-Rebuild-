// 2026.12.02 audit fixes: an instant reply never carries one visitor's facts to another, only questions are matched or
// pre-answered, recalled visitor memory is treated as remembered (not stated) and never kept in the answer cache, sizes
// in the visitor's message or inside a stated size range may be repeated, catalogue questions search more widely,
// Conversation Web routes need real shared words, and a booking-link click is accepted after the state moves on.
// Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {loadSource} from './helpers/load-source.ts';
import {similarQuestion,questionLike,factWords} from '../../server/shared/instant-match.ts';
import {warmQuestions,CORE_QUESTIONS} from '../../server/shared/answer-warm.ts';
import {memoryDigest,recalledNeed,welcomeBack,usableSource,answeredState,withoutRecalled,recalledFacts,memoryFacts} from '../../server/shared/visitor-memory.ts';
import {recordFacts,emptyState,knownWithConcepts,settledKeys,onlyFactsFrom} from '../../server/shared/conversation-state.ts';
import {renderApprovedReply} from '../../server/shared/response-quality.ts';
import {keywords} from '../../server/shared/knowledge.ts';
import {catalogueQuestion,CATALOGUE_RETRIEVAL,promptSectionCount,buildAnswerPrompt} from '../../server/shared/answer-prompt.ts';
import {selectRoute,classifyIntent} from '../../server/shared/conversation-web.ts';
import {memoryAnswerStore,answerCacheIdle} from '../../server/shared/answer-cache.ts';
import {digestToken} from '../../server/shared/guardrails.ts';

const DAY=86_400_000,TOKEN='c'.repeat(64);
const ago=(days:number)=>new Date(Date.now()-days*DAY).toISOString();

// ---------------------------------------------------------------- 1. instant match

test('a pre-answered question about November is never used for a visitor marrying in October',()=>{
 const warm=['I\'m getting married in November and need to buy a dress','Can I get a dress for a wedding in November?'];
 assert.equal(similarQuestion('I\'m getting married in October and need to buy a dress',warm),null,'A statement never matches');
 assert.equal(similarQuestion('Can I get a dress for a wedding in October?',warm),null,'A different month never matches');
 assert.equal(similarQuestion('Can I get a dress for a wedding in November?',warm)?.question,'Can I get a dress for a wedding in November?','The same month still matches');
});

test('fact-carrying words must be the same in both questions: weekdays, colours, sizes, number words and names',()=>{
 const pairs:[string,string][]=[
  ['Are you open on Saturday?','Are you open on Sunday?'],
  ['Do you have the gown in ivory?','Do you have the gown in white?'],
  ['Do you have the gown in ivory?','Do you have the gown?'],
  ['Do you stock petite dresses?','Do you stock dresses?'],
  ['Can I bring two guests to my fitting?','Can I bring three guests to my fitting?'],
  ['Is the first fitting free?','Is the second fitting free?'],
  ['Do you stock Pronovias dresses?','Do you stock dresses?'],
  ['Do you stock Enzoani veils?','Do you stock Pronovias veils?'],
  ['Can I book in May?','Can I book?'],
 ];
 for(const [asked,warm] of pairs){
  assert.equal(similarQuestion(asked,[warm]),null,asked+' / '+warm);
  assert.equal(similarQuestion(warm,[asked]),null,warm+' / '+asked);
 }
 // A proper name matches in any case; "May I" is the verb, not the month; a sentence-opening capital is not a name.
 assert.equal(similarQuestion('do you stock pronovias dresses?',['Do you stock Pronovias dresses?'])?.question,'Do you stock Pronovias dresses?');
 assert.equal(similarQuestion('May I bring a guest to my fitting?',['Can I bring a guest to my fitting?'])?.question,'Can I bring a guest to my fitting?');
 assert.deepEqual([...factWords('Alterations take two weeks in June for Enzoani gowns.').facts].sort(),['june','two']);
 assert.deepEqual([...factWords('Alterations take two weeks in June for Enzoani gowns.').names],['enzoani']);
 assert.equal(factWords('I want to know. Do you deliver?').names.size,0,'"I" and sentence openings are not names');
});

test('only questions are matched: a statement or a candidate with a figure never matches',()=>{
 for(const text of ['Do you offer alterations?','do you offer alterations','What time do you open','Where are you based?','alterations?'])assert.equal(questionLike(text),true,text);
 for(const text of ['I need alterations','book a fitting','My wedding is soon.',''])assert.equal(questionLike(text),false,text);
 assert.equal(similarQuestion('I need alterations',['Do you offer alterations?']),null);
 assert.equal(similarQuestion('Do you offer alterations?',['I need alterations']),null,'A statement is never a candidate');
 assert.equal(similarQuestion('Do you offer alterations?',['Do you offer alterations in 2 weeks?']),null,'A candidate with a figure never matches');
 assert.equal(similarQuestion('Do you do alterations?',['Do you offer alterations?'])?.question,'Do you offer alterations?','Question rewording still matches');
});

test('the warm-up list and the matcher together: a learned visitor statement is never pre-answered or matched',()=>{
 // The chat handler loads its candidates with warmCandidates(collectWarmQuestions(...)), which ends in warmQuestions.
 // Detent Memory learned questions are visitor wording and arrive as phrases.
 const candidates=warmQuestions({phrases:['I\'m getting married in November and need to buy a dress','Can I get a dress for a wedding in November?'],knowledge:['Do you offer alterations?'],limit:20});
 assert.ok(!candidates.includes('I\'m getting married in November and need to buy a dress'));
 assert.equal(similarQuestion('I\'m getting married in October and need to buy a dress',candidates),null);
 assert.equal(similarQuestion('Can I get a dress for a wedding in October?',candidates),null);
 assert.equal(similarQuestion('Do you do alterations?',candidates)?.question,'Do you offer alterations?','Control: rewording still matches');
});

// ---------------------------------------------------------------- 2. pre-answering

test('only question-like phrases and learned questions are pre-answered, and a third of the limit is kept for FAQs and the general list',()=>{
 const phrases=[...Array.from({length:40},(_,i)=>'Do you stock style '+String.fromCharCode(97+(i%26))+String.fromCharCode(97+Math.floor(i/26))+'?'),'I\'m getting married in October','book a fitting'];
 const knowledge=['Do you offer alterations?','Is parking free?','Can I bring guests?','Do you sell veils?','Do you sell shoes?'];
 const list=warmQuestions({phrases,knowledge,limit:30});
 assert.equal(list.length,30);
 assert.ok(!list.includes('I\'m getting married in October')&&!list.includes('book a fitting'),'Statements are never pre-answered');
 // Ten places (a third of thirty, rounded up) are kept for the five FAQ lines and the six general questions.
 assert.equal(list.filter(item=>knowledge.includes(item)||CORE_QUESTIONS.includes(item)).length,10);
 for(const line of knowledge)assert.ok(list.includes(line),'Reserved: '+line);
 assert.equal(list.filter(item=>item.startsWith('Do you stock style')).length,20,'Phrases take at most two thirds while FAQs are waiting');
 // With few FAQ lines the room they leave goes back to phrases.
 const small=warmQuestions({phrases,knowledge:[],core:['Where are you based?'],limit:30});
 assert.equal(small.length,30);assert.ok(small.includes('Where are you based?'));
 assert.equal(warmQuestions({phrases:['When can I visit?'],knowledge:[],core:[],limit:5}).length,1);
});

test('the warm-up comments no longer claim visitor wording is never used or that warm-ups run two at a time',async()=>{
 const source=await readFile(new URL('../../server/shared/answer-warm.ts',import.meta.url),'utf8');
 assert.ok(!source.includes('Visitor messages are never used'));
 assert.match(source,/Detent Memory/);assert.match(source,/runs four/);
});

// ---------------------------------------------------------------- 3 and 4. visitor memory and the answer cache

const sourceConversation=async(facts:Record<string,string>,extra:any={})=>({id:'earlier-visit',workspace_id:'ws-synthetic',owner_email:'owner@example.invalid',
 memory_digest:await memoryDigest(TOKEN),memory_consent_at:ago(2),conversation_state:recordFacts(emptyState(),Object.entries(facts).map(([concept,value])=>({concept,value})),{at:ago(2)}).state,
 message_count:4,created_date:ago(2),updated_date:ago(2),...extra});

test('a recalled need loses its dates and numbers, and a staff test conversation is never a memory source',async()=>{
 assert.equal(recalledNeed('wedding dress for October'),'wedding dress');
 assert.equal(recalledNeed('bridesmaid dresses by next summer'),'bridesmaid dresses');
 assert.equal(recalledNeed('a veil for my May wedding'),'a veil for my wedding');
 assert.equal(recalledNeed('two flower girl dresses'),'flower girl dresses');
 assert.equal(recalledNeed('garden office'),'garden office');
 assert.equal(welcomeBack('wedding dress for Saturday'),'Welcome back. Last time you asked about wedding dress.');
 assert.equal(welcomeBack('October'),'','Nothing left means no welcome-back');
 const state=recordFacts(emptyState(),[{concept:'service.need',value:'wedding dress for October'}]).state;
 assert.equal(memoryFacts(state).find(fact=>fact.concept==='service.need')?.value,'wedding dress');
 const workspace={id:'ws-synthetic'},digest=await memoryDigest(TOKEN);
 assert.equal(usableSource(await sourceConversation({'service.need':'garden office'}),workspace,digest),true);
 assert.equal(usableSource(await sourceConversation({'service.need':'garden office'},{test_harness:true}),workspace,digest),false);
});

test('a recalled need is not an answered question and is shown to the model as remembered, not stated',()=>{
 let state=recordFacts(emptyState(),[{concept:'service.need',value:'garden office'},{concept:'booking.meeting_format',value:'video call'}],{source:'memory',channel:'memory'}).state;
 state=recordFacts(state,[{concept:'purchase.budget',value:'about ten thousand'}],{messageId:'m-1'}).state;
 const config={questions:[{key:'need',field:'need'},{key:'meeting_format',field:'meeting_format'}].map(q=>({...q,concept:q.key==='need'?'service.need':'booking.meeting_format'}))};
 assert.equal(knownWithConcepts(config,{},answeredState(state)).need,undefined,'The recalled need does not answer the need question');
 assert.ok(!settledKeys(config,answeredState(state)).includes('need'));
 assert.deepEqual(Object.keys(withoutRecalled(state).facts),['purchase.budget']);
 assert.deepEqual(recalledFacts(state),{'service.need':'garden office','booking.meeting_format':'video call'});
 const prompt=buildAnswerPrompt({broad:false,scheduling:false,leadConversation:false,guardrails:{maxSentences:5},channel:'text',assistantProfile:{},businessName:'Synthetic',history:[],
  visitorFacts:{'purchase.budget':'about ten thousand'},rememberedFacts:recalledFacts(state),message:'Do you install garden offices?',records:[]});
 assert.match(prompt,/REMEMBERED FACTS \(JSON\): remembered from an earlier visit, not yet confirmed in this conversation/);
 assert.ok(prompt.split('REMEMBERED FACTS')[0].split('VISITOR FACTS')[1].includes('purchase.budget'));
 assert.ok(!prompt.split('REMEMBERED FACTS')[0].split('VISITOR FACTS')[1].includes('garden office'),'Recalled facts are not the visitor’s latest stated details');
 const plain=buildAnswerPrompt({broad:false,scheduling:false,leadConversation:false,guardrails:{maxSentences:5},channel:'text',assistantProfile:{},businessName:'Synthetic',history:[],visitorFacts:{},message:'Hi?',records:[]});
 assert.ok(!plain.includes('REMEMBERED FACTS'),'No section without recalled facts');
});

test('in chat, recalled facts reach the model as remembered, the welcome-back is marked delivered, and nothing is kept in the answer cache',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({seed:{Conversation:[await sourceConversation({'service.need':'garden office for October','booking.meeting_format':'video call'})]}});
 const store=memoryAnswerStore();
 const response=await ctx.post(ctx.chat,{message:'Do you install garden offices?',memoryToken:TOKEN},{answerCache:store});
 const data=await response.json();await answerCacheIdle();
 assert.equal(response.status,200);
 assert.ok(data.answer.startsWith('Welcome back. Last time you asked about garden office. '),data.answer);
 const prompt=ctx.answerPrompts.at(-1)!;
 assert.match(prompt,/REMEMBERED FACTS \(JSON\): remembered from an earlier visit, not yet confirmed in this conversation[^\n]*garden office/);
 assert.ok(!/VISITOR FACTS[^\n]*garden office/.test(prompt),'The recalled need is not presented as stated in this conversation');
 assert.ok(!prompt.includes('October'),'The month is stripped from the recalled need');
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===data.conversationId);
 assert.equal(conversation.memory_recall.delivered,'chat_opening');
 assert.equal((await store.list('ws-synthetic')).length,0,'An answer given with recalled facts in view is never kept');
}));

test('a first message is kept only when every fact in the state came from that message',()=>withNonGuidedOrigin(async()=>{
 // A recall with no need (only a meeting format) used to be kept, because only an undelivered need blocked the cache.
 const ctx=await fixture({seed:{Conversation:[await sourceConversation({'booking.meeting_format':'video call'})]}});
 const store=memoryAnswerStore();
 await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',memoryToken:TOKEN},{answerCache:store})).json();await answerCacheIdle();
 assert.equal((await store.list('ws-synthetic')).length,0,'Recalled preferences keep the answer out of the cache');
 await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'},{answerCache:store})).json();await answerCacheIdle();
 assert.equal((await store.list('ws-synthetic')).length,1,'Control: the same question without recall is kept');
 const own=recordFacts(emptyState(),[{concept:'booking.meeting_format',value:'video call'}],{messageId:'m-now'}).state;
 assert.equal(onlyFactsFrom(own,'m-now'),true);assert.equal(onlyFactsFrom(emptyState(),'m-now'),true);
 assert.equal(onlyFactsFrom(own,'m-other'),false);
 assert.equal(onlyFactsFrom(recordFacts(emptyState(),[{concept:'booking.meeting_format',value:'video call'}],{messageId:'m-now',source:'memory'}).state,'m-now'),false);
}));

// ---------------------------------------------------------------- 5. sizes and figures

const render=(message:string,draft:string,passage:string)=>renderApprovedReply({message,draft,evidence:[{quote:passage}],history:[],localCheck:()=>true,verify:async()=>({approved:false})});

test('a size inside a stated range, or given by the visitor, may be repeated; a price must still be in the passages',async()=>{
 assert.equal((await render('Do you have it in a 12?','Yes, the gown comes in a size 12.','The gown is made in sizes 8 to 16.')).answer,'Yes, the gown comes in a size 12.');
 assert.equal((await render('Is there a 20?','Yes, there is a size 20.','Available in UK 6-24 with alterations included.')).answer,'Yes, there is a size 20.');
 assert.equal((await render('Do you have bigger sizes?','Yes, there is a size 18.','The gown is made in sizes 8 to 16.')).answer,'','Outside the range is not stated');
 assert.equal((await render('I am a size 14, will it fit?','Size 14 fits within the made-to-measure service.','Every gown is made to measure.')).answer,'Size 14 fits within the made-to-measure service.');
 assert.equal((await render('Is it under £900?','It costs £900.','The gown is made in sizes 8 to 16.')).answer,'','A price from the visitor is never stated as the business’s price');
 assert.equal((await render('My budget is 900 pounds','It costs 900.','The gown is made in sizes 8 to 16.')).answer,'','A figure given in pounds is a price too');
 assert.equal((await render('Do you have a 12?','It costs £12.','The gown is made in sizes 8 to 16.')).answer,'','A range never supports a price');
 assert.equal((await render('When is the fitting?','Fittings run for 12 days.','Delivery takes 8 to 16 weeks.')).answer,'','Only size ranges count');
});

test('size figures after "size" or "UK" are searched; other short tokens are still dropped',()=>{
 assert.ok(keywords('Do you have a size 8?').includes('8'));
 assert.ok(keywords('Is it available in UK 12?').includes('12'));
 assert.ok(!keywords('I want 8 of them').includes('8'));
 assert.ok(!keywords('Do you have it in a 12?').includes('12'));
});

// ---------------------------------------------------------------- 6. retrieval breadth

test('a catalogue question takes ten primary sections and fourteen in all; others keep the existing cap',async()=>{
 for(const message of ['What styles do you have?','Which sizes do you stock?','Is this available in other colours?','What products do you sell?','Do you have it in stock?'])assert.equal(catalogueQuestion(message),true,message);
 for(const message of ['Where are you based?','How do I book an appointment?','What are your opening hours?'])assert.equal(catalogueQuestion(message),false,message);
 assert.deepEqual(CATALOGUE_RETRIEVAL,{primary:10,total:14});
 const ranked=Array.from({length:14},(_,i)=>({id:'c'+i,content:'row '+i+' sizes ivory'}));
 ranked[13].content='zebra';
 assert.equal(promptSectionCount({ranked,query:'sizes ivory zebra',broad:false}),5,'Without the catalogue ceiling the fourteenth section is never offered');
 assert.equal(promptSectionCount({ranked,query:'sizes ivory zebra',broad:false,focusedSections:CATALOGUE_RETRIEVAL.total}),14,'A catalogue question offers all fourteen');
 const source=await readFile(new URL('../../server/functions/chatWithAgent/entry.ts',import.meta.url),'utf8');
 assert.match(source,/lookup\.search\(query,broad,broad\?8:catalogue\?CATALOGUE_RETRIEVAL\.primary:6\)/);
 assert.match(source,/\.slice\(0,catalogue\?CATALOGUE_RETRIEVAL\.total:9\)/);
});

// ---------------------------------------------------------------- 7. Conversation Web route entry

test('a route is entered on two shared content words, or one plus a matching intent, never on stopwords',()=>{
 const graph={routes:[{id:'fittings',entry:'fit'},{id:'intent-only',entry:'io'}],
  nodes:[{id:'fit',intents:['appointment'],phrases:['What happens at a bridal fitting appointment?']},{id:'io',intents:['pricing']}],edges:[]};
 const route=(message:string)=>selectRoute(graph,{message,intent:classifyIntent(message)})?.id||null;
 assert.equal(route('What is it you do at the shop?'),null,'Shared stopwords alone never enter a route');
 assert.equal(route('Tell me about the bridal fitting'),'fittings','Two shared content words');
 assert.equal(route('Can I book a fitting?'),'fittings','One shared word and a matching intent');
 assert.equal(route('Is the fitting room large?'),null,'One shared word without the intent is not enough');
 assert.equal(route('How much is it?'),'intent-only','A route with no example phrases is entered by its intent, as before');
});

// ---------------------------------------------------------------- 8. booking-link clicks

test('a click on the booking link is accepted after the conversation state moves on, and refused if it was never offered',()=>withNonGuidedOrigin(async()=>{
 const LINK='https://bookings.example.invalid/fit';
 const replies=[{intent:'need_stated',answers:[]},{intent:'handoff_yes',answers:[{key:'handoff_interest',value:'yes',confidence:1}]}];let call=0;
 const ctx=await fixture({configExtra:{booking_mode:'booking_link',booking_link_url:LINK,booking_link_label:'Book a fitting'},extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 conversation.bd_pending_question={key:'handoff_interest',wording:'Would you like to book?',message_id:'m-offer'};conversation.bd_handoff='offered';
 const reply=await (await ctx.post(ctx.chat,{message:'Yes please',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(reply.bd?.bookingLink,{url:LINK,label:'Book a fitting'});
 assert.ok(Number.isFinite(Date.parse(conversation.booking_link_offered_at)),'The offer is recorded when the state becomes link_offered');
 conversation.bd_state='answering';// a later side question moved the state on
 const {default:click}=await loadSource('server/functions/recordBookingLinkClick/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:{Conversation:{get:async(id:string)=>ctx.tables.Conversation.find((row:any)=>row.id===id),update:async(id:string,patch:any)=>Object.assign(ctx.tables.Conversation.find((row:any)=>row.id===id),patch)}}}})},
  '../../shared/access.ts':{findWorkspaceByKey:async(_c:any,key:string)=>key==='synthetic-key'?ctx.tables.Workspace[0]:null},
  '../../shared/guardrails.ts':{digestToken}});
 const send=(conversationId:string,token:string)=>click(new Request('https://api.example.invalid/x',{method:'POST',body:JSON.stringify({key:'synthetic-key',conversationId,sessionToken:token})}));
 assert.deepEqual(await (await send(first.conversationId,first.sessionToken)).json(),{ok:true,recorded:true});
 const never=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 assert.equal((await send(never.conversationId,never.sessionToken)).status,409,'Never offered: refused');
}));

// ---------------------------------------------------------------- 9. small corrections

test('the transcript import error lists .xlsx, and the streaming comment no longer says a capability is required',async()=>{
 const importer=await readFile(new URL('../../server/functions/importConversationTranscript/entry.ts',import.meta.url),'utf8');
 // v0.7 knowledge stream: .xls and .csv conversation files are accepted too, so the message lists them after .xlsx.
 assert.match(importer,/Upload \.txt, \.srt, \.vtt, \.docx, \.xlsx, \.xls or \.csv transcripts/);
 const chat=await readFile(new URL('../../server/functions/chatWithAgent/entry.ts',import.meta.url),'utf8');
 assert.ok(!chat.includes('the workspace has\n      // streaming_answers_v1'));
 assert.match(chat,/off unless STREAM_ANSWERS=on; no capability is needed/);
});
