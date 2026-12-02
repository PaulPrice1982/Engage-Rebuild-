// Recommendation 5: listening and interruption timings are settings, tuned from real Dev recordings rather than
// fixed defaults. Values come from VOICE_TUNING (JSON, platform-wide) and then workspace.voice_tuning (per business),
// and every value is clamped to safe limits, so a typo can never make the assistant interrupt too eagerly or hang.
export const TUNING_LIMITS:Record<string,[number,number,number]>={
 confirm_ms:[200,800,350],          // how long visitor speech must last before it counts as an interruption
 spelling_wait_ms:[1000,5000,2500], // how long an unfinished spelled email or number waits for the rest
 progress_delay_ms:[800,4000,800],  // how long work must be pending before a holding phrase (v0.9: as early as allowed)
 speaker_silence_ms:[500,1500,900], // end-of-speech silence on a phone speaker
 spelling_silence_ms:[800,2500,1400],// end-of-speech silence while a visitor spells an email or phone number (every device since v0.13)
};
export const EAGERNESS=['auto','low','medium','high'];

// Next 3: timings per kind of audio device. The browser detects the class (src/lib/turnTaking.js) and sends only the
// class name, never a device label or id. 'default' means the class could not be told, and uses the global values.
export const DEVICE_CLASSES=['default','mobile','desktop','wired_headset','bluetooth_headset','speakerphone'] as const;
export const isDeviceClass=(value:any)=>typeof value==='string'&&(DEVICE_CLASSES as readonly string[]).includes(value);
// Starting values only, chosen from how each kind of device behaves. They have NOT been confirmed on real devices:
// record about 20 turns per class on Dev and run scripts/voice-tuning-report.mjs before relying on them.
// - mobile: the phone's own echo cancelling is good but the loudspeaker is close to the microphone, and mobile
//   networks deliver transcripts in bursts, so interruptions confirm a little later and spelling waits longer.
// - desktop: built-in laptop microphone and speakers; the global values were set on this kind of device.
// - wired_headset: no echo path and no codec delay, so a genuine interruption can be trusted sooner.
// - bluetooth_headset: the hands-free codec adds roughly 150 to 300 ms each way and narrows the audio, so spelled
//   letters are misheard more often and arrive later; the holding phrase starts sooner because the visitor hears
//   everything late.
// - speakerphone: the assistant's own voice can come back through the microphone, so speech must last longer before
//   it counts as an interruption, and the end of speech needs more silence.
export const CLASS_DEFAULTS:Record<string,Record<string,number>>={
 default:{},
 mobile:{confirm_ms:400,spelling_wait_ms:2800},
 desktop:{},
 wired_headset:{confirm_ms:300},
 bluetooth_headset:{spelling_wait_ms:3000,progress_delay_ms:1300},
 speakerphone:{confirm_ms:450,spelling_wait_ms:2800,speaker_silence_ms:1000,spelling_silence_ms:1500},
};

const parse=(raw:any)=>{if(raw&&typeof raw==='object')return raw;try{return JSON.parse(String(raw||'{}'))||{};}catch{return {};}};
// The per-class section of a settings source: {"classes":{"speakerphone":{"confirm_ms":500}}}.
const classSection=(source:any,deviceClass:string)=>{const value=source?.classes?.[deviceClass];return value&&typeof value==='object'?value:{};};

// Precedence, lowest first: global defaults, class defaults, VOICE_TUNING flat values, VOICE_TUNING per class,
// workspace.voice_tuning flat values, workspace.voice_tuning per class. Without a device class the result is exactly
// the flat behaviour from before.
export function voiceTuning(workspace:any,env:any=process.env,deviceClass?:string){
 const envSource=parse(env?.VOICE_TUNING),workspaceSource=parse(workspace?.voice_tuning);
 const cls=isDeviceClass(deviceClass)&&deviceClass!=='default'?deviceClass as string:'';
 const sources=cls?[CLASS_DEFAULTS[cls],envSource,classSection(envSource,cls),workspaceSource,classSection(workspaceSource,cls)]:[envSource,workspaceSource];
 const tuning:any={};
 for(const [key,[min,max,fallback]] of Object.entries(TUNING_LIMITS)){
  let value=fallback;for(const source of sources){const n=Number(source?.[key]);if(source?.[key]!==undefined&&Number.isFinite(n))value=n;}
  tuning[key]=Math.round(Math.min(max,Math.max(min,value)));
 }
 let eagerness='';for(const source of sources)if(EAGERNESS.includes((source as any)?.eagerness))eagerness=(source as any).eagerness;
 if(eagerness)tuning.eagerness=eagerness;
 return tuning;
}

