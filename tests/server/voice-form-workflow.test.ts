import * as scope from '../../server/shared/approved-scope.ts';
import * as team from '../../server/shared/team-handover.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './helpers/load-source.ts';
import * as errors from '../../server/runtime/errors.ts';
import * as form from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
import {findWorkspaceByKey} from '../../server/shared/access.ts';
import {validVoiceSession} from '../../server/shared/voice.ts';
import {digestToken} from '../../server/shared/guardrails.ts';
import {handoffQualification} from '../../server/shared/handoff.ts';
import {asksToSayDetails} from '../../server/shared/live-form.ts';
// AT49 wiring: booking actions are replaced per test; the real service is covered in booking-actions.test.ts.
import {CANCEL_BOOKING_REQUEST,RESEND_CONFIRMATION_REQUEST} from '../../server/shared/callback-service.ts';
// The fixture binds these when it loads, so they forward to bookingImpl, which each test sets.
const bookingImpl:any={};
// RC2.1 form rule tests: when set, the business reply chatWithAgent gives for this turn (the default otherwise).
const chatImpl:any={};
const callbackActions:any={CANCEL_BOOKING_REQUEST,RESEND_CONFIRMATION_REQUEST,visitorBooking:(...args:any[])=>bookingImpl.visitorBooking(...args),cancelVisitorBooking:(...args:any[])=>bookingImpl.cancelVisitorBooking(...args),resendVisitorConfirmation:(...args:any[])=>bookingImpl.resendVisitorConfirmation(...args)};
async function fixture(goal='qualify_and_book',slots=[],needKey='need'){
 let serial=0,current=true,interruptFinal=false,loseResponse=false,dropBefore=false,writes=0,parsePause:any=null,resolveParse:any=null;
 const workspace={id:'A',embed_key:'public-synthetic-key',status:'active',owner_email:'owner@example.invalid',access_version:'one'},config={...DEFAULT_CALLBACK,provider:slots.length?'internal':'manual',fields:[]};
 // RC2.1: in a call the on-screen form is pointed to and the spoken form starts only once the visitor has chosen to
 // give their details aloud. These tests are about the spoken form itself, so the visitor here has made that choice;
 // without it the fixture tested a start that the form rule no longer allows (the fixture was wrong, not the form).
 const conversation={voice_details_aloud:true,id:'thread',workspace_id:'A',access_version:'one',expires_at:new Date(Date.now()+86400000).toISOString(),session_digest:await digestToken('synthetic-secret'),callback_config:config,bd_state:'details_required',bd_handoff:'accepted',approved_handoff_source_id:'service-source',approved_handoff_scope_key:'service-passage',approved_handoff_subject_message_id:'',guided_request_type:'callback',message_count:0};
 const tables:any={Workspace:[workspace],Conversation:[conversation],KnowledgeSource:[{id:'service-source',workspace_id:'A',status:'ready',approved:true}],Message:[]};
 const matches=(row,q)=>Object.entries(q).every(([key,value]:any)=>value&&typeof value==='object'?Object.entries(value).every(([op,v]:any)=>op==='$gte'?row[key]>=v:op==='$ne'?row[key]!==v:false):row[key]===value);
 const entity=(name:string)=>({get:async id=>{const row=tables[name]?.find(row=>row.id===id);if(!row)throw Error('not found');return structuredClone(row);},filter:async(q:any)=>(tables[name]||[]).filter(row=>matches(row,q)).map(row=>structuredClone(row)),create:async values=>{const row={...structuredClone(values),id:'row'+ ++serial,created_date:new Date().toISOString()};(tables[name]??=[]).push(row);if(interruptFinal&&values.role==='visitor'&&values.content==='Yes, please send it.')current=false;return structuredClone(row);},update:async(id,values)=>{const row=tables[name].find(row=>row.id===id);Object.assign(row,structuredClone(values));return structuredClone(row);},delete:async id=>{tables[name]=(tables[name]||[]).filter(row=>row.id!==id);}});
 const client={asServiceRole:{entities:new Proxy({},{get:(_,key:string)=>entity(key)})}};
 const known={[needKey]:'A garden office',buying_stage:'ready',timeframe:'soon'};
 const submissions:any[]=[],receipts=new Map();
 const callback=async req=>{if(dropBefore){dropBefore=false;throw Error('Synthetic network failure before the provider received the request');}const body=await req.json();submissions.push(body);let result=receipts.get(body.idempotencyKey);if(!result){writes++;result={requestId:'request-'+writes,status:'New',message:'Your callback request has been saved. The team will contact you to arrange a time.'};receipts.set(body.idempotencyKey,result);conversation.callback_request_ids=[result.requestId];conversation.bd_state='requested';}if(loseResponse){loseResponse=false;return Response.json({error:'Synthetic lost response'},{status:502});}return Response.json(result);};
 const deps:any={'../../shared/approved-scope.ts':scope,'../../shared/team-handover.ts':team,
 '../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{entity,atomic:async(_key,fn)=>fn()},'../../runtime/errors.ts':errors,
 '../../shared/access.ts':{findWorkspaceByKey},'../../shared/guardrails.ts':{widgetAccess:async(_client,_ws,_req,origin)=>origin==='https://demo.example.invalid'},'../../shared/voice.ts':{validVoiceSession},
 '../../shared/bd.ts':{knownAnswers:async()=>({map:known})},'../../shared/handoff.ts':{handoffConfig:async()=>({meta:{},behaviour:{goal},questions:[{key:needKey,topic:'Intent',required_mode:'required_qualification'}]}),handoffQualification},
 '../../shared/ai.ts':{generateEvidence:async(_s,_w,request)=>{if(parsePause)await parsePause;if(request.prompt.includes('\nOFFERED '))return {starts:slots.map(slot=>slot.start)};const data=JSON.parse(request.prompt.split('\nDATA ')[1]),text=data.utterance;return {intent:text.startsWith('business:')?'business_question':text==='skip'?'skip':'value',field:data.field?.key||'',value:text,values:[],raw:text};}},
 '../../shared/knowledge-review.ts':{knowledgeReviewTurn:async(_req,body)=>body.testHarness&&body.message.toLowerCase()==='review knowledge'?Response.json({answer:'Opening Knowledge review.',knowledgeReview:true}):null},
 '../../shared/voice-form.ts':form,'../../shared/callback-service.ts':{...callbackActions,offerSlots:async()=>({slots})},'../../shared/callback-config.ts':{callbackSnapshot:async()=>config},
 '../chatWithAgent/entry.ts':{default:async req=>{const sent=await req.json(),text=sent.message;if(chatImpl.reply)return Response.json({conversationId:conversation.id,sessionToken:'synthetic-secret',sources:[],grounded:false,answerStatus:'answered',...chatImpl.reply(sent,tables)});return Response.json({answer:text==='business:unclear'?'Which service do you mean?':'Ordinary answer',answerStatus:text==='business:unclear'?'clarification':'answered',conversationId:conversation.id,sessionToken:'synthetic-secret',bd:null});}},'../manageCallbacks/entry.ts':{default:callback},'../manageLeadRequest/entry.ts':{default:async req=>{submissions.push(await req.json());writes++;return Response.json({id:'appointment-request',message:'Your appointment request has been saved. The team will confirm a time.'});}},
 };
 const {conversationTurn:handler,eligibleForm}=await loadSource('server/functions/converseWithAgent/entry.ts',deps);
 const call=async(message,extra={},control={})=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/converseWithAgent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:workspace.embed_key,hostOrigin:'https://demo.example.invalid',conversationId:conversation.id,sessionToken:'synthetic-secret',message,turnId:crypto.randomUUID(),inputMode:'voice',...extra})}),control);return {status:response.status,data:await response.json()};};
 const collect=async(kind='callback',checkAll=true)=>{conversation.guided_request_type=kind;for(const text of ['Yes','Alex Example','alex at example dot invalid','plus four four seven seven double zero nine double zero one two three','skip']){const result=await call(text);assert.equal(result.status,200,JSON.stringify(result));}if(kind==='callback'&&conversation.voice_form.phase==='field')await call('skip');if(conversation.voice_form.phase==='preference')await call('Friday morning');assert.equal(conversation.voice_form.phase,'review');};
 return {workspace,conversation,tables,submissions,call,collect,known,prepareCurrentForm:()=>eligibleForm(client.asServiceRole,workspace,conversation),get writes(){return writes;},isCurrent:()=>current,interruptFinal(){interruptFinal=true;},loseResponse(){loseResponse=true;},dropBeforeCommit(){dropBefore=true;},pause(){parsePause=new Promise(resolve=>resolveParse=resolve);},resume(){parsePause=null;resolveParse();},stop(){current=false;}};
}
test('spoken callback details are tenant/session-bound and no request is written before final review',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  const f=await fixture();assert.equal((await f.call('Yes',{sessionToken:'wrong'})).status,403);assert.equal((await f.call('Yes',{key:'other-customer-key'})).status,403);
  await f.collect();assert.equal((await f.call('Yes, please send it.',{formVersion:0})).status,409);assert.equal(f.writes,0);const result=await f.call('Yes, please send it.');assert.equal(result.status,200);assert.equal(f.writes,1);assert.equal(result.data.bd.voiceForm.phase,'complete');assert.equal(f.submissions[0].confirmed,true);assert.equal(f.submissions[0].consent,true);assert.equal(f.submissions[0].marketingOptIn,false);assert.equal(f.submissions[0].email,'alex@example.invalid');
  await f.call('Yes');assert.equal(f.writes,1);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('lost submission responses retry the same callback without creating duplicates',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture();await f.collect();f.loseResponse();let result=await f.call('Yes, please send it.');assert.equal(result.data.bd.voiceForm.phase,'confirm');assert.equal(f.writes,1);result=await f.call('Yes, please send it.');assert.equal(result.data.bd.voiceForm.phase,'complete');assert.equal(f.writes,1);assert.equal(f.submissions[0].idempotencyKey,f.submissions[1].idempotencyKey);}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('an interrupted final confirmation cannot submit and an interrupted extraction cannot overwrite a newer answer',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  const f=await fixture();await f.collect();f.interruptFinal();const result=await f.call('Yes, please send it.',{},{isCurrent:f.isCurrent});assert.equal(result.status,409);assert.equal(f.writes,0);assert.equal(f.conversation.voice_form.phase,'confirm');
  const g=await fixture();await g.call('Yes');g.pause();const request=g.call('Stale name',{},{isCurrent:g.isCurrent});await new Promise(resolve=>setTimeout(resolve,5));g.stop();g.resume();assert.equal((await request).status,409);assert.equal(g.conversation.voice_form.values.name,undefined);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('spoken appointment details use the existing request workflow and do not claim a reserved appointment',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture();await f.collect('appointment');const result=await f.call('Yes, please send it.');assert.equal(f.writes,1);assert.equal(f.submissions[0].requestType,'booking');assert.equal(f.submissions[0].source,'bd');assert.equal(f.submissions[0].timezone,'Europe/London');assert.match(result.data.answer,/team will confirm a time/);}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});

