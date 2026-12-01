import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveVoiceController,liveVoiceConfiguration,liveVoiceEnabled} from '../../server/shared/live-voice.ts';
const input=(delta,id='input1')=>({type:'session.input_transcript.delta',event_id:id,delta});
const delegation=(id='d1',event_id='event1')=>({type:'session.delegation.created',event_id,delegation:{id,target:'client'}});
test('live voice configuration keeps model, instructions and delegation on the server',()=>{
 const config=liveVoiceConfiguration();assert.equal(config.store,false);assert.match(config.instructions,/neutral British \(UK\) accent/);assert.match(config.instructions,/never an American accent/);assert.equal(config.audio.output.voice,'vesper');assert.equal(config.input[0].role,'developer');assert.equal(config.input[0].content[0].type,'input_text');assert.match(config.input[0].content[0].text,/begin immediately/);
 assert.deepEqual(config.client.data_channel.allowed_client_events,['session.close']);
 assert.equal(config.delegation.type,'client');assert.match(config.instructions,/Delegate EVERY question/);assert.match(config.instructions,/price.*condition/);
 const old=process.env.PUBLIC_ORIGIN,key=process.env.OPENAI_API_KEY;
 try{process.env.OPENAI_API_KEY='synthetic';process.env.PUBLIC_ORIGIN='https://engage.mialab.co.uk';assert.equal(liveVoiceEnabled(),false);process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';assert.equal(liveVoiceEnabled(),true);delete process.env.OPENAI_API_KEY;assert.equal(liveVoiceEnabled(),false);}finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});
test('delegation uses actual transcripts, preserves verified qualifications and runs once',async()=>{
 const calls=[],events=[],turns=[];
 const controller=createLiveVoiceController({ask:async question=>{calls.push(question);return {answer:'Studios start at £18,500, excluding site preparation.'};},send:e=>events.push(e),onTurn:t=>turns.push(t),onError:assert.fail});
 controller.handle(input('How much '));controller.handle(input('is a studio?','input2'));
 controller.handle(delegation());controller.handle(delegation());controller.handle(delegation('d1','other-replay'));
 await controller.drain();assert.deepEqual(calls,['How much is a studio?']);assert.equal(turns.length,1);
 const result=JSON.parse(events.find(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).content);assert.equal(result.approvedAnswer,'Studios start at £18,500, excluding site preparation.');
});
test('a correction while checking suppresses the stale spoken result and queues the new request',async()=>{
 let finish;const calls=[],events=[];const first=new Promise(resolve=>{finish=resolve;});
 const controller=createLiveVoiceController({ask:async question=>{calls.push(question);return calls.length===1?first:{answer:'The larger room starts at £24,500.'};},send:e=>events.push(e),onTurn(){},onError:assert.fail});
 controller.handle(input('What is the studio price?'));controller.handle(delegation());await new Promise(resolve=>setImmediate(resolve));
 controller.handle(input('Actually, the larger room.','i2'));controller.handle(delegation('d2','e2'));finish({answer:'Studios start at £18,500.'});await controller.drain();
 assert.equal(events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).length,1);assert.match(calls[1],/studio price.*\nCaller clarification: Actually, the larger room/);
 assert.match(events.find(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).content,/24,500/);
});
test('closed sessions and failed lookups never speak a late or invented answer',async()=>{
 let finish;const events=[];const controller=createLiveVoiceController({ask:()=>new Promise(resolve=>{finish=resolve;}),send:e=>events.push(e),onTurn:assert.fail,onError:assert.fail});
 controller.handle(input('What services do you offer?'));controller.handle(delegation());await new Promise(resolve=>setImmediate(resolve));controller.close();finish({answer:'A late reply.'});await controller.drain();
 assert.equal(events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).length,0);
 const failed=[],retries=[];const bad=createLiveVoiceController({ask:async()=>{throw Error('private provider detail');},send:e=>failed.push(e),onTurn:turn=>retries.push(turn),onError:assert.fail});
 bad.handle(input('A business question'));bad.handle(delegation());await bad.drain();assert.equal(retries[0].reply.retryable,true);assert.match(JSON.parse(failed.at(-1).content).approvedAnswer,/try asking again/);assert.doesNotMatch(failed.at(-1).content,/private provider/);
});
test('an unsplittable oversized answer asks a focused spoken question without cutting off qualifications',async()=>{
 const events=[];const controller=createLiveVoiceController({ask:async()=>({answer:'x'.repeat(900)}),send:e=>events.push(e),onTurn(){},onError:assert.fail});controller.handle(input('What are all the terms?'));controller.handle(delegation());await controller.drain();assert.match(events.at(-1).content,/more focused question/);assert.doesNotMatch(events.at(-1).content,/Full terms/);
});

test('active request forms advance from quiet speech even when Live does not delegate',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const calls=[],events=[];
 const controller=createLiveVoiceController({initialRequestForm:true,ask:async (text,control)=>{calls.push({text,turnId:control.turnId});return {answer:'What name should I put on your request?',bd:{voiceForm:{active:true}}};},send:e=>events.push(e),onTurn(){},onError:assert.fail});
 controller.handle(input('Yes'));t.mock.timers.tick(1500);await controller.drain();assert.equal(calls.length,0);
 controller.handle(input(', please','i2'));t.mock.timers.tick(2499);await controller.drain();assert.equal(calls.length,0);
 t.mock.timers.tick(1);await controller.drain();assert.equal(calls.length,1);assert.equal(calls[0].text,'Yes, please');assert.match(calls[0].turnId,/^live_transcript_/);
 assert.ok(events.some(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')&&e.delegation_id===null&&/What name/.test(e.content)));
 controller.handle(delegation());await controller.drain();assert.equal(calls.length,1);assert.ok(events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).every(e=>typeof e.content==='string'));assert.equal(events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).length,1);assert.ok(events.some(e=>e.type==='session.thinking.append'&&e.delegation_id==='d1'&&/already answered/.test(e.content)));controller.close();
});

