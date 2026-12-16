// Build six: console helpers for next-step messages and the booking pace (src/lib/nextStepMessages.js). The screen
// itself is checked in a real browser by scripts/e2e-next-step.mjs. Synthetic content only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {NEXT_STEP_LIMITS,PACE_OPTIONS,PACE_GOALS,paceOf,splitLinks,linksIn,defaultSpoken,addTriggerLines,validateNextStep,savePayload,timingSummary,dateWindow,triggerCount,firesText,clashText,clashTarget,testSummary,scoreText,historyRows,filterMessages,emptyNextStep} from '../../src/lib/nextStepMessages.js';

const good=(patch:any={})=>({...emptyNextStep(),name:'Gift vouchers',triggers:['Do you sell gift vouchers?'],message:'Buy one here: https://www.example.invalid/vouchers',...patch});

test('limits match the build six contract', ()=>{
 assert.deepEqual(NEXT_STEP_LIMITS,{messages:50,triggers:30,trigger:300,message:1500,spoken:400,name:80,repeatsMin:2,repeatsMax:5});
});

test('pace: two choices, Helpful first recommended and the default, shown only for the booking goals', ()=>{
 assert.deepEqual(PACE_OPTIONS.map(o=>o.label),['Helpful first (recommended)','Book actively']);
 assert.equal(paceOf(undefined),'helpful_first');
 assert.equal(paceOf('anything'),'helpful_first');
 assert.equal(paceOf('book_actively'),'book_actively');
 assert.deepEqual(PACE_GOALS,['qualify_and_book','qualify_only']);
 // 2026.12.16v0.68: the option detail is reworded for the 6.1.1 pacing rules (the 6.1 wording is now wrong).
 assert.match(PACE_OPTIONS[0].detail,/does what the visitor asked first, then asks at most one short question, only when it helps the next step\. Your booking or callback offer waits until the visitor shows interest in booking, prices or availability, or has asked three questions, and is made once/);
});

test('URLs in a message become links; sentence punctuation and other text stay as written', ()=>{
 const parts=splitLinks('Explore our range: https://www.example.invalid/range.\nOr call us (https://www.example.invalid/contact).');
 assert.deepEqual(parts.filter((p:any)=>p.type==='link').map((p:any)=>p.value),['https://www.example.invalid/range','https://www.example.invalid/contact']);
 assert.equal(parts.map((p:any)=>p.value).join(''),'Explore our range: https://www.example.invalid/range.\nOr call us (https://www.example.invalid/contact).');
 assert.deepEqual(linksIn('No links here, just www words.'),[]);
 assert.deepEqual(linksIn('javascript:alert(1) and ftp://x.invalid'),[],'only http and https become links');
 assert.deepEqual(splitLinks(''),[]);
});

test('the default spoken version is the first sentence without web addresses, then the on-screen line', ()=>{
 assert.equal(defaultSpoken('Huge congratulations! Our free guide is here: https://www.example.invalid/guide'),'Huge congratulations! I\'ve put the details on screen.');
 assert.equal(defaultSpoken('See our range: https://www.example.invalid/range.\nThanks!'),'See our range. I\'ve put the details on screen.');
 assert.equal(defaultSpoken(''),'I\'ve put the details on screen.');
 assert.doesNotMatch(defaultSpoken('Book here https://www.example.invalid/book'),/https?:/);
});

test('pasting several lines adds one trigger per line, skipping blanks, repeats, list markers and anything over the limits', ()=>{
 const out=addTriggerLines(['Do you open on Sundays?'],'Do you open on Sundays\n\n- Are you open late?\n2. Do you open on bank holidays?\n'+'x'.repeat(301));
 assert.deepEqual(out.triggers,['Do you open on Sundays?','Are you open late?','Do you open on bank holidays?']);
 assert.equal(out.added,2);assert.equal(out.skipped,2);
 const full=addTriggerLines(Array.from({length:29},(_,i)=>'Trigger '+i),'One more\nOne too many');
 assert.equal(full.triggers.length,30);assert.equal(full.added,1);assert.equal(full.skipped,1);
});

