import test from 'node:test';import assert from 'node:assert/strict';
import {newVoiceForm,advanceVoiceForm,setAvailability,formQuestion,formPayload} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
const config={...DEFAULT_CALLBACK,provider:'internal',fields:[]};
const parse=async({text,field})=>({intent:text==='skip'?'skip':'value',field:field?.key,value:text,raw:text,values:[]});
async function collected(){let form=newVoiceForm('callback',config);for(const text of ['Yes','Alex Example','alex@example.invalid','+447700900123','skip'])form=(await advanceVoiceForm(form,text,parse)).form;return form;}
const slot={start:'2026-12-01T10:00:00Z',label:'Tuesday 1 December at 10am'};
test('new callbacks ask for a preferred day and time before requesting availability',async()=>{
 let f=await collected();assert.equal(f.phase,'preference');assert.match(formQuestion(f),/What day and time/);assert.deepEqual(formPayload(f).choices,[]);
 const skipped=await advanceVoiceForm(f,'skip',parse);assert.equal(skipped.form.phase,'preference');assert.equal(skipped.effect,'');
 const result=await advanceVoiceForm(f,'Tuesday at ten in the morning',parse);assert.equal(result.effect,'availability');assert.equal(result.form.start,'');
 f=setAvailability(result.form,[slot]);assert.match(formQuestion(f),/That time is available/);assert.equal(f.start,'');
 f=(await advanceVoiceForm(f,'Yes',parse)).form;assert.equal(f.start,slot.start);assert.equal(f.phase,'review');
});
test('an unavailable or broad preference never silently becomes a manual booking request',async()=>{
 let f=await collected();f=(await advanceVoiceForm(f,'Tuesday morning',parse)).form;
 const unavailable=setAvailability(structuredClone(f),[]);assert.equal(unavailable.phase,'preference');assert.equal(unavailable.start,'');assert.match(formQuestion(unavailable),/could not confirm/);
 // P2-06: the broad-preference question now builds on what the visitor said instead of repeating the opening question;
 // the behaviour checked here (stay at the preference step, offer no automatic choice) is unchanged.
 const broad=setAvailability(structuredClone(f),[slot,{start:'2026-12-01T10:15:00Z'}]);assert.equal(broad.phase,'preference');assert.match(formQuestion(broad),/^I have several times for tuesday morning\. Which day and time would suit you best\?$/i);assert.deepEqual(formPayload(broad).choices,[]);
 const no=await advanceVoiceForm(setAvailability(structuredClone(f),[slot]),'No thanks',parse);assert.equal(no.form.phase,'preference');assert.equal(no.effect,'');
});
test('a naturally supplied alternative is checked again rather than saved without a reservation',async()=>{
 let f=await collected();f=(await advanceVoiceForm(f,'Tuesday at ten',parse)).form;f=setAvailability(f,[slot]);
 const result=await advanceVoiceForm(f,'Wednesday at eleven',async()=>({intent:'preferred_time',value:'Wednesday at eleven',raw:'Wednesday at eleven'}));
 assert.equal(result.effect,'availability');assert.equal(result.form.start,'');assert.match(result.form.preferenceHint,/Wednesday at eleven/);
});
