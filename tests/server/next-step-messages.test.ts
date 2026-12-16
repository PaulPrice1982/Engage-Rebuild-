// Build six: Helpful first pacing and next-step messages. Matching is deterministic (no model call); the business's
// message is sent word for word as its own bubble after the answer; voice never reads a web address. Synthetic data,
// except the six approved The Dressing Rooms Bridal demo messages (server/content/tdr-next-step-messages.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {blockedConversation,normaliseNextStepMessage,nextStepMessages,matchNextStep,nearMisses,findClashes,chooseNextStep,spokenNextStep,withoutUrls,messageLinks,
 nextStepPayload,nextStepTraceLine,saveNextStepMessage,setStatus,rollbackNextStep,localDay,NEXT_STEP_LIMITS,ON_SCREEN_LINE} from '../../server/shared/next-step-messages.ts';
import {paceGate,pacePatch,paceOf,helpfulFirst,withoutPacedQuestion,buyingIntent,withPace,instantPaceCheck,followUpHeld,followUpTopics,followUpAllowed,questionIgnored,specificRequest,MAX_FOLLOW_UPS,endsOnQuestion,keepsBookingQuestion} from '../../server/shared/pace.ts';
import {planNextStep,stepOpen,createVoiceNextStep,voiceNextStepEvent,nextStepFields,heardVoiceNextStep,nextStepAfter} from '../../server/shared/next-step-turn.ts';
import {liveTurnPlan,HELPFUL_FOLLOW_UP_LINE,HELPFUL_NO_QUESTION_LINE,HELPFUL_NO_STEP,HELPFUL_NO_STEP_NONE} from '../../server/shared/live-turn-plan.ts';
import {buildInstructions,HELPFUL_FIRST_RULE,APPROVED_ANSWER_RETURN_HELPFUL,APPROVED_ANSWER_RETURN,cantHelpRule,CANT_HELP_LINE,CANT_HELP_OFFER,CANT_HELP_OFFER_VOICE,TOOLS} from '../../server/shared/live-brain.ts';
import {normaliseAssistantBehaviour,assistantBehaviour,readAssistantBehaviour} from '../../server/shared/assistant-behaviour.mjs';
import {newCustomer} from '../../server/shared/customer-onboarding.ts';
import {TDR_NEXT_STEP_MESSAGES,seededNextSteps,configureDemoNextSteps} from '../../server/shared/configure-demo-next-steps.ts';
import {recordNextStepClick} from '../../server/functions/recordBookingLinkClick/entry.ts';
import {bridalDemoKey} from '../../server/shared/speech-engine.ts';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {fixture,withNonGuidedOrigin,PASSAGE} from './helpers/chat-fixture.ts';
import {emptyThreads,settleThreads,voiceThreadsTurn,threadsInstructions,readThreads} from '../../server/shared/conversation-threads.ts';
import {useLiveTurn,liveTools} from '../../server/shared/live-chat.ts';
import {earlyAnswerPayload} from '../../server/shared/early-answer.ts';
import {hasAddress,withoutAddresses,spokenFor} from '../../server/shared/spoken-address.mjs';
import {messageSourceLabel} from '../../server/shared/message-source.mjs';
import {defaultSpoken,validateNextStep} from '../../src/lib/nextStepMessages.js';
import {visitorSafe,visitorSafeResponse,consoleRequest} from '../../server/shared/visitor-safe.ts';

const NOW=Date.parse('2026-12-15T12:00:00Z');
const live=(rows:any[])=>rows.map(m=>({...m,status:'live'}));
const tdr=()=>({id:'ws-tdr',display_timezone:'Europe/London',next_step_messages:live(TDR_NEXT_STEP_MESSAGES)});
const msg=(over:any={})=>normaliseNextStepMessage({id:'m1',name:'Test',triggers:['Do you do alterations?'],timing:'immediate',message:'See https://example.invalid/alterations for details.',status:'live',...over});
const day=(offset:number)=>localDay(Date.now()+offset*86400000,'Europe/London');

// --- The approved TDR wording ---------------------------------------------------------------------------------------

test('the six TDR messages are stored word for word, with their line breaks, capitals, sign-offs and links',()=>{
 const raw=JSON.parse(readFileSync(new URL('../../server/content/tdr-next-step-messages.json',import.meta.url),'utf8')).messages;
 assert.deepEqual(raw.map((m:any)=>m.name),['Dress enquiries','Newly engaged','Alterations','The TDR experience','Three next steps','Christmas hours']);
 assert.deepEqual(raw.map((m:any)=>m.timing),['after_repeats','immediate','immediate','immediate','conversation_end','immediate']);
 assert.equal(raw[0].repeats,2);assert.equal(raw[5].active_from,'2026-12-01');assert.equal(raw[5].active_to,'2027-01-06');
 // Normalising never changes the message itself.
 for(const m of raw)assert.equal(normaliseNextStepMessage(m).message,m.message,m.name);
 assert.ok(raw[0].message.startsWith('We\'ve loved chatting all things wedding dresses with you.'));
 assert.ok(raw[0].message.includes('\nExplore our dresses: https://www.thedressingroomsbridal.co.uk/dresses\nDownload your FREE guide: https://www.thedressingroomsbridal.co.uk/freeguide\n\nHappy dress dreaming! Love, Team TDR x'));
 for(const m of raw)assert.ok(!/over 500\b/.test(m.message+m.spoken),'The dress count is over 600 everywhere: '+m.name);
 assert.ok(raw[4].message.includes('collection of over 600 wedding dresses'));
 assert.ok(raw[4].message.includes('\n\nJUST GETTING STARTED?\n')&&raw[4].message.endsWith('\nLove, Team TDR x'));
 assert.ok(raw[5].message.endsWith('make lots more wedding dress magic in the New Year!'));
 for(const m of raw){assert.ok(m.spoken&&!/https?:|www\./i.test(m.spoken),'Spoken versions carry no web address: '+m.name);assert.ok(!m.message.includes('—'));}
 assert.deepEqual(messageLinks(raw[4].message),['https://www.thedressingroomsbridal.co.uk/freeguide','https://www.thedressingroomsbridal.co.uk/dresses','https://www.thedressingroomsbridal.co.uk/book-appointment']);
});

test('the TDR seed writes only to the bridal demo workspace, live, and changes nothing when run again',async()=>{
 const {service,tables}=memoryService({Workspace:[{id:'ws-demo',embed_key:bridalDemoKey,next_step_messages:[{id:'own',name:'Own',triggers:['Hello there'],message:'Hi',status:'draft'}]},{id:'ws-other',embed_key:'kb_other_workspace_key_0001'}],BDConfigVersion:[{id:'c-demo',workspace_id:'ws-demo',status:'published',version:2,goal:'qualify_and_book',greeting:'Hello from the demo.'}]});
 await assert.rejects(configureDemoNextSteps(service,tables.Workspace[1]),/only into The Dressing Rooms Bridal demo/);
 assert.equal(tables.Workspace[1].next_step_messages,undefined,'Another workspace is never changed');
 const first:any=await configureDemoNextSteps(service,tables.Workspace[0],'2026-12-15T10:00:00.000Z');
 assert.deepEqual([first.changed,first.messages],[6,7]);
 const stored=nextStepMessages(tables.Workspace[0]);
 assert.equal(stored.find(m=>m.id==='own')?.status,'draft','The business\'s own messages are kept');
 for(const seed of TDR_NEXT_STEP_MESSAGES){const m=stored.find(x=>x.id===seed.id)!;assert.equal(m.status,'live');assert.equal(m.message,seed.message);assert.deepEqual(m.triggers,seed.triggers);}
 assert.equal(tables.Workspace[0].assistant_behaviour.pace,'helpful_first','The demo workspace is set to Helpful first explicitly');
 assert.equal(tables.Workspace[0].assistant_behaviour.opening,'Hello from the demo.','Its other settings are kept as they read');
 const again:any=await configureDemoNextSteps(service,tables.Workspace[0]);
 assert.equal(again.unchanged,true);
 // A changed wording is restored as a new live version, the changed one kept in history.
 const edited=stored.map(m=>m.id==='tdr-alterations'?{...m,message:'Changed'}:m);
 const {list,changed}=seededNextSteps(edited,'2026-12-16T00:00:00.000Z');
 const restored=list.find(m=>m.id==='tdr-alterations')!;
 assert.equal(changed,1);assert.equal(restored.version,2);assert.equal(restored.history.at(-1)?.snapshot.message,'Changed');
});

// --- Matching -----------------------------------------------------------------------------------------------------

test('close matching takes rewordings; strict matching takes only the trigger wording itself',()=>{
 const ws=tdr();
 assert.equal(matchNextStep(ws,'do you offer alterations',{now:NOW})?.message.name,'Alterations');
 assert.equal(matchNextStep(ws,'We just got engaged!',{now:NOW})?.message.name,'Newly engaged');
 assert.equal(matchNextStep(ws,'Do you sell veils?',{now:NOW}),null,'An unrelated question does not match');
 const strict={next_step_messages:[msg({strict:true})]};
 assert.equal(matchNextStep(strict,'do you do alterations',{now:NOW})?.score,1,'Capitals and punctuation are ignored');
 assert.equal(matchNextStep(strict,'Do you offer alterations?',{now:NOW}),null,'A reworded question does not match a strict trigger');
 assert.equal(nearMisses(strict,'Do you offer alterations?',{now:NOW})[0]?.id,'m1','It is listed as a near miss');
 assert.equal(matchNextStep({next_step_messages:[msg()]},'Do you offer alterations?',{now:NOW})?.message.id,'m1','The same trigger, not strict, matches');
});

test('matching is fast: 50 messages of 30 triggers each',()=>{
 const words=['gown','veil','shoes','tiara','corset','train','lace','silk','satin','tulle','sleeve','bodice','hem','button','zip','petticoat','garter','belt','cape','jacket','bag','gloves','earrings','necklace','bracelet','ring','flowers','hairpiece','comb','pin'];
 const names=['ivory','blush','champagne','silver','gold','navy','sage','dusty','plum','emerald','ruby','coral','lilac','mint','peach','cream','pearl','taupe','mocha','teal',
  'scarlet','amber','olive','violet','indigo','rose','sand','stone','slate','copper','bronze','berry','cherry','lemon','lime','aqua','denim','khaki','mauve','orchid',
  'pewter','rust','saffron','sienna','tan','topaz','wine','azure','cobalt','fuchsia'];
 const messages=Array.from({length:NEXT_STEP_LIMITS.messages},(_,i)=>({id:'m'+i,name:'Message '+i,status:'live',message:'Text '+i,
  triggers:Array.from({length:NEXT_STEP_LIMITS.triggers},(_,j)=>'Do you have the '+words[j]+' in '+names[i]+'?')}));
 const ws={next_step_messages:messages};
 matchNextStep(ws,'warm up',{now:NOW});
 // The median of 21 runs, so a busy machine (the full suite runs test files in parallel) does not decide the result.
 const times:number[]=[];let hit:any=null;
 for(let i=0;i<21;i++){const started=performance.now();hit=matchNextStep(ws,'Do you have the veil in fuchsia?',{now:NOW});times.push(performance.now()-started);}
 const took=times.sort((x,y)=>x-y)[10];
 assert.equal(hit?.message.id,'m49');
 assert.ok(took<20,'One message against 1,500 triggers took '+took.toFixed(2)+' ms (median)');
});

test('clashes: triggers in two messages that would match each other',()=>{
 const a=msg({id:'a',name:'A',triggers:['Do you do alterations?']}),b=msg({id:'b',name:'B',triggers:['do you do alterations']}),c=msg({id:'c',name:'C',triggers:['Are you open on Sundays?']});
 const clashes=findClashes([a,b,c]);
 assert.equal(clashes.length,1);assert.deepEqual([clashes[0].a,clashes[0].b].sort(),['a','b']);
 assert.equal(findClashes([a,{...b,status:'paused'},c]).length,0,'A paused message does not clash');
});

// --- Firing rules -------------------------------------------------------------------------------------------------

test('immediate fires on the matching turn; once per conversation; at least 3 visitor turns between messages',()=>{
 const ws={next_step_messages:[msg(),msg({id:'m2',name:'Hours',triggers:['What are your opening hours?'],message:'Our hours are on https://example.invalid/hours'})]};
 const first=chooseNextStep(ws,{},'Do you do alterations?',{now:NOW,turn:1});
 assert.equal(first.message?.id,'m1');assert.match(first.reason,/^Next-step message: Test \(matched "Do you do alterations\?"\)$/);
 const conv={next_step_state:first.state};
 const again=chooseNextStep(ws,conv,'Do you do alterations?',{now:NOW,turn:5});
 assert.equal(again.message,null);assert.match(again.reason,/already sent/);
 const soon=chooseNextStep(ws,conv,'What are your opening hours?',{now:NOW,turn:3});
 assert.equal(soon.message,null);assert.match(soon.reason,/less than 3 visitor turns/);
 assert.equal(chooseNextStep(ws,conv,'What are your opening hours?',{now:NOW,turn:4}).message?.id,'m2');
});

