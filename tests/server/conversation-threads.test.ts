// v0.7 conversation threads: the assistant remembers each interest a visitor raises, offers once to go back to an
// unfinished one after answering a new one, and picks it up from where it left off. Synthetic data only. Live is
// simulated (useLiveTurn); the real chat handler, state, store and threads logic run as shipped.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin,PASSAGE} from './helpers/chat-fixture.ts';
import {useLiveTurn,threadsTurn,withoutRouteTopics} from '../../server/shared/live-chat.ts';
import {liveTurnPlan} from '../../server/shared/live-turn-plan.ts';
import {readState,recordFacts} from '../../server/shared/conversation-state.ts';
import {emptyThreads,readThreads,settleThreads,noteSpokenOffer,threadsInstructions,topicLabel,topicFromSources,topicsSummary,returnOffersEnabled,returnTarget,TOPIC_LIMIT,offersAllowed,voiceThreadsTurn,stripReturnOffer} from '../../server/shared/conversation-threads.ts';
import {normaliseAssistantBehaviour} from '../../server/shared/assistant-behaviour.mjs';
import {memoryAnswerStore,answerCacheIdle} from '../../server/shared/answer-cache.ts';

const AURORA='Aurora gown | Synthetic Bridal',VEILS='Cathedral veils | Synthetic Bridal';
const OFFER=/go back to Aurora gown\?$/;
// One turn of the pure logic, carrying the record forward.
const turn=(threads:any,text:string,sources:string[],reply:string,extra:any={})=>settleThreads({threads,text,sources,reply,...extra});
const offers=(text:string)=>(text.match(/go back to/g)||[]).length;

test('topics: labels come from the business\'s own sources; generic pages are never a topic',()=>{
 assert.equal(topicLabel(AURORA),'Aurora gown');
 assert.equal(topicLabel('https://shop.example.invalid/collections/lace-veils.html'),'lace veils');
 assert.equal(topicFromSources(['Home','FAQ',VEILS])?.label,'Cathedral veils');
 assert.equal(topicFromSources(['Contact us']),null);
});

test('A then B: exactly one offer to go back to A, made once, and B is the current topic',()=>{
 let t:any=emptyThreads();
 let r=turn(t,'Tell me about the Aurora gown?',[AURORA],'The Aurora is a lace A-line gown.');t=r.threads;assert.equal(r.offer,'');
 r=turn(t,'What sizes does it come in?',[AURORA],'It comes in sizes 6 to 24.');t=r.threads;assert.equal(r.offer,'');
 r=turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, we stock cathedral veils from £120.');t=r.threads;
 assert.match(r.offer,OFFER);assert.equal(offers(r.offer),1);
 assert.deepEqual(t.topics.map((x:any)=>[x.label,x.status]),[['Aurora gown','paused'],['Cathedral veils','active']]);
 assert.equal(topicsSummary(t),'Aurora gown (paused), Cathedral veils');
 r=turn(t,'Do they come in ivory?',[VEILS],'They do, in ivory and white.');t=r.threads;
 assert.equal(r.offer,'','Never offered twice for the same paused topic');
});

test('a follow-up about the current topic is not a switch, even when the lookup lands on another page',()=>{
 let t:any=turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'It is lace. What size are you?').threads;
 const r=turn(t,'Does it come in ivory?',['Colour chart | Synthetic Bridal'],'Yes, it comes in ivory.');
 assert.equal(r.offer,'');assert.deepEqual(r.threads.topics.map((x:any)=>x.label),['Aurora gown']);
 t=turn(t,'I am a size 12',[VEILS],'Lovely, we have that.').threads;
 assert.deepEqual(t.topics.map((x:any)=>x.status),['active'],'An answer to the assistant\'s question stays on the topic');
});

