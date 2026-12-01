// CH13: the acceptance catalogue covers AT01 to AT70, every cited test exists exactly once in the named file,
// and the published status page matches the catalogue. Renaming or deleting a test breaks this deliberately.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {renderReport} from '../../scripts/acceptance-report.mjs';

const read=(file:string)=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const catalogue=JSON.parse(read('tests/acceptance-catalogue.json'));

test('the catalogue lists all seventy acceptance scenarios with an allowed status',()=>{
 assert.deepEqual(catalogue.scenarios.map((s:any)=>s.id),Array.from({length:70},(_,i)=>'AT'+String(i+1).padStart(2,'0')));
 for(const s of catalogue.scenarios){
  assert.ok(Object.keys(catalogue.statuses).includes(s.status),s.id);
  if(s.status==='automated')assert.ok(s.evidence.length>0,s.id+' is automated but cites no test');
  if(s.status!=='automated')assert.ok(String(s.remaining||'').length>10,s.id+' must say what remains');
 }
});

test('every cited test exists in the file named',()=>{
 for(const s of catalogue.scenarios)for(const e of s.evidence){
  const source=read(e.file).replace(/\\'/g,"'");
  const hits=source.split("test('"+e.test+"'").length-1+source.split("'"+e.test+"')").length-1;
  assert.equal(hits,1,s.id+' cites "'+e.test+'" in '+e.file);
 }
});

test('docs/ACCEPTANCE_STATUS.md is generated from the current catalogue',()=>{
 assert.equal(read('docs/ACCEPTANCE_STATUS.md').replace(/\r\n/g,'\n'),renderReport(catalogue),'Run node scripts/acceptance-report.mjs');
});
