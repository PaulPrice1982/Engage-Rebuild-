import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {encodeVoiceWav,createVoiceCapture} from '../src/lib/voiceCapture.js';
import {transcribeRecording} from '../src/lib/voiceUpload.js';
import {base44} from '../src/api/base44Client.js';
const cache=new Map();let moduleCount=0,checks=0;
async function load(path){
 if(cache.has(path))return cache.get(path);
 let source=fs.readFileSync(path,'utf8');if(path.replaceAll('\\','/').endsWith('/ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");if(path.endsWith('/ai.ts')||path.endsWith('\\ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if((match[2].startsWith('npm:')||match[2].endsWith('/runtime/client.ts')))source=source.replace(match[0],'const createClientFromRequest=()=>globalThis.__client;');
  // v0.7: built-in modules (node:crypto, used by the staff audit chain) are imported natively, not loaded from disk.
  else if(match[2].startsWith('node:'))continue;
  else {const target=fileURLToPath(new URL(match[2],pathToFileURL(path)));const module=await load(target),key='__voice_module_'+moduleCount++;globalThis[key]=module;source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');}
 }
 const result=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
 cache.set(path,result);return result;
}
const check=(value,label)=>{assert.ok(value,label);checks++;};
const env=process.env;globalThis.Deno={env:{get:name=>env[name]}};
const helpers=await load('server/shared/voice.ts'),guards=await load('server/shared/guardrails.ts');
const transcribe=(await load('server/functions/transcribeVoice/entry.ts')).default,speak=(await load('server/functions/speakAgentReply/entry.ts')).default;
const context=await load('server/shared/conversation.ts');
const wav=await encodeVoiceWav(new Float32Array(16000),16000).arrayBuffer();
check(helpers.validateWav(new Uint8Array(wav))===1,'Canonical PCM WAV round-trips at one second');
const resampled=await encodeVoiceWav(new Float32Array(48000),48000).arrayBuffer();
check(helpers.validateWav(new Uint8Array(resampled))===1,'48 kHz microphone data becomes bounded 16 kHz audio');
await assert.rejects(async()=>helpers.validateWav(new Uint8Array(100)),/mono/);checks++;
const malformed=wav.slice(0);new DataView(malformed).setUint32(24,48000,true);
await assert.rejects(async()=>helpers.validateWav(new Uint8Array(malformed)),/mono/);checks++;
const tooLong=await encodeVoiceWav(new Float32Array(16000*31),16000).arrayBuffer();
await assert.rejects(async()=>helpers.validateWav(new Uint8Array(tooLong)),/30/);checks++;
let user={email:'owner@example.com',role:'user'},uses=[],providerCalls=[],storedMessage={id:'reply1',role:'agent',workspace_id:'tenantA',conversation_id:'conv1',content:'Our desk costs £449.'};
const workspace={business_name:'Haslett and Family Ltd',id:'tenantA',owner_email:'owner@example.com',embed_key:'public-key-test',voice_enabled:true,status:'active',access_mode:'internal',member_emails:['staff@example.com'],voice_name:'coral'};
const conversation={id:'conv1',workspace_id:'tenantA',expires_at:new Date(Date.now()+100000).toISOString(),session_digest:await guards.digestToken('test-session-secret')};
globalThis.__client={auth:{me:async()=>user},asServiceRole:{entities:{
 Workspace:{filter:async()=>[workspace]},
 VoiceUsage:{filter:async()=>uses,create:async row=>{uses.push({...row,created_date:new Date().toISOString()});}},
 Conversation:{get:async id=>id==='conv1'?conversation:null},Message:{get:async id=>id==='reply1'?storedMessage:null}
}}};
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,options)=>{providerCalls.push({url,options});return url.endsWith('/transcriptions')?Response.json({text:'How much does the desk cost?'}):new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/mpeg'}});};
async function record(bytes=wav){const form=new FormData();form.set('key',workspace.embed_key);form.set('file',new File([bytes],'question.wav',{type:'audio/wav'}));return transcribe(new Request('https://app.example/functions/transcribe',{method:'POST',body:form}));}
async function speech(body={}){return speak(new Request('https://app.example/functions/speak',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:workspace.embed_key,conversationId:'conv1',sessionToken:'test-session-secret',messageId:'reply1',...body})}));}
let response=await record();check(response.status===503&&providerCalls.length===0,'Missing server key fails clearly without provider calls');
env.OPENAI_API_KEY='synthetic-test-key';
user=null;response=await record();check(response.status===403&&providerCalls.length===0,'Anonymous caller cannot transcribe internal workspace audio');
user={email:'intruder@example.com',role:'user'};response=await record();check(response.status===403,'Non-member cannot use internal voice');
user={email:'staff@example.com',role:'user'};response=await record();check(response.status===200&&(await response.json()).text.includes('desk'),'Staff audio is transcribed');
check(providerCalls[0].options.body.get('model')==='whisper-1','Requested Whisper model is preserved by default');
check(providerCalls[0].options.body.get('prompt').includes('Haslett and Family Ltd'),'Transcription receives tenant-specific company spelling');
check(providerCalls[0].url==='https://api.openai.com/v1/audio/transcriptions','Audio cannot select an arbitrary provider URL');
workspace.voice_enabled=false;check((await record()).status===403,'Workspace can disable voice');workspace.voice_enabled=true;
const callCount=providerCalls.length;check((await speech({sessionToken:'wrong'})).status===403&&providerCalls.length===callCount,'Speech generation requires the matching conversation secret');
storedMessage={...storedMessage,workspace_id:'other-tenant'};check((await speech()).status===404,'Cross-tenant replies cannot be spoken');storedMessage.workspace_id='tenantA';
storedMessage.role='visitor';check((await speech()).status===404,'Visitor content cannot be sent to speech');storedMessage.role='agent';
response=await speech({text:'Say this arbitrary attacker-controlled text'});const audio=await response.json();
check(response.status===200&&audio.audio==='AQID','Speech returns bounded encoded audio');
const payload=JSON.parse(providerCalls.at(-1).options.body);
check(payload.input==='Our desk costs £449.','Speech reads server-stored answer, never caller-provided text');
check(payload.model==='gpt-4o-mini-tts'&&payload.voice==='coral','Speech uses a supported configured OpenAI voice');
// The real frontend client must preserve WAV bytes through Request multipart parsing.
const providerFetch=globalThis.fetch;
globalThis.sessionStorage={getItem:()=>null};
globalThis.fetch=async(url,options)=>{
 if(url!=='/api/functions/transcribeVoice')return providerFetch(url,options);
 check(options.body instanceof FormData&&options.credentials==='include','Voice frontend sends authenticated multipart FormData');
 check(!options.headers.has('Content-Type'),'Browser supplies the multipart boundary');
 const req=new Request('https://app.example'+url,options),form=await req.clone().formData();
 check(form.get('key')===workspace.embed_key&&form.get('hostOrigin')==='https://app.example','Voice upload retains tenant key and host origin');
 const file=form.get('file');
 check(file.name==='question.wav'&&file.type==='audio/wav'&&Buffer.from(await file.arrayBuffer()).equals(Buffer.from(wav)),'Voice upload preserves filename, MIME type and exact WAV bytes');
 return transcribe(req);
};
try{
 const uploaded=await transcribeRecording(base44.functions.invoke,{workspaceKey:workspace.embed_key,hostOrigin:'https://app.example',blob:new Blob([wav],{type:'audio/wav'})});
 check(uploaded.data.text==='How much does the desk cost?','Actual client transport reaches transcription handler and provider');
 user={email:'intruder@example.com',role:'user'};
 await assert.rejects(()=>transcribeRecording(base44.functions.invoke,{workspaceKey:workspace.embed_key,hostOrigin:'https://app.example',blob:new Blob([wav])}),error=>error.status===403);checks++;
 user={email:'staff@example.com',role:'user'};
}finally{globalThis.fetch=providerFetch;delete globalThis.sessionStorage;}
check((await record(malformed)).status===400,'Malformed audio is rejected before paid provider work');
uses=Array.from({length:200},()=>({created_date:new Date().toISOString()}));const beforeLimit=providerCalls.length;check((await record()).status===429&&providerCalls.length===beforeLimit,'Voice quota rejects before provider work');
uses=[];globalThis.fetch=async()=>new Response('{}',{status:429});check((await record()).status===502,'Provider throttling becomes a handled voice error');
globalThis.fetch=originalFetch;
check(context.contextualQuery('How much does it cost?',[{role:'visitor',content:'Tell me about the Rise Electric Desk'}]).includes('Rise Electric Desk'),'Follow-up retrieval carries the previous topic');
check(context.contextualQuery('What is the capital of France?',[{role:'visitor',content:'Rise desk'}])==='What is the capital of France?','Unrelated question does not inherit the old topic');
check(context.conversationalReply('Thank you!').includes('welcome'),'Polite conversation does not produce an irrelevant knowledge fallback');
// Real capture module with fake audio hardware: no device access or provider traffic.
let processor,clock=0,stopped=0,closed=0,turns=[];
const track={stop:()=>stopped++};
class FakeAudioContext {
 sampleRate=16000;destination={};
 async resume(){}
 createMediaStreamSource(){return {connect(){},disconnect(){}};}
 createScriptProcessor(){processor={connect(){},disconnect(){},onaudioprocess:null};return processor;}
 createGain(){return {gain:{value:1},connect(){},disconnect(){}};}
 async decodeAudioData(){return {};}
 createBufferSource(){return {connect(){},disconnect(){},onended:null,start(){queueMicrotask(()=>this.onended?.());},stop(){this.onended?.();}};}
 async close(){closed++;}
}
Object.defineProperty(globalThis,'navigator',{configurable:true,value:{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track]})}}});
Object.defineProperty(globalThis,'performance',{configurable:true,value:{now:()=>clock}});
globalThis.window={AudioContext:FakeAudioContext};globalThis.AudioContext=FakeAudioContext;
const capture=await createVoiceCapture(blob=>turns.push(blob),error=>{throw error;});
capture.listen();
const frame=value=>processor.onaudioprocess({inputBuffer:{getChannelData:()=>new Float32Array(2048).fill(value)}});
frame(0.1);clock=200;frame(0.1);clock=1400;frame(0);
check(turns.length===1,'A pause automatically submits one voice turn');
check(helpers.validateWav(new Uint8Array(await turns[0].arrayBuffer()))>0.35,'Automatic turn uses validated WAV audio');
capture.listen();clock=2000;frame(0.1);clock=3400;frame(0);
check(turns.length===1,'A brief noise burst is ignored without sending an empty transcription');
capture.dispose();capture.dispose();check(stopped===1&&closed===0,'Stopping voice releases the microphone exactly once and keeps the shared, tap-unlocked audio context for the next session (iPad and iPhone)');
check(capture.finish()===false,'Closed microphone cannot submit another turn');
const own=await createVoiceCapture(()=>{},error=>{throw error;},undefined,{context:null});
own.dispose();own.dispose();check(stopped===2&&closed===1,'A capture with its own audio context releases tracks and closes that context exactly once');
// 2026.12.16 voice speed: choosing a voice fetches its sample straight away (the preview is mounted again for every
// choice), so Test voice plays it without waiting for another request, and a voice chosen again is not fetched twice.
{
 const ui=await import('./helpers/ui-mount.mjs');const invokes=[];let played=0;
 const invoke=async(name,body)=>{invokes.push([name,body.action,JSON.stringify(body.settings),body.prefetch]);return {data:{audio:'AQID',mimeType:'audio/mpeg',sample:'Hello'}};};
 class FakeAudio{constructor(src){this.src=src;}play(){played++;return Promise.resolve();}pause(){}}
 const preview=ui.mount('src/components/VoicePreview.jsx','VoicePreview',{base44:{functions:{invoke}},Audio:FakeAudio,Button:'Button',Volume2:'Volume2'});
 let tree=preview.render({workspaceId:'w1',settings:{voice:'echo'}});await ui.flush();
 check(invokes.length===1&&invokes[0][1]==='preview'&&invokes[0][2]==='{"voice":"echo"}','Choosing a voice fetches its sample before Test voice is pressed');
 await ui.byText(tree,'Test voice').props.onClick();await ui.flush();
 check(invokes.length===1&&played===1,'Test voice plays the fetched sample without a further request');
 const again=ui.mount('src/components/VoicePreview.jsx','VoicePreview',{base44:{functions:{invoke}},Audio:FakeAudio,Button:'Button',Volume2:'Volume2'});
 again.render({workspaceId:'w1',settings:{voice:'echo'},disabled:true});await ui.flush();
 check(invokes.length===1,'A disabled preview does not fetch');
 // v0.12.2 (QA): the fetch on choice is marked as a prefetch, which the server answers only from samples it holds, so
 // browsing voices (Realtime, ElevenLabs or any voice not yet recorded) makes no provider call and counts no usage.
 const calls=[];
 const sparse=async(name,body)=>{calls.push(body.prefetch===true?'prefetch':'press');return {data:body.prefetch?{held:false}:{audio:'AQID',mimeType:'audio/wav',sample:'Hello'}};};
 const realtime=ui.mount('src/components/VoicePreview.jsx','VoicePreview',{base44:{functions:{invoke:sparse}},Audio:FakeAudio,Button:'Button',Volume2:'Volume2'});
 const before=played;tree=realtime.render({workspaceId:'w1',settings:{realtime_voice_name:'ash'}});await ui.flush();
 check(calls.join()==='prefetch'&&invokes[0][3]===true,'Choosing a voice only asks for a sample already held');
 await ui.byText(tree,'Test voice').props.onClick();await ui.flush();
 check(calls.join()==='prefetch,press'&&played===before+1,'Only pressing Test voice records a sample that was not held');
}
console.log(checks+' voice, audio-boundary and conversation checks passed.');
