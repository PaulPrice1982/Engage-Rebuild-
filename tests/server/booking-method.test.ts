// v0.10: each business chooses how visitors book (calendar times, a callback form or its own booking link), and each
// step in its conversation flow can choose differently. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {loadSource} from './helpers/load-source.ts';
import {bookingLinkUrl,bookingLinkLabel,bookingMethod,LINK_REPLY,DEFAULT_LINK_LABEL} from '../../server/shared/booking-method.ts';
import {validateGraph} from '../../server/shared/conversation-web.ts';
import {questionPerformance} from '../../server/shared/detent-memory.ts';
import {digestToken} from '../../server/shared/guardrails.ts';

const LINK='https://bookings.example.invalid/tdr';

test('only a secure, plain booking address is accepted',()=>{
 assert.equal(bookingLinkUrl(LINK),LINK);
 for(const bad of ['http://bookings.example.invalid','javascript:alert(1)','https://user:pass@example.invalid/x','not a link','https://localhost/x','',' '])assert.equal(bookingLinkUrl(bad),'',bad);
 assert.equal(bookingLinkLabel(''),DEFAULT_LINK_LABEL);assert.equal(bookingLinkLabel('  Book a fitting  '),'Book a fitting');
});

test('a step outcome overrides the business setting, and an unusable method falls back to the callback form',()=>{
 const meta={booking_mode:'callback_request',booking_link_url:LINK,booking_link_label:'Book a fitting'};
 assert.deepEqual(bookingMethod(meta),{method:'callback_request'});
 assert.deepEqual(bookingMethod(meta,{stepOutcome:'booking_link'}),{method:'booking_link',url:LINK,label:'Book a fitting'});
 assert.deepEqual(bookingMethod({...meta,booking_mode:'booking_link'}),{method:'booking_link',url:LINK,label:'Book a fitting'});
 assert.deepEqual(bookingMethod({booking_mode:'booking_link'}),{method:'callback_request'},'No link set: the visitor still has a way to book');
 assert.deepEqual(bookingMethod({booking_mode:'calendar'},{calendarLive:false}),{method:'callback_request'},'Calendar not live: form');
 assert.deepEqual(bookingMethod({booking_mode:'calendar'},{calendarLive:true}),{method:'calendar'});
 assert.deepEqual(bookingMethod({booking_mode:'calendar'},{stepOutcome:'callback_request',calendarLive:true}),{method:'callback_request'});
});

test('a step can carry a booking outcome; an unknown one is refused',()=>{
 const graph={routes:[{id:'r',label:'Appointments',entry:'a'}],nodes:[{id:'a',purpose:'Book a fitting',outcome:'booking_link'}],edges:[]};
 assert.equal(validateGraph(graph).valid,true,JSON.stringify(validateGraph(graph).errors));
 assert.equal(validateGraph({...graph,nodes:[{...graph.nodes[0],outcome:'teleport'}]}).valid,false);
});

test('accepting the appointment offer gives the booking link, and the click is recorded once as an outcome',()=>withNonGuidedOrigin(async()=>{
 const replies=[{intent:'need_stated',answers:[]},{intent:'handoff_yes',answers:[{key:'handoff_interest',value:'yes',confidence:1}]}];let call=0;
 const ctx=await fixture({configExtra:{booking_mode:'booking_link',booking_link_url:LINK,booking_link_label:'Book a fitting'},extract:()=>replies[Math.min(call++,replies.length-1)]});
 const first=await (await ctx.post(ctx.chat,{message:'Do you install garden offices?'})).json();
 const conversation=ctx.tables.Conversation.find((row:any)=>row.id===first.conversationId);
 conversation.bd_pending_question={key:'handoff_interest',wording:'Would you like to book?',message_id:'m-offer'};conversation.bd_handoff='offered';
 const reply=await (await ctx.post(ctx.chat,{message:'Yes please',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
 assert.deepEqual(reply.bd?.bookingLink,{url:LINK,label:'Book a fitting'},JSON.stringify(reply.bd));
 assert.equal(reply.answer,LINK_REPLY);assert.equal(reply.bd.detailsRequired,false,'No details form when the business books by link');
 assert.equal(conversation.bd_state,'link_offered');
 const {default:click}=await loadSource('server/functions/recordBookingLinkClick/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:{Conversation:{get:async(id:string)=>ctx.tables.Conversation.find((row:any)=>row.id===id),update:async(id:string,patch:any)=>Object.assign(ctx.tables.Conversation.find((row:any)=>row.id===id),patch)}}}})},
  '../../shared/access.ts':{findWorkspaceByKey:async(_c:any,key:string)=>key==='synthetic-key'?ctx.tables.Workspace[0]:null},
  '../../shared/guardrails.ts':{digestToken}});
 const send=(token:string)=>click(new Request('https://api.example.invalid/x',{method:'POST',body:JSON.stringify({key:'synthetic-key',conversationId:first.conversationId,sessionToken:token})}));
 assert.equal((await send('wrong-token')).status,403,'Only the visitor’s own conversation');
 assert.deepEqual(await (await send(first.sessionToken)).json(),{ok:true,recorded:true});
 assert.deepEqual(await (await send(first.sessionToken)).json(),{ok:true,recorded:false},'Recorded once');
 assert.ok(conversation.booking_link_clicked_at);
 const perf=questionPerformance([{bd_asked_keys:['style'],bd_answered_keys:['style'],booking_link_clicked_at:conversation.booking_link_clicked_at}]);
 assert.equal(perf.style.converted,1,'Detent Memory counts a booking-link click as an outcome');
}));
