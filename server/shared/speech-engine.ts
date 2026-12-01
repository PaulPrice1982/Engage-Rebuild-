import {LIVE_VOICE_ORIGIN} from './live-voice.ts';
import {tenantCapability} from './capabilities.ts';

export const speechEnginePath = '/api/elevenlabs/speech-engine';
export const bridalDemoKey = 'kb_0d21c9d500ff6bf1bb1ec2dfbdbbe68a8ad5';
export const validEngineId = value => typeof value === 'string' && /^seng_[A-Za-z0-9_-]{1,150}$/.test(value);

export const BRIDAL_REALTIME_PROVIDER = 'openai-realtime';
export const BRIDAL_REALTIME_MODEL = 'gpt-realtime-2';

export function bridalRealtimeAvailable({key,hostOrigin,testHarness}) {
 return testHarness!==true&&process.env.PUBLIC_ORIGIN===LIVE_VOICE_ORIGIN&&hostOrigin===LIVE_VOICE_ORIGIN&&
  key===bridalDemoKey&&!!process.env.OPENAI_API_KEY;
}

// P2-01: native continuous voice for a piloting business, outside the Bridal demo. Never in the test harness.
export function nativeVoiceAvailable(workspace,body){
 return body?.testHarness!==true&&tenantCapability(workspace,'native_voice_v1')&&!!process.env.OPENAI_API_KEY;
}

export function bridalLiveProvider(workspace,body){
 if(body.testHarness||body.key!==bridalDemoKey||body.hostOrigin!==LIVE_VOICE_ORIGIN||process.env.PUBLIC_ORIGIN!==LIVE_VOICE_ORIGIN)return '';
 if(workspace.bridal_voice_provider==='openai-realtime'||workspace.bridal_voice_provider==='elevenlabs-speech-engine')return workspace.bridal_voice_provider;
 return bridalSpeechEngine(body.key,body.hostOrigin)||workspace.voice_provider==='elevenlabs'?'elevenlabs-speech-engine':'openai-realtime';
}

export function bridalSpeechEngine(key, hostOrigin) {
 const engineId = process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID || '';
 if (process.env.PUBLIC_ORIGIN === LIVE_VOICE_ORIGIN && hostOrigin === LIVE_VOICE_ORIGIN &&
     key === bridalDemoKey && process.env.ELEVENLABS_API_KEY && validEngineId(engineId)) return engineId;
 return '';
}