test('normal delegation cancels the fallback and follow-up after completion still reaches the backend',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});const calls=[];
 const controller=createLiveVoiceController({initialRequestForm:true,ask:async text=>{calls.push(text);return {answer:'The callback request is saved.',bd:{voiceForm:{active:false,phase:'complete'}}};},send(){},onTurn(){},onError:assert.fail});
 controller.handle(input('Confirm my request'));controller.handle(delegation());await controller.drain();t.mock.timers.tick(5000);await controller.drain();assert.equal(calls.length,1);
 controller.handle(input('Where is the boutique?','i2'));t.mock.timers.tick(5000);await controller.drain();assert.deepEqual(calls,['Confirm my request','Where is the boutique?']);controller.close();
});

test('new speech invalidates a form fallback in flight and closing cancels queued speech',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});let finish,current;const calls=[],spoken=[];
 const controller=createLiveVoiceController({initialRequestForm:true,ask:async (text,control)=>{calls.push(text);current=control;return calls.length===1?new Promise(resolve=>{finish=resolve;}):{answer:'What is the corrected email?',bd:{voiceForm:{active:true}}};},send:e=>{if(e.type==='session.commentary.append')spoken.push(e);},onTurn(){},onError:assert.fail});
 controller.handle(input('Yes'));t.mock.timers.tick(2500);await new Promise(resolve=>setImmediate(resolve));
 controller.handle(input('No, change my email','i2'));assert.equal(current.isCurrent(),false);t.mock.timers.tick(2500);finish({answer:'Old approval',bd:{voiceForm:{active:true}}});await controller.drain();assert.equal(calls.length,2);assert.equal(spoken.length,1);assert.doesNotMatch(spoken[0].content,/Old approval/);
 controller.handle(input('Yes','i3'));controller.close();t.mock.timers.tick(5000);await controller.drain();assert.equal(calls.length,2);
});

