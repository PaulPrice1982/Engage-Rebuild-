// Recommendation 1: refresh a workspace's pre-recorded approved wording after the business publishes. Runs in the
// background, never blocks the publishing request, and logs failures without any content.
import {dbContext,atomic} from '../runtime/store.ts';
import {activeConfig,list} from './bd.ts';
import {readAssistantBehaviour,assistantOpening} from './assistant-behaviour.mjs';
import {approvedWorkspaceSources,workspaceKnowledgeChunks} from './knowledge-review.ts';
import {callbackSnapshot} from './callback-config.ts';
import {teamHandover,handoverFields} from './team-handover.ts';
import {tenantCapability,providerReady} from './capabilities.ts';
import {elevenLabsEnabled,elevenSpeech,recordElevenUsage} from './elevenlabs.ts';
import {openAIRequest} from './voice.ts';
import {recordSpeechUsage} from './usage.ts';
import {approvedSpeech,liveCallSpeech,prewarmSpeech,speechVoice,defaultSpeechStore,SPEECH_CACHE_CAP,type SpeechStore} from './speech-cache.ts';
import {realtimeRenderer,checkedRender,audioTranscriber,nativeRenderable,NATIVE_CLAIMS_CAPABILITY} from './native-claims.ts';
import {liveEngineEnabled} from './live-switch.ts';
import {defaultAnswerStore,evidenceFingerprint,invalidateAnswerCache,listAnswers,recentQuestionCounts,spokenAnswers} from './answer-cache.ts';

// Must match the instructions server/runtime/live-voice.ts sends with gpt-4o-mini-tts, or cached audio would differ
// from live audio. tests/server/speech-cache.test.ts checks they stay the same.
export const SPEECH_INSTRUCTIONS='Speak English with a natural, neutral British (UK) accent, not an American accent. Keep the UK accent consistent. Speak warmly and conversationally. Use full weekday and month names; preserve names, email addresses, web addresses, reference codes and exact values. Read only the supplied words and preserve all conditions and facts. This is an AI assistant.';

// The exact-wording voices this workspace's live voice can use, with a synthesiser for each.
export function prewarmVoices(service:any,workspace:any,{env=process.env}:{env?:any}={}){
 if(workspace?.voice_enabled!==true)return [];
 const apiKey=env.OPENAI_API_KEY,voices:any[]=[];
 const openai=(voice:any)=>({...voice,synthesise:async(text:string)=>{
  const response=await openAIRequest('speech',apiKey,{model:voice.model,voice:voice.voice,input:text,response_format:'mp3',...(voice.model==='gpt-4o-mini-tts'?{instructions:SPEECH_INSTRUCTIONS}:{})},true,AbortSignal.timeout(20_000));
  const bytes=Buffer.from(await response.arrayBuffer());
  await recordSpeechUsage(service,workspace,'openai',voice.model,'speech',{characters_submitted:Array.from(text).length});
  return {audio:bytes.toString('base64'),mimeType:'audio/mpeg'};
 }});
 if(workspace.voice_provider==='elevenlabs'){
  const voice=speechVoice(workspace,{eleven:true});
  if(voice&&elevenLabsEnabled()&&providerReady('elevenlabs',env))voices.push({...voice,synthesise:async(text:string)=>{const result=await elevenSpeech(text,workspace);await recordElevenUsage(service,workspace,voice.model,text.length);return result;}});
 }else if(apiKey){const voice=speechVoice(workspace);if(voice)voices.push(openai(voice));}
 if(apiKey&&tenantCapability(workspace,'native_voice_v1',env)){
  // Next build, change 1: with native_claims_v1 approved wording is recorded by the live model in the conversation's
  // own voice. Every recording is checked against the approved words, by the model's transcript and by an independent
  // transcription of the audio, before it is stored; a recording that fails is not stored and plays live instead.
  if(tenantCapability(workspace,NATIVE_CLAIMS_CAPABILITY,env)){
   const voice=speechVoice(workspace,{realtime:true,nativeClaims:true})!;
   const transcribe=audioTranscriber({apiKey,request:openAIRequest,onUsage:(seconds:number)=>void recordSpeechUsage(service,workspace,'openai','gpt-4o-mini-transcribe','speech_recognition',{duration_seconds:Math.round(seconds),duration_reported:true}).catch(()=>{})});
   voices.push({...voice,synthesise:async(text:string)=>{
    if(!nativeRenderable(text))throw Error('Not renderable.');
    const {default:WebSocket}=await import('ws');
    const renderer=realtimeRenderer({apiKey,voice:voice.voice,model:voice.model,Socket:WebSocket,timeoutMs:20_000});
    try{
     const checked=await checkedRender(text,{render:async(value:string)=>{const result=await renderer.render(value);await recordSpeechUsage(service,workspace,'openai',voice.model,'speech',{characters_submitted:Array.from(value).length});return result;},transcribe,verify:'audio'});
     if(!checked)throw Error('Rendered audio did not match the approved words.');
     return checked;
    }finally{renderer.close();}
   }});
  }else voices.push(openai(speechVoice(workspace,{realtime:true})!));
 }
 // Build six speed (2026.12.15): Live voice calls play pre-recorded holding lines and instant replies in the call's own
 // voice name (local-voice-clips.ts), so that voice is recorded too whenever ChatGPT Live voice is on.
 const live=apiKey&&liveEngineEnabled(env)?speechVoice(workspace,{realtime:true}):null;
 if(live&&!voices.some(v=>v.provider===live.provider&&v.model===live.model&&v.voice===live.voice))voices.push(openai(live));
 // 2026.12.16 voice speed: the voice a Live call plays its recordings in is listed first, so prewarmSpeech records its
 // holding lines and instant replies before anything else after the voice changes.
 if(live){const index=voices.findIndex(v=>v.provider===live.provider&&v.model===live.model&&v.voice===live.voice);if(index>0)voices.unshift(...voices.splice(index,1));}
 return voices;
}

