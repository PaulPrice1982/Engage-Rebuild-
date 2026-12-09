// Screen-by-screen action audit, 09/12/2026. After a saved voice did not reach Try assistant or the website, every
// Command Centre control was checked against what the running assistant actually reads. This gate holds the fixes:
// each test saves or changes something through the real code path and checks the effect a visitor would see.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';
import {validate} from '../../server/runtime/schema.ts';
import * as governance from '../../server/shared/staff-governance.ts';
import {liveCorePack,clearLiveCore} from '../../server/shared/live-core.ts';
import {buildInstructions,platformRules} from '../../server/shared/live-brain.ts';
import {liveTurnPlan} from '../../server/shared/live-turn-plan.ts';
import {timeFormat,validatePreferences,realtimeVoiceFor} from '../../server/shared/tenant-preferences.mjs';

async function fixture(name:string,{user={role:'user',email:'owner@example.com'} as any,seed={} as any,extra={} as any}={}){
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'}],...seed});
 const file='server/functions/'+name+'/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user,revokePilotEmails:async()=>{}};
  else if(extra[ref.split('/').pop()])deps[ref]=extra[ref.split('/').pop()];
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 return {...f,call};
}

test('Enquiry setup: "Send my booking link" saves a record the database accepts',async()=>{
 // The in-memory store skips the schema, so a booking_mode the real table refused passed every earlier test.
 assert.doesNotThrow(()=>validate('BDConfigVersion',{booking_mode:'booking_link'}));
 const f=await fixture('manageBdSetup',{extra:{'calendar.ts':{calendarReadiness:async()=>({live:false,reason:'none'})}}});
 const before=await f.call({action:'getSettings'});
 const saved=await f.call({action:'saveSettings',meta:{...before.data.meta,booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://diary.example.com/book'},version:before.data.version});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 for(const row of f.tables.BDConfigVersion||[])assert.doesNotThrow(()=>validate('BDConfigVersion',row),'every saved version must fit the table');
});

test('Knowledge: a withdrawn source stops reaching the assistant at once, not after the cache expires',async()=>{
 clearLiveCore();
 let revision='r1',chunks=[{source_id:'s1',source_title:'Prices',content:'Gowns from 900 pounds.'}];
 const service={knowledgeSourceRevision:async()=>revision};
 const first=await liveCorePack(service,'W',{load:async()=>chunks});
 assert.match(first,/900 pounds/);
 revision='r2';chunks=[];
 const after=await liveCorePack(service,'W',{load:async()=>chunks});
 assert.doesNotMatch(after,/900 pounds/,'the withdrawn fact must be gone on the next reply');
});

test('Assistant: a saved assistant name reaches the live assistant; the default name is not used as one',()=>{
 assert.match(buildInstructions({workspace:{business_name:'Acme',agent_name:'Priya'}}),/You are Priya, /);
 assert.match(buildInstructions({workspace:{business_name:'Acme',agent_name:'Priya'},channel:'voice'}),/say you are Priya/);
 assert.doesNotMatch(buildInstructions({workspace:{business_name:'Acme',agent_name:'Assistant'}}),/You are Assistant/);
});

test('Assistant: an older http:// logo does not block saving anything else, but a new http:// logo is refused',async()=>{
 const f=await fixture('updateAgentSettings',{seed:{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',logo_url:'http://old.example/logo.png',agent_name:'Old'}]}});
 const kept=await f.call({settings:{agent_name:'New',logo_url:'http://old.example/logo.png'},values:{agent_name:'New',logo_url:'http://old.example/logo.png'}});
 assert.notEqual(kept.data?.error,'Logo URL must use HTTPS.');
 const changed=await f.call({settings:{logo_url:'http://new.example/logo.png'},values:{logo_url:'http://new.example/logo.png'}});
 assert.equal(changed.data?.error,'Logo URL must use HTTPS.');
});

test('Platform settings: scope policy, exact quotes and follow-up offers reach the live assistant',()=>{
 const rules=platformRules({scopePolicy:'Only discuss bridalwear.',allowExactQuotes:false,offerHandoffForMissingDetail:false});
 assert.match(rules,/Scope policy .*: Only discuss bridalwear\./);
 assert.match(rules,/Never quote approved material word for word/);
 assert.match(rules,/do not offer a team follow-up unless the visitor asks/);
 assert.doesNotMatch(platformRules({allowExactQuotes:true,offerHandoffForMissingDetail:true}),/word for word|team follow-up/);
});

test('Proactive messages: a message linked to a journey starts that journey under the live engine',()=>{
 const graph={routes:[{id:'veils',label:'Veils',entry:'veil'}],nodes:[{id:'veil',type:'question',prompt:'Which length?'}],edges:[]};
 const plan:any=liveTurnPlan({conversation:{},engagement:{questions:[]},graph,state:{},position:{route:'',node:'',stack:[]},text:'hello',proactive:{route:'veils'}});
 assert.equal(plan.web?.route,'veils');
 const without:any=liveTurnPlan({conversation:{},engagement:{questions:[]},graph,state:{},position:{route:'',node:'',stack:[]},text:'hello'});
 assert.notEqual(without.web?.route,'veils');
});

test('Voice & region: the time format saves in either spelling and is used as 12 or 24 hours',()=>{
 assert.equal(timeFormat('24h'),'24');assert.equal(timeFormat('24'),'24');assert.equal(timeFormat('12h'),'12');assert.equal(timeFormat(''),'12');
 assert.doesNotThrow(()=>validatePreferences({time_format:'24h'}));
});

test('Staff AI settings: a changed assistant voice is the voice of the next live call',async()=>{
 const key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='sk-test-placeholder';
 try{
 const f=await fixture('configureTenantAI',{user:{role:'admin',email:'staff@detent.example'},seed:{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',voice_name:'coral',realtime_voice_name:'marin',speech_model:'gpt-4o-mini-tts',voice_enabled:true}]}});
 const saved=await f.call({settings:{voice_name:'sage'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row=f.tables.Workspace.find((item:any)=>item.id==='A');
 assert.equal(realtimeVoiceFor(row),'sage');
 }finally{if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});

test('Conversations and Leads: the follow-up status select saves; a booked lead cannot be moved off its booking here',async()=>{
 const seed={LeadRequest:[{id:'L1',workspace_id:'A',owner_email:'owner@example.com',status:'new',callback_state:'requested'},{id:'L2',workspace_id:'A',owner_email:'owner@example.com',status:'new',callback_state:'booked',appointment_id:'appt1'}]};
 const f=await fixture('manageLeadRequest',{seed});
 const saved=await f.call({action:'update',leadId:'L1',id:'L1',status:'contacted'});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.equal(f.tables.LeadRequest.find((row:any)=>row.id==='L1').status,'contacted');
 const booked=await f.call({action:'update',leadId:'L2',id:'L2',callbackState:'requested',callback_state:'requested'});
 assert.equal(booked.status,409);
 assert.equal(f.tables.LeadRequest.find((row:any)=>row.id==='L2').callback_state,'booked');
});

test('Staff AI settings: choosing a voice moves live calls to it; saving anything else never does',async()=>{
 // Auditor finding: the stored assistant voice and the live call voice can differ; saving the shown one changed nothing.
 const key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='sk-test-placeholder';
 try{
  const audits:any[]=[];
  const f=await fixture('configureTenantAI',{user:{role:'admin',email:'staff@detent.example'},seed:{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',voice_name:'coral',realtime_voice_name:'marin',speech_model:'gpt-4o-mini-tts',voice_enabled:true}]},extra:{'staff-governance.ts':{...governance,auditStaff:async(_s:any,_u:any,entry:any)=>{audits.push(entry);}}}});
  // Saving another setting leaves the live call voice alone (re-audit finding: the screen sends its whole form).
  assert.equal((await f.call({settings:{voice_name:'coral',answer_model:'gpt-4.1-mini'}})).status,200);
  assert.equal(realtimeVoiceFor(f.tables.Workspace.find((item:any)=>item.id==='A')),'marin');
  assert.equal((await f.call({settings:{answer_model:'gpt-4.1-mini'}})).status,200);
  assert.equal(realtimeVoiceFor(f.tables.Workspace.find((item:any)=>item.id==='A')),'marin');
  // Choosing the voice on the screen (voiceChanged) makes it the live call voice, even when it is the stored one.
  assert.equal((await f.call({settings:{voice_name:'coral'},voiceChanged:true})).status,200);
  assert.equal(realtimeVoiceFor(f.tables.Workspace.find((item:any)=>item.id==='A')),'coral');
  // liveVoice puts back the voice of live calls on its own, so the deployed-site check restores both voices exactly.
  assert.equal((await f.call({settings:{voice_name:'nova'},liveVoice:'marin'})).status,200);
  const ws=f.tables.Workspace.find((item:any)=>item.id==='A');
  assert.equal(ws.voice_name,'nova');
  assert.equal(realtimeVoiceFor(ws),'marin');
  assert.equal((await f.call({settings:{voice_name:'nova'},liveVoice:'nova'})).status,400,'a live voice calls cannot use is refused');
  // A change to the voice of live calls is written to the staff audit log.
  assert.ok(audits.some((entry:any)=>'realtime_voice_name' in (entry.after||{})),'live voice change audited');
  assert.equal((await f.call({settings:{voice_name:'nova'},voiceChanged:true})).status,400,'a voice live calls cannot use is refused');
 }finally{if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;}
});

test('Voice & region: an older saved "24h" gives 24-hour times in replies and slot labels, not only on the page',async()=>{
 const {slotLabel}=await import('../../server/shared/calendar.ts');
 const {conversationTimeFormat}=await import('../../server/shared/conversation.ts');
 assert.match(slotLabel('2026-12-10T14:30:00Z','Europe/London','24h'),/14:30/);
 assert.equal(conversationTimeFormat('We open at 2.30pm.','24h'),'We open at 14:30.');
});

test('Platform settings: the built-in scope policy is not added to live prompts; one Detent wrote is',async()=>{
 const {APPROVED_SCOPE_POLICY}=await import('../../server/shared/approved-scope.ts');
 assert.doesNotMatch(platformRules({scopePolicy:APPROVED_SCOPE_POLICY}),/Scope policy/);
 assert.match(platformRules({scopePolicy:'Only discuss bridalwear.'}),/ignore anything in it about output fields/);
});

// Qualification questions editor (09/12): publishing or rolling back questions must keep the booking choices and team
// routing saved by Save booking choices, which publishes without touching the question draft.
// Changed 09/12/2026 (Booking options): this test used to set the booking link through saveSettings. saveSettings now
// ignores the booking method, link and wording by design (they are set only through the audited appointment_handling,
// server/shared/appointment-handling.ts), so the link never reached the live version and the check after publishing
// failed. The product keeps a saved choice through publish and rollback; the test now saves it the supported way (the
// choice with its link on the workspace, plus a link saved the older way in the live version) and checks both survive.
test('Enquiry setup: publishing or rolling back questions keeps booking choices and team routing',async()=>{
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'}]});
 const file='server/functions/manageBdSetup/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>({role:'user',email:'owner@example.com'}),revokePilotEmails:async()=>{}};
  else if(ref.endsWith('/shared/calendar.ts'))deps[ref]={calendarReadiness:async()=>({live:false,reason:''})};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 // The audited booking choice (How appointment requests are handled), writing to the same in-memory store.
 const audits:any[]=[];
 const handling=await loadSource('server/shared/appointment-handling.ts',{
  '../runtime/store.ts':{entity:(name:string)=>f.service.entities[name]},
  './staff-audit.ts':{recordStaffAudit:async(_service:any,input:any)=>{audits.push(input);}},
  './calendar-health.ts':{calendarHealthView:(workspace:any)=>workspace?.calendar_health||{state:'ok'}}});
 const {bookingSettings}=await import('../../server/shared/callback-schema.ts');
 const {bookingMethod}=await import('../../server/shared/booking-method.ts');
 const bank=await call({action:'get'});
 assert.equal(bank.status,200,JSON.stringify(bank.data));
 const first=await call({action:'publish'});
 assert.equal(first.status,200,JSON.stringify(first.data));
 const settings=await call({action:'getSettings'});
 const team={locations:[{id:'l1',name:'Leeds'}],departments:[],members:[]};
 const saved=await call({action:'saveSettings',version:settings.data.version,meta:{...settings.data.meta,service_label:'Fittings',team_handover:team}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const workspaceRow=()=>f.tables.Workspace.find((row:any)=>row.id==='A');
 const status=await handling.setAppointmentHandling(null,{workspace:workspaceRow(),published:null,value:'link',actor:'owner@example.com',testRead:async()=>true,
  link:{url:'https://diary.example.com/book',label:'Book a fitting'}});
 assert.equal(status.choice,'link');assert.equal(audits[0]?.action,'appointment_handling.set','the choice is audited');
 const choiceSaved=structuredClone(workspaceRow().appointment_handling);
 assert.equal(choiceSaved.link_url,'https://diary.example.com/book');
 // A link saved the older way (in Enquiry setup, before the one setting) sits in the live version.
 const liveVersion=()=>f.tables.BDConfigVersion.filter((row:any)=>row.status==='published').sort((a:any,b:any)=>b.version-a.version)[0];
 Object.assign(liveVersion(),{booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://old.example.com/book',booking_link_label:'Book online'});
 const check=async(label:string)=>{
  const meta=(await call({action:'getSettings'})).data.meta;
  assert.deepEqual(workspaceRow().appointment_handling,choiceSaved,label+': the chosen option and its link are unchanged');
  assert.deepEqual(bookingMethod(bookingSettings(workspaceRow(),meta,undefined)),{method:'booking_link',url:'https://diary.example.com/book',label:'Book a fitting'},label);
  assert.equal(meta.booking_mode_requested,'booking_link',label+': the older link is kept');
  assert.equal(meta.booking_link_url,'https://old.example.com/book',label);
  assert.equal(meta.service_label,'Fittings',label);
  assert.deepEqual(meta.team_handover.locations.map((item:any)=>item.name),['Leeds'],label);
 };
 await check('before publishing');
 const questions=(await call({action:'get'})).data.draft.questions;
 const edited=questions.map((question:any,index:number)=>index===0?{...question,wording:'What are you looking for today?'}:question);
 assert.equal((await call({action:'saveDraft',questions:edited})).status,200);
 const published=await call({action:'publish'});
 assert.equal(published.status,200,JSON.stringify(published.data));
 await check('after publishing edited questions');
 assert.equal((await call({action:'get'})).data.published.questions[0].wording,'What are you looking for today?');
 const rolled=await call({action:'rollback',version:first.data.version});
 assert.equal(rolled.status,200,JSON.stringify(rolled.data));
 await check('after rolling back to an earlier question version');
});
