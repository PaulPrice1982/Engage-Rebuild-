// Shared harness for the real chat and resume handlers. Only the provider boundary, client lookup and
// evidence retrieval are stubbed; question selection, state and persistence run as shipped.
import assert from 'node:assert/strict';
import {memoryService} from './memory-service.ts';
import {loadSource} from './load-source.ts';
import * as bd from '../../../server/shared/bd.ts';
import * as handoff from '../../../server/shared/handoff.ts';
import * as guardrails from '../../../server/shared/guardrails.ts';
import * as conversationText from '../../../server/shared/conversation.ts';
import * as persona from '../../../server/shared/persona.ts';
import * as approvedScope from '../../../server/shared/approved-scope.ts';
import * as responseQuality from '../../../server/shared/response-quality.ts';
import * as platformGuardrails from '../../../server/shared/platform-guardrails.mjs';
import * as calendar from '../../../server/shared/calendar.ts';
import * as behaviour from '../../../server/shared/assistant-behaviour.mjs';
import * as speechEngine from '../../../server/shared/speech-engine.ts';
import * as bridal from '../../../server/shared/bridal-exploration.ts';
import * as requestType from '../../../server/shared/request-type.mjs';
import * as voiceForm from '../../../server/shared/voice-form.ts';
import * as pendingQuestion from '../../../server/shared/pending-question.ts';
import * as conversationState from '../../../server/shared/conversation-state.ts';
import * as conversationTurns from '../../../server/shared/conversation-turns.ts';

export const PASSAGE='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey.';
export const FOLLOW_UP='What would you mainly like the garden room for?';

export async function fixture({extract=(_prompt:string)=>({intent:'need_stated',answers:[]}),questions:adjust=(rows:any[])=>rows,beforeAnswer=async(_prompt:string)=>{},workspaceExtra={},configExtra={},seed={},answerResult=null,render=null,smallTalk=(_prompt:string):any=>null,streamEvidence=null,modules={},dynamicImports=false}:any={}){
 let passage=PASSAGE,answerUnavailable=false;
 const workspace={id:'ws-synthetic',owner_email:'owner@example.invalid',status:'active',business_name:'Synthetic Garden Rooms',embed_key:'synthetic-key',access_mode:'public',allowed_origins:['https://synthetic.example.invalid'],access_version:'1',...workspaceExtra};
 const questions=adjust(bd.defaultBank().map(q=>bd.rowFor(workspace,q,1,'published','owner@example.invalid')));
 const {service,tables}=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'cfg-1',workspace_id:workspace.id,version:1,status:'published',goal:'qualify_and_book',booking_mode:'callback_request',...configExtra}],BDQuestion:questions.map((q,i)=>({id:'q-'+i,...q})),KnowledgeSource:[{id:'source-1',workspace_id:workspace.id,title:'Services',approved:true,status:'ready'}],...seed});
 const prompts:string[]=[],answerPrompts:string[]=[];
 const generateEvidence=async(_service,_workspace,request)=>{
  const properties=request.response_json_schema?.properties||{};
  prompts.push(Object.keys(properties).join(','));
  if(properties.domain){answerPrompts.push(request.prompt);await beforeAnswer(request.prompt);if(answerUnavailable)return null;if(answerResult)return answerResult;return {domain:'related',service_excerpt_id:'E1',supported:true,evidence:[{excerpt_id:'E1'}],draft_answer:'We design and install insulated garden offices.',brief_answer:'Yes, we install garden offices.',request_understood:true,needs_clarification:false};}
  if(properties.small_talk_reply)return smallTalk(request.prompt);
  if(properties.intent)return extract(request.prompt);
  if(properties.question)return {question:FOLLOW_UP};
  return null;
 };
 const client={asServiceRole:service,auth:{me:async()=>null}};
 const shared={'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../shared/access.ts':{authorizeWorkspace:async()=>({error:'not staff'}),findWorkspaceByKey:async(_c,key)=>key===workspace.embed_key?structuredClone(tables.Workspace[0]):null},
  '../../shared/guardrails.ts':{...guardrails,widgetAccess:async()=>true},'../../shared/bd.ts':bd,'../../shared/handoff.ts':handoff,'../../shared/approved-scope.ts':approvedScope,'../../shared/request-type.mjs':requestType,'../../shared/pending-question.ts':pendingQuestion,'../../shared/conversation-state.ts':conversationState,'../../shared/conversation-turns.ts':conversationTurns};
 const {default:chat}=await loadSource('server/functions/chatWithAgent/entry.ts',{...shared,
  '../../shared/callback-config.ts':{callbackSnapshot:async()=>({})},'../../shared/pilot.ts':{requestUser:async()=>null},
  '../../shared/knowledge.ts':{alternateKnowledgeQuery:()=>'',customerEvidencePassages:()=>[{excerpt_id:'E1',chunk_id:'chunk-1',quote:passage}]},
  '../../shared/conversation.ts':conversationText,'../../shared/persona.ts':persona,
  '../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null,workspaceKnowledgeSearch:async()=>({hasSources:true,indexStatus:'ready',search:()=>[{id:'chunk-1',source_id:'source-1',source_title:'Services',content:passage}]})},
  '../../shared/ai.ts':{generateEvidence},
  // Streaming is on by default from v0.9; without a fake stream the provider behaves like one that cannot stream.
  '../../shared/ai-stream.ts':{streamEvidence:streamEvidence||((service,workspace,request,{channel,signal}:any={})=>generateEvidence(service,workspace,request,channel,signal))},
  '../../shared/response-quality.ts':{...responseQuality,renderApprovedReply:async(input)=>render?render(input):({method:'paraphrase',answer:'Yes, we design and install insulated garden offices.'})},
  '../../shared/platform-guardrails.mjs':{platformGuardrails:{active:async()=>platformGuardrails.DEFAULT_GUARDRAILS}},
  '../../shared/calendar.ts':calendar,'../../shared/assistant-behaviour.mjs':behaviour,'../../shared/speech-engine.ts':speechEngine,'../../shared/bridal-exploration.ts':bridal,
  // v0.7 handoff stream: tests may replace further modules (for example the live handover entry point).
  // dynamicImports (opt-in): the shop tools chatWithAgent loads only for a shopping turn resolve too (load-source.ts).
  ...modules},{dynamic:dynamicImports});
 const {default:resume}=await loadSource('server/functions/resumeConversation/entry.ts',{...shared,'../../shared/voice-form.ts':voiceForm});
 const post=(handler,body,options=undefined)=>handler(new Request('https://api.example.invalid/api/functions/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({key:workspace.embed_key,hostOrigin:'https://synthetic.example.invalid',...body})}),options);
 // service is the same in-memory store the handlers use, so a test can change data through another real handler.
 return {chat,resume,post,tables,service,prompts,answerPrompts,setPassage:(text:string)=>{passage=text;},setAnswerUnavailable:(value:boolean)=>{answerUnavailable=value;}};
}

export async function withNonGuidedOrigin(work){
 const previous=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage.example.invalid';
 try{assert.equal(handoff.guidedHandoffEnabled(),false);return await work();}
 finally{if(previous===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=previous;}
}

