// Next 3: voice timings per kind of audio device, and the report that tunes them from Dev recordings.
// Synthetic data only: device labels below are made-up examples of what browsers expose.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {voiceTuning,tuningSuggestions,suggestedOverrides,CLASS_DEFAULTS,DEVICE_CLASSES,TUNING_LIMITS,MIN_TURNS} from '../../server/shared/voice-tuning.ts';
import {deviceClass,deviceProfile,createTurnGate,createTurnTakingStats,continuesSpelling,PREMATURE_GAP_MS,SPLIT_WINDOW_MS} from '../../server/shared/turn-taking.ts';
import {classifyAudioDevice,describeDevice,DEVICE_CLASSES as CLIENT_CLASSES} from '../../src/lib/turnTaking.js';
import {renderTuningReport} from '../../scripts/voice-tuning-report.mjs';

test('Next 3: the browser and server agree on the device classes',()=>{
 assert.deepEqual([...CLIENT_CLASSES],[...DEVICE_CLASSES]);
 for(const cls of DEVICE_CLASSES)assert.ok(CLASS_DEFAULTS[cls],cls+' has defaults');
});

test('Next 3: device classes are detected from labels, track settings and the user agent',()=>{
 const cases:[any,string][]=[
  [{mobile:true},'mobile'],
  [{mobile:true,input:'iPhone Microphone',output:''},'mobile'],
  [{input:'MacBook Pro Microphone',output:'MacBook Pro Speakers'},'desktop'],
  [{input:'Microphone Array (Intel Smart Sound)',output:'Default - Speakers (Realtek(R) Audio)'},'desktop'],
  [{input:'Headset Microphone (USB Audio Headset)',output:'Headphones (USB Audio Headset)',settings:{sampleRate:48000}},'wired_headset'],
  [{input:'AirPods Pro',output:'AirPods Pro'},'bluetooth_headset'],
  [{input:'Headset (Office Hands-Free AG Audio)',output:'Headphones (Office Stereo)'},'bluetooth_headset'],
  [{input:'Headset Microphone',output:'Headset Earphone',settings:{sampleRate:16000}},'bluetooth_headset'],
  [{input:'Speakerphone 410',output:'Speakerphone 410'},'speakerphone'],
  [{input:'MacBook Pro Microphone',output:'Portable Speaker (Bluetooth)'},'speakerphone'],
  [{input:'MacBook Pro Microphone',output:'External Speaker'},'speakerphone'],
  [{mobile:true,input:'Wired Headset Microphone',output:'Wired Headphones'},'wired_headset'],
  [{},'default'],
  [{input:'Studio Microphone X',output:'Line Out 3'},'default'],
 ];
 for(const [input,expected] of cases)assert.equal(classifyAudioDevice(input),expected,JSON.stringify(input));
});

test('Next 3: the browser sends only the class, form and output, never labels or ids',async()=>{
 const navigator={userAgent:'Mozilla/5.0 (Macintosh)',mediaDevices:{enumerateDevices:async()=>[
  {kind:'audioinput',deviceId:'mic-secret-id',groupId:'group-secret',label:'Headset (Office Hands-Free AG Audio)'},
  {kind:'audioinput',deviceId:'other-mic',groupId:'g2',label:'MacBook Pro Microphone'},
  {kind:'audiooutput',deviceId:'default',groupId:'group-secret',label:'Default - Headphones (Office Stereo)'}]}};
 const stream={getAudioTracks:()=>[{getSettings:()=>({deviceId:'mic-secret-id',groupId:'group-secret',sampleRate:16000})}]};
 const described=await describeDevice({navigator,stream});
 assert.deepEqual(described,{form:'desktop',output:'headset',class:'bluetooth_headset'});
 assert.doesNotMatch(JSON.stringify(described),/secret|Office|Hands-Free|MacBook/);
 // The active microphone is the one the track uses, not any headset that happens to be plugged in.
 const builtIn=await describeDevice({navigator,stream:{getAudioTracks:()=>[{getSettings:()=>({deviceId:'other-mic'})}]}});
 assert.equal(builtIn.class,'wired_headset','A hands-free microphone that is plugged in but not in use does not count');
 const failing=await describeDevice({navigator:{userAgent:'Mozilla/5.0 (Linux; Android 14) Mobile',mediaDevices:{enumerateDevices:async()=>{throw Error('blocked');}}}});
 assert.deepEqual(failing,{form:'mobile',output:'speaker',class:'mobile'},'The user agent is the fallback');
 const unknown=await describeDevice({navigator:{userAgent:'Mozilla/5.0 (Windows NT 10.0)'}});
 assert.equal(unknown.class,'default');
});