test('"go back" resumes A from the last point reached, with no new offer; Live is told where it had got to',()=>{
 let t:any=emptyThreads();
 t=turn(t,'Tell me about the Aurora gown?',[AURORA],'The Aurora is a lace A-line gown. What size are you?').threads;
 t=turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, we stock cathedral veils from £120.').threads;
 for(const said of ['Can we go back to the first one?','Go back to the Aurora please','yes please'])assert.equal(returnTarget(said,t)?.label,'Aurora gown',said);
 const note=threadsInstructions(t,{channel:'text',resume:returnTarget('Go back to the first one',t)});
 assert.match(note,/wants to go back to Aurora gown/);assert.match(note,/The Aurora is a lace A-line gown\./);assert.match(note,/Do not repeat what you already told them/);
 const r=turn(t,'Go back to the first one',[],'Picking up on sizes, the Aurora comes in 6 to 24.');
 assert.equal(r.offer,'');assert.equal(r.resumed,'aurora-gown');
 assert.equal(r.threads.topics.find((x:any)=>x.label==='Aurora gown').status,'active');
 assert.equal(r.threads.topics.find((x:any)=>x.label==='Cathedral veils').status,'answered','B was one question, fully answered');
});

test('no offer when A was a one-line question fully answered, when the visitor is done with A, or declined the offer',()=>{
 // One question, fully answered, no question back: A is answered, not paused.
 let r=turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'The Aurora is a lace A-line gown.');
 r=turn(r.threads,'Do you sell cathedral veils?',[VEILS],'Yes, from £120.');
 assert.equal(r.offer,'');assert.equal(r.threads.topics[0].status,'answered');
 // The visitor says they are done with A.
 let t:any=turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'It is lace. What size are you?').threads;
 r=turn(t,'Forget the Aurora gown. Do you sell cathedral veils?',[VEILS],'Yes, from £120.');
 assert.equal(r.offer,'');assert.equal(r.threads.topics[0].status,'finished');
 assert.equal(topicsSummary(r.threads),'Cathedral veils');
 // The visitor declines the offer: A is not offered again, even after another switch.
 t=turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'It is lace. What size are you?').threads;
 r=turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, from £120.');assert.match(r.offer,OFFER);
 r=turn(r.threads,'No, let\'s stay with veils',[VEILS],'Of course.');
 assert.equal(r.threads.topics[0].status,'declined');
 r=turn(r.threads,'And do you sell tiaras?',['Tiaras | Synthetic Bridal'],'Yes, we do.');assert.doesNotMatch(r.offer,/Aurora/);
});

test('no offer alongside a form, booking, guard, minor or handover reply (allowOffer false), and none with the setting off',()=>{
 const t=turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'It is lace. What size are you?').threads;
 assert.equal(turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, from £120.',{allowOffer:false}).offer,'');
 assert.equal(turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, from £120.',{enabled:false}).offer,'');
 assert.equal(turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, from £120. Would you like to book a fitting?').offer,'','Never stacked on a question of its own');
 // The setting: default on, off only when the business turns it off.
 assert.equal(normaliseAssistantBehaviour({}).returnToTopics,true);
 assert.equal(normaliseAssistantBehaviour({returnToTopics:false}).returnToTopics,false);
 assert.equal(returnOffersEnabled(normaliseAssistantBehaviour({returnToTopics:false})),false);
 assert.equal(returnOffersEnabled(undefined),true);
});

test('the record stays small: at most five topics, finished ones drop off first',()=>{
 let t:any=emptyThreads();
 for(const name of ['Alpha','Bravo','Charlie','Delta','Echo','Foxtrot','Golf'])t=turn(t,'Tell me about '+name+'?',[name+' dresses'],'Here is '+name+'. Anything else?').threads;
 assert.equal(t.topics.length,TOPIC_LIMIT);assert.equal(t.topics.at(-1).label,'Golf dresses');assert.equal(t.topics.at(-1).status,'active');
 assert.deepEqual(readThreads({threads:{topics:[{id:'x',label:'X',status:'bogus'}]}}).topics,[],'Malformed entries are never trusted');
});

test('voice: the instructions carry the refreshed topics block, a spoken offer is noted, and a guard turns offers off',()=>{
 let t:any=turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'It is lace. What size are you?',{allowOffer:false,channel:'voice'}).threads;
 t=turn(t,'Do you sell cathedral veils?',[VEILS],'Yes, from £120.',{allowOffer:false,channel:'voice'}).threads;
 let block=threadsInstructions(t,{channel:'voice'});
 assert.match(block,/Aurora gown: paused, not finished/);assert.match(block,/cathedral veils: current/);
 assert.match(block,/ask once, in one short sentence/);assert.match(block,/Not yet offered: Aurora gown/);
 t=noteSpokenOffer(t,'Yes, from £120. Shall we keep going with veils, or go back to the Aurora gown?');
 block=threadsInstructions(t,{channel:'voice'});
 assert.match(block,/Already offered, do not offer again[^\n]*Aurora gown/);assert.doesNotMatch(block,/Not yet offered/);
 const guarded=threadsInstructions(t,{channel:'voice',offersAllowed:false});
 assert.doesNotMatch(guarded,/ask once/);assert.match(guarded,/Do not offer to go back to an earlier topic yourself/);
 assert.match(guarded,/Aurora gown/,'The topics are still remembered after a guard');
});

// Live typed chat end to end: the business's knowledge search decides each turn's topic.
async function withLive(reply:(args:any,n:number)=>Promise<any>|any,work:(ctx:any,calls:any[])=>Promise<void>,options:any={}){
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 const calls:any[]=[];
 const search=(query:string)=>[{id:'c-'+query.length,source_id:/veil/i.test(query)?'s-veil':'s-aurora',source_title:/veil/i.test(query)?VEILS:AURORA,content:'Synthetic approved passage.'}];
 try{
  await withNonGuidedOrigin(async()=>{
   const ctx=await fixture({...options,modules:{'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',search})},...(options.modules||{})}});
   useLiveTurn(async(args:any)=>{calls.push(args);const out=await reply(args,calls.length);
    if(out?.search)await args.tools('search_knowledge',{query:out.search});
    if(out?.book)await args.tools('booking_options',{});
    return {calls:[],lookups:out?.search?['{"results":[]}']:[],timings:{first_text_ms:5,total_ms:10},reply:typeof out==='string'?out:out.reply};});
   await work(ctx,calls);
  });
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}
const send=async(ctx:any,message:string,previous?:any)=>{const response=await ctx.post(ctx.chat,{message,...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})});
 const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));return body;};