test('an active verified enquiry can start a booking later without re-asking its subject',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 try{
  const f=await fixture('qualify_and_book',[],'different_need');
  const stored=f.tables.Conversation[0];
  const activeScope={...stored,bd_handoff:'',bd_booking_requested:false};
  const service={entities:{KnowledgeSource:{get:async()=>f.tables.KnowledgeSource[0],filter:async()=>[]}}};
  assert.equal(await scope.hasActiveHandoffScope(service,f.workspace,activeScope),true);
  assert.equal(await scope.hasApprovedHandoff(service,f.workspace,activeScope),false);
  f.tables.KnowledgeSource[0].archived=true;
  assert.equal(await scope.hasActiveHandoffScope(service,f.workspace,activeScope),false);
  f.tables.KnowledgeSource[0].archived=false;
  const oldTurn={id:'subject',workspace_id:'A',conversation_id:'thread',role:'visitor',content:'I am looking for a wedding dress'};
  f.tables.Message.push(oldTurn);
  stored.approved_handoff_subject_message_id=oldTurn.id;
  stored.guided_request_type='appointment';
  f.known.different_need='';
  const prepared=await f.prepareCurrentForm();
  assert.equal(prepared.values.details,oldTurn.content);
  assert.equal(prepared.consent,false);
  assert.equal(f.writes,0);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});

