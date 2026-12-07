export const ELEVEN_MODELS=['eleven_flash_v2_5','eleven_turbo_v2_5','eleven_multilingual_v2','eleven_v3'];
import {capabilityEnabled} from './capabilities.ts';
import {usageLinks} from './usage.ts';
export const elevenLabsEnabled=()=>capabilityEnabled('elevenlabs');
export async function elevenRequest(route:string,options:any={},upstream=fetch){
 if(!elevenLabsEnabled())throw Error('ElevenLabs is available in Engage Dev only.');
 if(!process.env.ELEVENLABS_API_KEY)throw Error('Add an API key in ElevenLabs integration first.');
 const response=await upstream('https://api.elevenlabs.io/'+route,{...options,headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY,...options.headers},signal:options.signal?AbortSignal.any([options.signal,AbortSignal.timeout(30000)]):AbortSignal.timeout(30000)});
 if(!response.ok)throw Error(response.status===401||response.status===403?'ElevenLabs rejected the key or its permissions.':response.status===429?'ElevenLabs quota or rate limit reached. Check the trial allowance.':'ElevenLabs could not complete the request. Check the integration and model access.');
 return response;
}
let cached:any=null,cachedKey='',cachedAt=0;
export async function elevenCatalog(refresh=false,upstream=fetch){
 const key=process.env.ELEVENLABS_API_KEY;if(!refresh&&cached&&key===cachedKey&&Date.now()-cachedAt<60000)return cached;
 const [modelResponse,voiceResponse]=await Promise.all([elevenRequest('v1/models',{},upstream),elevenRequest('v2/voices?page_size=100',{},upstream)]);
 const models=await modelResponse.json(),data=await voiceResponse.json();let voices=data.voices||[],next=data.next_page_token;
 for(let page=0;data.has_more&&next&&page<9;page++){const more=await(await elevenRequest('v2/voices?page_size=100&next_page_token='+encodeURIComponent(next),{},upstream)).json();voices.push(...(more.voices||[]));next=more.has_more?more.next_page_token:null;}
 // Private account voices can belong to another business. Never list them to tenants.
 cached={models:models.filter(model=>model.can_do_text_to_speech&&ELEVEN_MODELS.includes(model.model_id)).map(model=>({value:model.model_id,label:model.name||model.model_id})),voices:voices.filter(voice=>voice.category==='premade'&&/^[a-zA-Z0-9_-]{1,100}$/.test(voice.voice_id)).map(voice=>({value:voice.voice_id,label:String(voice.name||'Voice').slice(0,100)+(voice.labels?.accent?' · '+String(voice.labels.accent).slice(0,40):''),accent:String(voice.labels?.accent||'').slice(0,40)})),partial:!!next};cachedKey=key;cachedAt=Date.now();return cached;
}
export async function validateElevenVoice(settings:any){
 if(settings.voice_provider!=='elevenlabs')return;
 const catalog=await elevenCatalog();if(!catalog.models.some(item=>item.value===settings.elevenlabs_model)||!catalog.voices.some(item=>item.value===settings.elevenlabs_voice_id))throw Error('Choose an available ElevenLabs model and built-in voice. Refresh the voice list if necessary.');
}
export async function elevenSpeech(text:string,settings:any,{signal=undefined,upstream=fetch}:any={}){
 if(!text||text.length>12000||!ELEVEN_MODELS.includes(settings.elevenlabs_model)||!/^[a-zA-Z0-9_-]{1,100}$/.test(settings.elevenlabs_voice_id||''))throw Error('Choose an ElevenLabs voice and keep the spoken reply within its limit.');
 const response=await elevenRequest('v1/text-to-speech/'+encodeURIComponent(settings.elevenlabs_voice_id)+'/stream?output_format=mp3_44100_128',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,model_id:settings.elevenlabs_model,voice_settings:{stability:0.5,similarity_boost:0.75,speed:1}}),signal},upstream);
 if(!/^(?:audio\/|application\/octet-stream)/i.test(response.headers.get('content-type')||''))throw Error('ElevenLabs returned an invalid audio format.');
 const reader=response.body?.getReader();if(!reader)throw Error('ElevenLabs returned no audio.');const chunks:Uint8Array[]=[];let length=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>4*1024*1024)throw Error('The spoken reply is too large.');chunks.push(value);}}catch(error){await reader.cancel().catch(()=>{});throw error;}finally{reader.releaseLock();}
 if(!length)throw Error('ElevenLabs returned no audio.');const bytes=Buffer.concat(chunks);return {audio:bytes.toString('base64'),mimeType:'audio/mpeg',charactersSubmitted:text.length};
}
export async function elevenTranscribe(file:File,language:string,upstream=fetch){
 const body=new FormData();body.set('file',file,'question.wav');body.set('model_id','scribe_v2');body.set('language_code',language==='en-GB'?'eng':language.split('-')[0]);
 const response=await elevenRequest('v1/speech-to-text',{method:'POST',body},upstream);
 const result=await response.json();return String(result.text||'').trim();
}
export async function recordElevenUsage(service:any,workspace:any,model:string,characters:number,status='completed'){
 // Submitted characters are measured application input, not provider billing/token usage.
 await service.entities.AgentUsage.create({workspace_id:workspace.id,provider:'elevenlabs',model,operation:model==='scribe_v2'?'speech_recognition':'speech',tokens_reported:false,characters_submitted:characters,status,...usageLinks()}).catch(()=>console.error('ElevenLabs usage record failed.'));
}
