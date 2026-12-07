import test from 'node:test';
import assert from 'node:assert/strict';
import {AsyncLocalStorage} from 'node:async_hooks';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as errors from '../../server/runtime/errors.ts';
import * as schema from '../../server/shared/callback-schema.ts';
import * as calendar from '../../server/shared/calendar.ts';
import * as voiceForm from '../../server/shared/voice-form.ts';
import {newVoiceForm,beginRequestedForm,advanceVoiceForm,setAvailability,formQuestion} from '../../server/shared/voice-form.ts';

test('confirmed voice appointment reserves actual internal capacity and sends an appointment confirmation once',async()=>{
 const {tables,service,lock}=memoryService({Workspace:[{id:'A',business_name:'Synthetic demo',status:'active'}]});
 const entity=name=>{const base=service.entities[name];return {...base,count:async q=>(await base.filter(q,undefined,10000)).length};};
 const store={entity,atomic:lock,dbContext:new AsyncLocalStorage()},sent=[];
 const mail=await loadSource('server/shared/appointment-mail.ts',{'../runtime/store.ts':store,'../runtime/integrations.ts':{sendEmail:async message=>{sent.push(message);return {sent:true};}}});
 const adapter=await loadSource('server/shared/callback-calendar.ts',{'../runtime/store.ts':store,'../runtime/oauth.ts':{callbackCalendarToken:()=>assert.fail('Internal appointment must not use OAuth')},'./calendar.ts':calendar,'./callback-schema.ts':schema,'../runtime/errors.ts':errors});
 const callbacks=await loadSource('server/shared/callback-service.ts',{'../runtime/store.ts':store,'./callback-calendar.ts':adapter,'./calendar.ts':calendar,'./callback-schema.ts':schema,'../runtime/errors.ts':errors,'./appointment-mail.ts':mail,'./team-handover.ts':{assignHandover:async(_service,_workspace,_type,row)=>row}});
 const config={...schema.DEFAULT_CALLBACK,provider:'internal',host_workspace_id:'A',host_account_id:'internal:A',fields:[]};
 let form=beginRequestedForm(newVoiceForm('appointment',config,'Buying a house'));
 const parse=async({text})=>({intent:'value',value:text,raw:text});
 for(const text of ['Alex Example','alex@example.invalid','07700900123'])form=(await advanceVoiceForm(form,text,parse)).form;
 assert.equal(form.phase,'preference');assert.match(formQuestion(form),/appointment/);
 const start=new Date(Date.now()+5*86400000).toISOString(),end=new Date(Date.parse(start)+15*60000).toISOString(),reserved_end=new Date(Date.parse(start)+25*60000).toISOString(),slot={start,end,reserved_end};
 form=(await advanceVoiceForm(form,'Friday at ten',parse)).form;form=setAvailability(form,[slot]);assert.equal(form.phase,'review');
 const payload=voiceForm.formPayload(form);
 assert.ok(payload.timeLabel);
 assert.ok(payload.question.includes('Appointment time: '+payload.timeLabel));
 form=(await advanceVoiceForm(form,'Yes',parse)).form;assert.equal(form.phase,'submitting');
 const workspace=await entity('Workspace').get('A'),conversation=await entity('Conversation').create({workspace_id:'A',voice_form:form,callback_offers:[slot],callback_offers_until:new Date(Date.now()+600000).toISOString()});
 const body={...form.values,start,idempotencyKey:form.idempotencyKey,confirmed:true,consent:true,answers:{}};
 const first=await callbacks.createCallback(workspace,conversation,config,body),again=await callbacks.createCallback(workspace,conversation,config,body);
 assert.equal(first.row.id,again.row.id);assert.equal(tables.CallbackRequest.length,1);assert.equal(first.row.appointment_kind,'appointment');assert.equal(first.row.status,'Scheduled');assert.equal(first.row.internal_reserved,true);
 assert.equal(sent.length,1);assert.match(sent[0].subject,/appointment.*confirmed/);assert.equal(tables.CallbackRequest[0].confirmation_email_state,'sent');
 const result=callbacks.publicResult(first.row);
 // The confirmation line changed for release candidate 2 (coordinator, 07/12/2026): "You're booked in for ... We'll send a
 // confirmation by email." replaces "Your appointment is booked for ... Thanks for booking. Goodbye!".
 assert.match(result.message,/^You're booked in for /);
 assert.match(result.message,/We'll send a confirmation by email\.$/);
 assert.equal(result.pending,false);
 assert.equal(tables.Message.filter(message=>message.role==='agent').length,1);
 assert.equal(tables.Message.find(message=>message.role==='agent').content,result.message);
 assert.match(callbacks.publicResult({...first.row,confirmation_email_state:'failed'}).message,/couldn’t send a confirmation email/);
 assert.equal((await adapter.calendarClient(config)).busy?true:false,true);const busy=await (await adapter.calendarClient(config)).busy(start,reserved_end);assert.equal(busy.length,1);
 assert.doesNotMatch(callbacks.publicResult({...first.row,reservation_state:'unknown',status:'Needs follow-up'}).message,/booked in/);
});

test('a superseded spoken confirmation returns to review before writing a booking',async()=>{
 const workspace={id:'A',status:'active'};
 const {service,lock}=memoryService();
 const config={...schema.DEFAULT_CALLBACK,provider:'internal',host_workspace_id:'A',host_account_id:'internal:A',fields:[]};
 let form={...beginRequestedForm(newVoiceForm('appointment',config,'Dress fitting')),scopeKey:'approved'};
 form.values={...form.values,name:'Alex Example',email:'alex@example.invalid',phone:'07700900123'};
 const start=new Date(Date.now()+86400000).toISOString();
 form=setAvailability({...form,preferenceHint:'Tomorrow'},[{start,end:new Date(Date.parse(start)+900000).toISOString()}]);
 assert.equal(form.phase,'review');
 const conversation=await service.entities.Conversation.create({workspace_id:'A',voice_form:form,approved_handoff_scope_key:'approved'});
 let current=true,bookings=0;
 const entity=name=>{
  const original=service.entities[name];
  return {...original,async update(id,patch){
   const persisted=await original.update(id,patch);
   if(name==='Conversation'&&patch.voice_form?.phase==='submitting')current=false;
   return persisted;
  }};
 };
 const turn=await loadSource('server/functions/converseWithAgent/entry.ts',{
  '../../shared/team-handover.ts':{handoverFields:()=>[],teamHandover:()=>null},
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../runtime/store.ts':{entity,atomic:lock},
  '../../runtime/errors.ts':errors,
  '../../shared/access.ts':{findWorkspaceByKey:async()=>workspace},
  '../../shared/guardrails.ts':{widgetAccess:async()=>true},
  '../../shared/approved-scope.ts':{hasApprovedHandoff:async()=>true},
  '../../shared/voice.ts':{validVoiceSession:(_client,_workspace,id)=>entity('Conversation').get(id)},
  '../../shared/bd.ts':{knownAnswers:()=>({map:{}})},
  '../../shared/handoff.ts':{handoffConfig:()=>null},
  '../../shared/ai.ts':{generateEvidence:()=>assert.fail('Consent is determined by the form')},
  '../../shared/voice-form.ts':{...voiceForm,voiceFormsEnabled:()=>true},
  '../../shared/callback-service.ts':{offerSlots:()=>assert.fail('Times are already loaded')},
  '../../shared/callback-config.ts':{callbackSnapshot:()=>config},
  '../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null},
  '../chatWithAgent/entry.ts':()=>assert.fail('An active form handles confirmation'),
  '../manageCallbacks/entry.ts':()=>{bookings++;},
  '../manageLeadRequest/entry.ts':()=>{bookings++;},
 });
 const response=await turn.default(new Request('https://engage-dev.mialab.co.uk/api/functions/converseWithAgent',{
  method:'POST',body:JSON.stringify({key:'synthetic',conversationId:conversation.id,sessionToken:'test',message:'Yes',turnId:'first',inputMode:'voice'}),
 }),{isCurrent:()=>current,settleConfirmation:true});
 assert.equal(response.status,409);
 assert.equal(bookings,0);
 const reviewed=(await service.entities.Conversation.get(conversation.id)).voice_form;
 assert.equal(reviewed.phase,'review');
 assert.equal(reviewed.consent,false);
 assert.equal((await advanceVoiceForm(reviewed,'Yes',()=>assert.fail('Consent must be deterministic'))).effect,'submit');
});
