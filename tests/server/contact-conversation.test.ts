import test from 'node:test';
import assert from 'node:assert/strict';
import {newVoiceForm,beginRequestedForm,formQuestion,advanceVoiceForm,prepareVoiceForm,setAvailability} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
const config={...DEFAULT_CALLBACK,provider:'internal',fields:[]};
const started=()=>beginRequestedForm(newVoiceForm('callback',config));
const contactParse=contacts=>async()=>({intent:'value',field:'name',value:'',values:[],raw:'',contacts});

test('requested voice collection asks for contacts together and accepts a complete utterance without a checklist',async()=>{
 const form=started();assert.match(formQuestion(form),/name, email address and phone number/);
 const text='Alex Taylor, alex dot taylor at example dot invalid, zero seven seven zero zero nine zero zero one two three';
 const result=await advanceVoiceForm(form,text,contactParse([{key:'name',raw:'Alex Taylor'},{key:'email',raw:'alex dot taylor at example dot invalid'},{key:'phone',raw:'zero seven seven zero zero nine zero zero one two three'}]));
 assert.deepEqual(result.form.values,{name:'Alex Taylor',email:'alex.taylor@example.invalid',phone:'07700900123'});
 assert.equal(result.form.consent,false);assert.notEqual(result.effect,'submit');assert.doesNotMatch(result.answer,/What name|What is your email|What phone/);
});

test('partial contacts ask only for missing details and invented or invalid contacts cannot advance the form',async()=>{
 const acknowledgement=await advanceVoiceForm(started(),'Sure',contactParse([{key:'name',raw:'Sure'}]));assert.equal(acknowledgement.form.values.name,undefined);
 let result=await advanceVoiceForm(started(),'My email is alex@example.invalid',contactParse([{key:'email',raw:'alex@example.invalid'},{key:'name',raw:'Invented Person'},{key:'phone',raw:'07700900123'}]));
 assert.equal(result.form.values.email,'alex@example.invalid');assert.equal(result.form.values.name,undefined);assert.equal(result.form.values.phone,undefined);
 assert.match(result.answer,/name and phone number/);assert.doesNotMatch(result.answer,/email address/);
 result=await advanceVoiceForm(result.form,'Alex Taylor, 12',contactParse([{key:'name',raw:'Alex Taylor'},{key:'phone',raw:'12'}]));
 assert.equal(result.form.values.phone,undefined);assert.equal(result.answer,'What phone number should the team use?');
});

test('a contact bundle proceeds through preference and one combined confirmation before any booking effect',async()=>{
 let result=await advanceVoiceForm(started(),'My name is Alex Taylor and my email is alex@example.invalid and my phone is 07700900123',contactParse([]));
 result=await advanceVoiceForm(result.form,'skip',async()=>({intent:'skip'}));assert.equal(result.form.phase,'preference');
 result=await advanceVoiceForm(result.form,'Tuesday 1 December at ten',async()=>({intent:'value',value:'Tuesday 1 December at ten',raw:'Tuesday 1 December at ten'}));assert.equal(result.effect,'availability');
 const reviewed=setAvailability(result.form,[{start:'2026-12-01T10:00:00Z'}]);assert.equal(reviewed.phase,'review');assert.equal(reviewed.consent,false);
 assert.match(formQuestion(reviewed),/alex@example.invalid/);assert.equal((formQuestion(reviewed).match(/Shall I confirm/g)||[]).length,1);
 result=await advanceVoiceForm(reviewed,'Yes',async()=>assert.fail('Confirmation is application-owned'));assert.equal(result.effect,'submit');assert.equal(result.form.consent,true);
});

test('previous explicitly labelled contacts are reused without converting an earlier service request into a name',async()=>{
 const form=await prepareVoiceForm(newVoiceForm('callback',config),[{id:'service',role:'visitor',content:'I need a property solicitor'},{id:'contacts',role:'visitor',content:'My name is Alex Taylor and my email is alex@example.invalid'}],async()=>({answers:[]}));
 const result=beginRequestedForm(form);assert.equal(result.values.name,'Alex Taylor');assert.equal(result.values.email,'alex@example.invalid');assert.equal(formQuestion(result),'What phone number should the team use?');assert.equal(result.consent,false);
});


test('contact-bundle captions preserve names and numbers while formatting the embedded email',async()=>{
 const {emailCaption}=await import('../../src/lib/contactDisplay.js');
 const text='You: Alex Taylor, alex dot taylor at example dot invalid, 07700900123';
 assert.equal(emailCaption(text,{question:formQuestion(started())}),'You: Alex Taylor, alex.taylor@example.invalid, 07700900123');
});


test('continued contact speech retains earlier details while explicit corrections replace the older fragment',async()=>{
 const text='My name is Alex Taylor\nCaller continuation: and my email is alex@example.invalid and my phone is 07700900123';
 const result=await advanceVoiceForm(started(),text,contactParse([]));assert.equal(result.form.values.name,'Alex Taylor');assert.equal(result.form.values.email,'alex@example.invalid');assert.equal(result.form.values.phone,'07700900123');
 const correction=await advanceVoiceForm(started(),'My name is Wrong Person\nCaller clarification: My name is Alex Taylor',contactParse([]));assert.equal(correction.form.values.name,'Alex Taylor');assert.equal(correction.form.values.email,undefined);
});
