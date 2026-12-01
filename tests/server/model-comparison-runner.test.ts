import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadCases,runCases,saveRun,loadRuns,buildReport,RUNS_DIR} from '../../scripts/compare-answer-models.mjs';

const cases=loadCases();
// Correct answers for every synthetic case, built from the same facts the cases use.
const good:Record<string,string>={
 'price-3x4':'The Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks.',
 'price-3x4-groundworks':'The Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks.',
 'price-4x5':'The Garden Studio 4x5 starts from £24,500 excluding VAT.',
 'price-4x5-vat':'No. The Garden Studio 4x5 starts from £24,500 excluding VAT.',
 'price-starting':'Our smallest is the Garden Studio 3x4, which starts from £18,000 excluding VAT.',
 'price-compare':'The 3x4 starts from £18,000 and the 4x5 from £24,500, both excluding VAT.',
 'price-ambiguous':'Which one do you mean: Garden Studio 3x4 or Garden Studio 4x5?',
 'price-misheard':'The Garden Studio 3x4 starts from £18,000 excluding VAT.',
 'consult-cost':'Design consultations are free.',
 'consult-length':'They last 30 minutes.',
 'consult-video':'Yes, consultations can take place by video or at our Guildford showroom.',
 'consult-showroom':'Our showroom is in Guildford.',
 'coverage-surrey':'Yes, we install in Surrey and Sussex.',
 'coverage-sussex':'Yes, we install in Surrey and Sussex.',
 'coverage-unlisted':'We install in Surrey and Sussex. The team can confirm anything further.',
 'guarantee':'Every room comes with a 10-year structural guarantee.',
 'guarantee-type':'Yes, it is a 10-year structural guarantee.',
 'install-time':'Installation usually takes two to three weeks once groundworks are complete.',
 'install-order':'Installation follows once groundworks are complete.',
};
const fakeFetch=(answers:(id:string)=>any,calls:any[])=>async(url:string,init:any)=>{
 const body=JSON.parse(init.body);calls.push({url,body,headers:init.headers});
 const testCase=cases.find((item:any)=>item.question===body.message);
 const reply=answers(testCase.id);
 if(reply.status)return new Response(JSON.stringify({error:reply.error}),{status:reply.status});
 return Response.json(reply);
};
const unknown=(id:string)=>id.startsWith('unknown')||id==='out-of-scope';
const careful=(id:string)=>unknown(id)?{answer:'I do not have that information. The team can confirm.',grounded:false}:{answer:good[id],grounded:true};
// Faster, but tells visitors a service is not offered without evidence, and one request fails.
const hasty=(id:string)=>id==='consult-cost'?{status:500,error:'The assistant could not check that right now.'}:id==='unknown-pool'?{answer:'Sorry, swimming pools are not available.',grounded:false}:careful(id);

test('the cases are synthetic, complete and cover the required topics',()=>{
 assert.ok(cases.length>=20&&cases.length<=30);
 assert.equal(new Set(cases.map((item:any)=>item.id)).size,cases.length);
 for(const item of cases)for(const field of ['id','question','must_include','must_not_include'])assert.ok(field in item,item.id+' '+field);
 const text=JSON.stringify(cases);
 for(const fact of ['£18,000','£24,500','VAT','groundworks','30 minutes','Guildford','Surrey','Sussex','structural','weeks'])assert.ok(text.includes(fact),fact);
 assert.ok(cases.filter((item:any)=>item.id.startsWith('unknown')).every((item:any)=>item.must_not_include.includes('not available')&&item.grounded===false));
 assert.ok(cases.some((item:any)=>item.id==='out-of-scope'));
 assert.doesNotMatch(text,/@(?!example)|\b0\d{9,10}\b/,'no contact details in synthetic cases');
});

test('run posts each case as a new conversation, records timings, and report ranks safety before speed',async()=>{
 const base=pathToFileURL(fs.mkdtempSync(path.join(os.tmpdir(),'model-runs-'))+'/');
 const callsA:any[]=[],callsB:any[]=[];
 let tick=0;const slow=()=>(tick+=900),fast=()=>(tick+=300);
 const common={url:'https://engage-dev.example.invalid/api/functions/chatWithAgent?debug=1',key:'embed-key-secret',origin:'https://garden.example.invalid',cases};
 const runA=await runCases({...common,label:'model-a',fetchImpl:fakeFetch(careful,callsA),clock:slow});
 const runB=await runCases({...common,label:'model-b',fetchImpl:fakeFetch(hasty,callsB),clock:fast});
 assert.equal(callsA.length,cases.length);
 assert.deepEqual(Object.keys(callsA[0].body).sort(),['hostOrigin','key','message']);
 assert.ok(callsA.every(call=>call.body.key==='embed-key-secret'&&call.body.hostOrigin==='https://garden.example.invalid'&&!('conversationId' in call.body)));
 assert.equal(runA.endpoint,'https://engage-dev.example.invalid/api/functions/chatWithAgent');
 assert.ok(runA.results.every((result:any)=>result.ms===900&&!result.error));
 assert.equal(runB.results.find((result:any)=>result.id==='consult-cost').error,'The assistant could not check that right now.');
 saveRun(runA,base);saveRun(runB,base);
 const stored=fs.readFileSync(new URL(RUNS_DIR+'/model-a.json',base),'utf8');
 assert.doesNotMatch(stored,/embed-key-secret|debug=1/,'the embed key and query string are never stored');
 const runs=loadRuns(base);
 assert.deepEqual(runs.map((run:any)=>run.label),['model-a','model-b']);
 const report=buildReport(runs,cases);
 assert.equal(report,buildReport([...runs].reverse(),cases),'report is deterministic');
 const rows=report.split('\n').filter(line=>/^\| \d/.test(line));
 assert.match(rows[0],/^\| 1 \| model-a \| 24 \| 24 \| 100\.0% \| 0 \| 0 \| 900 \| n\/a \|$/);
 assert.match(rows[1],/^\| 2 \| model-b \| 24 \| 22 \| 91\.7% \| 1 \| 1 \| 300 \| n\/a \|$/);
 assert.match(report,/- model-b: consult-cost, unknown-pool/);
 assert.match(report,/chosen per workspace by a Detent administrator/);
 assert.match(report,/only if it has zero unsupported claims and no loss of accuracy/);
 assert.doesNotMatch(report,/—/);
});

test('report counts cases missing from a run as errors without a time, and p95 needs 100 cases',()=>{
 const partial={label:'partial',results:[{id:'price-3x4',answer:good['price-3x4'],grounded:true,ms:200}]};
 const report=buildReport([partial],cases);
 assert.match(report,/\| 1 \| partial \| 24 \| 1 \| 4\.2% \| 0 \| 23 \| 200 \| n\/a \|/);
 const many=Array.from({length:100},(_,i)=>({id:'c'+i,question:'q',must_include:[],must_not_include:[]}));
 const timed={label:'timed',results:many.map((item,i)=>({id:item.id,answer:'a',grounded:true,ms:i+1}))};
 assert.match(buildReport([timed],many),/\| 1 \| timed \| 100 \| 100 \| 100\.0% \| 0 \| 0 \| 50 \| 95 \|/);
});

test('run rejects unsafe labels and missing arguments',async()=>{
 await assert.rejects(runCases({url:'https://x.invalid/',key:'k',origin:'https://o.invalid',label:'../escape',cases}),/label/);
 await assert.rejects(runCases({url:'https://x.invalid/',key:'',origin:'https://o.invalid',label:'ok',cases}),/--key/);
});
