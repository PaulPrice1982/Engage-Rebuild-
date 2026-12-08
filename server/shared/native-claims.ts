// Next build, change 1: one voice from start to finish. Until now every reply that carries a business claim was
// voiced by a separate text-to-speech engine, so the visitor heard the voice change between turn-taking and facts.
// With native_claims_v1 the live voice model itself renders the approved sentence, in the same voice as the rest
// of the conversation, and the audio is checked BEFORE it is played:
//  1. The live model renders one sentence out of band (no conversation memory, no tools) and returns its audio.
//  2. Its own transcript must say exactly the approved words (figures, currency, times and every content word).
//  3. In the default 'audio' mode the rendered audio is also transcribed independently, and that must match too.
//  4. The audio length must be plausible for the sentence, so nothing extra can be hidden in it.
// Any failure, timeout or mismatch falls back to the exact-wording engine for that sentence, so a claim is never
// played unchecked. The addendum's rule holds: validated segments before playback, never a post-playback check.
// Nothing here records visitor or reply text; only counts are kept.

export const NATIVE_CLAIMS_CAPABILITY='native_claims_v1';
export const NATIVE_CLAIMS_PROVIDER='openai-realtime';
export const PCM_RATE=24_000;
export const RENDER_TIMEOUT_MS=8_000;
export const RENDER_INSTRUCTIONS='You are a voice renderer. Read aloud the text you are given, exactly as written, in natural, warm, conversational British English with a British (UK) accent, never an American accent. Say every word and figure exactly once, in order. Add nothing before or after it, do not answer it, do not comment on it and do not change any word. Say prices, dates, times and numbers naturally.';

// The words in this set carry no claim and are allowed to differ ("on the fifth of June" and "on fifth June").
const IGNORABLE=new Set(['the','of','a','an','and']);
const UNITS:Record<string,number>={zero:0,oh:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9};
const TEENS:Record<string,number>={ten:10,eleven:11,twelve:12,thirteen:13,fourteen:14,fifteen:15,sixteen:16,seventeen:17,eighteen:18,nineteen:19};
const TENS:Record<string,number>={twenty:20,thirty:30,forty:40,fifty:50,sixty:60,seventy:70,eighty:80,ninety:90};
const SCALES:Record<string,number>={thousand:1_000,million:1_000_000};
const ORDINALS:Record<string,number>={first:1,second:2,third:3,fourth:4,fifth:5,sixth:6,seventh:7,eighth:8,ninth:9,tenth:10,eleventh:11,twelfth:12,thirteenth:13,fourteenth:14,fifteenth:15,sixteenth:16,seventeenth:17,eighteenth:18,nineteenth:19,twentieth:20,thirtieth:30};
// Emails and web addresses are never rendered natively: they always use the exact engine.
const UNRENDERABLE=/@|https?:|www\.|\.(?:com|co\.uk|org|net|uk|io)\b/i;

// Spoken number words become digits. A group ends when a word cannot extend it, so "nine thirty" is 9 30, not 39,
// while "eighteen thousand five hundred" is 18500 and "twenty five" is 25.
function numberWords(tokens:string[]){
 const out:string[]=[];let total=0,current=0,active=false,last='';
 const flush=()=>{if(active)out.push(String(total+current));total=0;current=0;active=false;last='';};
 for(let index=0;index<tokens.length;index++){
  const word=tokens[index];
  if(word in UNITS){if(active&&(last==='unit'||last==='teen'))flush();current+=UNITS[word];active=true;last='unit';continue;}
  if(word in TEENS){if(active&&current%100!==0)flush();current+=TEENS[word];active=true;last='teen';continue;}
  if(word in TENS){if(active&&current%100!==0)flush();current+=TENS[word];active=true;last='tens';continue;}
  if(word==='hundred'&&active){current=(current||1)*100;last='hundred';continue;}
  if(word in SCALES&&active){total+=(current||1)*SCALES[word];current=0;last='scale';continue;}
  // "two hundred and fifty": "and" inside a number joins it.
  if(word==='and'&&active&&(last==='hundred'||last==='scale')&&tokens[index+1]&&(tokens[index+1] in UNITS||tokens[index+1] in TEENS||tokens[index+1] in TENS))continue;
  flush();out.push(word);
 }
 flush();
 return out;
}

