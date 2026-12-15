// RC2.1 speed: latency benchmark and release gate input. Times the REAL reply paths against the product owner's
// targets (08/12/2026): instant replies under 1 s, replies that need checking under 2 s, judged on p95, measured from
// the visitor sending (typed: send to the reply on screen; voice: end of speech to the first audio of the answer).
//
// What is real: the API (server/app.ts) on a temporary SQLite copy seeded with invented businesses
// (scripts/load/seed-local.ts), every handler, lookup, check, lock and write; the widget's early-answer and collect
// loop (the same waits as src/components/widget/WidgetChat.jsx collectTurn); the Live voice event handler
// (createLiveVoiceBrain) and its real tools. What is replayed: every OpenAI call. A stub answers it after a delay
// drawn from a timing profile (time to first token, tokens per second, a p95 spread), so the figures are Engage's own
// time plus an assumed provider time. They are estimates until the same table is read from Dev (docs/RESPONSIVENESS.md,
// "RC2.1 speed: measuring against 1 s and 2 s"). No OpenAI key is used or needed; no network call leaves the process.
//
//   node --import tsx scripts/latency-bench.ts [--samples 20] [--concurrency 4] [--profile timings.json]
//     [--paths typed_browser,typed_browser_buffered,typed,converse,live_voice] [--browser-concurrency 5] [--seed 1]
//     [--json] [--out report.json]
//   node --import tsx scripts/latency-bench.ts --print-profile > timings.json    (a profile to edit)
//
// Paths: typed_browser is the measurement point for typed chat: the widget in Chromium, Enter to the reply drawn.
// typed drives the same requests without a browser (quicker, for comparison). converse is spoken turns through
// converseWithAgent. live_voice is Live voice: end of speech to first audio, and the server's own time from Live's
// tool call to its response.create (Server p95 column). Live rounds per turn are reported for every Live row.
// --profile takes a JSON file with any subset of DEFAULT_PROFILE (deep merged), for example real Dev timings.
// Synthetic data only. Never run against a real database: it creates its own temporary SQLite file.
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {execFileSync} from 'node:child_process';

// ---------------------------------------------------------------------------------------------------------------
// Timing profile. Each provider step is "time to first token + output tokens / tokens per second", multiplied by a
// log-normal factor whose median is 1 and whose 95th percentile is `spread`. Defaults and where they come from:
//  - responses.check: the full AI check is about 1.8 s (docs/RESPONSIVENESS.md, v0.9); 1,100 ms to first token plus
//    60 tokens at 85 tokens a second = 1.81 s.
//  - responses.answer: the answer call (gpt-4.1-mini, JSON answer of about 110 tokens): 600 ms + 110 / 90 = 1.82 s,
//    in line with "plain new questions, first sentence 1 to 1.5 s" with streaming, which is off by default.
//  - responses.extraction / follow_up: shorter JSON calls on the same model.
//  - live_text: ChatGPT Live (Realtime, text) for typed chat: about 450 ms to the first event, 70 tokens a second; a
//    lookup costs one extra round (the tool call); a new conversation opens its socket first (connect_ms).
//  - live_voice: Realtime voice. The visitor's end of speech is only detected after the turn-detection silence
//    (650 ms, server_vad for loudspeakers, server/runtime/live-brain-voice.ts); first audio follows the model's
//    time to first audio; a lookup adds the function-call round, the side connection both ways and a second
//    response. Playout adds the WebRTC jitter buffer.
//  - voice_pipeline (converseWithAgent spoken turns): speech recognition after the end of speech, then the
//    first audio of the spoken reply after the checked answer is released.
//  - network / widget: browser to Engage round trip, and the two animation frames the widget waits before it reports
//    the reply drawn.
//  - live_voice.vad_silence_ms is the PRODUCT's loudspeaker end-of-speech silence, not a provider timing. Since build six
//    speed (15/12/2026) it is read from the product (liveTurnDetection in server/runtime/live-brain-voice.ts, 500 ms;
//    650 ms before) so the bench always times what the product is configured to do; a profile may still set a number
//    to override it (for example to time a Dev tuning). Null means "the product's setting".
//  - Added 15/12/2026 (build six speed) for things the product now does that the bench had no input for. Assumptions:
//    * live_voice.local_clip_start_ms: from a cue or clip reaching the browser to its first sound from an <audio>
//      element whose data is already in memory (80 ms; iPhone Safari is the slow case, to be read on real iPhones).
//    * network.downlink_kbps: the visitor's download speed, for an instant reply's recorded clip sent with the cue
//      (8,000 kbit/s, a typical 4G figure). Holding clips are sent once when the call opens, before any turn.
//    * voice_startup: the steps from pressing Start voice conversation to the visitor being able to speak and be heard
//      (getUserMedia with permission already given, offer and local address gathering, OpenAI creating the call,
//      the side connection opening, the WebRTC connection and data channel, session.created) and to the greeting's first
//      audio (the model's time to first audio for the greeting). None has been read from Dev yet.
//  - Added 15/12/2026 (build six speed, browser-led holding):
//    * live_voice.browser_led: the widget starts the holding line itself on speech_stopped from its own data channel
//      (false: the product's default, the server cues the line; true when LIVE_VOICE_BROWSER_HOLDING_MS is set on the
//      server, which the bench reads through the status channel; the comparison is in docs/RESPONSIVENESS.md).
//    * live_voice.holding_clip_ms: how long a recorded holding line lasts (1,200 ms: three to five words at a calm
//      pace), used only to report how often a line is cut short by the answer and how much of it was heard.
//    * live_voice.transcript_ms: from the speech being committed to its transcript reaching the server. 0 keeps the
//      assumption the bench has always made (the transcript arrives with the commit); it is not known until Dev is
//      measured, so a sensitivity run with 300 ms is reported alongside. An instant reply waits for the transcript.
//    The browser hears speech_stopped half a network round trip after OpenAI sends it (network.rtt_ms).
// All of these are assumptions until replaced by Dev dashboard timings (--profile).
export const DEFAULT_PROFILE={
 name:'default (doc estimates, 08/12/2026)',
 spread:1.35,
 network:{rtt_ms:80,downlink_kbps:8000},
 widget:{render_ms:32,local_holding_ms:500,collect_waits_ms:[250,250,250,250,250,600]},
 responses:{
  answer:{ttft_ms:600,output_tokens:110,tokens_per_s:90},
  check:{ttft_ms:1100,output_tokens:60,tokens_per_s:85},
  extraction:{ttft_ms:500,output_tokens:60,tokens_per_s:90},
  follow_up:{ttft_ms:450,output_tokens:25,tokens_per_s:90},
  other:{ttft_ms:450,output_tokens:20,tokens_per_s:90},
 },
 live_text:{connect_ms:350,ttft_ms:450,tokens_per_s:70,tool_call_tokens:20,reply_tokens:45,slow_first_ttft_ms:2600},
 live_voice:{vad_silence_ms:null as number|null,ttfa_ms:500,tool_call_ms:700,sideband_one_way_ms:40,playout_ms:60,holding_with_lookup:false,slow_first_ttfa_ms:2600,local_clip_start_ms:80,browser_led:false,holding_clip_ms:1200,transcript_ms:0},
 voice_startup:{get_user_media_ms:250,ice_gather_ms:80,call_create_ms:900,sideband_open_ms:350,webrtc_connect_ms:450,session_created_ms:60,greeting_ttfa_ms:900},
 voice_pipeline:{stt_ms:350,tts_first_audio_ms:450,progress_delay_ms:800,holding_clip_ms:150},
};
// User targets set on 09/12/2026 (p95, first audible reply) apply to VOICE only (converse and live_voice): instant
// replies (known answers, no model call) under 1 s; replies that need validation (own_question, the visitor's answer
// checked and saved) under 2 s; replies that need larger checks first (slow_first) under 2.5 s, with something heard well
// before that. Typed paths keep the 08/12/2026 targets unchanged (own_question 1 s, slow_first 2 s). Plain and checked
// questions keep 2 s on every path.
export const TARGETS={instant:1000,checked:2000,voice_validated:2000,voice_larger:2500,voice_startup:4000};
export const CLASSES=['instant','own_question','plain','checked','slow_first'] as const;
export const CLASS_LABEL:Record<string,string>={instant:'Instant (pre-answered)',own_question:'Reply to the assistant\'s question',plain:'Plain new question',checked:'Checked question (price, date, condition)',slow_first:'Slow first Live round (over 2 s)'};
// Target clarified by the product owner (08/12/2026): the FIRST response counts. Instant replies: the answer itself
// starts within 1 s (judged on the first useful answer). Replies to the assistant's own questions: a first response within
// 1 s. Anything that needs a lookup or check: within 2 s the visitor sees or hears the start of the answer or a holding
// line (judged on the first response); the full answer may then take 5 to 7.5 s.
export const TARGET_FOR:Record<string,number>={instant:TARGETS.instant,own_question:TARGETS.instant,plain:TARGETS.checked,checked:TARGETS.checked,slow_first:TARGETS.checked};
export const VOICE_PATHS=new Set(['converse','live_voice']);
export const VOICE_TARGET_FOR:Record<string,number>={...TARGET_FOR,own_question:TARGETS.voice_validated,slow_first:TARGETS.voice_larger};
export const targetFor=(path:string,cls:string)=>cls==='startup'?TARGETS.voice_startup:(VOICE_PATHS.has(path)?VOICE_TARGET_FOR:TARGET_FOR)[cls];
export const JUDGED_ON:Record<string,'first'|'useful'>={instant:'useful',own_question:'first',plain:'first',checked:'first',slow_first:'first'};
// Reply types per path. The earlier engine (converse) has no Live round, so no slow-first-round case.
export const PATH_CLASSES:Record<string,readonly string[]>={typed_browser:CLASSES,typed:CLASSES,converse:['instant','own_question','plain','checked'],live_voice:CLASSES,typed_browser_buffered:CLASSES,voice_startup:['startup']};
// Voice start-up (product owner, 15/12/2026: no longer than 4 s). Start event: the press of Start voice conversation
// (performance mark detent:voice-start). Ready: the voice session has started on the audio connection, so the visitor
// can speak and be heard (data-voice-state="ready", mark detent:voice-ready). Reported in the same row: the greeting's
// first audio (mark detent:voice-greeting) as the "first useful" column. Judged on ready.
CLASS_LABEL.startup='Start voice to ready (greeting heard)';JUDGED_ON.startup='first';