test('an appointment reuses the stated enquiry and holds review until explicit confirmation',async()=>{
 const originalOrigin=process.env.PUBLIC_ORIGIN;
 process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 try{
  const f=await fixture();
  f.conversation.guided_request_type='appointment';
  f.conversation.callback_config.fields=[
   {key:'handover_enquiry',label:'What is your enruiry?',type:'long_text',required:true,max_length:300,condition:{key:'name',equals:'Alex Example'}},
   {key:'handover_guest_count',label:'How many guests are you bringing?',type:'short_text',required:true,max_length:20},
  ];
  f.tables.Message.push({id:'need-1',workspace_id:'A',conversation_id:'thread',role:'visitor',content:'I’d like to book a first visit for A garden office.'});
  await f.call('Yes');
  assert.equal(f.conversation.voice_form.values.handover_enquiry,undefined);
  for(const value of ['Alex Example','alex at example dot invalid','07700 900123'])await f.call(value);
  assert.equal(f.conversation.voice_form.values.handover_enquiry,'A garden office');
  assert.match((await f.call('Two')).data.answer,/day and time/);
  await f.call('skip');
  const before=structuredClone(f.conversation.voice_form);
  assert.equal(before.phase,'review');
  const hold=await f.call('Hold on, please don’t book it yet. I need to check.');
  assert.match(hold.data.answer,/Take your time/);
  assert.equal(hold.data.bd.voiceForm.phase,'review');
  assert.deepEqual(f.conversation.voice_form.values,before.values);
  assert.equal(f.conversation.voice_form.reviewHash,before.reviewHash);
  assert.equal(f.writes,0);
  await f.call('Okay.');
  assert.equal(f.writes,0);
  await f.call('Hold on, my email is alex.corrected@example.invalid.');
  assert.equal(f.conversation.voice_form.values.email,'alex.corrected@example.invalid');
  assert.equal(f.writes,0);
  assert.equal((await f.call('Yes, please send it.')).status,200);
  assert.equal(f.writes,1);
 }finally{
  if(originalOrigin===undefined)delete process.env.PUBLIC_ORIGIN;
  else process.env.PUBLIC_ORIGIN=originalOrigin;
 }
});

test('a request form pauses to understand a business question before asking its next field',async()=>{const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture();await f.call('Yes');let result=await f.call('business:unclear');assert.equal(result.data.answer,'Which service do you mean?');assert.equal(result.data.bd.voiceForm.question,'Which service do you mean?');assert.deepEqual(result.data.bd.voiceForm.choices,[]);assert.equal(f.conversation.voice_form.pausedBusiness,true);result=await f.call('Conveyancing');assert.equal(result.data.answer,'Ordinary answer');assert.equal(f.conversation.voice_form.values.name,undefined,'clarification answer must not be captured as a name');assert.equal(f.conversation.voice_form.pausedBusiness,false);assert.match(result.data.bd.voiceForm.question,/name, email address and phone number/);assert.equal(f.writes,0);}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}});

test('a realistic correction replay reaches one final submission without losing corrected contact details',async()=>{const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture();await f.collect('callback',false);let result=await f.call("No, it’s Jordan Example");assert.equal(result.data.bd.voiceForm.fields.find(field=>field.key==='name').value,'Jordan Example');assert.match(result.data.answer,/callback details/);result=await f.call('Email address');assert.match(result.data.answer,/correct email/);result=await f.call('jordan dot example three six five at example dot invalid');assert.equal(result.data.bd.voiceForm.fields.find(field=>field.key==='email').value,'jordan.example365@example.invalid');assert.equal(f.conversation.voice_form.phase,'review');assert.equal(f.writes,0);result=await f.call('Yes, please send it.');assert.equal(f.writes,1);assert.equal(f.submissions[0].name,'Jordan Example');assert.equal(f.submissions[0].email,'jordan.example365@example.invalid');assert.equal(result.data.bd.voiceForm.phase,'complete');}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}});

test('qualify and pass to the team cannot silently reserve an internal calendar slot',async()=>{const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture('qualify_only');f.conversation.callback_config.provider='internal';f.conversation.callback_config.host_account_id='internal:A';const result=await f.call('Yes');assert.equal(result.status,200);assert.equal(f.conversation.voice_form.config.provider,'manual');assert.equal(f.conversation.voice_form.config.host_account_id,'');assert.equal(f.writes,0);}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}});