// One canonical token list for an approved sentence or a transcript of it.
export function canonicalTokens(text:any){
 let value=String(text||'').toLowerCase().normalize('NFKC').replace(/[‘’`]/g,"'").replace(/[“”]/g,'"');
 value=value.replace(/£\s?(\d[\d,]*)(?:\.(\d{1,2}))?/g,(_m,whole,pence)=>' '+whole+' pounds'+(pence&&Number(pence)?' '+Number(pence):'')+' ');
 value=value.replace(/\$\s?(\d[\d,]*)(?:\.(\d{1,2}))?/g,(_m,whole,cents)=>' '+whole+' dollars'+(cents&&Number(cents)?' '+Number(cents):'')+' ');
 value=value.replace(/€\s?(\d[\d,]*)(?:\.(\d{1,2}))?/g,(_m,whole,cents)=>' '+whole+' euros'+(cents&&Number(cents)?' '+Number(cents):'')+' ');
 value=value.replace(/(\d),(?=\d{3}\b)/g,'$1');
 value=value.replace(/\b(\d{1,2})[:.](\d{2})\s*(a\.?m\.?|p\.?m\.?)?/g,(_m,hour,minute,half)=>' '+Number(hour)+(minute==='00'?'':' '+Number(minute))+(half?' '+half.replace(/\./g,''):'')+' ');
 value=value.replace(/\b(\d{1,2})\s*(a\.?m\.?|p\.?m\.?)(?![a-z])/g,(_m,hour,half)=>' '+Number(hour)+' '+half.replace(/\./g,'')+' ');
 value=value.replace(/\b([ap])\s*\.?\s*m\b\.?/g,' $1m ');
 value=value.replace(/\b(\d+)(?:st|nd|rd|th)\b/g,'$1');
 value=value.replace(/(\d)\s*%/g,'$1 percent ').replace(/\bper\s+cent\b/g,'percent').replace(/&/g,' and ');
 value=value.replace(/\bo'?clock\b/g,' ').replace(/\bpence\b|\b(\d+)p\b/g,(_m,amount)=>amount?' '+amount+' ':' ');
 value=value.replace(/\bpound\b/g,'pounds').replace(/\bdollar\b/g,'dollars').replace(/\beuro\b/g,'euros');
 value=value.replace(/'/g,'').replace(/[^a-z0-9]+/g,' ');
 const words=value.split(' ').filter(Boolean).flatMap(word=>word.split('-'));
 const ordinals=words.map(word=>word in ORDINALS?String(ORDINALS[word]):word);
 // "twenty-first" style compounds: "twenty" followed by an ordinal digit.
 const joined:string[]=[];for(const word of ordinals){const previous=joined.at(-1);if(previous&&previous in TENS&&/^[1-9]$/.test(word)){joined[joined.length-1]=String(TENS[previous]+Number(word));continue;}joined.push(word);}
 return numberWords(joined).filter(word=>!IGNORABLE.has(word));
}

// Exact agreement of every content word and figure, in order.
export function spokenMatches(approved:any,heard:any){
 const want=canonicalTokens(approved),got=canonicalTokens(heard);
 return want.length>0&&want.length===got.length&&want.every((word,index)=>word===got[index]);
}

export const nativeRenderable=(text:any)=>{const value=String(text||'').trim();return !!value&&!UNRENDERABLE.test(value)&&value.length<=600;};

// A rendered sentence must not be much longer than the words need: about 0.6 seconds a word plus 2 seconds slack.
export function plausibleDuration(text:any,pcmBytes:number){
 const seconds=pcmBytes/(PCM_RATE*2),words=Math.max(1,String(text||'').trim().split(/\s+/).length);
 return seconds>0.2&&seconds<=words*0.6+2;
}

// 16-bit mono PCM at 24 kHz to a WAV file the widget can play.
export function pcmToWav(pcm:Buffer,rate=PCM_RATE){
 const header=Buffer.alloc(44);
 header.write('RIFF',0);header.writeUInt32LE(36+pcm.length,4);header.write('WAVE',8);header.write('fmt ',12);
 header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(1,22);header.writeUInt32LE(rate,24);
 header.writeUInt32LE(rate*2,28);header.writeUInt16LE(2,32);header.writeUInt16LE(16,34);header.write('data',36);header.writeUInt32LE(pcm.length,40);
 return Buffer.concat([header,pcm]);
}

export type VerifyMode='audio'|'transcript';
// 'audio' (default) also transcribes the rendered audio independently. 'transcript' relies on the model's own
// transcript only; it is faster but weaker, and must not be used until Dev evidence shows the two always agree.
export function verifyMode(workspace:any,env:any=process.env):VerifyMode{
 const value=String(workspace?.native_claims_verify||env?.NATIVE_CLAIMS_VERIFY||'audio');
 return value==='transcript'?'transcript':'audio';
}

export type RenderResult={pcm:Buffer,transcript:string};
export type Renderer={render(text:string,signal?:AbortSignal):Promise<RenderResult>,close():void};

// The live model as a sentence renderer over its realtime WebSocket. One socket per renderer, one render at a time,
// each an out-of-band response with no conversation history and no tools. Socket is the 'ws' WebSocket class,
// injected so tests can supply a fake.
export function realtimeRenderer({apiKey,voice,model,Socket,url='',timeoutMs=RENDER_TIMEOUT_MS,onUsage=(_usage:any)=>{}}:{apiKey:string,voice:string,model:string,Socket:any,url?:string,timeoutMs?:number,onUsage?:(usage:any)=>void}):Renderer{
 let socket:any=null,opened:Promise<any>|null=null,queue:Promise<any>=Promise.resolve(),closed=false,active:any=null;
 const connect=()=>opened||=new Promise((resolve,reject)=>{
  const ws=new Socket(url||'wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+apiKey},handshakeTimeout:10_000,maxPayload:8*1024*1024});
  const fail=()=>{opened=null;socket=null;active?.fail(Error('Renderer connection ended.'));};
  ws.on('open',()=>{socket=ws;ws.send(JSON.stringify({type:'session.update',session:{type:'realtime',output_modalities:['audio'],instructions:RENDER_INSTRUCTIONS,tools:[],tool_choice:'none',
   audio:{input:{turn_detection:null},output:{voice,format:{type:'audio/pcm',rate:PCM_RATE}}}}}));resolve(ws);});
  ws.on('message',(data:any)=>{let event:any;try{event=JSON.parse(String(data));}catch{return;}active?.event(event);});
  ws.on('error',()=>{reject(Error('Renderer connection failed.'));fail();});
  ws.on('close',fail);
 });
 const renderOne=(text:string,signal?:AbortSignal)=>new Promise<RenderResult>((resolve,reject)=>{
  const chunks:Buffer[]=[];let transcript='',responseId='',done=false;
  const finish=(error?:any)=>{if(done)return;done=true;clearTimeout(timer);signal?.removeEventListener('abort',abort);active=null;if(error)reject(error);else resolve({pcm:Buffer.concat(chunks),transcript});};
  const abort=()=>{try{socket?.send(JSON.stringify({type:'response.cancel'}));}catch{}finish(signal?.reason||Error('Aborted.'));};
  const timer=setTimeout(()=>{try{socket?.send(JSON.stringify({type:'response.cancel'}));}catch{}finish(Error('Renderer timed out.'));},timeoutMs);
  if(signal?.aborted){abort();return;}
  signal?.addEventListener('abort',abort,{once:true});
  active={fail:finish,event:(event:any)=>{
   const id=String(event?.response_id||event?.response?.id||'');
   if(event?.type==='response.created'){responseId=String(event.response?.id||'');return;}
   if(responseId&&id&&id!==responseId)return;
   if(event?.type==='response.output_audio.delta'||event?.type==='response.audio.delta'){if(typeof event.delta==='string')chunks.push(Buffer.from(event.delta,'base64'));return;}
   if(event?.type==='response.output_audio_transcript.delta'||event?.type==='response.audio_transcript.delta'){transcript+=String(event.delta||'');return;}
   if(event?.type==='response.done'){if(event.response?.usage)onUsage(event.response.usage);if(event.response?.status&&event.response.status!=='completed')finish(Error('Render '+event.response.status+'.'));else finish();return;}
   if(event?.type==='error')finish(Error('Renderer error.'));
  }};
  socket.send(JSON.stringify({type:'response.create',response:{conversation:'none',output_modalities:['audio'],instructions:RENDER_INSTRUCTIONS,tools:[],tool_choice:'none',
   input:[{type:'message',role:'user',content:[{type:'input_text',text:'Read this aloud exactly: '+text}]}]}}));
 });
 return {
  render(text,signal){
   if(closed)return Promise.reject(Error('Renderer closed.'));
   const run=queue.then(async()=>{await connect();if(closed)throw Error('Renderer closed.');return renderOne(text,signal);});
   queue=run.catch(()=>{});
   return run;
  },
  close(){closed=true;active?.fail(Error('Renderer closed.'));try{socket?.close();}catch{}socket=null;opened=null;},
 };
}

export type NativeClaimStats={validated:number,mismatches:number,errors:number,fallbacks:number,exact:number};
export const newNativeClaimStats=():NativeClaimStats=>({validated:0,mismatches:0,errors:0,fallbacks:0,exact:0});

// Check one rendered sentence. Returns playable audio, or null when it must not be played.
export async function checkedRender(text:string,{render,transcribe,verify='audio',signal}:{render:(text:string,signal?:AbortSignal)=>Promise<RenderResult>,transcribe?:(wav:Buffer,signal?:AbortSignal)=>Promise<string>,verify?:VerifyMode,signal?:AbortSignal}){
 const result=await render(text,signal);
 signal?.throwIfAborted();
 if(!result?.pcm?.length||!plausibleDuration(text,result.pcm.length)||!spokenMatches(text,result.transcript))return null;
 const wav=pcmToWav(result.pcm);
 if(verify==='audio'){
  if(typeof transcribe!=='function')return null;
  const heard=await transcribe(wav,signal);
  signal?.throwIfAborted();
  if(!spokenMatches(text,heard))return null;
 }
 return {audio:wav.toString('base64'),mimeType:'audio/wav'};
}

// A speak(text, signal) function for the voice output. Validated native audio when it passes, otherwise the
// exact engine. An abort is passed through untouched so interruption still stops everything at once.
export function nativeClaimSpeech({render,transcribe,fallback,verify='audio',stats=newNativeClaimStats()}:{render:(text:string,signal?:AbortSignal)=>Promise<RenderResult>,transcribe?:(wav:Buffer,signal?:AbortSignal)=>Promise<string>,fallback:(text:string,signal?:AbortSignal)=>Promise<any>,verify?:VerifyMode,stats?:NativeClaimStats}){
 const speak:any=async(text:string,signal?:AbortSignal)=>{
  if(!nativeRenderable(text)){stats.exact++;return fallback(text,signal);}
  try{
   const checked=await checkedRender(text,{render,transcribe,verify,signal});
   if(checked){stats.validated++;return checked;}
   stats.mismatches++;
  }catch(error){if(signal?.aborted)throw error;stats.errors++;}
  stats.fallbacks++;
  return fallback(text,signal);
 };
 speak.stats=stats;
 return speak as ((text:string,signal?:AbortSignal)=>Promise<any>)&{stats:NativeClaimStats};
}

// Independent check of rendered audio with the transcription service. Never sent a prompt, so it cannot be steered
// towards the expected words.
export function audioTranscriber({apiKey,request,model='gpt-4o-mini-transcribe',onUsage=(_seconds:number)=>{}}:{apiKey:string,request:(path:string,apiKey:string,body:any,isJson?:boolean,signal?:AbortSignal)=>Promise<Response>,model?:string,onUsage?:(seconds:number)=>void}){
 return async(wav:Buffer,signal?:AbortSignal)=>{
  const body=new FormData();
  body.set('file',new Blob([new Uint8Array(wav)],{type:'audio/wav'}),'render.wav');
  body.set('model',model);body.set('language','en');body.set('response_format','json');
  const response=await request('transcriptions',apiKey,body,false,signal?AbortSignal.any([signal,AbortSignal.timeout(6_000)]):AbortSignal.timeout(6_000));
  const result:any=await response.json();
  onUsage(Math.max(0,(wav.length-44)/(PCM_RATE*2)));
  return String(result?.text||'');
 };
}
