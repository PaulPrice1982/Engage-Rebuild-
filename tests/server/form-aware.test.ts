// Form-aware Live (v0.7 RC1, Paul's requirement): once booking_options puts the callback or appointment request form
// on the visitor's screen, the assistant knows a form is open and which fields it collects, does not ask for any of
// them in typed chat (contact details and the business's own fields), puts what the visitor volunteers into the form,
// and, once the form is sent, knows the details have gone to the team. Booking switched off gives the form, never
// times. Voice keeps asking one question at a time. Real API on SQLite with the provider stub in place of OpenAI; the
// turn hook records the instructions Live is given each turn.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-form-aware-'));
const ORIGIN='https://form-aware.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'f'.repeat(48)});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace}=await import('../../scripts/e2e-booking-seed.ts');
const {useLiveTurn,liveTools,liveBd,ALREADY_SENT_LINE}=await import('../../server/shared/live-chat.ts');
const {stubLiveTurn}=await import('../../server/shared/provider-stub.ts');
const {buildInstructions}=await import('../../server/shared/live-brain.ts');
const {contactRule,FORM_DETAILS_LINE,LIVE_VOICE_CONTACT_RULE}=await import('../../server/shared/form-details.ts');
const {formInstructions,openForm,callbackFormFields,APPOINTMENT_FORM_FIELDS}=await import('../../server/shared/live-form.ts');

const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;