const merge=(base:any,over:any):any=>{if(!over||typeof over!=='object'||Array.isArray(over))return over===undefined?base:over;const out:any={...base};for(const [k,v] of Object.entries(over))out[k]=base&&typeof base[k]==='object'&&!Array.isArray(base[k])?merge(base[k],v):v;return out;};
export const loadProfile=(path='')=>path?merge(DEFAULT_PROFILE,JSON.parse(readFileSync(path,'utf8'))):DEFAULT_PROFILE;

// Seeded random numbers, so two runs with the same seed draw the same provider times.
function rng(seed:number){let a=seed>>>0||1;return ()=>{a=(a+0x6D2B79F5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return ((t^(t>>>14))>>>0)/4294967296;};}
let random=rng(1);
const gauss=()=>{let u=0,v=0;while(!u)u=random();while(!v)v=random();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);};
let SPREAD=DEFAULT_PROFILE.spread;
const jitter=(ms:number)=>Math.max(0,ms*Math.exp(gauss()*Math.log(Math.max(1,SPREAD))/1.645));
const step=(s:{ttft_ms:number,output_tokens?:number,tokens_per_s:number},tokens=s.output_tokens||0)=>jitter(s.ttft_ms+tokens/Math.max(1,s.tokens_per_s)*1000);
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,Math.max(0,ms)));
export function percentile(values:number[],p:number){if(!values.length)return null;const s=[...values].sort((a,b)=>a-b);return Math.round(s[Math.min(s.length-1,Math.max(0,Math.ceil(p/100*s.length)-1))]);}

// ---------------------------------------------------------------------------------------------------------------
// Questions for each reply type, written for the seeded garden-room business (seed-local.ts plus the price fact below).
export const QUESTIONS={
 instant:['How long does a design visit take?','What are your opening hours?','Are your buildings insulated?','Do you offer a warranty?'],
 plain:['What happens at a design visit?','Who does the electrical work?','Can the building be used all year round?','Do you check planning permission for me?'],
 checked:['How much is a 3 by 4 metre garden office?','How long does installation take?','Can I pay with finance?','How long is the warranty on fittings?','When are you open on Saturday?'],
 // Sent after the assistant has asked what the garden room is for.
 own_question:['Mostly as a home office.','It would be a gym and a studio.','For working from home, really.','A quiet room for my music.'],
 // Questions whose first Live round is slow (live_text.slow_first_ttft_ms, live_voice.slow_first_ttfa_ms).
 slow_first:['Could you tell me what a design visit involves?','Could you tell me who fits the electrics?','Could you tell me if the rooms can be used in winter?','Could you tell me how planning permission works?'],
};
const SLOW_FIRST=new Set(QUESTIONS.slow_first);
const PRICE_FACT=['Prices','A 3 by 4 metre garden office costs from £18,500 including VAT, the base and installation.'];
const FOLLOW_UP='What would you mainly use the garden room for?';

// ---------------------------------------------------------------------------------------------------------------
// The OpenAI stub: Responses API calls (the answer, the AI check, extraction, follow-up wording) are answered from
// the request itself after a profiled delay. Anything else is refused, so nothing leaves the process.
const words=(text:string)=>new Set(String(text||'').toLowerCase().match(/[a-z0-9£]{3,}/g)||[]);
const overlap=(a:string,b:string)=>{const w=words(b);let n=0;for(const x of words(a))if(w.has(x))n++;return n;};
function records(prompt:string){
 const out:{id:string,text:string}[]=[];
 for(const m of prompt.matchAll(/\{"excerpt_id":"([^"]+)","text":"((?:[^"\\]|\\.)*)"/g)){try{out.push({id:m[1],text:JSON.parse('"'+m[2]+'"')});}catch{/* skip */}}
 return out;
}
function placeholder(schema:any):any{
 if(!schema||typeof schema!=='object')return null;
 if(schema.enum)return schema.enum[0];
 if(schema.type==='object'){const o:any={};for(const [k,v] of Object.entries(schema.properties||{}))o[k]=placeholder(v);return o;}
 return schema.type==='array'?[]:schema.type==='boolean'?false:schema.type==='integer'||schema.type==='number'?0:'';
}
export const providerCalls:{kind:string,ms:number}[]=[];
function stubResponse(body:any,profile:any){
 const schema=body?.text?.format?.schema||{},props=schema.properties||{},prompt=String(body?.input||'');
 let kind='other',value:any;
 if('domain' in props){
  kind='answer';
  const question=(()=>{const m=/QUESTION \(JSON\): ("(?:[^"\\]|\\.)*")/.exec(prompt);try{return m?JSON.parse(m[1]):'';}catch{return '';}})();
  const best=records(prompt).sort((a,b)=>overlap(question,b.text)-overlap(question,a.text))[0];
  // A model answers in its own words; a draft copying twelve words of a record is rejected (response-quality.ts).
  // The stub keeps the record's first sentence and adds a stop word every eight words, so the wording is new but every
  // content word and figure still comes from the record, as a good paraphrase would.
  const draft=best?((best.text.match(/[^.!?]+[.!?]/)||[best.text])[0].trim().split(/\s+/).flatMap((w,i)=>i&&i%8===0?['also',w]:[w]).join(' ')):'';
  value=best?{domain:'related',service_excerpt_id:best.id,contact_excerpt_id:'',draft_answer:draft,brief_answer:draft,next_question:FOLLOW_UP,request_understood:true,needs_clarification:false,clarification_kind:'request',supported:true,evidence:[{excerpt_id:best.id}]}
   :{...placeholder(schema),domain:'uncertain',supported:false};
 }else if('approved' in props){kind='check';value={approved:true,alternative_approved:true,next_question_approved:true,checked_next_question:FOLLOW_UP,supported_answer:'',supporting_records:[]};}
 else if('supported_answer' in props){kind='check';value={supported_answer:'',supporting_records:[]};}
 else if('intent' in props){kind='extraction';value={...placeholder(schema),intent:'need_stated',answers:[]};}
 else if('question' in props&&Object.keys(props).length<=2){kind='follow_up';value={...placeholder(schema),question:FOLLOW_UP};}
 else value=placeholder(schema);
 const timing=profile.responses[kind]||profile.responses.other;
 return {kind,value,delay:step(timing)};
}
function installFetchStub(profile:any){
 const original=globalThis.fetch;
 globalThis.fetch=(async(input:any,init:any={})=>{
  const url=String(input?.url||input);
  if(!url.startsWith('https://api.openai.com/'))return original(input,init);
  if(url.endsWith('/v1/responses')){
   const body=JSON.parse(String(init?.body||'{}'));const {kind,value,delay}=stubResponse(body,profile);
   await sleep(delay);providerCalls.push({kind,ms:Math.round(delay)});if(process.env.LATENCY_BENCH_DEBUG)process.stdout.write(kind+' '+String(body?.input||'').slice(0,160).replace(/\s+/g,' ')+'\n');
   const text=JSON.stringify(value);
   return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}],usage:{input_tokens:1500,output_tokens:Math.ceil(text.length/4),total_tokens:1500+Math.ceil(text.length/4)}});
  }
  return Response.json({error:{message:'Not available in the latency bench.'}},{status:400});
 }) as any;
}

