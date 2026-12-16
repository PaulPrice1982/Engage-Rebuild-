// Recommendation 1: pre-recorded audio for approved wording. Common replies (the greeting, request-form questions,
// clarification and handoff phrases, progress updates, Conversation Web responses and approved price wording) are
// synthesised once in the workspace's voice and replayed instantly, so they sound the same every time.
//
// Privacy by construction: audio is stored only for text in the approved set, which is built from business-approved
// or platform-fixed wording with no visitor data. Anything else (a booking read-back, an email address, a generated
// answer) is synthesised as before and never stored. Files are named by a one-way hash; no text is written to disk.
// The cache lives under STORAGE_PATH/speech-cache/<workspaceId>/ and is removed when the tenant is purged.
import {createHash} from 'node:crypto';
import {mkdir,readFile,readdir,rename,rm,unlink,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {speechSegments} from './speech-segments.ts';
import {OPERATIONS,LATE_OPERATIONS} from './progress.ts';
import {priceFacts} from './commercial-facts.ts';
import {formFields,formQuestion,newVoiceForm} from './voice-form.ts';
import {clarificationReply} from './conversation.ts';
import {HANDOFF_SUBJECT_QUESTION,MISSING_KNOWLEDGE,SCOPE_BOUNDARY} from './approved-scope.ts';
import {handoffOffer} from './request-type.mjs';
import {realtimeVoiceFor} from './tenant-preferences.mjs';
import {CONTINUATION_OPENING} from './mode-switch.ts';
import {validateVariant} from './conversation-web.ts';
import {tenantAI,validateAI} from './ai.ts';
import {BRIDAL_REALTIME_MODEL} from './speech-engine.ts';
import {instantReplies,ownerWritten} from './instant-replies.ts';
import {supportedNow} from './answer-first.ts';
import {localHoldingLines} from './holding-lines.mjs';

// Bumped when the way audio is produced changes (for example the speaking instructions), so old audio is not reused.
export const SPEECH_CACHE_VERSION='1';
export const SPEECH_CACHE_CAP=300;
export const SPEECH_PREWARM_CONCURRENCY=3;
const MANIFEST='approved.json';
const AUDIO=/^([a-f0-9]{64})\.(?:mp3|wav)$/;
const NAME=/^(?:[a-f0-9]{64}\.(?:mp3|wav)|approved\.json)$/;
// Validated live-model audio (native_claims_v1) is stored as WAV under its own voice; every other voice as MP3.
export const audioFormat=(provider:string)=>provider==='openai-realtime'?{extension:'.wav',mimeType:'audio/wav'}:{extension:'.mp3',mimeType:'audio/mpeg'};
const WORKSPACE=/^[A-Za-z0-9_-]{1,100}$/;
const EMAIL=/[^\s@]+@[^\s@]+\.[^\s@]+/;
const MAX_BYTES=4*1024*1024;

export type SpeechStore={read(workspaceId:string,name:string):Promise<Buffer|null>,write(workspaceId:string,name:string,bytes:Buffer):Promise<void>,remove(workspaceId:string,name?:string):Promise<void>,list(workspaceId:string):Promise<string[]>};
export type SpeechVoice={provider:string,model:string,voice:string};

export function speechCacheKey(workspaceId:string,{provider,model,voice}:SpeechVoice,text:string){
 return createHash('sha256').update(JSON.stringify([SPEECH_CACHE_VERSION,String(workspaceId),String(provider),String(model),String(voice),String(text)])).digest('hex');
}

const workspaceIdOf=(workspace:any)=>String(typeof workspace==='string'?workspace:workspace?.id||'');
const checkWorkspace=(workspaceId:string)=>{if(!WORKSPACE.test(workspaceId))throw Error('Invalid speech cache workspace.');return workspaceId;};
const checkName=(name:string)=>{if(!NAME.test(name))throw Error('Invalid speech cache file.');return name;};

export function speechCacheRoot(){return path.resolve(process.env.STORAGE_PATH||'var/uploads','speech-cache');}

// Files under STORAGE_PATH/speech-cache/<workspaceId>/<key>.mp3. Writes go to a temporary file first so a reader
// never sees half an audio file.
export function fileSpeechStore(root:()=>string=speechCacheRoot):SpeechStore{
 const dir=(workspaceId:string)=>path.join(root(),checkWorkspace(workspaceId));
 return {
  async read(workspaceId,name){try{return await readFile(path.join(dir(workspaceId),checkName(name)));}catch(error:any){if(error?.code==='ENOENT')return null;throw error;}},
  async write(workspaceId,name,bytes){const folder=dir(workspaceId),target=path.join(folder,checkName(name)),temporary=target+'.'+process.pid+'.'+Date.now()+'.tmp';await mkdir(folder,{recursive:true});await writeFile(temporary,bytes);await rename(temporary,target);},
  async remove(workspaceId,name){if(name===undefined){await rm(dir(workspaceId),{recursive:true,force:true});return;}await unlink(path.join(dir(workspaceId),checkName(name))).catch((error:any)=>{if(error?.code!=='ENOENT')throw error;});},
  async list(workspaceId){try{return (await readdir(dir(workspaceId))).filter(name=>NAME.test(name));}catch(error:any){if(error?.code==='ENOENT')return [];throw error;}},
 };
}

// In-memory store with the same contract, for tests and tools.
export function memorySpeechStore():SpeechStore&{folders:Map<string,Map<string,Buffer>>}{
 const folders=new Map<string,Map<string,Buffer>>();
 const folder=(workspaceId:string)=>{checkWorkspace(workspaceId);if(!folders.has(workspaceId))folders.set(workspaceId,new Map());return folders.get(workspaceId)!;};
 return {folders,
  async read(workspaceId,name){return folders.get(checkWorkspace(workspaceId))?.get(checkName(name))||null;},
  async write(workspaceId,name,bytes){folder(workspaceId).set(checkName(name),Buffer.from(bytes));},
  async remove(workspaceId,name){if(name===undefined)folders.delete(checkWorkspace(workspaceId));else folders.get(checkWorkspace(workspaceId))?.delete(checkName(name));},
  async list(workspaceId){return [...(folders.get(checkWorkspace(workspaceId))?.keys()||[])];},
 };
}

let defaultStore:SpeechStore|null=null;
export const defaultSpeechStore=()=>defaultStore||=fileSpeechStore();

// Wrap a speak(text, signal) function. A hit returns the stored audio without calling the provider. A miss calls the
// provider and stores the audio only when the text is approved wording. allowed is a set of approved texts or a
// predicate (text, key) that may be asynchronous. The wrapped function also reports whether a whole reply is cached
// (has) and its hit and miss counts (stats); it never records text.
export function withSpeechCache(speak:(text:string,signal?:AbortSignal)=>Promise<any>,{store,workspace,provider,model,voice,allowed}:{store:SpeechStore,workspace:any,provider:string,model:string,voice:string,allowed:Set<string>|((text:string,key:string)=>boolean|Promise<boolean>)}){
 const workspaceId=workspaceIdOf(workspace),usable=WORKSPACE.test(workspaceId)&&!!provider&&!!model&&!!voice;
 const stats={hits:0,misses:0,stored:0},known=new Set<string>();
 const keyFor=(text:string)=>speechCacheKey(workspaceId,{provider,model,voice},text),format=audioFormat(provider);
 const ready=usable?store.list(workspaceId).then(names=>{for(const name of names){const match=AUDIO.exec(name);if(match)known.add(match[1]);}}).catch(()=>{console.error('Speech cache could not be listed.');}):Promise.resolve();
 const approved=async(text:string,key:string)=>typeof allowed==='function'?!!(await allowed(text,key)):allowed instanceof Set?allowed.has(text):false;
 const cached:any=async(text:string,signal?:AbortSignal)=>{
  if(!usable)return speak(text,signal);
  const key=keyFor(text);await ready;
  let bytes:Buffer|null=null;try{bytes=await store.read(workspaceId,key+format.extension);}catch{console.error('Speech cache could not be read.');}
  if(bytes?.length){stats.hits++;known.add(key);return {audio:bytes.toString('base64'),mimeType:format.mimeType};}
  stats.misses++;
  const result=await speak(text,signal);
  // Only audio in this voice's own format is stored, so an exact-engine fallback is never filed as validated native audio.
  if(typeof result?.audio==='string'&&String(result.mimeType||'').toLowerCase()===format.mimeType&&!EMAIL.test(text)&&await approved(text,key)){
   const audio=Buffer.from(result.audio,'base64');
   if(audio.length&&audio.length<=MAX_BYTES)try{await store.write(workspaceId,key+format.extension,audio);known.add(key);stats.stored++;}catch{console.error('Speech cache could not be written.');}
  }
  return result;
 };
 cached.stats=stats;cached.ready=ready;
 // True when every segment of this reply is already recorded in this voice.
 cached.has=(text:string)=>{if(!usable)return false;const segments=speechSegments(text);return segments.length>0&&segments.every(segment=>known.has(keyFor(segment)));};
 return cached as ((text:string,signal?:AbortSignal)=>Promise<any>)&{stats:typeof stats,ready:Promise<void>,has:(text:string)=>boolean};
}

// The voice live voice uses for exact wording. Mirrors server/runtime/live-voice.ts (release audit 08/12: both use
// realtimeVoiceFor, so cached clips and live speech are always the same voice): native sessions speak in the
// workspace realtime voice through gpt-4o-mini-tts, ElevenLabs workspaces in their ElevenLabs voice, and others in
// the settings voice. Returns null when the voice cannot be determined, which turns caching off for the session.
export function speechVoice(workspace:any,{realtime=false,eleven=false,nativeClaims=false}:{realtime?:boolean,eleven?:boolean,nativeClaims?:boolean}={}):SpeechVoice|null{
 // native_claims_v1: approved wording is voiced by the live model itself, checked before it is stored or played.
 if(realtime&&nativeClaims)return {provider:'openai-realtime',model:BRIDAL_REALTIME_MODEL,voice:realtimeVoiceFor(workspace||{})};
 if(realtime)return {provider:'openai',model:'gpt-4o-mini-tts',voice:realtimeVoiceFor(workspace||{})};
 if(eleven)return workspace?.elevenlabs_model&&workspace?.elevenlabs_voice_id?{provider:'elevenlabs',model:String(workspace.elevenlabs_model),voice:String(workspace.elevenlabs_voice_id)}:null;
 try{const settings:any=validateAI(tenantAI(workspace||{}));return settings?.speech_model&&settings?.voice_name?{provider:'openai',model:String(settings.speech_model),voice:String(settings.voice_name)}:null;}catch{return null;}
}

async function readManifest(store:SpeechStore,workspaceId:string){
 try{const bytes=await store.read(workspaceId,MANIFEST);const keys=bytes?JSON.parse(bytes.toString('utf8'))?.keys:[];return new Set<string>((Array.isArray(keys)?keys:[]).filter((key:any)=>/^[a-f0-9]{64}$/.test(String(key))));}
 catch{return new Set<string>();}
}

// One live voice session. The approved set is the manifest the last prewarm wrote (hashes only), so a session can
// complete the cache for approved wording the prewarm did not reach, and nothing else.
export function liveSpeechCache(workspace:any,{realtime=false,eleven=false,nativeClaims=false,store=defaultSpeechStore()}:{realtime?:boolean,eleven?:boolean,nativeClaims?:boolean,store?:SpeechStore}={}){
 const voice=speechVoice(workspace,{realtime,eleven,nativeClaims}),workspaceId=workspaceIdOf(workspace);
 let manifest:Promise<Set<string>>|null=null;
 return (speak:(text:string,signal?:AbortSignal)=>Promise<any>)=>voice?withSpeechCache(speak,{store,workspace:workspaceId,...voice,allowed:async(_text,key)=>(await (manifest||=readManifest(store,workspaceId))).has(key)}):Object.assign((text:string,signal?:AbortSignal)=>speak(text,signal),{stats:{hits:0,misses:0,stored:0},ready:Promise.resolve(),has:()=>false});
}

const add=(out:string[],seen:Set<string>,text:any)=>{for(const segment of speechSegments(String(text||'')))if(segment&&!seen.has(segment)&&!EMAIL.test(segment)){seen.add(segment);out.push(segment);}};

// Request-form questions for the configured fields, limited to phases whose wording holds no visitor data: consent,
// each field question, corrections, preferences, availability, confirm, submitting and cancelled. Review, time slots
// and receipts carry visitor details or live times and are never included.
function formWordings(config:any){
 if(!config||!Array.isArray(config.fields))return [];
 const out:string[]=[];
 for(const kind of ['callback','appointment']){
  let form:any;try{form=newVoiceForm(kind,config);}catch{continue;}
  const ask=(patch:any)=>{try{out.push(formQuestion({...form,...patch}));}catch{}};
  ask({phase:'consent'});
  const fields=formFields(form);
  fields.forEach((field:any,index:number)=>{ask({phase:'field',answered:fields.slice(0,index).map((f:any)=>f.key),optionPage:0});ask({phase:'correction',correctionKey:field.key});});
  ask({phase:'field',requestedDetails:true,answered:[]});
  ask({phase:'preference'});ask({phase:'preference',preferenceNarrow:true});ask({phase:'availability'});
  ask({phase:'confirm'});ask({phase:'submitting'});ask({phase:'cancelled'});
 }
 return out;
}

// Only business-approved or platform-fixed wording, in priority order so the per-workspace cap keeps the most used.
// inputs: opening (the configured greeting), callback (request-form configuration), questions (published enquiry
// questions), web (the published Conversation Web graph), sources and chunks (approved knowledge), and answers (the
// most-asked cached voice answers, already checked against approved knowledge; see server/shared/answer-cache.ts).
export function approvedSpeech(workspace:any,{opening='',callback=null,questions=[],web=null,sources=[],chunks=[],answers=[]}:{opening?:string,callback?:any,questions?:any[],web?:any,sources?:any[],chunks?:any[],answers?:string[]}={}){
 const out:string[]=[],seen=new Set<string>(),push=(text:any)=>add(out,seen,text);
 push(opening);push(CONTINUATION_OPENING);
 for(const kind of ['request','reference','service'])push(clarificationReply(kind));
 push(HANDOFF_SUBJECT_QUESTION);push('Which service would you like to book an appointment for?');
 push(handoffOffer('appointment','internal'));push(handoffOffer('appointment','manual'));push(handoffOffer('callback',''));
 push(SCOPE_BOUNDARY);push(MISSING_KNOWLEDGE);
 for(const options of [OPERATIONS,LATE_OPERATIONS])for(const list of Object.values(options))for(const text of list)push(text);
 // Build six speed (2026.12.15): the short spoken holding lines a Live voice call plays in the browser
 // (local-voice-clips.ts). Platform-fixed wording with no visitor data.
 for(const text of localHoldingLines())push(text);
 // Fast first words: the most-asked cached answers, so a repeat question is heard as soon as it is answered.
 for(const text of answers||[])push(text);
 for(const text of formWordings(callback))push(text);
 for(const question of questions||[])if(question?.enabled!==false&&typeof question?.wording==='string')push(question.wording);
 for(const node of Array.isArray(web?.nodes)?web.nodes:[])for(const variant of Array.isArray(node?.variants)?node.variants:[])if(validateVariant(variant,{sources,chunks}).valid)push(variant.text);
 for(const fact of priceFacts((chunks||[]).map((chunk:any)=>({quote:String(chunk?.content||''),sourceId:chunk?.source_id||''}))))push(fact.wording);
 // Instant first (2026.12.09): the business's accepted instant replies, so an instant reply is heard as soon as it is
 // chosen. Added last, so nothing recorded before is pushed out by the cap. Only replies whose figures and claim words
 // are still in approved knowledge (supportedNow), as at answer time; 6.1.1: a reply the business wrote itself is
 // approved as written (ownerWritten), as at answer time.
 const knowledge=(chunks||[]).map((chunk:any)=>String(chunk?.content||'')).join('\n');
 for(const reply of instantReplies(workspace))if((reply.status==='confirmed'||reply.status==='edited')&&reply.answer&&(ownerWritten(reply)||supportedNow(reply.answer,knowledge)))push(reply.answer);
 return out;
}

// 2026.12.16 voice speed: the wording a live call plays from recordings rather than through the model, most used first:
// the holding lines, the opening, then the accepted instant replies (as approvedSpeech admits them). prewarmSpeech
// records these first, so a call soon after a voice change already has them in the new voice.
export function liveCallSpeech(workspace:any,{opening='',chunks=[]}:{opening?:string,chunks?:any[]}={}){
 const out:string[]=[],seen=new Set<string>(),push=(text:any)=>add(out,seen,text);
 for(const text of localHoldingLines())push(text);
 push(opening);
 const knowledge=(chunks||[]).map((chunk:any)=>String(chunk?.content||'')).join('\n');
 for(const reply of instantReplies(workspace))if((reply.status==='confirmed'||reply.status==='edited')&&reply.answer&&(ownerWritten(reply)||supportedNow(reply.answer,knowledge)))push(reply.answer);
 return out;
}

async function pool<T>(items:T[],limit:number,work:(item:T)=>Promise<void>){
 let next=0;await Promise.all(Array.from({length:Math.min(Math.max(1,limit),items.length)},async()=>{while(next<items.length){const item=items[next++];await work(item);}}));
}

// Synthesise approved wording that is not yet recorded, at bounded concurrency and up to the cap, and delete recorded
// audio that is no longer approved (changed or withdrawn knowledge). voices: [{provider, model, voice, synthesise}]
// The manifest is written before synthesis so live sessions store only currently approved wording.
// 2026.12.16 voice speed (a changed voice was slow for minutes, and slowest for voices only the realtime engine has):
//  - The cap applies to each voice. It was shared, so a workspace whose call voice differs from its standard voice
//    (ash, ballad and verse, which the standard speech list lacks) got half the recordings in its call voice, and the
//    instant replies, listed last, were cut.
//  - priority: wording a live call plays from recordings (the holding lines, the opening and the instant replies) is
//    recorded first, in the first voice listed (the call voice), and the rest after. A new voice used to be recorded
//    in list order with the instant replies last, about two minutes after the change.
//  - The recordings of the last RETAINED_VOICES voices used before are kept while their wording is still approved,
//    so choosing an earlier voice again is ready at once instead of being recorded again.
export const RETAINED_VOICES=2;
const voiceId=(voice:any)=>JSON.stringify([String(voice?.provider||''),String(voice?.model||''),String(voice?.voice||'')]);
async function readVoiceHistory(store:SpeechStore,workspaceId:string):Promise<SpeechVoice[]>{
 try{const bytes=await store.read(workspaceId,MANIFEST);const manifest=bytes?JSON.parse(bytes.toString('utf8')):{};
  return [...(Array.isArray(manifest?.voices)?manifest.voices:[]),...(Array.isArray(manifest?.retained)?manifest.retained:[])].filter((v:any)=>v&&typeof v.provider==='string'&&typeof v.model==='string'&&typeof v.voice==='string').map((v:any)=>({provider:v.provider,model:v.model,voice:v.voice}));}
 catch{return [];}
}
export async function prewarmSpeech({store,workspace,texts,voices,cap=SPEECH_CACHE_CAP,concurrency=SPEECH_PREWARM_CONCURRENCY,priority=[]}:{store:SpeechStore,workspace:any,texts:string[],voices:(SpeechVoice&{synthesise:(text:string)=>Promise<any>})[],cap?:number,concurrency?:number,priority?:string[]}){
 const workspaceId=checkWorkspace(workspaceIdOf(workspace));
 const entries:{key:string,text:string,voice:any,rank:number}[]=[],keys=new Set<string>(),perVoice=new Map<string,number>();
 const ranks=new Map<string,number>();for(const voice of voices)if(!ranks.has(voiceId(voice)))ranks.set(voiceId(voice),ranks.size);
 // Live-call wording that is approved comes first, so the cap never leaves it out; everything else keeps its order.
 const first=new Map<string,number>();(priority||[]).forEach((text,index)=>{for(const segment of speechSegments(String(text||'')))if(!first.has(segment))first.set(segment,index);});
 const approvedTexts=new Set(texts),ordered=[...[...first.keys()].filter(text=>approvedTexts.has(text)),...texts.filter(text=>!first.has(text))];
 for(const text of ordered)for(const voice of voices){const id=voiceId(voice),count=perVoice.get(id)||0;if(count>=cap)continue;const key=speechCacheKey(workspaceId,voice,text);if(!keys.has(key)){keys.add(key);perVoice.set(id,count+1);entries.push({key,text,voice,rank:ranks.get(id)!});}}
 const report={approved:entries.length,synthesised:0,reused:0,removed:0,failed:0};
 if(!entries.length){const existing=await store.list(workspaceId);report.removed=existing.filter(name=>AUDIO.test(name)).length;if(existing.length)await store.remove(workspaceId);return report;}
 const current=[...new Map(voices.map(voice=>[voiceId(voice),{provider:voice.provider,model:voice.model,voice:voice.voice}])).values()];
 const retained=[...new Map((await readVoiceHistory(store,workspaceId)).filter(voice=>!ranks.has(voiceId(voice))).map(voice=>[voiceId(voice),voice])).values()].slice(0,RETAINED_VOICES);
 const kept=new Set<string>();
 for(const voice of retained){let count=0;for(const text of ordered){if(count>=cap)break;const key=speechCacheKey(workspaceId,voice,text);if(!kept.has(key)){kept.add(key);count++;}}}
 await store.write(workspaceId,MANIFEST,Buffer.from(JSON.stringify({version:SPEECH_CACHE_VERSION,keys:[...keys],voices:current,retained})));
 const present=new Set<string>();
 for(const name of await store.list(workspaceId)){const match=AUDIO.exec(name);if(!match)continue;if(keys.has(match[1]))present.add(match[1]);else if(!kept.has(match[1])){await store.remove(workspaceId,name);report.removed++;}}
 const order=(entry:any)=>first.has(entry.text)?[0,entry.rank,first.get(entry.text)!]:[1,0,0];
 const missing=entries.filter(entry=>!present.has(entry.key)).map((entry,index)=>({entry,index,order:order(entry)}))
  .sort((a,b)=>a.order[0]-b.order[0]||a.order[1]-b.order[1]||a.order[2]-b.order[2]||a.index-b.index).map(item=>item.entry);
 report.reused=entries.length-missing.length;
 await pool(missing,concurrency,async entry=>{
  try{
   const result=await entry.voice.synthesise(entry.text);
   const audio=typeof result?.audio==='string'?Buffer.from(result.audio,'base64'):null;
   const format=audioFormat(entry.voice.provider);
   if(!audio?.length||audio.length>MAX_BYTES||(result?.mimeType&&String(result.mimeType).toLowerCase()!==format.mimeType))throw Error('No usable audio.');
   await store.write(workspaceId,entry.key+format.extension,audio);report.synthesised++;
  }catch{report.failed++;}
 });
 if(report.failed)console.error('Speech prewarm: '+report.failed+' segment(s) could not be recorded.');
 return report;
}

// Erasure: remove every recorded clip for a purged tenant.
export async function purgeSpeechCache(workspaceId:string,store:SpeechStore=defaultSpeechStore()){await store.remove(checkWorkspace(String(workspaceId)));}
