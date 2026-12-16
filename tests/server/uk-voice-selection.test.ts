// First-look review 08/12/2026, Voice & region and Try assistant: the preview spoke with a UK voice but Try assistant
// (the live realtime session) spoke with an American one. Two causes: the live session read a different saved voice
// field from the one the customer chose, and its instructions asked only for British English wording, not the accent.
// This gate saves a voice as the customer, then builds a fresh live session of every kind and checks both.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';
import {UK_ACCENT,REALTIME_VOICES,LIVE_VOICES,realtimeVoiceFor,liveVoiceFor} from '../../server/shared/tenant-preferences.mjs';
import {regionalVoices,agentRegionalVoice,REGIONAL_LIVE_MODEL} from '../../server/shared/regional-voices.mjs';
import {liveVoiceSession} from '../../server/runtime/live-brain-voice.ts';
import {buildInstructions} from '../../server/shared/live-brain.ts';
import {openBridalRealtime} from '../../server/runtime/bridal-realtime.ts';
import {liveVoiceConfiguration} from '../../server/shared/live-voice.ts';
import {RENDER_INSTRUCTIONS} from '../../server/shared/native-claims.ts';
// 6.1.1 (POC 6cfe9c60): overrides stub a module, including one the function loads with a dynamic import. Without
// overrides the function loads exactly as before.
async function fixture(name,seed={},overrides={}){
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'},{id:'B',owner_email:'other@example.com',status:'active'}],...seed});let user:any={role:'user',email:'owner@example.com'};
 const file='server/functions/'+name+'/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user,revokePilotEmails:async()=>{}};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,{...deps,...overrides},{dynamic:Object.keys(overrides).length>0})).default;
 return {...f,setUser:value=>{user=value;},call:async body=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};}};
}
async function bridalSession(voice){
 let session:any=null;
 const upstream=async(url,options)=>{if(String(url).endsWith('/calls')){session=JSON.parse(String(options.body.get('session')));return new Response('v=0\r\n',{status:201,headers:{location:'/v1/realtime/calls/rtc_test1'}});}return new Response('');};
 await openBridalRealtime('v=0',''+'synthetic',upstream,voice);
 return session;
}
test('the voice a customer saves is the voice of a fresh live session, on every realtime engine',async()=>{
 const f=await fixture('configureTenantPreferences');
 const saved=await f.call({action:'save',settings:{voice:'coral'}});
 assert.equal(saved.status,200);
 const row=f.tables.Workspace.find(item=>item.id==='A');
 assert.equal(row.voice_name,'coral');assert.equal(row.realtime_voice_name,'coral');assert.equal(row.live_voice_name,'coral');
 // Fresh sessions read the saved row, as Try assistant does.
 const live=liveVoiceSession({instructions:buildInstructions({workspace:row,channel:'voice'}),voice:realtimeVoiceFor(row),deviceClassName:'desktop'});
 assert.equal(live.audio.output.voice,'coral');
 assert.equal((await bridalSession(realtimeVoiceFor(row))).audio.output.voice,'coral');
 assert.equal(liveVoiceConfiguration({voice:liveVoiceFor(row)}).audio.output.voice,'coral');
 assert.equal((await f.call({action:'get'})).data.settings.voice,'coral');
});
test('every spoken path asks for a UK accent, not only British wording',async()=>{
 const row={id:'A',business_name:'Ivory Lane Bridal',voice_name:'coral'};
 assert.ok(buildInstructions({workspace:row,channel:'voice'}).includes(UK_ACCENT));
 assert.ok(!buildInstructions({workspace:row,channel:'text'}).includes(UK_ACCENT),'typed chat is not given voice instructions');
 assert.ok((await bridalSession('marin')).instructions.startsWith(UK_ACCENT));
 assert.match(RENDER_INSTRUCTIONS,/British \(UK\) accent, never an American accent/);
 assert.match(liveVoiceConfiguration({voice:'vesper'}).instructions,/never an American accent/);
 const sample=fs.readFileSync('server/runtime/realtime-voice-sample.ts','utf8');
 assert.match(sample,/instructions:UK_ACCENT\+/);
});
test('a workspace saved before the fix speaks with its chosen voice, not the engine default',()=>{
 assert.equal(realtimeVoiceFor({voice_name:'sage'}),'sage');
 assert.equal(liveVoiceFor({voice_name:'sage'}),'sage');
 assert.equal(realtimeVoiceFor({voice_name:'sage',realtime_voice_name:'cedar'}),'cedar');
 assert.equal(realtimeVoiceFor({voice_name:'fable'}),'marin');
 assert.equal(realtimeVoiceFor({}),'coral','an unchanged default speaks with the default preview voice');assert.equal(liveVoiceFor({}),'coral');
});
test('customers are offered only voices every engine has, and a realtime choice updates the others',async()=>{
 const f=await fixture('configureTenantPreferences');
 const choices=(await f.call({action:'get'})).data.catalog.voiceChoices.map(item=>item.value);
 assert.ok(choices.length>0);
 for(const voice of choices)assert.ok(REALTIME_VOICES.includes(voice)&&LIVE_VOICES.includes(voice),voice+' is not available on every engine');
 for(const missing of ['fable','onyx','nova'])assert.ok(!choices.includes(missing));
 assert.equal((await f.call({action:'save',settings:{voice:'fable'}})).status,400);
});
// Release audit 08/12, B1: the form always sends the voice it shows. A customer whose saved voice is no longer offered
// (fable here) must still be able to save their other settings; the old voice is left as it is.
test('a workspace on a voice no longer offered can still save its other settings',async()=>{
 const f=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',voice_name:'fable'}]});
 const shown=(await f.call({action:'get'})).data.settings.voice;
 assert.equal(shown,'fable');
 const saved=await f.call({action:'save',settings:{voice:shown,display_timezone:'Europe/Paris'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row=f.tables.Workspace.find(item=>item.id==='A');
 assert.equal(row.display_timezone,'Europe/Paris');assert.equal(row.voice_name,'fable');
 assert.equal((await f.call({action:'save',settings:{voice:'onyx'}})).status,400,'a new choice must still be one on offer');
});
// Release audit 08/12, B2: pre-recorded wording is cached under the same voice the live session speaks in.
test('cached speech and the live session use the same voice',async()=>{
 const {speechVoice}=await import('../../server/shared/speech-cache.ts');
 for(const row of [{voice_name:'coral'},{},{voice_name:'sage',realtime_voice_name:'cedar'},{voice_name:'fable'}]){
  assert.equal(speechVoice(row,{realtime:true})!.voice,realtimeVoiceFor(row));
  assert.equal(speechVoice(row,{realtime:true,nativeClaims:true})!.voice,realtimeVoiceFor(row));
 }
});
// Release audit 08/12, N1: staff controls show and accept the voice the sessions really use.
test('staff controls show the voice sessions speak in and refuse one the realtime engine lacks',async()=>{
 const {staffChanges,workspaceControls}=await import('../../server/functions/manageStaffControls/entry.ts');
 assert.equal(workspaceControls({voice_name:'coral'}).settings.realtime_voice_name,'coral');
 assert.deepEqual([...workspaceControls({}).options.voices],REALTIME_VOICES);
 assert.ok(staffChanges({},{realtime_voice_name:'vesper'}).error);
 const changed=staffChanges({voice_name:'coral'},{realtime_voice_name:'cedar'}).changes;
 assert.equal(changed.realtime_voice_name,'cedar');assert.equal(changed.live_voice_name,'cedar');
});
// Release audit 08/12, N2: on the bridal workspace a change to the realtime voice alone is kept, not overwritten by the
// unchanged Assistant voice the form also sends.
test('a realtime voice changed on its own is kept and becomes the voice for the other engines',async()=>{
 const {bridalDemoKey}=await import('../../server/shared/speech-engine.ts');
 const origin=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 try{
  const f=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',embed_key:bridalDemoKey,voice_name:'coral',realtime_voice_name:'coral',live_voice_name:'coral'}]});
  const saved=await f.call({action:'save',settings:{voice:'coral',realtime_voice_name:'cedar'}});
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  const row=f.tables.Workspace.find(item=>item.id==='A');
  assert.equal(row.realtime_voice_name,'cedar');assert.equal(row.live_voice_name,'cedar');
  const both=await f.call({action:'save',settings:{voice:'sage',realtime_voice_name:'ash'}});
  assert.equal(both.status,200);
  const after=f.tables.Workspace.find(item=>item.id==='A');
  assert.equal(after.realtime_voice_name,'ash');assert.equal(after.voice_name,'sage');
 }finally{if(origin===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=origin;}
});
// 09/12 fix, reported on Dev: signed in as Detent staff, changing the voice and saving did not change Try assistant or
// the website. Staff see Natural voice and Standard voice, but every live call speaks in the realtime voice, which
// neither control changed. The voice a fresh session would use is checked here with realtimeVoiceFor, the function the
// session itself calls (tests above prove the session sends it to OpenAI).
test('a voice staff change and save is the voice of the next Try assistant and website call',async()=>{
 const f=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',voice_provider:'openai',speech_model:'gpt-4o-mini-tts',voice_name:'coral',live_voice_name:'vesper',realtime_voice_name:'marin'}]});
 f.setUser({role:'admin',email:'staff@detent.invalid'});
 const shown=(await f.call({action:'get'})).data;
 for(const voice of shown.catalog.liveVoices)assert.ok(REALTIME_VOICES.includes(voice),voice+' cannot be used for live calls');
 let saved=await f.call({action:'save',settings:{...shown.settings,live_voice_name:'sage'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 let row=f.tables.Workspace.find(item=>item.id==='A');
 assert.equal(realtimeVoiceFor(row),'sage','Natural voice is the live call voice');assert.equal(row.voice_name,'sage');
 const again=(await f.call({action:'get'})).data.settings;
 saved=await f.call({action:'save',settings:{...again,voice_name:'echo'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 row=f.tables.Workspace.find(item=>item.id==='A');
 assert.equal(realtimeVoiceFor(row),'echo','a Standard voice change alone reaches live calls');assert.equal(liveVoiceFor(row),'echo');
 const third=(await f.call({action:'get'})).data.settings;
 assert.equal((await f.call({action:'save',settings:{...third,live_voice_name:'vesper'}})).status,400,'a natural voice live calls cannot use is refused with a reason');
});
// 6.1.1, ported from POC 6cfe9c60 (Tom Haslett): the 28 GPT-Live regional voices.
test('all 28 regional speakers can be previewed and selected without changing another workspace or the standard voice',async()=>{
 const key=process.env.OPENAI_API_KEY,engine=process.env.LIVE_ENGINE,warm=process.env.VOICE_SAMPLE_WARM;
 try{
  process.env.OPENAI_API_KEY='synthetic';process.env.LIVE_ENGINE='on';process.env.VOICE_SAMPLE_WARM='off';
  const previews=[];
  const f=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',voice_name:'coral',live_voice_name:'vesper'},{id:'B',owner_email:'other@example.com'}]},{
   '../../shared/voice.ts':{reserveVoiceUse:async()=>true},
   '../../shared/speech-prewarm.ts':{schedulePrewarm:()=>{}},
   '../../runtime/regional-voice-speech.ts':{regionalVoiceSpeech:(_service,ws,voice)=>async()=>{previews.push([ws.id,voice]);return {audio:'fixture',mimeType:'audio/wav'};}}
  });
  const get=()=>f.call({action:'get'});
  const initial=(await get()).data;
  // The legacy Vesper default (gpt-live-1) is not the regional Vesper: the workspace keeps its current voice.
  assert.equal(initial.settings.voice,'coral');assert.equal(agentRegionalVoice(f.tables.Workspace[0]),undefined);
  assert.deepEqual(regionalVoices.map(x=>x.value),["pearl","quartz","ripple","halo","vesper","willow","stone","gleam","meridian","bossa","tempo","beacon","delta","cinder","calandria","compas","hornero","luciernaga","destello","nuri","juni","flitz","brise","sillage","nira","harema","shida","noeul"]);
  assert.deepEqual(initial.catalog.voiceChoices.filter(x=>x.language),regionalVoices);
  // 6.1.1: Ash, Ballad and Verse are offered too; the old engine's Vesper and Willow are offered only as regional voices.
  for(const voice of ['ash','ballad','verse'])assert.ok(initial.catalog.voiceChoices.some(x=>x.value===voice&&x.label===voice[0].toUpperCase()+voice.slice(1)),voice);
  assert.match(initial.catalog.voiceChoices.find(x=>x.value==='vesper').label,/^Vesper \(Regional\) · English · British · Masculine/);
  assert.match(initial.catalog.voiceChoices.find(x=>x.value==='willow').label,/^Willow \(Regional\) · English · Irish · Feminine/);
  for(const voice of regionalVoices){
   assert.equal((await f.call({action:'preview',settings:{voice:voice.value}})).status,200);
   const saved=await f.call({action:'save',settings:{voice:voice.value}});
   assert.equal(saved.status,200);
   assert.equal((await get()).data.settings.voice,voice.value);
   const stored=f.tables.Workspace[0];
   assert.equal(stored.voice_name,'coral');
   assert.equal(agentRegionalVoice(stored)?.value,voice.value);
   const session=liveVoiceConfiguration({voice:voice.value,regionalVoice:voice});
   assert.equal(session.model,REGIONAL_LIVE_MODEL);
   assert.equal(session.audio.output.voice,voice.value);
   assert.equal(session.store,false);
   assert.doesNotMatch(session.instructions,/never an American accent/);
  }
  assert.equal(previews.length,28);
  assert.equal(agentRegionalVoice(f.tables.Workspace[1]),undefined);
  f.setUser({role:'admin',email:'owner@example.com'});
  const staff=(await get()).data;
  assert.equal(staff.settings.live_voice_name,'noeul');
  assert.equal((await f.call({action:'save',settings:{...staff.settings,display_timezone:'Europe/Paris'}})).status,200);
  assert.equal((await get()).data.settings.live_voice_name,'noeul');
  assert.equal((await f.call({action:'save',settings:{...(await get()).data.settings,live_voice_name:'halo'}})).status,200);
  assert.equal(agentRegionalVoice(f.tables.Workspace[0])?.value,'halo');
  f.setUser({role:'user',email:'owner@example.com'});
  assert.equal((await f.call({action:'save',settings:{voice:'coral'}})).status,200);
  assert.equal(agentRegionalVoice(f.tables.Workspace[0]),undefined);
  assert.equal((await get()).data.settings.voice,'coral');assert.equal(realtimeVoiceFor(f.tables.Workspace[0]),'coral');
  assert.equal((await f.call({action:'preview',settings:{voice:'invalid'}})).status,400);
  assert.equal((await f.call({action:'save',settings:{voice:'invalid'}})).status,400);
  // Ash is a standard voice: saved everywhere and spoken by the realtime engine.
  assert.equal((await f.call({action:'save',settings:{voice:'ash'}})).status,200);
  assert.equal(f.tables.Workspace[0].voice_name,'ash');assert.equal(realtimeVoiceFor(f.tables.Workspace[0]),'ash');
 }finally{
  if(key===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=key;
  if(engine===undefined)delete process.env.LIVE_ENGINE;else process.env.LIVE_ENGINE=engine;
  if(warm===undefined)delete process.env.VOICE_SAMPLE_WARM;else process.env.VOICE_SAMPLE_WARM=warm;
 }
});
test('an older saved region value does not block saving a new voice',async()=>{
 const f=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',time_format:'24h'}]});
 const shown=(await f.call({action:'get'})).data.settings;
 // Changed 09/12/2026 (screen action audit): an older '24h' is now shown as '24', the value the page offers and the
 // assistant uses. Saving the page then stores the standard '24', which means the same thing.
 assert.equal(shown.time_format,'24');
 const saved=await f.call({action:'save',settings:{...shown,voice:'sage'}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row=f.tables.Workspace.find(item=>item.id==='A');
 assert.equal(realtimeVoiceFor(row),'sage');assert.equal(row.time_format,'24','the same format is kept, in its standard form');
 assert.equal((await f.call({action:'save',settings:{...shown,time_format:'25'}})).status,400,'a new invalid value is still refused');
});
