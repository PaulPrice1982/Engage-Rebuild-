// v0.7 cost (spec v3.2 B1, P5): the provider rate table. Every USD rate Engage uses to estimate provider cost lives
// in the ProviderRate entity (migration 010), which Detent staff edit on Command Centre > Platform settings >
// Provider rates. A rate applies to usage on or after its valid_from day (UTC) until a later row for the same
// provider, model and unit replaces it, so a price change never re-prices earlier months.
//
// SEED_RATES are the rows written the first time the table is read on an empty database. They are the rates that
// were hard-coded in usage-cost.ts up to v0.6, plus a row with no rate (rate_usd null, "needs a rate") for every
// other model the code calls, so staff can see what is missing. Usage priced against a row with no rate is counted as
// Unpriced, never as zero. The seed table is also the fallback when the database cannot be read (tests, first boot).
export type RateUnit='input_token'|'cached_input_token'|'output_token'|'audio_input_token'|'audio_output_token'|'minute'|'paused_minute'|'character';
export type RateRow={id?:string,provider:string,model:string,unit:RateUnit,rate_usd:number|null,valid_from:string,min_input_tokens?:number,source?:string,note?:string,updated_by?:string,updated_date?:string};

// per: the quantity rate_usd is quoted for. Tokens and characters are quoted per million, as providers publish them.
export const RATE_UNITS:Record<RateUnit,{label:string,per:number,perLabel:string}>={
 input_token:{label:'Input tokens',per:1e6,perLabel:'per 1M tokens'},
 cached_input_token:{label:'Cached input tokens',per:1e6,perLabel:'per 1M tokens'},
 output_token:{label:'Output tokens',per:1e6,perLabel:'per 1M tokens'},
 audio_input_token:{label:'Audio input tokens',per:1e6,perLabel:'per 1M tokens'},
 audio_output_token:{label:'Audio output tokens',per:1e6,perLabel:'per 1M tokens'},
 minute:{label:'Per minute',per:1,perLabel:'per minute'},
 paused_minute:{label:'Per paused minute',per:1,perLabel:'per paused minute'},
 character:{label:'Per character',per:1e6,perLabel:'per 1M characters'},
};
export const UNIT_KEYS=Object.keys(RATE_UNITS) as RateUnit[];
export const PROVIDERS=['openai','anthropic','elevenlabs'];
export const SEED_VALID_FROM='2025-01-01';
export const SEED_SOURCE='Engage v0.6 code rates';
const NEEDS='Needs a rate: not in the v0.6 code and the published price could not be checked from the build environment.';

