import test from 'node:test';
import assert from 'node:assert/strict';
import {newVoiceForm,advanceVoiceForm,setAvailability,formQuestion,formDigest,reviewItems,formPayload,spokenEmail,spokenPhone,agrees,tidyEnquiry} from '../../server/shared/voice-form.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
const config={...DEFAULT_CALLBACK,provider:'manual',fields:[]};
const literal=async({text,field})=>({intent:text==='skip'?'skip':'value',field:field?.key||'',value:text,values:[],raw:text});
async function collect(kind='callback'){
 let form=newVoiceForm(kind,config,kind==='appointment'?'A garden office site survey':'');
 const turns=[];const run=async(text,parse=literal)=>{const result=await advanceVoiceForm(form,text,parse);form=result.form;turns.push(result);if(result.effect==='availability')form=setAvailability(form,[]);return result;};
 await run('Yes, please.');await run('Alex Example');await run('alex dot example at example dot invalid');await run('plus four four seven seven double zero nine double zero one two three');await run('skip');if(kind==='callback'&&form.phase==='field')await run('skip');if(form.phase==='preference')await run('Friday morning');
 return {get form(){return form;},run,turns};
}
test('spoken contacts are normalised, reviewed and explicitly confirmed before a submit intent',async()=>{
 assert.equal(spokenEmail('alex dot example at example dot invalid'),'alex.example@example.invalid');assert.equal(spokenPhone('plus four four seven seven double zero nine double zero one two three'),'+447700900123');
 const c=await collect();assert.equal(c.form.phase,'review');assert.equal(c.form.values.name,'Alex Example');assert.equal(c.form.values.phone,'+447700900123');assert.equal(c.form.values.email,'alex.example@example.invalid');assert.ok(!c.turns.some(t=>t.effect==='submit'));assert.match(formQuestion(c.form),/Name/);
 while(c.form.phase==='review')await c.run('Yes, that is correct.'.replace('that is','thats'));
 assert.equal(c.form.phase,'confirm');assert.equal(c.form.reviewHash,formDigest(c.form));assert.ok(!c.turns.some(t=>t.effect==='submit'));
 const result=await c.run('Yes, please send it.');assert.equal(result.effect,'submit');assert.equal(result.form.phase,'submitting');
 assert.equal(agrees('Yes, but change my email'),false);assert.equal(agrees('Do not send it'),false);assert.equal(agrees('Yes, please send it.'),true);
});
test('booking notes remove spoken fillers and keep exclusions, amounts and separate lines',()=>{
 assert.equal(tidyEnquiry("Um, I'd like to discuss alterations, not storage.\nErm, my budget is £450."),"Alterations, not storage.\nMy budget is £450.");
});
test('corrections invalidate all prior review and the unchanged draft is cancelled without submission',async()=>{
 const c=await collect();await c.run('Yes');await c.run('No, my email is corrected at example dot invalid',async()=>({intent:'correct',field:'email',value:'ignored',raw:'corrected at example dot invalid',values:[]}));
 assert.equal(c.form.values.email,'corrected@example.invalid');assert.equal(c.form.reviewIndex,0);assert.equal(c.form.phase,'review');assert.ok(!c.turns.some(t=>t.effect==='submit'));
 const cancelled=await c.run('Cancel this request');assert.equal(cancelled.form.phase,'cancelled');assert.deepEqual(cancelled.form.values,{});assert.equal(cancelled.effect,'');
});
test('initial consent cannot be inferred, required fields cannot be skipped, and invented extraction is rejected',async()=>{
 let form=newVoiceForm('callback',config);let result=await advanceVoiceForm(form,'My name is Alex',literal);assert.equal(result.form.phase,'consent');assert.equal(result.form.consent,false);
 result=await advanceVoiceForm(form,'No thanks.',literal);assert.equal(result.form.phase,'cancelled');
 form=(await advanceVoiceForm(form,'Yes.',literal)).form;result=await advanceVoiceForm(form,'skip',literal);assert.equal(result.form.phase,'field');assert.equal(result.form.answered.length,0);
 result=await advanceVoiceForm(form,'Alex',async()=>({intent:'value',value:'Invented',raw:'not in the transcript'}));assert.equal(result.form.values.name,undefined);
});
test('tenant-defined conditional fields and choice pages are spoken, typed and validated',async()=>{
 const custom={...config,fields:[{key:'survey',label:'Would you like a survey',type:'yes_no',required:true,max_length:300,options:[]},{key:'room',label:'Choose your room',type:'single_select',required:true,max_length:300,options:['Studio','Retreat','Gathering'],condition:{key:'survey',equals:'true'}}]};
 let form=newVoiceForm('callback',custom);for(const text of ['Yes','Alex','alex at example dot invalid','plus four four seven seven double zero nine double zero one two three'])form=(await advanceVoiceForm(form,text,literal)).form;
 form=(await advanceVoiceForm(form,'Yes',literal)).form;assert.match(formQuestion(form),/Studio/);form=(await advanceVoiceForm(form,'more options',literal)).form;assert.match(formQuestion(form),/Gathering/);
 let result=await advanceVoiceForm(form,'Gathering',literal);form=result.form;assert.equal(form.values.room,'Gathering');
 form=(await advanceVoiceForm(form,'change survey to no',async()=>({intent:'correct',field:'survey',value:'false',raw:'no'}))).form;assert.equal(form.values.survey,false);assert.equal(form.values.room,undefined);
});
test('long and Unicode values are read back completely in bounded segments',async()=>{
 const c=await collect();const notes='A detailed note with café and garden rooms. '.repeat(30);const form={...c.form,values:{...c.form.values,details:notes},answered:[...c.form.answered,'details']};
 const items=reviewItems(form);assert.equal(items.filter(item=>item.key==='details').map(item=>item.value).join(''),notes);
 for(let index=0;index<items.length;index++)assert.ok(Buffer.byteLength(formQuestion({...form,reviewIndex:index}))<440);
});
test('only offered callback slots can be selected and the actual result owns the completion message',async()=>{
 const c=await collect();let form=setAvailability({...c.form,preferenceFirst:false,phase:'availability'},[{start:'2026-12-01T10:00:00Z',label:'Tuesday 1 December at 10 AM'}]);
 let result=await advanceVoiceForm(form,'tomorrow at noon',async()=>({intent:'value',value:'2026-12-02T12:00:00Z',raw:'tomorrow at noon'}));assert.equal(result.form.phase,'time');assert.equal(result.form.start,'');
 result=await advanceVoiceForm(form,'Option one',literal);assert.equal(result.form.phase,'review');assert.equal(result.form.start,'2026-12-01T10:00:00Z');
 const done={...result.form,phase:'complete',receipt:{message:'Calendar reservation needs checking.'}};assert.equal(formPayload(done).active,false);result=await advanceVoiceForm(done,'Cancel my request',literal);assert.match(result.answer,/needs checking/);assert.doesNotMatch(result.answer,/Nothing new/);
});
test('appointment requests use the qualified need and do not promise a calendar booking',async()=>{
 const c=await collect('appointment');assert.equal(c.form.values.details,'A garden office site survey');assert.equal(c.form.phase,'review');while(c.form.phase==='review')await c.run('Yes');assert.match(formQuestion(c.form),/team will still need to confirm a time/);
});