test('Live typed chat: A then B gets one offer; "go back" resumes A with Live told the last point; topics are saved for staff',()=>withLive((_args,n)=>[
 {search:'aurora gown',reply:'The Aurora is a lace A-line gown. What size are you?'},
 {search:'cathedral veils',reply:'Yes, we stock cathedral veils from £120.'},
 {search:'cathedral veils',reply:'They come in ivory and white.'},
 {reply:'Back to the Aurora: it comes in sizes 6 to 24.'},
][n-1],async(ctx,calls)=>{
 const first=await send(ctx,'Tell me about the Aurora gown?');
 assert.equal(offers(first.answer),0);
 const second=await send(ctx,'Do you sell cathedral veils?',first);
 // Build six (QA F2): the offer names topics in the visitor's own words, never by a source title ('Cathedral veils | ...').
 assert.equal(second.answer,'Yes, we stock cathedral veils from £120.\n\nHappy to keep going with cathedral veils, or shall we go back to Aurora gown?');
 assert.match(calls[1].instructions,/Do not offer to go back to an earlier topic yourself; that is handled for you/);
 const third=await send(ctx,'Do they come in ivory?',first);
 assert.equal(offers(third.answer),0,'Offered once only');
 const fourth=await send(ctx,'Can we go back to the first one?',first);
 assert.match(calls[3].instructions,/wants to go back to Aurora gown\. Pick it up from where you had got to \("The Aurora is a lace A-line gown\."\)/);
 assert.equal(offers(fourth.answer),0);
 const saved=readThreads(readState(ctx.tables.Conversation[0]));
 assert.deepEqual(saved.topics.map((t:any)=>[t.label,t.status]),[['Aurora gown','active'],['Cathedral veils','paused']]);
 assert.equal(topicsSummary(ctx.tables.Conversation[0]),'Aurora gown, Cathedral veils (paused)');
}));

test('Live typed chat: no offer in the same reply as the request form, even after a move to a new topic',()=>withLive((_args,n)=>[
 {search:'aurora gown',reply:'The Aurora is a lace A-line gown. What size are you?'},
 {search:'cathedral veils',book:true,reply:'Yes, we stock cathedral veils. I can set up an appointment for you.'},
][n-1],async ctx=>{
 const first=await send(ctx,'Tell me about the Aurora gown?');
 const second=await send(ctx,'Can I book an appointment to see your cathedral veils?',first);
 assert.ok(second.bd?.detailsRequired||second.bd?.state,'The booking step opened');
 assert.equal(offers(second.answer),0,second.answer);
}));

