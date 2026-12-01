import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const bd=await import('../server/shared/bd.ts');
const cal=await import('../server/shared/calendar.ts');
let checks = 0;
const check = (name, fn) => { fn(); checks++; console.log('PASS ' + name); };
const bank = bd.defaultBank();
check('A01 known need and intended use are skipped', () => {
  const remaining = bd.applicableQuestions({questions:bank}, {need:'Hybrid vessel',intended_use:'Coastal trips'});
  assert(!remaining.some(q=>['need','intended_use'].includes(q.key)));
});
check('A03 direct booking bypasses optional questions', () => assert(bd.applicableQuestions({questions:bank},{need:'Hybrid vessel'},{bookingRequested:true}).every(q=>q.required_mode==='required_qualification')));
check('A04 callback refusal does not satisfy yes condition', () => {
  assert(!bd.conditionsMet({ask_when:['handoff_interest:yes']},{handoff_interest:'no'}));
  assert(bd.conditionsMet({ask_when:['handoff_interest:yes']},{handoff_interest:'yes'}));
  assert(!bd.applicableQuestions({questions:bank},{handoff_interest:'no'},{handoffDeclined:true}).some(q=>q.key==='handoff_interest'));
});
check('Publication rejects cyclic references', () => {
  const questions=bank.map(q=>({...q}));
  questions[0].ask_when=['timeframe:answered'];
  assert(bd.validateBank(questions).errors.some(e=>e.includes('loop')));
});
check('Lead percentages remain reporting signals', () => {
  assert(bd.scoreLead({questions:bank},{need:'Boat',buying_stage:'ready',timeframe:'now'}).percentage>0);
  assert.equal(bd.scoreLead({questions:bank},{}).percentage,0);
});
check('Budget is disabled by default',()=>assert.equal(bank.find(q=>q.key==='budget_range').enabled,false));
const matches = (row, filter) => Object.entries(filter).every(([key,val])=>val && typeof val==='object' && '$in' in val ? val.$in.includes(row[key]) : row[key]===val);
const versions=[{workspace_id:'a',version:1,status:'retired'},{workspace_id:'a',version:2,status:'published'},{workspace_id:'b',version:3,status:'published'}];
const questions=[{workspace_id:'a',config_version:1,status:'retired',wording:'Original'}, {workspace_id:'a',config_version:2,status:'published',wording:'Edited'}];
const model = rows=>({filter:async filter=>rows.filter(row=>matches(row,filter)).sort((a,b)=>(b.version||0)-(a.version||0))});
const service={entities:{BDConfigVersion:model(versions),BDQuestion:model(questions)}};
assert.equal((await bd.activeConfig(service,'a',1)).questions[0].wording,'Original'); checks++; console.log('PASS A02 existing session retains retired question version');
assert.equal((await bd.activeConfig(service,'a')).version,2); checks++; console.log('PASS A02 new session uses current published version');
assert.equal(await bd.activeConfig(service,'a',99),null); checks++; console.log('PASS missing pinned version never silently switches');
assert.equal(await bd.activeConfig(service,'other'),null); checks++; console.log('PASS A12 configuration reads are tenant scoped');
const conn={timezone:'Europe/London',call_minutes:20,buffer_minutes:10,min_notice_hours:2,horizon_days:1,working_hours:['1:09:00-10:00']};
check('Summer availability uses the host local zone',()=>assert.equal(cal.buildSlots({connection:conn,now:new Date('2026-07-05T00:00:00Z')})[0],'2026-07-06T08:00:00.000Z'));
check('Busy periods and buffers remove conflicting slots',()=>assert(!cal.buildSlots({connection:conn,now:new Date('2026-07-05T00:00:00Z'),busy:[{start:'2026-07-06T08:00:00Z',end:'2026-07-06T08:30:00Z'}]}).includes('2026-07-06T08:00:00.000Z')));
check('Closed dates remove availability',()=>assert.equal(cal.buildSlots({connection:conn,now:new Date('2026-07-05T00:00:00Z'),exceptions:[{date:'2026-07-06',kind:'unavailable'}]}).length,0));
globalThis.Deno={env:{get:()=> 'configured-test-connector'}};
const readyHost={status:'connected',test_passed:true,is_default:true,snapshot_state:'fresh',snapshot_at:new Date().toISOString(),snapshot:['2026-12-01T09:00:00Z']};
const readiness=await cal.calendarReadiness({entities:{CalendarConnection:{filter:async()=>[readyHost]}}},'a');
assert.equal(readiness.live,false); checks++; console.log('PASS live booking cannot be enabled by credentials or cached slots');
console.log(checks+' storyboard regression checks passed; no production data or provider calls.');