test('editor validation: required fields, limits, spoken without links, repeats and dates', ()=>{
 assert.deepEqual(validateNextStep(good()),{});
 const empty=validateNextStep(emptyNextStep());
 assert.equal(empty.name,'Give the message a name.');
 assert.equal(empty.triggers,'Add at least one question or statement.');
 assert.equal(empty.message,'Write the message visitors will see.');
 assert.match(validateNextStep(good({name:'n'.repeat(81)})).name,/80 characters/);
 assert.match(validateNextStep(good({name:'gift  VOUCHERS'}),[{id:'other',name:'Gift vouchers'}]).name,/already has this name/);
 assert.deepEqual(validateNextStep(good({id:'same'}),[{id:'same',name:'Gift vouchers'}]),{},'a message never clashes with itself');
 assert.match(validateNextStep(good({triggers:Array.from({length:31},(_,i)=>'T'+i)})).triggers,/up to 30 triggers/);
 assert.match(validateNextStep(good({triggers:['ok','']})).triggers,/empty trigger/);
 assert.match(validateNextStep(good({triggers:['t'.repeat(301)]})).triggers,/300 characters/);
 assert.match(validateNextStep(good({triggers:['Open Sunday?','open sunday']})).triggers,/must be different/);
 assert.match(validateNextStep(good({message:'m'.repeat(1501)})).message,/1,500 characters/);
 assert.deepEqual(validateNextStep(good({message:'m'.repeat(1500)})),{});
 assert.match(validateNextStep(good({spoken:'s'.repeat(401)})).spoken,/400 characters/);
 assert.match(validateNextStep(good({spoken:'Go to https://www.example.invalid'})).spoken,/leave out web addresses/);
 assert.match(validateNextStep(good({spoken:'Go to www.example.invalid'})).spoken,/leave out web addresses/);
 assert.match(validateNextStep(good({timing:'after_repeats',repeats:6})).repeats,/between 2 and 5/);
 assert.deepEqual(validateNextStep(good({timing:'after_repeats',repeats:5})),{});
 assert.match(validateNextStep(good({timing:'sometimes'})).timing,/Choose when/);
 assert.match(validateNextStep(good({active_from:'2027-02-10',active_to:'2027-02-01'})).dates,/on or after/);
 assert.deepEqual(validateNextStep(good({active_from:'2027-02-01',active_to:'2027-02-01'})),{},'a one-day window is allowed');
});

test('save sends only the fields the customer edits, trimmed', ()=>{
 const payload=savePayload({...good({id:'m1',triggers:[' A ','',' B'],spoken:'  ',strict:true,timing:'after_repeats',repeats:'3'}),status:'live',history:[1],version:4,dirty:true,dated:true,saved_name:'x'});
 assert.deepEqual(payload,{id:'m1',name:'Gift vouchers',triggers:['A','B'],strict:true,timing:'after_repeats',repeats:3,message:'Buy one here: https://www.example.invalid/vouchers',spoken:'',active_from:'',active_to:''});
 assert.equal('id' in savePayload(good()),false,'a new message has no id');
});

test('list summaries: timing, triggers, date window and fires', ()=>{
 assert.equal(timingSummary({timing:'immediate'}),'Straight away');
 assert.equal(timingSummary({timing:'after_repeats',repeats:3}),'After asked 3 times');
 assert.equal(timingSummary({timing:'conversation_end'}),'When the conversation is ending');
 assert.equal(triggerCount({triggers:['a']}),'1 trigger');assert.equal(triggerCount({triggers:['a','b']}),'2 triggers');
 assert.equal(dateWindow({active_from:'2026-12-01',active_to:'2027-01-06'}),'01/12/2026 to 06/01/2027');
 assert.equal(dateWindow({active_from:'2026-12-01'}),'From 01/12/2026');
 assert.equal(dateWindow({active_to:'2027-01-06'}),'Until 06/01/2027');
 assert.equal(dateWindow({}),'Any date');
 assert.equal(firesText(1),'1 fire in the last 30 days');assert.equal(firesText(0),'0 fires in the last 30 days');assert.equal(firesText(null),'Fires not available');
});

