// Public standard API rates in USD. See docs/DATA_RETENTION_AND_TELEMETRY.md.
const models={
 'openai/gpt-4.1-mini':[0.4,0.1,1.6],
 'openai/gpt-4.1':[2,0.5,8],
 'anthropic/claude-sonnet-5-5':[2,0.1,10],
 'anthropic/claude-opus-5-5':[4,0.2,20],
};
const speechRates={
 'elevenlabs/eleven_flash_v2_5':50,'elevenlabs/eleven_turbo_v2_5':50,
 'elevenlabs/eleven_multilingual_v2':100,'elevenlabs/eleven_v3':100,
 'openai/tts-1':15,'openai/tts-1-hd':30,
};
const measured=value=>Number.isFinite(value)&&value>=0;

export function usageChannel(row){
 if(row.operation==='model')return row.channel==='voice'||row.channel==='text'?row.channel:'unclassified';
 // v0.7: the ChatGPT Live call record (live_voice_session) is voice, including older rows written without a channel.
 return ['live_session','natural_session','live_voice_session','speech','speech_recognition'].includes(row.operation)||row.channel==='voice'?'voice':'unclassified';
}

export function usageCostUsd(row){
 const key=row.provider+'/'+String(row.model||'').replace(/-\d{4}-\d{2}-\d{2}$/,'');
 if(row.operation==='model'){
  const {input_tokens:input,output_tokens:output,cached_tokens:cached=0}=row;
  if(!row.tokens_reported||![input,output,cached].every(measured)||cached>input)return null;
  const tier=key==='anthropic/claude-haiku-5-5'?(input>100000?[0.5,0.05,2.5]:[0.1,0.01,0.5]):null;
  const rates=tier||models[key];
  // The Engage answer requests do not set a cache-write duration. Avoid pricing
  // a cache write from a legacy row without the provider's cache breakdown.
  if(!rates||row.cache_write_tokens>0||row.provider==='anthropic'&&row.cache_write_tokens==null)return null;
  return ((input-cached)*rates[0]+cached*rates[1]+output*rates[2])/1e6;
 }
 if(row.operation==='speech'&&Object.hasOwn(speechRates,key)&&measured(row.characters_submitted)){
  return row.characters_submitted*speechRates[key]/1e6;
 }
 if(row.operation==='speech_recognition'&&measured(row.duration_seconds)){
  if(key==='elevenlabs/scribe_v2')return row.duration_seconds*0.22/3600;
  if(key==='openai/whisper-1')return row.duration_seconds*0.006/60;
 }
 if(row.operation==='live_session'&&key==='openai/gpt-live-1'&&
   [row.active_seconds,row.paused_seconds,row.duration_seconds].every(measured)&&
   Math.abs(row.active_seconds+row.paused_seconds-row.duration_seconds)<=0.01){
  return (row.active_seconds*0.05+row.paused_seconds*0.02)/60;
 }
 return null;
}

const fxUrl='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
let latest={gbpPerUsd:0.83504/1.0957,date:'2026-11-27'};
let nextRefresh=0;
let pending;
export async function usageExchangeRate(){
 if(pending)return pending;
 if(Date.now()<nextRefresh||process.env.ENGAGE_LOCAL_TEST==='true')return latest;
 pending=(async()=>{
  try{
   const response=await fetch(fxUrl,{signal:AbortSignal.timeout(1500)});
   if(!response.ok)return latest;
   const xml=await response.text();
   const date=xml.match(/time=['"](\d{4}-\d{2}-\d{2})['"]/)?.[1];
   const usd=Number(xml.match(/currency=['"]USD['"]\s+rate=['"]([\d.]+)['"]/)?.[1]);
   const gbp=Number(xml.match(/currency=['"]GBP['"]\s+rate=['"]([\d.]+)['"]/)?.[1]);
   if(date&&date>=latest.date&&Number.isFinite(usd)&&usd>0&&Number.isFinite(gbp)&&gbp>0){
    latest={gbpPerUsd:gbp/usd,date};
   }
   return latest;
  }catch{return latest;}
  finally{nextRefresh=Date.now()+3600000;pending=null;}
 })();
 return pending;
}