test('Next 3: the server accepts only known classes; older widgets still map safely',()=>{
 for(const cls of DEVICE_CLASSES)assert.equal(deviceClass({class:cls}),cls);
 assert.equal(deviceClass({class:'Jabra Speak 410'}),'default','A label sent by mistake is never used');
 assert.equal(deviceClass({class:'__proto__'}),'default');
 assert.equal(deviceClass(undefined),'default');
 assert.equal(deviceClass({form:'mobile',output:'speaker'}),'mobile');
 assert.equal(deviceClass({form:'mobile',output:'headset'}),'default','A headset an older widget cannot tell apart stays default');
 assert.equal(deviceClass({form:'desktop',output:'unknown'}),'default');
 assert.equal(deviceProfile({form:'desktop',output:'headset',class:'bluetooth_headset'}),'headset');
 assert.equal(deviceProfile({form:'desktop',output:'speaker',class:'speakerphone'}),'speakerphone','An external speaker on a computer uses the echo-resistant profile');
 assert.equal(deviceProfile({form:'mobile',output:'speaker',class:'mobile'}),'speakerphone','A phone on its loudspeaker keeps its existing listening profile');
});

test('Next 3: per-class tuning follows the stated precedence and stays clamped',()=>{
 const flat=voiceTuning({},{});
 assert.deepEqual(voiceTuning({},{},'default'),flat,'Unknown devices use the global values');
 assert.deepEqual(voiceTuning({},{},'not-a-class'),flat);
 assert.equal(voiceTuning({},{},'speakerphone').confirm_ms,CLASS_DEFAULTS.speakerphone.confirm_ms,'Class default beats the global default');
 assert.equal(voiceTuning({},{},'wired_headset').confirm_ms,300);
 assert.equal(voiceTuning({},{},'bluetooth_headset').spelling_wait_ms,3000);
 const env={VOICE_TUNING:JSON.stringify({confirm_ms:380,classes:{speakerphone:{confirm_ms:500,speaker_silence_ms:1100}}})};
 assert.equal(voiceTuning({},env,'wired_headset').confirm_ms,380,'Flat VOICE_TUNING beats a class default');
 assert.equal(voiceTuning({},env,'speakerphone').confirm_ms,500,'VOICE_TUNING per class beats flat VOICE_TUNING');
 assert.equal(voiceTuning({},env).confirm_ms,380,'Without a class only the flat format applies, as before');
 const workspace={voice_tuning:{confirm_ms:420,classes:{speakerphone:{confirm_ms:600,eagerness:'low'},mobile:{spelling_wait_ms:99999}}}};
 assert.equal(voiceTuning(workspace,env,'desktop').confirm_ms,420,'Workspace flat beats VOICE_TUNING');
 assert.equal(voiceTuning(workspace,env,'speakerphone').confirm_ms,600,'Workspace per class is highest');
 assert.equal(voiceTuning(workspace,env,'speakerphone').speaker_silence_ms,1100,'Unset keys fall through to the next source');
 assert.equal(voiceTuning(workspace,env,'speakerphone').eagerness,'low');
 assert.equal(voiceTuning(workspace,env,'mobile').spelling_wait_ms,TUNING_LIMITS.spelling_wait_ms[1],'Per-class values are clamped');
 assert.equal(voiceTuning({voice_tuning:'{"classes":{"desktop":{"confirm_ms":"x"}}}'},{},'desktop').confirm_ms,350,'A bad value falls back safely');
 for(const cls of DEVICE_CLASSES)for(const [key,[min,max]] of Object.entries(TUNING_LIMITS)){const value=voiceTuning({},{},cls)[key];assert.ok(value>=min&&value<=max,cls+' '+key);}
});

