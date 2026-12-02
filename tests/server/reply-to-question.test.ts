// 2026.12.02v0.8: a visitor's answer to the assistant's question is recorded as an answer, not treated as a new
// question. It skips the knowledge search and answer generation (faster), and an open free-text answer collects each
// detail instead of the newest replacing the last (so nothing is asked again). Synthetic tenant data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

const turn=async(ctx:any,message:string,previous?:any)=>{const response=await ctx.post(ctx.chat,{message,...(previous?{conversationId:previous.conversationId,sessionToken:previous.sessionToken}:{})});assert.equal(response.status,200);return response.json();};
const OPEN={key:'g001',topic:'Intent',label:'Intent',wording:'What can I help you find today?',answer_type:'text',enabled:true,required_mode:'optional',target_field:'',concept_id:''};

test('an answer to the assistant question is recorded without a new knowledge answer, and details accumulate',()=>withNonGuidedOrigin(async()=>{
 const replies=[
  {intent:'need_stated',answers:[]},
  {intent:'need_stated',answers:[{key:'g001',value:'A garden office with a green roof',confidence:0.95}]},
  {intent:'need_stated',answers:[{key:'g001',value:'Budget about £20,000',confidence:0.95}]},
 ];let call=0;
 const ctx=await fixture({questions:(rows:any[])=>[{...rows[0],...OPEN,priority:100,order:0,id:'q-open'},...rows],extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await turn(ctx,'Do you install garden offices?');
 assert.equal(first.grounded,true);
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 assert.ok(conversation.bd_pending_question?.key,'The first answer asks a question');
 const generated=ctx.answerPrompts.length;
 const second=await turn(ctx,'A garden office with a green roof',first);
 assert.equal(ctx.answerPrompts.length,generated,'An answer to the question does not search knowledge or generate a new answer');
 assert.equal(second.answer,'Thank you.');
 assert.equal(second.answerStatus,'conversation');
 await turn(ctx,'Budget about £20,000',first);
 assert.equal(ctx.answerPrompts.length,generated,'Still no new knowledge answer');
 const current=ctx.tables.LeadAnswer.filter((row:any)=>row.question_key==='g001'&&row.superseded!==true);
 assert.equal(current.length,1);
 assert.ok(current[0].value.includes('green roof')&&current[0].value.includes('£20,000'),'Both details are kept: '+current[0].value);
}));

test('a question asked after the assistant question is answered normally, reusing the extraction',()=>withNonGuidedOrigin(async()=>{
 let extractions=0;
 const ctx=await fixture({questions:(rows:any[])=>[{...rows[0],...OPEN,priority:100,order:0,id:'q-open'},...rows],extract:()=>{extractions++;return {intent:'product_question',answers:[]};}});
 const first=await turn(ctx,'Do you install garden offices?');
 const generated=ctx.answerPrompts.length,before=extractions;
 // A statement that is not an answer (nothing recorded) still gets a normal knowledge answer.
 const reply=await turn(ctx,'I also want a garden gym',first);
 assert.equal(ctx.answerPrompts.length,generated+1,'Not an answer: the normal answer path runs');
 assert.equal(reply.grounded,true);
 assert.equal(extractions-before,1,'The extraction made for the reply check is reused, not repeated');
}));

test('a correction replaces an open free-text answer instead of adding to it',()=>withNonGuidedOrigin(async()=>{
 const replies=[
  {intent:'need_stated',answers:[]},
  {intent:'need_stated',answers:[{key:'g001',value:'A garden office',confidence:0.95}]},
  {intent:'details_correction',answers:[{key:'g001',value:'A garden gym, not an office',confidence:0.95}]},
 ];let call=0;
 const ctx=await fixture({questions:(rows:any[])=>[{...rows[0],...OPEN,priority:100,order:0,id:'q-open'},...rows],extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await turn(ctx,'Do you install garden offices?');
 await turn(ctx,'A garden office',first);
 await turn(ctx,'Sorry, I meant a garden gym, not an office',first);
 const current=ctx.tables.LeadAnswer.filter((row:any)=>row.question_key==='g001'&&row.superseded!==true);
 assert.equal(current.length,1);
 assert.equal(current[0].value,'A garden gym, not an office');
}));

test('"Yes please" to the appointment offer is taken as acceptance, not answered as a question',()=>withNonGuidedOrigin(async()=>{
 const replies=[{intent:'need_stated',answers:[]},{intent:'handoff_yes',answers:[{key:'handoff_interest',value:'yes',confidence:1}]}];let call=0;
 const ctx=await fixture({extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await turn(ctx,'Do you install garden offices?');
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 conversation.bd_pending_question={key:'handoff_interest',wording:'Would you like a specialist to call you back?',message_id:'m-offer'};conversation.bd_handoff='offered';
 const generated=ctx.answerPrompts.length;
 const reply=await turn(ctx,'Yes please',first);
 assert.equal(ctx.answerPrompts.length,generated,'No knowledge answer is generated for the acceptance');
 assert.equal(reply.bd?.handoff,'accepted',JSON.stringify(reply.bd));
 assert.ok(ctx.tables.LeadAnswer.some((row:any)=>row.question_key==='handoff_interest'&&row.value==='yes'&&row.superseded!==true));
}));