test('Live typed chat: no offer for a visitor under 18 or after "stop", and none with the setting off',async()=>{
 const script=(_args:any,n:number)=>[{search:'aurora gown',reply:'The Aurora is lace. What size are you?'},{search:'cathedral veils',reply:'Yes, from £120.'}][(n-1)%2];
 for(const [label,patch] of [['minor',{safeguarding:{category:'minor'}}],['stop',{visitor_control:{request:'stop'}}]] as const)
  await withLive(script,async ctx=>{
   const first=await send(ctx,'Tell me about the Aurora gown?');
   Object.assign(ctx.tables.Conversation[0],patch);
   const second=await send(ctx,'Do you sell cathedral veils?',first);
   assert.equal(offers(second.answer),0,label);
   assert.equal(topicsSummary(ctx.tables.Conversation[0]),'Aurora gown (paused), Cathedral veils',label+': topics still recorded');
  });
 await withLive(script,async ctx=>{
  const first=await send(ctx,'Tell me about the Aurora gown?');
  const second=await send(ctx,'Do you sell cathedral veils?',first);
  assert.equal(offers(second.answer),0,'Setting off');
 },{workspaceExtra:{assistant_behaviour:normaliseAssistantBehaviour({returnToTopics:false})}});
});

test('answer cache: a kept answer is stored without the offer, and a cached reply gets the offer once, after the cached text',()=>withNonGuidedOrigin(async()=>{
 // No qualification question follows the answer here: a reply that asks one never gets the offer stacked on it.
 const garden={knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Garden offices',content:PASSAGE}]})};
 const ctx=await fixture({questions:()=>[],modules:{'../../shared/knowledge-review.ts':garden}}),store=memoryAnswerStore(),QUESTION='Do you install garden offices?';
 const ask=async(body:any)=>{const response=await ctx.post(ctx.chat,body,{answerCache:store});const data=await response.json();await answerCacheIdle();assert.equal(response.status,200,JSON.stringify(data));return data;};
 const first=await ask({message:QUESTION});
 assert.equal(offers(first.answer),0);
 const [file]=await store.list('ws-synthetic');assert.ok(file,'Stored');
 const kept=(await store.read('ws-synthetic',file))!.toString();
 assert.doesNotMatch(kept,/go back to/);
 // A second conversation that was part-way through an unfinished topic asks the same, self-contained question.
 const opener=await ask({message:'Hello'});
 const row=ctx.tables.Conversation.find((c:any)=>c.id===opener.conversationId);
 row.conversation_state={...readState(row),threads:{turn:2,offer_for:'',offer_turn:0,topics:[{id:'aurora-gown',label:'Aurora gown',name:'Aurora gown',status:'active',started_turn:1,turns:2,last:'It is lace.',asked:true,offered:false}]}};
 const prompts=ctx.answerPrompts.length;
 const cached=await ask({message:QUESTION,conversationId:opener.conversationId,sessionToken:opener.sessionToken});
 assert.equal(ctx.answerPrompts.length,prompts,'Served from the cache');
 assert.ok(cached.answer.startsWith(first.answer.split('\n\n')[0]),'The cached text comes first');
 assert.equal(offers(cached.answer),1,JSON.stringify({answer:cached.answer,bd:cached.bd,status:cached.answerStatus,threads:readState(row).threads}));assert.match(cached.answer,/\n\nHappy to keep going with garden offices, or shall we go back to Aurora gown\?$/,"Build six (QA F2): the visitor's words, not the source title");
 // The kept answer is unchanged by the offer, and a fresh conversation gets it with no offer.
 assert.equal((await store.read('ws-synthetic',file))!.toString(),kept);
 const fresh=await ask({message:QUESTION});
 assert.equal(offers(fresh.answer),0);
}));

test('staff see the topics: the handover email and brief list every interest, and the help explains the setting',async()=>{
 const {prospectDetails,structuredBrief}=await import('../../server/shared/handover.ts');
 const {readFileSync}=await import('node:fs');
 const conversation={conversation_state:{schema:1,threads:{turn:3,topics:[{id:'aurora-gown',label:'Aurora gown',status:'paused',turns:2,asked:true},{id:'cathedral-veils',label:'Cathedral veils',status:'active',turns:1}]}}};
 const ctx=(conversations:any[])=>({workspace:{id:'ws',business_name:'Synthetic Bridal'},kind:'CallbackRequest',type:'callback',record:{id:'r1',name:'Jo Synthetic'},conversations,messages:[],labels:{},answers:{},
  timezone:'Europe/London',fullName:'Jo Synthetic',firstName:'Jo',route:null,safeguarding:''});
 assert.deepEqual(prospectDetails(ctx([conversation])).find(([label]:any)=>label==='Interests in this conversation'),['Interests in this conversation','Aurora gown (paused), Cathedral veils']);
 assert.match(structuredBrief(ctx([conversation])),/Interests in this conversation: Aurora gown \(paused\), Cathedral veils/);
 assert.equal(prospectDetails(ctx([{}])).some(([label]:any)=>label==='Interests in this conversation'),false);
 const articles=JSON.parse(readFileSync(new URL('../../server/content/engage-help.json',import.meta.url),'utf8'));
 const article=articles.find((a:any)=>a.key==='conversation-topics');
 assert.match(article.body,/Offer to return to earlier topics/);assert.doesNotMatch(article.body,/—/);
});

// --- Audit follow-ups (pre-audit of f2cdadd) ---------------------------------------------------------------------
const paused=()=>turn(emptyThreads(),'Tell me about the Aurora gown?',[AURORA],'It is lace. What size are you?').threads;
const answerOnly=(state:any={})=>recordFacts(readState({conversation_state:state}),[{concept:'engagement.mode',value:'answer_only'}]).state;

test('audit 1 and 2: no offer in answer-only mode or with a kept booking button or times, typed and voice share the rule',()=>{
 const state={threads:paused()};
 assert.equal(offersAllowed({conversation:{},state}),true);
 assert.equal(offersAllowed({conversation:{},state:answerOnly(state)}),false,'answer-only');
 for(const extra of [{keptBd:{state:'link_offered',kept:true}},{keptBd:{state:'finding_time',kept:true}},{bd:{state:'details_required'}},{formShown:true},{form:{status:'open'}}])
  assert.equal(offersAllowed({conversation:{},state,...extra}),false,JSON.stringify(extra));
 for(const conversation of [{safeguarding:{category:'minor'}},{visitor_control:{request:'stop'}}])assert.equal(offersAllowed({conversation,state}),false);
 // Typed chat: the same decision through threadsTurn.
 const live=(extra:any={})=>({state:{...readState({}),threads:paused()},turnSources:[VEILS],...extra});
 const args={conversation:{},text:'Do you sell cathedral veils?',reply:'Yes, from £120.',enabled:true,answered:true,allowOffer:true};
 assert.match(threadsTurn(live(),args).offer,OFFER);
 assert.equal(threadsTurn(live({keptBd:{state:'link_offered',kept:true}}),args).offer,'','kept booking button');
 assert.equal(threadsTurn(live({state:{...answerOnly({}),threads:paused()}}),args).offer,'','answer-only');
});

test('audit 1: the legacy engine makes no offer in answer-only mode',()=>withNonGuidedOrigin(async()=>{
 const ctx=await fixture({questions:()=>[],modules:{'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Garden offices',content:PASSAGE}]})}}});
 const ask=async(body:any)=>{const response=await ctx.post(ctx.chat,body);const data=await response.json();assert.equal(response.status,200,JSON.stringify(data));return data;};
 for(const mode of ['open','answer_only']){
  const opener=await ask({message:'Hello'});
  const row=ctx.tables.Conversation.find((c:any)=>c.id===opener.conversationId);
  const base=mode==='answer_only'?answerOnly(readState(row)):readState(row);
  row.conversation_state={...base,threads:{turn:2,offer_for:'',offer_turn:0,topics:[{id:'aurora-gown',label:'Aurora gown',name:'Aurora gown',status:'active',started_turn:1,turns:2,last:'It is lace.',asked:true,offered:false}]}};
  const reply=await ask({message:'Do you install garden offices?',conversationId:opener.conversationId,sessionToken:opener.sessionToken});
  assert.equal(offers(reply.answer),mode==='open'?1:0,mode+': '+reply.answer);
 }
}));