test('Next 3: the spelling gate reports waits, joins, timeouts and splits as counts',()=>{
 let clock=0;const timers:any[]=[],events:string[]=[],delivered:string[]=[];
 const gate=createTurnGate({deliver:(t:string)=>delivered.push(t),field:()=>'email',onWait:(e:string)=>events.push(e),now:()=>clock,schedule:(fn:()=>void)=>{timers.push(fn);return timers.length;},cancel:()=>{}});
 assert.equal(gate.transcript('jay oh ee'),'waiting');
 assert.equal(gate.transcript('at example dot com'),'delivered');
 assert.deepEqual(events,['start','joined']);
 events.length=0;
 gate.transcript('ess ay em');timers.at(-1)();clock+=SPLIT_WINDOW_MS-1000;
 gate.transcript('at example dot com');
 assert.deepEqual(events,['start','timeout','split'],'The rest of the email arrived after the wait ran out');
 events.length=0;
 gate.transcript('pee ay tee');timers.at(-1)();clock+=SPLIT_WINDOW_MS+1;gate.transcript('at example dot com');
 assert.deepEqual(events,['start','timeout'],'Speech long after the wait is not a split');
 assert.ok(continuesSpelling('at example dot com','email'));assert.ok(continuesSpelling('nine one two','phone'));
 assert.equal(continuesSpelling('mm-hm','email'),false);assert.equal(continuesSpelling('What are your prices?','email'),false);
 assert.ok(delivered.every(t=>typeof t==='string'));
});

test('Next 3: a premature reply is a genuine interruption soon after the visitor stopped, over a reply',()=>{
 let clock=0;const stats=createTurnTakingStats({now:()=>clock});
 stats.speechStopped();clock=1500;stats.speechStarted(true);stats.interrupted();
 clock=10000;stats.speechStopped();clock=10000+PREMATURE_GAP_MS+1;stats.speechStarted(true);stats.interrupted();
 clock=20000;stats.speechStopped();clock=20500;stats.speechStarted(false);stats.interrupted();
 clock=30000;stats.speechStopped();clock=30500;stats.speechStarted(true);
 stats.wait('start');stats.wait('timeout');stats.wait('split');stats.wait('nonsense');
 assert.deepEqual(stats.summary(),{premature_replies:1,spelling_waits:1,spelling_joined:0,spelling_timeouts:1,spelling_splits:1});
});

const session=(cls:string,extra:any={},timing:any={})=>({device_class:cls,device_profile:cls==='bluetooth_headset'?'headset':'desktop',backchannels_ignored:0.5,barge_in_detection_ms:[],
 voice_timing:{turns:10,useful_p50_ms:1800,device_class:cls,premature_replies:0,spelling_waits:0,spelling_timeouts:0,spelling_splits:0,...timing},...extra});

test('Next 3: suggestions are per class and say "not enough data" below the minimum sample',()=>{
 const thin=tuningSuggestions([session('speakerphone')])[0];
 assert.equal(thin.device_class,'speakerphone');assert.equal(thin.enough,false);assert.match(thin.suggestions[0],/Not enough data/);assert.deepEqual(thin.changes,{});
 // Two sessions of ten turns reach the turn minimum, but not the spelling or interruption minimums.
 const partial=tuningSuggestions([session('desktop'),session('desktop')])[0];
 assert.equal(partial.turns,MIN_TURNS);assert.equal(partial.enough,true);
 assert.match(partial.suggestions.join(' '),/Spelled details: not enough data/);assert.match(partial.suggestions.join(' '),/Barge-in detection: not enough data/);
 assert.deepEqual(partial.changes,{});
});

