import {bridalDemoKey} from '../../server/shared/speech-engine.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';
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
test('customer telemetry denies anonymous and other tenants; platform totals require super admins',async()=>{
 const f=await fixture('getAgentTelemetry',{Message:[{id:'a',workspace_id:'A',role:'visitor',content:'Our pricing question',created_date:new Date().toISOString()},{id:'b',workspace_id:'B',role:'visitor',content:'SECRET OTHER TENANT',created_date:new Date().toISOString()}]});
 assert.equal((await f.call({workspaceId:'B'})).status,403);assert.equal((await f.call({platform:true})).status,403);const own=await f.call({});assert.equal(own.status,200);assert.equal(own.data.current.summary.interactions,1);assert.ok(!JSON.stringify(own.data).includes('SECRET'));f.setUser(null);assert.equal((await f.call({})).status,401);
});
test('Enquiry setup saves a location, its department and a member across reloads',async()=>{
 const f=await fixture('manageBdSetup');
 const team={locations:[],departments:[],members:[]};
 let version=0;
 for(const [key,row] of [
  ['locations',{id:'west',name:'West'}],
  ['departments',{id:'fittings',name:'Fittings',locations:['west']}],
  ['members',{id:'alex',name:'Alex',email:'alex@example.invalid',active:true,locations:['west'],departments:['fittings']}]
 ]){
  team[key].push(row);
  const saved=await f.call({action:'saveSettings',meta:{team_handover:team},version});
  assert.equal(saved.status,200,JSON.stringify(saved.data));
  const reload=await f.call({action:'getSettings'});
  assert.deepEqual(reload.data.meta.team_handover,team);
  version=reload.data.version;
 }
});
test('Bridal customer can save and reload the provider and Realtime voice',async()=>{
 const old=process.env.PUBLIC_ORIGIN;
 try{
  process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
  const f=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',embed_key:bridalDemoKey}]});
  for(const provider of ['openai-realtime','elevenlabs-speech-engine']){
   const settings={bridal_voice_provider:provider,realtime_voice_name:'cedar'};
   assert.equal((await f.call({action:'save',settings})).status,200);
   const next=await f.call({action:'get'});
   assert.equal(next.data.settings.bridal_voice_provider,provider);
   assert.equal(next.data.settings.realtime_voice_name,'cedar');
  }
  assert.equal((await f.call({action:'save',settings:{realtime_voice_name:'unknown'}})).status,400);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});
test('unpublished marketplace listings stay hidden; only Detent can publish; suggestions are tenant scoped',async()=>{
 const f=await fixture('manageConnections',{IntegrationCatalog:[{id:'shown',name:'Calendar',published:true},{id:'hidden',name:'SECRET CONNECTOR',published:false}],IntegrationSuggestion:[{id:'b',workspace_id:'B',name:'PRIVATE REQUEST'}]});
 const own=await f.call({action:'list'});assert.deepEqual(own.data.items.map(row=>row.id),['shown']);assert.equal(own.data.suggestions.length,0);assert.equal((await f.call({action:'save',platform:true,item:{}})).status,403);assert.equal((await f.call({workspaceId:'B',action:'suggest',name:'Tool'})).status,403);const saved=await f.call({action:'suggest',name:'CRM',reason:'Sync enquiries'});assert.equal(saved.status,200);assert.equal(saved.data.item.workspace_id,'A');f.setUser({role:'admin',email:'staff@example.com'});assert.equal((await f.call({action:'list',platform:true})).data.items.length,2);
});
test('customers may choose validated voices and region but cannot change provider keys or another tenant',async()=>{
 const f=await fixture('configureTenantPreferences');const saved=await f.call({action:'save',settings:{voice:'marin',time_format:'24',display_timezone:'Europe/Paris'}});assert.equal(saved.status,200);assert.equal(saved.data.settings.voice,'marin');assert.equal(f.tables.Workspace[0].voice_name,'marin');assert.equal(f.tables.Workspace[0].live_voice_name,'marin');assert.equal(saved.data.settings.speech_model,undefined);assert.equal(saved.data.settings.agent_language,undefined);assert.equal((await f.call({action:'save',settings:{agent_language:'zh'}})).status,400);assert.equal((await f.call({action:'save',settings:{speech_model:'tts-1'}})).status,400);assert.equal((await f.call({action:'save',settings:{voice_provider:'elevenlabs'}})).status,400);assert.equal((await f.call({action:'save',settings:{answer_provider:'anthropic'}})).status,400);assert.equal((await f.call({workspaceId:'B',action:'get'})).status,403);
});
test('voice sample uses an unsaved allowed voice and fixed text without modifying the workspace',async()=>{
 const f=await fixture('configureTenantPreferences',{VoiceUsage:[]});
 f.tables.Workspace[0].agent_language='zh';
 const originalFetch=globalThis.fetch,originalKey=process.env.OPENAI_API_KEY;
 const requests:any[]=[];
 process.env.OPENAI_API_KEY='synthetic-preview-key';
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/audio/speech');
  requests.push(JSON.parse(String(options?.body)));
  return new Response(Uint8Array.from([1,2,3]));
 };
 try{
  assert.equal((await f.call({workspaceId:'B',action:'preview',settings:{voice:'marin'}})).status,403);
  assert.equal((await f.call({action:'preview',settings:{voice:'not-a-voice'}})).status,400);
  assert.equal((await f.call({action:'preview',settings:{voice:'marin',speech_model:'tts-1'}})).status,400);
  assert.equal((await f.call({action:'preview',settings:{voice:'marin',text:'visitor input'}})).status,400);
  const sample=await f.call({action:'preview',settings:{voice:'marin'}});
  assert.equal(sample.status,200,JSON.stringify(sample));
  assert.equal(sample.data.audio,'AQID');
  assert.equal(sample.data.mimeType,'audio/mpeg');
  assert.equal(requests.length,1);
  assert.equal(requests[0].voice,'marin');
  assert.equal(requests[0].input,sample.data.sample);
  assert.match(requests[0].instructions,/neutral British \(UK\) accent/);
  assert.match(sample.data.sample,/Hello/);
  assert.equal(f.tables.Workspace[0].voice_name,undefined);
  assert.equal(f.tables.VoiceUsage.length,1);
  f.setUser(null);
  assert.equal((await f.call({action:'preview',settings:{voice:'marin'}})).status,401);
 }finally{
  globalThis.fetch=originalFetch;
  if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;
 }
});
// 2026.12.16 voice speed: a voice's sample is recorded once and replayed, and loading the page records the offered
// voices in the background, so Test voice after choosing a voice plays without a provider call. Before the fix every
// press synthesised the sample again (1.1 to 2.5 s measured per voice).
test('voice samples are recorded once per voice, warmed when the page loads, and replayed without a provider call',async()=>{
 const {clearVoiceSamples}=await import('../../server/shared/voice-sample-cache.ts');clearVoiceSamples();
 const f=await fixture('configureTenantPreferences',{VoiceUsage:[],AgentUsage:[]});
 const originalFetch=globalThis.fetch,originalKey=process.env.OPENAI_API_KEY;
 const requests:any[]=[];
 process.env.OPENAI_API_KEY='synthetic-preview-key';
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/audio/speech');
  requests.push(JSON.parse(String(options?.body)).voice);
  return new Response(Uint8Array.from([1,2,3]));
 };
 try{
  const first=await f.call({action:'preview',settings:{voice:'marin'}});
  assert.equal(first.status,200);assert.deepEqual(requests,['marin']);assert.equal(f.tables.VoiceUsage.length,1);
  const again=await f.call({action:'preview',settings:{voice:'marin'}});
  assert.equal(again.status,200);assert.equal(again.data.audio,first.data.audio);assert.equal(again.data.sample,first.data.sample);
  assert.deepEqual(requests,['marin'],'The same voice is not synthesised twice');assert.equal(f.tables.VoiceUsage.length,1,'A replay does not count towards the voice limit');
  const page=await f.call({action:'get'});
  // Changed 16/12/2026 (6.1.1): with Live on, the list also holds the GPT-Live regional voices (they carry a language).
  // They are not speech-model voices: Test voice records them through the checked GPT-Live renderer and they are not
  // warmed on page load, so this check covers the speech-model voices only.
  const offered=page.data.catalog.voiceChoices.filter((item:any)=>!item.language).map((item:any)=>item.value);
  assert.ok(offered.includes('echo')&&offered.includes('shimmer'));
  for(let i=0;i<100&&requests.length<offered.length;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual([...requests].sort(),[...offered].sort(),'Loading the page records each offered voice once');
  for(const voice of offered){const sample=await f.call({action:'preview',settings:{voice}});assert.equal(sample.status,200);assert.equal(sample.data.mimeType,'audio/mpeg');}
  assert.equal(requests.length,offered.length,'Every offered voice then plays without a provider call');
  // v0.12.1 (audit): samples are shared by every workspace, so warming them when the page loads charges no workspace;
  // only a Test voice press that makes a new recording is charged, once, to the workspace that pressed it.
  clearVoiceSamples();f.tables.AgentUsage.length=0;
  await f.call({action:'get'});
  for(let i=0;i<100&&requests.length<offered.length*2;i++)await new Promise(resolve=>setTimeout(resolve,5));
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(requests.length,offered.length*2);assert.equal(f.tables.AgentUsage.length,0,'Loading the page records no tenant usage');
  clearVoiceSamples();
  await f.call({action:'preview',settings:{voice:'echo'}});await f.call({action:'preview',settings:{voice:'echo'}});
  assert.equal(f.tables.AgentUsage.length,1,'A real press that records is charged exactly once');
  assert.equal(f.tables.AgentUsage[0].workspace_id,'A');
 }finally{
  globalThis.fetch=originalFetch;clearVoiceSamples();
  if(originalKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=originalKey;
 }
});
// v0.12.2 (QA): with the provider stub on no sample is requested from a provider, and a prefetch (the page fetching a
// sample as a voice is chosen) is answered only from samples already held: no provider call and no usage, for OpenAI,
// Realtime and ElevenLabs alike. Only a Test voice press records.
test('the provider stub never reaches a provider, and a voice sample prefetch makes no provider call and counts no usage',async()=>{
 const {clearVoiceSamples}=await import('../../server/shared/voice-sample-cache.ts');clearVoiceSamples();
 const before={fetch:globalThis.fetch,key:process.env.OPENAI_API_KEY,eleven:process.env.ELEVENLABS_API_KEY,origin:process.env.PUBLIC_ORIGIN,stub:process.env.ENGAGE_PROVIDER_STUB};
 const speech:string[]=[];
 process.env.OPENAI_API_KEY='synthetic-preview-key';process.env.ELEVENLABS_API_KEY='synthetic-eleven-preview-key';process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 globalThis.fetch=async(url,options)=>{
  const path=String(url);
  if(path.endsWith('/v1/models'))return Response.json([{model_id:'eleven_flash_v2_5',can_do_text_to_speech:true,name:'Flash'}]);
  if(path.includes('/v2/voices'))return Response.json({voices:[{voice_id:'PreviewVoice',name:'Demo voice',category:'premade'}]});
  speech.push(path);
  return new Response(Uint8Array.from([1,2,3]),{headers:{'Content-Type':'audio/mpeg'}});
 };
 try{
  const f=await fixture('configureTenantPreferences',{VoiceUsage:[],AgentUsage:[]});
  process.env.ENGAGE_PROVIDER_STUB='on';
  const stubbed=await f.call({action:'preview',settings:{voice:'marin'}});
  assert.equal(stubbed.status,503);assert.deepEqual(speech,[],'The provider stub never asks a provider for a sample');
  // v0.12.3 (QA): opening Voice & region under the stub prefetches the sample; that must not be an error response.
  const stubPrefetch=await f.call({action:'preview',prefetch:true,settings:{voice:'marin'}});
  assert.equal(stubPrefetch.status,200,'A prefetch under the stub is not an error');assert.equal(stubPrefetch.data.held,false);assert.deepEqual(speech,[]);
  delete process.env.ENGAGE_PROVIDER_STUB;
  const browse=await f.call({action:'preview',prefetch:true,settings:{voice:'echo'}});
  assert.equal(browse.status,200);assert.equal(browse.data.held,false);assert.equal(browse.data.audio,undefined);
  assert.deepEqual(speech,[]);assert.equal(f.tables.VoiceUsage.length,0);assert.equal(f.tables.AgentUsage.length,0);
  const press=await f.call({action:'preview',settings:{voice:'echo'}});
  assert.equal(press.status,200);assert.equal(speech.length,1);assert.equal(f.tables.VoiceUsage.length,1,'A press records');
  const held=await f.call({action:'preview',prefetch:true,settings:{voice:'echo'}});
  assert.equal(held.data.audio,press.data.audio,'A prefetch returns a sample already held');assert.equal(speech.length,1);assert.equal(f.tables.VoiceUsage.length,1);
  const bridal=await fixture('configureTenantPreferences',{Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',embed_key:bridalDemoKey}],VoiceUsage:[]});
  const rt=await bridal.call({action:'preview',prefetch:true,settings:{realtime_voice_name:'ash'}});
  assert.equal(rt.data.held,false);assert.equal(bridal.tables.VoiceUsage.length,0,'A Realtime prefetch records nothing');
  const eleven=await fixture('configureTenantPreferences',{Workspace:[{id:'A',status:'active',owner_email:'owner@example.com',voice_provider:'elevenlabs',elevenlabs_model:'eleven_flash_v2_5',elevenlabs_voice_id:'SavedVoice'}],VoiceUsage:[],AgentUsage:[]});
  const el=await eleven.call({action:'preview',prefetch:true,settings:{voice:'PreviewVoice'}});
  assert.equal(el.data.held,false);assert.deepEqual(speech.length,1,'An ElevenLabs prefetch makes no speech request');assert.equal(eleven.tables.VoiceUsage.length,0);assert.equal(eleven.tables.AgentUsage.length,0);
 }finally{
  globalThis.fetch=before.fetch;clearVoiceSamples();
  for(const [name,value] of [['OPENAI_API_KEY',before.key],['ELEVENLABS_API_KEY',before.eleven],['PUBLIC_ORIGIN',before.origin],['ENGAGE_PROVIDER_STUB',before.stub]])if(value===undefined)delete process.env[name];else process.env[name]=value;
 }
});
test('ElevenLabs voice samples use the tenant model and reject unavailable voices',async()=>{
 const saved={id:'A',status:'active',owner_email:'owner@example.com',voice_provider:'elevenlabs',elevenlabs_model:'eleven_flash_v2_5',elevenlabs_voice_id:'SavedVoice'};
 const f=await fixture('configureTenantPreferences',{Workspace:[saved],VoiceUsage:[],AgentUsage:[]});
 const before={origin:process.env.PUBLIC_ORIGIN,key:process.env.ELEVENLABS_API_KEY,fetch:globalThis.fetch};
 const speech:any[]=[];
 process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 process.env.ELEVENLABS_API_KEY='synthetic-eleven-preview-key';
 globalThis.fetch=async(url,options)=>{
  const path=String(url);
  if(path.endsWith('/v1/models'))return Response.json([{model_id:'eleven_flash_v2_5',can_do_text_to_speech:true,name:'Flash'}]);
  if(path.includes('/v2/voices'))return Response.json({voices:[{voice_id:'PreviewVoice',name:'Demo voice',category:'premade'}]});
  assert.match(path,/\/v1\/text-to-speech\/PreviewVoice\/stream/);
  speech.push(JSON.parse(String(options?.body)));
  return new Response(Uint8Array.from([1,2,3]),{headers:{'Content-Type':'audio/mpeg'}});
 };
 try{
  assert.equal((await f.call({action:'preview',settings:{voice:'PrivateVoice'}})).status,400);
  const sample=await f.call({action:'preview',settings:{voice:'PreviewVoice'}});
  assert.equal(sample.status,200,JSON.stringify(sample));
  assert.equal(speech[0].model_id,'eleven_flash_v2_5');
  assert.equal(speech[0].text,sample.data.sample);
  assert.equal(f.tables.Workspace[0].elevenlabs_voice_id,'SavedVoice');
  assert.equal(f.tables.AgentUsage[0].characters_submitted,sample.data.sample.length);
 }finally{
  globalThis.fetch=before.fetch;
  if(before.origin===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=before.origin;
  if(before.key===undefined)delete process.env.ELEVENLABS_API_KEY;else process.env.ELEVENLABS_API_KEY=before.key;
 }
});
test('sharing controls are enforced server-side and commercial requests neither grant credits nor change plans',async()=>{
 const sharing=await fixture('updateAgentSettings');assert.equal((await sharing.call({settings:{sector_learning_opt_in:false}})).status,403);assert.equal(sharing.tables.Workspace[0].sector_learning_opt_in,undefined);
 const f=await fixture('manageCommercial');const first=await f.call({action:'request',kind:'credits'}),retry=await f.call({action:'request',kind:'credits'});assert.equal(first.status,200);assert.equal(retry.data.item.id,first.data.item.id);assert.equal(f.tables.CommercialRequest.length,1);assert.equal(f.tables.Workspace[0].credit_tokens,undefined);assert.equal((await f.call({action:'save',settings:{monthly_token_allowance:999}})).status,403);assert.equal((await f.call({platform:true,action:'platformRequests'})).status,403);
});
test('encrypted archive metadata and decryption are unavailable to customers',async()=>{
 const f=await fixture('manageConversationArchive',{ConversationArchive:[{id:'archive',workspace_id:'A',ciphertext:'SECRET CIPHERTEXT',expires_at:'2099-01-01T00:00:00Z'}]});assert.equal((await f.call({action:'list'})).status,403);f.setUser({role:'admin',email:'staff@example.com'});const result=await f.call({action:'list'});assert.equal(result.status,200);assert.ok(!JSON.stringify(result.data).includes('CIPHERTEXT'));assert.equal((await f.call({action:'read',archiveId:'archive',purpose:'short'})).status,400);assert.equal((await f.call({action:'read',workspaceId:'B',archiveId:'archive',purpose:'Investigating a support complaint'})).status,404);
});