test('audit 3: voice, a form opened mid-reply: the offer is removed from the saved reply and the next instructions offer nothing',()=>{
 const before=paused();
 const spoken='Yes, we stock cathedral veils. I\'ve put a short form on your screen. Shall we keep going with veils, or go back to the Aurora gown?';
 const formOpen=offersAllowed({conversation:{},state:{threads:before},formShown:true,form:{status:'open'}});
 const result=voiceThreadsTurn({threads:before,text:'Can I book to see your cathedral veils?',sources:[VEILS],reply:spoken,allowed:formOpen});
 assert.equal(result.reply,'Yes, we stock cathedral veils. I\'ve put a short form on your screen.');
 const block=threadsInstructions(result.threads,{channel:'voice',offersAllowed:formOpen});
 assert.doesNotMatch(block,/Not yet offered|ask once/);assert.match(block,/Aurora gown: paused/);
 assert.equal(stripReturnOffer('Yes. The team will get back to you soon.'),'Yes. The team will get back to you soon.');
});

test('audit 4: a voice offer is recorded by the server\'s own decision; "the team will get back to you" is not an offer',()=>{
 // The visitor moved on, offers were allowed and the reply ended the turn: recorded even without matching wording.
 let r=voiceThreadsTurn({threads:paused(),text:'Do you sell cathedral veils?',sources:[VEILS],reply:'Yes, from £120. Anything else on veils?'});
 assert.equal(r.threads.topics.find((t:any)=>t.label==='Aurora gown').offered,true);
 // Interrupted: not recorded by decision, and "get back to you" wording never counts.
 r=voiceThreadsTurn({threads:paused(),text:'Do you sell cathedral veils?',sources:[VEILS],reply:'Yes. The team will get back to you about veils.',interrupted:true});
 assert.equal(r.threads.topics.find((t:any)=>t.label==='Aurora gown').offered,false);
 // A later reply that clearly offers it is recorded.
 const later=voiceThreadsTurn({threads:r.threads,text:'Do they come in ivory?',sources:[VEILS],reply:'They do. Would you like to go back to the Aurora gown?'});
 assert.equal(later.threads.topics.find((t:any)=>t.label==='Aurora gown').offered,true);
});

