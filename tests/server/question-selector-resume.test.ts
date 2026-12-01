// CH01 regressions (AT11, AT61, AT62): the real chat and resume handlers run against an in-memory
// store with synthetic tenant data. Only the provider boundary, client lookup and evidence retrieval
// are stubbed, so the question selection, persistence and resume logic under test are the shipped code.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as bd from '../../server/shared/bd.ts';
import * as handoff from '../../server/shared/handoff.ts';
import * as guardrails from '../../server/shared/guardrails.ts';
import * as conversationText from '../../server/shared/conversation.ts';
import * as persona from '../../server/shared/persona.ts';
import * as approvedScope from '../../server/shared/approved-scope.ts';
import * as responseQuality from '../../server/shared/response-quality.ts';
import * as platformGuardrails from '../../server/shared/platform-guardrails.mjs';
import * as calendar from '../../server/shared/calendar.ts';
import * as behaviour from '../../server/shared/assistant-behaviour.mjs';
import * as speechEngine from '../../server/shared/speech-engine.ts';
import * as bridal from '../../server/shared/bridal-exploration.ts';
import * as requestType from '../../server/shared/request-type.mjs';
import * as voiceForm from '../../server/shared/voice-form.ts';
import * as pendingQuestion from '../../server/shared/pending-question.ts';

const PASSAGE='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey.';
const FOLLOW_UP='What would you mainly like the garden room for?';

