// P2-07 device support. Live voice needs a microphone, audio playback and, for the WebRTC providers, a peer
// connection. The rest improves quality but is optional. Missing support is reported by name, never hidden behind a
// generic failure, and only these booleans are sent to the server: no device labels or identifiers.
export const REQUIRED={microphone:'microphone access',audio_playback:'audio playback',webrtc:'live audio connections (WebRTC)'};
export const OPTIONAL=['echo_cancellation','noise_suppression','auto_gain_control','output_selection','media_session','page_visibility'];

export function deviceSupport(dependencies={}){
 const nav=dependencies.navigator||globalThis.navigator||{},doc=dependencies.document||globalThis.document;
 const constraints=(()=>{try{return nav.mediaDevices?.getSupportedConstraints?.()||{};}catch{return {};}})();
 const Media=dependencies.HTMLMediaElement||globalThis.HTMLMediaElement;
 return {
  microphone:typeof (dependencies.media||nav.mediaDevices)?.getUserMedia==='function',
  audio_playback:typeof (dependencies.AudioPlayer||globalThis.Audio)==='function',
  webrtc:typeof (dependencies.Peer||globalThis.RTCPeerConnection)==='function',
  echo_cancellation:constraints.echoCancellation===true,noise_suppression:constraints.noiseSuppression===true,auto_gain_control:constraints.autoGainControl===true,
  output_selection:!!Media&&'setSinkId' in (Media.prototype||{}),media_session:'mediaSession' in nav,page_visibility:!!doc&&'visibilityState' in doc,
 };
}

// Required features missing for this provider, as words a visitor understands.
export function missingForVoice(support,{webrtc=true}={}){
 return Object.entries(REQUIRED).filter(([key])=>(key!=='webrtc'||webrtc)&&support[key]!==true).map(([,label])=>label);
}
// A frame inside a plain http:// page is not a secure context: the browser hides the microphone, which is not a
// missing browser feature. The widget says so in these words (components/widget/WidgetChat.jsx VOICE_NEEDS_HTTPS).
export const VOICE_NEEDS_HTTPS='Voice needs a secure (https) page. You can keep typing here.';
export const unsupportedMessage=(missing,{secure=globalThis.isSecureContext!==false}={})=>!secure?VOICE_NEEDS_HTTPS:'This browser cannot run live voice: it does not support '+missing.join(' or ')+'. You can keep typing here, or try another browser.';
