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
import {liveVoiceSession} from '../../server/runtime/live-brain-voice.ts';
import {buildInstructions} from '../../server/shared/live-brain.ts';
import {openBridalRealtime} from '../../server/runtime/bridal-realtime.ts';
import {liveVoiceConfiguration} from '../../server/shared/live-voice.ts';
import {RENDER_INSTRUCTIONS} from '../../server/shared/native-claims.ts';
async function fixture(name,seed={}){
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'},{id:'B',owner_email:'other@example.com',status:'active'}],...seed});let user:any={role:'user',email:'owner@example.com'};
 const file='server/functions/'+name+'/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user,revokePilotEmails:async()=>{}};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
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
