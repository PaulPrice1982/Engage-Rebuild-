// Speed plan step 4: how big is the main answer prompt, part by part? Builds the real answer prompt for the synthetic
// cases in evaluation/prompt-size-cases.mjs (no network, no keys, no customer data), before and after the lean-prompt
// change, and reports characters and approximate tokens (characters / 4, not a tokenizer count) for each part:
// instructions, persona and profile, guardrails, passages, history and schema.
//   node --import tsx scripts/prompt-size-report.mjs              plain table
//   node --import tsx scripts/prompt-size-report.mjs --markdown   tables for docs/CRITICAL_PATH.md
import {pathToFileURL} from 'node:url';
import {sizeReport,approxTokens} from '../evaluation/prompt-size-cases.mjs';

export const PARTS=['instructions','profile','guardrails','passages','history','schema','total'];
const LABELS={instructions:'Instructions',profile:'Persona and profile',guardrails:'Guardrails',passages:'Passages',history:'History and question',schema:'Schema',total:'Total'};
const n=value=>Number(value).toLocaleString('en-GB');
const pct=(before,after)=>before?Math.round((before-after)/before*1000)/10:0;

export function summarise(rows=sizeReport()){
 // Cases with no passages make no answer call in chatWithAgent, so they are listed but left out of the totals.
 const called=rows.filter(row=>row.before.records>0);
 const sum=(side,part)=>called.reduce((total,row)=>total+row[side].chars[part],0);
 const parts=Object.fromEntries(PARTS.map(part=>[part,{before:sum('before',part),after:sum('after',part)}]));
 return {rows,called:called.length,parts,reduction:pct(parts.total.before,parts.total.after)};
}

export function markdown(summary=summarise()){
 const lines=['| Case | Type | Records before | Records after | Characters before | Characters after | Approx. tokens before | Approx. tokens after | Cut |','| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'];
 for(const row of summary.rows){
  const note=row.before.records?'':' (no answer call)';
  lines.push(`| ${row.id}${note} | ${row.kind}${row.channel==='voice'?', voice':''} | ${row.before.records} | ${row.after.records} | ${n(row.before.chars.total)} | ${n(row.after.chars.total)} | ${n(approxTokens(row.before.chars.total))} | ${n(approxTokens(row.after.chars.total))} | ${pct(row.before.chars.total,row.after.chars.total)}% |`);
 }
 lines.push('','| Part (all cases with an answer call) | Characters before | Characters after | Approx. tokens before | Approx. tokens after | Cut |','| --- | ---: | ---: | ---: | ---: | ---: |');
 for(const part of PARTS){const {before,after}=summary.parts[part];lines.push(`| ${LABELS[part]} | ${n(before)} | ${n(after)} | ${n(approxTokens(before))} | ${n(approxTokens(after))} | ${pct(before,after)}% |`);}
 return lines.join('\n');
}

export function plain(summary=summarise()){
 const lines=[`Answer prompt size, ${summary.rows.length} synthetic cases (${summary.called} with an answer call). Tokens are approximate (characters / 4).`,''];
 for(const row of summary.rows)lines.push(`${row.id.padEnd(18)} ${String(row.before.records).padStart(3)} -> ${String(row.after.records).padStart(3)} records  ${n(row.before.chars.total).padStart(7)} -> ${n(row.after.chars.total).padStart(7)} chars  (${pct(row.before.chars.total,row.after.chars.total)}% smaller)`);
 lines.push('');
 for(const part of PARTS){const {before,after}=summary.parts[part];lines.push(`${LABELS[part].padEnd(22)} ${n(before).padStart(8)} -> ${n(after).padStart(8)} chars  ~${n(approxTokens(before))} -> ~${n(approxTokens(after))} tokens  (${pct(before,after)}% smaller)`);}
 return lines.join('\n');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 console.log(process.argv.includes('--markdown')?markdown():plain());
}