test('after_repeats fires when matching messages reach the count, counted per conversation',()=>{
 const ws=tdr();
 const one=chooseNextStep(ws,{},'What wedding dress styles do you have?',{now:NOW,turn:1});
 assert.equal(one.message,null);assert.match(one.reason,/1 of 2 matching messages/);
 const two=chooseNextStep(ws,{next_step_state:one.state},'Which designers do you stock?',{now:NOW,turn:2});
 assert.equal(two.message?.name,'Dress enquiries');
 const three=chooseNextStep(ws,{next_step_state:two.state},'Do you have lace dresses?',{now:NOW,turn:3});
 assert.equal(three.message,null,'Not sent twice');
});

test('conversation_end: when the visitor is finishing, and only if no next-step message or booking has happened',()=>{
 const ws=tdr();
 const end=chooseNextStep(ws,{},'Thanks, that\'s all',{now:NOW,turn:4});
 assert.equal(end.message?.name,'Three next steps');
 assert.equal(chooseNextStep(ws,{},'Brilliant, thank you so much for your help!',{now:NOW,turn:4}).message?.name,'Three next steps','Any clear finishing message');
 assert.equal(chooseNextStep(ws,{},'Thanks! Do you do alterations?',{now:NOW,turn:4}).message?.name,'Alterations','A thank-you with a question is not finishing');
 const after=chooseNextStep(ws,{next_step_state:{sent:[{id:'tdr-alterations',version:1,turn:1,at:''}],matches:{}}},'Thanks, that\'s all',{now:NOW,turn:9});
 assert.equal(after.message,null,'Another next-step message was already sent');
 assert.equal(chooseNextStep(ws,{lead_id:'lead-1'},'Thanks, that\'s all',{now:NOW,turn:4}).message,null,'A request was already made');
});

test('date window in the workspace time zone; drafts only when trying the assistant; paused never',()=>{
 const ws=tdr();
 assert.equal(chooseNextStep(ws,{},'Are you open over Christmas?',{now:NOW,turn:1}).message?.name,'Christmas hours');
 assert.equal(chooseNextStep(ws,{},'Are you open over Christmas?',{now:Date.parse('2027-02-01T12:00:00Z'),turn:1}).message,null,'Outside its dates it is not sent');
 assert.equal(chooseNextStep(ws,{},'Are you open over Christmas?',{now:Date.parse('2027-01-07T00:30:00Z'),turn:1}).message,null,'Just after midnight on 7 January in London');
 assert.equal(chooseNextStep(ws,{},'Are you open over Christmas?',{now:Date.parse('2027-01-06T12:00:00Z'),turn:1}).message?.name,'Christmas hours','The end date is inclusive');
 const draft={next_step_messages:[msg({status:'draft'})]};
 assert.equal(chooseNextStep(draft,{},'Do you do alterations?',{now:NOW,turn:1}).message,null,'A draft is never sent to visitors');
 assert.equal(chooseNextStep(draft,{},'Do you do alterations?',{now:NOW,turn:1,includeDrafts:true}).message?.id,'m1','Drafts are used in Try assistant');
 assert.equal(chooseNextStep({next_step_messages:[msg({status:'paused'})]},{},'Do you do alterations?',{now:NOW,turn:1,includeDrafts:true}).message,null);
});

test('never while a form, booking or payment step is open, nor in a message where the visitor declined',()=>{
 const ws={next_step_messages:[msg()]};
 const blocked=chooseNextStep(ws,{},'Do you do alterations?',{now:NOW,turn:1,formOpen:true});
 assert.equal(blocked.message,null);assert.match(blocked.reason,/form, booking or payment step is open/);
 assert.equal(stepOpen({live_form:{status:'open'}}),true);assert.equal(stepOpen({commerce_active:true}),true);
 assert.equal(stepOpen({bd_state:'details_required',bd_handoff:'accepted'}),true);assert.equal(stepOpen({}),false);
 assert.equal(planNextStep({workspace:ws,conversation:{live_form:{status:'open'}},text:'Do you do alterations?',turn:1}).fires,false);
 const declined=chooseNextStep({next_step_messages:[msg({triggers:['No thanks, maybe later']})]},{},'No thanks, maybe later',{now:NOW,turn:1});
 assert.equal(declined.message,null);assert.match(declined.reason,/declined/);
 // The match is still counted, and a blocked send is not recorded as sent.
 const plan=planNextStep({workspace:ws,conversation:{},text:'Do you do alterations?',turn:1});
 assert.deepEqual(nextStepFields(plan,false).next_step_state?.sent,[]);
});

test('an answer-only assistant still sends next-step messages; pace never applies to it',()=>{
 const behaviour=normaliseAssistantBehaviour({goal:'answer_only'});
 assert.equal(helpfulFirst(behaviour),false);
 assert.equal(chooseNextStep({assistant_behaviour:behaviour,next_step_messages:[msg()]},{},'Do you do alterations?',{now:NOW,turn:1}).message?.id,'m1');
});

// --- Verbatim text and voice --------------------------------------------------------------------------------------

test('the message is carried byte for byte with its links; voice speaks the short version and never a web address',()=>{
 const ws=tdr();const choice:any=chooseNextStep(ws,{},'What happens at an appointment?',{now:NOW,turn:1});
 const payload=nextStepPayload(choice,'msg-1');
 const seed=TDR_NEXT_STEP_MESSAGES.find((m:any)=>m.id==='tdr-experience');
 assert.equal(Buffer.compare(Buffer.from(payload.text),Buffer.from(seed.message)),0);
 assert.deepEqual(payload.links,['https://www.thedressingroomsbridal.co.uk/the-experience','https://www.thedressingroomsbridal.co.uk/book-appointment']);
 assert.equal(payload.spoken,seed.spoken);
 assert.equal(nextStepTraceLine(choice),'Next-step message: The TDR experience (matched "What happens at an appointment?")');
 // No spoken version: the first sentence that can be spoken whole, then the on-screen line. Build six audit: a sentence
 // that would lose its address ("Visit to book.") is left out, not spoken with a hole in it.
 assert.equal(spokenNextStep({message:'Visit https://example.invalid/book to book.\nSee you soon!'}),'See you soon! '+ON_SCREEN_LINE);
 assert.equal(spokenNextStep({message:'Our guide is here: https://example.invalid/guide',spoken:'Our guide is at www.example.invalid, have a look.'}),ON_SCREEN_LINE);
 for(const m of TDR_NEXT_STEP_MESSAGES)assert.ok(!/https?:|www\./i.test(spokenNextStep({...m,spoken:''})),m.name);
 assert.equal(withoutUrls('Book here: https://example.invalid/book'),'Book here.');
 assert.deepEqual(voiceNextStepEvent('Hello there.').response.metadata,{engage:'forced',kind:'next_step'});
 assert.deepEqual(voiceNextStepEvent('Hello there.','msg-1').response.metadata,{engage:'forced',kind:'next_step',message_id:'msg-1'});
});

test('no address is ever spoken: web addresses, bare domains, emails and spelled-out addresses',()=>{
 const cases:[string,string][]=[
  ['Book your fitting at tdrbridal.co.uk/appointments today.','Book your fitting at today.'],
  ['Email us at hello@tdrbridal.co.uk for details.','Email us at for details.'],
  ['visit bit.ly/tdr','visit'],
  ['Go to tdrbridal dot co dot uk slash appointments now.','Go to now.'],
  ['See https://example.invalid/sale for the sale.','See for the sale.'],
  ['Or www.tdrbridal.co.uk.','Or.']];
 for(const [text,stripped] of cases){
  assert.equal(hasAddress(text),true,text);
  assert.equal(withoutUrls(text),stripped,text);
  // Spoken: a sentence that loses its address is dropped, never said with a hole in it.
  assert.equal(spokenNextStep({message:text}),ON_SCREEN_LINE,text);
  assert.equal(spokenNextStep({message:text+'\nWe hope to see you soon!'}),'We hope to see you soon! '+ON_SCREEN_LINE,text);
  assert.equal(spokenNextStep({message:'x',spoken:'Thank you. '+text}),'Thank you. '+ON_SCREEN_LINE,text);
  assert.ok(!hasAddress(spokenNextStep({message:text,spoken:text})));
 }
 for(const text of ['We are open 9.30 to 5.30, e.g. Saturdays.','Prices start at £1,200.','Hello, we stock sizes 6 to 30.','Thanks so much!'])assert.equal(hasAddress(text),false,text);
 assert.equal(spokenNextStep({message:'See https://example.invalid/sale for the sale.'}),ON_SCREEN_LINE,'"See for the sale." is never said');
 assert.equal(spokenNextStep({message:'Our range is here: https://example.invalid/range\nThanks!'}),'Our range is here. '+ON_SCREEN_LINE,'An address that ends a sentence after a colon leaves a whole sentence');
 // The console editor uses the same rule, so its hint and its error match what the server does.
 assert.equal(defaultSpoken('Book your fitting at tdrbridal.co.uk/appointments today.\nSee you soon!'),'See you soon! '+ON_SCREEN_LINE);
 for(const spoken of ['Book your fitting at tdrbridal.co.uk/appointments today.','Email us at hello@tdrbridal.co.uk for details.','visit bit.ly/tdr'])
  assert.match(validateNextStep({name:'N',triggers:['Hi'],message:'M',spoken,timing:'immediate'}).spoken||'',/leave out web addresses and email addresses/,spoken);
});

test('Live voice: what the voice model actually said is checked against the spoken version and recorded',async()=>{
 const {service,tables}=memoryService({Message:[{id:'m-ns',role:'agent',next_step:{id:'a',name:'A',version:1,trigger:'t'},turn_trace:{version:2,engine:'next_step',next_step:{id:'a',version:1}}},{id:'m-other',role:'agent'}]});
 const store=(name:string)=>service.entities[name];
 const done=(id:string,transcript:string,status='completed')=>({type:'response.done',response:{id:'r1',status,metadata:{engage:'forced',kind:'next_step',message_id:id},output:[{type:'message',content:[{type:'output_audio',transcript}]}]}});
 const expected=(id:string)=>id==='m-ns'?'Huge congratulations! I\'ve put the details on screen.':undefined;
 assert.deepEqual(await heardVoiceNextStep(done('m-ns','huge congratulations, I’ve put the details on screen'),{store,expected}),{messageId:'m-ns',spoken_match:true,heard:'huge congratulations, I’ve put the details on screen'});
 assert.equal(tables.Message[0].next_step.spoken_match,true);assert.equal(tables.Message[0].turn_trace.next_step.spoken_match,true);
 assert.equal(messageSourceLabel(tables.Message[0]),' · Next-step message');
 assert.equal((await heardVoiceNextStep(done('m-ns','Congratulations! Would you like to book an appointment?'),{store,expected}))?.spoken_match,false);
 assert.equal(tables.Message[0].next_step.spoken_match,false);assert.equal(tables.Message[0].next_step.id,'a','The rest of the record is kept');
 assert.equal(messageSourceLabel(tables.Message[0]),' · Next-step message, spoken differently');
 assert.equal((await heardVoiceNextStep(done('m-ns','Huge congratu','cancelled'),{store,expected}))?.spoken_match,false,'A reply cut off is not a match');
 assert.equal(await heardVoiceNextStep({type:'response.done',response:{metadata:{engage:'forced',kind:'opening'}}},{store,expected}),null);
 assert.equal(await heardVoiceNextStep(done('m-other','x'),{store,expected}),null,'Only a message this call asked the voice to say');
 // createVoiceNextStep sends the message id with the spoken line and checks the finished response itself.
 const {service:s2,tables:t2}=memoryService({Workspace:[{id:'ws-v2',owner_email:'o@example.invalid',...tdr()}],Conversation:[{id:'c-v2',workspace_id:'ws-v2',message_count:2,input_revision:0}],Message:[]});
 const sent:any[]=[];
 const nextStep=createVoiceNextStep({workspace:()=>t2.Workspace[0],conversation:{id:'c-v2'},store:(name:string)=>s2.entities[name],lock:async(_k,work)=>work(),service:s2,
  formOpen:()=>false,send:e=>sent.push(e),voiceState:()=>'listening',visitorAt:()=>1});
 const payload=await nextStep('We\'ve just got engaged!');
 assert.equal(sent[0].response.metadata.message_id,payload.messageId);
 await nextStep.heard(done(payload.messageId,payload.spoken));
 assert.equal(t2.Message.find((m:any)=>m.id===payload.messageId).next_step.spoken_match,true);
});

