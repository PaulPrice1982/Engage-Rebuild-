// P2-02 voice turn timing: from the end of the visitor's speech to the first useful audible content, with holding
// comments ("Let me check that") measured separately so they never count as an answer. Stages are recorded on the
// server clock. Browser playback times arrive on the browser clock and are converted with the offset measured on
// the status request that carried them; that offset includes one-way network transit, so converted values are
// marked as estimates. Holds numbers and renderer names only.
export const TIMING_TURN_LIMIT=100;
export const P95_MIN_SAMPLE=100;

export function createTurnTimer({now=()=>Date.now()}:any={}){
 const turns:any[]=[],bySeq=new Map<number,{turn:any,kind:string}>();
 let current:any=null;
 const open=(source:string,at=now())=>{current={speech_end_at:at,speech_end_source:source,marks:{} as Record<string,number>,useful:null,holding:null,renderer:'',estimated:false};turns.push(current);if(turns.length>TIMING_TURN_LIMIT)turns.shift();return current;};
 const audible=(turn:any,kind:string,at:number,estimated:boolean)=>{
  if(!turn||!Number.isFinite(at))return;
  const key=kind==='holding'?'holding':'useful';
  if(turn[key]===null||at<turn[key]){turn[key]=at;if(key==='useful')turn.estimated=estimated;}
 };
 return {
  // The visitor stopped speaking. A provider speech-end event is preferred; a transcript arrival is the fallback.
  speechEnded(source='provider_vad',at=now()){open(source,at);},
  mark(name:string,at=now()){if(!current||(name==='transcript'&&current.marks.reply!==undefined))open('transcript_received',at);if(current.marks[name]===undefined)current.marks[name]=at;},
  // An exact clip was issued for the current turn; its audible start comes later from a receipt.
  issued(seq:number,kind:'useful'|'holding',renderer='exact'){if(!current)return;bySeq.set(seq,{turn:current,kind});if(kind==='useful'&&!current.renderer)current.renderer=renderer;while(bySeq.size>240)bySeq.delete(bySeq.keys().next().value);},
  // A native reply started playing; the provider reports this on the server clock.
  nativeStarted(at=now()){if(!current)return;if(!current.renderer)current.renderer='native';audible(current,'useful',at,false);},
  // Browser receipt for a clip: startedAt on the browser clock, offset = server clock minus browser clock.
  receipt(seq:number,startedAt:number,offsetMs:number){const entry=bySeq.get(seq);if(!entry||!Number.isFinite(startedAt)||!Number.isFinite(offsetMs))return;audible(entry.turn,entry.kind,startedAt+offsetMs,true);},
  // TECH-03: whether the reply was a simple one (instant, kept or fixed wording) or a grounded answer, for the budgets.
  classify(kind:'simple'|'grounded'){if(current&&!current.kind)current.kind=kind;},
  // How long the visitor has been waiting in the current turn, for elapsed-time-aware progress wording.
  sinceSpeechEnd(at=now()){return current&&current.marks.reply===undefined?Math.max(0,at-current.speech_end_at):0;},
  get turns(){return turns.map(turnRecord);},
 };
}

const span=(from:number|undefined,to:number|undefined)=>Number.isFinite(from)&&Number.isFinite(to)&&(to as number)>=(from as number)?Math.round((to as number)-(from as number)):null;

export function turnRecord(turn:any){
 const end=turn.speech_end_at,m=turn.marks||{};
 return {speech_end_source:turn.speech_end_source,renderer:turn.renderer||'',estimated:turn.estimated===true,kind:turn.kind||'',
  speech_end_to_transcript_ms:span(end,m.transcript),transcript_to_reply_ms:span(m.transcript??end,m.reply),
  reply_to_useful_audio_ms:span(m.reply,turn.useful??undefined),speech_end_to_useful_audio_ms:span(end,turn.useful??undefined),
  speech_end_to_holding_audio_ms:span(end,turn.holding??undefined)};
}

const percentile=(values:number[],p:number)=>{if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.min(sorted.length-1,Math.ceil(p/100*sorted.length)-1)];};

// Session or release summary. A p95 is reported only with at least 100 measured turns, as Phase 1 requires.
export function timingSummary(records:any[]){
 const useful=records.map(r=>r.speech_end_to_useful_audio_ms).filter((v:any)=>Number.isFinite(v));
 const holding=records.map(r=>r.speech_end_to_holding_audio_ms).filter((v:any)=>Number.isFinite(v));
 return {turns:records.length,useful_measured:useful.length,useful_p50_ms:percentile(useful,50),useful_p95_ms:useful.length>=P95_MIN_SAMPLE?percentile(useful,95):null,
  holding_measured:holding.length,holding_p50_ms:percentile(holding,50),estimated:records.some(r=>r.estimated),
  native_useful:records.filter(r=>r.renderer==='native').length,exact_useful:records.filter(r=>r.renderer==='exact').length,
  // Responsiveness dashboard: the individual timings (milliseconds only, last 200), so medians across sessions are exact.
  useful_samples:useful.slice(-200),holding_samples:holding.slice(-200),
  // TECH-03 latency budgets (measurement only): first audio by reply class, and each turn split into the network and
  // speech part (speech end to transcript, plus reply to audible audio) and the server part (model and tools).
  simple_samples:records.filter(r=>r.kind==='simple').map(r=>r.speech_end_to_useful_audio_ms).filter((v:any)=>Number.isFinite(v)).slice(-200),
  grounded_samples:records.filter(r=>r.kind==='grounded').map(r=>r.speech_end_to_useful_audio_ms).filter((v:any)=>Number.isFinite(v)).slice(-200),
  split_samples:records.filter(r=>Number.isFinite(r.speech_end_to_useful_audio_ms)&&Number.isFinite(r.transcript_to_reply_ms)).map(r=>({total_ms:r.speech_end_to_useful_audio_ms,server_ms:r.transcript_to_reply_ms,network_ms:Math.max(0,r.speech_end_to_useful_audio_ms-r.transcript_to_reply_ms)})).slice(-200)};
}
