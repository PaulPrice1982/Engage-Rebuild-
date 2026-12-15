// Build six speed (2026.12.15): pre-recorded clips a Live voice call plays in the visitor's browser without a model
// round, so the visitor hears something within 1 s of finishing speaking.
//  - Holding lines: the short lines of the spoken holding rotation (holding-lines.mjs), sent to the browser once per call
//    and played when the server cues one (live-brain-voice.ts localHolding).
//  - Instant replies: the business's approved instant replies, played word for word (live-brain-voice.ts localInstant).
// Every clip is read from this workspace's own speech cache (speech-cache.ts: STORAGE_PATH/speech-cache/<workspaceId>/,
// named by a one-way hash of workspace, voice and text, removed when the tenant is purged). Only approved or
// platform-fixed wording is ever recorded there; no visitor data. Nothing is synthesised while a call is starting: a
// clip that is not recorded yet is simply not used, and the call falls back to the model-spoken line, as before.
// The voice is the call's own voice name (realtimeVoiceFor) through gpt-4o-mini-tts with the same speaking
// instructions as every other exact-wording clip (speech-prewarm.ts SPEECH_INSTRUCTIONS).
import {speechCacheKey,speechVoice,audioFormat,defaultSpeechStore,type SpeechStore} from './speech-cache.ts';
import {speechSegments} from './speech-segments.ts';
import {localHoldingLines} from './holding-lines.mjs';
export {localHoldingLines};
// At most 12 holding clips per call (about 15 to 25 KB each), lines of five words or fewer (holding-lines.mjs). The
// rotation (nextHoldingLine) runs over these lines: none is repeated until all have been used.
// Approved instant replies kept in memory per call: at most this many, and at most 4 MB of audio in all.
export const LOCAL_INSTANT_MAX=40;
const LOCAL_BYTES_MAX=4*1024*1024;

export type Clip={text:string,audio:string,mimeType:string};
const workspaceIdOf=(workspace:any)=>String(workspace?.id||'');

// The recorded audio of every segment of `text` in this workspace's call voice, or null when any segment is missing.
export async function recordedSpeech(store:SpeechStore,workspace:any,text:string):Promise<Clip[]|null>{
 const voice=speechVoice(workspace,{realtime:true}),workspaceId=workspaceIdOf(workspace);
 if(!voice||!workspaceId)return null;
 const segments=speechSegments(String(text||''));if(!segments.length)return null;
 const format=audioFormat(voice.provider),out:Clip[]=[];
 for(const segment of segments){
  let bytes:Buffer|null=null;try{bytes=await store.read(workspaceId,speechCacheKey(workspaceId,voice,segment)+format.extension);}catch{bytes=null;}
  if(!bytes?.length)return null;
  out.push({text:segment,audio:bytes.toString('base64'),mimeType:format.mimeType});
 }
 return out;
}

// One call's clips. holding(): the holding lines that are recorded, in rotation order, with their audio. instant(said):
// the clips for an approved instant reply, from memory (no I/O on the turn), or null. refresh(answers): reload the
// instant replies after the approved set changes during the call.
export function createLocalClips(workspace:any,{store=defaultSpeechStore(),enabled=process.env.LIVE_VOICE_LOCAL_CLIPS!=='off'}:{store?:SpeechStore,enabled?:boolean}={}){
 const instantClips=new Map<string,Clip[]>();
 let holdingClips:Clip[]=[];
 const holdingReady:Promise<Clip[]>=enabled?Promise.all(localHoldingLines().map(line=>recordedSpeech(store,workspace,line).then(clips=>clips?.length===1?clips[0]:null).catch(()=>null)))
  .then(list=>{holdingClips=list.filter((clip):clip is Clip=>!!clip);return holdingClips;}).catch(()=>[]):Promise.resolve([]);
 let refreshing:Promise<void>=Promise.resolve();
 const refresh=(answers:string[])=>{if(!enabled)return refreshing;
  refreshing=(async()=>{const next=new Map<string,Clip[]>();let bytes=0;
   for(const answer of [...new Set((answers||[]).map(a=>String(a||'').trim()).filter(Boolean))].slice(0,LOCAL_INSTANT_MAX)){
    const clips=await recordedSpeech(store,workspace,answer).catch(()=>null);if(!clips)continue;
    const size=clips.reduce((total,clip)=>total+clip.audio.length,0);if(bytes+size>LOCAL_BYTES_MAX)break;bytes+=size;next.set(answer,clips);}
   instantClips.clear();for(const [k,v] of next)instantClips.set(k,v);})().catch(()=>{});
  return refreshing;};
 return {
  holdingReady,
  holding:()=>holdingClips,
  lines:()=>holdingClips.map(clip=>clip.text),
  // An approved reply said exactly as recorded. A reply followed by the question the last reply asked is not played from
  // clips (the question is not an instant reply), so it is forced through Live as before.
  instant:(said:string):Clip[]|null=>instantClips.get(String(said||'').trim())||null,
  refresh,
  get ready(){return refreshing;},
 };
}
