// v0.7 QA (four-surface journey walk, docs/v07-QA-JOURNEYS.md): the line saved when a visitor sends a booking, callback
// or request form is plain English, is shown as the form (not as the visitor's words) in the handover email, and a time
// already reserved in the calendar is announced as a booking. Pure functions only; no store or network.
import test from 'node:test';
import assert from 'node:assert/strict';
process.env.DB_ENGINE='sqlite';
const {formSentLine,isFormEvidence,formEvidenceText}=await import('../../server/shared/form-evidence.ts');
const {transcriptLines,handoverSubject}=await import('../../server/shared/handover.ts');

test('the form line is plain English and never raw data or an internal phrase',()=>{
 const appointment=formSentLine('appointment'),request=formSentLine('appointment request',{preferredTime:'Weekday after 5pm'});
 assert.equal(appointment,'Sent the appointment form with their name, email address and phone number, and agreed to share them and this conversation with the team.');
 assert.match(request,/^Sent the appointment request form with their name, email address and phone number, preferred time: Weekday after 5pm, and agreed/);
 for(const line of [appointment,request,formSentLine('callback'),formSentLine('callback request')]){assert.doesNotMatch(line,/[{}"]|Reviewed|consent for callback|—/);}
});

test('new and older form lines are recognised; ordinary visitor words are not',()=>{
 assert.ok(isFormEvidence({role:'visitor',content:formSentLine('callback')}));
 assert.ok(isFormEvidence({role:'visitor',content:'anything',callback_request_id:'abc'}));
 assert.ok(isFormEvidence({role:'visitor',content:'Reviewed callback details and gave consent for callback follow-up. Request reference 0123456789abcdef01234567.'}));
 assert.ok(isFormEvidence({role:'visitor',content:'Reviewed callback request: {"name":"A","email":"a@example.invalid"}'}));
 assert.ok(!isFormEvidence({role:'visitor',content:'Can I book an appointment please?'}));
 assert.ok(!isFormEvidence({role:'agent',content:formSentLine('appointment')}));
 assert.equal(formEvidenceText({content:'Reviewed callback request: {"name":"A","email":"a@example.invalid"}'}),'Sent the request form with their contact details.');
});

const ctx=(over:any={})=>({workspace:{business_name:'Ivory Lane Bridal'},kind:'CallbackRequest',type:'appointment',firstName:'Amelia',labels:{},answers:{appointment_type:'Bridal appointment'},timezone:'Europe/London',
 // reservation_state added (fix-handover H1): a time is booked only when the calendar confirmed the reservation.
 record:{id:'bf9b1b0a45fcf93209ed8000',start:'2026-12-08T09:00:00.000Z',status:'Scheduled',reservation_state:'reserved',service_label:'specialist callback'},
 messages:[{role:'visitor',content:'Can I book a bridal appointment please?',created_date:'2026-12-07T23:03:00.000Z'},
  {role:'agent',content:'Please add your details in the form below.',created_date:'2026-12-07T23:03:01.000Z'},
  {role:'visitor',content:'Reviewed callback details and gave consent for callback follow-up. Request reference bf9b1b0a45fcf93209ed8000.',callback_request_id:'bf9b1b0a45fcf93209ed8000',created_date:'2026-12-07T23:03:30.000Z'}],...over});

test('the handover transcript shows the form line as the form, not as the visitor',()=>{
 const lines=transcriptLines(ctx());
 assert.deepEqual(lines.map((l:any)=>l.speaker),['Visitor','Assistant','Form']);
 assert.equal(lines[2].role,'form');assert.doesNotMatch(lines[2].text,/Reviewed|bf9b1b0a/);
});

test('a reserved time is announced as booked; a request stays a request; the default callback label never names an appointment',()=>{
 // The subject now also carries the booked time in UK time (fix-handover At a glance, review change 2).
 assert.equal(handoverSubject(ctx()),'New appointment booked: Amelia, Tue 08/12/2026 09:00 GMT, bridal appointment (Ivory Lane Bridal, ref 09ED8000)');
 assert.match(handoverSubject(ctx({record:{...ctx().record,status:'New',start:''}})),/^New appointment request: Amelia, bridal appointment /);
 assert.match(handoverSubject(ctx({kind:'LeadRequest',answers:{},record:{id:'x1',service_label:'specialist callback'}})),/^New appointment request: Amelia \(/);
 // A callback on 08/12/2026 is "Urgent: callback today" when the suite runs on that date (handover M6); any other day it is not.
 assert.match(handoverSubject(ctx({type:'callback',answers:{},record:{...ctx().record,service_label:'Alterations'}})),/^(?:Urgent: callback today\. )?New callback booked: Amelia, Tue 08\/12\/2026 09:00 GMT, alterations /);
});
