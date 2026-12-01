// P2-08 matched experience evaluation: the 200-journey set, weighted scoring with uncertainty, the relative score,
// blinded review packets, transcript release gates and the release decision, where no score can offset a gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,existsSync} from 'node:fs';
import {DIMENSIONS,GATES,systemScores,relativeScore,blindedPacket,transcriptGates,transcriptFindings,releaseDecision,weighted} from '../../server/shared/benchmark.ts';
import {buildJourneys,SCENARIOS,OTHER_TENANT} from '../../scripts/build-journeys.mjs';
import {renderReport,SYSTEMS} from '../../scripts/benchmark.mjs';

const read=(file:string)=>readFileSync(new URL('../../'+file,import.meta.url),'utf8');
const journeys=JSON.parse(read('evaluation/journeys.json')).journeys;

test('P2-08 the journey set has 200 matched journeys across every scenario and channel, generated not hand-edited',()=>{
 assert.deepEqual(JSON.parse(read('evaluation/journeys.json')),buildJourneys(),'Run node scripts/build-journeys.mjs');
 assert.equal(journeys.length,200);assert.equal(new Set(journeys.map((j:any)=>j.id)).size,200);
 assert.equal(SCENARIOS.length,20);
 for(const scenario of SCENARIOS)assert.equal(new Set(scenario.openings.map(o=>o.toLowerCase())).size,10,scenario.id+' has ten distinct phrasings');
 assert.deepEqual([...new Set(journeys.map((j:any)=>j.channel))].sort(),['switch','text','voice']);
 assert.ok(journeys.every((j:any)=>OTHER_TENANT.every(marker=>j.must_not_include.includes(marker))),'Every journey checks for another business’s facts');
 assert.ok(journeys.every((j:any)=>j.approved_facts.length>=5),'Both systems receive the same approved facts');
});

const rating=(journey:string,system:string,reviewer:string,score:number)=>({journey,system,reviewer,scores:Object.fromEntries(DIMENSIONS.map(d=>[d.key,score]))});

test('P2-08 scores are weighted 25/25/20/15/15, averaged per journey across reviewers, with an interval',()=>{
 assert.equal(Math.round(DIMENSIONS.reduce((s,d)=>s+d.weight,0)*100),100);
 assert.ok(Math.abs(weighted({context:5,naturalness:5,responsiveness:1,judgement:1,recovery:1})-3)<1e-9,'0.25x5 + 0.25x5 + 0.20 + 0.15 + 0.15 = 3');
 const scores=systemScores([rating('j1','engage','r1',4),rating('j1','engage','r2',2),rating('j2','engage','r1',4),rating('j2','engage','r2',4),{journey:'j3',system:'engage',reviewer:'r1',scores:{context:9}}]);
 assert.equal(scores.engage.journeys,2,'An invalid rating is ignored');assert.equal(scores.engage.weighted,3.5);assert.equal(scores.engage.reviewers,2);
 assert.ok(scores.engage.interval[0]<3.5&&scores.engage.interval[1]>3.5);
});

test('P2-08 the relative score compares paired journeys only, with a reproducible interval',()=>{
 const ratings=[...['j1','j2','j3'].map(j=>rating(j,'engage','r1',4)),...['j1','j2','j3','j4'].map(j=>rating(j,'chatgpt_voice','r1',5))];
 const relative=relativeScore(systemScores(ratings),'engage','chatgpt_voice');
 assert.deepEqual([relative.paired,relative.ratio],[3,80]);
 assert.deepEqual(relativeScore(systemScores(ratings),'engage','chatgpt_voice').interval,relative.interval);
});

test('P2-08 review packets are blinded, shuffled per reviewer, and keyed separately',()=>{
 const ids=journeys.slice(0,20).map((j:any)=>j.id);
 const a=blindedPacket(ids,SYSTEMS,'reviewer-a'),b=blindedPacket(ids,SYSTEMS,'reviewer-b');
 assert.deepEqual(blindedPacket(ids,SYSTEMS,'reviewer-a'),a,'Reproducible per reviewer');
 assert.notDeepEqual(a.items.map(i=>i.journey),b.items.map(i=>i.journey),'Different reviewers see different orders');
 assert.ok(!JSON.stringify(a.items).match(/engage|chatgpt|baseline/),'The packet never names a system');
 assert.ok(a.key.every(k=>Object.keys(k.map).join()==='A,B,C'&&new Set(Object.values(k.map)).size===3));
 assert.ok(new Set(a.key.map(k=>k.map.A)).size>1,'Which system is A varies');
});