const tokens=(provider:string,model:string,[input,cached,output]:number[],min=0,note='')=>[
 {provider,model,unit:'input_token',rate_usd:input,min_input_tokens:min,note},
 {provider,model,unit:'cached_input_token',rate_usd:cached,min_input_tokens:min,note},
 {provider,model,unit:'output_token',rate_usd:output,min_input_tokens:min,note},
];
const needs=(provider:string,model:string,units:RateUnit[],note=NEEDS)=>units.map(unit=>({provider,model,unit,rate_usd:null,min_input_tokens:0,note}));
// Every model the code calls (server/shared/ai.ts, tenant-preferences.mjs, live-voice, live-brain, native-claims,
// speech-prewarm, elevenlabs.ts, transcribeVoice, getAIIntegrationStatus).
export const SEED_RATES:Omit<RateRow,'valid_from'>[]=[
 ...tokens('openai','gpt-4.1-mini',[0.4,0.1,1.6]),
 ...tokens('openai','gpt-4.1',[2,0.5,8]),
 ...tokens('anthropic','claude-sonnet-5-5',[2,0.1,10]),
 ...tokens('anthropic','claude-opus-5-5',[4,0.2,20]),
 ...tokens('anthropic','claude-haiku-5-5',[0.1,0.01,0.5]),
 ...tokens('anthropic','claude-haiku-5-5',[0.5,0.05,2.5],100000,'Long-context tier: requests with more than 100,000 input tokens.'),
 // Live voice: the gpt-live-1 session is billed by connected time, with a lower rate while paused.
 {provider:'openai',model:'gpt-live-1',unit:'minute',rate_usd:0.05,min_input_tokens:0},
 {provider:'openai',model:'gpt-live-1',unit:'paused_minute',rate_usd:0.02,min_input_tokens:0},
 ...needs('openai','gpt-live-1.1',['minute','paused_minute']),
 // Realtime voice (live brain, bridal comparison): usage records call length only, and OpenAI prices this model by
 // audio and text tokens, so a per-minute estimate must be entered by staff.
 // v0.7 fix-staff (scope audit gap 14): the token rates are OpenAI's published gpt-realtime-2 prices (model page, checked
 // 08/12/2026); they price Live text turns, which record tokens. Voice calls record call length only, so the per-minute
 // rate is still entered by staff (an estimate from their own OpenAI bill), never guessed here.
 ...tokens('openai','gpt-realtime-2',[4,0.4,24],0,'OpenAI published price for gpt-realtime-2 text tokens (checked 08/12/2026).'),
 {provider:'openai',model:'gpt-realtime-2',unit:'audio_input_token',rate_usd:32,min_input_tokens:0,note:'OpenAI published price for gpt-realtime-2 audio input (checked 08/12/2026).'},
 {provider:'openai',model:'gpt-realtime-2',unit:'audio_output_token',rate_usd:64,min_input_tokens:0,note:'OpenAI published price for gpt-realtime-2 audio output (checked 08/12/2026).'},
 ...needs('openai','gpt-realtime-2',['minute'],'Needs a rate: voice calls record call length only. Enter a per-minute estimate from the OpenAI bill.'),
 ...needs('openai','gpt-realtime-2-claims',['minute']),
 // Speech recognition and synthesis.
 {provider:'openai',model:'whisper-1',unit:'minute',rate_usd:0.006,min_input_tokens:0},
 ...needs('openai','gpt-4o-mini-transcribe',['minute']),
 ...needs('openai','gpt-transcribe',['minute']),
 {provider:'openai',model:'tts-1',unit:'character',rate_usd:15,min_input_tokens:0},
 {provider:'openai',model:'tts-1-hd',unit:'character',rate_usd:30,min_input_tokens:0},
 ...needs('openai','gpt-4o-mini-tts',['character'],'Needs a rate: OpenAI prices this model by text and audio tokens; usage records characters, so enter a per-character estimate.'),
 {provider:'elevenlabs',model:'eleven_flash_v2_5',unit:'character',rate_usd:50,min_input_tokens:0},
 {provider:'elevenlabs',model:'eleven_turbo_v2_5',unit:'character',rate_usd:50,min_input_tokens:0},
 {provider:'elevenlabs',model:'eleven_multilingual_v2',unit:'character',rate_usd:100,min_input_tokens:0},
 {provider:'elevenlabs',model:'eleven_v3',unit:'character',rate_usd:100,min_input_tokens:0},
 ...needs('elevenlabs','eleven_flash_v2',['character']),
 {provider:'elevenlabs',model:'scribe_v2',unit:'minute',rate_usd:0.22/60,min_input_tokens:0,note:'USD 0.22 an hour.'},
 // ElevenLabs natural voice (Conversational AI) is billed per call minute on the ElevenLabs plan.
 ...needs('elevenlabs','elevenlabs-natural-voice',['minute'],'Needs a rate: ElevenLabs bills natural voice per call minute on the account plan; enter the plan rate.'),
] as any;

export const modelKey=(model:unknown)=>String(model||'').trim().replace(/-\d{4}-\d{2}-\d{2}$/,'');
const tableKey=(provider:string,model:string,unit:string)=>provider+'|'+model+'|'+unit;

export type RateTable={rows:RateRow[],index:Map<string,RateRow[]>};
export function rateTable(rows:RateRow[]):RateTable{
 const index=new Map<string,RateRow[]>();
 for(const row of rows){if(!row?.provider||!row?.model||!row?.unit||!/^\d{4}-\d{2}-\d{2}$/.test(String(row.valid_from||'')))continue;
  const key=tableKey(row.provider,modelKey(row.model),row.unit);const list=index.get(key)||[];list.push(row);index.set(key,list);}
 // Long-context tiers first, then the newest valid_from.
 for(const list of index.values())list.sort((a,b)=>(Number(b.min_input_tokens)||0)-(Number(a.min_input_tokens)||0)||String(b.valid_from).localeCompare(String(a.valid_from)));
 return {rows,index};
}
// The row that prices this usage on this UTC day, or null when there is none. A row whose rate_usd is null is returned
// (the model is known but needs a rate); callers treat both as Unpriced.
export function rateFor(table:RateTable,provider:string,model:string,unit:RateUnit,day:string,inputTokens=0):RateRow|null{
 const list=table.index.get(tableKey(String(provider||''),modelKey(model),unit));if(!list)return null;
 return list.find(row=>row.valid_from<=day&&(!(Number(row.min_input_tokens)>0)||inputTokens>Number(row.min_input_tokens)))||null;
}
export const rateUsd=(row:RateRow|null)=>row&&typeof row.rate_usd==='number'&&Number.isFinite(row.rate_usd)&&row.rate_usd>=0?row.rate_usd:null;

