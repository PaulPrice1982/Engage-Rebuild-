import test from 'node:test';
import assert from 'node:assert/strict';
import {preferredVoiceSlots,prepareVoiceForm,newVoiceForm,beginRequestedForm} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
const now=new Date('2026-11-19T20:00:00Z');
const slots=['2026-11-20T09:00:00Z','2026-11-20T11:00:00Z','2026-11-20T11:15:00Z','2026-11-23T11:00:00Z'].map(start=>({start}));
const noModel=async()=>assert.fail('An explicit local date/time needs no slot-selection model');
test('the live tomorrow preference resolves one exact available time and never substitutes an occupied one',async()=>{
 assert.deepEqual(await preferredVoiceSlots(slots,'Tomorrow at ten in the morning, please',noModel,'Europe/London',now),[]);
 assert.deepEqual(await preferredVoiceSlots(slots,'Tomorrow at eleven in the morning, please',noModel,'Europe/London',now),[slots[1]]);
 assert.deepEqual(await preferredVoiceSlots(slots,'Tomorrow at ten in the morning; updated preference: Tomorrow at eleven in the morning',noModel,'Europe/London',now),[slots[1]]);
 assert.deepEqual(await preferredVoiceSlots(slots,'Tomorrow at ten in the morning; updated preference: at 11.15am',noModel,'Europe/London',now),[slots[2]]);
 assert.deepEqual(await preferredVoiceSlots(slots,'Tomorrow at eleven fifteen in the morning',noModel,'Europe/London',now),[slots[2]]);
});
test('time comparisons use the business timezone and keep an ambiguous hour ambiguous',async()=>{
 const offered=['2026-07-10T10:00:00Z','2026-07-10T11:00:00Z','2026-07-10T22:00:00Z'].map(start=>({start}));
 assert.deepEqual(await preferredVoiceSlots(offered,'tomorrow at eleven in the morning',noModel,'Europe/London',new Date('2026-07-09T23:30:00+01:00')),[offered[0]]);
 assert.deepEqual(await preferredVoiceSlots(offered,'today at eleven',noModel,'Europe/London',new Date('2026-07-10T00:30:00+01:00')),[offered[0],offered[2]]);
 assert.deepEqual(await preferredVoiceSlots(slots,'Friday at eleven in the morning',noModel,'Europe/London',now),[slots[1]]);
});
test('ranges and unsupported clock phrases still require interpretation rather than a wrong exact match',async()=>{
 let calls=0;for(const hint of ['Tomorrow at quarter past eleven in the morning','Tomorrow after eleven','Tomorrow at ten or eleven','Tomorrow at eleven ten','Tomorrow at 11.5'])await preferredVoiceSlots(slots,hint,async()=>{calls++;return {starts:[]};},'Europe/London',now);assert.equal(calls,5);
});
test('an explicit date takes precedence over a recurring weekday and inconsistent dates cannot be chosen',async()=>{
 const offered=[...slots,{start:'2026-12-01T10:00:00Z'}];
 assert.deepEqual(await preferredVoiceSlots(offered,'Tuesday 1 December at ten',noModel,'Europe/London',now),[offered.at(-1)]);
 assert.deepEqual(await preferredVoiceSlots(offered,'Friday 1 December at ten',noModel,'Europe/London',now),[]);
 assert.deepEqual(await preferredVoiceSlots(offered,'31 November at ten',noModel,'Europe/London',now),[]);
});
test('a qualified service need satisfies the equivalent routing question using only its original visitor span',async()=>{
 const config={...DEFAULT_CALLBACK,fields:[{key:'question_1',label:'What kind of lawyer are you looking for?',type:'short_text',required:true,max_length:300},{key:'budget',label:'What is your budget?',type:'short_text',required:false,max_length:100}]};
 const history=[{id:'need',role:'visitor',content:'Hi I am looking to buy a house in Colchester Can you help me'}];
 const form=await prepareVoiceForm(newVoiceForm('appointment',config,'buy a house in Colchester'),history,async()=>({answers:[]}),'Buy a house in Colchester');
 const started=beginRequestedForm(form);assert.equal(started.values.question_1,'buy a house in Colchester');assert.equal(started.values.budget,undefined);assert.equal(started.values.name,undefined);assert.equal(started.consent,false);
 const invented=await prepareVoiceForm(newVoiceForm('appointment',config),history,async()=>({answers:[]}),'a divorce solicitor');assert.equal(invented.prefill?.question_1,undefined);
 const negative=await prepareVoiceForm(newVoiceForm('appointment',config),[{id:'no',role:'visitor',content:'I do not need to buy a house in Colchester'}],async()=>({answers:[]}),'buy a house in Colchester');assert.equal(negative.prefill?.question_1,undefined);
});