// Live text (typed chat): replays a Live turn with profiled rounds, through the real tools. A question gets a
// knowledge lookup and an answer from what the lookup returned; an answer to the assistant's question is saved with
// record_details and followed by the next question. Each round: time to first token + tokens / speed.
function liveTextStub(profile:any){
 const opened=new Set<string>();const lt=profile.live_text;
 return async({userText,tools,onHolding,conversationId=''}:any)=>{
  const started=performance.now();
  if(!opened.has(conversationId)){opened.add(conversationId);await sleep(jitter(lt.connect_ms));}
  const asking=/\?\s*$|^(?:how|what|when|where|who|why|which|can|do|does|is|are)\b/i.test(String(userText||'').trim());
  if(!asking){
   // One response says the reply and saves the detail; with only record_details called there is no second round
   // (runTurn in server/shared/live-brain.ts).
   await sleep(step({ttft_ms:lt.ttft_ms,tokens_per_s:lt.tokens_per_s},lt.tool_call_tokens+Math.round(lt.reply_tokens*0.6)));
   await tools('record_details',{details:String(userText||'').slice(0,200)}).catch(()=>null);
   const reply='Thank you, that helps. How soon would you like it installed?';
   return {reply,calls:[{name:'record_details'}],lookups:[],timings:{first_text_ms:Math.round(performance.now()-started),total_ms:Math.round(performance.now()-started)}};
  }
  await sleep(step({ttft_ms:SLOW_FIRST.has(String(userText||'').trim())?lt.slow_first_ttft_ms:lt.ttft_ms,tokens_per_s:lt.tokens_per_s},lt.tool_call_tokens));
  onHolding?.('Let me check that for you.');
  const found:any=await tools('search_knowledge',{query:String(userText||'').slice(0,300)}).catch(()=>null);
  await sleep(step({ttft_ms:lt.ttft_ms,tokens_per_s:lt.tokens_per_s},lt.reply_tokens));
  const results=Array.isArray(found?.results)?found.results:[];
  const best=results.map((r:any)=>String(r?.text||'')).sort((a:string,b:string)=>overlap(userText,b)-overlap(userText,a))[0]||'';
  const sentence=(best.match(/[^.!?]+[.!?]/)||[best])[0].trim();
  const reply=sentence?sentence+' '+FOLLOW_UP:'I will check that with the team for you.';
  return {reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:Math.round(performance.now()-started),total_ms:Math.round(performance.now()-started)}};
 };
}

// ---------------------------------------------------------------------------------------------------------------
// Each sample has three times, all from the visitor's send (typed) or the visitor's actual end of speech (voice,
// so the turn-detection silence is included): first = the first thing seen or heard (a holding line or the answer),
// useful = the start of the actual answer, full = the whole reply in place (typed only; null for voice).
type Sample={path:string,cls:string,first:number,useful:number,full:number|null,holding:boolean,server_ms:number|null,delivery:string,engine:string,ok:boolean,error?:string,stages?:any,live_rounds?:number};
const STAGES=['knowledge_fetch_ms','answer_generation_ms','answer_verification_ms','qualification_ms','live_first_text_ms','total_ms','server_tool_to_response_create_ms','engage_release_ms','server_holding_sent_ms','holding_played_ms'];
// Live model rounds in a typed turn: one when Live answered (or only saved a detail) in its first response, two when it
// asked for a lookup first. Read from the turn trace's recorded tool calls; 0 when Live was not used.
const liveRounds=(trace:any)=>trace?.engine!=='live'||trace?.delivery==='guard'||trace?.delivery==='repeat_question'?0:(Array.isArray(trace?.lookups)&&trace.lookups.some((n:string)=>n!=='record_details')?2:1);
const stagesOf=(trace:any)=>Object.fromEntries(STAGES.filter(k=>trace?.timings?.[k]!==undefined&&Number.isFinite(Number(trace.timings[k]))).map(k=>[k,Math.round(Number(trace.timings[k]))]));