test('a callback asks for the visitor preference then submits the confirmed calendar slot once',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  // The slot must be in the future, or the form rightly refuses it: a Tuesday at least a week ahead, 10am UK time.
  const day=new Date();day.setUTCDate(day.getUTCDate()+7+((2-day.getUTCDay()+7)%7));day.setUTCHours(10,0,0,0);
  if(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hour:'numeric',hour12:false}).format(day)==='11')day.setUTCHours(9);
  const when=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',weekday:'long',day:'numeric',month:'long'}).format(day).replace(',','');
  const at=(minutes:number)=>new Date(day.getTime()+minutes*60000).toISOString().replace('.000Z','Z');
  const slot={start:at(0),end:at(15),reserved_end:at(25),label:when+' at 10am'};const f=await fixture('qualify_and_book',[slot]);
  for(const text of ['Yes','Alex Example','alex at example dot invalid','plus four four seven seven double zero nine double zero one two three','skip'])assert.equal((await f.call(text)).status,200);
  assert.equal(f.conversation.voice_form.phase,'preference');assert.equal(f.writes,0);
  let result=await f.call(when+' at ten in the morning');assert.equal(result.data.bd.voiceForm.phase,'review');assert.match(result.data.answer,/callback time below is available/);assert.equal(f.writes,0);
  assert.equal(f.conversation.voice_form.phase,'review');assert.equal(f.writes,0);
  result=await f.call('Yes, please send it.');assert.equal(f.writes,1);assert.equal(f.submissions[0].start,slot.start);assert.equal(result.data.bd.voiceForm.phase,'complete');await f.call('Yes');assert.equal(f.writes,1);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});

test('screen edits keep one request, reject stale edits and require fresh confirmation',async()=>{const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture();await f.collect();const version=f.conversation.voice_form.version;let result=await f.call('Updated details using the on-screen editor.',{formVersion:version-1,fieldEdits:{email:'updated@example.invalid'}});assert.equal(result.status,409);assert.equal(f.conversation.voice_form.values.email,'alex@example.invalid');result=await f.call('Updated details using the on-screen editor.',{formVersion:version,fieldEdits:{email:'bad'}});assert.equal(result.status,400);assert.ok(result.data.fields.email);assert.equal(f.conversation.voice_form.values.email,'alex@example.invalid');result=await f.call('Updated details using the on-screen editor.',{formVersion:version,fieldEdits:{email:'updated@example.invalid'}});assert.equal(result.status,200);assert.equal(result.data.bd.voiceForm.phase,'review');assert.equal(f.conversation.voice_form.consent,false);assert.equal(f.writes,0);await f.call('Yes, please send it.');assert.equal(f.writes,1);assert.equal(f.submissions[0].email,'updated@example.invalid');}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}});


test('an internal appointment uses the checked slot reservation path rather than saving an appointment request',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  const slot={start:'2026-12-01T10:00:00Z',end:'2026-12-01T10:15:00Z',reserved_end:'2026-12-01T10:25:00Z'};const f=await fixture('qualify_and_book',[slot]);f.conversation.guided_request_type='appointment';
  for(const text of ['Alex Example','alex@example.invalid','07700900123'])assert.equal((await f.call(text)).status,200);
  assert.equal(f.conversation.voice_form.phase,'preference');assert.equal(f.conversation.voice_form.bookInCalendar,true);assert.equal(f.writes,0);
  let result=await f.call('Tuesday 1 December 2026 at ten');assert.equal(result.data.bd.voiceForm.phase,'review');assert.match(result.data.answer,/Appointment time/);assert.match(result.data.answer,/confirm this appointment/);assert.equal(f.writes,0);
  result=await f.call('Yes');assert.equal(f.writes,1);assert.equal(f.submissions[0].start,slot.start);assert.equal(f.submissions[0].requestType,undefined,'must not use the request-only workflow');assert.equal(result.data.bd.voiceForm.phase,'complete');
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});

test('the imported Intent key carries the known need into an equivalent request question',async()=>{const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{const f=await fixture('qualify_and_book',[],'g001');f.conversation.callback_config.fields=[{key:'question_1',label:'What kind of service do you need?',type:'short_text',required:true,max_length:300}];f.tables.Message.push({id:'original',workspace_id:'A',conversation_id:'thread',role:'visitor',content:'I need a garden office'});const result=await f.call('Yes');assert.equal(result.status,200);assert.equal(f.conversation.voice_form.values.question_1,'a garden office');assert.equal(f.conversation.voice_form.consent,false);assert.match(result.data.answer,/name, email address and phone number/);assert.equal(f.writes,0);}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}});

