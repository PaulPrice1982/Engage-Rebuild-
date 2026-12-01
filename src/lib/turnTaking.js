// P2-03 browser half of semantic turn-taking. Mirrors server/shared/turn-taking.ts isBackchannel; a test keeps the
// two in agreement. Speech start ducks exact-wording playback; speech that continues past CONFIRM_MS, or a
// transcript that is not a backchannel, stops it.
export const CONFIRM_MS=350;
const normal=text=>String(text||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9@.\s-]/g,' ').replace(/\s+/g,' ').trim();
const BACKCHANNEL=/^(?:m+[- ]?h+m+|m+h+m+|mhm|uh[- ]?huh|yeah|yep|yes|ok(?:ay)?|right|sure|i see|got it|ah+|oh+|alright|cool|great|lovely)(?: (?:yeah|yep|okay|ok|right|sure))?$/;
export const isBackchannel=text=>BACKCHANNEL.test(normal(text).replace(/[.]/g,'').trim());

// Device form and likely audio output, for the server's listening settings. Labels are read only when the
// browser already exposes them; nothing is requested for this.
export async function describeDevice(dependencies={}){
 const nav=dependencies.navigator||globalThis.navigator||{};
 const mobile=nav.userAgentData?.mobile===true||/Mobi|Android|iPhone|iPad/i.test(String(nav.userAgent||''));
 let output='unknown';
 try{const devices=await nav.mediaDevices?.enumerateDevices?.()||[];const labels=devices.filter(d=>d.kind==='audiooutput'||d.kind==='audioinput').map(d=>String(d.label||''));
  if(labels.some(label=>/head(?:set|phone)|airpods|buds|bluetooth|hands-?free/i.test(label)))output='headset';else if(mobile)output='speaker';}catch{}
 return {form:mobile?'mobile':'desktop',output};
}

export function createSemanticBargeIn({duck,restore,stop,confirmMs=CONFIRM_MS,schedule=(fn,ms)=>setTimeout(fn,ms),cancel=t=>clearTimeout(t)}){
 let active=false,ended=false,timer=null;
 const finish=()=>{if(timer!==null){cancel(timer);timer=null;}active=false;};
 return {
  speechStarted(){if(active)return;active=true;ended=false;duck();timer=schedule(()=>{timer=null;if(active&&!ended){finish();stop();}},confirmMs);},
  speechStopped(){ended=true;},
  transcript(text){if(!active)return;if(timer!==null&&!ended)return;finish();if(isBackchannel(text))restore();else stop();},
  get active(){return active;},
 };
}