export async function runBench({samples=20,concurrency=4,browserConcurrency=5,profilePath='',paths=['typed_browser','typed_browser_buffered','typed','converse','live_voice'],seed=1}:{samples?:number,concurrency?:number,browserConcurrency?:number,profilePath?:string,paths?:string[],seed?:number}={}){
 const profile=loadProfile(profilePath);random=rng(seed);SPREAD=Number(profile.spread)||1;
 const dir=mkdtempSync(join(tmpdir(),'engage-latency-'));
 const ORIGIN='https://latency.invalid';
 Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
  PUBLIC_ORIGIN:ORIGIN,OPENAI_API_KEY:'sk-latency-bench-stub-not-a-key',ANSWER_WARM:'off',MEMORY_AND_WARM:'off',ENGAGE_INTERNAL_SECRET:'b'.repeat(48),
  ENGAGE_CAPABILITIES:'guided_handoff,live_voice,conversation_examples,platform_guardrails',LIVE_VOICE_MAX_SESSIONS:'1000',ENGAGE_VOICE_PLATFORM_CEILING:'1000000'});
 delete process.env.ENGAGE_PROVIDER_STUB;
 const quiet=console.error;console.error=()=>{};
 try{
  const keys=JSON.parse(execFileSync(process.execPath,['--import','tsx','scripts/load/seed-local.ts','1'],{env:{...process.env},encoding:'utf8',stdio:['ignore','pipe','ignore']}));
  const tenant=keys[0];
  const store=await import('../server/runtime/store.ts');
  const ws=await store.entity('Workspace').get(tenant.workspaceId);
  await store.entity('Workspace').update(tenant.workspaceId,{voice_provider:'openai',daily_message_limit:100000,assistant_behaviour:{goal:'answer_questions',opening:'Hello.'},allowed_origins:[ORIGIN]});
  const source=await store.entity('KnowledgeSource').create({workspace_id:ws.id,owner_email:ws.owner_email,title:PRICE_FACT[0],type:'text',status:'ready',approved:true,archived:false,char_count:PRICE_FACT[1].length,chunk_count:1,approved_by:'latency-bench',approved_at:new Date().toISOString()});
  await store.entity('KnowledgeChunk').create({workspace_id:ws.id,source_id:source.id,source_title:PRICE_FACT[0],owner_email:ws.owner_email,content:PRICE_FACT[1],search_text:PRICE_FACT[1].toLowerCase(),position:0});
  installFetchStub(profile);
  // Build six speed (15/12/2026): the workspace's recorded speech, made by the real prewarm (speech-prewarm.ts) that runs
  // after a publish, with the synthesiser replaced by silent audio of a realistic size (600 bytes per character, about
  // 64 kbit/s MP3). Live voice reads its holding lines and instant replies from it (local-voice-clips.ts).
  try{
   const {prewarmWorkspaceSpeech}=await import('../server/shared/speech-prewarm.ts');const {speechVoice}=await import('../server/shared/speech-cache.ts');
   const {createClientFromRequest}=await import('../server/runtime/client.ts');
   const fresh=await store.entity('Workspace').get(tenant.workspaceId);const voice=speechVoice(fresh,{realtime:true});
   if(voice)await prewarmWorkspaceSpeech(createClientFromRequest(new Request(ORIGIN)).asServiceRole,fresh,{voices:[{...voice,synthesise:async(text:string)=>({audio:Buffer.alloc(600*Array.from(text).length,1).toString('base64'),mimeType:'audio/mpeg'})}]});
  }catch(error:any){process.stderr.write('Speech prewarm in the bench failed: '+String(error?.message||error).slice(0,120)+'\n');}
  const {useLiveTurn}=await import('../server/shared/live-chat.ts');useLiveTurn(liveTextStub(profile));
  const {useLiveVoiceTransport}=await import('../server/runtime/live-voice.ts');
  const sockets:FakeSocket[]=[];
  // The side connection opens voice_startup.sideband_open_ms after it is made (15/12/2026; it opened at once before).
  class FakeSocket extends EventEmitter{readyState=0;sent:any[]=[];onSend:((event:any)=>void)|null=null;watch:((event:any)=>void)|null=null;opened:Promise<void>;
   constructor(){super();sockets.push(this);this.opened=new Promise<void>(resolve=>{setTimeout(()=>{if(this.readyState===0){this.readyState=1;this.emit('open');}resolve();},jitter(profile.voice_startup.sideband_open_ms));});}
   send(raw:string){const event=JSON.parse(raw);this.sent.push(event);this.onSend?.(event);this.watch?.(event);}close(){if(this.readyState===3)return;this.readyState=3;this.emit('close');}terminate(){this.close();}}
  // OpenAI creating the call (POST /v1/realtime/calls) takes voice_startup.call_create_ms (15/12/2026; no delay before).
  useLiveVoiceTransport({Socket:FakeSocket,openLiveCall:async()=>{await sleep(jitter(profile.voice_startup.call_create_ms));return {sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n',url:'wss://realtime.invalid/x',hangup:async()=>{}};}});
  const {createApp}=await import('../server/app.ts');
  const app=await createApp();const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
  const base='http://127.0.0.1:'+(server.address() as any).port;
  let ip=0;const nextIp=()=>{ip++;return '10.90.'+((ip>>8)&255)+'.'+(ip&255);};
  const post=async(name:string,body:any,addr:string)=>{const r=await fetch(base+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,'x-forwarded-for':addr},body:JSON.stringify(body)});return {status:r.status,data:await r.json().catch(()=>({})) as any};};
  const rtt=()=>jitter(profile.network.rtt_ms);
  // The follow-up question is saved as its own agent message, so the latest message with a turn trace is the answer.
  const lastTrace=async(conversationId:string)=>{const rows:any=await store.entity('Message').filter({conversation_id:conversationId,role:'agent'},'-created_date',5).catch(()=>[]);const row=(Array.isArray(rows)?rows:rows?.items||[]).find((m:any)=>m?.turn_trace?.timings);return row?.turn_trace||{};};
  const visitor=()=>'bench-'+Math.random().toString(36).slice(2,10);

  // Typed without a browser: the widget's requests (early answer, then the collect loop) timed from send. The widget's
  // own holding line appears widget.local_holding_ms after send while nothing has arrived (WidgetChat.jsx slowReply).
  const typedTurn=async(fn:string,message:string,conv:{id?:string,token?:string,visitorId:string,addr:string})=>{
   const request:any={key:tenant.key,hostOrigin:ORIGIN,message,turnId:'t'+Math.random().toString(36).slice(2),conversationId:conv.id,sessionToken:conv.token,visitorId:conv.visitorId,inputMode:'text',earlyAnswer:true};
   const started=performance.now();const render=jitter(profile.widget.render_ms);
   const call=async(body:any)=>{const half=rtt()/2;await sleep(half);const r=await post(fn,body,conv.addr);await sleep(half);return r;};
   let r=await call(request);let data=r.data;
   const firstArrival=performance.now()-started+render;
   let useful=data?.partial&&data.holding?NaN:firstArrival;
   if(data?.partial){
    conv.id=data.conversationId;conv.token=data.sessionToken;const waits=profile.widget.collect_waits_ms;
    const body={...request,earlyAnswer:undefined,conversationId:conv.id,sessionToken:conv.token};
    for(let attempt=0;performance.now()-started<65000;attempt++){
     r=await call(body);data=r.data;
     if(data&&!data.error&&!data.partial)break;
     if(!(r.status===409&&data?.pending)&&data?.error&&!data.pending)break;
     await sleep(waits[Math.min(attempt,waits.length-1)]);
    }
   }
   const full=performance.now()-started+render;if(!Number.isFinite(useful))useful=full;
   const local=profile.widget.local_holding_ms+render,first=Math.min(firstArrival,firstArrival>local?local:Infinity);
   if(data?.conversationId){conv.id=data.conversationId;conv.token=data.sessionToken||conv.token;}
   return {first,useful,full,holding:first<useful,data,status:r.status};
  };
  const typedSample=async(cls:string,i:number):Promise<Sample>=>{
   const conv:any={visitorId:visitor(),addr:nextIp()};
   const fail=(error:string):Sample=>({path:'typed',cls,first:NaN,useful:NaN,full:null,holding:false,server_ms:null,delivery:'',engine:'',ok:false,error});
   if(cls==='own_question'){const first=await typedTurn('chatWithAgent',QUESTIONS.plain[i%QUESTIONS.plain.length],conv);if(first.status!==200)return fail('setup '+first.status);}
   const list=(QUESTIONS as any)[cls];const t=await typedTurn('chatWithAgent',list[i%list.length],conv);
   const trace=conv.id?await lastTrace(conv.id):{};
   const ok=t.status===200&&!!t.data?.answer&&!t.data?.error;
   if(!ok)return fail('status '+t.status+' '+String(t.data?.error||'').slice(0,80));
   return {path:'typed',cls,first:t.first,useful:t.useful,full:t.full,holding:t.holding,live_rounds:liveRounds(trace),stages:stagesOf(trace),server_ms:Number(trace?.timings?.answer_ready_ms)||null,delivery:String(trace.delivery||''),engine:String(trace.engine||''),ok};
  };

  // Voice, converseWithAgent (spoken turns on the earlier engine): speech recognition, the real handler with
  // inputMode voice, the checked answer released to speech, then the first audio of the spoken reply. The earlier voice
  // controller says a cached holding line when nothing has been released voice_pipeline.progress_delay_ms after the
  // speech (live-voice.ts progress_delay_ms); modelled here, not run.
  const {default:converse}=await import('../server/functions/converseWithAgent/entry.ts');
  const converseTurn=async(message:string,conv:any)=>{
   const vp=profile.voice_pipeline;const started=performance.now();
   await sleep(jitter(vp.stt_ms));
   // Engage's own time on a spoken turn: from the transcript reaching the handler to the answer released to speech.
   const engageStart=performance.now();
   let released:number|null=null;
   const req=new Request(base+'/api/functions/converseWithAgent',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,'x-forwarded-for':conv.addr},
    body:JSON.stringify({key:tenant.key,hostOrigin:ORIGIN,message,turnId:'v'+Math.random().toString(36).slice(2),conversationId:conv.id,sessionToken:conv.token,visitorId:conv.visitorId,inputMode:'voice'})});
   const response=await converse(req,{onAnswerReady:(early:any)=>{if(released===null&&early?.text&&!early.holding)released=performance.now();}});
   const done=performance.now();const data:any=await response.json().catch(()=>({}));
   if(data?.conversationId){conv.id=data.conversationId;conv.token=data.sessionToken||conv.token;}
   const useful=((released??done)-started)+jitter(vp.tts_first_audio_ms);
   const holdingAt=vp.progress_delay_ms+jitter(vp.holding_clip_ms);
   const first=(released??done)-started>vp.progress_delay_ms?Math.min(useful,holdingAt):useful;
   return {first,useful,holding:first<useful,data,status:response.status,engage:(released??done)-engageStart};
  };
  const converseSample=async(cls:string,i:number):Promise<Sample>=>{
   const conv:any={visitorId:visitor(),addr:nextIp()};
   const fail=(error:string):Sample=>({path:'converse',cls,first:NaN,useful:NaN,full:null,holding:false,server_ms:null,delivery:'',engine:'',ok:false,error});
   if(cls==='own_question'){const first=await converseTurn(QUESTIONS.plain[i%QUESTIONS.plain.length],conv);if(first.status!==200)return fail('setup '+first.status);}
   const list=(QUESTIONS as any)[cls];const t=await converseTurn(list[i%list.length],conv);
   const trace=conv.id?await lastTrace(conv.id):{};
   if(!(t.status===200&&!!t.data?.answer))return fail('status '+t.status+' '+String(t.data?.error||'').slice(0,80));
   return {path:'converse',cls,first:t.first,useful:t.useful,full:null,holding:t.holding,live_rounds:liveRounds(trace),stages:{...stagesOf(trace),engage_release_ms:Math.round(t.engage)},server_ms:Number(trace?.timings?.answer_ready_ms)||null,delivery:String(trace.delivery||''),engine:String(trace.engine||''),ok:true};
  };

  // Typed in a real browser (Chromium through Playwright): the widget page served by Vite from src, as in
  // scripts/e2e-booking.mjs, talking to this API. Timed inside the page with requestAnimationFrame, from the Enter key
  // to: first = the first frame with any new assistant text in the conversation (Live's holding line, the widget's own
  // holding line, or the answer); useful = the first frame with the answer's words; full = the first frame with the
  // answer in place, no holding line and the question box usable again. The network round trip is added per API request
  // (network.rtt_ms) in the browser's request router. With buffered=true the router stands in for a buffering proxy:
  // each response is read to its end before the page sees it, and an early reply (holding line or early answer) is
  // also held until the turn has finished.
  let browser:any=null,viteServer:any=null,widgetOrigin='';
  const browserSetup=async()=>{
   if(browser)return;
   const root=process.cwd();
   const {createServer}=await import('vite');const react=(await import('@vitejs/plugin-react')).default;
   viteServer=await createServer({root,configFile:false,logLevel:'error',plugins:[react()],resolve:{alias:{'@':join(root,'src')}},
    server:{port:5291,strictPort:false,host:'127.0.0.1',
    // In production the widget frame is served from the API's own origin; the proxy presents that origin to the API.
    proxy:{'/api':{target:base,configure:(proxy:any)=>proxy.on('proxyReq',(request:any)=>request.setHeader('origin',ORIGIN))}}}});
   await viteServer.listen();widgetOrigin=String(viteServer.resolvedUrls?.local?.[0]||'http://127.0.0.1:5291/').replace(/\/$/,'');
   await store.entity('Workspace').update(tenant.workspaceId,{allowed_origins:[ORIGIN,widgetOrigin]});
   // The repository's playwright-core with the machine's Chromium (CHROME_PATH, else the preinstalled browser).
   const {chromium}=await import('playwright-core');
   browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/opt/pw-browsers/chromium',headless:true,args:['--no-sandbox']});
   // The first load compiles the widget; it is not timed.
   const page=await browser.newPage();await page.goto(widgetOrigin+'/widget?key='+encodeURIComponent(tenant.key),{waitUntil:'domcontentloaded'});
   await page.locator('textarea').waitFor({timeout:120000});await page.close();
  };
  const INSTANT_ANSWERS=['A design visit lasts about one hour','Our showroom is open Monday to Saturday','fully insulated','ten year structural warranty'];
  const markersFor=(cls:string,i:number)=>cls==='instant'?[INSTANT_ANSWERS[i%INSTANT_ANSWERS.length]]:cls==='own_question'?['How soon would you like it installed?']:[FOLLOW_UP,'I will check that with the team'];
  const browserSend=async(page:any,text:string,markers:string[])=>{
   await page.locator('textarea').fill(text);
   // Plain text, not a compiled function: tsx adds helpers to compiled functions that do not exist in the page.
   // Assistant bubbles are the conversation log's left-hand bubbles (rounded-bl-sm); the widget's own holding line
   // carries data-holding.
   await page.evaluate(`(()=>{const markers=${JSON.stringify(markers)};const w=window;
    const log=document.querySelector('[role=log]');const box=document.querySelector('textarea');
    const count=()=>{const t=log.innerText;return markers.reduce((n,m)=>n+t.split(m).length-1,0);};
    const bubbles=()=>log.querySelectorAll('.rounded-bl-sm').length;const holding=()=>!!log.querySelector('[data-holding]');
    const before=count(),agents=bubbles();w.__bench={start:0,first:0,useful:0,full:0};const b=w.__bench;
    box.addEventListener('keydown',e=>{if(e.key==='Enter'&&!b.start)b.start=performance.now();},{capture:true,once:true});
    const watch=()=>{if(b.start){const now=performance.now();
      if(!b.first&&(bubbles()>agents||holding()))b.first=now;
      if(!b.useful&&count()>before){b.useful=now;if(!b.first)b.first=now;}
      if(b.useful&&!b.full&&!holding()&&!box.readOnly){b.full=now;return;}}
     requestAnimationFrame(watch);};requestAnimationFrame(watch);})()`);
   await page.locator('textarea').press('Enter');
   await page.waitForFunction('window.__bench.full>0',null,{timeout:60000});
   const b:any=await page.evaluate('window.__bench');
   return {first:b.first-b.start,useful:b.useful-b.start,full:b.full-b.start};
  };
  const browserSample=(buffered:boolean)=>async(cls:string,i:number):Promise<Sample>=>{
   const path=buffered?'typed_browser_buffered':'typed_browser';
   await browserSetup();
   const context=await browser.newContext();const page=await context.newPage();
   try{
    await page.route('**/api/functions/**',async(route:any)=>{try{
     // Unbuffered: the whole round trip is added before the request goes on, and the response is not intercepted, so a
     // streamed or pushed response reaches the page as it is sent. Buffered: route.fetch reads the whole response before
     // the page gets any of it (a proxy that buffers until the response has ended, such as IIS ARR with buffering on).
     if(!buffered){await sleep(rtt());await route.continue();return;}
     const half=rtt()/2;await sleep(half);const response=await route.fetch();
     if(buffered&&/chatWithAgent|converseWithAgent/.test(route.request().url())){
      const body:any=await response.json().catch(()=>null);
      if(body?.partial){
       // Hold the early reply until the turn has finished, as a proxy that buffers the response would.
       const sent=JSON.parse(route.request().postData()||'{}');
       for(let n=0;n<600;n++){const r=await post(route.request().url().includes('converse')?'converseWithAgent':'chatWithAgent',{...sent,earlyAnswer:undefined,conversationId:body.conversationId,sessionToken:body.sessionToken},'10.91.0.1');if(!(r.status===409&&r.data?.pending)&&!r.data?.partial)break;await sleep(50);}
      }
     }
     await sleep(half);await route.fulfill({response});
    }catch{/* the page closed mid-request */}});
    // Loading the widget is set-up, not timed: on a busy machine (the full test suite) a load can be slow, so it gets
    // 120 s and one retry. The timed turn itself is never retried.
    for(let attempt=0;;attempt++){
     try{await page.goto(widgetOrigin+'/widget?key='+encodeURIComponent(tenant.key),{waitUntil:'domcontentloaded',timeout:120000});await page.locator('textarea').waitFor({timeout:120000});break;}
     catch(error){if(attempt>=1)throw error;}
    }
    if(cls==='own_question')await browserSend(page,QUESTIONS.plain[i%QUESTIONS.plain.length],markersFor('plain',i));
    const list=(QUESTIONS as any)[cls];
    const t=await browserSend(page,list[i%list.length],markersFor(cls,i));
    const conversationId=await page.evaluate(`(()=>{try{return JSON.parse(sessionStorage.getItem(${JSON.stringify('detent_session_'+tenant.key)})||'{}').id||'';}catch{return '';}})()`);
    const trace=conversationId?await lastTrace(conversationId):{};
    return {path,cls,first:t.first,useful:t.useful,full:t.full,holding:t.first<t.useful,live_rounds:liveRounds(trace),stages:stagesOf(trace),server_ms:Number(trace?.timings?.answer_ready_ms)||null,delivery:String(trace.delivery||''),engine:String(trace.engine||''),ok:t.first>0&&t.useful>0};
   }finally{await context.close().catch(()=>{});}
  };

  // Voice, Live (the default): a real call is started through manageLiveVoice; the Realtime side connection is a fake
  // socket that plays the model's events with profiled timings. The real brain runs the real tools and saves both
  // sides. Timed from the visitor's actual end of speech: the turn-detection silence (live_voice.vad_silence_ms) is
  // included, as the visitor waits through it. Instant replies are given to Live in its instructions, so Live speaks them
  // with no lookup; an answer to Live's own question saves the detail and speaks the next question in one response; a
  // question gets a lookup, with a spoken holding line in the same first response when live_voice.holding_with_lookup
  // (Live is given the short holding lines, 08/12/2026), then the answer after the lookup. holding_with_lookup is off by
  // default since 09/12/2026: with the server holding line on, Live is told not to say its own, and the server asks for
  // one as soon as the lookup starts (response.output_item.added for the tool call). When Live has not begun its
  // reply 700 ms after the speech stopped (slow_first), the server asks for a holding line from the rotation as an
  // out-of-band response (live-brain-voice.ts, 09/12/2026); the fake model answers it after its own time to first audio,
  // and the turn's first response is whichever is heard first. Nothing is heard sooner than that: there is no local clip.
  let starting:Promise<void>=Promise.resolve();
  // Build six speed (15/12/2026): the call's status channel is now driven too, through the real manageLiveVoice status
  // action and server/runtime/live-voice.ts, with half the network round trip each way. That is how the browser
  // receives the pre-recorded holding clips once when the call opens, each holding cue, and an instant reply's recorded
  // clips. A local clip is heard when its cue or clip reaches the browser plus live_voice.local_clip_start_ms (and, for
  // an instant reply's clips, their transfer at network.downlink_kbps). Every event from OpenAI reaches the server
  // live_voice.sideband_one_way_ms after OpenAI sends it; Live's own audio is timed from OpenAI's end of speech as before.
  const vadSilence=async()=>{const set=profile.live_voice.vad_silence_ms;if(Number.isFinite(set))return Number(set);
   const {liveTurnDetection}=await import('../server/runtime/live-brain-voice.ts');return Number((liveTurnDetection('speakerphone') as any).silence_duration_ms)||650;};
  const statusChannel=(start:any,addr:string)=>{
   const state={holdingLoaded:false,cueAfter:0,after:0,audioAfter:0,audioGeneration:0,closed:false,arrivals:[] as {at:number,kind:'holding'|'instant',released:number}[],
    led:profile.live_voice.browser_led===true||process.env.LIVE_VOICE_BROWSER_HOLDING_MS!==undefined,afterMs:NaN,order:0,stops:[] as number[]};
   let wake:()=>void=()=>{};const loaded=new Promise<void>(resolve=>{wake=resolve;});
   const loop=(async()=>{
    while(!state.closed){
     await sleep(rtt()/2);if(state.closed)break;
     const r=await post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'status',id:start.data.id,secret:start.data.secret,conversationId:start.data.conversationId,sessionToken:start.data.sessionToken,
      after:state.after,audioAfter:state.audioAfter,audioGeneration:state.audioGeneration,waitMs:4000,holdingLoaded:state.holdingLoaded,cueAfter:state.cueAfter,...(state.led?{holdingLed:true}:{})},addr).catch(()=>null);
     const released=performance.now();
     if(!r||r.status!==200||r.data?.closed){if(!state.closed)await sleep(50);if(r?.data?.closed)break;continue;}
     const data=r.data;await sleep(rtt()/2);const at=performance.now();
     for(const turn of data.turns||[])state.after=Math.max(state.after,Number(turn.seq)||0);
     if(Array.isArray(data.holdingClips)&&data.holdingClips.length&&!state.holdingLoaded){state.holdingLoaded=true;state.afterMs=Number(data.holdingAfterMs);state.order=(data.holdingOrder||[]).length;wake();}
     const fresh=(data.audioClips||[]).filter((clip:any)=>clip.seq>state.audioAfter&&clip.generation===data.audioGeneration);
     if(data.audioGeneration!==undefined)state.audioGeneration=data.audioGeneration;
     if(fresh.length){state.audioAfter=Math.max(...fresh.map((clip:any)=>clip.seq));const bytes=String(fresh[0].audio||'').length*0.75;
      state.arrivals.push({at:at+bytes*8/Math.max(1,profile.network.downlink_kbps)+jitter(profile.live_voice.local_clip_start_ms),kind:'instant',released});}
     if(data.holdingCue&&Number(data.holdingCue.seq)>state.cueAfter){state.cueAfter=Number(data.holdingCue.seq);
      if(data.holdingCue.n>=0&&!fresh.length)state.arrivals.push({at:at+jitter(profile.live_voice.local_clip_start_ms),kind:'holding',released});
      else if(data.holdingCue.n<0)state.stops.push(at);}
    }
   })();
   return {state,loop,loaded,close:()=>{state.closed=true;}};
  };
  const liveVoiceSample=async(cls:string,i:number):Promise<Sample>=>{
   const lv=profile.live_voice;const addr=nextIp();const vad=await vadSilence();
   const fail=(error:string):Sample=>({path:'live_voice',cls,first:NaN,useful:NaN,full:null,holding:false,server_ms:null,delivery:'',engine:'',ok:false,error});
   // Starts are taken one at a time so each call is paired with its own side connection; the turns then overlap.
   let release:()=>void=()=>{};const previous=starting;starting=new Promise<void>(resolve=>{release=resolve;});await previous;
   const before=sockets.length;
   const start=await post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'start',sdp:'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'},addr);
   const socket=sockets[before];release();
   if(start.status!==200||!socket)return fail('start '+start.status+' '+String(start.data?.error||'').slice(0,80));
   await socket.opened;
   const emit=(event:any)=>socket.emit('message',Buffer.from(JSON.stringify(event)));
   const channel=statusChannel(start,addr);
   // The server's holding line on a slow turn (live-brain-voice.ts): an out-of-band response the model answers like any
   // other, after its own time to first audio (live_voice.ttfa_ms). It is heard when its audio starts.
   let speechEnd=0,holdingHeard=NaN,holdingN=0,transcriptAt=0,engageRelease=NaN,browserStop=NaN;const cancelledIds=new Set<string>();
   // Browser-led holding, replayed as the widget does it (src/lib/liveVoice.js): the line starts holdingAfterMs after
   // speech_stopped reaches the widget, unless by then Live's audio or a reply clip has started there, or a stop cue
   // from the server has arrived. Returns when it was heard (from the end of speech) and how much of it played before
   // the answer started, or NaN when it did not play.
   const browserHolding=(answer:number)=>{const st=channel.state;
    if(!st.led||!st.holdingLoaded||!st.order||!Number.isFinite(st.afterMs)||!Number.isFinite(browserStop))return {at:NaN,played:NaN};
    const fire=browserStop+st.afterMs;
    if(Number.isFinite(answer)&&answer-jitter(lv.playout_ms)<=fire)return {at:NaN,played:NaN};
    if(st.stops.some(at=>at-speechEnd>=0&&at-speechEnd<=fire))return {at:NaN,played:NaN};
    const at=fire+jitter(lv.local_clip_start_ms);if(Number.isFinite(answer)&&answer<=at)return {at:NaN,played:NaN};
    return {at,played:Number.isFinite(answer)?Math.min(lv.holding_clip_ms,answer-at):lv.holding_clip_ms};};
   // Engage's own time on a Live voice instant reply: from the visitor's transcript reaching Engage to Engage asking Live
   // to say the approved reply word for word (the forced instant response.create), or to Engage releasing the reply's
   // recorded clips to the browser (the status reply that carries them). No provider time is in it.
   // localReply: Engage played this turn's instant reply from its recorded clips (it then adds the words to Live's
   // conversation as Live's own reply, conversation.item.create with role assistant, instead of forcing a response).
   let localReply=false;
   socket.watch=(event:any)=>{if(event?.type==='response.cancel'&&event.response_id)cancelledIds.add(String(event.response_id));
    if(event?.type==='conversation.item.create'&&event.item?.role==='assistant'&&transcriptAt)localReply=true;
    if(event?.type==='response.create'&&event.response?.metadata?.kind==='instant'&&transcriptAt&&!Number.isFinite(engageRelease))engageRelease=performance.now()-transcriptAt;
    if(event?.type!=='response.create'||event.response?.metadata?.kind!=='holding')return;const turnEnd=speechEnd,hid='h'+(++holdingN);
    void (async()=>{await sleep(jitter(lv.sideband_one_way_ms));emit({type:'response.created',response:{id:hid,status:'in_progress',metadata:event.response.metadata}});await sleep(jitter(lv.ttfa_ms));
     // A holding response cancelled before its audio started is never heard.
     if(cancelledIds.has(hid)){emit({type:'response.done',response:{id:hid,status:'cancelled',metadata:event.response.metadata,output:[]}});return;}
     if(turnEnd===speechEnd&&!Number.isFinite(holdingHeard))holdingHeard=performance.now()-turnEnd+jitter(lv.playout_ms);
     emit({type:'output_audio_buffer.started',response_id:hid});
     emit({type:'response.done',response:{id:hid,status:'completed',metadata:event.response.metadata,output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'One moment while I check.'}]}]}});
     emit({type:'output_audio_buffer.stopped',response_id:hid});})();};
   const stop=()=>post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'stop',id:start.data.id,secret:start.data.secret,conversationId:start.data.conversationId,sessionToken:start.data.sessionToken},addr).catch(()=>null);
   // A clip from this turn heard in the browser (holding line or instant reply), relative to the end of speech.
   const local=(kind:'holding'|'instant')=>{const hit=channel.state.arrivals.find(a=>a.kind===kind&&a.at>=speechEnd);return hit?hit.at-speechEnd:NaN;};
   const localRelease=()=>{const hit=channel.state.arrivals.find(a=>a.kind==='instant'&&a.at>=speechEnd);return hit?hit.released:NaN;};
   const turn=async(text:string,kind:'speak'|'lookup'|'save',n:number)=>{
    // The visitor stops talking; turn detection waits for the silence, then commits the speech. The server hears of it
    // one side-connection trip later; Live's own reply is timed from OpenAI's end of speech (vadAt).
    speechEnd=performance.now();holdingHeard=NaN;localReply=false;await sleep(jitter(vad));const vadAt=performance.now();
    // The widget hears speech_stopped on its own data channel, half a round trip after OpenAI sends it.
    browserStop=vadAt-speechEnd+jitter(profile.network.rtt_ms/2);
    await sleep(jitter(lv.sideband_one_way_ms));
    emit({type:'input_audio_buffer.speech_stopped'});emit({type:'input_audio_buffer.committed'});
    if(lv.transcript_ms>0)await sleep(jitter(lv.transcript_ms));
    transcriptAt=performance.now();engageRelease=NaN;
    emit({type:'conversation.item.input_audio_transcription.completed',transcript:text});
    const id='r'+n,ttfa=SLOW_FIRST.has(text)?lv.slow_first_ttfa_ms:lv.ttfa_ms;
    const untilModel=async(ms:number)=>{await sleep(Math.max(0,vadAt+jitter(ms)-performance.now()));};
    const heard=()=>performance.now()-speechEnd+jitter(lv.playout_ms);
    const firstOf=(...values:number[])=>Math.min(...values.map(v=>Number.isFinite(v)?v:Infinity));
    if(kind==='speak'){
     await untilModel(ttfa);
     // An instant reply played from its recorded clips: Live's own reply was cancelled before its audio, so the answer
     // is the clip; otherwise Live's (or the forced reply's) audio as before.
     if(localReply){
      for(let w=0;w<40&&!Number.isFinite(local('instant'));w++)await sleep(25);
      const heardClip=local('instant');const rel=localRelease();if(Number.isFinite(rel)&&!Number.isFinite(engageRelease))engageRelease=rel-transcriptAt;
      if(Number.isFinite(heardClip)){emit({type:'response.done',response:{id,status:'cancelled',output:[]}});
       return {first:firstOf(heardClip,holdingHeard,local('holding')),useful:heardClip,rounds:1,tool:null as number|null};}
     }
     const first=heard();emit({type:'output_audio_buffer.started',response_id:id});
     emit({type:'response.done',response:{id,status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'Our showroom is open Monday to Saturday, 9am to 5pm.'}]}]}});
     emit({type:'output_audio_buffer.stopped'});return {first:firstOf(first,holdingHeard,local('holding')),useful:first,rounds:1,tool:null as number|null};
    }
    const name=kind==='lookup'?'search_knowledge':'record_details';
    const args=kind==='lookup'?{query:text}:{details:text};
    const replied=new Promise<number>(resolve=>{socket.onSend=(event:any)=>{if(event.type==='response.create'&&!event.response){socket.onSend=null;resolve(performance.now());}};});
    // Saving a detail is said in the same response ("Lovely, and how soon...?"): its audio is the answer.
    if(kind==='save'){await untilModel(ttfa);const first=heard();emit({type:'output_audio_buffer.started',response_id:id});
     await sleep(jitter(Math.max(0,lv.tool_call_ms-lv.ttfa_ms)));
     emit({type:'response.done',response:{id,status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'Lovely. How soon would you like it installed?'}]},{type:'function_call',name,call_id:'c'+n,arguments:JSON.stringify(args)}]}});
     emit({type:'output_audio_buffer.stopped'});return {first:firstOf(first,holdingHeard,local('holding')),useful:first,rounds:1,tool:null as number|null};}
    // A lookup: the holding line is spoken at the start of the first response, the function call ends it.
    let first=NaN;
    if(lv.holding_with_lookup){await untilModel(ttfa);first=heard();emit({type:'output_audio_buffer.started',response_id:id});await sleep(jitter(Math.max(0,lv.tool_call_ms-lv.ttfa_ms)));}
    // Without its own holding line (Live is told not to say one while the server's is on), the first response starts with
    // the tool call itself, which the server sees as it begins (response.output_item.added).
    else{await untilModel(ttfa);emit({type:'response.output_item.added',response_id:id,item:{type:'function_call',name,call_id:'c'+n}});await sleep(jitter(Math.max(0,lv.tool_call_ms-lv.ttfa_ms)));}
    await sleep(jitter(lv.sideband_one_way_ms));
    // Server time on the Live voice path: from the tool call reaching Engage to Engage asking Live for the answer
    // (response.create), which covers the transcript wait, the real lookup and the function output.
    const asked=performance.now();
    emit({type:'response.done',response:{id,status:'completed',output:[...(lv.holding_with_lookup?[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'Let me check that for you.'}]}]:[]),{type:'function_call',name,call_id:'c'+n,arguments:JSON.stringify(args)}]}});
    if(lv.holding_with_lookup)emit({type:'output_audio_buffer.stopped'});
    const sent=await Promise.race([replied,sleep(15000).then(()=>NaN)]);
    if(!Number.isFinite(sent))return {first:NaN,useful:NaN,rounds:2,tool:null};
    await sleep(jitter(lv.sideband_one_way_ms));await sleep(jitter(lv.ttfa_ms));
    const useful=heard();emit({type:'output_audio_buffer.started',response_id:id+'b'});
    emit({type:'response.done',response:{id:id+'b',status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_audio',transcript:'Here is what I found.'}]}]}});
    emit({type:'output_audio_buffer.stopped'});
    return {first:firstOf(first,useful,holdingHeard,local('holding')),useful,rounds:2,tool:sent-asked};
   };
   try{
    // The visitor speaks after the greeting: by then the browser holds the call's holding clips (when it has any).
    await Promise.race([channel.loaded,sleep(1500)]);await sleep(50);
    if(cls==='own_question')await turn(QUESTIONS.plain[i%QUESTIONS.plain.length],'lookup',0);
    const list=(QUESTIONS as any)[cls];
    const t=await turn(list[i%list.length],cls==='instant'?'speak':cls==='own_question'?'save':'lookup',1);
    if(!Number.isFinite(t.useful))return fail('no response.create from the server');
    // The first thing heard by the answer's own audio or clip: a browser-led holding line can only come before it.
    const bh=browserHolding(t.useful);if(Number.isFinite(bh.at))t.first=Math.min(t.first,bh.at);
    const cut=Number.isFinite(bh.at)&&bh.played<lv.holding_clip_ms;
    return {path:'live_voice',cls,first:t.first,useful:t.useful,full:null,holding:t.first<t.useful,live_rounds:t.rounds,stages:{...(t.tool===null?{}:{server_tool_to_response_create_ms:Math.round(t.tool)}),...(Number.isFinite(engageRelease)?{engage_release_ms:Math.round(engageRelease)}:{}),
     ...(Number.isFinite(bh.at)?{holding_played_ms:Math.round(bh.played),holding_cut:cut?1:0}:{})},server_ms:t.tool===null?null:Math.round(t.tool),delivery:cls==='instant'?(localReply?'instant_clip':'live_instructions'):'live',engine:'live',ok:true};
   }finally{channel.close();await sleep(20);await stop();await channel.loop.catch(()=>null);}
  };
  // Voice start-up (15/12/2026): from the press of Start voice conversation to ready (the visitor can speak and be heard)
  // and to the greeting's first audio. The browser's steps are replayed from voice_startup; the API's start (every
  // check, the conversation, the call's instructions and tools) runs for real, with OpenAI creating the call
  // (call_create_ms) and the side connection opening (sideband_open_ms) replayed in the transport stub.
  const startupSample=async(_cls:string,_i:number):Promise<Sample>=>{
   const vs=profile.voice_startup,lv=profile.live_voice;const addr=nextIp();
   const fail=(error:string):Sample=>({path:'voice_startup',cls:'startup',first:NaN,useful:NaN,full:null,holding:false,server_ms:null,delivery:'',engine:'',ok:false,error});
   // Starts are taken one at a time so the call is paired with its own side connection; the clock starts after that
   // wait, which is the bench's own and not part of a visitor's start-up.
   let release:()=>void=()=>{};const previous=starting;starting=new Promise<void>(resolve=>{release=resolve;});await previous;
   const pressed=performance.now();
   await sleep(jitter(vs.get_user_media_ms));await sleep(jitter(vs.ice_gather_ms));
   const before=sockets.length;
   await sleep(rtt()/2);const serverStart=performance.now();
   const start=await post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'start',sdp:'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\n'},addr);
   const serverMs=performance.now()-serverStart;const socket=sockets[before];release();
   if(start.status!==200||!socket)return fail('start '+start.status+' '+String(start.data?.error||'').slice(0,80));
   const greeted=new Promise<number>(resolve=>{socket.watch=(event:any)=>{if(event?.type==='response.create'&&/Greet the visitor/.test(String(event.response?.instructions||'')))resolve(performance.now());};});
   try{
    await sleep(rtt()/2);await sleep(jitter(vs.webrtc_connect_ms));await sleep(jitter(vs.session_created_ms));
    const ready=performance.now()-pressed;
    await sleep(rtt()/2);
    await post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'ready',id:start.data.id,secret:start.data.secret,conversationId:start.data.conversationId,sessionToken:start.data.sessionToken},addr);
    const sent=await Promise.race([greeted,sleep(6000).then(()=>NaN)]);
    if(!Number.isFinite(sent))return fail('no greeting asked for');
    await sleep(Math.max(0,sent-performance.now()));await sleep(jitter(lv.sideband_one_way_ms));await sleep(jitter(vs.greeting_ttfa_ms));
    const greeting=performance.now()-pressed+jitter(lv.playout_ms);
    return {path:'voice_startup',cls:'startup',first:ready,useful:greeting,full:null,holding:false,server_ms:Math.round(serverMs),delivery:'live',engine:'live',ok:true,stages:{engage_release_ms:Math.round(serverMs)}};
   }finally{await post('manageLiveVoice',{key:tenant.key,hostOrigin:ORIGIN,action:'stop',id:start.data.id,secret:start.data.secret,conversationId:start.data.conversationId,sessionToken:start.data.sessionToken},addr).catch(()=>null);}
  };

  const runners:Record<string,(cls:string,i:number)=>Promise<Sample>>={typed:typedSample,typed_browser:browserSample(false),typed_browser_buffered:browserSample(true),converse:converseSample,live_voice:liveVoiceSample,voice_startup:startupSample};
  const results:Sample[]=[];
  for(const path of paths)for(const cls of PATH_CLASSES[path]||CLASSES){
   const queue=Array.from({length:samples},(_,i)=>i);
   // Browser pages are heavy: at most browserConcurrency at once, so the browser itself does not become the bottleneck.
   const lanes=path.startsWith('typed_browser')?Math.min(concurrency,browserConcurrency):concurrency;
   await Promise.all(Array.from({length:Math.max(1,lanes)},async()=>{for(let i=queue.shift();i!==undefined;i=queue.shift())results.push(await runners[path](cls,i).catch((e:any):Sample=>({path,cls,first:NaN,useful:NaN,full:null,holding:false,server_ms:null,delivery:'',engine:'',ok:false,error:String(e?.message||e).slice(0,120)})));}));
  }
  if(browser)await browser.close().catch(()=>{});if(viteServer)await viteServer.close().catch(()=>{});
  server.close();
  return report(results,profile,{samples,concurrency,browserConcurrency,seed});
 }finally{
  console.error=quiet;
  try{const store=await import('../server/runtime/store.ts');await store.closeDatabase?.();}catch{/* closed */}
  rmSync(dir,{recursive:true,force:true});
 }
}

