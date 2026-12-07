#!/usr/bin/env node
// Spec v3.1 PERF-01, PERF-02 and QQ-proof for VOICE: spoken answer onset per response class.
//
// Status: UNVERIFIED in the build environment. Real spoken onset needs real audio through ChatGPT Live (OpenAI Realtime),
// which the build environment cannot reach. Run this against the target environment after real voice calls.
//
// How voice timing is recorded. Every ChatGPT Live voice reply is saved with
//   turn_trace.timings.speech_end_to_audio_ms   end of the visitor's speech -> first audio of the reply (audible onset)
//   turn_trace.timings.answer_ready_ms          end of speech -> reply complete
//   turn_trace.timings.response_class           'instant' (an accepted quick reply answered with no lookup) or 'verified'
// A holding line is not counted as the answer: Live speaks the answer itself, and a turn that needed a lookup is the
// verified class. Deadlines: instant strictly < 1000 ms, verified strictly < 2000 ms.
//
// Steps (target environment):
//   1. Make real voice calls (a scripted caller or staff reading the question list) on a test workspace with accepted
//      quick replies, for the period being qualified.
//   2. Export the voice turn traces with the query printed by:  node scripts/load/voice-probe.mjs --sql [--since 2026-12-07]
//      and save the single JSON column of results to a file (one JSON object per line, or a JSON array).
//   3. Summarise:  node scripts/load/voice-probe.mjs --in traces.jsonl [--out voice-report.json]
// The report gives p50, p95, p99, max and deadline misses per class, the same shape as scripts/load/qualify.mjs.
import {readFileSync,writeFileSync} from 'node:fs';

const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);if(i<0)return fallback;const v=process.argv[i+1];return v===undefined||v.startsWith('--')?true:v;};
const DEADLINE={instant:1000,verified:2000};

if(arg('sql',false)){
 const since=String(arg('since','2026-12-07')).replace(/[^0-9-]/g,'');
 // Read-only. Returns timings only: no message text, no visitor details.
 console.log(`SELECT JSON_QUERY([data],'$.turn_trace.timings') AS timings
FROM [engage].[Message]
WHERE JSON_VALUE([data],'$.role')='agent'
  AND JSON_VALUE([data],'$.turn_trace.channel')='voice'
  AND JSON_VALUE([data],'$.turn_trace.engine')='live'
  AND [created_date]>='${since}'
  AND ISNULL(JSON_VALUE([data],'$.turn_trace.interrupted'),'false')<>'true';`);
 process.exit(0);
}

const input=arg('in','');
if(!input){console.error('Usage: --sql [--since YYYY-MM-DD] | --in traces.jsonl [--out report.json]');process.exit(2);}
const raw=readFileSync(String(input),'utf8').trim();
const rows=(raw.startsWith('[')?JSON.parse(raw):raw.split(/\r?\n/).filter(Boolean).map(line=>JSON.parse(line)))
 .map(row=>typeof row?.timings==='string'?JSON.parse(row.timings):(row?.timings||row));

const pct=(sorted,p)=>sorted.length?sorted[Math.min(sorted.length-1,Math.ceil(p/100*sorted.length)-1)]:null;
const summary={};
for(const cls of ['instant','verified']){
 const values=rows.filter(t=>(t?.response_class||'verified')===cls).map(t=>Number(t?.speech_end_to_audio_ms)).filter(Number.isFinite).sort((a,b)=>a-b);
 const missing=rows.filter(t=>(t?.response_class||'verified')===cls&&!Number.isFinite(Number(t?.speech_end_to_audio_ms))).length;
 summary['voice/'+cls]={turns:values.length,onset:{p50:pct(values,50),p95:pct(values,95),p99:pct(values,99),max:values.at(-1)??null},
  deadline_ms:DEADLINE[cls],deadline_misses:values.filter(v=>v>=DEADLINE[cls]).length,no_audio_recorded:missing};
}
const report={label:String(arg('label','voice-probe')),source:String(input),turns:rows.length,summary,
 note:'Audible onset measured server-side from provider speech events (speech stopped to first output audio). Network time from the provider to the visitor\'s speaker is not included.'};
console.log(JSON.stringify(summary,null,1));
if(arg('out',''))writeFileSync(String(arg('out')),JSON.stringify(report,null,1));