test('audit 5: one mechanism for going back: the route\'s own pause and return wording is not given to Live',()=>{
 const GRAPH={routes:[{id:'offices',label:'Garden offices',entry:'welcome'},{id:'prices',label:'Prices',entry:'price'}],
  nodes:[{id:'welcome',purpose:'Welcome',phrases:['I want a garden office to work from home'],follow_up_concepts:['service.need']},{id:'size',purpose:'Talk through sizes',follow_up_concepts:[]},
   {id:'price',purpose:'Explain how pricing works',intents:['pricing'],phrases:['how much does a garden office cost'],follow_up_concepts:[]}],
  edges:[{id:'e1',from:'welcome',to:'size',priority:1,on:'visitor_input'}]};
 const state=readState({});
 const side=(defer:boolean)=>liveTurnPlan({conversation:{},engagement:{version:1,questions:[]},graph:GRAPH,state,position:{route:'offices',node:'size',stack:[]},text:'How much does a garden office cost?',deferTopics:defer});
 assert.match(side(false).instructions,/is paused and you can return to it/,'Unchanged when not deferred');
 assert.doesNotMatch(side(true).instructions,/is paused|return to/);
 assert.equal(side(true).guidance.paused_topic,'Garden offices','The route record itself is kept');
 assert.equal(withoutRouteTopics(side(true).guidance).paused_topic,undefined,'Not handed to Live through the guidance lookup');
 const back=liveTurnPlan({conversation:{},engagement:{version:1,questions:[]},graph:GRAPH,state,position:{route:'prices',node:'price',stack:[{route:'offices',node:'size'}]},text:'ok thanks',deferTopics:true});
 assert.equal(back.guidance.back_to_topic,'Garden offices');assert.doesNotMatch(back.instructions,/gently return/);
 // Typed chat: a reply where Live made its own go-back offer as well keeps only the server's one.
 assert.equal(offers(stripReturnOffer('Yes, from £120. Shall we go back to the Aurora gown?')+'\n\n'+returnOfferText()),1);
});
const returnOfferText=()=>'Happy to keep going with Cathedral veils, or shall we go back to Aurora gown?';