// Every Live turn goes through here: the instructions are kept, and a test can script the next turn's lookups.
const seen:string[]=[];let scripted:any=null;
useLiveTurn(async(args:any)=>{seen.push(String(args.instructions||''));const next=scripted;scripted=null;return next?next(args):stubLiveTurn()(args);});
test.after(async()=>{useLiveTurn(null);await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

async function post(name:string,body:any){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
function visitor(key:string){
 const session:any={conversationId:null,sessionToken:null};
 const call=async(name:string,body:any)=>{const result=await post(name,{key,hostOrigin:ORIGIN,...session,...body});if(result.data?.conversationId){session.conversationId=result.data.conversationId;session.sessionToken=result.data.sessionToken||session.sessionToken;}return result;};
 const say=async(message:string)=>{const turn=await call('converseWithAgent',{message,turnId:randomUUID(),inputMode:'text'});assert.equal(turn.status,200,JSON.stringify(turn.data));return {...turn,instructions:seen.at(-1)||''};};
 return {session,call,say,row:()=>store.entity('Conversation').get(session.conversationId)};
}
let seeded:any=null;
const bridal=async()=>seeded||(seeded=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_form_aware_0001'}));
const TIMES=/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b|\b\d{1,2}:\d{2}\b|\bslots?\b|\bavailable times\b/i;

test('booking switched off: asking to book gives the appointment form, never times, and the form and its fields are in every later turn',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 const first=await v.say('Hello, can I book a bridal appointment please?');
 assert.match(first.instructions,/BOOKING METHOD: this business does not book appointment times in this chat/,'booking off is stated');
 assert.match(first.instructions,/never offer, list or suggest times or slots/);
 assert.equal(first.data.bd?.detailsRequired,true,'the form is on screen');
 assert.equal(first.data.bd?.requestType,'appointment');
 assert.notEqual(first.data.bd?.calendar?.live,true,'no calendar times');
 assert.equal(first.data.answer,FORM_DETAILS_LINE);
 assert.doesNotMatch(first.data.answer,TIMES,'no times or slots in the reply');
 const row:any=await v.row();
 assert.equal(row.live_form?.status,'open');assert.equal(row.live_form?.kind,'appointment');
 assert.deepEqual(row.live_form.fields.map((f:any)=>f.label),APPOINTMENT_FORM_FIELDS.map(f=>f.label));
 // The next turn, with no booking request, still knows the form is open and what it collects.
 const second=await v.say('Do you have parking nearby?');
 assert.match(second.instructions,/FORM ON SCREEN: the appointment request form is on the visitor's screen\. It collects: Name, Email address, Phone number, Preferred day or time, What they need\./);
 assert.match(second.instructions,/Do not ask any question whose answer goes in this form/);
 assert.match(second.instructions,/call record_details with it so it is put into the form/);
 assert.match(second.instructions,/You have already encouraged them|only once, gently encourage/);
 assert.equal(second.data.bd?.detailsRequired,true,'the form stays on screen');
});

test('a volunteered field is saved with record_details and pre-fills the form; values never appear in the form block',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 await v.say('I would like to book an appointment');
 scripted=async({tools}:any)=>{await tools('record_details',{details:[{detail:'preferred time',value:'Saturday morning'},{detail:'what they need',value:'A first bridal appointment'}]});
  return {reply:'Thank you, I have added that to the form.',calls:[{name:'record_details'}],lookups:[],timings:{first_text_ms:1,total_ms:1}};};
 const turn=await v.say('Saturday morning suits me, it is for a first bridal appointment');
 assert.equal(turn.data.bd?.prefill?.preferredTime,'Saturday morning');
 assert.equal(turn.data.bd?.prefill?.details,'A first bridal appointment');
 const next=await v.say('Lovely, thank you');
 const block=next.instructions.split('\n\n').find(part=>part.startsWith('FORM ON SCREEN'))||'';
 assert.ok(block,'the form block is present');
 assert.doesNotMatch(block,/Saturday morning|first bridal appointment/,'labels only, never the visitor\'s values');
});

test('once the form is sent the state clears: the next turn says the details went to the team and the form is not reopened',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 await v.say('Can I book an appointment please?');
 const saved=await v.call('manageLeadRequest',{action:'submit',name:'Amelia Rose',email:'amelia@example.invalid',phone:'07700 900123',details:'Bridal appointment',preferredTime:'Saturday morning',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const after=await v.say('Thanks! Is there parking?');
 assert.match(after.instructions,/FORM SENT: the visitor has sent the appointment request form, so their details \(Name, Email address/);
 assert.match(after.instructions,/In this reply, confirm briefly and warmly that the team has their details and will be in touch/);
 assert.doesNotMatch(after.instructions,/FORM ON SCREEN/,'the open form is cleared');
 assert.equal(((await v.row()) as any).live_form?.status,'sent');
 const later=await v.say('Can I book an appointment?');
 assert.match(later.instructions,/You have already confirmed this/);
 assert.equal(later.data.answer,ALREADY_SENT_LINE,'the form is not reopened');
 assert.notEqual(later.data.bd?.detailsRequired,true);
 // Asking to change something opens the form again.
 const change=await v.say('Can I change my booking request, the time is wrong?');
 assert.equal(change.data.bd?.detailsRequired,true);
 assert.equal(((await v.row()) as any).live_form?.status,'open');
});

test('a callback request records the callback form with the business\'s own fields',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Could you call me back about my dress please?');
 assert.equal(turn.data.bd?.requestType,'callback');
 const row:any=await v.row();
 assert.equal(row.live_form?.kind,'callback');
 assert.ok(row.live_form.fields.some((f:any)=>f.label==='Appointment type'),'the business\'s callback question is listed');
 const next=await v.say('What are your opening hours?');
 assert.match(next.instructions,/FORM ON SCREEN: the callback request form is on the visitor's screen\. It collects: Name, Email address, Phone number, Appointment type, Anything else the team should know, Preferred day or time\./);
 // A select answer the visitor gives pre-fills the matching option.
 scripted=async({tools}:any)=>{await tools('record_details',{details:[{detail:'appointment type',value:'fitting'}]});return {reply:'Thank you.',calls:[],lookups:[],timings:{first_text_ms:1,total_ms:1}};};
 const filled=await v.say('It is for a fitting');
 assert.deepEqual(filled.data.bd?.prefill?.answers,{appointment_type:'Fitting'});
});

const GRAPH={routes:[{id:'bridal',label:'Wedding dresses',entry:'welcome'}],nodes:[{id:'welcome',purpose:'Congratulate, then ask the wedding date and budget',phrases:['I am getting married and need a dress'],
 examples:[{text:'Congratulations! When is the big day?'}],follow_up_concepts:['purchase.timeframe','purchase.budget','contact.email']}],edges:[]};
const graphTools=(conversation:any,channel:'text'|'voice'='text')=>liveTools({service:{},workspace:{id:'w',capabilities:['conversation_web_v1']},conversation:{id:'c',...conversation},
 engagement:{version:1,meta:{booking_mode:'callback_request',conversation_web:GRAPH},questions:[]},calendarLive:false,search:async()=>[],channel,visitor:()=>({id:'m',text:'I am getting married and need a dress',at:1})});

test('a flow step that would ask for a form field is suppressed while the form is open: the step says the form collects it',async()=>{
 const fields=callbackFormFields({fields:[{key:'wedding_date',label:'Wedding date',type:'date'}]});
 const open=await graphTools({live_form:openForm({kind:'callback',channel:'text',fields}),bd_state:'details_required'}).run('conversation_guidance',{visitor_message:'I am getting married and need a dress'}) as any;
 assert.deepEqual(open.ask_next,['Budget'],'the wedding date and email are not asked');
 assert.deepEqual(open.form_collects,['Wedding date','Email address']);
 assert.match(open.note,/The form on their screen collects Wedding date, Email address\. Do not ask for them in chat\./);
 const closed=await graphTools({}).run('conversation_guidance',{visitor_message:'I am getting married and need a dress'}) as any;
 assert.deepEqual(closed.ask_next,['When they need it','Budget','Email address'],'with no form the step is unchanged');
 assert.equal(closed.form_collects,undefined);
});

test('voice points to the form on screen, whether it was opened in the call or in typed chat (auditor B5)',async()=>{
 const spoken=graphTools({},'voice');
 const options:any=await spoken.run('booking_options',{});
 assert.match(options.tell_visitor,/Do not ask for their name, email address, phone number or anything else the form asks/);
 assert.equal(spoken.form.channel,'voice');
 assert.match(formInstructions(spoken.form,'voice'),/Point to the form; do not ask for any of its fields aloud/,'auditor B5: a form opened during the call is pointed to too');
 const voice=buildInstructions({workspace:{business_name:'Synthetic'},channel:'voice',form:formInstructions(spoken.form,'voice')});
 assert.ok(voice.includes(LIVE_VOICE_CONTACT_RULE)&&voice.includes('FORM ON SCREEN'));
 const fromChat=formInstructions(openForm({kind:'appointment',channel:'text',fields:APPOINTMENT_FORM_FIELDS}),'voice');
 assert.match(fromChat,/is on the visitor's screen, with: Name, Email address, Phone number, Preferred day or time, What they need\. Point to the form; do not ask for any of its fields aloud/);
 // The voice form still carries what was said.
 spoken.bd=null;spoken.volunteer({id:'m2',text:'It is jane@example.invalid',at:2});
 assert.deepEqual(liveBd(spoken).prefill,{email:'jane@example.invalid'});
});

test('help explains that the assistant does not ask for what the form collects',async()=>{
 const {readFileSync}=await import('node:fs');
 const articles=JSON.parse(readFileSync(new URL('../../server/content/engage-help.json',import.meta.url),'utf8'));
 const book=articles.find((a:any)=>a.key==='how-visitors-book');
 assert.match(book.body,/does not ask for anything the form collects/);
 assert.match(book.body,/never offers or talks about appointment times/);
 // First-look 08/12: the article was revised again (four Enquiry setup cards), so its review date moved on.
 // Screen audit 09/12: the test pinned one date, so every later revision of the article failed it. It now checks the
 // date is no earlier than the 08/12 revision this test was written for.
 assert.ok(book.reviewed_at>='2026-12-08',book.reviewed_at);
});

test('the form and booking-off rules sit above the business\'s Assistant settings block',async()=>{
 const {SETTINGS_BLOCK_START}=await import('../../server/shared/seller-style.ts');
 const form=formInstructions(openForm({kind:'appointment',channel:'text',fields:APPOINTMENT_FORM_FIELDS}),'text');
 const text=buildInstructions({workspace:{business_name:'Synthetic',agent_instructions:'You are Bea. Ask for the wedding date early.'},channel:'text',booking:{method:'callback_request'},form});
 const at=text.indexOf(SETTINGS_BLOCK_START);
 assert.ok(at>-1,'the settings block is present');
 for(const rule of ['BOOKING METHOD:','FORM ON SCREEN:'])assert.ok(text.indexOf(rule)>-1&&text.indexOf(rule)<at,rule+' comes before the settings');
});

// Engage 6.1.1: the business's optional closing message after a completed request form. Real API on SQLite.
test('the closing message follows a saved request once, never a failed one, and nothing is added when none is set',async()=>{
 const {workspace}=await bridal();
 const PAUL='It has been great talking to you. We are really excited to help you with your wedding, and we look forward to meeting you in person.';
 const send=(v:any,extra:any={})=>v.call('manageLeadRequest',{action:'submit',name:'Amelia Rose',email:'amelia@example.invalid',phone:'07700 900123',details:'Bridal appointment',preferredTime:'Saturday morning',requestType:'booking',timezone:'Europe/London',consent:true,...extra});
 const closings=async(v:any)=>((await store.entity('Message').filter({conversation_id:v.session.conversationId},'created_date',100)) as any[]).filter(m=>m.turn_trace?.engine==='closing');
 // None set: exactly as 6.1.
 const plain=visitor(workspace.embed_key);
 await plain.say('Can I book an appointment please?');
 const before=await send(plain);
 assert.equal(before.status,200);assert.equal(before.data.closing,undefined,'no closing message is added');
 assert.equal((await closings(plain)).length,0);
 await store.entity('Workspace').update(workspace.id,{closing_message:{text:PAUL}});
 try{
  const v=visitor(workspace.embed_key);
  await v.say('Can I book an appointment please?');
  // A failed submission: no closing message.
  const failed=await send(v,{consent:false});
  assert.equal(failed.status,400);assert.equal(failed.data.closing,undefined);
  assert.equal((await closings(v)).length,0,'nothing after a failed submission');
  // Saved: the workspace default, after the confirmation, as its own message.
  const saved=await send(v);
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  assert.equal(saved.data.message,'Your appointment request has been saved. The team will confirm a time.','the confirmation is unchanged');
  assert.equal(saved.data.closing?.text,PAUL);assert.equal(saved.data.closing?.from,'default');
  const stored=await closings(v);
  assert.equal(stored.length,1);assert.equal(stored[0].content,PAUL);assert.equal(stored[0].role,'agent');
  assert.equal(stored[0].turn_trace.closing_message,'default','recorded in the turn trace');
  const {billableReply}=await import('../../server/shared/billing.ts');
  assert.equal(billableReply(stored[0]),false,'not billed');
  // The same request sent again (a revision): not repeated.
  const again=await send(v,{details:'Bridal appointment, two guests'});
  assert.equal(again.status,200);assert.equal(again.data.closing,undefined,'once per completion');
  assert.equal((await closings(v)).length,1);
  // v0.131 (audit item 3): once per conversation. A second, different completion in the same conversation (here a
  // booking after the enquiry) gets no second closing message.
  const {deliverClosing}=await import('../../server/shared/closing-message.ts');
  const service={entities:{Conversation:store.entity('Conversation'),Message:store.entity('Message')}};
  const fresh=await store.entity('Conversation').get(v.session.conversationId);
  const ws=await store.entity('Workspace').get(workspace.id);
  assert.equal(await deliverClosing(service,{workspace:ws,conversation:fresh,config:null,kind:'booking',id:'booking-after-enquiry'}),null,'a booking after the enquiry is not closed again');
  assert.equal((await closings(v)).length,1,'still one closing message in the conversation');
 }finally{await store.entity('Workspace').update(workspace.id,{closing_message:null});}
 // v0.131 (audit item 4): a workspace without a closing message does no extra work: nothing is read and no lock taken.
 {const {deliverClosing}=await import('../../server/shared/closing-message.ts');
  const touched:string[]=[];
  const service=new Proxy({},{get:(_t,name)=>{touched.push(String(name));throw Error('no read expected');}});
  const conversation={id:'c-none',workspace_id:workspace.id};
  assert.equal(await deliverClosing(service,{workspace:{...workspace,closing_message:null},conversation,kind:'lead',id:'l1'}),null);
  assert.equal(await deliverClosing(service,{workspace:{...workspace,closing_message:null},conversation,config:null,kind:'lead',id:'l1'}),null);
  assert.deepEqual(touched,[],'no record was read');}
});