// Suggestions from session usage records (AgentUsage rows), grouped by device class (or, for older records, the
// device profile). Rules are deliberately conservative and labelled as suggestions: a person decides, using the
// listening review as well as these numbers. Every rule needs a minimum sample and says "not enough data" otherwise.
export const MIN_TURNS=20,MIN_SESSIONS=20,MIN_SPELLINGS=5,MIN_DETECTIONS=10;
export const PREMATURE_RATE=0.1,SPLIT_RATE=0.1;
const median=(values:number[])=>{if(!values.length)return null;const s=[...values].sort((a,b)=>a-b);return s[Math.floor((s.length-1)/2)];};
const p90=(values:number[])=>{if(!values.length)return null;const s=[...values].sort((a,b)=>a-b);return s[Math.min(s.length-1,Math.ceil(0.9*s.length)-1)];};
const count=(rows:any[],key:string)=>rows.reduce((sum,r)=>sum+(Number(r?.[key])||Number(r?.voice_timing?.[key])||0),0);
const clampTo=(key:string,value:number)=>{const [min,max]=TUNING_LIMITS[key];return Math.round(Math.min(max,Math.max(min,value)));};
const rate=(n:number,d:number)=>d?Math.round(n/d*1000)/1000:null;
export const recordClass=(record:any)=>record?.device_class||record?.voice_timing?.device_class||record?.device_profile||'';