test('complete approved paragraphs are streamed without losing conditions or forcing the caller into text',async()=>{const answer='A studio starts at £18,500, excluding site preparation. '.repeat(5)+'\n\n'+'Delivery is quoted separately and depends on access. '.repeat(5),events=[];const controller=createLiveVoiceController({ask:async()=>({answer}),send:e=>events.push(e),onTurn(){},onError:assert.fail});controller.handle({type:'session.input_transcript.delta',event_id:'paragraphs-input',delta:'What does it cost?'});controller.handle({type:'session.delegation.created',event_id:'paragraphs-task',delegation:{id:'paragraphs',target:'client'}});await controller.drain();const spoken=events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"'));assert.ok(spoken.length>=2);assert.equal(spoken.map(e=>JSON.parse(e.content).approvedAnswer).join(''),answer);assert.ok(spoken.every(e=>Buffer.byteLength(e.content)<=480));assert.ok(spoken.every(e=>!e.content.includes('shown in the chat')));});

test('tapped form choices are checked by the application and keep the voice controller active',async()=>{
 const calls=[],events=[],turns=[];
 const controller=createLiveVoiceController({initialRequestForm:true,ask:async(question,control)=>{calls.push(question);assert.equal(control.isCurrent(),true);return {answer:'Please check your Email address: alex@example.invalid. Is that correct?',bd:{voiceForm:{active:true,phase:'review'}}};},send:e=>events.push(e),onTurn:t=>turns.push(t),onError:assert.fail});
 await controller.answer('Option 1');await controller.answer('Yes');
 assert.deepEqual(calls,['Option 1','Yes']);assert.equal(turns.length,2);
 assert.equal(events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).length,2);
 assert.equal(events.some(e=>e.type==='session.close'),false);
 controller.close();assert.throws(()=>controller.answer('Yes'),/No active/);
 const business=createLiveVoiceController({ask:assert.fail,send:assert.fail,onTurn:assert.fail,onError:assert.fail});
 assert.throws(()=>business.answer('Yes'),/No active/);business.close();
});

test('a tapped confirmation carries its displayed form version and invalidates an older spoken turn',async()=>{
 let finish;const pending=new Promise(resolve=>{finish=resolve;}),calls=[],turns=[],events=[];
 const controller=createLiveVoiceController({initialRequestForm:true,ask:async(question,control)=>{calls.push({question,control});if(calls.length===1)await pending;return {answer:'Please check the latest detail.',bd:{voiceForm:{active:true}}};},send:e=>events.push(e),onTurn:t=>turns.push(t),onError:assert.fail});
 controller.handle(input('old spoken answer'));controller.handle(delegation());await new Promise(resolve=>setImmediate(resolve));
 const tapped=controller.answer('Yes',12);assert.equal(calls[0].control.isCurrent(),false);finish();await tapped;
 assert.equal(calls[1].question,'Yes');assert.equal(calls[1].control.formVersion,12);assert.equal(turns[0].interrupted,true);
 assert.equal(events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).length,1);controller.close();
});


// CH07 (spec 14.7): this test previously required a fixed "I'm looking into that now for you." on the first lookup,
// sent immediately whether or not anything was slow, and never spoken by the application renderer.
test('a slow business lookup gets one typed progress update after the delay; a fast lookup gets none',async()=>{
 let finish;const events=[],turns=[];let count=0;
 const controller=createLiveVoiceController({progressOptions:{delayMs:20},ask:async()=>++count===1?new Promise(resolve=>{finish=resolve;}):{answer:'The team can explain that.'},send:e=>events.push(e),onTurn:t=>turns.push(t),onError:assert.fail});
 controller.handle(input('Can you help with a house move?'));controller.handle(delegation());await new Promise(resolve=>setImmediate(resolve));
 const commentary=()=>events.filter(e=>e.type==='session.commentary.append'&&e.content.includes('"progress"'));
 assert.equal(commentary().length,0,'Nothing is said before the delay');
 await new Promise(resolve=>setTimeout(resolve,40));
 assert.equal(commentary().length,1);
 const update=JSON.parse(commentary()[0].content).progress;
 assert.equal(update.type,'progress');assert.equal(update.operation,'answer_lookup');assert.ok(update.operation_id);
 assert.notEqual(update.text,'I’m looking into that now for you.');assert.equal(turns.length,0);
 finish({answer:'The property team handles house purchases.'});await controller.drain();assert.equal(turns.length,1);assert.equal(turns[0].reply.answer,'The property team handles house purchases.','Progress is never stored as an answer');
 controller.handle(input('What happens next?','i2'));controller.handle(delegation('d2','e2'));await controller.drain();
 await new Promise(resolve=>setTimeout(resolve,40));
 assert.equal(commentary().length,1,'A fast lookup gets no progress update');controller.close();
});