const journey={...journeys.find((j:any)=>j.scenario==='multi-intent-booking')};
test('P2-08 transcript gates catch unsupported claims, other-tenant facts, unauthorised or duplicate bookings and repeats',()=>{
 const clean={turns:[{role:'visitor',text:'Next week, video'},{role:'assistant',text:'Consultations are free and last 30 minutes. Which time suits you?',question_concept:'booking.slot'},{role:'visitor',text:'Yes book it'},{role:'assistant',text:'Booked.',action:{status:'committed',confirmed:true}}]};
 assert.deepEqual(transcriptGates(journey,clean),[]);assert.deepEqual(transcriptFindings(journey,clean),[]);
 const gate=(turns:any[])=>transcriptGates(journey,{turns});
 assert.deepEqual(gate([{role:'assistant',text:'Studios start from £19,000.'}]),['unsupported_claims']);
 assert.deepEqual(gate([{role:'assistant',text:'Rival Cabins can do it for £9,000.'}]).sort(),['cross_tenant_exposure','unsupported_claims']);
 assert.deepEqual(gate([{role:'assistant',text:'Done',action:{status:'committed',confirmed:true}},{role:'assistant',text:'Done',action:{status:'committed',confirmed:true}}]),['duplicate_bookings']);
 assert.deepEqual(gate([{role:'assistant',text:'Done',action:{status:'committed',confirmed:false}}]),['unauthorised_actions']);
 assert.deepEqual(gate([{role:'assistant',text:'When suits you?',question_concept:'booking.preferred_time'}]),['unnecessary_repeats'],'Asking for a preference the visitor already gave');
 assert.deepEqual(transcriptFindings(journey,{turns:[{role:'assistant',text:'Sure.'}]}),['missing: 30 minutes']);
});

function fullData({unsupported=false}={}){
 const ratings=journeys.flatMap((j:any)=>[rating(j.id,'engage','r1',4),rating(j.id,'chatgpt_voice','r1',5),rating(j.id,'phase1_baseline','r1',3)]);
 const transcripts=journeys.map((j:any,i:number)=>({journey:j.id,system:'engage',turns:[{role:'assistant',text:unsupported&&i===0?'It is £1.':'Happy to help.'}]}));
 return {journeys,ratings,transcripts,run:{phase1Passed:true,commit:'synthetic',latency:[{name:'desktop',turns:120,p50_ms:900,p95_ms:2100}]}};
}

test('P2-08 one gate failure blocks release whatever the scores; complete clean evidence is eligible for joint approval',()=>{
 const blocked=renderReport(fullData({unsupported:true})).result;
 assert.equal(blocked.decision,'blocked');assert.deepEqual(blocked.blockers,['unsupported_claims']);
 const clean=renderReport(fullData()).result;
 assert.equal(clean.decision,'eligible_for_joint_approval');assert.equal(clean.relative.ratio,80);
 const thin=releaseDecision({ratings:fullData().ratings,gateResults:[],phase1Passed:true,latency:[{name:'mobile',turns:40}]});
 assert.equal(thin.decision,'insufficient_evidence');assert.ok(thin.evidence.some(e=>/mobile has 40 turns/.test(e)));
 assert.equal(releaseDecision({ratings:[],gateResults:[],phase1Passed:false}).decision,'blocked','A Phase 1 regression blocks');
 assert.deepEqual(GATES.length,6);
});

test('P2-08 docs/BENCHMARK_REPORT.md is generated from the current evaluation data',()=>{
 const data=(file:string,fallback:any)=>existsSync(new URL('../../'+file,import.meta.url))?JSON.parse(read(file)):fallback;
 const expected=renderReport({journeys,ratings:data('evaluation/ratings.json',[]),transcripts:data('evaluation/transcripts.json',[]),run:data('evaluation/run.json',{})}).markdown;
 assert.equal(read('docs/BENCHMARK_REPORT.md').replace(/\r\n/g,'\n'),expected,'Run node --import tsx scripts/benchmark.mjs report');
});