// current: a flat tuning object for every class, or a function from class to tuning. By default each class uses its
// own defaults, so suggestions are relative to the values that class actually runs with.
export function tuningSuggestions(records:any[],current:any=(cls:string)=>voiceTuning({},{},cls)){
 const tuningFor=typeof current==='function'?current:()=>current;
 const groups=new Map<string,any[]>();
 for(const record of records||[]){const cls=recordClass(record);if(!cls)continue;const list=groups.get(cls)||[];list.push(record);groups.set(cls,list);}
 return [...groups.entries()].map(([cls,rows])=>{
  const tuning=tuningFor(cls)||voiceTuning({},{});
  const serverVad=cls==='speakerphone'||cls==='mobile';
  const detections=rows.flatMap(r=>Array.isArray(r.barge_in_detection_ms)?r.barge_in_detection_ms:[]).filter((v:any)=>Number.isFinite(v));
  const backchannels=rows.reduce((sum,r)=>sum+(Number(r.backchannels_ignored)||0),0)/rows.length;
  const onset=rows.map(r=>r.voice_timing?.useful_p50_ms).filter((v:any)=>Number.isFinite(v));
  const turns=rows.reduce((sum,r)=>sum+(Number(r.voice_timing?.turns)||0),0);
  const premature=count(rows,'premature_replies');
  const spellingWaits=count(rows,'spelling_waits'),splits=count(rows,'spelling_splits'),excessive=count(rows,'spelling_timeouts')-splits;
  const enough=rows.length>=MIN_SESSIONS||turns>=MIN_TURNS;
  const suggestions:string[]=[],changes:Record<string,number|string>={};
  if(!enough)suggestions.push('Not enough data. Too few sessions ('+rows.length+') and recorded turns ('+turns+') to change settings; record at least '+MIN_TURNS+' turns on this device class.');
  else{
   if(backchannels<0.2&&detections.length)suggestions.push('Few backchannels were heard: try confirm_ms '+Math.max(250,tuning.confirm_ms-50)+' so interruptions stop sooner.');
   if(backchannels>1)suggestions.push('Visitors often say "mm-hm" while the assistant speaks: keep confirm_ms at '+tuning.confirm_ms+' or raise it to '+Math.min(500,tuning.confirm_ms+50)+'.');
   if((median(onset)??0)>2500)suggestions.push('Median time to useful audio is over 2.5 s: speed, not listening, is the main gap for this profile.');
   // Premature replies: the visitor carried on talking soon after the reply started, so the end of speech was
   // called too early.
   if(turns<MIN_TURNS)suggestions.push('Premature replies: not enough data ('+turns+' turns; '+MIN_TURNS+' needed).');
   else if(premature/turns>PREMATURE_RATE){
    if(serverVad){changes.speaker_silence_ms=clampTo('speaker_silence_ms',tuning.speaker_silence_ms+150);suggestions.push('The visitor kept talking after '+premature+' of '+turns+' replies started: try speaker_silence_ms '+changes.speaker_silence_ms+'.');}
    else{changes.eagerness='low';suggestions.push('The visitor kept talking after '+premature+' of '+turns+' replies started: try eagerness "low" so the assistant waits for the end of the thought.');}
   }
   // Barge-in detection delay: speech start to the decision that it is a genuine interruption.
   const detection=median(detections);
   if(detections.length<MIN_DETECTIONS)suggestions.push('Barge-in detection: not enough data ('+detections.length+' interruptions; '+MIN_DETECTIONS+' needed).');
   else if(detection!==null&&detection>tuning.confirm_ms+250&&backchannels<=1){changes.confirm_ms=clampTo('confirm_ms',tuning.confirm_ms-50);suggestions.push('Interruptions take a median '+detection+' ms to stop the assistant: try confirm_ms '+changes.confirm_ms+'.');}
   // Spelled email and phone waits: a split means the wait ended before the visitor finished; an excessive wait
   // means the wait ran out with nothing more said, so the visitor waited for nothing.
   if(spellingWaits<MIN_SPELLINGS)suggestions.push('Spelled details: not enough data ('+spellingWaits+' spelling waits; '+MIN_SPELLINGS+' needed).');
   else if(splits/spellingWaits>SPLIT_RATE){changes.spelling_wait_ms=clampTo('spelling_wait_ms',tuning.spelling_wait_ms+500);if(serverVad)changes.spelling_silence_ms=clampTo('spelling_silence_ms',tuning.spelling_silence_ms+200);suggestions.push(splits+' of '+spellingWaits+' spelled details were split in two: try spelling_wait_ms '+changes.spelling_wait_ms+(serverVad?' and spelling_silence_ms '+changes.spelling_silence_ms:'')+'.');}
   else if(splits===0&&excessive/spellingWaits>0.5){changes.spelling_wait_ms=clampTo('spelling_wait_ms',tuning.spelling_wait_ms-250);suggestions.push(excessive+' of '+spellingWaits+' spelling waits ran out with nothing more said: try spelling_wait_ms '+changes.spelling_wait_ms+'.');}
  }
  return {profile:cls,device_class:cls,sessions:rows.length,turns,median_detection_ms:median(detections),p90_detection_ms:p90(detections),detections:detections.length,backchannels_per_session:Math.round(backchannels*100)/100,median_useful_onset_ms:median(onset),
   premature_replies:premature,premature_rate:rate(premature,turns),spelling_waits:spellingWaits,spelling_splits:splits,excessive_waits:Math.max(0,excessive),enough,suggestions,changes};
 });
}
// The suggested changes as a VOICE_TUNING or workspace.voice_tuning value, in the per-class format.
export function suggestedOverrides(rows:any[]){
 const classes:Record<string,any>={};
 for(const row of rows||[])if(isDeviceClass(row?.device_class)&&row.device_class!=='default'&&row.changes&&Object.keys(row.changes).length)classes[row.device_class]={...row.changes};
 return Object.keys(classes).length?{classes}:null;
}