// One row per path and reply type: first response, first useful answer and full answer at p50 and p95, the share of
// turns that needed a holding line, and the turns with nothing seen or heard by 2 s. Pass or fail is on the judged
// time (JUDGED_ON): the first useful answer for instant replies, the first response for everything else.
export const NOTHING_BY_MS=2000;
export function report(results:Sample[],profile:any,run:any){
 const rows:any[]=[];
 for(const path of [...new Set(results.map(r=>r.path))])for(const cls of [...CLASSES,'startup']){
  const set=results.filter(r=>r.path===path&&r.cls===cls);if(!set.length)continue;
  const good=set.filter(r=>r.ok&&Number.isFinite(r.first)&&Number.isFinite(r.useful));
  const pick=(key:'first'|'useful'|'full')=>good.map(r=>r[key]).filter((v):v is number=>Number.isFinite(v as number));
  const judged=JUDGED_ON[cls],target=targetFor(path,cls),values=pick(judged),p95=percentile(values,95);
  const deliveries:Record<string,number>={};for(const r of set)deliveries[r.delivery||'none']=(deliveries[r.delivery||'none']||0)+1;
  const rounds:Record<string,number>={};for(const r of set)if(r.live_rounds!==undefined)rounds[String(r.live_rounds)]=(rounds[String(r.live_rounds)]||0)+1;
  const stages:any={};for(const key of STAGES){const v=set.map(r=>r.stages?.[key]).filter((x:any)=>Number.isFinite(x));if(v.length){stages[key.replace(/_ms$/,'_p50_ms')]=percentile(v,50);stages[key.replace(/_ms$/,'_p95_ms')]=percentile(v,95);if(key==='engage_release_ms')stages.engage_release_samples=v.length;}}
  const server=set.map(r=>r.server_ms).filter((v):v is number=>Number.isFinite(v as number));
  const stat=(key:'first'|'useful'|'full')=>{const v=pick(key);return {p50_ms:percentile(v,50),p95_ms:percentile(v,95)};};
  rows.push({path,cls,label:CLASS_LABEL[cls],samples:set.length,failed:set.length-good.length,judged_on:judged,target_ms:target,
   first:stat('first'),useful:stat('useful'),full:stat('full'),
   holding_rate:good.length?Math.round(good.filter(r=>r.holding).length/good.length*100):null,
   nothing_by_2s:good.filter(r=>r.first>NOTHING_BY_MS).length,
   p50_ms:percentile(values,50),p95_ms:p95,server_p95_ms:percentile(server,95),live_rounds:rounds,stages,
   // Browser-led holding lines heard this row, and how many were cut short by the answer (holding_played_ms: how much of
   // each line was heard).
   holding_lines:set.filter(r=>Number.isFinite(r.stages?.holding_played_ms)).length,holding_cut:set.filter(r=>r.stages?.holding_cut===1).length,
   status:p95===null||good.length<set.length?'invalid':p95<=target?'pass':'fail',deliveries,errors:[...new Set(set.filter(r=>!r.ok).map(r=>r.error))].slice(0,3)});
 }
 return {profile:profile.name,run,targets:TARGETS,rows,provider_calls:providerCalls.reduce((acc:any,c)=>{acc[c.kind]=(acc[c.kind]||0)+1;return acc;},{})};
}