test('clash warnings use the fixed wording and link to the other message', ()=>{
 assert.equal(clashText({trigger:'Open Sunday?',other_id:'m2',other_name:'Opening hours'}),'This trigger is very close to one in Opening hours. Visitors saying this will get Opening hours.');
 assert.equal(clashText({id:'m3',name:'Parking'}),'This trigger is very close to one in Parking. Visitors saying this will get Parking.');
 assert.equal(clashTarget({other_id:'m2'}),'m2');assert.equal(clashTarget({id:'m3'}),'m3');
});

test('Test box: which message, and why or why not', ()=>{
 assert.deepEqual(testSummary({match:{name:'Parking',would_fire:true,reason:'Matched a trigger.'}}),{fires:true,title:'Sends Parking',detail:'Matched a trigger.'});
 assert.deepEqual(testSummary({match:{name:'Parking',would_fire:false,reason:'Draft only.'}}),{fires:false,title:'Matches Parking, but it would not be sent now',detail:'Draft only.'});
 assert.equal(testSummary({match:null,near_misses:[]}).title,'No next-step message would be sent for this wording.');
 assert.equal(scoreText(0.714),'71% similar');assert.equal(scoreText(82),'82% similar');assert.equal(scoreText(undefined),'');
});

test('history is newest first with who and when; search and status filter the list', ()=>{
 const rows=historyRows({history:[{version:1,at:'2026-12-01T10:00:00Z',by:'a@example.invalid'},{version:3,at:'',by:''},{version:2,at:'2026-12-02T10:00:00Z',by:'b@example.invalid'}]});
 assert.deepEqual(rows.map((r:any)=>r.version),[3,2,1]);
 assert.match(rows[1].line,/^Version 2, saved 02\/12\/2026 \d\d:\d\d by b@example\.invalid$/);
 assert.equal(rows[0].line,'Version 3');
 const list=[{id:'1',name:'Parking',status:'live',triggers:['Where can I park?'],message:''},{id:'2',name:'Hours',status:'draft',triggers:['When are you open?'],message:''}];
 assert.deepEqual(filterMessages(list,{query:'PARK'}).map((m:any)=>m.id),['1']);
 assert.deepEqual(filterMessages(list,{query:'open'}).map((m:any)=>m.id),['2'],'search covers triggers');
 assert.deepEqual(filterMessages(list,{status:'draft'}).map((m:any)=>m.id),['2']);
});