test('Live voice: a matching turn saves the message, speaks it once the reply has finished, and returns it for the screen',async()=>{
 const {service,tables}=memoryService({Workspace:[{id:'ws-v',owner_email:'o@example.invalid',...tdr(),id_:'x'}],Conversation:[{id:'c-v',workspace_id:'ws-v',message_count:2,input_revision:0}],Message:[]});
 const sent:any[]=[];let state='speaking';const heard=Date.now();
 const nextStep=createVoiceNextStep({workspace:()=>tables.Workspace[0],conversation:{id:'c-v'},store:(name:string)=>service.entities[name],lock:async(_k,work)=>work(),service,
  formOpen:()=>false,send:e=>sent.push(e),voiceState:()=>state,visitorAt:()=>heard});
 const payload=await nextStep('We\'ve just got engaged!');
 assert.equal(payload.name,'Newly engaged');
 const saved=tables.Message.find((m:any)=>m.id===payload.messageId);
 assert.equal(saved.content,TDR_NEXT_STEP_MESSAGES[1].message);assert.deepEqual(saved.next_step,{id:'tdr-newly-engaged',name:'Newly engaged',version:1,trigger:'We\'ve just got engaged'});
 assert.equal(sent.length,0,'Nothing is said while the reply is still playing');
 state='listening';await new Promise(r=>setTimeout(r,300));
 assert.equal(sent.length,1);assert.ok(!/https?:|www\./.test(JSON.stringify(sent[0])));assert.ok(JSON.stringify(sent[0]).includes('Huge congratulations'));
 assert.equal(tables.Conversation[0].message_count,3);
 assert.equal(await nextStep('Do you do alterations?'),null,'Within 3 visitor turns of the last one');
});

// --- Stop and safeguarding (audit finding 13) ----------------------------------------------------------------------

const BLOCKS:[string,any][]=[['a stop request',{visitor_control:{request:'stop'}}],['a safeguarding signal',{safeguarding:{category:'distress'}}],['a visitor who may be under 18',{safeguarding:{category:'minor'}}]];

test('finding 13: no next-step message is chosen after a stop, a safeguarding signal or the minor-visitor flag',()=>{
 const ws={next_step_messages:[msg()]};
 assert.equal(chooseNextStep(ws,{},'Do you do alterations?',{now:NOW,turn:1}).message?.id,'m1','Control: it fires without a flag');
 for(const [what,flags] of BLOCKS){
  assert.equal(blockedConversation(flags),true,what);
  const choice=chooseNextStep(ws,flags,'Do you do alterations?',{now:NOW,turn:1});
  assert.equal(choice.message,null,what);assert.match(choice.reason,/asked the assistant to stop, or a safeguarding signal/,what);
 }
});

