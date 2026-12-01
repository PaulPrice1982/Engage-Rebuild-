import test from 'node:test';
import assert from 'node:assert/strict';
import {slotLabel} from '../../server/shared/calendar.ts';
import {publicResult} from '../../server/shared/callback-service.ts';
import {reviewItems,newVoiceForm,formQuestion,spokenEmail} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';

test('business local slot labels use compact twelve-hour times without zone suffixes across daylight saving',()=>{
 assert.equal(slotLabel('2026-11-19T09:00:00Z','Europe/London'),'Thursday 19 November at 9am');
 assert.equal(slotLabel('2026-11-19T09:15:00Z','Europe/London'),'Thursday 19 November at 9.15am');
 assert.equal(slotLabel('2026-07-01T08:15:00Z','Europe/London'),'Wednesday 1 July at 9.15am');
 assert.equal(slotLabel('2026-11-19T09:15:00Z','America/New_York'),'Thursday 19 November at 4.15am');
 assert.equal(slotLabel('2026-11-19T12:00:00Z','Europe/London'),'Thursday 19 November at 12pm');
 assert.equal(slotLabel('2026-11-19T00:00:00Z','Europe/London'),'Thursday 19 November at 12am');
});
test('callback result and review keep the business local label and canonical email punctuation',()=>{
 const label=slotLabel('2026-11-19T09:15:00Z','Europe/London');
 const form=newVoiceForm('callback',{...DEFAULT_CALLBACK,timezone:'Europe/London',fields:[]});
 Object.assign(form,{phase:'review',values:{email:'alex.taylor+demo@example.invalid'},start:'2026-11-19T09:15:00Z',slots:[{start:'2026-11-19T09:15:00Z',label}]});
 const items=reviewItems(form);assert.equal(items.find(i=>i.key==='email').value,'alex.taylor+demo@example.invalid');
 assert.equal(items.find(i=>i.key==='time').value,label);
 assert.match(formQuestion(form),/alex\.taylor\+demo@example\.invalid/);
 const result=publicResult({reservation_state:'reserved',start:form.start,timezone:'Europe/London'});
 assert.match(result.message,/9\.15am/);assert.doesNotMatch(result.message,/GMT|London|UTC/);
});

test('spoken double and triple letters remain actual letters in the checked email',()=>{assert.equal(spokenEmail('alex dot E X A M P double L E at example dot invalid'),'alex.examplle@example.invalid');assert.equal(spokenEmail('alex triple a at example dot invalid'),'alexaaa@example.invalid');});
