// CH11 explicit capabilities. Features are enabled per environment by ENGAGE_CAPABILITIES (a comma-separated
// list) instead of by matching the Dev hostname. When the variable is not set, the Dev origin keeps exactly
// the features it had before this change and every other environment has none, so deploying this file
// changes nothing. Tenant capabilities additionally require the workspace to opt in. Host and origin
// authorisation, session checks and server-side credentials are unchanged.
export const DEV_ORIGIN='https://engage-dev.mialab.co.uk';
export const ENVIRONMENT_CAPABILITIES=['guided_handoff','voice_forms','live_voice','elevenlabs','platform_guardrails','conversation_examples','conversation_web_v1','native_voice_v1','native_claims_v1','small_talk_v1','streaming_answers_v1','commerce_v1'] as const;
// P2-01 native_voice_v1 is a pilot: off unless ENGAGE_CAPABILITIES lists it and the workspace opts in.
// native_claims_v1 (one voice from start to finish) also needs native_voice_v1: approved claims are voiced by the live
// model and checked before playback.
// Next 4 small_talk_v1: off unless ENGAGE_CAPABILITIES lists it, the workspace has it and its owner switches small talk on.
// Speed step 2 streaming_answers_v1: since v0.12 streaming is off unless STREAM_ANSWERS=on, and a workspace can opt out
// with streaming_answers_off (see streamed-answer.ts). The capability remains for reporting only: it has no staff switch.
// v0.7 commerce_v1 (Shop and payments, assisted purchases): off unless ENGAGE_CAPABILITIES lists it and Detent staff switch
// it on for the workspace. It is never default-on. Purchases then have their own switch in the customer's settings.
// v0.7 day-one gating: proactive_v1, live_handover_v1 and detent_actions_v1 are per-customer entitlements with no
// environment capability (they are not in ENVIRONMENT_CAPABILITIES, so tenantCapability is always false for them). Read
// them with featureEntitled in shared/entitlements.ts, never with tenantCapability.
export const TENANT_CAPABILITIES=['conversation_web_v1','native_voice_v1','native_claims_v1','small_talk_v1','streaming_answers_v1','commerce_v1','proactive_v1','live_handover_v1','detent_actions_v1'] as const;

const LEGACY_DEV=['guided_handoff','voice_forms','live_voice','elevenlabs','conversation_examples','conversation_web_v1'];

export function environmentCapabilities(env:any=process.env){
 const raw=env.ENGAGE_CAPABILITIES;
 if(typeof raw==='string')return new Set(raw.split(',').map((item:string)=>item.trim()).filter((item:string)=>(ENVIRONMENT_CAPABILITIES as readonly string[]).includes(item)));
 if(env.PUBLIC_ORIGIN!==DEV_ORIGIN)return new Set<string>();
 return new Set([...LEGACY_DEV,...(env.SQL_DATABASE==='Detent-Engage-Dev'?['platform_guardrails']:[])]);
}
export const capabilityEnabled=(name:string,env:any=process.env)=>environmentCapabilities(env).has(name);

// v0.7 day-one gating: the production setting documented in docs/GO-LIVE.md (section 2) and docs/DAY-ONE-GATING.md.
// Without ENGAGE_CAPABILITIES a non-Dev address has no features at all, so ChatGPT Live voice, spoken forms, guided
// handoff and the Conversation Web are hidden by accident. The staff console shows these warnings on Platform settings.
// commerce_v1, elevenlabs, the voice pilots and small talk are deliberately not in the production list.
export const PRODUCTION_CAPABILITIES=['guided_handoff','voice_forms','live_voice','conversation_examples','conversation_web_v1','platform_guardrails'] as const;
export function capabilityWarnings(env:any=process.env){
 const warnings:string[]=[];
 if(typeof env.ENGAGE_CAPABILITIES!=='string'){
  if(env.PUBLIC_ORIGIN!==DEV_ORIGIN)warnings.push('ENGAGE_CAPABILITIES is not set, so this environment has no features: voice and the Conversation Web are hidden from every customer. Set it to '+PRODUCTION_CAPABILITIES.join(',')+' and restart Engage.');
  return warnings;
 }
 const allowed=environmentCapabilities(env),missing=PRODUCTION_CAPABILITIES.filter(item=>!allowed.has(item));
 if(missing.length&&env.PUBLIC_ORIGIN!==DEV_ORIGIN)warnings.push('ENGAGE_CAPABILITIES leaves out '+missing.join(', ')+'. The production setting is '+PRODUCTION_CAPABILITIES.join(',')+'.');
 return warnings;
}

// A tenant feature is on only when the environment allows it and the workspace has opted in.
// v0.13: features every business should have are on by default, so no one has to switch them on per customer (the
// Conversation Web, where each business designs its own flows, was hidden from TDR for exactly that reason). Detent
// staff can still switch one off for a business; that is recorded in capabilities_off.
export const DEFAULT_ON_TENANT_CAPABILITIES=['conversation_web_v1'];
export function workspaceHasCapability(workspace:any,name:string){
 // Switched off for this business always wins.
 if(Array.isArray(workspace?.capabilities_off)&&workspace.capabilities_off.includes(name))return false;
 if(Array.isArray(workspace?.capabilities)&&workspace.capabilities.includes(name))return true;
 return DEFAULT_ON_TENANT_CAPABILITIES.includes(name);
}
export function tenantCapability(workspace:any,name:string,env:any=process.env){
 return (TENANT_CAPABILITIES as readonly string[]).includes(name)&&capabilityEnabled(name,env)&&workspaceHasCapability(workspace,name);
}

// A provider is ready only when its server-side key is configured. Keys are never exposed.
export function providerReady(provider:'openai'|'elevenlabs',env:any=process.env){
 return provider==='openai'?!!env.OPENAI_API_KEY:!!env.ELEVENLABS_API_KEY;
}
