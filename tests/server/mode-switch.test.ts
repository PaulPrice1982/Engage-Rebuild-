// CH06 coverage: one conversation across text and voice, settled handover, recoverable timeout and no
// restart greeting. Synthetic data only.
import test from 'node:test';
// The product's deadline timers (AbortSignal.timeout, settle and wait timers) are deliberately unref'd so they never hold a
// server or worker open. With nothing else running, Node 22's test runner then sees an empty event loop while a test
// still awaits such a deadline and cancels it and every later test in this file (Node 24 does not). One ref'd timer keeps
// the loop alive for this file's tests only; every deadline is still measured as before.
const keepAlive=setInterval(()=>{},1000);test.after(()=>clearInterval(keepAlive));
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {openStall} from './helpers/open-handle.ts';
import {loadSource} from './helpers/load-source.ts';
import * as guardrails from '../../server/shared/guardrails.ts';
import * as voice from '../../server/shared/voice.ts';
import * as modeSwitch from '../../server/shared/mode-switch.ts';
import {readState} from '../../server/shared/conversation-state.ts';
import {createLiveVoiceController} from '../../server/shared/live-voice.ts';
import {connectLiveVoice} from '../../src/lib/liveVoice.js';

const GREETING='Hello, how can I help with your garden room?';

test('AT01 voice started part-way through a conversation continues it instead of greeting again',()=>{
 assert.equal(modeSwitch.voiceOpening({message_count:0},{greeting:GREETING}),GREETING,'Only a new conversation is greeted');
 const asked={message_count:6,bd_pending_question:{key:'timeframe',wording:'When are you hoping to start?'}};
 assert.equal(modeSwitch.voiceOpening(asked,{greeting:GREETING}),'When are you hoping to start?');
 assert.equal(modeSwitch.voiceOpening(asked,{greeting:GREETING,known:{timeframe:'soon'}}),modeSwitch.CONTINUATION_OPENING,'An answered question is not asked again');
 assert.equal(modeSwitch.voiceOpening({message_count:4},{greeting:GREETING,formQuestion:'What is your email address?'}),'What is your email address?');
});

test('AT25 a running or uncertain action is reported as pending across a switch, never cancelled',()=>{
 assert.deepEqual(modeSwitch.pendingOperation({action_attempts:[{id:'a1',action:'callback_booking',status:'succeeded'},{id:'a2',action:'callback_booking',status:'unknown'}]}),{kind:'callback_booking',status:'unknown',attempt_id:'a2'});
 assert.deepEqual(modeSwitch.pendingOperation({voice_form:{phase:'availability'}}),{kind:'availability_check',status:'running'});
 assert.equal(modeSwitch.pendingOperation({voice_form:{phase:'review'}}),null);
});

async function fixture({entry=null,conversation={}}={}){
 const workspace={id:'ws-synthetic',status:'active',embed_key:'synthetic-key',access_version:'1'};
 const token='synthetic-session-token';
 const {service,tables}=memoryService({Workspace:[workspace],Conversation:[{id:'conv-1',workspace_id:workspace.id,access_version:'1',session_digest:await guardrails.digestToken(token),expires_at:new Date(Date.now()+3600000).toISOString(),message_count:4,...conversation}],Message:[{id:'m1',workspace_id:workspace.id,conversation_id:'conv-1',role:'visitor',content:'Do you install garden offices?'}]});
 const client={asServiceRole:service,auth:{me:async()=>null}};
 const {default:handler}=await loadSource('server/functions/switchConversationMode/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{atomic:(_key,work)=>work()},
  '../../runtime/live-voice.ts':{findLiveVoice:(id,secret,workspaceId,conversationId)=>entry&&id==='lease-1'&&secret==='lease-secret'&&workspaceId===workspace.id&&conversationId==='conv-1'?entry:null},
  '../../shared/access.ts':{findWorkspaceByKey:async(_c,key)=>key===workspace.embed_key?workspace:null},'../../shared/guardrails.ts':{...guardrails,widgetAccess:async()=>true},
  '../../shared/voice.ts':voice,'../../shared/mode-switch.ts':modeSwitch,
  '../resumeConversation/entry.ts':{default:async()=>Response.json({messages:tables.Message.filter(m=>m.conversation_id==='conv-1').map(m=>({id:m.id,role:m.role,content:m.content})),bd:null})}});
 const call=(body,options=undefined)=>handler(new Request('https://api.example.invalid/api/functions/switchConversationMode',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:workspace.embed_key,hostOrigin:'https://synthetic.example.invalid',conversationId:'conv-1',sessionToken:token,...body})}),options);
 return {call,tables};
}

function liveEntry(tables,{settle=true}={}){
 const order:string[]=[];
 let stall:any=null;
 const entry:any={closed:false,audio:[{seq:1}],notify(){},close(){order.push('close');entry.closed=true;stall?.release();},
  speech:{generation:5,interrupt(){order.push('stop-audio');}},
  controller:{flush(){order.push('flush');},drain:()=>settle?new Promise(resolve=>setTimeout(()=>{order.push('settled');tables.Message.push({id:'m-late',workspace_id:'ws-synthetic',conversation_id:'conv-1',role:'agent',content:'Yes, we install garden offices across Surrey.'});resolve(undefined);},20)):(stall=openStall()).stalled}};
 return {entry,order};
}