test('unsuitable or unavailable callback times collect a preference without reserving it',async()=>{
 const c=await collect();let form=setAvailability({...c.form,preferenceFirst:false,phase:'availability'},[{start:'2026-12-01T10:00:00Z',label:'Tuesday 1 December at 10 AM'}]);
 let result=await advanceVoiceForm(form,'None of these suit me',literal);assert.equal(result.form.phase,'field');assert.match(result.answer,/day and time/);assert.equal(result.form.start,'');
 result=await advanceVoiceForm(result.form,'Friday afternoon',literal);assert.equal(result.form.values.preferred,'Friday afternoon');assert.equal(result.form.phase,'review');assert.equal(result.form.start,'');assert.ok(reviewItems(result.form).some(item=>item.key==='preferred'&&item.value==='Friday afternoon'));
 form=setAvailability({...form,answered:form.answered.filter(key=>key!=='preferred')},[]);assert.equal(form.phase,'field');assert.match(formQuestion(form),/not booked/);
 result=await advanceVoiceForm(setAvailability({...c.form,preferenceFirst:false,phase:'availability'},[{start:'2026-12-01T10:00:00Z',label:'Tuesday morning'}]),'Could you do Friday afternoon instead?',async()=>({intent:'preferred_time',value:'Friday afternoon',raw:'Friday afternoon'}));assert.equal(result.form.values.preferred,'Friday afternoon');assert.equal(result.form.start,'');
});
