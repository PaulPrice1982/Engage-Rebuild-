// Estimated provider cost of one usage record, in USD. v0.7 cost (spec v3.2 B1): the rates are no longer hard-coded
// here. They come from the staff-maintained rate table (server/shared/provider-rates.ts, ProviderRate entity), at
// the rate valid on the day the usage was recorded. A null result means the record cannot be priced (no rate, a rate
// marked as needing one, or measurements missing); callers show it as Unpriced, never as zero.
// See docs/DATA_RETENTION_AND_TELEMETRY.md.
import {currentRateTable,rateFor,rateUsd,modelKey,type RateTable,type RateUnit} from './provider-rates.ts';
const measured=value=>Number.isFinite(value)&&value>=0;
const SESSIONS=['live_session','natural_session','live_voice_session'];

export function usageChannel(row){
 if(row.operation==='model')return row.channel==='voice'||row.channel==='text'?row.channel:'unclassified';
  // v0.7: live_voice_session (the live brain path, the ChatGPT Live call record) is voice, including older rows written
  // without a channel; before v0.7 it fell into Unclassified.
 return ['live_session','natural_session','live_voice_session','speech','speech_recognition'].includes(row.operation)||row.channel==='voice'?'voice':'unclassified';
}

const usageDay=row=>{const value=Date.parse(row?.created_date);return (Number.isFinite(value)?new Date(value):new Date()).toISOString().slice(0,10);};
export function usageCostUsd(row,table:RateTable=currentRateTable()){
 const provider=String(row.provider||''),model=modelKey(row.model),day=usageDay(row);
 const rate=(unit:RateUnit,input=0)=>rateUsd(rateFor(table,provider,model,unit,day,input));
 if(row.operation==='model'){
  const {input_tokens:input,output_tokens:output,cached_tokens:cached=0}=row;
  if(!row.tokens_reported||![input,output,cached].every(measured)||cached>input)return null;
  // The Engage answer requests do not set a cache-write duration. Avoid pricing
  // a cache write from a legacy row without the provider's cache breakdown.
  if(row.cache_write_tokens>0||row.provider==='anthropic'&&row.cache_write_tokens==null)return null;
  const inputRate=rate('input_token',input),outputRate=rate('output_token',input),cachedRate=cached>0?rate('cached_input_token',input):0;
  if(inputRate===null||outputRate===null||cachedRate===null)return null;
  let cost=((input-cached)*inputRate+cached*cachedRate+output*outputRate)/1e6;
  for(const [field,unit] of [['audio_input_tokens','audio_input_token'],['audio_output_tokens','audio_output_token']] as const){
   if(row[field]===undefined||row[field]===null||row[field]===0)continue;
   const audioRate=rate(unit,input);if(!measured(row[field])||audioRate===null)return null;cost+=row[field]*audioRate/1e6;
  }
  return cost;
 }
 if(row.operation==='speech'){
  const perChar=rate('character');
  return perChar!==null&&measured(row.characters_submitted)?row.characters_submitted*perChar/1e6:null;
 }
 if(row.operation==='speech_recognition'){
  const perMinute=rate('minute');
  return perMinute!==null&&measured(row.duration_seconds)?row.duration_seconds*perMinute/60:null;
 }
 if(SESSIONS.includes(row.operation)){
  const perMinute=rate('minute'),pausedRow=rateFor(table,provider,model,'paused_minute',day);
  if(perMinute===null)return null;
  // A model with a paused rate (gpt-live-1) needs the provider's active and paused breakdown, which must add up.
  if(pausedRow){
   const paused=rateUsd(pausedRow);
   if(paused===null||![row.active_seconds,row.paused_seconds,row.duration_seconds].every(measured)||Math.abs(row.active_seconds+row.paused_seconds-row.duration_seconds)>0.01)return null;
   return (row.active_seconds*perMinute+row.paused_seconds*paused)/60;
  }
  return measured(row.duration_seconds)?row.duration_seconds*perMinute/60:null;
 }
 return null;
}

// Daily ECB euro reference rates. Provider cost is in USD; GBP, EUR and AUD are derived from the same day's ECB
// rates (each quoted per euro). The fallback is the last rate known to the code; AUD has none, so an AUD conversion
// waits for a successful ECB read instead of guessing.
const fxUrl='https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml';
export type ExchangeRate={gbpPerUsd:number,eurPerUsd:number,audPerUsd:number|null,date:string};
let latest:ExchangeRate={gbpPerUsd:0.83504/1.0957,eurPerUsd:1/1.0957,audPerUsd:null,date:'2026-11-27'};
let nextRefresh=0;
let pending;
export function parseEcbRates(xml:string):ExchangeRate|null{
 const date=xml.match(/time=['"](\d{4}-\d{2}-\d{2})['"]/)?.[1];
 const rate=(code:string)=>Number(xml.match(new RegExp("currency=['\"]"+code+"['\"]\\s+rate=['\"]([\\d.]+)['\"]"))?.[1]);
 const usd=rate('USD'),gbp=rate('GBP'),aud=rate('AUD');
 if(!date||!(Number.isFinite(usd)&&usd>0)||!(Number.isFinite(gbp)&&gbp>0))return null;
 return {gbpPerUsd:gbp/usd,eurPerUsd:1/usd,audPerUsd:Number.isFinite(aud)&&aud>0?aud/usd:null,date};
}
export async function usageExchangeRate():Promise<ExchangeRate>{
 if(pending)return pending;
 if(Date.now()<nextRefresh||process.env.ENGAGE_LOCAL_TEST==='true')return latest;
 pending=(async()=>{
  try{
   const response=await fetch(fxUrl,{signal:AbortSignal.timeout(1500)});
   if(!response.ok)return latest;
   const parsed=parseEcbRates(await response.text());
   if(parsed&&parsed.date>=latest.date)latest=parsed;
   return latest;
  }catch{return latest;}
  finally{nextRefresh=Date.now()+3600000;pending=null;}
 })();
 return pending;
}
export const COST_CURRENCIES=['GBP','EUR','AUD','USD'];
// Multiplier from USD to the currency at this rate, or null when the rate is unavailable.
export function usdTo(currency:string,fx:ExchangeRate|null){
 if(currency==='USD')return 1;if(!fx)return null;
 const value=currency==='GBP'?fx.gbpPerUsd:currency==='EUR'?fx.eurPerUsd:currency==='AUD'?fx.audPerUsd:null;
 return typeof value==='number'&&Number.isFinite(value)&&value>0?value:null;
}