test('Next 3: premature replies, splits, excessive waits and slow detection each produce a per-class value',()=>{
 const speaker=[session('speakerphone',{},{premature_replies:2,spelling_waits:3,spelling_timeouts:1,spelling_splits:1}),session('speakerphone',{},{premature_replies:2,spelling_waits:3,spelling_timeouts:1,spelling_splits:1})];
 const s=tuningSuggestions(speaker)[0];
 assert.equal(s.premature_replies,4);assert.equal(s.premature_rate,0.2);
 assert.equal(s.changes.speaker_silence_ms,CLASS_DEFAULTS.speakerphone.speaker_silence_ms+150,'Echo-prone devices wait longer for silence');
 assert.equal(s.changes.spelling_wait_ms,CLASS_DEFAULTS.speakerphone.spelling_wait_ms+500,'Split emails lengthen the spelling wait');
 assert.equal(s.changes.spelling_silence_ms,CLASS_DEFAULTS.speakerphone.spelling_silence_ms+200);
 const headset=[session('wired_headset',{barge_in_detection_ms:[700,720,760,800,690]},{premature_replies:3,spelling_waits:4,spelling_timeouts:3}),session('wired_headset',{barge_in_detection_ms:[710,730,750,770,790]},{spelling_waits:2,spelling_timeouts:1})];
 const h=tuningSuggestions(headset)[0];
 assert.equal(h.changes.eagerness,'low','Semantic listening becomes less eager');
 assert.equal(h.changes.confirm_ms,250,'Slow detection on a headset lowers the confirmation window');
 assert.equal(h.changes.spelling_wait_ms,2250,'Waits that ran out with nothing more said are shortened');
 assert.equal(h.excessive_waits,4);
 assert.deepEqual(suggestedOverrides([s,h]),{classes:{speakerphone:s.changes,wired_headset:h.changes}});
 const custom=tuningSuggestions(speaker,()=>voiceTuning({voice_tuning:{classes:{speakerphone:{speaker_silence_ms:1450}}}},{},'speakerphone'))[0];
 assert.equal(custom.changes.speaker_silence_ms,TUNING_LIMITS.speaker_silence_ms[1],'Suggestions start from the values in use and stay clamped');
});

test('Next 3: the report lists each class and the values to apply, with no conversation text',()=>{
 const records=[session('speakerphone',{},{premature_replies:3,spelling_waits:3,spelling_splits:1,spelling_timeouts:1}),session('speakerphone',{},{premature_replies:1,spelling_waits:3,spelling_timeouts:1,spelling_splits:1}),session('mobile')];
 const report=renderTuningReport(records,(cls:string)=>voiceTuning({},{},cls));
 assert.match(report,/\| speakerphone \| 2 \| 20 \| 4 \(20%\) \|/);
 assert.match(report,/- mobile: Not enough data/);
 assert.match(report,/"classes":\{"speakerphone":\{"speaker_silence_ms":1150,"spelling_wait_ms":3300,"spelling_silence_ms":1700\}\}/);
 assert.match(report,/## Dev procedure/);assert.match(report,/about 20 turns per class/);
 assert.equal(renderTuningReport([session('desktop')],voiceTuning({},{})).includes('| desktop |'),true,'A flat tuning object still works');
});

test('Next 3 end to end (pilot): the session runs with its class timings and reports its class',async()=>{
 const saved=process.env.ENGAGE_CAPABILITIES;process.env.ENGAGE_CAPABILITIES='native_voice_v1';
 let sessionForm:any=null;
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();queueMicrotask(()=>this.emit('open'));}send(){}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const {startLiveVoice,findLiveVoice}=await import('../../server/runtime/live-voice.ts');
 const started:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 synthetic-offer',key:'public-key',sessionToken:'chat-secret',voiceProvider:'openai-realtime',device:{form:'desktop',output:'speaker',class:'speakerphone'}},
  {apiKey:'server-test-key',workspace:{id:'device-tenant',capabilities:['native_voice_v1'],assistant_behaviour:{},voice_tuning:{classes:{speakerphone:{confirm_ms:520}}}}},{id:'conversation-device',message_count:1},{
  Socket:FakeSocket,unheard:async()=>{},prefetch:async()=>{},applicationSpeech:async()=>({audio:'AAAA',mimeType:'audio/mpeg'}),ask:async()=>({answer:'Hello.'}),
  fetch:async(_url:string,init:any)=>{sessionForm=JSON.parse(init.body.get('session'));return new Response('v=0 synthetic-answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_synthetic'}});}});
 const live=findLiveVoice(started.id,started.secret,'device-tenant','conversation-device');
 try{
  assert.equal(started.deviceClass,'speakerphone');assert.equal(started.deviceProfile,'speakerphone');
  assert.equal(started.tuning.confirm_ms,520,'The workspace per-class value reaches the browser');
  assert.equal(sessionForm.audio.input.turn_detection.silence_duration_ms,CLASS_DEFAULTS.speakerphone.speaker_silence_ms);
  assert.deepEqual(live.turnStats.summary(),{premature_replies:0,spelling_waits:0,spelling_joined:0,spelling_timeouts:0,spelling_splits:0});
 }finally{live.close();if(saved===undefined)delete process.env.ENGAGE_CAPABILITIES;else process.env.ENGAGE_CAPABILITIES=saved;}
});
