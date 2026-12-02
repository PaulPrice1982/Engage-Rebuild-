// Speed plan step 4 pass bar: no case may move from correct to incorrect. Compares two runs recorded by
// scripts/compare-answer-models.mjs (same Dev workspace, same answer model, before and after the lean prompt) using the
// same scoring as the model comparison, and lists every case that was correct before and is not correct after.
//   node --import tsx scripts/lean-prompt-regressions.mjs --before <label> --after <label> [--cases evaluation/lean-prompt-cases.json]
// Exit code 0 means no regression; 1 means at least one; 2 means the runs could not be read.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadCases,RUNS_DIR} from './compare-answer-models.mjs';
import {scoreCase} from '../server/shared/model-comparison.ts';

export const LEAN_CASES='evaluation/lean-prompt-cases.json';
const root=new URL('../',import.meta.url);

// Returns the per-case comparison. A case missing from a run counts as incorrect, never as correct.
export function regressions(before,after,cases){
 const index=run=>new Map((run.results||[]).map(result=>[result.id,result]));
 const was=index(before),now=index(after),missing={answer:'',grounded:false,ms:null,error:'not run'};
 const rows=cases.map(testCase=>({id:testCase.id,before:scoreCase(testCase,was.get(testCase.id)||missing),after:scoreCase(testCase,now.get(testCase.id)||missing)}));
 return {
  regressed:rows.filter(row=>row.before.correct&&!row.after.correct),
  fixed:rows.filter(row=>!row.before.correct&&row.after.correct),
  correctBefore:rows.filter(row=>row.before.correct).length,
  correctAfter:rows.filter(row=>row.after.correct).length,
  cases:rows.length,
 };
}

const median=values=>{const sorted=values.filter(Number.isFinite).sort((a,b)=>a-b);return sorted.length?sorted[Math.floor((sorted.length-1)/2)]:null;};
export function summaryText(result,before,after){
 const lines=[`${result.cases} cases. Correct before: ${result.correctBefore}. Correct after: ${result.correctAfter}.`,
  `Median wall-clock time: before ${median((before.results||[]).map(item=>item.ms))??'n/a'} ms, after ${median((after.results||[]).map(item=>item.ms))??'n/a'} ms.`];
 if(result.regressed.length){lines.push('FAIL: correct before, incorrect after:');for(const row of result.regressed)lines.push(`- ${row.id}: missing ${JSON.stringify(row.after.missing)}, forbidden ${JSON.stringify(row.after.forbidden)}, grounding ${row.after.grounding_ok?'ok':'wrong'}${row.after.error?', error '+row.after.error:''}`);}
 else lines.push('PASS: no case moved from correct to incorrect.');
 if(result.fixed.length)lines.push('Incorrect before, correct after: '+result.fixed.map(row=>row.id).join(', ')+'.');
 return lines.join('\n');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const args=process.argv.slice(2),option=name=>{const at=args.indexOf('--'+name);return at>=0?args[at+1]:undefined;};
 try{
  const label=name=>{const value=option(name);if(!value||!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value))throw Error('Give --before and --after run labels.');return JSON.parse(readFileSync(new URL(RUNS_DIR+'/'+value+'.json',root),'utf8'));};
  const before=label('before'),after=label('after'),result=regressions(before,after,loadCases(option('cases')||LEAN_CASES));
  console.log(summaryText(result,before,after));
  process.exitCode=result.regressed.length?1:0;
 }catch(error){console.error(error.message);process.exitCode=2;}
}
