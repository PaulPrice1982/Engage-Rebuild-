import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
// v0.7 limits: manageLiveVoice now records voice starts with recordVoiceUse (no daily refusal), so the sandbox provides it.
import {voiceAccess,reserveVoiceUse,recordVoiceUse,validVoiceSession} from '../../server/shared/voice.ts';
import {liveVoiceEnabled} from '../../server/shared/live-voice.ts';
import {bridalSpeechEngine,BRIDAL_REALTIME_PROVIDER} from '../../server/shared/speech-engine.ts';
import {digestToken} from '../../server/shared/guardrails.ts';
test('live endpoint gates Dev, tenant access, conversation secrets, SDP and session leases before connecting',async()=>{
 const oldOrigin=process.env.PUBLIC_ORIGIN,oldKey=process.env.OPENAI_API_KEY,oldLive=process.env.LIVE_ENGINE;
 // v0.16: voiceAccess reads the Live switch from the environment, so the stub below no longer reaches it; Live is
 // switched off here so this test still covers the pre-Live gates. The Live gate has its own test (live-voice-gate).
 process.env.LIVE_ENGINE='off';
 let user={email:'owner@example.invalid',role:'user'},starts=0;
 const workspace={id:'tenant-a',owner_email:user.email,status:'active',voice_enabled:true,access_mode:'internal',embed_key:'public-key'};
 const conversation={id:'conversation-a',workspace_id:workspace.id,expires_at:new Date(Date.now()+60000).toISOString(),session_digest:await digestToken('conversation-secret')};
 const client={auth:{me:async()=>user},asServiceRole:{entities:{Workspace:{filter:async()=>[workspace]},Conversation:{get:async()=>conversation},VoiceUsage:{filter:async()=>[],create:async()=>({})}}}};
 let closed=false;
 const context=vm.createContext({Response,Date,JSON,Number,String,process,createClientFromRequest:()=>client,voiceAccess,reserveVoiceUse,recordVoiceUse,validVoiceSession,liveVoiceEnabled,bridalSpeechEngine,BRIDAL_REALTIME_PROVIDER,
  // v0.14: the harness injects imports by hand; ChatGPT Live is off here so the existing gates are what is tested.
  liveEngineEnabled:()=>false,
  // Spec v3.1: the entry now imports voiceOwner/internalHeaders for cross-process forwarding; the hand-built harness must
  // supply them. No other process owns these calls, so the existing 403 expectations are unchanged.
  voiceOwner:async()=>null,internalHeaders:()=>({}),
  findLiveVoice:(id,secret,tenant,idOfConversation)=>id==='lease'&&secret==='lease-secret'&&tenant===workspace.id&&idOfConversation===conversation.id?{closed:false,error:'',seq:0,turns:[],close(){closed=true;}}:null,
  startLiveVoice:async()=>{starts++;return {id:'lease',secret:'lease-secret',sdp:'synthetic-answer'};},
 });
 const source=fs.readFileSync(new URL('../../server/functions/manageLiveVoice/entry.ts',import.meta.url),'utf8').replace(/^import .*;\r?\n/gm,'').replace('export default async function(req)','async function handler(req)');
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText+'\nthis.handler=handler',context);
 const call=patch=>context.handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'start',key:'public-key',conversationId:conversation.id,sessionToken:'conversation-secret',sdp:'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\nm=application 9 UDP/DTLS/SCTP webrtc-datachannel',...patch})}));
 try{
  process.env.OPENAI_API_KEY='synthetic';process.env.PUBLIC_ORIGIN='https://engage.mialab.co.uk';assert.equal((await call({})).status,404);assert.equal(starts,0);
  process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';user=null;assert.equal((await call({})).status,403);assert.equal(starts,0);
  user={email:'intruder@example.invalid',role:'user'};assert.equal((await call({})).status,403);
  user={email:workspace.owner_email,role:'user'};assert.equal((await call({sessionToken:'wrong'})).status,403);assert.equal((await call({sdp:'https://attacker.invalid'})).status,400);assert.equal(starts,0);
  assert.equal((await call({voiceProvider:BRIDAL_REALTIME_PROVIDER})).status,403);assert.equal(starts,0);
  assert.equal((await call({})).status,200);assert.equal(starts,1);
  assert.equal((await call({action:'status',id:'lease',secret:'foreign-secret'})).status,403);
  conversation.workspace_id='foreign';assert.equal((await call({action:'status',id:'lease',secret:'lease-secret'})).status,403);conversation.workspace_id=workspace.id;
  assert.equal((await call({action:'stop',id:'lease',secret:'lease-secret'})).status,200);assert.equal(closed,true);
  workspace.voice_enabled=false;assert.equal((await call({})).status,403);assert.equal(starts,1);
 }finally{if(oldOrigin===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=oldOrigin;if(oldKey===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=oldKey;if(oldLive===undefined)delete process.env.LIVE_ENGINE;else process.env.LIVE_ENGINE=oldLive;}
});
