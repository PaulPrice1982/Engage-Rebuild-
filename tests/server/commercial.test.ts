// v0.7 commercial stream: the billable-reply fix from the integrator's scope check (gap 8). Only replies the assistant
// generated for the visitor are billable. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as billing from '../../server/shared/billing.ts';

// ---------- billable replies (gap 8) ----------
test('only replies the assistant generated for the visitor are billable: handover messages and Live failures are not',()=>{
 const {billableReply}=billing;
 const reply=(extra:any)=>({role:'agent',content:'Our opening hours are 9 to 5.',turn_trace:{version:2,engine:'live',channel:'text',answer_status:'answered'},...extra});
 assert.equal(billableReply(reply({})),true,'an answered Live reply counts');
 assert.equal(billableReply(reply({author_kind:'person',live_handover_id:'h1',live_notice:false,turn_trace:undefined})),false,'a person typing during a handover is not an assistant reply');
 assert.equal(billableReply(reply({author_kind:'handover_notice',live_handover_id:'h1',live_notice:true,turn_trace:undefined,content:'Sam from Acme has joined the chat.'})),false,'handover notices are not billed');
 assert.equal(billableReply({role:'agent',content:'Hi, it is Sam.',live_handover_id:'h1',live_notice:false}),false,'older handover rows without author_kind are recognised by their handover id');
 assert.equal(billableReply(reply({content:'Sorry, I can’t reply just now. Please try again in a moment.',turn_trace:{version:2,engine:'live',channel:'text',answer_status:'answer_unavailable'}})),false,'a Live failure now records answer_unavailable');
 assert.equal(billableReply(reply({content:'Sorry, I can’t reply just now. Please try again in a moment.',turn_trace:{version:2,engine:'live',channel:'text'}})),false,'older Live failure rows without a status are recognised by the line');
 assert.equal(billableReply({role:'agent',content:'If you are in danger call 999.',answer_status:'safe_escalation',turn_trace:{version:2,engine:'guard',channel:'text',guard:{kind:'safeguarding'}}}),billing.BILL_SAFEGUARDING_REPLIES,'safeguarding replies follow the one constant (billed for now)');
 assert.equal(billing.BILL_SAFEGUARDING_REPLIES,true);
 // Counted end to end: one real reply, one person message, one notice and one Live failure in a text conversation.
 const at='2026-11-10T10:00:00.000Z';
 const days=billing.classifyUsage({conversations:[{id:'c1',workspace_id:'A',created_date:at}],messages:[
  {...reply({}),id:'m1',conversation_id:'c1',created_date:at},
  {id:'m2',role:'agent',content:'Hello, Sam here.',conversation_id:'c1',created_date:at,live_handover_id:'h1',live_notice:false,author_kind:'person'},
  {id:'m3',role:'agent',content:'Sam has joined the chat.',conversation_id:'c1',created_date:at,live_handover_id:'h1',live_notice:true,author_kind:'handover_notice'},
  {...reply({content:'Sorry, I can’t reply just now. Please try again in a moment.',turn_trace:{version:2,engine:'live',channel:'text',answer_status:'answer_unavailable'}}),id:'m4',conversation_id:'c1',created_date:at}],usage:[]},'Europe/London');
 assert.equal(days.get('2026-11-10').raw_replies,1,'one billable reply out of four agent-role messages');
});
test('the handover and Live writers mark what is not an assistant reply',async()=>{
 const {readFileSync}=await import('node:fs');
 const handover=readFileSync('server/shared/live-handover.ts','utf8'),live=readFileSync('server/shared/live-chat.ts','utf8');
 assert.match(handover,/live_notice:true,author_kind:'handover_notice'/,'every handover notice is marked');
 assert.match(handover,/live_notice:false,author_kind:'person'\}/,'a person’s message is marked with its author');
 assert.match(live,/delivery:'live',answer_status:answerStatus,/,'Live records whether it answered');
});