test('finding 13: typed chat, converse, Live typed and Live voice send nothing after a stop, safeguarding or the minor flag',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;
 try{
  for(const [what,flags] of BLOCKS){
   for(const path of ['typed','converse','live_typed']){
    if(path==='live_typed'){process.env.OPENAI_API_KEY='test-key';useLiveTurn(async()=>({reply:'Yes, our in-house team does alterations.',calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}}));}
    else{delete process.env.OPENAI_API_KEY;useLiveTurn(null);}
    const ctx=await fixture({workspaceExtra:{next_step_messages:live(TDR_NEXT_STEP_MESSAGES)}});
    const inputMode=path==='converse'?'voice':'text';
    const first=await (await ctx.post(ctx.chat,{message:'Hello',inputMode})).json();
    Object.assign(ctx.tables.Conversation.find((c:any)=>c.id===first.conversationId),flags);
    const body=await (await ctx.post(ctx.chat,{message:'Do you do alterations?',inputMode,conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
    assert.equal(body.nextStep,undefined,path+', '+what);
    assert.ok(!ctx.tables.Message.some((m:any)=>m.next_step),path+', '+what+': nothing stored');
   }
   const {service,tables}=memoryService({Workspace:[{id:'ws-b',owner_email:'o@example.invalid',...tdr()}],Conversation:[{id:'c-b',workspace_id:'ws-b',message_count:2,input_revision:0,...flags}],Message:[]});
   const sent:any[]=[];
   const nextStep=createVoiceNextStep({workspace:()=>tables.Workspace[0],conversation:{id:'c-b'},store:(name:string)=>service.entities[name],lock:async(_k,work)=>work(),service,
    formOpen:()=>false,send:e=>sent.push(e),voiceState:()=>'listening',visitorAt:()=>Date.now()});
   assert.equal(await nextStep('Do you do alterations?'),null,'Live voice, '+what);
   await new Promise(r=>setTimeout(r,50));
   assert.equal(sent.length,0,'Live voice, '+what+': nothing spoken');assert.equal(tables.Message.length,0,'Live voice, '+what+': nothing stored');
  }
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// --- Any website ending (audit finding 14) and abbreviations ------------------------------------------------------

test('finding 14: an address with any ending is never spoken and cannot be saved as the spoken version',()=>{
 for(const text of ['Visit thedressingrooms.bridal for more.','Plan your trip at tdr.travel today.','Our offers are at tdr.beauty/offers.']){
  assert.equal(hasAddress(text),true,text);
  assert.ok(!/\.(bridal|travel|beauty)/.test(withoutAddresses(text)),text);
  assert.ok(!/\.(bridal|travel|beauty)/.test(spokenFor({message:text})),text);
  assert.match(validateNextStep({...msg(),spoken:text}).spoken||'',/leave out web addresses/,'Save refuses a spoken version with '+text);
  assert.equal(validateNextStep({...msg(),spoken:'Visit us in St. Albans, e.g. on a Saturday.'}).spoken,undefined,'Ordinary speech saves');
 }
});

test('finding 14: abbreviations and decimals are ordinary speech, not addresses, and do not split a sentence',()=>{
 for(const text of ['Bring shoes, e.g. heels or flats.','The fitting, i.e. the first one, takes an hour.','We are on St. Albans Road.','Open 9.30 a.m. to 5 p.m. daily.','Veils, belts, etc. are in store.','We open at 9.30.','Steaming costs £1.50 a minute.','Ask for Dr. Patel or Mrs. Khan.','Our studio is at No. 5 St.Albans Road.']){
  assert.equal(hasAddress(text),false,text);assert.equal(withoutAddresses(text),text,text);
 }
 assert.equal(spokenFor({message:'Find us on St. Albans Road. Book at thedressingrooms.bridal/book now.'}),'Find us on St. Albans Road. I\'ve put the details on screen.','The splitter keeps "St. Albans Road" in one sentence');
});

// --- Helpful first ------------------------------------------------------------------------------------------------

test('pace: an existing workspace with no saved pace keeps Book actively, its settings read back unchanged',async()=>{
 assert.equal('pace' in normaliseAssistantBehaviour({}),false,'No pace is added to settings that have none');
 assert.equal(normaliseAssistantBehaviour({pace:'book_actively'}).pace,'book_actively');
 assert.equal('pace' in normaliseAssistantBehaviour({pace:'rush'}),false);
 assert.equal(paceOf(undefined),'book_actively');
 assert.equal(paceOf(assistantBehaviour({assistant_behaviour:{goal:'qualify_and_book',tone:'warm'}})),'book_actively');
 const {service}=memoryService({BDConfigVersion:[{id:'c1',workspace_id:'ws-old',status:'published',version:3,goal:'qualify_and_book'}]});
 const old=await readAssistantBehaviour(service,{id:'ws-old'});
 assert.equal(paceOf(old),'book_actively');assert.equal('pace' in old,false);
 assert.equal(helpfulFirst(withPace({goal:'qualify_and_book'},{id:'ws-old'})),false);
 const gate=paceGate({behaviour:{pace:'book_actively',goal:'qualify_and_book'},conversation:{},turn:1,text:'Hello'});
 assert.deepEqual([gate.helpful,gate.questionAllowed,gate.offerAllowed],[false,true,true]);
});

test('speed: the instant path never waits for the history when no pace is saved (Book actively)',()=>{
 const follow={key:'need'};
 assert.equal(instantPaceCheck({follow,stepDue:false,behaviour:{goal:'qualify_and_book'}}),false,'No pace saved: no history read');
 assert.equal(instantPaceCheck({follow,stepDue:false,behaviour:{goal:'qualify_and_book',pace:'book_actively'}}),false);
 assert.equal(instantPaceCheck({follow,stepDue:false,behaviour:{goal:'qualify_and_book',pace:'helpful_first'}}),true);
 assert.equal(instantPaceCheck({follow,stepDue:true,behaviour:{goal:'qualify_and_book'}}),true,'A next-step message due this turn');
 assert.equal(instantPaceCheck({follow:null,stepDue:true,behaviour:{pace:'helpful_first'}}),false,'No follow-up question: nothing to check');
 const chat=readFileSync(new URL('../../server/functions/chatWithAgent/entry.ts',import.meta.url),'utf8');
 assert.ok(chat.includes('if(instantPaceCheck({follow,stepDue,behaviour})){'));assert.ok(!chat.includes("pace!=='book_actively'"));
 // The history is awaited inside the guarded block only: nothing between the instant reply and the guard waits for it.
 const block=chat.slice(chat.indexOf('if(instant?.answer){'),chat.indexOf('if(instantPaceCheck('));assert.ok(block.length>0&&!block.includes('await historyRead'));
});

test('pace: a new workspace starts on Helpful first, until the customer chooses a pace',async()=>{
 const created=newCustomer({business_name:'New Bridal',owner_email:'owner@example.invalid',website_url:'https://new.example.invalid',sector:'bridal'},'req-1','staff@example.invalid');
 assert.equal(created.assistant_pace,'helpful_first');
 assert.equal(created.assistant_behaviour,undefined,'The published settings are still read as before');
 const {service}=memoryService({BDConfigVersion:[{id:'c2',workspace_id:'ws-new',status:'published',version:1,goal:'qualify_and_book'}]});
 assert.equal(paceOf(await readAssistantBehaviour(service,{id:'ws-new',...created})),'helpful_first');
 assert.equal(paceOf(assistantBehaviour({...created,assistant_behaviour:{goal:'qualify_and_book'}})),'helpful_first');
 assert.equal(paceOf(assistantBehaviour({...created,assistant_behaviour:{goal:'qualify_and_book',pace:'book_actively'}})),'book_actively','The customer\'s choice wins');
 assert.equal(helpfulFirst(withPace({goal:'qualify_and_book'},created)),true);
 const workspace={...created,sector:'bridal'};
 assert.match(buildInstructions({workspace,channel:'text'}),new RegExp(HELPFUL_FIRST_RULE.slice(0,40).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
 assert.doesNotMatch(buildInstructions({workspace:{sector:'bridal'},channel:'text'}),new RegExp(HELPFUL_FIRST_RULE.slice(0,40).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')),'An existing workspace is not given the Helpful first rule');
});

test('Helpful first rule 1: no qualifying question until buying intent or three questions',()=>{
 const behaviour={pace:'helpful_first',goal:'qualify_and_book'};
 assert.equal(paceGate({behaviour,conversation:{},turn:1,text:'Do you have lace dresses?'}).questionAllowed,false);
 assert.equal(paceGate({behaviour,conversation:{},turn:2,visitorTexts:['Do you have lace dresses?'],text:'Which designers do you stock?'}).questionAllowed,false);
 assert.equal(paceGate({behaviour,conversation:{},turn:3,visitorTexts:['Do you have lace dresses?','Which designers do you stock?'],text:'Do you do alterations?'}).questionAllowed,true,'Three questions');
 for(const text of ['How much are your dresses?','Can I book an appointment?','I\'d love to come in and try some on','Are you free on Saturday?'])
  assert.equal(paceGate({behaviour,conversation:{},turn:1,text}).questionAllowed,true,text);
 assert.equal(buyingIntent('What styles do you have?'),false);
 assert.equal(paceGate({behaviour,conversation:{pace_intent:true},turn:1,text:'And veils?'}).questionAllowed,true,'Intent shown earlier is remembered');
});

test('Helpful first rules 2 to 5: one question every 3 turns, one offer, none after a decline, booking always served',()=>{
 const behaviour={pace:'helpful_first',goal:'qualify_and_book'};
 assert.equal(paceGate({behaviour,conversation:{pace_intent:true,pace_question_turn:4},turn:6,text:'OK'}).questionAllowed,false,'Rule 2');
 assert.equal(paceGate({behaviour,conversation:{pace_intent:true,pace_question_turn:4},turn:7,text:'OK'}).questionAllowed,true);
 assert.equal(paceGate({behaviour,conversation:{pace_intent:true,pace_offers:1},turn:9,text:'OK'}).offerAllowed,false,'Rule 3');
 assert.equal(paceGate({behaviour,conversation:{pace_intent:true,bd_handoff:'declined'},turn:9,text:'OK'}).offerAllowed,false,'Rule 4');
 const booking=paceGate({behaviour,conversation:{pace_offers:1,bd_handoff:'offered'},turn:1,text:'Can I book?',asksToBook:true});
 assert.deepEqual([booking.questionAllowed,booking.offerAllowed],[true,true],'Rule 5');
 assert.deepEqual(pacePatch({behaviour,conversation:{pace_offers:1},turn:5,asked:true,offer:true,intent:true}),{pace_question_turn:5,pace_offers:2,pace_intent:true});
 assert.deepEqual(pacePatch({behaviour:{pace:'book_actively'},conversation:{},turn:5,asked:true,offer:true,intent:true}),{},'Book actively records nothing new');
 const trimmed=withoutPacedQuestion('Yes, we stock lace gowns. When is your wedding?',{isQualifying:()=>true});
 assert.deepEqual(trimmed,{text:'Yes, we stock lace gowns.',removed:true});
 assert.equal(withoutPacedQuestion('Would you like to know more?',{isQualifying:()=>true}).removed,false,'Nothing left: kept');
});

test('rule 6: Live is told to help first only under Helpful first; Book actively instructions are unchanged',()=>{
 const workspace={business_name:'Synthetic Bridal'};
 const book=buildInstructions({workspace,behaviour:{pace:'book_actively',goal:'qualify_and_book'},channel:'text'});
 const helpful=buildInstructions({workspace,behaviour:{pace:'helpful_first',goal:'qualify_and_book'},channel:'text'});
 assert.ok(helpful.includes(HELPFUL_FIRST_RULE));assert.ok(!book.includes(HELPFUL_FIRST_RULE));
 assert.ok(book.includes('move the conversation towards the visitor\'s goal'));assert.ok(!helpful.includes('move the conversation towards the visitor\'s goal'));
 assert.ok(!/offer an appointment to try it|Then offer to have the team follow it up/.test(helpful));
});

test('a turn that sends a next-step message asks no question and makes no offer; Book actively without one is unchanged',()=>{
 const base={conversation:{},engagement:null,graph:null,state:{},position:null,text:'Do you do alterations?'};
 const plain=liveTurnPlan(base as any);
 const stepped=liveTurnPlan({...base,pace:{questionAllowed:true,offerAllowed:true,nextStep:true}} as any);
 assert.equal(stepped.paced,true);assert.deepEqual(stepped.askNext,[]);assert.match(stepped.instructions,/next-step message is shown straight after your reply/);
 assert.equal(plain.paced,false);assert.doesNotMatch(plain.instructions,/next-step/);
});

// --- Helpful first follow-up questions (build 6.1) -----------------------------------------------------------------
// Defect: Helpful first only answered and never asked a question of its own. It must answer, then ask one relevant
// follow-up chosen for the situation, the visitor's feelings and the business's sector, and still offer a booking when
// the moment is right. Book actively must not change.

// 2026.12.16v0.68 (6.1.1): this test asserted the 6.1 wording ("end most replies with one short, relevant question of your
// own"), which the product owner replaced after TDR testing: the assistant asked too many questions and held back what
// the visitor asked for. The test was wrong after that decision, so it now asserts the 6.1.1 rule: do what was asked
// first, at most one question and only when it helps, with the stop rules; sector topics are kept.
test('6.1.1 Helpful first: do what was asked first, at most one question and only when it helps, in text and voice',()=>{
 assert.match(HELPFUL_FIRST_RULE,/do what the visitor asks first\. When they ask for links, pages, photos, products, prices or booking, call the lookup, card or booking tool and give it in this reply; never hold it back for a question/);
 assert.match(HELPFUL_FIRST_RULE,/Ask at most one short question in a reply, only when it helps their next step/);
 assert.match(HELPFUL_FIRST_RULE,/never when they asked for something specific, ignored or declined your last question, or are wrapping up, and never ask what they have already told you/);
 assert.match(HELPFUL_FIRST_RULE,/When they ask to book, call booking_options straight away/,'Booking is still served at once');
 assert.doesNotMatch(HELPFUL_FIRST_RULE,/end most replies|keep it a conversation/,'No longer told to end every reply on a question');
 assert.ok(!/—/.test(HELPFUL_FIRST_RULE+HELPFUL_FOLLOW_UP_LINE+HELPFUL_NO_QUESTION_LINE+followUpTopics('bridal')),'No em dashes');
 assert.ok(HELPFUL_FIRST_RULE.length<800,'Short: no noticeable latency ('+HELPFUL_FIRST_RULE.length+' chars)');
 const behaviour={pace:'helpful_first',goal:'qualify_and_book'};
 for(const channel of ['text','voice'] as const){
  const bridal=buildInstructions({workspace:{business_name:'Synthetic Bridal',sector:'bridal'},behaviour,channel,approved:[{question:'Q?',answer:'A.'}]});
  assert.ok(bridal.includes(HELPFUL_FIRST_RULE),channel);
  assert.match(bridal,/Good topics here: the wedding date or season, the dress styles they love, how the dress search is going/,channel);
  assert.ok(bridal.includes(APPROVED_ANSWER_RETURN_HELPFUL)&&/then ask a question only if THIS TURN allows one/.test(APPROVED_ANSWER_RETURN_HELPFUL),channel);
  assert.match(bridal,/Ask at most one question at a time, and only when it helps the visitor with what they asked\./,channel);
  const hotel=buildInstructions({workspace:{business_name:'Synthetic Hotel',sector:'hospitality'},behaviour,channel});
  assert.match(hotel,/Good topics here: the occasion, the date, how many people/,channel);assert.doesNotMatch(hotel,/wedding date or season/,channel);
 }
 assert.match(followUpTopics('healthcare'),/never a clinical question/);
});

test('6.1 Book actively and workspaces with no pace: Live instructions and turn plan are byte for byte as in build six',()=>{
 const hash=(text:string)=>createHash('sha256').update(text).digest('hex').slice(0,16);
 const workspace={business_name:'Synthetic Bridal',sector:'bridal'};
 // Frozen from the released build six (beaefd6) before this change.
 // 2026.12.16v0.68: re-frozen because the product owner's can't-help fallback (CAN'T HELP, booking_options reason
 // cant_help) applies on every pace: the FACTS line now points to it and the rule is added. Nothing else differs; the
 // turn plan hashes below are unchanged.
 const frozen:Record<string,string>={text:'5845b86dcb7d0c4c',voice:'5a25b084bcedcf39'};
 for(const behaviour of [{pace:'book_actively',goal:'qualify_and_book'},{goal:'qualify_and_book'}])for(const channel of ['text','voice'] as const){
  const text=buildInstructions({workspace,behaviour,channel,approved:[{question:'Q?',answer:'A.'}]});
  assert.equal(hash(text),frozen[channel],JSON.stringify(behaviour)+' '+channel);
  assert.ok(text.includes(APPROVED_ANSWER_RETURN)&&!text.includes('HELPFUL FIRST')&&!text.includes('Good topics here'));
  assert.ok(text.includes(cantHelpRule())&&!text.includes('say you will check with the team'),'The can\'t-help fallback replaces "check with the team"');
 }
 const base={conversation:{},engagement:null,graph:null,state:{},position:null,text:'Do you do alterations?'};
 assert.equal(hash(liveTurnPlan(base as any).instructions),'c10c494fb0f6f1e5');
 assert.equal(hash(liveTurnPlan({...base,pace:{questionAllowed:true,offerAllowed:true,nextStep:true}} as any).instructions),'0afb6072b5504f64');
});

test('6.1 Helpful first turn plan: a held turn asks for a follow-up of its own; next-step and answer-only turns still ask nothing',()=>{
 const base={conversation:{},engagement:null,graph:null,state:{},position:null,text:'Do you have lace dresses?'};
 const held=liveTurnPlan({...base,pace:{questionAllowed:false,offerAllowed:false,nextStep:false}} as any);
 assert.ok(held.instructions.includes(HELPFUL_FOLLOW_UP_LINE));
 assert.doesNotMatch(held.instructions,/Do not ask a qualifying question this turn/);
 assert.match(held.instructions,/Do not offer a booking, appointment or callback this turn unless the visitor asks/,'The offer is still held');
 assert.match(HELPFUL_FOLLOW_UP_LINE,/not a booking offer, not contact details/);
 const allowed=liveTurnPlan({...base,pace:{questionAllowed:true,offerAllowed:true,nextStep:false}} as any);
 assert.ok(allowed.instructions.includes(HELPFUL_FOLLOW_UP_LINE));assert.doesNotMatch(allowed.instructions,/Do not offer a booking/);
 const step=liveTurnPlan({...base,pace:{questionAllowed:false,offerAllowed:false,nextStep:true}} as any);
 assert.ok(!step.instructions.includes(HELPFUL_FOLLOW_UP_LINE));assert.match(step.instructions,/Do not ask a qualifying question this turn/);
 const only=liveTurnPlan({...base,text:'I only want to know the answer, I am just browsing',pace:{questionAllowed:false,offerAllowed:false,nextStep:false}} as any);
 assert.ok(!only.instructions.includes(HELPFUL_FOLLOW_UP_LINE),'A visitor who only wants answers is not asked');
});

test('6.1 Helpful first instant follow-up: kept as a conversational question, offers and repeats still held; Book actively unchanged',()=>{
 const early=paceGate({behaviour:{pace:'helpful_first',goal:'qualify_and_book'},conversation:{},turn:1,text:'Do you have lace dresses?'});
 assert.equal(early.questionAllowed,false);
 assert.equal(followUpHeld({key:'wedding_date',wording:'When is the big day?',repeat:false},early),false,'Asked');
 assert.equal(followUpHeld({key:'wedding_date',wording:'When is the big day?',repeat:true},early),true,'Not re-asked before interest');
 assert.equal(followUpHeld({key:'handoff_interest',wording:'Would you like me to arrange a consultation?',repeat:false},early),true,'No offer yet');
 assert.equal(followUpHeld({key:'x',wording:'Would you like to book a fitting?',repeat:false},early),true,'An offer by its words');
 const book=paceGate({behaviour:{pace:'book_actively',goal:'qualify_and_book'},conversation:{},turn:1,text:'Hi'});
 assert.equal(followUpHeld({key:'handoff_interest',wording:'Would you like to book?',repeat:true},book),false);
 const chat=readFileSync(new URL('../../server/functions/chatWithAgent/entry.ts',import.meta.url),'utf8');
 assert.ok(chat.includes('if(stepDue||followUpHeld(follow,paced))follow=null;'));
});

test('6.1 Helpful first: a conversational question does not delay the booking offer once the visitor shows interest',()=>{
 const behaviour={pace:'helpful_first',goal:'qualify_and_book'};
 assert.deepEqual(pacePatch({behaviour,conversation:{},turn:1,asked:true,offer:false,intent:false,paced:false}),{},'Conversational: not counted');
 assert.deepEqual(pacePatch({behaviour,conversation:{},turn:2,asked:true,offer:false,intent:true,paced:true}),{pace_question_turn:2,pace_intent:true});
 // Live voice cannot tell: only a question after interest, outside the current window, is counted.
 assert.deepEqual(pacePatch({behaviour,conversation:{},turn:1,asked:true,offer:false,intent:false}),{});
 assert.deepEqual(pacePatch({behaviour,conversation:{pace_intent:true,pace_question_turn:2},turn:3,asked:true,offer:false}),{});
 assert.deepEqual(pacePatch({behaviour,conversation:{pace_intent:true,pace_question_turn:2},turn:5,asked:true,offer:false}),{pace_question_turn:5});
 // Questions every turn before interest leave the offer free the moment interest is shown.
 assert.equal(paceGate({behaviour,conversation:{},turn:4,visitorTexts:['Hi','Do you have lace?','Lovely'],text:'How much are they?'}).offerAllowed,true);
});

test('6.1.1 an offer is recognised by offer wording only; visit, come in, pop in and in touch in a question are kept',()=>{
 const never={isQualifying:()=>false};
 for(const question of ['Have you had a chance to visit any other boutiques?','Will anyone come in with you on the day?','Is anyone helping you pop in and out of the shops?','Are you keeping in touch with a stylist already?','Have you been to any bridal fairs?','Did you come in with anyone last time?'])
  assert.equal(withoutPacedQuestion('We have lots of lace styles. '+question,never).removed,false,question);
 for(const offer of ['Would you like to book an appointment?','Shall I arrange a time for you to try them?','Would a consultation help?','Would you like a call back from the team?','Shall I arrange that for you?'])
  assert.equal(withoutPacedQuestion('We have lots of lace styles. '+offer,never).removed,true,offer);
 // v0.9.2 (audit): an invitation to visit is still an offer.
 for(const offer of ['Would you like to come in and try some dresses on?','Would you like to pop in for a fitting?','Would you like to visit us this Saturday?','Shall I arrange for you to visit the boutique?','Shall I find you a time?','Shall I reserve a slot for you?','Would you like a member of the team to call you?','Would you like me to check availability for you?','Do you want to drop by the shop?','Would you like us to give you a ring?','Shall I pencil you in?'])
  assert.equal(withoutPacedQuestion('We have lots of lace styles. '+offer,never).removed,true,offer);
 const early=paceGate({behaviour:{pace:'helpful_first',goal:'qualify_and_book'},conversation:{},turn:1,text:'Hi'});
 assert.equal(followUpHeld({key:'stage',wording:'Have you visited any other shops yet?',repeat:false},early),false);
});

test('6.1 Live typed under Helpful first keeps its own follow-up question and still removes an early booking offer',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;
 try{
  process.env.OPENAI_API_KEY='test-key';
  for(const [reply,expected] of [
   ['Yes, we stock lace gowns in several styles. When is your wedding date?','Yes, we stock lace gowns in several styles. When is your wedding date?'],
   ['Yes, we stock lace gowns in several styles. Would you like to book an appointment to try them?','Yes, we stock lace gowns in several styles.'],
   // 6.1.1 (audit): "visit" in a conversational question is not an offer.
   ['Yes, we stock lace gowns in several styles. Have you had a chance to visit any other boutiques yet?','Yes, we stock lace gowns in several styles. Have you had a chance to visit any other boutiques yet?']]){
   const seen:string[]=[];
   useLiveTurn(async(args:any)=>{seen.push(String(args.instructions||''));return {reply,calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
   const ctx=await fixture({workspaceExtra:{assistant_pace:'helpful_first',sector:'bridal'}});
   // 2026.12.16v0.74 (release audit): "Do you have ..." is now a specific request, so this non-specific message is reworded.
   const body=await (await ctx.post(ctx.chat,{message:'I am looking for a lace dress.',inputMode:'text'})).json();
   assert.equal(body.answer,expected,reply);
   assert.ok(seen.some(text=>text.includes(HELPFUL_FIRST_RULE)&&text.includes(HELPFUL_FOLLOW_UP_LINE)),'Live was told to ask a follow-up');
  }
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// --- Link clicks --------------------------------------------------------------------------------------------------

test('a link click is recorded only for a link in a next-step message sent in this conversation',async()=>{
 const {service,tables}=memoryService({Conversation:[{id:'c1',workspace_id:'w',next_step_state:{sent:[{id:'tdr-alterations',version:1,turn:1,at:''}],matches:{}}}],
  Message:[{id:'m-step',conversation_id:'c1',role:'agent',content:TDR_NEXT_STEP_MESSAGES[2].message,next_step:{id:'tdr-alterations',name:'Alterations',version:1,trigger:'x'}}]});
 const conversation=tables.Conversation[0];
 const url='https://www.thedressingroomsbridal.co.uk/alterations';
 assert.equal((await recordNextStepClick(service,conversation,{nextStepId:'tdr-alterations',messageId:'m-step',url:'https://evil.invalid/'})).status,409);
 assert.equal((await recordNextStepClick(service,conversation,{nextStepId:'tdr-experience',messageId:'m-step',url})).status,409);
 const ok=await recordNextStepClick(service,conversation,{nextStepId:'tdr-alterations',messageId:'m-step',url},'2026-12-15T10:00:00.000Z');
 assert.equal(ok.status,200);
 assert.deepEqual(tables.Conversation[0].next_step_clicks,[{id:'tdr-alterations',version:1,url,at:'2026-12-15T10:00:00.000Z'}]);
 assert.equal(tables.Conversation[0].next_step_link_clicked_at,'2026-12-15T10:00:00.000Z');
 const memory=readFileSync(new URL('../../server/shared/detent-memory.ts',import.meta.url),'utf8');
 assert.match(memory,/const converted=[^\n]*next_step_link_clicked_at/,'Detent Memory counts it as a positive outcome');
});

// --- Saving, versions and the API ---------------------------------------------------------------------------------

test('saving: new and edited messages save as draft with a new version; rollback restores a snapshot as a new draft',()=>{
 const at={actor:'owner@example.invalid',now:'2026-12-15T10:00:00.000Z'};
 const first=saveNextStepMessage([],{name:'Hours',triggers:['When are you open?'],message:'Mon to Sat.',status:'live'},at);
 assert.equal(first.saved.status,'draft');assert.equal(first.saved.version,1);
 const published=setStatus(first.list,[first.saved.id],'live',at);
 const edited=saveNextStepMessage(published,{...published[0],message:'Mon to Fri.'},{...at,now:'2026-12-15T11:00:00.000Z'});
 assert.deepEqual([edited.saved.version,edited.saved.status,edited.saved.history.length],[2,'draft',1]);
 const back=rollbackNextStep(edited.list,first.saved.id,1,at)!;
 assert.deepEqual([back.saved.version,back.saved.message,back.saved.status],[3,'Mon to Sat.','draft']);
 const long=normaliseNextStepMessage({triggers:Array.from({length:40},(_,i)=>'Question number '+i),message:'x'.repeat(2000),name:'n'.repeat(100),spoken:'s'.repeat(500)});
 assert.deepEqual([long.triggers.length,long.message.length,long.name.length,long.spoken.length],[30,1500,80,400]);
});

test('manageNextStepMessages: list, save, publish, test, set pace; owner access only',async()=>{
 const {service,tables}=memoryService({Workspace:[{id:'ws-api',owner_email:'owner@example.invalid',status:'active',assistant_behaviour:normaliseAssistantBehaviour({goal:'qualify_and_book',opening:'Hello'})}],StaffAuditEvent:[]});
 let user:any={email:'owner@example.invalid',role:'user'};
 const {default:handler}=await loadSource('server/functions/manageNextStepMessages/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/access.ts':{authorizeWorkspace:async(_c:any,u:any,id:string)=>u.email==='owner@example.invalid'||u.role==='admin'?{workspace:structuredClone(tables.Workspace.find((w:any)=>w.id===id))}:{error:'You do not have access to this.',status:403}}});
 const call=async(body:any)=>{const res=await handler(new Request('https://api.example.invalid/x',{method:'POST',body:JSON.stringify({workspaceId:'ws-api',...body})}));return {status:res.status,data:await res.json()};};
 assert.deepEqual((await call({action:'list'})).data,{messages:[],pace:'book_actively'},'An existing workspace with no pace saved is on Book actively');
 assert.equal((await call({action:'set_pace',pace:'helpful_first'})).data.pace,'helpful_first');
 assert.equal((await call({action:'list'})).data.pace,'helpful_first');
 const saved=await call({action:'save',message:{name:'Alterations',triggers:['Do you do alterations?'],timing:'immediate',message:'See https://example.invalid/alterations',status:'live'}});
 assert.equal(saved.data.message.status,'draft');assert.deepEqual(saved.data.clashes,[]);
 const id=saved.data.message.id;
 const clash=await call({action:'save',message:{name:'Fittings',triggers:['do you do alterations'],message:'Fittings info'}});
 assert.equal(clash.data.clashes.length,1,'A clash is reported on save');
 const tried=await call({action:'test',text:'Do you offer alterations?'});
 assert.equal(tried.data.match.id,id);assert.equal(tried.data.match.would_fire,true,'Drafts are tried');
 assert.equal((await call({action:'publish',id})).data.message.status,'live');
 assert.equal((await call({action:'bulk_status',ids:[id],status:'paused'})).data.messages.find((m:any)=>m.id===id).status,'paused');
 assert.equal((await call({action:'set_pace',pace:'book_actively'})).data.pace,'book_actively');
 assert.equal(tables.Workspace[0].assistant_behaviour.opening,'Hello','Only the pace changes');
 assert.equal((await call({action:'set_pace',pace:'fast'})).status,400);
 // Build six audit: save refuses an over-long field or a spoken address instead of cutting it short.
 const base={name:'Valid',triggers:['Do you sell veils?'],message:'Yes.',timing:'immediate'};
 const refused:[any,RegExp][]=[
  [{...base,message:'x'.repeat(1501)},/message to 1,500 characters/],
  [{...base,spoken:'y'.repeat(401)},/spoken version to 400 characters/],
  [{...base,name:'n'.repeat(81)},/name to 80 characters/],
  [{...base,triggers:['t'.repeat(301)]},/each trigger to 300 characters/],
  [{...base,spoken:'Book your fitting at tdrbridal.co.uk/appointments today.'},/leave out web addresses and email addresses/],
  [{...base,spoken:'Email us at hello@tdrbridal.co.uk for details.'},/leave out web addresses and email addresses/],
  [{...base,spoken:'visit bit.ly/tdr'},/leave out web addresses and email addresses/]];
 const before=JSON.stringify(tables.Workspace[0].next_step_messages||[]);
 for(const [message,error] of refused){const res=await call({action:'save',message});assert.equal(res.status,400);assert.match(res.data.error,error);}
 assert.equal(JSON.stringify(tables.Workspace[0].next_step_messages||[]),before,'Nothing is saved');
 const atLimits=await call({action:'save',message:{...base,message:'x'.repeat(1500),spoken:'y'.repeat(400)}});
 assert.equal(atLimits.status,200,'At the limits is fine');await call({action:'delete',ids:[atLimits.data.message.id]});
 assert.equal((await call({action:'delete',ids:[id]})).data.messages.length,1);
 const report=await call({action:'report',days:7});assert.deepEqual(report.data.per_message.map((m:any)=>m.fired),[0]);
 const coverage=await call({action:'coverage'});assert.ok(Array.isArray(coverage.data.per_message)&&Array.isArray(coverage.data.unmatched_sample));
 user={email:'someone@example.invalid',role:'user'};
 assert.equal((await call({action:'list'})).status,403);
});

// --- End to end: the bridal conversation through the real chat handler ---------------------------------------------

test('end to end: a bridal conversation gets each TDR message at the right moment, after the answer',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  // Christmas hours with dates around today (inside) and in the past (outside), so this test does not depend on the date.
  const messages=(christmas:any)=>live(TDR_NEXT_STEP_MESSAGES).map(m=>m.id==='tdr-christmas-hours'?{...m,...christmas}:m);
  const run=async(texts:string[],christmas:any={active_from:day(-1),active_to:day(1)})=>{
   const ctx=await fixture({workspaceExtra:{display_timezone:'Europe/London',next_step_messages:messages(christmas),assistant_behaviour:normaliseAssistantBehaviour({goal:'qualify_and_book',pace:'helpful_first'})}});
   const out:any[]=[];let ids:any={};
   for(const message of texts){const body=await (await ctx.post(ctx.chat,{message,...ids})).json();ids={conversationId:body.conversationId,sessionToken:body.sessionToken};out.push(body);}
   return {out,ctx};
  };
  const names=(out:any[])=>out.map(b=>b.nextStep?.name||null);
  const dress=await run(['What wedding dress styles do you have?','Which designers do you stock?','Do you have A-line dresses?']);
  assert.deepEqual(names(dress.out),[null,'Dress enquiries',null],'Dress enquiries after the second dress question, once');
  const second=dress.out[1];
  assert.ok(second.answer&&second.answer!==second.nextStep.text,'The question is answered first');
  const stored=dress.ctx.tables.Message.filter((m:any)=>m.conversation_id===second.conversationId&&m.role==='agent');
  const step=stored.find((m:any)=>m.next_step);
  assert.equal(step.content,TDR_NEXT_STEP_MESSAGES[0].message,'Stored word for word');
  assert.ok(Date.parse(step.created_date)>=Date.parse(stored.find((m:any)=>m.id===second.messageId)?.created_date||0),'Stored after the answer');
  assert.deepEqual((await run(['We\'ve just got engaged!'])).out.map(b=>b.nextStep?.name),['Newly engaged']);
  assert.deepEqual((await run(['Do you do alterations?'])).out.map(b=>b.nextStep?.name),['Alterations']);
  assert.deepEqual((await run(['What happens at an appointment?'])).out.map(b=>b.nextStep?.name),['The TDR experience']);
  assert.deepEqual(names((await run(['Do you sell veils?','Thanks, that\'s all'])).out),[null,'Three next steps']);
  assert.deepEqual((await run(['Are you open over Christmas?'])).out.map(b=>b.nextStep?.name),['Christmas hours']);
  const outside=await run(['Are you open over Christmas?'],{active_from:day(-30),active_to:day(-20)});
  assert.equal(outside.out[0].nextStep,undefined,'Outside its dates the question is answered normally');assert.ok(outside.out[0].answer);
 }finally{if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

test('Live typed: the next-step message follows Live\'s answer, Live is told not to ask or offer, and a trailing question is held back',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{
  const seen:any[]=[];
  useLiveTurn(async(args:any)=>{seen.push(args.instructions);return {reply:'Yes, our in-house team does alterations. When is your wedding?',calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
  const ctx=await fixture({workspaceExtra:{next_step_messages:live(TDR_NEXT_STEP_MESSAGES),assistant_behaviour:normaliseAssistantBehaviour({goal:'qualify_and_book',pace:'helpful_first'})}});
  const body=await (await ctx.post(ctx.chat,{message:'Do you do alterations?'})).json();
  assert.equal(body.nextStep?.name,'Alterations');assert.equal(body.nextStep.text,TDR_NEXT_STEP_MESSAGES[2].message);
  assert.equal(body.answer,'Yes, our in-house team does alterations.','No qualifying question in the turn a next-step message is sent');
  assert.match(seen[0],/next-step message is shown straight after your reply/);
  const conversation=ctx.tables.Conversation.find((c:any)=>c.id===body.conversationId);
  assert.equal(conversation.next_step_state.sent[0].id,'tdr-alterations');
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// --- Visitors never see knowledge sources -------------------------------------------------------------------------

test('no visitor response names a knowledge source; the stored message keeps them for the console',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  const ctx=await fixture();
  const released:any[]=[];
  const handlerResponse=await ctx.post(ctx.chat,{message:'Do you install garden offices?'},{onAnswerReady:(e:any)=>released.push(e)});
  assert.ok(released.length>0,'The checked answer is released early');
  for(const e of released){assert.ok(!('sources' in e),'An early or streamed answer carries no sources');assert.ok(!JSON.stringify(earlyAnswerPayload(e)).includes('"sources"'));}
  const raw=await handlerResponse.clone().json();
  const sent=await (await visitorSafeResponse(handlerResponse)).json();
  const text=JSON.stringify(sent);
  for(const key of ['"sources"','"source_title"','"chunk_id"','"evidence"','"excerpt_id"','Services'])assert.ok(!text.includes(key),key+' must not reach the visitor');
  assert.equal(sent.answer,raw.answer,'The answer itself is unchanged');
  const stored=ctx.tables.Message.find((m:any)=>m.id===raw.messageId);
  assert.ok(Array.isArray(stored.sources)&&stored.sources.length>0,'The stored assistant message keeps its sources');
  // The resumed transcript a visitor sees carries no sources either.
  const resumed=await (await ctx.post(ctx.resume,{conversationId:raw.conversationId,sessionToken:raw.sessionToken})).json();
  assert.ok(!JSON.stringify(resumed).includes('"sources"'));
 }finally{if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

test('no streamed or early answer is handed sources by any chat path (chatWithAgent, Live typed, converse, Live voice)',()=>{
 for(const file of ['server/functions/chatWithAgent/entry.ts','server/shared/live-chat.ts','server/functions/converseWithAgent/entry.ts','server/runtime/live-voice.ts','server/shared/early-answer.ts']){
  const text=readFileSync(new URL('../../'+file,import.meta.url),'utf8');
  for(const line of text.split('\n').filter(l=>/onAnswerReady\(\{/.test(l)))assert.ok(!/sources:/.test(line.slice(line.indexOf('onAnswerReady('))),file+': '+line.trim().slice(0,120));
 }
 assert.ok(!JSON.stringify(earlyAnswerPayload({text:'A',answer:'A',turn:'t',conversationId:'c',sessionToken:'s',sources:['Price list.pdf']} as any)).includes('Price list'));
});

test('visitorSafe cleans nested results and pushed lines, and keeps sources only inside the owner\'s Test trace',async()=>{
 const cleaned=visitorSafe({answer:'Yes.',sources:['Brochure.pdf'],testTrace:{engine:'live'},turns:[{reply:{answer:'Hi',sources:['Price list'],evidence:[{chunk_id:'c1'}],cards:[{title:'Aurora',source_id:'s1'}]}}]});
 assert.deepEqual(cleaned,{answer:'Yes.',testTrace:{engine:'live',sources:['Brochure.pdf']},turns:[{reply:{answer:'Hi',cards:[{title:'Aurora'}]}}]});
 const lines=new Response(JSON.stringify({answer:'A',partial:true,sources:['x']})+'\n'+JSON.stringify({final:true,body:{answer:'A',sources:['x']}})+'\n',{headers:{'content-type':'application/x-ndjson; charset=utf-8'}});
 const out=await (await visitorSafeResponse(lines)).text();
 assert.equal(out,JSON.stringify({answer:'A',partial:true})+'\n'+JSON.stringify({final:true,body:{answer:'A'}})+'\n');
 const app=readFileSync(new URL('../../server/app.ts',import.meta.url),'utf8');
 assert.match(app,/VISITOR_FUNCTIONS\.includes\(name\)\?async\(request:Request\)=>\{const staff=await consoleRequest\(request\);const response=await work\(request\);return staff\?response:visitorSafeResponse\(response\);\}:work/,'Every visitor-facing function response is cleaned at the HTTP boundary');
 // A visitor names the assistant by embed key; only a signed-in console call by workspaceId (a lead's detail) keeps its sources.
 const req=(body:any)=>new Request('http://x/',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.equal(await consoleRequest(req({key:'k',message:'hi'})),false);
 assert.equal(await consoleRequest(req({key:'k',workspaceId:'w'})),false);
 assert.equal(await consoleRequest(req({workspaceId:'w',action:'detail'})),true);
 assert.equal(await consoleRequest(new Request('http://x/',{method:'POST',body:'x'})),false);
 const {VISITOR_FUNCTIONS}=await import('../../server/shared/kill-switch.ts');
 for(const name of ['chatWithAgent','converseWithAgent','manageLiveVoice','resumeConversation'])assert.ok(VISITOR_FUNCTIONS.includes(name),name);
});

// --- QA F2: a knowledge source's title never reaches a visitor through the "go back to" offer ----------------------

const SENTINEL='QA-Sentinel alterations price list.pdf',HOURS='Opening hours and appointments';
const leaks=(text:any)=>/QA-Sentinel|price list\.pdf|\.pdf\b|Opening hours and appointments/i.test(String(text||''));

test('QA F2: topic offers and Live topic lists use the visitor\'s words, never a source title (typed, converse, Live typed and Live voice)',()=>withNonGuidedOrigin(async()=>{
 const said=['Do you do alterations?','How much do alterations cost?','What happens at an appointment?'];
 const sourcesFor=(text:string)=>/appointment/i.test(text)?[HOURS]:[SENTINEL];
 // The shared rules every path uses (settleThreads for typed chat and converse, voiceThreadsTurn and threadsInstructions
 // for Live voice, threadsInstructions for Live typed).
 for(const channel of ['text','voice'] as const){
  let threads:any=emptyThreads();let offer='';
  for(const text of said){const r=settleThreads({threads,text,sources:sourcesFor(text),reply:'Yes, we can help with that.',channel});threads=r.threads;offer=r.offer||offer;}
  assert.match(offer,/go back to alterations\?$/,channel+': '+offer);assert.ok(!leaks(offer),offer);
  const note=threadsInstructions(threads,{channel,enabled:true,offersAllowed:true});
  assert.ok(!leaks(note),note);assert.match(note,/alterations: paused/);
 }
 let voice:any=emptyThreads();
 for(const text of said)voice=voiceThreadsTurn({threads:voice,text,sources:sourcesFor(text),reply:'Yes, we can help with that.'}).threads;
 assert.ok(!leaks(threadsInstructions(voice,{channel:'voice',enabled:true,offersAllowed:true})));
 // A topic stored before this fix (label from a title, no name) is never offered or named to the visitor.
 const old={turn:2,offer_for:'',offer_turn:0,topics:[{id:'qa',label:SENTINEL,status:'active',started_turn:1,turns:2,last:'',asked:true,offered:false}]};
 const r=settleThreads({threads:readThreads({conversation_state:{threads:old}}),text:'What happens at an appointment?',sources:[HOURS],reply:'You try on dresses.'});
 assert.equal(r.offer,'');assert.ok(!leaks(threadsInstructions(r.threads,{channel:'voice',enabled:true,offersAllowed:true})));
 // Typed chat end to end (converseWithAgent speaks this same reply): no answer ever carries a source title.
 const search=(query:string)=>[{id:'chunk-'+query.length,source_id:/appointment/i.test(query)?'s-hours':'s-qa',source_title:/appointment/i.test(query)?HOURS:SENTINEL,content:PASSAGE}];
 const ctx=await fixture({questions:()=>[],modules:{'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',search})}}});
 let previous:any=null;
 for(const message of said){
  const response=await visitorSafeResponse(await ctx.post(ctx.chat,{message,...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})}));
  const body=await response.json();assert.equal(response.status,200,JSON.stringify(body));
  assert.ok(!leaks(JSON.stringify(body)),message+': '+JSON.stringify(body));previous=body;
 }
 for(const row of ctx.tables.Message.filter((m:any)=>m.role==='agent'))assert.ok(!leaks(row.content),row.content);
}));

test('QA: a matching next-step message fires on the checked path (typed and spoken) even when the knowledge cannot answer',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;delete process.env.OPENAI_API_KEY;
 try{
  const christmas={...TDR_NEXT_STEP_MESSAGES.find(m=>m.id==='tdr-christmas-hours')!,status:'live',active_from:day(-1),active_to:day(1)};
  for(const inputMode of ['text','voice']){
   for(const unavailable of [false,true]){
    const ctx=await fixture({workspaceExtra:{display_timezone:'Europe/London',next_step_messages:[christmas]}});
    ctx.setAnswerUnavailable(unavailable);
    const body=await (await ctx.post(ctx.chat,{message:'Are you open over Christmas?',inputMode})).json();
    assert.equal(body.nextStep?.name,'Christmas hours',inputMode+(unavailable?', knowledge could not answer: ':': ')+JSON.stringify({status:body.answerStatus,answer:body.answer}));
    if(unavailable)assert.notEqual(body.answerStatus,'answered','The knowledge really did not answer');
    assert.ok(ctx.tables.Message.some((m:any)=>m.next_step?.id==='tdr-christmas-hours'&&m.content===christmas.message),'Stored word for word');
   }
  }
  assert.equal(nextStepAfter('no_retrieved_evidence'),true);assert.equal(nextStepAfter('unsupported'),true);assert.equal(nextStepAfter('out_of_scope'),true);
  for(const status of ['repeat_question','handoff','person_in_control','policy_refused'])assert.equal(nextStepAfter(status),false,status);
 }finally{if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// --- 6.1.1: Helpful first stop rules (2026.12.16v0.68) ----------------------------------------------------------------
// Defect (TDR, 16/12/2026): under 6.1 the assistant ended most replies on a question and held back what the visitor asked
// for. It must do what was asked first, ask at most one question and only when it helps, and ask none after a specific
// request, twice in a row, once a question is ignored or declined, or after three before the visitor shows interest.

const said=(...turns:string[])=>turns.map((content,i)=>({role:i%2?'agent':'visitor',content}));

test('6.1.1 a specific request (links, photos, prices) gets no question that turn',()=>{
 for(const text of ['Can you send me links to your A-line dresses?','Just the links please','Have you got photos of the lace gowns?','How much are they?','Show me your sale dresses'])
  {assert.equal(specificRequest(text),true,text);assert.equal(followUpAllowed({text}),false,text);}
 // 2026.12.16v0.74 (release audit): "Do you have ..." is now a specific request, so this non-specific message is reworded.
 for(const text of ['I am looking for a lace dress','I am getting married next June','Hello'])assert.equal(followUpAllowed({text}),true,text);
});

test('6.1.1 never two questions in a row: a reply that ended on a question is followed by one that does not',()=>{
 assert.equal(followUpAllowed({text:'Next June',history:said('Do you have lace dresses?','Yes, several. When is the wedding?')}),false);
 assert.equal(followUpAllowed({text:'Do you do veils?',history:said('Do you have lace dresses?','Yes, we have several lace styles.')}),true);
 // The opening greeting ("How can I help?") is not one of the assistant's questions.
 // 2026.12.16v0.74 (release audit): "Do you have ..." is now a specific request, so this message is reworded.
 assert.equal(followUpAllowed({text:'I am looking for a lace dress.',history:[{role:'agent',content:'Hello, how can I help?'}]}),true);
});

test('6.1.1 once a question is ignored or declined, the assistant asks no more questions in that conversation',()=>{
 const asked=said('Do you have lace dresses?','Yes, several. When is the wedding?');
 for(const text of ['Just the links please','No thanks','I would rather not say','Can you send me the links?'])assert.equal(questionIgnored({text,history:asked}),true,text);
 assert.equal(questionIgnored({text:'Next June',history:asked}),false,'An answer is not ignoring it');
 const later=[...asked,{role:'visitor',content:'Just the links please'},{role:'agent',content:'Here they are.'}];
 assert.equal(followUpAllowed({text:'Do you do veils?',history:later}),false,'Still none two turns later');
 assert.equal(followUpAllowed({text:'Do you do veils?',history:[],conversation:{pace_ignored:true}}),false,'Kept on the conversation beyond the history read');
 const patch=pacePatch({behaviour:{pace:'helpful_first',goal:'qualify_and_book'},conversation:{},turn:2,asked:false,offer:false,reply:'Here they are.',ignored:true});
 assert.equal((patch as any).pace_ignored,true);
});

test('6.1.1 at most three questions before the visitor shows interest; after interest no cap, the other rules still apply',()=>{
 assert.equal(MAX_FOLLOW_UPS,3);
 const three=said('Hi','Hello! What brings you in?','A dress','Lovely. Any styles in mind?','Lace maybe','Lace is beautiful. When is the wedding?','June','Lovely.');
 assert.equal(followUpAllowed({text:'Do you do veils?',history:three}),false,'Three asked, no interest: none');
 assert.equal(followUpAllowed({text:'Do you do veils?',history:three,interest:true}),true,'After interest the booking steps may ask');
 assert.equal(followUpAllowed({text:'How much are they?',history:three,interest:true}),false,'Still none after a specific request');
 assert.equal(followUpAllowed({text:'Do you do veils?',history:said('Hi','When is the wedding?'),interest:true}),false,'Still never twice in a row');
 assert.equal(followUpAllowed({text:'Do you do veils?',history:[],conversation:{pace_followups:3}}),false,'The count is kept on the conversation');
 assert.equal(followUpAllowed({text:'Do you do veils?',history:[],conversation:{pace_followups:3},interest:true}),true);
 const behaviour={pace:'helpful_first',goal:'qualify_and_book'};
 assert.equal((pacePatch({behaviour,conversation:{pace_followups:1},turn:3,asked:true,offer:false,reply:'Lovely. When is the wedding?'}) as any).pace_followups,2);
 assert.equal((pacePatch({behaviour,conversation:{pace_followups:1,pace_intent:true},turn:3,asked:true,offer:false,reply:'Lovely. When is the wedding?'}) as any).pace_followups,undefined,'Not counted after interest');
 assert.deepEqual(pacePatch({behaviour:{pace:'book_actively'},conversation:{},turn:3,asked:true,offer:false,reply:'When?',ignored:true}),{},'Book actively unchanged');
});

test('6.1.1 turn plan: no question this turn says so; a question allowed is only one that helps; voice guidance with no flow says the same',()=>{
 const base={conversation:{},engagement:null,graph:null,state:{},position:null,text:'Can you send me links to your A-line dresses?'};
 const none=liveTurnPlan({...base,pace:{questionAllowed:true,offerAllowed:true,nextStep:false,followUp:false}} as any);
 assert.ok(none.instructions.includes(HELPFUL_NO_QUESTION_LINE));assert.ok(!none.instructions.includes(HELPFUL_FOLLOW_UP_LINE));
 assert.equal(none.paced,true);assert.deepEqual(none.askNext,[]);
 assert.match(HELPFUL_NO_QUESTION_LINE,/Do exactly what the visitor asked in this reply \(links, products, prices or booking options\) and answer it in full\. Do not ask a question this turn\./);
 assert.match(HELPFUL_FOLLOW_UP_LINE,/Do what the visitor asked first\. You may then ask one short question about their situation, only if it helps their next step/);
 assert.match(HELPFUL_NO_STEP_NONE,/Do not ask a question this turn/);assert.match(HELPFUL_NO_STEP,/only if it helps their next step/);
});

test('6.1.1 Live typed: links request, ignored question and price question end on no question; an early question is kept',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;
 try{
  process.env.OPENAI_API_KEY='test-key';
  const seen:string[]=[];let reply='';
  useLiveTurn(async(args:any)=>{seen.push(String(args.instructions||''));return {reply,calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
  const ctx=await fixture({workspaceExtra:{assistant_pace:'helpful_first',sector:'bridal'}});
  const session:any={};
  const turn=async(message:string,text:string)=>{reply=text;const body=await (await ctx.post(ctx.chat,{message,inputMode:'text',...session})).json();
   if(body.conversationId){session.conversationId=body.conversationId;session.sessionToken=body.sessionToken||session.sessionToken;}return body;};
  let body=await turn('Can you send me links to your A-line dresses?','Here are our A-line dresses. When is the big day?');
  assert.equal(body.answer,'Here are our A-line dresses.','A specific request: the trailing question is removed');
  assert.ok(seen.at(-1)!.includes(HELPFUL_NO_QUESTION_LINE));
  // 2026.12.16v0.74 (release audit): "Do you have ..." is now a specific request, so this non-specific message is reworded.
  body=await turn('I am looking for a lace dress.','Yes, we have several lace styles. Who is helping you choose?');
  assert.equal(body.answer,'Yes, we have several lace styles. Who is helping you choose?','A question that helps is kept');
  body=await turn('Just the links please','Of course, they are on your screen. What style do you love?');
  assert.equal(body.answer,'Of course, they are on your screen.','Ignored: no question');
  body=await turn('Do you do veils?','Yes, we have veils. Would you like to see some?');
  assert.equal(body.answer,'Yes, we have veils.','Still none after the question was ignored');
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// --- 6.1.1: the can't-help fallback (product owner, 16/12/2026) -----------------------------------------------------
// Instant replies first, then the Conversation Web, then knowledge; when none answers: exactly "Unfortunately, I can't
// help you with that question.", the offer of a call from the team and the callback form in the conversation, with no
// other question. Never an answer from general knowledge. Not for greetings, small talk or the conversation itself.

test('6.1.1 can\'t help: the rule is given on every pace and channel, and booking_options takes reason cant_help',()=>{
 assert.equal(CANT_HELP_LINE,'Unfortunately, I can\'t help you with that question.');
 for(const behaviour of [{pace:'helpful_first',goal:'qualify_and_book'},{pace:'book_actively',goal:'qualify_and_book'},{goal:'qualify_and_book'}])for(const channel of ['text','voice'] as const){
  const text=buildInstructions({workspace:{business_name:'Synthetic Bridal',sector:'bridal'},behaviour,channel});
  assert.ok(text.includes(cantHelpRule()),channel);
  assert.match(text,/never answer from your own general knowledge/,channel);
 }
 assert.match(cantHelpRule(),/an approved answer, the business's preferred response \(THIS TURN\), the core knowledge, then search_knowledge/);
 assert.match(cantHelpRule(),/not for greetings, thanks, small talk, asking what the visitor means, or questions about this conversation/);
 assert.match(cantHelpRule(),/ask no other question in that reply/);
 assert.match(cantHelpRule({offerHandoffForMissingDetail:false}),/Say nothing else and ask nothing else/);
 assert.doesNotMatch(cantHelpRule({offerHandoffForMissingDetail:false}),/booking_options/);
 const booking=TOOLS.find((t:any)=>t.name==='booking_options') as any;
 assert.deepEqual(booking.parameters.properties.reason.enum,['cant_help']);
 assert.ok(!/—/.test(cantHelpRule()+CANT_HELP_OFFER+CANT_HELP_OFFER_VOICE));
});

const cantHelpCase=async({message,reply,calls=[] as any[],workspaceExtra={}}:{message:string,reply:string,calls?:any[],workspaceExtra?:any})=>{
 useLiveTurn(async()=>({reply,calls,lookups:[],timings:{first_text_ms:100,total_ms:200}}));
 const ctx=await fixture({workspaceExtra:{sector:'bridal',...workspaceExtra}});
 return await (await ctx.post(ctx.chat,{message,inputMode:'text'})).json();
};
const withKey=async(work:()=>Promise<void>)=>withNonGuidedOrigin(async()=>{const saved=process.env.OPENAI_API_KEY;
 try{process.env.OPENAI_API_KEY='test-key';await work();}finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}});

test('6.1.1 can\'t help, typed: an unanswerable question gets the exact line, the offer of a call and the callback form',()=>withKey(async()=>{
 for(const pace of ['helpful_first','book_actively']){
  const body=await cantHelpCase({message:'Do you do car hire?',reply:'Unfortunately, I can’t help you with that question. Is there anything else? When is your wedding?',workspaceExtra:{assistant_pace:pace}});
  assert.equal(body.answer,CANT_HELP_LINE+' '+CANT_HELP_OFFER,pace);
  assert.equal(body.bd?.state,'details_required',pace+': the form is in the conversation');
  assert.equal(body.bd?.requestType,'callback',pace+': the callback form');
  assert.doesNotMatch(body.answer.replace(CANT_HELP_LINE,''),/\?/,'No other question');
 }
}));

test('6.1.1 can\'t help, typed: a greeting and a question knowledge answers get no fallback and no form',()=>withKey(async()=>{
 const hello=await cantHelpCase({message:'Hello',reply:'Hello! How can I help today?',workspaceExtra:{assistant_pace:'helpful_first'}});
 assert.equal(hello.answer,'Hello! How can I help today?');assert.notEqual(hello.bd?.state,'details_required');
 const known=await cantHelpCase({message:'Do you have lace dresses?',reply:'Yes, we have several lace styles.',calls:[{name:'search_knowledge',arguments:{query:'lace dresses'}}],workspaceExtra:{assistant_pace:'helpful_first'}});
 assert.equal(known.answer,'Yes, we have several lace styles.');assert.notEqual(known.bd?.state,'details_required');
}));

test('6.1.1 can\'t help with no form allowed: a visitor who only wants answers gets the line on its own',()=>withKey(async()=>{
 const body=await cantHelpCase({message:'I am just browsing, do you do car hire?',reply:CANT_HELP_LINE,workspaceExtra:{assistant_pace:'helpful_first'}});
 assert.equal(body.answer,CANT_HELP_LINE);assert.notEqual(body.bd?.state,'details_required');
}));

test('6.1.1 can\'t help, voice: booking_options with reason cant_help puts the callback form on screen and gives the spoken offer',async()=>{
 const {service}=memoryService({Conversation:[{id:'c1',workspace_id:'w1'}]});
 const make=(over:any={})=>liveTools({service,workspace:{id:'w1',business_name:'Synthetic Bridal'},conversation:{id:'c1',workspace_id:'w1',callback_config:{},...over},engagement:null,calendarLive:false,
  search:async()=>[],channel:'voice',visitor:()=>({id:'v1',text:'Do you do car hire?',at:0})}) as any;
 const live=make();
 const result=await live.run('booking_options',{reason:'cant_help'});
 assert.equal(result.method,'callback_request');assert.ok(result.tell_visitor.includes(CANT_HELP_OFFER_VOICE));
 assert.equal(live.bd.state,'details_required');assert.equal(live.bd.requestType,'callback');assert.equal(live.formShown,true);
 // A visitor who said they are under 18 is never given the form: the line is said on its own.
 const minor=make({safeguarding:{category:'minor'}});
 const blocked=await minor.run('booking_options',{reason:'cant_help'});
 assert.equal(blocked.method,'not_available');assert.notEqual(minor.bd?.state,'details_required');
 const {functionsOffInstructions}=await import('../../server/shared/voice-conversation-settings.ts');
 assert.match(functionsOffInstructions({functions_off:['booking_options']} as any),/When you cannot help with a question \(CAN'T HELP\), say only "Unfortunately, I can't help you with that question\." and do not offer a call or a form\./);
});

// 2026.12.16v0.74 (release audit of v0.68): the ignored, declined, specific-request and question rules caught too little.
test('6.1.1 audit: a question of the visitor\'s own, or a short no, ignores the assistant\'s question; the next reply asks none',()=>{
 const asked=said('Do you have lace dresses?','Yes, several. When is the wedding?');
 // 2026.12.16v0.79 (release audit, MAJOR): the test was wrong for the new rule, so it changes. A short "no", "nah" or
 // "nope" now declines only an offer or invitation, so those three are checked against an offer below; "not yet",
 // "maybe later" and "later" still decline any question.
 for(const text of ['do you do alterations','What time do you open?','not yet','Maybe later','later.'])assert.equal(questionIgnored({text,history:asked}),true,text);
 for(const text of ['nah','Nope','no'])assert.equal(questionIgnored({text,history:said('Do you have lace dresses?','Yes. Would you like to book a fitting?')}),true,text);
 assert.equal(questionIgnored({text:'Next June',history:asked}),false,'An answer is not ignoring it');
 assert.equal(questionIgnored({text:'No, it is in June',history:asked}),false,'A longer reply that answers is not a decline');
 assert.equal(questionIgnored({text:'How long is a fitting?',history:said('Hello','Hello, welcome. How can I help?')}),false,'A question answers an open invitation; it does not ignore it');
 const offered=said('Do you have lace dresses?','Yes. Would you like to book a fitting?');
 assert.equal(followUpAllowed({text:'Thanks',history:[...offered,{role:'visitor',content:'no'},{role:'agent',content:'No problem.'}]}),false,'"no" to an offer: no more questions');
});

test('6.1.1 audit: cost words and "have you got" / "do you have|sell|stock" are specific requests',()=>{
 for(const text of ['what do your boho dresses cost','have you got any lace gowns','Do you have lace dresses?','Do you sell veils','do you stock Pronovias','Is it expensive?','What is the fee','Can I get a quote'])assert.equal(specificRequest(text),true,text);
 for(const text of ['Hello','I am getting married in June','Do you do alterations'])assert.equal(specificRequest(text),false,text);
});

test('6.1.1 audit: any sentence ending in "?" is a question, also before a closing quote or bracket',()=>{
 assert.equal(endsOnQuestion('When is it? Happy to help.'),true);
 assert.equal(endsOnQuestion('You asked "is it lace?")'),true);
 assert.equal(endsOnQuestion('She said "when is it?"'),true);
 assert.equal(endsOnQuestion('See https://example.com/gowns?ref=x for more.'),false,'A "?" in a web address is not a question');
 assert.equal(endsOnQuestion('Here are our gowns.'),false);
 assert.equal(followUpAllowed({text:'June',history:said('Hi','When is it? Happy to help.')}),false,'Never two in a row, wherever the question is');
 const three=said('Hi','What brings you in? Happy to help.','A dress','Any styles in mind? We have many.','Lace','When is the wedding? Lovely.','June','Lovely.');
 assert.equal(followUpAllowed({text:'June',history:three}),false,'The cap counts questions in the middle of a reply');
});

// 2026.12.16v0.75 (release audit of v0.68): the business's own two-sentence "don't know" line is kept whole, and a reply
// that answers after all is never cut to its first sentence; the can't-help form it opened is taken away again.
test('6.1.1 audit: the business\'s own "don\'t know" line is kept whole, with the offer and the form',()=>withKey(async()=>{
 const own='Sorry, that is not something we can help with. Our team knows the area well, though.';
 const body=await cantHelpCase({message:'Do you do car hire?',reply:own+' Is there anything else?',workspaceExtra:{assistant_behaviour:{pace:'helpful_first',goal:'qualify_and_book',unsupported:own}}});
 assert.equal(body.answer,own+' '+CANT_HELP_OFFER,'Both sentences of the business\'s line, then the offer');
 assert.equal(body.bd?.state,'details_required');assert.equal(body.bd?.requestType,'callback');
}));

test('6.1.1 audit: Live opens the can\'t-help form but then answers: the answer stands and the form is taken away',()=>withKey(async()=>{
 const answer='Yes, we do alterations in house. Most take a few weeks, and we will talk you through it at your fitting.';
 useLiveTurn(async(args:any)=>{await args.tools('booking_options',{reason:'cant_help'});return {reply:answer,calls:[{name:'booking_options'}],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
 const ctx=await fixture({workspaceExtra:{sector:'bridal',assistant_pace:'book_actively'}});
 const body=await (await ctx.post(ctx.chat,{message:'Do you do alterations?',inputMode:'text'})).json();
 assert.equal(body.answer,answer,'Not cut to its first sentence');
 assert.notEqual(body.bd?.state,'details_required','No can\'t-help form for a question that was answered');
}));

// 2026.12.16v0.76 (release audit): with a Conversation Web whose plan gives no step this turn, conversation_guidance
// still gives the Helpful first note, in voice and typed chat; the general note no longer asks for a question.
test('6.1.1 audit: guidance with a Conversation Web that gives no step never says "ask one useful question"',async()=>{
 const {runTool}=await import('../../server/shared/live-brain.ts');
 const general=await runTool('conversation_guidance',{visitor_message:'Hello'},{search:()=>[],guidance:()=>null,record:()=>null,booking:()=>null});
 assert.ok(!/ask one useful question/i.test(general.note)&&/at most one short question, and only if it moves things on/.test(general.note),general.note);
 const {service}=memoryService({Conversation:[{id:'c1',workspace_id:'w1'}]});
 const engagement={questions:[],meta:{conversation_web:{routes:[],nodes:[]}}};
 const make=(channel:'text'|'voice')=>liveTools({service,workspace:{id:'w1',business_name:'Synthetic Bridal',capabilities:['conversation_web_v1']},conversation:{id:'c1',workspace_id:'w1'},engagement,calendarLive:false,
  search:async()=>[],channel,visitor:()=>({id:'v1',text:'Just the links please',at:0})}) as any;
 const savedCaps=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES='conversation_web_v1';
 let voice:any;try{voice=make('voice');}finally{if(savedCaps===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=savedCaps;}
 assert.ok(voice.graph,'The Conversation Web is on');
 voice.pace=()=>({followUp:false});
 const spoken=JSON.stringify(await voice.run('conversation_guidance',{visitor_message:'Just the links please'}));
 assert.ok(!/ask one useful question/i.test(spoken)&&/Do not ask a question this turn/.test(spoken),'Voice is told not to ask: '+spoken);
 process.env.ENGAGE_CAPABILITIES='conversation_web_v1';
 let typed:any;try{typed=make('text');}finally{if(savedCaps===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=savedCaps;}
 assert.ok(typed.graph);typed.plan={guidance:null};typed.planPace={followUp:false};
 assert.deepEqual(await typed.run('conversation_guidance',{visitor_message:'Just the links please'}),{note:HELPFUL_NO_STEP_NONE});
 typed.planPace={};
 assert.deepEqual(await typed.run('conversation_guidance',{visitor_message:'Hello'}),{note:HELPFUL_NO_STEP});
});

// 2026.12.16v0.79 (release audit of v0.74, MAJOR): a single "no" to a factual question stopped every later question,
// including the ones a booking needs, for the rest of the conversation.
test('6.1.1 audit: "no" to a factual question is an answer; "no" to an offer still declines',()=>{
 const behaviour={pace:'helpful_first',goal:'qualify_and_book'};
 const factual=said('Do you have lace dresses?','Yes, several. Is this your first dress fitting?');
 for(const text of ['no','No.','nah','nope']){
  assert.equal(questionIgnored({text,history:factual}),false,text);
  const ignored=questionIgnored({text,history:factual});
  assert.equal((pacePatch({behaviour,conversation:{},turn:2,asked:false,offer:false,reply:'Lovely, welcome.',ignored}) as any).pace_ignored,undefined,text+': pace_ignored is not stored');
  assert.equal(followUpAllowed({text,history:factual}),false,text+': still never two in a row');
 }
 assert.equal(followUpAllowed({text:'Thanks',history:[...factual,{role:'visitor',content:'no'},{role:'agent',content:'Lovely, welcome.'}]}),true,'A later question is still allowed');
 for(const offer of ['Would you like to book a fitting?','Shall I arrange a call?','Would you like to see our lace gowns?','Can I find you an appointment?'])
  assert.equal(questionIgnored({text:'no',history:said('Hi',offer)}),true,offer);
 for(const text of ['not yet','maybe later','later'])assert.equal(questionIgnored({text,history:factual}),true,text+': still a decline');
});

test('6.1.1 audit: after interest, pace_ignored and the cap no longer stop questions; twice in a row and a specific request still do',()=>{
 const ignored={pace_ignored:true};
 assert.equal(followUpAllowed({text:'I want to book an appointment',history:said('Hi','Lovely.'),interest:true,conversation:ignored}),true);
 assert.equal(followUpAllowed({text:'next June',history:said('Hi','Lovely.'),conversation:{pace_ignored:true,pace_intent:true}}),true,'pace_intent on the record counts as interest');
 const sidestep=said('Hi','When is the wedding?','do you do alterations','Yes, in house.');
 assert.equal(followUpAllowed({text:'next June',history:sidestep}),false,'Before interest an ignored question still stops them');
 assert.equal(followUpAllowed({text:'We would love to come in',history:sidestep,interest:true}),true,'After interest it does not');
 assert.equal(followUpAllowed({text:'How much are they?',history:sidestep,interest:true,conversation:ignored}),false,'Never straight after a specific request');
 assert.equal(followUpAllowed({text:'next June',history:said('Hi','When is the wedding?'),interest:true,conversation:ignored}),false,'Never twice in a row');
});

test('6.1.1 audit: the turn plan keeps the flow\'s next required question after interest, even when the stop rules hold this turn',()=>{
 const base={conversation:{},engagement:null,graph:null,state:{},position:null,text:'How much does a gown cost?'};
 const held=liveTurnPlan({...base,pace:{questionAllowed:true,offerAllowed:true,nextStep:false,followUp:false}} as any);
 assert.equal(held.paced,true,'Before interest the stop rules hold the question');
 const interested=liveTurnPlan({...base,pace:{questionAllowed:true,offerAllowed:true,nextStep:false,followUp:false,intent:true}} as any);
 assert.equal(interested.paced,false,'After interest followUp false does not empty askNext');
 assert.equal(liveTurnPlan({...base,pace:{questionAllowed:false,offerAllowed:false,nextStep:false,followUp:false,intent:true}} as any).paced,true,'The pace gate itself still holds');
});

test('6.1.1 audit, Live typed: an ignored question earlier, then interest: the question bank\'s next question is still asked',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;
 try{
  process.env.OPENAI_API_KEY='test-key';
  const seen:string[]=[];let reply='';
  useLiveTurn(async(args:any)=>{seen.push(String(args.instructions||''));return {reply,calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
  const ctx=await fixture({workspaceExtra:{assistant_pace:'helpful_first',sector:'bridal'}});
  const session:any={};
  const turn=async(message:string,text:string)=>{reply=text;const body=await (await ctx.post(ctx.chat,{message,inputMode:'text',...session})).json();
   if(body.conversationId){session.conversationId=body.conversationId;session.sessionToken=body.sessionToken||session.sessionToken;}return body;};
  await turn('Hello','Hello, lovely to hear from you. Is this your first dress fitting?');
  await turn('no','Lovely, welcome.');
  assert.notEqual(ctx.tables.Conversation[0].pace_ignored,true,'"no" to a factual question is an answer');
  const asked=await turn('I am looking for a lace dress','Lace is beautiful. When is the wedding?');
  assert.equal(asked.answer,'Lace is beautiful. When is the wedding?','After "no" the next question is still allowed');
  await turn('do you do alterations','Yes, we do alterations in house.');
  assert.equal(ctx.tables.Conversation[0].pace_ignored,true,'A question in place of an answer is still recorded');
  const body=await turn('We would love to come in and try some dresses','Wonderful. When is the wedding?');
  assert.equal(body.answer,'Wonderful. When is the wedding?','The question is kept');
  assert.match(seen.at(-1)!,/If you ask a question this turn, ask about only this: /,'The question bank\'s next question is given');
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// 2026.12.16v0.79 (release audit): regional voices reach chatWithAgent through converseWithAgent with inputMode voice.
// Those turns are answered by the previous engine, never by Live, so Live's can't-help fallback (typed) and the realtime
// voice one (live-voice.ts saveAgent) cannot both fire on one turn. This pins that routing.
test('6.1.1 can\'t help, regional voice through chatWithAgent: the turn never reaches Live, so no fallback fires twice',()=>withKey(async()=>{
 let liveCalls=0;
 useLiveTurn(async()=>{liveCalls++;return {reply:CANT_HELP_LINE,calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
 const ctx=await fixture({workspaceExtra:{sector:'bridal',assistant_pace:'helpful_first'}});
 const body=await (await ctx.post(ctx.chat,{message:'Do you do car hire?',inputMode:'voice'})).json();
 assert.equal(liveCalls,0,'Live is not called for a voice turn here');
 assert.ok(!String(body.answer||'').includes(CANT_HELP_OFFER)&&!String(body.answer||'').includes(CANT_HELP_OFFER_VOICE),'No can\'t-help offer from Live');
 const typed=await (await ctx.post(ctx.chat,{message:'Do you do car hire?',inputMode:'text'})).json();
 assert.equal(liveCalls,1,'The typed turn does reach Live');assert.equal(typed.answer,CANT_HELP_LINE+' '+CANT_HELP_OFFER);
}));

// 2026.12.16v0.140 (product owner, after the v0.79 baseline review): a specific request (price, links, "have you got",
// cost) gets an answer and no question, whatever the intent; the booking steps resume the next turn. Only an explicit ask
// to book or be called may be followed by the next required booking question in the same turn.
test('6.1.1 v0.140: a specific request asks nothing even after interest; an explicit ask to book may ask the next booking question',()=>{
 assert.equal(keepsBookingQuestion({intent:true,text:'How much does a gown cost?'}),false,'A price question');
 assert.equal(keepsBookingQuestion({intent:true,text:'Can you send me links to your A-line dresses?'}),false,'Links');
 assert.equal(keepsBookingQuestion({intent:true,text:'have you got any lace gowns'}),false,'Have you got');
 assert.equal(keepsBookingQuestion({intent:true,text:'We would love to come in and try some dresses'}),true,'Interest, not a specific request');
 assert.equal(keepsBookingQuestion({intent:false,text:'next June'}),false,'No interest');
 assert.equal(keepsBookingQuestion({intent:true,text:'I want to book an appointment',asksToBook:true}),true,'An explicit ask to book');
 assert.equal(keepsBookingQuestion({intent:true,text:'How much is it? I would like to book a fitting.',asksToBook:true}),true,'A price question with an explicit ask to book');
});

test('6.1.1 v0.140, Live typed: a price question after interest gets no question; the next turn gets the booking step\'s question; "I want to book" gets it at once',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;
 try{
  process.env.OPENAI_API_KEY='test-key';
  const seen:string[]=[];let reply='';
  useLiveTurn(async(args:any)=>{seen.push(String(args.instructions||''));return {reply,calls:[],lookups:[],timings:{first_text_ms:100,total_ms:200}};});
  const ctx=await fixture({workspaceExtra:{assistant_pace:'helpful_first',sector:'bridal'}});
  const session:any={};
  const turn=async(message:string,text:string,into=session)=>{reply=text;const body=await (await ctx.post(ctx.chat,{message,inputMode:'text',...into})).json();
   if(body.conversationId){into.conversationId=body.conversationId;into.sessionToken=body.sessionToken||into.sessionToken;}return body;};
  const thisTurn=()=>String(seen.at(-1)||'').split('THIS TURN (decided by the server')[1]||'';
  await turn('We are hoping to come in and try some dresses','Wonderful, we would love to see you.');
  const price=await turn('How much does a gown cost?','Our gowns vary by designer. When is the wedding?');
  assert.match(thisTurn(),/Do not ask a question this turn/,'A price question after interest: no question');
  assert.doesNotMatch(thisTurn(),/ask about only this/);
  assert.equal(price.answer,'Our gowns vary by designer.','The trailing question is removed');
  await turn('That sounds lovely','Lovely. When is the wedding?');
  assert.match(thisTurn(),/If you ask a question this turn, ask about only this: /,'The next turn gets the booking step\'s question');
  const other:any={};
  await turn('I want to book an appointment','Of course. When is the wedding?',other);
  assert.match(thisTurn(),/If you ask a question this turn, ask about only this: /,'An explicit ask to book gets the first required question at once');
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));