const PATH_LABEL:Record<string,string>={voice_startup:'Voice start-up (Live)',typed_browser:'Typed, Chromium',typed_browser_buffered:'Typed, Chromium, buffering proxy',typed:'Typed, no browser (widget requests)',converse:'Voice, converseWithAgent',live_voice:'Voice, Live (default)'};
export function table(result:any){
 const s=(ms:number|null)=>ms===null?'n/a':(ms/1000).toFixed(2)+' s',pair=(x:any)=>s(x.p50_ms)+' / '+s(x.p95_ms);
 const lines=['| Path | Reply type | Samples | First response p50 / p95 | First useful answer p50 / p95 | Full answer p50 / p95 | Target (judged on) | Result | Holding line needed | Nothing by 2 s | Server p95 | Live rounds |','|---|---|---|---|---|---|---|---|---|---|---|---|'];
 for(const r of result.rows)lines.push('| '+(PATH_LABEL[r.path]||r.path)+' | '+r.label+' | '+r.samples+(r.failed?' ('+r.failed+' failed)':'')+' | '+pair(r.first)+' | '+pair(r.useful)+' | '+(r.full.p50_ms===null?'n/a':pair(r.full))+' | '+s(r.target_ms)+' ('+(r.judged_on==='useful'?'answer':'first response')+') | '+r.status.toUpperCase()+' | '+(r.holding_rate===null?'n/a':r.holding_rate+'%')+' | '+r.nothing_by_2s+' | '+(r.server_p95_ms===null?'n/a':r.server_p95_ms+' ms')+' | '+(Object.entries(r.live_rounds||{}).map(([k,v])=>k+': '+v).join(', ')||'n/a')+' |');
 const cuts=result.rows.filter((r:any)=>r.holding_lines);
 if(cuts.length){lines.push('','| Path | Reply type | Holding lines heard (browser-led) | Cut short by the answer | Heard before the cut p50 / p95 |','|---|---|---|---|---|');
  for(const r of cuts)lines.push('| '+(PATH_LABEL[r.path]||r.path)+' | '+r.label+' | '+r.holding_lines+' | '+r.holding_cut+' | '+s(r.stages.holding_played_p50_ms??null)+' / '+s(r.stages.holding_played_p95_ms??null)+' |');}
 return lines.join('\n');
}

if(import.meta.url===new URL('file://'+process.argv[1]).href&&process.argv.includes('--print-profile')){process.stdout.write(JSON.stringify(DEFAULT_PROFILE,null,1)+'\n');process.exit(0);}
if(import.meta.url===new URL('file://'+process.argv[1]).href){
 const arg=(name:string,fallback:string)=>{const i=process.argv.indexOf('--'+name);return i<0?fallback:process.argv[i+1];};
 const result=await runBench({samples:Number(arg('samples','20')),concurrency:Number(arg('concurrency','4')),browserConcurrency:Number(arg('browser-concurrency','5')),profilePath:arg('profile',''),paths:arg('paths','typed_browser,typed_browser_buffered,typed,converse,live_voice').split(',').map(s=>s.trim()).filter(Boolean),seed:Number(arg('seed','1'))});
 const out=arg('out','');if(out)writeFileSync(out,JSON.stringify(result,null,1));
 if(process.argv.includes('--json'))process.stdout.write(JSON.stringify(result)+'\n');
 else console.log('Profile: '+result.profile+'\n\n'+table(result)+'\n\nProvider calls replayed: '+JSON.stringify(result.provider_calls));
 process.exit(0);
}