async function fixture(){
 const workspace={id:'ws-synthetic',owner_email:'owner@example.invalid',status:'active',business_name:'Synthetic Garden Rooms',embed_key:'synthetic-key',access_mode:'public',allowed_origins:['https://synthetic.example.invalid'],access_version:'1'};
 const questions=bd.defaultBank().map(q=>bd.rowFor(workspace,q,1,'published','owner@example.invalid'));
 const {service,tables}=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'cfg-1',workspace_id:workspace.id,version:1,status:'published',goal:'qualify_and_book',booking_mode:'callback_request'}],BDQuestion:questions.map((q,i)=>({id:'q-'+i,...q})),KnowledgeSource:[{id:'source-1',workspace_id:workspace.id,title:'Services',approved:true,status:'ready'}]});
 const prompts:string[]=[];
 const generateEvidence=async(_service,_workspace,request)=>{
  const properties=request.response_json_schema?.properties||{};
  prompts.push(Object.keys(properties).join(','));
  if(properties.domain)return {domain:'related',service_excerpt_id:'E1',supported:true,evidence:[{excerpt_id:'E1'}],draft_answer:'We design and install insulated garden offices.',brief_answer:'Yes, we install garden offices.',request_understood:true,needs_clarification:false};
  if(properties.intent)return {intent:'need_stated',answers:[]};
  if(properties.question)return {question:FOLLOW_UP};
  return null;
 };
 const client={asServiceRole:service,auth:{me:async()=>null}};
 const shared={'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../shared/access.ts':{authorizeWorkspace:async()=>({error:'not staff'}),findWorkspaceByKey:async(_c,key)=>key===workspace.embed_key?structuredClone(tables.Workspace[0]):null},
  '../../shared/guardrails.ts':{...guardrails,widgetAccess:async()=>true},'../../shared/bd.ts':bd,'../../shared/handoff.ts':handoff,'../../shared/approved-scope.ts':approvedScope,'../../shared/request-type.mjs':requestType,'../../shared/pending-question.ts':pendingQuestion};
 const {default:chat}=await loadSource('server/functions/chatWithAgent/entry.ts',{...shared,
  '../../shared/callback-config.ts':{callbackSnapshot:async()=>({})},'../../shared/pilot.ts':{requestUser:async()=>null},
  '../../shared/knowledge.ts':{alternateKnowledgeQuery:()=>'',customerEvidencePassages:()=>[{excerpt_id:'E1',chunk_id:'chunk-1',quote:PASSAGE}]},
  '../../shared/conversation.ts':conversationText,'../../shared/persona.ts':persona,
  '../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Services',content:PASSAGE}]})},
  '../../shared/ai.ts':{generateEvidence},
  '../../shared/response-quality.ts':{...responseQuality,renderApprovedReply:async()=>({method:'paraphrase',answer:'Yes, we design and install insulated garden offices.'})},
  '../../shared/platform-guardrails.mjs':{platformGuardrails:{active:async()=>platformGuardrails.DEFAULT_GUARDRAILS}},
  '../../shared/calendar.ts':calendar,'../../shared/assistant-behaviour.mjs':behaviour,'../../shared/speech-engine.ts':speechEngine,'../../shared/bridal-exploration.ts':bridal});
 const {default:resume}=await loadSource('server/functions/resumeConversation/entry.ts',{...shared,'../../shared/voice-form.ts':voiceForm});
 const post=(handler,body)=>handler(new Request('https://api.example.invalid/api/functions/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:workspace.embed_key,hostOrigin:'https://synthetic.example.invalid',...body})}));
 return {chat,resume,post,tables,prompts};
}

async function withNonGuidedOrigin(work){
 const previous=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage.example.invalid';
 try{assert.equal(handoff.guidedHandoffEnabled(),false);return await work();}
 finally{if(previous===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=previous;}
}

test('AT61 a non-guided tenant reaches qualification through the real question selector',()=>withNonGuidedOrigin(async()=>{
 const {chat,post,tables}=await fixture();
 const response=await post(chat,{message:'Do you install garden offices?'});
 assert.equal(response.status,200);
 const data=await response.json();
 assert.ok(data.bd,'Qualification state must be returned, not swallowed by a failed selector call');
 assert.equal(data.bd.state,'qualifying');
 assert.equal(data.bd.question.key,'need');
 assert.equal(data.bd.question.wording,FOLLOW_UP);
 const conversation=tables.Conversation[0];
 assert.deepEqual(conversation.bd_asked_keys,['need']);
 assert.equal(conversation.bd_pending_question.key,'need');
 assert.equal(conversation.bd_pending_question.wording,FOLLOW_UP);
 assert.equal(conversation.bd_pending_question.message_id,data.questionMessageId);
 assert.ok(tables.Message.some(row=>row.id===data.questionMessageId&&row.content===FOLLOW_UP),'The asked question is stored in the transcript');
}));

test('AT62 resume restores the outstanding question instead of selecting an earlier or unasked one',()=>withNonGuidedOrigin(async()=>{
 const {chat,resume,post,tables}=await fixture();
 const first=await (await post(chat,{message:'Do you install garden offices?'})).json();
 assert.equal(first.bd.question.key,'need');
 // The visitor asked for a callback. A later turn asked buying stage; the earlier need question was passed over, not answered.
 const conversation=tables.Conversation[0];
 const wording='Are you still comparing options, or ready to go ahead?';
 Object.assign(conversation,{bd_booking_requested:true,bd_handoff:'accepted',bd_asked_keys:['need','buying_stage'],bd_state:'qualifying',bd_pending_question:{key:'buying_stage',wording,message_id:'message-later',asked_at:new Date().toISOString()}});
 const restored=await (await post(resume,{conversationId:conversation.id,sessionToken:first.sessionToken})).json();
 assert.equal(restored.bd.state,'qualifying');
 assert.equal(restored.bd.question.key,'buying_stage','Resume must not select the earlier need question again');
 assert.equal(restored.bd.question.wording,wording,'The delivered wording is restored, not regenerated');
 assert.equal(restored.bd.questionRestored,true);
}));

test('AT62 an answered pending question is not restored; resume continues from the asked-key ledger',()=>withNonGuidedOrigin(async()=>{
 const {chat,resume,post,tables}=await fixture();
 const first=await (await post(chat,{message:'Do you install garden offices?'})).json();
 Object.assign(tables.Conversation[0],{bd_booking_requested:true,bd_handoff:'accepted'});
 tables.LeadAnswer.push({id:'answer-1',workspace_id:'ws-synthetic',conversation_id:tables.Conversation[0].id,question_key:'need',value:'A home office',source:'visitor',confirmed:true,answered_at:new Date().toISOString()});
 const restored=await (await post(resume,{conversationId:tables.Conversation[0].id,sessionToken:first.sessionToken})).json();
 assert.notEqual(restored.bd.question?.key,'need','An answered question is never restored');
 assert.equal(restored.bd.questionRestored,false);
 assert.equal(restored.bd.question.key,'buying_stage','The next unasked required question follows the answered one');
}));

test('AT11 "What was the question?" repeats the outstanding question once and records the permitted-repeat reason',()=>withNonGuidedOrigin(async()=>{
 const {chat,post,tables,prompts}=await fixture();
 const first=await (await post(chat,{message:'Do you install garden offices?'})).json();
 const promptsBefore=prompts.length;
 const response=await post(chat,{message:'Sorry, what was the question?',conversationId:first.conversationId,sessionToken:first.sessionToken});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.answer,FOLLOW_UP,'The exact delivered wording is repeated');
 assert.equal(data.answerStatus,'repeat_question');
 assert.equal(data.bd.question.key,'need');
 assert.equal(data.questionMessageId,'','The repeated wording is the reply itself, not a second duplicate message');
 assert.equal(prompts.length,promptsBefore,'Repeating a stored question needs no model call');
 const conversation=tables.Conversation[0];
 assert.deepEqual(conversation.bd_asked_keys,['need']);
 assert.equal(conversation.bd_question_repeats.length,1);
 assert.deepEqual({key:conversation.bd_question_repeats[0].key,reason:conversation.bd_question_repeats[0].reason},{key:'need',reason:'visitor_requested_repeat'});
 assert.equal(tables.Message.filter(row=>row.role==='agent'&&row.content===FOLLOW_UP).length,2,'Original question plus one requested repeat');
}));

test('AT11 a repeat request with no outstanding question does not invent one',()=>withNonGuidedOrigin(async()=>{
 const {chat,post,tables}=await fixture();
 const data=await (await post(chat,{message:'What was the question?'})).json();
 assert.notEqual(data.answerStatus,'repeat_question');
 assert.equal(tables.Conversation[0].bd_question_repeats,undefined);
}));