test('the console screen uses the shared Shift-select hook and the contract actions; no em dash in its wording', ()=>{
 const panel=fs.readFileSync('src/components/bd/NextStepMessages.jsx','utf8'),editor=fs.readFileSync('src/components/bd/NextStepEditor.jsx','utf8'),pace=fs.readFileSync('src/components/bd/PaceSetting.jsx','utf8'),lib=fs.readFileSync('src/lib/nextStepMessages.js','utf8');
 assert.match(panel,/useRangeSelection\(/);
 assert.match(panel,/range\.input\(item\.id,visibleIds\)/);
 for(const action of ['list','save','publish','pause','delete','bulk_status','rollback','test','coverage','report'])assert.match(panel,new RegExp("'"+action+"'"),action);
 assert.match(pace,/'set_pace'/);
 assert.match(panel,/'manageNextStepMessages'/);
 for(const source of [panel,editor,pace,lib])assert.doesNotMatch(source,/—/);
 assert.match(editor,/Add the questions or statements visitors might use/);
 assert.match(fs.readFileSync('src/components/bd/BdSetupPanel.jsx','utf8'),/<NextStepMessages store=\{nextStep\}\/>/);
});

test('help: next-step messages, testing them and the pace setting are described and retrievable', async()=>{
 const {HELP_ARTICLES}=await import('../../server/content/help-library.ts');
 const {chunkText,retrieveChunks}=await import('../../server/shared/knowledge.ts');
 const raw=fs.readFileSync('server/content/engage-help.json','utf8');
 assert.ok(raw.split('\n').slice(0,-1).every(line=>line.endsWith('\r')),'the help file keeps CRLF line endings');
 const body=(key:string)=>HELP_ARTICLES.find((a:any)=>a.key===key)?.body||'';
 assert.match(body('next-step-messages'),/exactly as you wrote it/);
 assert.match(body('next-step-messages'),/up to 50 next-step messages in a workspace, up to 30 triggers in each/);
 assert.match(body('next-step-messages'),/1,500 characters/);
 assert.match(body('next-step-messages'),/Send after the visitor has asked about this 2, 3, 4 or 5 times/);
 assert.match(body('next-step-messages'),/no web address is read aloud/);
 assert.match(body('next-step-messages-testing'),/Try a visitor message/);
 assert.match(body('next-step-messages-testing'),/This trigger is very close to one in <name>\. Visitors saying this will get <name>\./);
 assert.match(body('next-step-messages-testing'),/Restore this version/);
 assert.match(body('enquiry-wording'),/Helpful first \(recommended\) is the default/);
 assert.match(body('how-visitors-book'),/Booking pace: above this card/);
 // 6.1.1 (audit): the help describes Helpful first as it now works: answer, one relevant follow-up, the offer once.
 // 2026.12.16v0.68: changed because the product owner replaced "asks one short, relevant follow-up question" with "does
 // what the visitor asked first and asks at most one short question, only when it helps" (the old copy is now wrong).
 for(const key of ['assistant-pace','enquiry-wording','how-visitors-book','qualification-bank'])assert.match(body(key),/does what the visitor asked first/,key);
 for(const key of ['assistant-pace','enquiry-wording','how-visitors-book','qualification-bank'])assert.match(body(key),/at most one short question/,key);
 assert.doesNotMatch(HELP_ARTICLES.map((a:any)=>a.body).join('\n'),/one short, relevant follow-up question/,'The replaced 6.1 wording is gone');
 for(const key of ['assistant-pace','enquiry-wording','how-visitors-book','qualification-bank'])assert.match(body(key),/booking or callback offer waits until the visitor shows interest/,key);
 // 2026.12.16v0.68: changed for the same reason: the instant reply's follow-up now follows the stop rules.
 assert.match(body('instant-replies'),/asks that follow-up question only when it is allowed one/);
 assert.doesNotMatch(body('assistant-pace'),/asks none of your qualifying questions|more help and fewer questions/);
 const all=HELP_ARTICLES.map((a:any)=>a.body).join('\n');
 assert.doesNotMatch(all,/that question is asked only when the pace allows one|asks none of these questions until|asks your questions only once the visitor shows interest|asks a qualifying question only once/);
 assert.doesNotMatch(PACE_OPTIONS[0].detail,/—/);
 for(const key of ['next-step-messages','next-step-messages-testing','enquiry-wording','how-visitors-book'])assert.doesNotMatch(body(key),/—/,key);
 const chunks=HELP_ARTICLES.flatMap((article:any)=>chunkText(article.body,{maxChars:1200}).map((part:any,index:number)=>({id:article.key+'-'+index,source_id:article.key,source_title:article.title,content:part.content||part.text||part,search_text:(article.title+' '+(part.content||part.text||part)).toLowerCase()})));
 for(const [query,expected] of [['How do I add next-step messages with triggers?','next-step-messages'],['How can I test which next-step message a visitor message would send?','next-step-messages-testing'],['How hard should the assistant work towards a booking, helpful first or book actively?','enquiry-wording']])
  assert.ok(retrieveChunks(chunks,query,8).some((row:any)=>row.source_id===expected),query);
});