test('AT60 switching to text stops audio first, settles the final spoken turn and returns its reply',async()=>{
 const holder:any={};const ctx=await fixture({entry:new Proxy({},{get:(_t,p)=>holder.entry[p],set:(_t,p,v)=>{holder.entry[p]=v;return true;}})});
 const {entry,order}=liveEntry(ctx.tables);holder.entry=entry;
 const response=await ctx.call({to:'text',lease:{id:'lease-1',secret:'lease-secret'}});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.deepEqual(order,['stop-audio','flush','settled','close'],'Audio stops before settling; the session closes after it');
 assert.ok(data.messages.some(m=>m.content.includes('install garden offices across Surrey')),'The reply to the last spoken turn is delivered in text');
 assert.equal(data.handover.status,'completed');assert.equal(data.handover.outputGeneration,5);assert.equal(data.handover.recoverable,false);
 const conversation=ctx.tables.Conversation[0];
 assert.equal(conversation.active_channel,'text');
 assert.equal(ctx.tables.Conversation.length,1,'The same conversation continues');
 const event=readState(conversation).events.at(-1);
 assert.deepEqual({type:event.type,from:event.from,to:event.to,status:event.status},{type:'channel_switch',from:'voice',to:'text',status:'completed'});
 assert.equal(data.handover.stateVersion,readState(conversation).state_version);
});

test('a settle timeout leaves a recoverable switching state on the same conversation',async()=>{
 const holder:any={};const ctx=await fixture({entry:new Proxy({},{get:(_t,p)=>holder.entry[p],set:(_t,p,v)=>{holder.entry[p]=v;return true;}})});
 const {entry,order}=liveEntry(ctx.tables,{settle:false});holder.entry=entry;
 const data=await (await ctx.call({to:'text',lease:{id:'lease-1',secret:'lease-secret'}},{settleMs:30})).json();
 assert.equal(data.handover.status,'switching');assert.equal(data.handover.recoverable,true);
 assert.deepEqual(order,['stop-audio','flush','close']);
 assert.equal(ctx.tables.Conversation.length,1);
 assert.equal(ctx.tables.Conversation[0].channel_switch.status,'switching');
});

test('AT52 and AT25 a forged session changes nothing; a forged lease touches no voice session; a pending booking is reported',async()=>{
 const holder:any={};const ctx=await fixture({entry:new Proxy({},{get:(_t,p)=>holder.entry[p],set:(_t,p,v)=>{holder.entry[p]=v;return true;}}),conversation:{action_attempts:[{id:'a1',action:'callback_booking',status:'running'}]}});
 const {entry,order}=liveEntry(ctx.tables);holder.entry=entry;
 const forged=await ctx.call({to:'text',sessionToken:'not-the-token'});
 assert.equal(forged.status,403);
 assert.equal(ctx.tables.Conversation[0].active_channel,undefined,'No state changes before access is established');
 const otherLease=await (await ctx.call({to:'text',lease:{id:'lease-1',secret:'wrong'}})).json();
 assert.deepEqual(order,[],'A lease that does not match this conversation is never stopped');
 assert.deepEqual(otherLease.handover.pendingOperation,{kind:'callback_booking',status:'running',attempt_id:'a1'},'Switching does not cancel a running booking');
 assert.equal((await ctx.call({to:'video'})).status,400);
});

test('AT60 final speech still waiting for delegation is processed on flush, not dropped',async()=>{
 const asked:string[]=[];
 const controller=createLiveVoiceController({send(){},onTurn(){},onError:assert.fail,ask:async question=>{asked.push(question);return {answer:'Noted.'};}});
 controller.handle({type:'session.input_transcript.delta',delta:'Actually make it Friday'});
 await controller.flush();
 assert.deepEqual(asked,['Actually make it Friday']);
 controller.close();
});

test('AT58 the browser handover stops audio, sends its lease and returns the acknowledged state',async()=>{
 const calls:any[]=[];let interrupts=0,pauses=0;
 const options={voiceProvider:'elevenlabs',session:()=>({key:'synthetic-key',hostOrigin:'https://example.invalid',conversationId:'conv-1',sessionToken:'t'}),onSession(){},onTurn(){},onState(){},onCaption(){},onVisitorSpeech(){},onError:assert.fail,
  invoke:async(name,body)=>{calls.push({name,body});if(body.action==='start')return {data:{id:'lease-1',secret:'lease-secret',maxDurationMs:900000}};if(name==='switchConversationMode')return {data:{messages:[{role:'agent',content:'Hello'}],handover:{status:'completed'}}};return {data:{turns:[],audioClips:[],waited:false}};}};
 const connection=await connectLiveVoice(options,{createVoiceCapture:async()=>({listen(){},pause(){pauses++;},interrupt(){interrupts++;},play:async()=>{},dispose(){}})});
 const data=await connection.handover();
 assert.equal(data.handover.status,'completed');
 const sw=calls.find(call=>call.name==='switchConversationMode');
 assert.deepEqual(sw.body.lease,{id:'lease-1',secret:'lease-secret'});
 assert.equal(sw.body.to,'text');assert.equal(sw.body.conversationId,'conv-1','The same conversation continues');
 assert.ok(pauses>=1,'The microphone stops listening at once');
 assert.equal(connection.closed,true);
});
