import test from 'node:test';
import assert from 'node:assert/strict';
import {DEFAULT_CALLBACK,validateConfig,typedAnswers,contactInput} from '../../server/shared/callback-schema.ts';
import {candidateSlots,freeSlots,eventIdentity,reservationResult} from '../../server/shared/callback-calendar.ts';
const field=(patch:any={})=>({key:'project',label:'Project',type:'short_text',required:true,...patch});
test('callback schema bounds fields, choices and earlier-field conditions',()=>{
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,fields:[field(),field()]}));
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,fields:[field({key:'constructor'})]}));
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,fields:[field({condition:{key:'missing',equals:'yes'}})]}));
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,fields:[field({type:'single_select',options:['same','same']})]}));
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,hours:['1:25:00-26:00']}));
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,duration:Infinity}));
 assert.throws(()=>validateConfig({...DEFAULT_CALLBACK,timezone:'made/up'}));
});
test('answers remain typed, enforce validation, and discard hidden or unknown fields',()=>{
 const config=validateConfig({...DEFAULT_CALLBACK,fields:[field({type:'yes_no'}),field({key:'services',type:'multi_select',options:['A','B'],condition:{key:'project',equals:'true'}}),field({key:'when',type:'date',required:false})]});
 assert.deepEqual(typedAnswers(config,{project:false,services:['malicious'],injected:'ignored'}),{errors:{},values:{project:false}});
 assert.deepEqual(typedAnswers(config,{project:true,services:['A','B']}).values,{project:true,services:['A','B']});
 assert(typedAnswers(config,{project:'yes'}).errors.project);
 assert(typedAnswers(config,{project:true,services:['not configured']}).errors.services);
 assert(typedAnswers(config,{project:false,when:'2026-02-30'}).errors.when);
 assert(typedAnswers(validateConfig({...DEFAULT_CALLBACK,fields:[field()]}),{project:'   '}).errors.project);
});
test('contacts accept local and international numbers and still validate contact details',()=>{
 const a=contactInput({name:'Alex',email:' ALEX@Example.com ',phone:'+44 (7700) 900-123'});assert.deepEqual(a.errors,{});assert(contactInput({email:'alex@example.com',phone:'+447700900123'}).errors.name);assert.equal(a.email,'alex@example.com');assert.equal(a.phone,'+447700900123');
 const local=contactInput({name:'Alex',email:'alex@example.invalid',phone:'07700 900123'});assert.deepEqual(local.errors,{});assert.equal(local.phone,'07700900123');assert(contactInput({name:'Alex',email:'alex@example.invalid',phone:'not a number'}).errors.phone);assert(typedAnswers({fields:[field({type:'phone'})]},{project:'020 7946 0123'}).values.project==='02079460123');assert(contactInput({email:'',phone:'+447700900123'}).errors.email);
});
test('both calendar providers must return verifiable reservation timestamps',()=>{
 const google=reservationResult({id:'synthetic',start:{dateTime:'2027-07-01T10:00:00+01:00'},end:{dateTime:'2027-07-01T10:25:00+01:00'}},'google-calendar');
 const outlook=reservationResult({id:'synthetic',start:{dateTime:'2027-07-01T09:00:00.0000000',timeZone:'UTC'},end:{dateTime:'2027-07-01T09:25:00.0000000',timeZone:'UTC'}},'outlook');assert.deepEqual(google,outlook);
 assert.throws(()=>reservationResult({id:'synthetic'},'google-calendar'));assert.throws(()=>reservationResult({id:'synthetic'},'outlook'));
 assert.equal(reservationResult({id:'synthetic',status:'cancelled'},'google-calendar').cancelled,true);
});
test('callback slots respect working hours, notice, busy periods, buffers and DST',()=>{
 const spring={...DEFAULT_CALLBACK,timezone:'Europe/London',hours:['0:00:00-04:00'],notice_hours:1,horizon_days:1};
 const slots=candidateSlots(spring,Date.parse('2027-03-27T23:00:00Z'));
 assert(slots.length);assert(slots.every(s=>!s.label.includes('01:')),'nonexistent spring-forward hour is never offered');
 const fall=candidateSlots({...spring,hours:['0:00:00-04:00']},Date.parse('2027-10-30T23:00:00Z'));
 assert.equal(new Set(fall.map(s=>s.start)).size,fall.length,'repeated local times have distinct UTC instants');
 const one={start:'2026-11-17T10:00:00Z',end:'2026-11-17T10:15:00Z',reserved_end:'2026-11-17T10:25:00Z'};
 assert.equal(freeSlots([one],[{start:'2026-11-17T10:20:00Z',end:'2026-11-17T10:30:00Z'}],[]).length,0,'buffer is protected');
 assert.equal(freeSlots([one],[],[{start:one.start,reserved_end:one.reserved_end}]).length,0);
 assert.match(eventIdentity('synthetic'),/^[a-f0-9]{40}$/);
});

test('new calendar defaults include working hours on all seven days',()=>{assert.equal(new Set(DEFAULT_CALLBACK.hours.map(row=>row[0])).size,7);});
