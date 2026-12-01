// CH11 coverage: explicit environment and tenant capabilities replace hostname checks without changing the
// behaviour of an existing deployment.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as caps from '../../server/shared/capabilities.ts';
import {guidedHandoffEnabled} from '../../server/shared/handoff.ts';
import {voiceFormsEnabled} from '../../server/shared/voice-form.ts';
import {liveVoiceEnabled} from '../../server/shared/live-voice.ts';
import {elevenLabsEnabled} from '../../server/shared/elevenlabs.ts';
import {guardrailsEnabled} from '../../server/shared/platform-guardrails.mjs';

const gates=()=>({guided:guidedHandoffEnabled(),forms:voiceFormsEnabled(),live:liveVoiceEnabled(),eleven:elevenLabsEnabled(),guardrails:guardrailsEnabled()});
async function withEnv(values:Record<string,string|undefined>,work:()=>void|Promise<void>){
 const keys=['PUBLIC_ORIGIN','SQL_DATABASE','ENGAGE_CAPABILITIES','OPENAI_API_KEY','ELEVENLABS_API_KEY'],saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 for(const key of keys){if(values[key]===undefined)delete process.env[key];else process.env[key]=values[key];}
 try{await work();}finally{for(const key of keys){if(saved[key]===undefined)delete process.env[key];else process.env[key]=saved[key];}}
}

test('without ENGAGE_CAPABILITIES the Dev origin keeps exactly its previous features and other origins keep none',async()=>{
 await withEnv({PUBLIC_ORIGIN:caps.DEV_ORIGIN,SQL_DATABASE:'Detent-Engage-Dev',OPENAI_API_KEY:'configured'},()=>assert.deepEqual(gates(),{guided:true,forms:true,live:true,eleven:true,guardrails:true}));
 await withEnv({PUBLIC_ORIGIN:caps.DEV_ORIGIN,SQL_DATABASE:'Other'},()=>assert.deepEqual(gates(),{guided:true,forms:true,live:false,eleven:true,guardrails:false}),);
 await withEnv({PUBLIC_ORIGIN:'https://engage.example.invalid',OPENAI_API_KEY:'configured'},()=>assert.deepEqual(gates(),{guided:false,forms:false,live:false,eleven:false,guardrails:false}));
});

test('an explicit capability list enables features on any environment, ignores unknown names and needs provider keys',async()=>{
 await withEnv({PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CAPABILITIES:' guided_handoff, live_voice ,made_up'},()=>{
  assert.deepEqual([...caps.environmentCapabilities()],['guided_handoff','live_voice']);
  assert.equal(guidedHandoffEnabled(),true);assert.equal(voiceFormsEnabled(),false);
  assert.equal(liveVoiceEnabled(),false,'Live voice is not declared ready without a provider key');
 });
 await withEnv({PUBLIC_ORIGIN:'https://engage.example.invalid',ENGAGE_CAPABILITIES:'live_voice',ELEVENLABS_API_KEY:'configured'},()=>assert.equal(liveVoiceEnabled(),true));
 await withEnv({PUBLIC_ORIGIN:caps.DEV_ORIGIN,ENGAGE_CAPABILITIES:''},()=>assert.deepEqual(gates().guided,false,'An explicit empty list turns Dev defaults off'));
});

test('a tenant capability needs both the environment and the workspace',async()=>{
 await withEnv({ENGAGE_CAPABILITIES:'conversation_web_v1'},()=>{
  assert.equal(caps.tenantCapability({capabilities:['conversation_web_v1']},'conversation_web_v1'),true);
  assert.equal(caps.tenantCapability({capabilities:[]},'conversation_web_v1'),false);
  assert.equal(caps.tenantCapability({capabilities:['guided_handoff']},'guided_handoff'),false,'Only listed tenant capabilities can be opted into');
 });
 await withEnv({},()=>assert.equal(caps.tenantCapability({capabilities:['conversation_web_v1']},'conversation_web_v1'),false));
});

test('provider readiness reflects configured server-side keys only',async()=>{
 await withEnv({},()=>{assert.equal(caps.providerReady('openai'),false);assert.equal(caps.providerReady('elevenlabs'),false);});
 await withEnv({OPENAI_API_KEY:'x'},()=>assert.equal(caps.providerReady('openai'),true));
});