// Fast first words: the spoken wording of the workspace's top 20 cached voice answers, ranked by how often visitors
// asked them over recent conversations still within retention. Only counts are used, keyed by the hashed normalised
// question; questions with digits or an @ are never counted. Answers whose evidence has changed are left out.
export async function cachedAnswerSpeech(service:any,workspace:any,{sources,published,store=defaultAnswerStore(),now=Date.now()}:{sources:any[],published:any,store?:any,now?:number}){
 const entries=await listAnswers(store,workspace.id,{now});
 if(!entries.some(entry=>entry.channel==='voice'))return [];
 return spokenAnswers(entries,await recentQuestionCounts(service,workspace,{now}),{evidence:evidenceFingerprint(sources,published)});
}

// Everything approvedSpeech needs, read from the published configuration and approved knowledge.
export async function approvedSpeechInputs(service:any,workspace:any,{callback=callbackSnapshot,answerStore=defaultAnswerStore()}:{callback?:(id:string)=>Promise<any>,answerStore?:any}={}){
 const behaviour=await readAssistantBehaviour(service,workspace).catch(()=>null);
 const config=await activeConfig(service,workspace.id).catch(()=>null);
 const published=list(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:'published'},'-version',1))[0]||null;
 const sources=await approvedWorkspaceSources(service,workspace.id);
 const chunks=await workspaceKnowledgeChunks(service,workspace.id,sources);
 let form:any=await callback(workspace.id).catch(()=>null);
 if(form&&config){const team=teamHandover(config.meta?.team_handover);form={...form,team_handover:team,fields:[...(form.fields||[]),...handoverFields(team).filter((field:any)=>!(form.fields||[]).some((existing:any)=>existing.key===field.key))]};}
 const answers=await cachedAnswerSpeech(service,workspace,{sources,published,store:answerStore}).catch(()=>[]);
 return {opening:behaviour?assistantOpening(behaviour):'',callback:form,questions:config?.questions||[],web:published?.conversation_web||null,sources,chunks,answers};
}

export async function prewarmWorkspaceSpeech(service:any,workspace:any,{store=defaultSpeechStore(),voices=prewarmVoices(service,workspace),load=(()=>approvedSpeechInputs(service,workspace)) as ()=>Promise<any>,cap=SPEECH_CACHE_CAP}:{store?:SpeechStore,voices?:any[],load?:()=>Promise<any>,cap?:number}={}){
 // Without a usable voice nothing can be recorded; any earlier recordings are no longer used.
 const inputs=voices.length?await load():null;
 const texts=inputs?approvedSpeech(workspace,inputs):[];
 return prewarmSpeech({store,workspace,texts,voices,cap,priority:inputs?liveCallSpeech(workspace,inputs):[]});
}