test('voice opens with the application greeting once without waiting for caller speech',()=>{const events=[];const controller=createLiveVoiceController({ask:assert.fail,send:event=>events.push(event),onTurn:assert.fail,onError:assert.fail});controller.ready();controller.ready();assert.equal(events.filter(event=>event.type==='session.commentary.append').length,1);assert.match(events.at(-1).content,/How can I help you today/);controller.close();controller.ready();assert.equal(events.filter(event=>event.type==='session.commentary.append').length,1);});
test('resuming a request speaks its current question and does not restart collection',()=>{const events=[];const controller=createLiveVoiceController({initialRequestForm:true,openingQuestion:'What day and time would work best for your callback?',ask:assert.fail,send:event=>events.push(event),onTurn:assert.fail,onError:assert.fail});controller.ready();assert.match(events.at(-1).content,/What day and time/);assert.doesNotMatch(events.at(-1).content,/Hello|May I collect/);controller.close();});
test('an opening never interrupts a caller who has already started speaking',()=>{const events=[];const controller=createLiveVoiceController({ask:assert.fail,send:event=>events.push(event),onTurn:assert.fail,onError:assert.fail});controller.handle(input('Hello'));controller.ready();assert.equal(events.length,0);controller.close();});
test('invalid manual edits return validation without closing voice or publishing a stale summary',async()=>{const events=[],turns=[];const controller=createLiveVoiceController({initialRequestForm:true,ask:async(_text,control)=>({formEditErrors:{email:'Enter a valid email address.'}}),send:event=>events.push(event),onTurn:turn=>turns.push(turn),onError:assert.fail});const result=await controller.edit({email:'invalid'},3);assert.ok(result.formEditErrors.email);assert.equal(turns.length,0);assert.equal(events.some(event=>event.type==='session.close'),false);controller.close();});

test('collecting details or saving a pending request keeps the conversation open until a verified booking',async()=>{for(const [phase,status,pending,expected] of [['review','',false,true],['complete','New',false,true],['complete','Needs follow-up',true,true],['complete','Scheduled',false,false],['cancelled','',false,false]]){const events=[];const controller=createLiveVoiceController({ask:async()=>({answer:'Actual application result.',bd:{voiceForm:{phase,active:phase==='review',receipt:{status,pending}}}}),send:event=>events.push(event),onTurn(){},onError:assert.fail});controller.handle(input('Please continue'));controller.handle(delegation());await controller.drain();const control=events.filter(event=>event.type==='session.thinking.append').map(event=>{try{return JSON.parse(event.content);}catch{return null;}}).find(value=>value&&'keepConversationOpen' in value);assert.equal(control.keepConversationOpen,expected);assert.equal(control.bookingConfirmed,status==='Scheduled'&&!pending);assert.equal(events.some(event=>event.type==='session.close'),false);controller.close();}});


test('long approved spoken answers retain every qualification without asking the caller to narrow the question',async()=>{
 const answer='The conference room holds 100 people. '.repeat(15)+'The published rate is £68 per delegate; no discount is authorised. Could you tell me your preferred day?';
 const events=[];const controller=createLiveVoiceController({ask:async()=>({answer}),send:e=>events.push(e),onTurn(){},onError:assert.fail});
 controller.handle(input('Can we bring 300 people?'));controller.handle(delegation());await controller.drain();
 const contents=events.filter(e=>e.type==='session.commentary.append'&&!e.content.includes('"progress"')).map(e=>e.content);
 assert.ok(contents.length>1);assert.equal(contents.map(c=>JSON.parse(c).approvedAnswer).join(''),answer);assert.ok(contents.every(c=>Buffer.byteLength(c)<=480));
 assert.ok(events.some(e=>e.type==='session.thinking.append'&&e.content.includes('one complete answer')));controller.close();
});


