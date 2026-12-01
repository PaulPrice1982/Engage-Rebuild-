// Recommendation 5: listening and interruption timings are settings, tuned from real Dev recordings rather than
// fixed defaults. Values come from VOICE_TUNING (JSON, platform-wide) and then workspace.voice_tuning (per business),
// and every value is clamped to safe limits, so a typo can never make the assistant interrupt too eagerly or hang.
export const TUNING_LIMITS:Record<string,[number,number,number]>={
 confirm_ms:[200,800,350],          // how long visitor speech must last before it counts as an interruption
 spelling_wait_ms:[1000,5000,2500], // how long an unfinished spelled email or number waits for the rest
 progress_delay_ms:[800,4000,1500], // how long work must be pending before a holding phrase
 speaker_silence_ms:[500,1500,900], // end-of-speech silence on a phone speaker
 spelling_silence_ms:[800,2500,1400],// end-of-speech silence while a visitor spells on a phone speaker
};
export const EAGERNESS=['auto','low','medium','high'];

const parse=(raw:any)=>{if(raw&&typeof raw==='object')return raw;try{return JSON.parse(String(raw||'{}'))||{};}catch{return {};}};
export function voiceTuning(workspace:any,env:any=process.env){
 const sources=[parse(env?.VOICE_TUNING),parse(workspace?.voice_tuning)];
 const tuning:any={};
 for(const [key,[min,max,fallback]] of Object.entries(TUNING_LIMITS)){
  let value=fallback;for(const source of sources){const n=Number(source?.[key]);if(source?.[key]!==undefined&&Number.isFinite(n))value=n;}
  tuning[key]=Math.round(Math.min(max,Math.max(min,value)));
 }
 let eagerness='';for(const source of sources)if(EAGERNESS.includes(source?.eagerness))eagerness=source.eagerness;
 if(eagerness)tuning.eagerness=eagerness;
 return tuning;
}

// Suggestions from session usage records (AgentUsage rows). Rules are deliberately conservative and labelled as
// suggestions: a person decides, using the listening review as well as these numbers.
const median=(values:number[])=>{if(!values.length)return null;const s=[...values].sort((a,b)=>a-b);return s[Math.floor((s.length-1)/2)];};
export function tuningSuggestions(records:any[],current:any=voiceTuning({},{})){
 const profiles=new Map<string,any[]>();
 for(const record of records||[])if(record?.device_profile){const list=profiles.get(record.device_profile)||[];list.push(record);profiles.set(record.device_profile,list);}
 return [...profiles.entries()].map(([profile,rows])=>{
  const detections=rows.flatMap(r=>Array.isArray(r.barge_in_detection_ms)?r.barge_in_detection_ms:[]).filter((v:any)=>Number.isFinite(v));
  const backchannels=rows.reduce((sum,r)=>sum+(Number(r.backchannels_ignored)||0),0)/rows.length;
  const onset=rows.map(r=>r.voice_timing?.useful_p50_ms).filter((v:any)=>Number.isFinite(v));
  const suggestions:string[]=[];
  if(rows.length<20)suggestions.push('Too few sessions ('+rows.length+') to change settings; record at least 20.');
  else{
   if(backchannels<0.2&&detections.length)suggestions.push('Few backchannels were heard: try confirm_ms '+Math.max(250,current.confirm_ms-50)+' so interruptions stop sooner.');
   if(backchannels>1)suggestions.push('Visitors often say "mm-hm" while the assistant speaks: keep confirm_ms at '+current.confirm_ms+' or raise it to '+Math.min(500,current.confirm_ms+50)+'.');
   if((median(onset)??0)>2500)suggestions.push('Median time to useful audio is over 2.5 s: speed, not listening, is the main gap for this profile.');
  }
  return {profile,sessions:rows.length,median_detection_ms:median(detections),backchannels_per_session:Math.round(backchannels*100)/100,median_useful_onset_ms:median(onset),suggestions};
 });
}
