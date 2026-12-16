// Booking options (09/12/2026): a business decides in its Command Centre how a visitor who wants an appointment books.
// One setting, three options: Enquiry form only (collect details with a form, your team confirms), Book into our diary
// (real free times from a connected calendar) and Send my booking link (a Book button that opens the business's own
// booking page). This gate covers the three in typed chat, the booking link in a voice call, the fallbacks, a refused
// http or invalid link, the per-step override in a conversation flow, the click recorded as an outcome and shown on
// the conversation, and older saved settings that still work. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {loadSource} from './helpers/load-source.ts';
import {bookingMethod,bookingLinkUrl,bookingLinkLabel,privateBookingHost,LINK_REPLY,VOICE_LINK_LINE,VOICE_LINK_RULE} from '../../server/shared/booking-method.ts';
import {validate,schemas} from '../../server/runtime/schema.ts';
import {bookingChoice,bookingSettings,appointmentHandling} from '../../server/shared/callback-schema.ts';
import {liveTools,bookingLine,liveBd,useLiveTurn,useRetrySleep,providerBusyBooksByLink,linkBookingAsked} from '../../server/shared/live-chat.ts';
import {providerError,PROVIDER_BUSY_LINE} from '../../server/shared/provider-retry.ts';
import {buildInstructions,ENQUIRY_ONLY_RULE} from '../../server/shared/live-brain.ts';
import {digestToken} from '../../server/shared/guardrails.ts';
import {questionPerformance} from '../../server/shared/detent-memory.ts';

const LINK='https://bookings.example.invalid/fittings';
const OLD_LINK='https://diary.example.invalid/book';
const INTERNAL={provider:'internal',version:1};
const choice=(mode:string,extra:any={})=>({schema:2,mode,changed_at:'2026-12-09T10:00:00.000Z',changed_by:'owner@example.invalid',...extra});
const linkChoice=choice('link',{link_url:LINK,link_label:'Book a fitting'});
const live=({workspace,config=INTERNAL,meta={booking_mode:'callback_request'},channel='text',text='Can I book a fitting please?',graph=null,node=''}:any)=>liveTools({service:null,
 workspace:{id:'w-booking',business_name:'Ivory Lane',...(graph?{capabilities:['conversation_web_v1']}:{}),...workspace},
 conversation:{id:'c-synthetic',callback_config:config,...(graph?{conversation_state:{schema:1,facts:{},questions:[],events:[],web:{version:3,route:'r-'+node,node,stack:[]}}}:{})},
 engagement:{version:3,meta:{...meta,...(graph?{conversation_web:graph}:{})},questions:[]},calendarLive:true,search:async()=>[],channel,visitor:()=>({id:'m1',text,at:Date.now()})});

// The Command Centre side: setAppointmentHandling with the store and audit log replaced, so what is saved and audited
// can be read back. The diary test read always succeeds here; DIARY_NOT_READY is checked with no diary published.
async function handlingModule(){
 const saved:any[]=[],audits:any[]=[];
 const mod=await loadSource('server/shared/appointment-handling.ts',{
  '../runtime/store.ts':{entity:()=>({update:async(_id:string,patch:any)=>{saved.push(patch);return patch;}})},
  './staff-audit.ts':{recordStaffAudit:async(_service:any,input:any)=>{audits.push(input);}},
  './calendar-health.ts':{calendarHealthView:(workspace:any)=>workspace?.calendar_health||{state:'ok'}}});
 const set=(workspace:any,value:string,extra:any={})=>mod.setAppointmentHandling(null,{workspace:{id:'w-booking',...workspace},published:{version:1,config:INTERNAL},value,actor:'owner@example.invalid',testRead:async()=>true,...extra});
 return {mod,saved,audits,set};
}

test('typed chat: each of the three options gives what the business chose',async()=>{
 const form=live({workspace:{appointment_handling:choice('enquiry')}});await form.run('booking_options',{});
 assert.equal(form.bd.state,'details_required');assert.equal(form.bd.enquiryOnly,true,'Enquiry form only: the form, your team confirms');assert.notEqual(form.bd.bookable,true,'no times');
 assert.equal(form.bd.bookingLink,undefined);
 assert.ok(buildInstructions({workspace:{business_name:'Ivory Lane'},channel:'text',booking:form.booking}).includes(ENQUIRY_ONLY_RULE));
 const diary=live({workspace:{appointment_handling:choice('diary')}});await diary.run('booking_options',{});
 assert.equal(diary.bd.bookable,true,'Book into our diary: the visitor picks a real free time');assert.notEqual(diary.bd.enquiryOnly,true);
 const link=live({workspace:{appointment_handling:linkChoice}});const offered=await link.run('booking_options',{});
 assert.equal(offered.method,'booking_link');assert.deepEqual(link.bd.bookingLink,{url:LINK,label:'Book a fitting'},'the link and wording saved with the choice');
 assert.equal(link.bd.state,'link_offered');assert.ok(!String(offered.tell_visitor).includes('http'),'the address is never put in the model\'s words');
 assert.equal(bookingLine(offered,'text'),LINK_REPLY);
 assert.deepEqual(liveBd(link).bookingLink,{url:LINK,label:'Book a fitting'},'the widget gets the Book button');
});

