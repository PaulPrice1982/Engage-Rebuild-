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

test('Staff AI settings: saving the voice already shown still makes it the voice of live calls',async()=>{
 // Auditor finding: the stored assistant voice and the live call voice can differ; saving the shown one changed nothing.
 const key=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='sk-test-placeholder';
 try{
  const f=await fixture('configureTenantAI',{user:{role:'admin',email:'staff@detent.example'},seed:{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',voice_name:'coral',realtime_voice_name:'marin',speech_model:'gpt-4o-mini-tts',voice_enabled:true}]}});
  assert.equal((await f.call({settings:{voice_name:'coral'}})).status,200);
  assert.equal(realtimeVoiceFor(f.tables.Workspace.find((item:any)=>item.id==='A')),'coral');
  assert.equal((await f.call({settings:{voice_name:'nova'}})).status,400,'a voice live calls cannot use is refused');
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
