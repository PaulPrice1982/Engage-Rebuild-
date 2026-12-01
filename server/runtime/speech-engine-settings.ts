import {createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {mkdir,readFile,rename,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import WebSocket from 'ws';
import {LIVE_VOICE_ORIGIN} from '../shared/live-voice.ts';
import {speechEnginePath,validEngineId} from '../shared/speech-engine.ts';

const filename = () => path.join(path.dirname(path.resolve(process.env.STORAGE_PATH || './var/uploads')),'bridal-speech-engine.json');
const upstreamUrl = LIVE_VOICE_ORIGIN.replace('https:','wss:')+speechEnginePath;
const bridalSpeechModel = 'eleven_flash_v2';
const upstreamHeader = 'x-detent-bridal-upstream';
const validSecretId = value => typeof value === 'string' && /^[a-z0-9_-]{1,128}$/i.test(value);
let settings = {id:'',secretId:'',enabled:false,voiceId:''}, pending = Promise.resolve();

function upstreamToken(apiKey) {
 return createHmac('sha256',apiKey).update('detent/engage-dev/bridal-speech-engine/upstream-v1').digest('hex');
}

export function matchesBridalUpstreamToken(value,apiKey) {
 return typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)&&!!apiKey&&
  timingSafeEqual(Buffer.from(value,'hex'),Buffer.from(upstreamToken(apiKey),'hex'));
}

export const hasBridalUpstreamSecret = () => !!settings.secretId;
export const bridalWelcomeVoice = () => settings.voiceId;
export {upstreamHeader as bridalUpstreamHeader};

export async function initializeBridalSpeechEngine() {
 settings = {id:'',secretId:'',enabled:false,voiceId:''};
 delete process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID;
 if (process.env.PUBLIC_ORIGIN !== LIVE_VOICE_ORIGIN) return;
 let saved;
 try { saved = JSON.parse(await readFile(filename(),'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return; throw error; }
 if (!validEngineId(saved.id) || typeof saved.enabled !== 'boolean' ||
     (saved.secretId && !validSecretId(saved.secretId))) throw Error('Invalid Bridal voice settings.');
 settings = {id:saved.id,secretId:saved.secretId||'',enabled:saved.enabled,
  voiceId:typeof saved.voiceId==='string'&&/^[a-zA-Z0-9_-]{1,100}$/.test(saved.voiceId)?saved.voiceId:''};
 if (saved.enabled) process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID = saved.id;
}

export const bridalSpeechEngineStatus = () => ({enabled:settings.enabled});

export function probeUpstream(url = upstreamUrl) {
 return new Promise(resolve => {
  // IIS has the public certificate and host binding. Use its loopback listener
  // so the server does not depend on NAT reflection through its public IP.
  const socket = new WebSocket(url,{
   handshakeTimeout:5000,followRedirects:false,family:4,
   lookup:(_hostname,options,callback)=>options.all
    ?callback(null,[{address:'127.0.0.1',family:4}])
    :callback(null,'127.0.0.1',4),
  });
  socket.on('error',()=>resolve(false));
  socket.once('open',()=>{socket.terminate();resolve(false);});
  socket.once('unexpected-response',(request,response)=>{
   resolve(response.statusCode === 401 && response.headers['x-engage-speech-engine'] === '1');
   response.resume();
   request.destroy();
  });
 });
}

export async function prepareBridalSpeechEngine(voiceId,current,remember,upstream=fetch,apiKey=process.env.ELEVENLABS_API_KEY) {
 let {id,secretId}=current;
 const privacy={record_voice:false,delete_audio:true,retention_days:1};
 const connection={speech_engine:{ws_url:upstreamUrl},auth:{enable_auth:true},privacy};
 async function request(method,route,body,action) {
  const response=await upstream('https://api.elevenlabs.io/v1'+route,{
   method,headers:{'xi-api-key':apiKey,'Content-Type':'application/json'},
   body:JSON.stringify(body),signal:AbortSignal.timeout(10000),
  });
  if(!response.ok){
   const trace=response.headers.get('request-id')||response.headers.get('x-request-id');
   const reference=trace&&/^[A-Za-z0-9._-]{8,100}$/.test(trace)?' Provider request '+trace+'.':'';
   const detail=(await response.json().catch(()=>null))?.detail;
   const code=detail?.status||detail?.code||detail?.[0]?.type;
   const reason=typeof code==='string'&&/^[a-z][a-z0-9_.-]{1,63}$/i.test(code)?' Code '+code+'.':'';
   throw Error('ElevenLabs could not '+action+' (HTTP '+response.status+').'+reason+reference);
  }
  return response.json();
 }
 if(!id){
  const created=await request('POST','/speech-engine',{name:'Detent Engage Dev Bridal demo',...connection},'create the private Speech Engine');
  if(!validEngineId(created.speech_engine_id)) throw Error('ElevenLabs returned an invalid Speech Engine ID.');
  id=created.speech_engine_id;
  await remember({id,secretId});
 }
 const engineRoute='/speech-engine/'+encodeURIComponent(id);
 const configuredVoice=await request('PATCH',engineRoute,{
  tts:{voice_id:voiceId,model_id:bridalSpeechModel,expressive_mode:false},
 },'select English Flash v2 for the Bridal voice');
 const secretRoute='/convai/secrets'+(secretId?'/'+encodeURIComponent(secretId):'');
 const secret=await request(secretId?'PATCH':'POST',secretRoute,{
  type:secretId?'update':'new',name:'Detent Engage Dev Bridal upstream',value:upstreamToken(apiKey),
 },'save the private Bridal upstream credential');
 if(!validSecretId(secret.secret_id)||(secretId&&secret.secret_id!==secretId))throw Error('ElevenLabs returned an invalid upstream credential reference.');
 if(!secretId){
  secretId=secret.secret_id;
  await remember({id,secretId});
 }
 const events=['audio','interruption','agent_response','user_transcript','vad_score'];
 const configured=await request('PATCH',engineRoute,{
  ...connection,speech_engine:{ws_url:upstreamUrl,request_headers:{[upstreamHeader]:{secret_id:secretId}}},
  conversation:{client_events:events},
 },'configure private upstream access and interruption');
 if(configuredVoice.speech_engine_id!==id||configured.speech_engine_id!==id||
    configured.speech_engine?.request_headers?.[upstreamHeader]?.secret_id!==secretId||
    configured.auth?.enable_auth!==true||configured.privacy?.record_voice!==false||
    configured.privacy?.retention_days!==1||configured.speech_engine?.ws_url!==upstreamUrl||
    configuredVoice.tts?.model_id!==bridalSpeechModel||configuredVoice.tts?.voice_id!==voiceId||
    configured.tts?.model_id!==bridalSpeechModel||configured.tts?.voice_id!==voiceId||
    !events.every(event=>configured.conversation?.client_events?.includes(event))){
  throw Error('ElevenLabs did not confirm the private Speech Engine settings.');
 }
 return {id,secretId};
}

async function saveSettings(config,enabled) {
 const next={...config,enabled};
 const file=filename(),temporary=file+'.'+randomUUID()+'.tmp';
 try {
  await mkdir(path.dirname(file),{recursive:true});
  await writeFile(temporary,JSON.stringify(next),{flag:'wx',mode:0o600});
  await rename(temporary,file);
 } finally { await unlink(temporary).catch(()=>{}); }
 settings=next;
 if(enabled)process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID=next.id;
 else delete process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID;
}

export function configureBridalSpeechEngine(enabled,voiceId?) {
 const task = pending.then(async () => {
  if (process.env.PUBLIC_ORIGIN !== LIVE_VOICE_ORIGIN) throw Error('Bridal Speech Engine is available in Engage Dev only.');
  if (enabled === settings.enabled) return bridalSpeechEngineStatus();
  let config = settings;
  if (enabled) {
   if (!process.env.ELEVENLABS_API_KEY) throw Error('Save the ElevenLabs API key first.');
   if (!/^[A-Za-z0-9_-]{1,100}$/.test(voiceId||'')) throw Error('Test the connection and select a voice to use for Bridal.');
   if (!await probeUpstream()) throw Error('The Dev WebSocket route did not respond through local IIS. Check the Dev HTTPS binding and WebSocket forwarding.');
   const prepared=await prepareBridalSpeechEngine(voiceId,config,next=>saveSettings({...next,voiceId},false));
   config={...prepared,enabled:false,voiceId};
  }
  await saveSettings(config,enabled);
  return bridalSpeechEngineStatus();
 });
 pending = task.then(()=>undefined,()=>undefined);
 return task;
}