export const seedRows=():RateRow[]=>SEED_RATES.map(row=>({...row,valid_from:SEED_VALID_FROM,source:SEED_SOURCE}) as RateRow);
const SEED_TABLE=rateTable(seedRows());
let cache:{table:RateTable,at:number}|null=null;
// The table usageCostUsd uses when none is passed: the last one read from the database, else the seed rows.
export const currentRateTable=()=>cache?.table||SEED_TABLE;
export const forgetRateTable=()=>{cache=null;};

async function readAll(entity:any,filter:any={},sort='id',cap=20000){const rows:any[]=[];for(let skip=0;skip<cap;skip+=1000){const batch=await entity.filter(filter,sort,1000,skip);rows.push(...batch);if(batch.length<1000)break;}return rows;}
// Writes the seed rows once, on an empty table. Staff edits and deletions are never overwritten afterwards.
export async function ensureRatesSeeded(service:any,lock:(key:string,work:()=>Promise<any>)=>Promise<any>=(_key,work)=>work()){
 const existing=await service.entities.ProviderRate.filter({},'id',1);
 if(existing.length)return false;
 return lock('provider-rates:seed',async()=>{
  if((await service.entities.ProviderRate.filter({},'id',1)).length)return false;
  for(const row of seedRows())await service.entities.ProviderRate.create({...row,updated_by:'system'});
  return true;
 });
}
export async function readRates(service:any,{lock}:{lock?:any}={}):Promise<RateRow[]>{
 await ensureRatesSeeded(service,lock);
 return readAll(service.entities.ProviderRate,{},'id');
}
// Reads the table for pricing (cached for five minutes in this process; a staff save clears it). Falls back to the
// seed rows when the table cannot be read, for example before migration 010 is applied.
export async function loadRateTable(service:any,{lock,maxAgeMs=300_000,force=false}:{lock?:any,maxAgeMs?:number,force?:boolean}={}){
 if(!force&&cache&&Date.now()-cache.at<maxAgeMs)return cache.table;
 try{cache={table:rateTable(await readRates(service,{lock})),at:Date.now()};return cache.table;}
 catch{return currentRateTable();}
}

const validDay=(value:string)=>/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T00:00:00Z').toISOString().slice(0,10)===value;
// Validates a staff rate. Returns {value} or {error} in plain words for the screen.
export function validateRate(input:any):{value?:Omit<RateRow,'id'>,error?:string}{
 const provider=String(input?.provider||'').trim().toLowerCase(),model=modelKey(input?.model),unit=String(input?.unit||'') as RateUnit;
 if(!/^[a-z0-9][a-z0-9-]{1,39}$/.test(provider))return {error:'Enter the provider, for example openai or elevenlabs.'};
 if(!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(model))return {error:'Enter the model name exactly as it is recorded on usage.'};
 if(!UNIT_KEYS.includes(unit))return {error:'Choose a unit.'};
 const raw=input?.rate_usd;let rate:number|null=null;
 if(raw!==null&&raw!==undefined&&raw!==''){rate=Number(raw);if(!Number.isFinite(rate)||rate<0||rate>100000)return {error:'Enter a rate in US dollars of 0 or more, or leave it blank to mark the model as needing a rate.'};}
 const valid_from=String(input?.valid_from||'');if(!validDay(valid_from))return {error:'Enter the date the rate applies from.'};
 const min=input?.min_input_tokens===undefined||input?.min_input_tokens===''||input?.min_input_tokens===null?0:Number(input.min_input_tokens);
 if(!Number.isInteger(min)||min<0||min>100_000_000)return {error:'Long-context threshold must be a whole number of tokens, or 0.'};
 if(min>0&&!['input_token','cached_input_token','output_token','audio_input_token','audio_output_token'].includes(unit))return {error:'A long-context threshold applies to token rates only.'};
 const note=String(input?.note||'').trim().slice(0,500);
 return {value:{provider,model,unit,rate_usd:rate,valid_from,min_input_tokens:min,note}};
}
export const sameRateSlot=(a:any,b:any)=>a.provider===b.provider&&modelKey(a.model)===modelKey(b.model)&&a.unit===b.unit&&a.valid_from===b.valid_from&&(Number(a.min_input_tokens)||0)===(Number(b.min_input_tokens)||0);
