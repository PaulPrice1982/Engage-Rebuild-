#!/usr/bin/env node
// Spec v3.1 SCALE-06: verify provider quotas and forecast headroom for the capacity target.
//
// Status: UNVERIFIED in the build environment (no provider key is available there). This is an action for the account
// owner, run on the target environment where OPENAI_API_KEY is already set. The key is read from the environment and is
// never printed, logged or written to the report.
//
// Both channels use ChatGPT Live (LIVE_MODEL, default gpt-realtime-2): typed turns that are not instant answers and
// every voice call each use the Realtime API. Its limits are shown in the provider console (Settings, Limits), not in
// response headers, so they are entered here by the account owner.
//
//   1. Forecast (no network): what the target load needs.
//        node scripts/load/quota-check.mjs --users 3000 --turns-per-minute 2 --tokens-per-turn 6000 --voice-share 0.5
//   2. Check: confirms the configured key can use the Live model (one free model lookup, no generation), then compares
//      the console limits with the forecast.
//        node scripts/load/quota-check.mjs --check --rpm 10000 --tpm 30000000 --realtime-sessions 3000 [--out quota.json]
import {writeFileSync} from 'node:fs';

const arg=(name,fallback)=>{const i=process.argv.indexOf('--'+name);if(i<0)return fallback;const v=process.argv[i+1];return v===undefined||v.startsWith('--')?true:v;};
const users=Number(arg('users',3000)),turnsPerMinute=Number(arg('turns-per-minute',2)),tokensPerTurn=Number(arg('tokens-per-turn',6000));
const voiceShare=Math.min(1,Math.max(0,Number(arg('voice-share',0.5)))),instantShare=Math.min(1,Math.max(0,Number(arg('instant-share',0.3))));
const headroom=Number(arg('headroom',1.5));

// Instant answers make no model call, so they need no quota. Voice turns run inside the Realtime session.
const textTurnsPerMinute=users*(1-voiceShare)*turnsPerMinute*(1-instantShare);
const forecast={users,turns_per_minute_per_user:turnsPerMinute,voice_share:voiceShare,instant_share:instantShare,headroom,
 text_requests_per_minute:Math.ceil(textTurnsPerMinute*headroom),text_tokens_per_minute:Math.ceil(textTurnsPerMinute*tokensPerTurn*headroom),
 realtime_concurrent_sessions:Math.ceil(users*voiceShare*headroom)};

const report={checked_at:new Date().toISOString(),forecast,limits:null,verdict:'forecast only'};
if(arg('check',false)){
 const key=process.env.OPENAI_API_KEY;
 if(!key){console.error('OPENAI_API_KEY is not set in this environment.');process.exit(2);}
 const model=String(arg('model',process.env.LIVE_MODEL||'gpt-realtime-2'));
 const response=await fetch('https://api.openai.com/v1/models/'+encodeURIComponent(model),{headers:{authorization:'Bearer '+key},signal:AbortSignal.timeout(20000)});
 const entered=name=>Number(arg(name,0))||null;
 report.limits={model,model_available:response.status===200,http_status:response.status,
  requests_per_minute:entered('rpm'),tokens_per_minute:entered('tpm'),realtime_concurrent_sessions:entered('realtime-sessions')};
 const gaps=[],unchecked=[];
 const compare=(have,need,label)=>{if(have===null)unchecked.push(label);else if(have<need)gaps.push(label);};
 compare(report.limits.requests_per_minute,forecast.text_requests_per_minute,'requests a minute');
 compare(report.limits.tokens_per_minute,forecast.text_tokens_per_minute,'tokens a minute');
 compare(report.limits.realtime_concurrent_sessions,forecast.realtime_concurrent_sessions,'concurrent Realtime sessions');
 report.verdict=!report.limits.model_available?'the key cannot use '+model+' (HTTP '+response.status+')'
  :gaps.length?'short of the forecast: '+gaps.join(', '):unchecked.length?'not checked: '+unchecked.join(', '):'sufficient for the forecast';
}
console.log(JSON.stringify(report,null,1));
if(arg('out',''))writeFileSync(String(arg('out')),JSON.stringify(report,null,1));
