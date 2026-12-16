// P2-03 browser half of semantic turn-taking. Mirrors server/shared/turn-taking.ts isBackchannel; a test keeps the
// two in agreement. Speech start ducks exact-wording playback; speech that continues past CONFIRM_MS, or a
// transcript that is not a backchannel, stops it.
export const CONFIRM_MS=350;
const normal=text=>String(text||'').toLowerCase().replace(/[’']/g,'').replace(/[^a-z0-9@.\s-]/g,' ').replace(/\s+/g,' ').trim();
const BACKCHANNEL=/^(?:m+[- ]?h+m+|m+h+m+|mhm|uh[- ]?huh|yeah|yep|yes|ok(?:ay)?|right|sure|i see|got it|ah+|oh+|alright|cool|great|lovely)(?: (?:yeah|yep|okay|ok|right|sure))?$/;
export const isBackchannel=text=>BACKCHANNEL.test(normal(text).replace(/[.]/g,'').trim());

// Next 3: the kind of audio device, for per-class listening timings. Read from what the browser already exposes:
// device labels from enumerateDevices (only present once microphone permission is granted), the live microphone
// track's settings, and the user agent as a fallback. Labels and ids stay in the browser; only the class name, the
// form and the likely output are sent. Anything that cannot be told apart stays 'default'.
export const DEVICE_CLASSES=['default','mobile','desktop','wired_headset','bluetooth_headset','speakerphone'];
const BLUETOOTH=/bluetooth|airpods|\bbuds\b|galaxy buds|pixel buds|hands-?free|\bhfp\b|\ba2dp\b|\bbt\b|\bbeats\b|\bwh-\d|\bwf-\d/i;
const WIRED=/head(?:set|phone)|earphone|earpods|in-?ear|\busb\b.*\b(?:audio|headset)\b|\bwired\b|lightning|3\.5 ?mm|headset earpiece/i;
const EXTERNAL_SPEAKER=/speakerphone|conference|\bspeak \d|\bsync \d|powerconf|\bemeet\b|soundbar|\bmonitor\b|\bhdmi\b|displayport|\bexternal\b|\bjbl\b|\bsonos\b|\bbose\b.*speaker|\bspeaker\b/i;
const BUILT_IN=/built-?in|internal|macbook|imac|\brealtek\b|conexant|cirrus|intel|smart sound|microphone array|\biphone\b|\bipad\b|\bphone\b|\bhandset\b|speakers? *\(/i;
const pick=(devices,kind,id)=>{const list=devices.filter(d=>d.kind===kind);return list.find(d=>id&&d.deviceId===id)||list.find(d=>d.deviceId==='default')||list[0]||null;};
// Pure: decides the class from the active input and output labels, the microphone track settings and whether the
// browser reports a phone or tablet.
// v0.13: iPadOS Safari reports a Macintosh user agent ("Request desktop website" is on by default), so an iPad looked
// like a computer. A Macintosh that reports more than one touch point is an iPad.
export function isIPad(nav={}){
 const ua=String(nav?.userAgent||'');
 return /iPad/.test(ua)||(/Macintosh/.test(ua)&&Number(nav?.maxTouchPoints)>1);
}
// tablet: an iPad (or other tablet) on its own loudspeaker. Unless a headset is in use it gets the loudspeaker
// (speakerphone) profile: plain silence-based endpointing and far-field noise reduction, because the speaker is loud
// and the microphone hears the room.
/** @param {{mobile?:boolean,tablet?:boolean,input?:string,output?:string,settings?:{sampleRate?:number}}} [options] */
export function classifyAudioDevice({mobile=false,tablet=false,input='',output='',settings={}}={}){
 const labels=[input,output].map(label=>String(label||'').replace(/^default\s*-\s*/i,'').trim()),text=labels.join(' ');
 const narrowband=Number(settings?.sampleRate)>0&&Number(settings.sampleRate)<=16000;
 if(BLUETOOTH.test(text))return EXTERNAL_SPEAKER.test(labels[1])&&!WIRED.test(labels[1])&&!/airpods|buds|head/i.test(labels[1])?'speakerphone':'bluetooth_headset';
 // A headset label on a narrowband hands-free microphone is a Bluetooth headset even when the label does not say so.
 if(WIRED.test(text))return narrowband?'bluetooth_headset':'wired_headset';
 if(labels[1]&&EXTERNAL_SPEAKER.test(labels[1])&&!BUILT_IN.test(labels[1]))return 'speakerphone';
 if(tablet)return 'speakerphone';
 if(mobile)return 'mobile';
 if(labels.some(label=>label&&BUILT_IN.test(label)))return 'desktop';
 return 'default';
}
// Build 6.1.1: phone, tablet or desktop, for the phone voice profile (server/shared/phone-voice.ts). Only a phone changes
// anything; a tablet or computer is treated exactly as before. In order:
// - a touch screen whose shorter side is under 600 CSS pixels is a phone (this also catches an iPhone or Android phone
//   set to "Request desktop website", which reports a computer's user agent);
// - an iPad (including iPadOS Safari's Macintosh user agent with touch) or a Kindle or other named tablet is a tablet;
// - an iPhone or iPod is a phone; Android with "Mobile" in its user agent is a phone, Android without it (or whose
//   client hints say it is not mobile, or Firefox's "Tablet" token) a tablet;
// - a browser that reports itself as mobile (client hints or "Mobi") is a phone; anything else is a desktop.
/** @param {any} [nav] @param {any} [screen] */
export function formFactorOf(nav={},screen=undefined){
 const ua=String(nav?.userAgent||''),touch=Number(nav?.maxTouchPoints)>0;
 const shortSide=Math.min(Number(screen?.width)||0,Number(screen?.height)||0);
 if(touch&&shortSide>0&&shortSide<600)return 'phone';
 if(isIPad(nav)||/\bTablet\b|PlayBook|Silk|Kindle/i.test(ua))return 'tablet';
 if(/iPhone|iPod/.test(ua))return 'phone';
 if(/Android/i.test(ua))return /Mobile/i.test(ua)&&nav?.userAgentData?.mobile!==false?'phone':'tablet';
 if(nav?.userAgentData?.mobile===true||/Mobi|Windows Phone/i.test(ua))return 'phone';
 return 'desktop';
}
export async function describeDevice(dependencies={}){
 const nav=dependencies.navigator||globalThis.navigator||{};
 const tablet=isIPad(nav);
 const mobile=tablet||nav.userAgentData?.mobile===true||/Mobi|Android|iPhone|iPad/i.test(String(nav.userAgent||''));
 let settings={},input='',output='';
 try{settings=dependencies.stream?.getAudioTracks?.()[0]?.getSettings?.()||{};}catch{settings={};}
 try{const devices=await nav.mediaDevices?.enumerateDevices?.()||[];input=pick(devices,'audioinput',settings.deviceId)?.label||'';output=pick(devices,'audiooutput','')?.label||'';}catch{}
 const deviceClass=classifyAudioDevice({mobile,tablet,input,output,settings:{sampleRate:settings.sampleRate}});
 const out=deviceClass==='wired_headset'||deviceClass==='bluetooth_headset'?'headset':deviceClass==='speakerphone'||deviceClass==='mobile'?'speaker':'unknown';
 return {form:mobile?'mobile':'desktop',output:out,class:deviceClass};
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