test('reviewing knowledge during an appointment form does not collect an answer or reset the form',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 try{
  const f=await fixture();
  await f.call('Yes');
  const form=structuredClone(f.conversation.voice_form);
  assert.equal(form.phase,'field');
  const review=await f.call('Review knowledge',{testHarness:true,formVersion:form.version});
  assert.equal(review.status,200);assert.equal(review.data.knowledgeReview,true);
  assert.deepEqual(f.conversation.voice_form,form);assert.equal(f.writes,0);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('CH03 AT44 AT45 the action ledger records a lost submission as unknown and its retry as one reconciled success',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  const f=await fixture();await f.collect();f.loseResponse();
  await f.call('Yes, please send it.');
  const stored=()=>f.tables.Conversation.find(row=>row.id===f.conversation.id);
  let ledger=stored().action_attempts;
  assert.equal(ledger.length,1);
  assert.equal(ledger[0].status,'unknown','A lost response is not reported as success or failure');
  assert.equal(ledger[0].action,'callback_booking');
  await f.call('Yes, please send it.');
  ledger=stored().action_attempts;
  assert.equal(ledger.length,2);
  assert.equal(ledger[1].status,'succeeded');
  assert.equal(ledger[1].reconciles,ledger[0].id);
  assert.equal(ledger[1].idempotency_key,ledger[0].idempotency_key);
  assert.equal(f.writes,1,'Still exactly one callback');
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('CH14 AT57 a booking left running when the service stopped reconciles once after restart and keeps the accepted facts',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  const f=await fixture();await f.collect();
  const stored=()=>f.tables.Conversation.find(row=>row.id===f.conversation.id);
  stored().conversation_state={schema:1,state_version:2,sequence:2,facts:{'purchase.budget':{value:'£12,000',status:'confirmed'},'service.need':{value:'A garden office',status:'confirmed'}},questions:[],events:[]};
  f.loseResponse();await f.call('Yes, please send it.');
  assert.equal(f.writes,1,'The provider accepted the booking before the service stopped');
  // The release stopped between starting the action and recording its outcome.
  stored().action_attempts=stored().action_attempts.map(item=>({...item,status:'running',settled_at:undefined,http_status:undefined}));
  const facts=structuredClone(stored().conversation_state.facts);
  await f.call('Yes, please send it.');
  const ledger=stored().action_attempts;
  assert.equal(ledger.length,2);assert.equal(ledger[1].status,'succeeded');
  assert.equal(ledger[1].reconciles,ledger[0].id,'The retry reconciles the attempt that was left running');
  assert.equal(ledger[1].idempotency_key,ledger[0].idempotency_key);
  assert.equal(f.writes,1,'Still exactly one callback');
  assert.deepEqual(stored().conversation_state.facts,facts,'Accepted facts survive the restart untouched');
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('CH04 AT40 withdrawn service evidence holds the submission and keeps the draft until it is re-established',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{
  const f=await fixture();await f.collect();
  const stored=()=>f.tables.Conversation.find(row=>row.id===f.conversation.id);
  const values=structuredClone(stored().voice_form.values);
  f.tables.KnowledgeSource[0].archived=true;
  let result=await f.call('Yes, please send it.');
  assert.equal(f.writes,0,'Nothing is sent while the service cannot be confirmed');
  assert.match(result.data.answer,/have not sent this request/);
  assert.equal(stored().voice_form.evidenceHold,true);
  assert.deepEqual(stored().voice_form.values,values,'Every collected detail is kept');
  f.tables.KnowledgeSource[0].archived=false;
  result=await f.call('Yes, please send it.');
  assert.equal(f.writes,1,'Once the service is approved again the same draft is sent once');
  assert.equal(result.data.bd.voiceForm.phase,'complete');
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});

const devOrigin=async(work)=>{const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';try{return await work();}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}};
test('P2-04 a spoken yes does not send a request whose read-back was cut off; it reads the details again',()=>devOrigin(async()=>{
 const f=await fixture();await f.collect();
 const version=f.conversation.voice_form.version;
 let result=await f.call('Yes, please send it.',{inputMode:'voice'},{reviewDelivery:{version,status:'interrupted'}});
 assert.equal(result.status,200);assert.equal(f.writes,0,'Nothing is sent');
 assert.equal(f.conversation.voice_form.phase,'review');assert.match(result.data.answer,/^Before I send anything, here are the details again\./);
 assert.equal((f.conversation.action_attempts||[]).length,0,'No action attempt is started');
 const reread=f.conversation.voice_form.version;
 result=await f.call('Yes, please send it.',{inputMode:'voice'},{reviewDelivery:{version:reread,status:'played'}});
 assert.equal(f.writes,1,'Once the read-back is heard in full, yes sends it');
}));
test('P2-04 the heard check applies only to the version it describes and only to voice',()=>devOrigin(async()=>{
 const f=await fixture();await f.collect();
 await f.call('Yes, please send it.',{inputMode:'voice'},{reviewDelivery:{version:f.conversation.voice_form.version-1,status:'interrupted'}});
 assert.equal(f.writes,1,'An older read-back does not block the current one');
 const g=await fixture();await g.collect();
 g.conversation.review_delivery={version:g.conversation.voice_form.version,status:'interrupted'};
 await g.call('Yes, please send it.',{inputMode:'text'});
 assert.equal(g.writes,1,'A typed confirmation is not held by audio delivery');
 const h=await fixture();await h.collect();
 h.conversation.review_delivery={version:h.conversation.voice_form.version,status:'interrupted'};
 await h.call('Yes, please send it.',{inputMode:'voice'});
 assert.equal(h.writes,0,'Another process recorded the cut-off read-back; it is honoured');
}));
test('P2-04 the commit re-checks under its lock: a change that lands just before sending sends nothing and returns to the read-back',()=>devOrigin(async()=>{
 const f=await fixture();await f.collect();
 const sources=f.tables.KnowledgeSource;
 // The final evidence check runs after the first confirmation check; a typed message lands at that moment.
 Object.defineProperty(f.tables,'KnowledgeSource',{configurable:true,get(){f.conversation.input_revision=(f.conversation.input_revision||0)+1;return sources;}});
 const result=await f.call('Yes, please send it.',{inputMode:'voice'});
 assert.equal(result.status,409);assert.equal(f.writes,0);
 assert.equal((f.conversation.action_attempts||[]).length,0,'No attempt was started');
 assert.equal(f.conversation.voice_form.phase,'review','The visitor confirms afresh');assert.equal(f.conversation.voice_form.consent,false);
}));
test('P2-04 stopping speech after the request has started sending does not cancel it; the outcome is recorded',()=>devOrigin(async()=>{
 const f=await fixture();await f.collect();
 let stopNow=false,stored;
 // Speech stops (the session is no longer current) the moment the attempt is recorded as running.
 Object.defineProperty(f.conversation,'action_attempts',{configurable:true,enumerable:true,get(){return stored;},set(value){stored=value;if(value?.some(item=>item.status==='running'))stopNow=true;}});
 const result=await f.call('Yes, please send it.',{inputMode:'voice'},{isCurrent:()=>!stopNow});
 assert.equal(f.writes,1);
 assert.equal(f.conversation.action_attempts.at(-1).status,'succeeded');
 assert.equal(stopNow,true,'Speech had stopped while the request was being sent');
 assert.equal(result.data.actionResult.status,'succeeded','The reply is marked as an action outcome');
}));

const formatQuestion={key:'meeting_format',label:'How would you like to meet?',type:'single_select',required:true,options:[{value:'video',label:'Video call'},{value:'phone',label:'Phone call'},{value:'in_person',label:'In person'}]};
const toField=async(f,key)=>{for(const text of ['Yes','Alex Example','alex at example dot invalid','plus four four seven seven double zero nine double zero one two three']){await f.call(text);if(f.conversation.voice_form.phase!=='field'||f.conversation.voice_form.answered.includes(key)===false&&['meeting_format'].includes(key)&&f.conversation.voice_form.phase==='field'&&!['name','email','phone'].some(k=>!f.conversation.voice_form.answered.includes(k)))break;}};
test('P2-06 acceptance: next week, what the meeting involves and video in one turn: answered, both kept, booking resumes without repeating either',()=>devOrigin(async()=>{
 const slots=[{start:'2026-12-08T10:00:00.000Z',end:'2026-12-08T10:30:00.000Z'},{start:'2026-12-09T14:00:00.000Z',end:'2026-12-09T14:30:00.000Z'}];
 const f=await fixture('qualify_and_book',slots);f.conversation.callback_config.fields=[formatQuestion];
 await toField(f,'meeting_format');
 const before=f.conversation.voice_form;
 assert.equal(before.phase,'field');assert.match(before.answered.join(','),/name/);
 const result=await f.call('Next week would be good — what does the consultation involve? Video would suit me.',{inputMode:'voice'});
 assert.equal(result.status,200);
 const form=f.conversation.voice_form;
 assert.equal(form.values.meeting_format,'video','The video preference is kept');
 assert.equal(form.preferenceHint,'next week','The time preference is kept');
 assert.match(result.data.answer,/^Ordinary answer /,'The question is answered first');
 assert.doesNotMatch(result.data.answer,/How would you like to meet|What day and time would work/,'Neither preference is asked for again');
 assert.match(result.data.answer,/Anything else the team should know/,'The booking resumes at the next detail it actually needs');
 const next=await f.call('skip');
 // Two slots fit "next week", so the visitor is asked which, building on what they said; the original questions are not repeated.
 assert.match(next.data.answer,/^I have several times for next week\. Which day and time would suit you best\?$/);
 assert.doesNotMatch(next.data.answer,/What day and time would work|How would you like to meet/);
 assert.equal(f.writes,0,'Nothing is booked without confirmation');
}));
test('P2-06 at the time step, a question with a corrected day keeps only the correction and answers the question',()=>devOrigin(async()=>{
 const slots=[{start:'2026-12-11T10:00:00.000Z',end:'2026-12-11T10:30:00.000Z'}];
 const f=await fixture('qualify_and_book',slots);
 for(const text of ['Yes','Alex Example','alex at example dot invalid','plus four four seven seven double zero nine double zero one two three','skip'])await f.call(text);
 assert.equal(f.conversation.voice_form.phase,'preference');
 const result=await f.call('Thursday, actually Friday. Do I need to prepare anything?');
 assert.equal(f.conversation.voice_form.preferenceHint,'friday');
 assert.match(result.data.answer,/^Ordinary answer /);
 assert.ok(f.conversation.voice_form.answered.includes('preferred'),'The corrected day was used for the availability check');
}));

for(const [when,lose] of [['before',f=>f.dropBeforeCommit()],['after',f=>f.loseResponse()]])
 test('P2-07 connection lost '+when+' the booking reached the provider: a retry from text sends exactly one, and nothing is asked again',()=>devOrigin(async()=>{
  const f=await fixture();await f.collect();
  lose(f);
  const lost=await f.call('Yes, please send it.',{inputMode:'voice'});
  assert.notEqual(lost.data.bd?.voiceForm?.phase,'complete','The outcome is not claimed while it is uncertain');
  const ledger=f.conversation.action_attempts;assert.equal(ledger.at(-1).status,'unknown','The attempt is recorded as uncertain');
  // The visitor reconnects and continues by typing.
  const retried=await f.call('Yes, please send it.',{inputMode:'text'});
  assert.equal(retried.status,200);assert.equal(retried.data.bd.voiceForm.phase,'complete');
  assert.equal(f.writes,1,'Exactly one callback');
  const settled=f.conversation.action_attempts;assert.equal(settled.at(-1).status,'succeeded');assert.equal(settled.at(-1).reconciles,settled.at(-2).id);
  assert.doesNotMatch(retried.data.answer,/name|email|phone number/i,'No detail is asked for again');
 }));

test('AT49 a visitor cancellation is confirmed first, recorded as an action and reported with its actual outcome',()=>devOrigin(async()=>{
 const f=await fixture();await f.collect();await f.call('Yes, please send it.');assert.equal(f.writes,1);
 let cancels=0,outcome='cancelled';
 Object.assign(bookingImpl,{visitorBooking:async()=>({id:'request-1',appointment_kind:'appointment',status:'Scheduled',start:'2026-12-04T10:00:00Z',timezone:'Europe/London'}),
  cancelVisitorBooking:async()=>{cancels++;return outcome==='cancelled'?{outcome,message:'Your appointment on Friday 4 December at 10am has been cancelled.'}:{outcome,message:'I couldn’t confirm the cancellation with the calendar, so your appointment may still be booked.'};}});
 try{
  let result=await f.call('Can I cancel my appointment?');
  assert.match(result.data.answer,/^Do you want me to cancel your appointment on .+\? Say yes to cancel it/);assert.equal(cancels,0,'Nothing is cancelled before the visitor confirms');
  result=await f.call('No, keep it.');assert.equal(cancels,0);assert.equal(f.conversation.pending_cancellation,null,'Any other reply keeps the booking');
  await f.call('I need to cancel the booking');
  result=await f.call('Yes please');
  assert.equal(cancels,1);assert.match(result.data.answer,/has been cancelled/);assert.deepEqual(result.data.actionResult,{action:'cancel_booking',status:'cancelled'});
  assert.equal(f.conversation.action_attempts.at(-1).action,'cancel_booking');assert.equal(f.conversation.action_attempts.at(-1).status,'succeeded');
  outcome='unverified';await f.call('Please cancel my appointment');result=await f.call('Yes');
  assert.match(result.data.answer,/may still be booked/);assert.equal(f.conversation.action_attempts.at(-1).status,'unknown','An unconfirmed cancellation stays uncertain');
  assert.equal(f.writes,1,'No booking is created or repeated by any of this');
 }finally{delete bookingImpl.visitorBooking;delete bookingImpl.cancelVisitorBooking;}
}));
// RC2.1 item 1: the older voice path (LIVE_ENGINE=off, or no OpenAI key) obeys the form rule Live voice follows: the
// on-screen form is pointed to and recorded with its fields (shared/live-form.ts), no spoken reply asks for one of its
// fields, and the one-question-at-a-time spoken form starts only when the visitor asks to give their details aloud.
const rollback=(work:()=>Promise<void>)=>devOrigin(async()=>{const old=process.env.LIVE_ENGINE;process.env.LIVE_ENGINE='off';
 try{await work();}finally{delete chatImpl.reply;if(old===undefined)delete process.env.LIVE_ENGINE;else process.env.LIVE_ENGINE=old;}});
const FORM_OPEN={state:'details_required',detailsRequired:true,qualifiedForHandoff:true,requestType:'callback',calendar:{live:false},question:null};
const agentReply=(tables:any,answer:string,extra:any={})=>{const id='agent-'+tables.Message.length;tables.Message.push({id,role:'agent',content:answer});return {answer,messageId:id,...extra};};

test('RC2.1 rollback voice: the request form is pointed to and recorded with its fields; a spoken question for a field is corrected and not stored',()=>rollback(async()=>{
 const f=await fixture();f.conversation.voice_details_aloud=false;
 chatImpl.reply=(_sent:any,tables:any)=>agentReply(tables,'We can arrange a callback. What is the best phone number for you?',{bd:FORM_OPEN});
 const result=await f.call('Can someone call me about a garden office?');
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.ok(!f.conversation.voice_form,'No spoken form is started');assert.equal(result.data.bd.voiceForm,undefined);
 assert.equal(result.data.bd.detailsRequired,true,'The on-screen form is shown');
 assert.doesNotMatch(result.data.answer,/phone number/i,'The field is not asked aloud');
 // RC2.1 audit M-RC21-2 (test changed: it asserted a reply that never tells the caller they may give details aloud).
 assert.equal(result.data.answer,'We can arrange a callback. You can add those details in the form on your screen. If you would rather tell me your details, just say "I\'d rather tell you".');
 assert.equal(result.data.formQuestionReplaced,1);
 assert.equal(f.tables.Message.find((m:any)=>m.id===result.data.messageId).content,result.data.answer,'The stored reply is the corrected one');
 const form=f.conversation.live_form;
 assert.equal(form.status,'open');assert.equal(form.kind,'callback');assert.equal(form.channel,'voice');
 for(const key of ['name','email','phone','details','preferredTime'])assert.ok(form.fields.some((field:any)=>field.key===key),key);
 assert.ok(form.fields.every((field:any)=>Object.keys(field).every(k=>['key','label','concept','type','options'].includes(k))),'Labels only, never a value');
}));

// RC2.1 audit M-RC21-2: a caller who finds the form hard is told, once, the phrase that lets them give details aloud, on
// both voice paths, and that phrase starts the spoken form on the older path.
test('RC2.1 voice: when the form opens the caller hears how to give details aloud, once, and that phrase works',()=>rollback(async()=>{
 const {VOICE_FORM_LINE,VOICE_FORM_ALOUD,LIVE_VOICE_CONTACT_RULE}=await import('../../server/shared/form-details.ts');
 assert.ok(VOICE_FORM_LINE.endsWith(VOICE_FORM_ALOUD),'Live is told to say the opt-in with the form line');
 assert.match(LIVE_VOICE_CONTACT_RULE,/rather tell you their details[^"]*"I'd rather tell you"/,'and how to take the details when the caller asks');
 const phrase=VOICE_FORM_ALOUD.match(/"([^"]+)"/)![1];
 assert.ok(asksToSayDetails(phrase),'the phrase offered is one the older path recognises');
 const f=await fixture();f.conversation.voice_details_aloud=false;
 chatImpl.reply=(_sent:any,tables:any)=>agentReply(tables,'We can arrange a callback.',{bd:FORM_OPEN});
 const first=await f.call('Can someone call me?');
 assert.equal(first.data.answer,'We can arrange a callback. '+VOICE_FORM_LINE,'pointed to the form, with the way to say them aloud');
 chatImpl.reply=(_sent:any,tables:any)=>agentReply(tables,'Yes, we open at nine.',{bd:FORM_OPEN});
 const second=await f.call('What time do you open?');
 assert.equal(second.data.answer,'Yes, we open at nine.','said once, when the form opens, not on every turn');
 delete chatImpl.reply;
 const aloud=await f.call(phrase);
 assert.equal(f.conversation.voice_details_aloud,true);assert.equal(aloud.data.bd.voiceForm.active,true,'the spoken form starts');
}));

test('RC2.1 rollback voice: a qualification question about a form field is not asked aloud and not counted as asked',()=>rollback(async()=>{
 const f=await fixture();f.conversation.voice_details_aloud=false;
 chatImpl.reply=(_sent:any,tables:any)=>agentReply(tables,'We can arrange a callback.',{bd:FORM_OPEN});
 await f.call('Can someone call me?');
 Object.assign(f.conversation,{bd_pending_question:{key:'wedding_date',wording:'When is your wedding?'},bd_asked_keys:['need','wedding_date']});
 chatImpl.reply=(_sent:any,tables:any)=>{tables.Message.push({id:'question-1',role:'agent',content:'When is your wedding?'});
  return {...agentReply(tables,'Yes, we are open on Saturdays.'),questionMessageId:'question-1',bd:{state:'qualifying',question:{key:'wedding_date',wording:'When is your wedding?',label:'Wedding date'}}};};
 const result=await f.call('Are you open on Saturdays?');
 assert.equal(result.data.answer,'Yes, we are open on Saturdays.','The answer itself is unchanged');
 assert.equal(result.data.bd.question,null,'The field question is not spoken');
 assert.equal(f.conversation.bd_pending_question,null);assert.deepEqual(f.conversation.bd_asked_keys,['need']);
 assert.ok(!f.tables.Message.some((m:any)=>m.id==='question-1'),'The unasked question is not in the history');
 // A question the form does not collect is still asked.
 chatImpl.reply=(_sent:any,tables:any)=>({...agentReply(tables,'Happy to help.'),bd:{state:'qualifying',question:{key:'budget_style',wording:'Which colours do you like?',label:'Colours'}}});
 assert.equal((await f.call('Tell me more')).data.bd.question.wording,'Which colours do you like?');
}));

test('RC2.1 rollback voice: asking to give details aloud starts the spoken form, and the choice is kept for the call',()=>rollback(async()=>{
 const f=await fixture();f.conversation.voice_details_aloud=false;
 const plain=await f.call('Yes');
 assert.equal(plain.status,200);assert.ok(!f.conversation.voice_form,'A plain yes does not start the spoken form');
 const asked=await f.call('I can\u2019t see the form, can I just tell you my details?');
 assert.equal(asked.status,200,JSON.stringify(asked.data));
 assert.equal(f.conversation.voice_details_aloud,true);assert.equal(f.conversation.voice_form.phase,'field');
 assert.equal(asked.data.bd.voiceForm.active,true);
 for(const text of ['can I just tell you?','Could you fill in the form for me?','I would rather say them','I\u2019m blind'])assert.ok(asksToSayDetails(text),text);
 for(const text of ['Can I tell you something about the venue?','Yes','What is in the form?','I can see it, thanks'])assert.ok(!asksToSayDetails(text),text);
}));

test('RC2.1 rollback typed chat: the form is recorded for a later call; the typed reply is left as it was',()=>rollback(async()=>{
 const f=await fixture();f.conversation.voice_details_aloud=false;
 chatImpl.reply=(_sent:any,tables:any)=>agentReply(tables,'Please add your details in the form below and I\'ll pass them to the team.',{bd:{...FORM_OPEN,requestType:'appointment',enquiryOnly:true}});
 const result=await f.call('I would like an appointment',{inputMode:'text'});
 assert.equal(result.data.answer,'Please add your details in the form below and I\'ll pass them to the team.');
 assert.equal(f.conversation.live_form.kind,'appointment');assert.equal(f.conversation.live_form.channel,'text');
 assert.deepEqual(f.conversation.live_form.fields.map((field:any)=>field.key),['name','email','phone','preferredTime','details'],'The appointment request form');
}));

test('RC2.1: with Live on, the older path\'s form rule changes nothing (Live records and corrects its own forms)',()=>devOrigin(async()=>{
 const old={key:process.env.OPENAI_API_KEY,live:process.env.LIVE_ENGINE};process.env.OPENAI_API_KEY='sk-test-not-a-key';delete process.env.LIVE_ENGINE;
 try{
  const f=await fixture();f.conversation.voice_details_aloud=false;
  chatImpl.reply=(_sent:any,tables:any)=>agentReply(tables,'What is the best phone number for you?',{bd:FORM_OPEN});
  const result=await f.call('Call me');
  assert.equal(result.data.answer,'What is the best phone number for you?');assert.equal(f.conversation.live_form,undefined);
 }finally{delete chatImpl.reply;if(old.key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old.key;if(old.live!==undefined)process.env.LIVE_ENGINE=old.live;}
}));
