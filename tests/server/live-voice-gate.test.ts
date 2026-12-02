// v0.15.1: with ChatGPT Live on, a visitor's voice session is admitted on the OpenAI key alone, for every business and
// in Try assistant. The older pilot and bridal-demo gates refused it ("GPT-Realtime-2 is unavailable for this
// assistant") although a key was configured. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadSource} from './helpers/load-source.ts';
import * as speechEngine from '../../server/shared/speech-engine.ts';
import * as capabilities from '../../server/shared/capabilities.ts';
import * as liveSwitch from '../../server/shared/live-switch.ts';

const workspace={id:'ws-synthetic',status:'active',voice_enabled:true,capabilities:[]};
async function gate(){
 const {voiceAccess}=await loadSource('server/shared/voice.ts',{'./access.ts':{findWorkspaceByKey:async()=>workspace},
  './guardrails.ts':{asList:(v:any)=>Array.isArray(v)?v:[],widgetAccess:async()=>true,digestToken:async(v:string)=>v},
  './speech-engine.ts':speechEngine,'./capabilities.ts':capabilities,'./live-switch.ts':liveSwitch});
 return voiceAccess;
}
async function withEnv(env:Record<string,string|undefined>,work:()=>Promise<void>){
 const keys=Object.keys(env),saved=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
 for(const k of keys){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}
 try{await work();}finally{for(const k of keys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}}
}

test('Live on: any business, website or Try assistant, is admitted with the key; a stale non-Live provider must reload',()=>withEnv({OPENAI_API_KEY:'test-key',LIVE_ENGINE:undefined},async()=>{
 const voiceAccess=await gate();
 for(const extra of [{},{testHarness:true}]){
  const body:any={key:'any-key',hostOrigin:'https://customer.example.invalid',action:'start',voiceProvider:speechEngine.BRIDAL_REALTIME_PROVIDER,...extra};
  const result:any=await voiceAccess({},new Request('https://api.example.invalid'),body);
  assert.equal(result.error,undefined,JSON.stringify(result));assert.equal(result.apiKey,'test-key');assert.equal(body.voiceProvider,speechEngine.BRIDAL_REALTIME_PROVIDER);
 }
 const stale:any=await voiceAccess({},new Request('https://api.example.invalid'),{key:'k',action:'start',voiceProvider:'elevenlabs-speech-engine'});
 assert.equal(stale.status,409);
}));

test('Live off: the previous gates apply unchanged',()=>withEnv({OPENAI_API_KEY:'test-key',LIVE_ENGINE:'off'},async()=>{
 const voiceAccess=await gate();
 const result:any=await voiceAccess({},new Request('https://api.example.invalid'),{key:'k',hostOrigin:'https://customer.example.invalid',voiceProvider:speechEngine.BRIDAL_REALTIME_PROVIDER});
 assert.equal(result.status,403);
}));