test('typed chat through chatWithAgent: the visitor is qualified as normal, then gets the Book button with nothing added to the address',()=>withNonGuidedOrigin(async()=>{
 const replies=[{intent:'need_stated',answers:[]},{intent:'handoff_yes',answers:[{key:'handoff_interest',value:'yes',confidence:1}]}];let call=0;
 const ctx=await fixture({workspaceExtra:{appointment_handling:linkChoice},configExtra:{booking_mode:'callback_request'},dynamicImports:true,extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 assert.equal(first.bd?.bookingLink??null,null,'no button before the visitor asks to book');
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 conversation.bd_pending_question={key:'handoff_interest',wording:'Would you like to book?',message_id:'m-offer'};conversation.bd_handoff='offered';
 const reply=await (await ctx.post(ctx.chat,{message:'Yes please',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(reply.bd?.bookingLink,{url:LINK,label:'Book a fitting'},JSON.stringify(reply.bd));
 assert.equal(reply.answer,LINK_REPLY);assert.ok(!reply.answer.includes('http'));
 assert.equal(conversation.bd_state,'link_offered');assert.ok(Number.isFinite(Date.parse(conversation.booking_link_offered_at)),'the offer is recorded');
 assert.equal(reply.bd.mode,'booking_link');
 // The click: recorded once, for this visitor's own conversation only, and shown on the conversation in Conversations.
 const {default:click}=await loadSource('server/functions/recordBookingLinkClick/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:{Conversation:{get:async(id:string)=>ctx.tables.Conversation.find((row:any)=>row.id===id),update:async(id:string,patch:any)=>Object.assign(ctx.tables.Conversation.find((row:any)=>row.id===id),patch)}}}})},
  '../../shared/access.ts':{findWorkspaceByKey:async(_c:any,key:string)=>key==='synthetic-key'?ctx.tables.Workspace[0]:null},
  '../../shared/guardrails.ts':{digestToken}});
 const send=(token:string)=>click(new Request('https://api.example.invalid/x',{method:'POST',body:JSON.stringify({key:'synthetic-key',conversationId:first.conversationId,sessionToken:token})}));
 const outcome=conversationOutcome();
 assert.equal(outcome(conversation),'Booking link sent');
 assert.equal((await send('wrong-token')).status,403);
 assert.deepEqual(await (await send(first.sessionToken)).json(),{ok:true,recorded:true});
 assert.deepEqual(await (await send(first.sessionToken)).json(),{ok:true,recorded:false},'recorded once');
 assert.ok(conversation.booking_link_clicked_at);assert.equal(outcome(conversation),'Booking link opened','shown on the conversation');
 assert.equal(questionPerformance([{bd_asked_keys:['need'],bd_answered_keys:['need'],booking_link_clicked_at:conversation.booking_link_clicked_at}]).need.converted,1,'counted as an outcome');
}));

// The outcome line Conversations shows (src/components/conversations/ConversationsPanel.jsx bookingLinkOutcome), read
// from the component source so the gate checks the wording the screen uses.
function conversationOutcome(){
 const source=fs.readFileSync('src/components/conversations/ConversationsPanel.jsx','utf8');
 const line=source.match(/export const bookingLinkOutcome = (\(conversation\) => [^\n]+);/);assert.ok(line,'ConversationsPanel shows the booking link outcome');
 return new Function('return '+line![1])() as (conversation:any)=>string;
}

// Regression (09/12/2026, cloud browser check of build two): with Send my booking link saved, every booking request to
// converseWithAgent returned 502. The real store validates each Conversation write against its schema, and bd_state
// had no "link_offered", so recording the offer threw; the in-memory stores the other cases use skip that check. This
// case runs the whole turn on the real API and a real SQLite store, with guided handoff on, for all three options. It
// runs in a child process because the store chooses its database when it is first loaded.
test('the real API and store, guided handoff on: each of the three options answers a booking request (no 502)',async()=>{
 const root=pathToFileURL(process.cwd()+'/').href;
 const child=`
  const {mkdtempSync,rmSync}=await import('node:fs');const {tmpdir}=await import('node:os');const {join}=await import('node:path');const {randomUUID}=await import('node:crypto');
  const dir=mkdtempSync(join(tmpdir(),'engage-booking-options-'));const ORIGIN='https://bridal-e2e.example.invalid';
  Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
   PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
   ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'e'.repeat(48),
   TOKEN_ENCRYPTION_KEY:Buffer.alloc(32,7).toString('base64')});
  const store=await import('${root}server/runtime/store.ts');const {createApp}=await import('${root}server/app.ts');
  const {guidedHandoffEnabled}=await import('${root}server/shared/handoff.ts');const {seedBridalWorkspace}=await import('${root}scripts/e2e-booking-seed.ts');
  const app=await createApp();const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
  const API='http://127.0.0.1:'+server.address().port,out={guided:guidedHandoffEnabled(),modes:{}};
  const post=async(name,body)=>{const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify(body)});return {status:response.status,data:await response.json().catch(()=>({}))};};
  try{
   const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_booking_options_0001'});
   for(const mode of ['enquiry','diary','link']){
    await store.entity('Workspace').update(workspace.id,{appointment_handling:{schema:2,mode,link_url:'${LINK}',link_label:'Book a fitting',changed_at:new Date().toISOString(),changed_by:'owner@example.invalid'}});
    const turn=await post('converseWithAgent',{key:'ek_booking_options_0001',hostOrigin:ORIGIN,message:'Hello, can I book a bridal appointment please?',turnId:randomUUID(),inputMode:'text'});
    const bd=turn.data.bd||{},row=turn.data.conversationId?await store.entity('Conversation').get(turn.data.conversationId):{};
    const result={status:turn.status,error:turn.data.error||'',state:bd.state,bookingLink:bd.bookingLink||null,enquiryOnly:bd.enquiryOnly===true,bookable:bd.bookable===true,
     stored:row.bd_state,offeredAt:row.booking_link_offered_at||'',answer:String(turn.data.answer||'')};
    if(mode==='link'){
     const click=await post('recordBookingLinkClick',{key:'ek_booking_options_0001',conversationId:turn.data.conversationId,sessionToken:turn.data.sessionToken});
     result.click=click.data;result.clickedAt=(await store.entity('Conversation').get(turn.data.conversationId)).booking_link_clicked_at||'';
    }
    out.modes[mode]=result;
   }
   // Extended (09/12/2026): the outage branch is new behaviour, and this case proves its link state is saved through the actual store.
   // OpenAI refused on every try (as when the Realtime WebSocket is refused): the link is still offered and saved.
   const {useLiveTurn,useRetrySleep}=await import('${root}server/shared/live-chat.ts');const {providerError}=await import('${root}server/shared/provider-retry.ts');
   useRetrySleep(async()=>{});useLiveTurn(async()=>{throw providerError('Live connection refused',{status:429});});
   out.outage={};
   for(const mode of ['enquiry','link']){
    await store.entity('Workspace').update(workspace.id,{appointment_handling:{schema:2,mode,link_url:'${LINK}',link_label:'Book a fitting',changed_at:new Date().toISOString(),changed_by:'owner@example.invalid'}});
    const turn=await post('converseWithAgent',{key:'ek_booking_options_0001',hostOrigin:ORIGIN,message:'Hello, can I book a bridal appointment please?',turnId:randomUUID(),inputMode:'text'});
    const bd=turn.data.bd||{},row=turn.data.conversationId?await store.entity('Conversation').get(turn.data.conversationId):{};
    out.outage[mode]={status:turn.status,error:turn.data.error||'',answer:String(turn.data.answer||''),answerStatus:turn.data.answerStatus,state:bd.state,bookingLink:bd.bookingLink||null,enquiryOnly:bd.enquiryOnly===true,stored:row.bd_state,offeredAt:row.booking_link_offered_at||''};
   }
  }finally{await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});}
  process.stdout.write('BOOKING-OPTIONS '+JSON.stringify(out)+'\\n');process.exit(0);`;
 const {spawnSync}=await import('node:child_process');
 const run=spawnSync(process.execPath,['--import','tsx','--input-type=module','-e',child],{cwd:process.cwd(),encoding:'utf8',timeout:120000,env:{...process.env,PORT:''}});
 const line=String(run.stdout).split('\n').find(text=>text.startsWith('BOOKING-OPTIONS '));
 assert.ok(line,'the child run finished: '+String(run.stderr).slice(-2000));
 const {guided,modes,outage}=JSON.parse(line!.slice('BOOKING-OPTIONS '.length));
 assert.equal(guided,true,'guided handoff is on');
 for(const mode of ['enquiry','diary','link'])assert.equal(modes[mode].status,200,mode+': '+modes[mode].error);
 assert.equal(modes.enquiry.state,'details_required');assert.equal(modes.enquiry.enquiryOnly,true);assert.equal(modes.enquiry.bookingLink,null);assert.equal(modes.enquiry.bookable,false);
 assert.equal(modes.diary.state,'details_required');assert.equal(modes.diary.bookable,true);assert.equal(modes.diary.bookingLink,null);
 assert.equal(modes.link.state,'link_offered');assert.deepEqual(modes.link.bookingLink,{url:LINK,label:'Book a fitting'});
 assert.equal(modes.link.stored,'link_offered','the offer is saved on the real store');assert.ok(Number.isFinite(Date.parse(modes.link.offeredAt)));
 assert.ok(!modes.link.answer.includes(LINK),'the address is never in the reply text');
 assert.deepEqual(modes.link.click,{ok:true,recorded:true});assert.ok(Number.isFinite(Date.parse(modes.link.clickedAt)),'the click is saved on the real store');
 // Provider down on the real API and store: the link is still offered and saved; the enquiry form choice keeps the form.
 assert.equal(outage.link.status,200,outage.link.error);assert.equal(outage.link.answerStatus,'provider_busy');assert.equal(outage.link.answer,LINK_REPLY);
 assert.equal(outage.link.state,'link_offered');assert.deepEqual(outage.link.bookingLink,{url:LINK,label:'Book a fitting'});
 assert.equal(outage.link.stored,'link_offered');assert.ok(Number.isFinite(Date.parse(outage.link.offeredAt)),'the offer time is saved on the real store');
 assert.equal(outage.enquiry.status,200);assert.equal(outage.enquiry.answer,PROVIDER_BUSY_LINE);assert.equal(outage.enquiry.enquiryOnly,true);assert.equal(outage.enquiry.bookingLink,null);
});
// Booking options (09/12/2026, real-environment run): when OpenAI cannot be reached, a booking request still gets the
// business's own booking link, which needs no model. Live is simulated as refused on every try (useLiveTurn), the way
// tests/server/provider-busy.test.ts simulates an unavailable provider; nothing reaches OpenAI.
async function withRefusedLive(options:any,work:(ctx:any,calls:any[])=>Promise<void>){
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 const calls:any[]=[];
 try{
  await withNonGuidedOrigin(async()=>{
   const ctx=await fixture(options);
   useRetrySleep(async()=>{});
   useLiveTurn(async(args:any)=>{calls.push(args);throw providerError('Live connection refused',{status:429});});
   await work(ctx,calls);
  });
 }finally{useLiveTurn(null);useRetrySleep(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}
const say=async(ctx:any,message:string)=>{const response=await ctx.post(ctx.chat,{message});return {status:response.status,body:await response.json() as any};};

test('provider down: Send my booking link is still offered to a visitor who asks to book',()=>withRefusedLive({workspaceExtra:{appointment_handling:linkChoice}},async(ctx,calls)=>{
 const {status,body}=await say(ctx,'Can I book a fitting please?');
 assert.equal(status,200);assert.ok(calls.length>0,'the model was tried and refused');
 assert.equal(body.answerStatus,'provider_busy','still recorded as an outage turn, never billed');
 assert.equal(body.answer,LINK_REPLY);assert.doesNotMatch(body.answer,/booked|confirmed|reserved/i,'never claims a time is booked');
 assert.equal(body.bd?.state,'link_offered');assert.deepEqual(body.bd?.bookingLink,{url:LINK,label:'Book a fitting'},JSON.stringify(body.bd));
 assert.notEqual(body.bd?.enquiryOnly,true,'no enquiry form instead');
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===body.conversationId);
 assert.equal(conversation.bd_state,'link_offered');assert.ok(Number.isFinite(Date.parse(conversation.booking_link_offered_at)),'the offer time is saved');
}));

// Audit of 2de7ff3: a contact request that is not an appointment (a refund, a return, an order, a delivery, someone to
// speak to) keeps the busy line and the enquiry form during an outage, even with Send my booking link chosen.
test('provider down: a contact request that is not an appointment keeps the busy line and the form',async()=>{
 for(const message of ['Please contact me about my refund','Can I arrange a return for my dress?','Can I speak to someone about my order?','Can I schedule a delivery for Friday?','I\'d like to arrange a refund',
  // Re-audit of 6736b72: an existing appointment or a "look book" is not a booking request.
  'Hi, I have an appointment tomorrow at 2, running late','I loved your look book, have you got it in ivory?','I have an appointment on Saturday, where do I park?']){
  await withRefusedLive({workspaceExtra:{appointment_handling:linkChoice}},async(ctx)=>{
   const {status,body}=await say(ctx,message);
   assert.equal(status,200,message);assert.equal(body.answer,PROVIDER_BUSY_LINE,message);assert.equal(body.answerStatus,'provider_busy',message);
   assert.equal(body.bd?.enquiryOnly,true,message+': the enquiry form');assert.equal(body.bd?.bookingLink,undefined,message);
   assert.notEqual(ctx.tables.Conversation.find((row:any)=>row.id===body.conversationId)?.bd_state,'link_offered',message);
  });
 }
 // The word rules on their own are checked sentence by sentence in the table test below.
 const tools=live({workspace:{appointment_handling:linkChoice},text:'Please contact me about my refund'});
 assert.equal(providerBusyBooksByLink(tools,{id:'c-synthetic'},'Please contact me about my refund'),false);
 assert.equal(providerBusyBooksByLink(tools,{id:'c-synthetic'},'Can I book a fitting please?'),true);
 assert.equal(providerBusyBooksByLink(tools,{id:'c-synthetic',safeguarding:{category:'minor'}},'Can I book a fitting please?'),false,'never for a visitor under 18');
});

// Third audit (09/12/2026): the outage link rules are fixed (live-chat.ts linkBookingAsked) and checked here sentence by
// sentence: every sentence from the three audits, the look book, taxi, table, holiday and moved-appointment cases as the
// form, and real appointment requests as the link. No model call is involved.
test('provider down: which messages get the booking link (table)',()=>{
 const cases:[string,'link'|'form'][]=[
  ['Can I book a fitting please?','link'],['Hello, can I book a bridal appointment please?','link'],['Book me in for Saturday','link'],
  ['I would like an appointment','link'],['Can I schedule a fitting?','link'],['Can I book?','link'],['No worries, can I book a fitting?','link'],
  ['I want to book','link'],['I\'d like to book a consultation','link'],['Could I arrange a try-on next week?','link'],['Can you book us in for a viewing?','link'],
  ['I need an appointment','link'],['Can I get a fitting on Friday?','link'],['I want to book a bridal appointment for my sister and me','link'],
  ['Please book me in','link'],['I\'d love to book a try on','link'],['Can I request an appointment for next month?','link'],['May I book in for a consultation?','link'],
  // First audit
  ['Please contact me about my refund','form'],['Can I arrange a return for my dress?','form'],['Can I speak to someone about my order?','form'],
  ['Can I schedule a delivery for Friday?','form'],['I\'d like to arrange a refund','form'],['Can I book a table for 4?','form'],
  // Second audit
  ['Hi, I have an appointment tomorrow at 2, running late','form'],['I loved your look book, have you got it in ivory?','form'],['I have an appointment on Saturday, where do I park?','form'],
  // Third audit
  ['Is your look book in stock?','form'],['Do you have a look book a bride can take home?','form'],['Can I book a taxi from the station?','form'],
  ['Can I book a table at the cafe next door?','form'],['I need to book a holiday after the wedding','form'],['Can I make my fitting earlier?','form'],
  // Moving an appointment, contact requests, refusals and plain questions
  ['Can I push my appointment back?','form'],['Could we bring it forward?','form'],['Can I move my fitting to a different day?','form'],['Can my fitting be later in the day?','form'],
  ['Call me back please','form'],['Can I cancel my booking?','form'],['I don’t want to book yet','form'],['I\'m not ready to book','form'],['Can I book a delivery slot?','form'],
  ['Call me Jane','form'],['What time do you open?','form'],['Do you have the Aurora gown in ivory?','form'],['How long is a bridal appointment?','form'],
  ['I have a fitting next week, what should I bring?','form'],['Can I change my booking?','form'],['Can I get my booking details again?','form'],
  // Fourth audit
  ['I can\'t make my appointment on Saturday','form'],['Running late, will get to my fitting by 3','form'],['Did I book a fitting for 2 or 3?','form'],['I\'ve already booked a fitting, what should I bring?','form'],['Sorry, I can\'t make my fitting tomorrow','form'],
  ['Did you get my appointment request?','form'],['I\'m struggling to get to my appointment, is there a bus?','form'],['Can I get my fitting date confirmed by email?','form'],
  ['I want to make my appointment a bit longer, is that ok?','form'],['Could you send me the schedule for my fitting?','form'],['Can I get a visit from a seamstress at home?','form'],
  ['I need to arrange my appointment with the team, I already have one on Saturday','form'],
  ['Could I arrange a bridal appointment for June?','link'],['Can I book in please','link'],['I want to book for my daughter','link'],['Can I book online?','link'],
  ['Can I make a booking?','link'],['I\'d like to make a new booking','link'],
 ];
 assert.ok(cases.length>=40);
 const wrong=cases.filter(([text,want])=>(linkBookingAsked(text)?'link':'form')!==want).map(([text,want])=>want+': '+text);
 assert.deepEqual(wrong,[],'sentences with the wrong outcome');
});

test('provider down: under Book into our diary, a step set to Send my booking link still gives the saved link',async(t)=>{
 const before=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES=[before,'conversation_web_v1'].filter(Boolean).join(',');
 t.after(()=>{if(before===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=before;});
 const graph={nodes:[{id:'link',purpose:'Send the link',outcome:'booking_link'},{id:'plain',purpose:'Book'}],edges:[],routes:[{id:'r-link',label:'Link',entry:'link'},{id:'r-plain',label:'Plain',entry:'plain'}]};
 const diaryWithLink=choice('diary',{link_url:LINK,link_label:'Book a fitting'});
 assert.equal(providerBusyBooksByLink(live({workspace:{appointment_handling:diaryWithLink},graph,node:'link'}),{id:'c-synthetic'},'Can I book a fitting please?'),true);
 assert.equal(providerBusyBooksByLink(live({workspace:{appointment_handling:diaryWithLink},graph,node:'plain'}),{id:'c-synthetic'},'Can I book a fitting please?'),false,'other steps keep the form');
 assert.equal(providerBusyBooksByLink(live({workspace:{appointment_handling:choice('enquiry',{link_url:LINK})},graph,node:'link'}),{id:'c-synthetic'},'Can I book a fitting please?'),false,'never under Enquiry form only');
});

test('provider down: Enquiry form only and Book into our diary keep the busy line and the form; a question keeps the busy line',async()=>{
 for(const appointment_handling of [choice('enquiry',{link_url:LINK}),choice('diary',{link_url:LINK})]){
  await withRefusedLive({workspaceExtra:{appointment_handling}},async(ctx)=>{
   const {status,body}=await say(ctx,'Can I book a fitting please?');
   assert.equal(status,200);assert.equal(body.answer,PROVIDER_BUSY_LINE,appointment_handling.mode);assert.equal(body.answerStatus,'provider_busy');
   assert.equal(body.bd?.enquiryOnly,true,appointment_handling.mode+': the enquiry form');assert.equal(body.bd?.bookingLink,undefined);
  });
 }
 await withRefusedLive({workspaceExtra:{appointment_handling:linkChoice}},async(ctx)=>{
  const {status,body}=await say(ctx,'Do you have the Aurora gown in ivory?');
  assert.equal(status,200);assert.equal(body.answer,PROVIDER_BUSY_LINE,'not a booking request: the busy line as today');assert.equal(body.bd?.bookingLink,undefined);
 });
});


// The same writes checked against the schema directly, so a new state or field the real store would refuse fails here
// even where the in-memory store is used.
test('every Conversation write in a link-offer turn passes the store schema check',()=>withNonGuidedOrigin(async()=>{
 const replies=[{intent:'need_stated',answers:[]},{intent:'handoff_yes',answers:[{key:'handoff_interest',value:'yes',confidence:1}]}];let call=0;
 const ctx=await fixture({workspaceExtra:{appointment_handling:linkChoice},dynamicImports:true,extract:()=>replies[Math.min(call++,replies.length-1)]});
 // The in-memory store builds each table's methods when asked, so the check wraps the table lookup itself.
 const entities=ctx.service.entities,writes:any[]=[];
 (ctx.service as any).entities=new Proxy({},{get(_target,name:string){const table=entities[name];if(name!=='Conversation')return table;
  return {...table,create:async(value:any)=>{validate('Conversation',value);writes.push(value);return table.create(value);},update:async(id:string,patch:any)=>{validate('Conversation',patch);writes.push(patch);return table.update(id,patch);}};}});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 conversation.bd_pending_question={key:'handoff_interest',wording:'Would you like to book?',message_id:'m-offer'};conversation.bd_handoff='offered';
 const reply=await (await ctx.post(ctx.chat,{message:'Yes please',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(reply.bd?.bookingLink,{url:LINK,label:'Book a fitting'},JSON.stringify(reply));
 assert.ok(writes.some(patch=>patch.bd_state==='link_offered'),'the link offer was written through the checked store');
 assert.doesNotThrow(()=>validate('Conversation',{bd_state:'link_offered',booking_link_offered_at:new Date().toISOString(),booking_link_clicked_at:new Date().toISOString()}));
 assert.throws(()=>validate('Conversation',{bd_state:'not_a_state'}),/Invalid value for bd_state/,'the check is real');
 for(const state of ['link_offered','details_required','requested'])assert.ok(schemas.Conversation.properties.bd_state.enum.includes(state),state);
}));

test('voice: the link goes in the chat as a button and the address is never said',async()=>{
 const call=live({workspace:{appointment_handling:linkChoice},channel:'voice'});
 assert.equal(call.previewBooking('Can I book a fitting please?').method,'booking_link','Live voice knows its line before the step is saved');
 const offered=await call.run('booking_options',{});
 assert.equal(offered.method,'booking_link');assert.ok(offered.tell_visitor.includes(VOICE_LINK_LINE));assert.match(offered.tell_visitor,/Never read out, spell out or describe the web address/);
 assert.ok(!offered.tell_visitor.includes(LINK)&&!/https?:/.test(offered.tell_visitor));
 assert.deepEqual(call.bd.bookingLink,{url:LINK,label:'Book a fitting'},'the widget shows the same Book button during the call');
 assert.equal(bookingLine(offered,'voice'),VOICE_LINK_LINE);assert.match(VOICE_LINK_LINE,/booking button in the chat on your screen/);assert.ok(!/https?:|www\.|\.invalid/.test(VOICE_LINK_LINE));
 const rules=buildInstructions({workspace:{business_name:'Ivory Lane'},channel:'voice',booking:call.booking});
 assert.ok(rules.includes(VOICE_LINK_RULE)&&!rules.includes(LINK),'the voice rules say what to do and never carry the address');
 assert.ok(!buildInstructions({workspace:{business_name:'Ivory Lane'},channel:'text',booking:call.booking}).includes(VOICE_LINK_RULE));
 for(const text of [VOICE_LINK_LINE,VOICE_LINK_RULE])assert.doesNotMatch(text,/—/);
});

test('voice through the older engine: the spoken reply points to the button, never the address',()=>withNonGuidedOrigin(async()=>{
 const replies=[{intent:'need_stated',answers:[]},{intent:'handoff_yes',answers:[{key:'handoff_interest',value:'yes',confidence:1}]}];let call=0;
 const ctx=await fixture({workspaceExtra:{appointment_handling:linkChoice},dynamicImports:true,extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?',inputMode:'voice'})).json();
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 conversation.bd_pending_question={key:'handoff_interest',wording:'Would you like to book?',message_id:'m-offer'};conversation.bd_handoff='offered';
 const reply=await (await ctx.post(ctx.chat,{message:'Yes please',inputMode:'voice',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(reply.bd?.bookingLink,{url:LINK,label:'Book a fitting'});
 assert.equal(reply.answer,VOICE_LINK_LINE);assert.ok(!reply.answer.includes('http'));
}));

test('fallbacks: a visitor always has a way to book',async()=>{
 // Send my booking link with no usable address: the enquiry form, no times.
 const noLink=live({workspace:{appointment_handling:choice('link')}});const result=await noLink.run('booking_options',{});
 assert.equal(result.method,'callback_request');assert.equal(noLink.bd.enquiryOnly,true);assert.notEqual(noLink.bd.bookable,true);
 assert.equal(bookingMethod(bookingSettings({appointment_handling:choice('link',{link_url:'http://bookings.example.invalid/x'})},{},INTERNAL)).method,'callback_request','a stored http address is never used');
 // Send my booking link with an Outlook diary connected, and while that diary needs reconnecting: still the link
 // (callback-schema.ts bookingLinkAllowed: a chosen link does not depend on the diary).
 assert.equal(bookingMethod(bookingSettings({appointment_handling:linkChoice},{},{provider:'outlook',version:1})).method,'booking_link');
 assert.equal(bookingMethod(bookingSettings({appointment_handling:linkChoice,calendar_health:{state:'reconnect_needed'}},{},{provider:'outlook',version:1})).method,'booking_link');
 // Book into our diary while the diary needs reconnecting: the enquiry form; the choice is kept.
 const fallen={appointment_handling:choice('diary'),calendar_health:{state:'reconnect_needed'}};
 assert.equal(appointmentHandling(fallen,{provider:'outlook',version:1}),'enquiry');assert.equal(bookingChoice(fallen,{},{provider:'outlook'}),'diary');
 const broken=live({workspace:fallen,config:{provider:'outlook',version:1}});await broken.run('booking_options',{});
 assert.equal(broken.bd.enquiryOnly,true);assert.notEqual(broken.bd.bookable,true);
 // The calendar option cannot be chosen until a diary is published and readable: nothing changes and the reason is given.
 const {set,saved}=await handlingModule();
 await assert.rejects(set({},'diary',{published:null}),(error:any)=>error.status===409&&/Connect your Outlook diary/.test(error.message));
 await assert.rejects(set({},'diary',{testRead:async()=>{throw Error('unreadable');}}),(error:any)=>error.status===409&&/could not read/.test(error.message));
 assert.equal(saved.length,0);
 const {handlingStatus}=(await handlingModule()).mod;
 const status=handlingStatus({},null,null);assert.equal(status.provider,'','no diary: the calendar option is shown as not available yet');assert.match(status.diaryReason,/Connect your Outlook diary/);
});

test('an http, invalid or missing booking link is refused and nothing is saved',async()=>{
 const {set,saved,audits}=await handlingModule();
 for(const url of ['http://bookings.example.invalid/x','javascript:alert(1)','https://user:pass@bookings.example.invalid/x','bookings.example.invalid','https://localhost/x']){
  await assert.rejects(set({},'link',{link:{url,label:'Book'}}),(error:any)=>error.status===400&&/starting https:\/\//.test(error.message),url);
 }
 // A booking page must be public: an IP address in any notation, localhost, a name ending in a dot, a single-label name
 // or a private-network name is refused, on the server and on the screen alike, with a clear message.
 const PRIVATE=['https://127.0.0.1/book','https://2130706433/book','https://0x7f.1/book','https://10.0.0.8/book','https://[::1]/book','https://[fe80::1]/book','https://localhost/book','https://localhost./book',
  'https://bookings.example.com./book','https://bookings/book','https://salon.local/book','https://diary.internal/book','https://app.localhost/book','https://router.lan/book'];
 for(const url of PRIVATE){
  assert.equal(bookingLinkUrl(url),'',url);
  await assert.rejects(set({},'link',{link:{url,label:'Book'}}),(error:any)=>error.status===400&&/public booking page address/.test(error.message)&&/IP address/.test(error.message),url);
 }
 for(const host of ['127.0.0.1','[::1]','localhost','localhost.','bookings','salon.local','x.internal','x.localhost','x.lan','1.2.3.4'])assert.equal(privateBookingHost(host),true,host);
 for(const host of ['bookings.example.com','cal.com','123.example.co.uk'])assert.equal(privateBookingHost(host),false,host);
 assert.equal(bookingLinkUrl('https://book.example.co.uk/fittings?type=bridal'),'https://book.example.co.uk/fittings?type=bridal');
 // The screen check mirrors the server's (read from the component source, as the gate cannot render JSX).
 const source=fs.readFileSync('src/components/calendar/AppointmentHandling.jsx','utf8');
 const pick=(name:string)=>{const found=source.match(new RegExp('^(?:export )?const '+name+'=([^\\r\\n]+);\\r?$','m'));assert.ok(found,name);return found![1];};
 const linkProblem=new Function(`const PRIVATE_SUFFIXES=${pick('PRIVATE_SUFFIXES')};const NUMERIC_LABEL=${pick('NUMERIC_LABEL')};const privateLinkHost=${pick('privateLinkHost')};
  const LINK_NOT_SECURE=${pick('LINK_NOT_SECURE')};const LINK_NOT_PUBLIC=${pick('LINK_NOT_PUBLIC')};return ${pick('linkProblem')};`)() as (value:string)=>string;
 for(const url of PRIVATE)assert.match(linkProblem(url),/public booking page address/,url);
 assert.equal(linkProblem('http://bookings.example.com/x'),'Use the full secure address, starting https://');assert.equal(linkProblem(LINK),'');
 await assert.rejects(set({},'link'),(error:any)=>error.status===400,'no address at all');
 await assert.rejects(set({},'enquiry',{link:{url:'http://bookings.example.invalid/x'}}),(error:any)=>error.status===400,'an http address is refused with any choice');
 assert.equal(saved.length,0);assert.equal(audits.length,0);
 await assert.rejects(set({},'teleport'),(error:any)=>error.status===400);
});

test('the choice is saved per workspace, with who and when, and audited',async()=>{
 const {set,saved,audits}=await handlingModule();
 // The button wording is kept to 60 characters on the server, and the screen field allows no more.
 assert.equal(bookingLinkLabel('B'.repeat(80)).length,60);assert.equal(bookingLinkLabel('  '),'Book your appointment');
 assert.match(fs.readFileSync('src/components/calendar/AppointmentHandling.jsx','utf8'),/placeholder="Book your appointment" value=\{linkLabel\} maxLength=\{60\}/);
 assert.equal((await set({},'link',{link:{url:LINK,label:'W'.repeat(75)}})).link.label.length,60);saved.length=0;audits.length=0;
 const status=await set({},'link',{link:{url:LINK+'  ',label:'  Book a   fitting '}});
 assert.deepEqual({...saved[0].appointment_handling,changed_at:'t'},{schema:2,mode:'link',link_url:LINK,link_label:'Book a fitting',changed_at:'t',changed_by:'owner@example.invalid'});
 assert.ok(Number.isFinite(Date.parse(saved[0].appointment_handling.changed_at)),'when it was changed');
 assert.equal(status.choice,'link');assert.equal(status.linkReady,true);assert.deepEqual(status.link,{url:LINK,label:'Book a fitting'});assert.equal(status.bookingLink,true);
 assert.equal(audits[0].action,'appointment_handling.set');assert.equal(audits[0].after.choice,'link');assert.equal(audits[0].after.link,LINK);
 // Switching to the form keeps the link for later (and for no step: Enquiry form only offers no link anywhere).
 const back=await set({appointment_handling:saved[0].appointment_handling},'enquiry');
 assert.equal(back.choice,'enquiry');assert.equal(saved[1].appointment_handling.link_url,LINK);assert.equal(audits[1].before.choice,'link');assert.equal(audits[1].after.choice,'enquiry');
 assert.equal(bookingSettings({appointment_handling:saved[1].appointment_handling},{},INTERNAL).booking_link_url,'');
 // A link already saved: choosing Send my booking link again needs no address.
 assert.equal((await set({appointment_handling:saved[1].appointment_handling},'link')).choice,'link');
 // The Command Centre shows one setting with the three options, the link fields and the calendar marked unavailable.
 const screen=fs.readFileSync('src/components/calendar/AppointmentHandling.jsx','utf8');
 for(const text of ['Enquiry form only','Collect details with a form (your team confirms)','Book into our Outlook diary','Send my booking link','Send your booking link','Booking page address','Button wording','Not available yet','Use the full secure address, starting https://'])assert.ok(screen.includes(text),text);
 assert.doesNotMatch(screen,/—/);
 assert.match(screen,/selected==='diary'&&handling\.link\?\.url&&<p[^>]*data-diary-saved-link[^>]*>Saved booking link \(read only\)/,'under Book into our diary the saved link is shown, read only');
 assert.match(screen,/Steps in your conversation flow set to Send booking link still use it/);
 const card=fs.readFileSync('src/components/bd/BdHandoffSettings.jsx','utf8');
 assert.ok(card.includes('<AppointmentHandling')&&!card.includes('name="booking-method"'),'How visitors book shows the one setting, not a second method choice');
});

test('the per-step override offers the same three, within the business-wide choice',async(t)=>{
 // Conversation flows are a tenant capability: switched on for this test only.
 const before=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES=[before,'conversation_web_v1'].filter(Boolean).join(',');
 t.after(()=>{if(before===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=before;});
 assert.ok(live({workspace:{appointment_handling:linkChoice},graph:{nodes:[{id:'a',purpose:'A'}],edges:[],routes:[{id:'r-a',label:'A',entry:'a'}]},node:'a'}).graph,'the flow is in use');
 const graph={nodes:[{id:'collect',purpose:'Collect details',outcome:'callback_request'},{id:'times',purpose:'Offer times',outcome:'calendar'},{id:'link',purpose:'Send the link',outcome:'booking_link'},{id:'plain',purpose:'Book'}],edges:[],
  routes:[{id:'r-collect',label:'Collect',entry:'collect'},{id:'r-times',label:'Times',entry:'times'},{id:'r-link',label:'Link',entry:'link'},{id:'r-plain',label:'Plain',entry:'plain'}]};
 const at=async(appointment_handling:any,node:string,meta:any={booking_mode:'callback_request'})=>{const tools=live({workspace:{appointment_handling},graph,node,meta});const result=await tools.run('booking_options',{});return {tools,result};};
 // Send my booking link business-wide: link steps and plain steps give the link; a collect step gives the form; a
 // times step cannot offer times (the diary is not the choice) and gives the form.
 assert.equal((await at(linkChoice,'link')).result.method,'booking_link');
 assert.equal((await at(linkChoice,'plain')).result.method,'booking_link');
 const collect=await at(linkChoice,'collect');assert.equal(collect.result.method,'callback_request');assert.equal(collect.tools.bd.enquiryOnly,true);
 const times=await at(linkChoice,'times');assert.equal(times.result.method,'callback_request');assert.notEqual(times.tools.bd.bookable,true);
 // Book into our diary: a link step gives the saved link, a collect step the form, other steps the diary.
 const diaryWithLink=choice('diary',{link_url:LINK,link_label:'Book a fitting'});
 assert.deepEqual((await at(diaryWithLink,'link')).tools.bd.bookingLink,{url:LINK,label:'Book a fitting'});
 assert.equal((await at(diaryWithLink,'plain')).tools.bd.bookable,true);
 assert.equal((await at(diaryWithLink,'collect')).tools.bd.enquiryOnly,true);
 assert.equal((await at(choice('diary'),'link')).result.method,'callback_request','a link step with no saved link gives the form');
 // Live voice's early look at the step (previewBooking, live-chat.ts) agrees: a link step under Enquiry form only gives the form.
 assert.equal(live({workspace:{appointment_handling:choice('enquiry',{link_url:LINK})},graph,node:'link'}).previewBooking('Can I book a fitting please?').method,'callback_request');
 // Gate case (booking-link re-audit): the raw Enquiry setup still carries a link (booking_mode booking_link, as saved
 // before the one setting). previewBooking reads the same settings as booking(), not engagement.meta, so the link step
 // under Enquiry form only still previews as the form. Reading engagement.meta (the old code) previews the link here.
 const rawLinkMeta={booking_mode:'booking_link',booking_link_url:LINK,booking_link_label:'Book a fitting'};
 const enquiryLinkStep=live({workspace:{appointment_handling:choice('enquiry',{link_url:LINK})},graph,node:'link',meta:rawLinkMeta});
 assert.equal(enquiryLinkStep.previewBooking('Can I book a fitting please?').method,'callback_request','the preview agrees with booking_options under Enquiry form only');
 assert.equal((await enquiryLinkStep.run('booking_options',{})).method,'callback_request');
 // Enquiry form only: every step gives the form, no times and no link.
 for(const node of ['collect','times','link','plain']){const {tools,result}=await at(choice('enquiry',{link_url:LINK}),node);assert.equal(result.method,'callback_request',node);assert.equal(tools.bd.enquiryOnly,true,node);assert.equal(tools.bd.bookingLink,undefined,node);}
 // The step editor offers the same three, named as the business-wide setting names them.
 const {OUTCOME_LABELS}=await import('../../src/lib/conversationFlow.js');
 assert.deepEqual(Object.keys(OUTCOME_LABELS),['','callback_request','calendar','booking_link']);
 assert.match(OUTCOME_LABELS.booking_link,/Send my booking link/);assert.match(OUTCOME_LABELS.calendar,/Book into our diary/);assert.match(OUTCOME_LABELS.callback_request,/enquiry form/);
});

test('older saved settings still work and are shown as the choice they were',async()=>{
 const oldLink={booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:OLD_LINK,booking_link_label:'Book online'};
 // "Send my booking link" saved in Enquiry setup, nothing chosen, no diary: the link, as before.
 assert.equal(bookingChoice({},oldLink,undefined),'link');
 assert.equal((await live({workspace:{},config:undefined,meta:oldLink}).run('booking_options',{})).method,'booking_link');
 // The old diary switch with the old link: the link, as before (the diary record has no schema).
 assert.equal(bookingChoice({appointment_handling:{mode:'diary'}},oldLink,{provider:'outlook'}),'link');
 assert.deepEqual(bookingMethod(bookingSettings({appointment_handling:{mode:'diary'}},oldLink,{provider:'outlook',version:1})),{method:'booking_link',url:OLD_LINK,label:'Book online'});
 // The old Enquiry form only switch, or a connected diary's default: no link, as before.
 assert.equal(bookingChoice({appointment_handling:{mode:'enquiry'}},oldLink,INTERNAL),'enquiry');
 assert.notEqual((await live({workspace:{appointment_handling:{mode:'enquiry'}},meta:oldLink}).run('booking_options',{})).method,'booking_link');
 assert.equal(bookingChoice({},oldLink,{provider:'outlook'}),'enquiry');
 // Nothing saved at all: the internal calendar offers times, a connected diary gets the form.
 assert.equal(bookingChoice({},{},INTERNAL),'diary');assert.equal(bookingChoice({},{booking_mode:'calendar'},{provider:'google-calendar'}),'enquiry');
 // Once the one setting is saved it wins over the old link: Book into our diary turns the business-wide link off, and
 // the old address is moved onto the choice when Send my booking link is chosen without typing it again.
 const diaryNow=bookingSettings({appointment_handling:choice('diary')},oldLink,INTERNAL);
 assert.equal(diaryNow.booking_mode,'callback_request');assert.equal(diaryNow.booking_link_url,OLD_LINK,'kept for a flow step that sends the link');
 const {set,saved}=await handlingModule();
 const moved=await set({},'link',{meta:oldLink});
 assert.equal(saved[0].appointment_handling.link_url,OLD_LINK);assert.equal(saved[0].appointment_handling.link_label,'Book online');assert.equal(moved.choice,'link');
 const status=(await handlingModule()).mod.handlingStatus({},null,oldLink);assert.equal(status.choice,'link','the Command Centre shows the old link as the choice');assert.equal(status.chosen,'');
});

test('help says how the three options work, in plain UK English',async()=>{
 const articles=JSON.parse(fs.readFileSync('server/content/engage-help.json','utf8'));
 // Build six (15/12/2026): how-visitors-book and conversations were reviewed again for the assistant pace and for
 // sources being shown only to the business, so their review date is pinned to that day; the others are unchanged.
 // Build 6.1 (16/12/2026): how-visitors-book, flowchart-step-types and design-your-conversations were reviewed again for
 // the simple Conversation Web editor (the Flow tab is now the Flowchart under More options), so their date is that day.
 // Build 6.1 (16/12/2026): conversations was reviewed again for the Source line under each reply (who sees it, the area,
 // record and UK time, General answer and Source not recorded), so its date moves to that day.
 const reviewed:Record<string,string>={'how-visitors-book':'2026-12-16',conversations:'2026-12-16','flowchart-step-types':'2026-12-16','design-your-conversations':'2026-12-16'};
 const body=(key:string)=>{const article=articles.find((a:any)=>a.key===key);assert.ok(article,key);assert.equal(article.reviewed_at,reviewed[key]||'2026-12-09',key);return article.body as string;};
 const book=body('how-visitors-book');
 for(const text of ['one setting with three options','collect details with a form (your team confirms)','Save booking link','must start https://','Nothing about the visitor is added to the address',VOICE_LINK_LINE,'never reads out the address','Booking link opened'])assert.ok(book.includes(text),text);
 assert.match(body('calendar-appointment-handling'),/Choose one of three options: Enquiry form only, Book into our Outlook diary or Send my booking link/);
 assert.match(body('conversations'),/Booking link sent/);
 // Extended (09/12/2026): the outage branch is new behaviour, so the help must say the link is still offered then.
 assert.match(book,/still offered when the assistant is briefly unavailable/);
 assert.match(book,/Under Book into our diary visitors get the enquiry form at those times, unless the step they are on is set to Send my booking link/);
 assert.match(body('flowchart-step-types'),/not offered while Enquiry form only is chosen, or while nothing has been chosen and an Outlook or Google diary is connected/);
 assert.match(book,/Until a diary is connected and published, this option says Not available yet and why\. Engage reads the diary when you choose the option/);
 assert.match(book,/a step set to Send my booking link gives the booking link you saved earlier\. While Book into our diary is chosen, that saved link is shown under the option, read only/);
 assert.match(book,/an IP address, localhost or an address only used on your own network/);
 assert.match(body('calendar-appointment-handling'),/shown under that option, read only: conversation flow steps set to Send my booking link still give it/);
 for(const key of ['how-visitors-book','calendar-appointment-handling','conversations','flowchart-step-types','design-your-conversations','enquiry-publishing','troubleshoot-missing-times']){
  const text=body(key);assert.doesNotMatch(text,/—/,key);
  assert.doesNotMatch(text,/\b(?:delve|leverage|robust|seamless|pivotal|crucial|comprehensive|empower|solutions|reach out)\b/i,key);
 }
});