// Fire and forget after a publish. Outside the request's transaction; the read waits for the request's workspace
// lock, so it sees the committed publication, and synthesis happens after the lock is released. A publish (knowledge,
// BD setup or Conversation Web) also clears the workspace's cached answers; a refresh after a newly cached answer
// (invalidate false) does not.
export function schedulePrewarm(service:any,workspace:any,{invalidate=true}:{invalidate?:boolean}={}){
 if(invalidate&&workspace?.id){invalidateAnswerCache(workspace);scheduleAnswerWarm(service,workspace);}
 if(process.env.SPEECH_CACHE==='off'||!workspace?.id)return;
 const voices=prewarmVoices(service,workspace);
 const run=async()=>{
  try{
   const inputs=voices.length?await atomic(workspace.id,()=>approvedSpeechInputs(service,workspace)):null;
   await prewarmWorkspaceSpeech(service,workspace,{voices,load:async()=>inputs});
  }catch{console.error('Speech prewarm failed.');}
 };
 // Without a voice only earlier recordings are cleared, which needs no database access.
 const timer=setTimeout(()=>{try{if(voices.length)void dbContext.run(undefined,run);else void run();}catch{console.error('Speech prewarm failed.');}},0);
 timer.unref?.();
}

// Fast first words: after a voice answer is cached, refresh the workspace's recordings so its most-asked answers are
// pre-recorded. At most once per ANSWER_PREWARM_INTERVAL_MS per workspace; later requests within the interval are
// folded into one run at its end. Only workspaces with voice switched on are refreshed.
export const ANSWER_PREWARM_INTERVAL_MS=10*60*1000;
const answerPrewarms=new Map<string,{next:number,timer:ReturnType<typeof setTimeout>|null}>();
export function scheduleAnswerPrewarm(service:any,workspace:any,{now=Date.now(),run=(()=>schedulePrewarm(service,workspace,{invalidate:false})) as ()=>void}:{now?:number,run?:()=>void}={}){
 if(workspace?.voice_enabled!==true||!workspace?.id||process.env.SPEECH_CACHE==='off')return 'skipped';
 const state=answerPrewarms.get(workspace.id);
 if(!state||now>=state.next){if(state?.timer)clearTimeout(state.timer);answerPrewarms.set(workspace.id,{next:now+ANSWER_PREWARM_INTERVAL_MS,timer:null});run();return 'now';}
 if(state.timer)return 'pending';
 state.timer=setTimeout(()=>{answerPrewarms.set(workspace.id,{next:Date.now()+ANSWER_PREWARM_INTERVAL_MS,timer:null});run();},Math.max(0,state.next-now));
 state.timer.unref?.();
 return 'later';
}

// Lag fix: after a publish or knowledge change clears the kept answers, answer the likely questions again in the
// background (server/shared/answer-warm.ts). Runs only in the API process, where the answer cache is configured.
// Loaded lazily so the publishing handlers stay light.
export function scheduleAnswerWarm(service:any,workspace:any){
 if(!workspace?.id)return;
 void import('./answer-warm.ts').then(warm=>warm.scheduleWarm(workspace,async()=>{
  const {answerCacheOptions}=await import('./answer-cache.ts');
  const options:any=answerCacheOptions();
  if(!options.answerCache)return;
  const handler=(await import('../functions/chatWithAgent/entry.ts')).default;
  await dbContext.run(undefined,async()=>{
   const fresh=await service.entities.Workspace.get(workspace.id).catch(()=>null);
   const origin=warm.warmOrigin(fresh);
   if(!fresh?.embed_key||!origin)return;
   // Questions the business removed on the Instant replies page are never pre-answered.
   const {removedQuestion}=await import('./instant-replies.ts');
   // RC2.1 speed: the evidence is read first, then the list, and the list is handed to the instant matcher straight away.
   const evidence=await import('./answer-cache.ts').then(cache=>cache.readEvidence(service,fresh.id)).catch(()=>null);
   const all=await warm.collectWarmQuestions(service,fresh);
   if(evidence)await import('./instant-match.ts').then(match=>match.primeWarmCandidates(fresh.id,evidence.fingerprint,all)).catch(()=>{});
   const questions=all.filter(question=>!removedQuestion(fresh,question));
   const base=process.env.PUBLIC_ORIGIN||'http://localhost';
   const report=await warm.warmAnswers({questions,channels:fresh.voice_enabled===true?['text','voice']:['text'],ask:async(question,channel)=>{
    const response=await handler(new Request(base+'/api/functions/chatWithAgent',{method:'POST',headers:{'content-type':'application/json'},
     body:JSON.stringify({key:fresh.embed_key,hostOrigin:origin,message:question,inputMode:channel})}),{...options,warm:true});
    return response.json();
   },concurrency:4});
   if(report.failed)console.error('Answer warm-up: '+report.failed+' question(s) could not be answered.');
  });
 })).catch(()=>console.error('Answer warm-up failed.'));
}