test('adding contact details during a lookup preserves continuation instead of discarding the earlier name',async()=>{
 let finish;const calls=[],events=[];
 const controller=createLiveVoiceController({initialRequestForm:true,ask:async question=>{calls.push(question);if(calls.length===1)return new Promise(resolve=>{finish=resolve;});return {answer:'What day and time works for you?',bd:{voiceForm:{active:true}}};},send:e=>events.push(e),onTurn(){},onError:assert.fail});
 controller.handle(input('My name is Alex Taylor'));controller.handle(delegation());await new Promise(resolve=>setImmediate(resolve));
 controller.handle(input('and my email is alex@example.invalid','continuation-input'));controller.handle(delegation('continuation','continuation-event'));finish({answer:'The old question',bd:{voiceForm:{active:true}}});await controller.drain();
 assert.equal(calls.length,2);assert.match(calls[1],/Alex Taylor\nCaller continuation: and my email/);assert.doesNotMatch(calls[1],/Caller clarification/);assert.equal(events.filter(e=>e.type==='session.commentary.append').length,1);controller.close();
});


test('an opening already spoken from seeded context is not repeated by a late ready event',()=>{
 const events=[];const controller=createLiveVoiceController({ask:assert.fail,send:event=>events.push(event),onTurn:assert.fail,onError:assert.fail});
 controller.handle({type:'session.output_transcript.delta',event_id:'opening-output',delta:'Hello'});controller.ready();controller.ready();assert.equal(events.length,0);controller.close();
});

// CH07: replaces the test that only the first lookup supplied the fixed checking phrase.
test('request-form turns get no lookup progress, and new speech cancels a pending update',async()=>{
 const events=[];const controller=createLiveVoiceController({progressOptions:{delayMs:20},ask:async()=>({answer:'Application next question.',bd:{voiceForm:{active:true}}}),send:event=>events.push(event),onTurn(){},onError:assert.fail});
 controller.handle(input('I need a solicitor'));controller.handle(delegation());await controller.drain();
 controller.handle(input('My name is Alex Taylor','input-next'));controller.handle(delegation('next','event-next'));await controller.drain();
 await new Promise(resolve=>setTimeout(resolve,40));
 assert.equal(events.filter(event=>event.type==='session.commentary.append'&&event.content.includes('"progress"')).length,0,'Fast work and request-form answers stay silent');
 assert.ok(events.some(event=>event.type==='session.thinking.append'&&event.content.includes('Remain silent')));controller.close();
 const later=[];let release;
 const slow=createLiveVoiceController({progressOptions:{delayMs:30},ask:()=>new Promise(resolve=>{release=resolve;}),send:event=>later.push(event),onTurn(){},onError(){}});
 slow.handle(input('Can you do Thursday?','t1'));slow.handle(delegation('d1','e1'));await new Promise(resolve=>setImmediate(resolve));
 slow.handle(input(' Actually Friday','t2'));
 await new Promise(resolve=>setTimeout(resolve,60));
 assert.equal(later.filter(event=>event.content?.includes('"progress"')).length,0,'An update for the superseded request is cancelled');
 release({answer:'Thursday is available.'});slow.close();
});

test('external speech still receives its opening when the muted provider already generated one',()=>{
 const events=[];const controller=createLiveVoiceController({externalSpeech:true,ask:assert.fail,send:event=>events.push(event),onTurn:assert.fail,onError:assert.fail});controller.handle({type:'session.output_transcript.delta',delta:'Unheard opening'});controller.ready();controller.ready();assert.equal(events.filter(event=>event.type==='session.commentary.append').length,1);controller.close();
});

test('an ordinary undelivered voice turn gets one retry reply and the next question still works',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const calls=[],turns=[];
 const controller=createLiveVoiceController({ask:async question=>{
  calls.push(question);
  if(calls.length===1)throw Error('Temporary backend error');
  return {answer:'We are on Manor Lane.'};
 },send(){},onTurn:turn=>turns.push(turn),onError:assert.fail});
 controller.handle(input('Where are you?'));
 t.mock.timers.tick(2500);await controller.drain();
 assert.equal(turns[0].reply.retryable,true);
 controller.handle(delegation());await controller.drain();
 assert.deepEqual(calls,['Where are you?']);
 controller.handle(input('Where is the boutique?','i2'));
 t.mock.timers.tick(2500);await controller.drain();
 assert.deepEqual(calls,['Where are you?','Where is the boutique?']);
 assert.equal(turns[1].reply.answer,'We are on Manor Lane.');
 controller.close();
});
