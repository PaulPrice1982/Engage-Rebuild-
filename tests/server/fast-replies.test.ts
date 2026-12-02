// 2026.12.02v0.9 speed: instant replies for differently worded common questions, and risk-based checking. Prices,
// figures, dates, promises, conditions and negations always get the full AI check; a plain answer that closely matches
// the approved evidence is checked locally. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {similarQuestion,meaningWords,warmCandidates,clearWarmCandidates} from '../../server/shared/instant-match.ts';
import {lowRiskAnswer,riskBasedChecksEnabled} from '../../server/shared/risk-check.ts';
import {renderApprovedReply} from '../../server/shared/response-quality.ts';

const WARM=['Do you offer alterations?','What services do you offer?','How much does a wedding dress cost?','How do I book an appointment?','Where are you based?','Do you have parking?'];

test('differently worded common questions match the pre-answered question that means the same',()=>{
 const cases:[string,string][]=[['Do you do alterations?','Do you offer alterations?'],['alterations?','Do you offer alterations?'],['Which services do you provide?','What services do you offer?'],
  ['What do wedding dresses cost?','How much does a wedding dress cost?'],['How can I make a booking?','How do I book an appointment?'],['Where are you located?','Where are you based?'],['Is there parking?','Do you have parking?']];
 for(const [asked,expected] of cases)assert.equal(similarQuestion(asked,WARM)?.question,expected,asked);
 assert.deepEqual([...meaningWords('Do you sell offices?')],['sell','office']);
});

test('a question that differs in substance, has a figure or a negation never matches',()=>{
 for(const asked of ['How much are alterations?','Do you offer alterations for bridesmaid dresses?','Do you not offer alterations?','Can I book for 14 June?','Email me at a@example.invalid','Hello','Do you sell veils?'])
  assert.equal(similarQuestion(asked,WARM),null,asked);
});

test('the pre-answered questions are cached per workspace and refreshed when the evidence changes',async()=>{
 clearWarmCandidates();let loads=0;const load=async()=>{loads++;return WARM;};
 await warmCandidates('ws-a','f1',load);await warmCandidates('ws-a','f1',load);assert.equal(loads,1);
 await warmCandidates('ws-a','f2',load);assert.equal(loads,2,'New evidence or a new publication reloads');
 await warmCandidates('ws-b','f2',load);assert.equal(loads,3,'Each workspace has its own list');
});

const EVIDENCE=['Our boutique stocks designer wedding dresses in lace, satin and tulle, with private appointments and an in-house alterations team.'];
test('low risk: a plain answer closely matching the evidence; anything with a figure, date, promise, condition or negation is high risk',()=>{
 assert.equal(lowRiskAnswer({message:'What fabrics do your wedding dresses come in?',answer:'Our designer wedding dresses come in lace, satin and tulle.',evidence:EVIDENCE}).ok,true);
 const risky:[string,string][]=[
  ['How much are the dresses?','Our designer wedding dresses come in lace, satin and tulle.'],
  ['What fabrics?','Dresses start from £900.'],
  ['What fabrics?','Alterations are free with every dress.'],
  ['What fabrics?','Our dresses are not available in satin.'],
  ['What fabrics?','Appointments are available on Saturday mornings.'],
  ['What fabrics?','Our designer wedding dresses come in lace, silk velvet and organza from Italy.'],
  ['What fabrics?','Lace.'],
 ];
 for(const [message,answer] of risky)assert.equal(lowRiskAnswer({message,answer,evidence:EVIDENCE}).ok,false,answer);
 assert.equal(riskBasedChecksEnabled({}),true);assert.equal(riskBasedChecksEnabled({RISK_BASED_CHECKS:'off'}),false);
});

test('renderApprovedReply skips the AI check only when the local check accepts the draft',async()=>{
 let verifications=0;const verify=async()=>{verifications++;return {approved:true};};
 const base={message:'What fabrics do your wedding dresses come in?',evidence:EVIDENCE.map(quote=>({quote})),history:[],verify};
 const local=(text:string,quotes:string[])=>lowRiskAnswer({message:base.message,answer:text,evidence:quotes}).ok;
 const plain=await renderApprovedReply({...base,draft:'Our designer wedding dresses come in lace, satin and tulle.',localCheck:local});
 assert.equal(plain.method,'summary');assert.equal((plain as any).verification,'local');assert.equal(verifications,0);
 const promise=await renderApprovedReply({...base,draft:'Alterations are free with every designer wedding dress.',localCheck:local});
 assert.equal(verifications,1,'A promise goes to the full AI check');assert.equal((promise as any).verification,undefined);
 await renderApprovedReply({...base,draft:'Our designer wedding dresses come in lace, satin and tulle.'});
 assert.equal(verifications,2,'Without a local check every answer gets the AI check');
});
