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

// RC2.1 speed: more replies instant without changing what they say. The matcher is stricter (identical meaning words,
// so an extra topic on either side is no match) and knows a few more same-meaning words. Synthetic data only.
import {similarQuestions,primeWarmCandidates,matchWords,questionLike} from '../../server/shared/instant-match.ts';
import {measure,measureConfirmed,measurePairs,PROBES,HELD_OUT,BRIDAL_CANDIDATES} from '../../scripts/measure-instant-hits.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {memoryAnswerStore,answerCacheIdle,readEvidence} from '../../server/shared/answer-cache.ts';

test('RC2.1: an extra topic, a need or a different product on either side never matches',()=>{
 const cases:[string,string][]=[['How much are your bridesmaid dresses?','How much do dresses cost?'],['Is the shop wheelchair accessible?','Is the shop accessible?'],
  ['Do you sell shoes?','Do you sell shoes and headpieces?'],['Do you sell veils and shoes?','Do you sell veils?'],['do i need to book?','Can I book an appointment?'],
  ['Do I have to book an appointment?','Can I book an appointment?'],['When should I order my bridesmaid dresses?','When should I order my dress?'],
  ['Do you do alterations on bridesmaid dresses?','Do you do bridesmaid dresses?'],['How much is a wedding dress alteration?','How much are your wedding dresses?'],['How much deposit do I pay?','Do I need to pay a deposit?']];
 for(const [asked,candidate] of cases)assert.equal(similarQuestion(asked,[candidate]),null,asked+' / '+candidate);
});

test('audit M-RC21-3: selling is not having, trying on is not buying, hiring is not buying',()=>{
 assert.deepEqual(measurePairs(),[]);
 // stock and carry still mean sell, so these rewordings still match.
 assert.equal(similarQuestion('what brands do you stock',['Which designers do you carry?'])?.question,'Which designers do you carry?');
 assert.equal(similarQuestion('Do you stock veils?',['Do you sell veils?'])?.question,'Do you sell veils?');
});

test('RC2.1: same-meaning rewordings now match',()=>{
 const cases:[string,string][]=[['what brands do you stock','Which designers do you stock?'],['how many guests can i bring','How many people can I bring?'],
  ['can i move my appointment','Can I change my appointment?'],['hi what are your opening hours','What are your opening hours?'],['what are ur opening hours','What are your opening hours?'],
  ['When is the shop open?','When are you open?'],['do i need to book?','Do I need an appointment?'],['Do I have to pay a deposit?','Do I need to pay a deposit?'],['May I bring a guest to my fitting?','Can I bring a guest to my fitting?']];
 for(const [asked,candidate] of cases)assert.equal(similarQuestion(asked,[candidate])?.question,candidate,asked);
 // A month is still a fact: "may" is filler only as the verb.
 assert.equal(similarQuestion('Are you open in May?',['Are you open in June?']),null);
});

test('RC2.1: the new vocabulary is the instant matcher\'s own; the shared meaning words and question test are unchanged',()=>{
 // meaningWords feeds the Live turn plan, Conversation Web, threads, analysis and Detent Memory, so it must not move.
 assert.deepEqual([...meaningWords('Do I need to sell my shop stock?')],['sell','shop','stock']);
 assert.deepEqual([...matchWords('Do I need to sell my shop stock?')],['need','sell']);
 assert.equal(questionLike('hi what are your opening hours'),false);
 assert.equal(questionLike('hi what are your opening hours',{greeting:true}),true);
});

test('RC2.1: the indexed lookup returns every equivalent wording and agrees with scoring every candidate',()=>{
 assert.deepEqual(similarQuestions('how do i book in',BRIDAL_CANDIDATES).map(item=>item.question),['Can I book an appointment?','How do I book an appointment?']);
 for(const [asked] of [...PROBES,...HELD_OUT]){
  const indexed=similarQuestion(asked,BRIDAL_CANDIDATES)?.question||null;
  const scored=similarQuestion(asked,[...BRIDAL_CANDIDATES],{threshold:0.999})?.question||null;
  assert.equal(indexed,scored,asked);
 }
});

test('RC2.1: on the bridal question sets no instant match is wrong, and at least 85% of answerable rewordings are instant',()=>{
 for(const set of [PROBES,HELD_OUT]){
  // measureConfirmed: the business's confirmed replies, served before Live on production typed chat (answer-first.ts).
  for(const result of [measure(set),measureConfirmed(set)]){
   assert.deepEqual(result.wrong.map(row=>row.asked+' -> '+row.question),[]);
   // 85%, not 90%, since audit M-RC21-3 (sell is not have): "do you have veils" no longer takes "Do you sell veils?".
   assert.ok(result.hitRate>=85,'hit rate '+result.hitRate);
  }
 }
});

test('RC2.1: the warm-up hands its list to the matcher, so the first visitor does not wait for it to be read',async()=>{
 clearWarmCandidates();let loads=0;
 primeWarmCandidates('ws-p','f1',['Do you do alterations?']);
 assert.deepEqual(await warmCandidates('ws-p','f1',async()=>{loads++;return [];}),['Do you do alterations?']);
 assert.equal(loads,0);
 await warmCandidates('ws-p','f2',async()=>{loads++;return [];});
 assert.equal(loads,1,'A newer fingerprint still reads the list again');
});

test('RC2.1 chat: a reworded question is answered from any equivalent pre-answered wording, never from a removed one',()=>withNonGuidedOrigin(async()=>{
 const phrases=['Do you offer alterations?','Do you do alterations?'];
 const ctx=await fixture({configExtra:{conversation_web:{nodes:[{id:'n1',phrases}],routes:[]}}}),store=memoryAnswerStore();
 // Only the second wording is warmed, so the first equivalent wording has no kept answer.
 assert.equal((await (await ctx.post(ctx.chat,{message:phrases[1]},{answerCache:store,warm:true})).json()).warmed,true);
 await answerCacheIdle();
 const workspace=ctx.tables.Workspace[0],evidence=await readEvidence(ctx.service,workspace.id);
 // The fixture loads the handler from a data: URL, where its lazy import of answer-warm.ts cannot resolve; prime the list.
 primeWarmCandidates(workspace.id,evidence.fingerprint,phrases);
 const prompts=ctx.answerPrompts.length;
 const delivery=()=>ctx.tables.Message.filter((m:any)=>m.role==='agent'&&m.turn_trace).at(-1).turn_trace.delivery;
 const first=await (await ctx.post(ctx.chat,{message:'can you do alterations?'},{answerCache:store})).json();await answerCacheIdle();
 assert.equal(first.grounded,true);assert.equal(delivery(),'instant_match');assert.equal(ctx.answerPrompts.length,prompts,'No answer generation');
 // The business removes the warmed wording from instant replies: neither the exact nor a reworded question uses it.
 ctx.tables.Workspace[0].instant_replies=[{question:phrases[1],answer:'',status:'removed',updated_at:'2026-12-08T09:00:00Z',updated_by:'owner@example.invalid'}];
 for(const message of [phrases[1],'can you do alterations?']){
  await (await ctx.post(ctx.chat,{message},{answerCache:store})).json();await answerCacheIdle();
  assert.equal(delivery(),'generated',message);
 }
}));
