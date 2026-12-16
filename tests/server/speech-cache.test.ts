// Recommendation 1: pre-recorded audio for approved wording. A recorded segment plays without a provider call, only
// approved wording is ever stored, keys follow the voice, model and exact words, a prewarm removes audio that is no
// longer approved, tenants never share audio, a purge removes the tenant's folder, and a recorded conversational reply
// is voiced by the exact adapter in the same voice. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdtemp,readdir,readFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {withSpeechCache,speechCacheKey,memorySpeechStore,fileSpeechStore,prewarmSpeech,approvedSpeech,purgeSpeechCache,liveSpeechCache,speechVoice} from '../../server/shared/speech-cache.ts';
import {prewarmWorkspaceSpeech,prewarmVoices,SPEECH_INSTRUCTIONS} from '../../server/shared/speech-prewarm.ts';
import {createApplicationVoiceOutput,elevenReviewText} from '../../server/shared/eleven-voice-output.ts';
import {createVoiceCoordinator,rendererFor} from '../../server/shared/native-voice.ts';
import {deliverySummary} from '../../server/shared/voice-capacity.ts';
import {applyRetention} from '../../server/shared/retention.ts';
import {OPERATIONS,LATE_OPERATIONS} from '../../server/shared/progress.ts';
import {speechSegments} from '../../server/shared/speech-segments.ts';
import {startLiveVoice,findLiveVoice} from '../../server/runtime/live-voice.ts';

const VOICE={provider:'openai',model:'gpt-4o-mini-tts',voice:'marin'};
const audioFor=(text:string)=>Buffer.from('mp3:'+text).toString('base64');
function provider(){const calls:string[]=[];return {calls,speak:async(text:string)=>{calls.push(text);return {audio:audioFor(text),mimeType:'audio/mpeg'};}};}
const files=async(store:any,workspace:string)=>(await store.list(workspace)).filter((name:string)=>name.endsWith('.mp3')).sort();

test('a cache hit returns the recorded audio without calling the provider',async()=>{
 const store=memorySpeechStore(),{calls,speak}=provider(),text='Let me check that for you.';
 await store.write('tenant-a',speechCacheKey('tenant-a',VOICE,text)+'.mp3',Buffer.from('recorded'));
 const cached=withSpeechCache(speak,{store,workspace:{id:'tenant-a'},...VOICE,allowed:new Set([text])});
 const result=await cached(text);
 assert.deepEqual(calls,[],'The provider is not called for recorded wording');
 assert.equal(Buffer.from(result.audio,'base64').toString(),'recorded');assert.equal(result.mimeType,'audio/mpeg');
 assert.deepEqual(cached.stats,{hits:1,misses:0,stored:0});
});

test('a miss on approved wording calls the provider once and stores the audio for next time',async()=>{
 const store=memorySpeechStore(),{calls,speak}=provider(),text='Which service would you like help with?';
 const cached=withSpeechCache(speak,{store,workspace:'tenant-a',...VOICE,allowed:new Set([text])});
 await cached(text);await cached(text);
 assert.deepEqual(calls,[text],'Second request is served from the cache');
 assert.deepEqual(await files(store,'tenant-a'),[speechCacheKey('tenant-a',VOICE,text)+'.mp3']);
 assert.deepEqual(cached.stats,{hits:1,misses:1,stored:1});
 assert.equal(cached.has(text),true);
});

test('wording that is not approved, such as an email address or a booking read-back, is never stored',async()=>{
 const store=memorySpeechStore(),{calls,speak}=provider();
 const readBack=elevenReviewText({bd:{voiceForm:{phase:'review',kind:'callback',timeLabel:'Tuesday 3 March at 10:00',fields:[{key:'name',value:'Sam Synthetic'},{key:'email',value:'sam@example.invalid'},{key:'phone',value:'07000000000'}]}}});
 assert.ok(readBack.includes('sam@example.invalid'));
 const email='Is that sam@example.invalid?',generated='Garden studios usually take three weeks to install.';
 // Even an over-broad approved set cannot store an email address.
 const cached=withSpeechCache(speak,{store,workspace:'tenant-a',...VOICE,allowed:new Set([email])});
 for(const text of [readBack,email,generated])await cached(text);
 assert.equal(calls.length,3,'Each is synthesised as before');
 assert.deepEqual(await store.list('tenant-a'),[],'Nothing is written');
 assert.equal(cached.stats.stored,0);
 // The approved set built for a workspace never contains visitor details.
 const approved=approvedSpeech({id:'tenant-a'},{opening:'Hello, I am the Synthetic Studios assistant. Email us at hello@example.invalid.',callback:{fields:[]}});
 assert.ok(approved.every(text=>!/@/.test(text)&&!/Please check these details/.test(text)));
});

test('the key changes with the workspace, provider, model, voice and exact text',()=>{
 const base=speechCacheKey('tenant-a',VOICE,'Let me check that for you.');
 assert.match(base,/^[a-f0-9]{64}$/);
 for(const other of [speechCacheKey('tenant-b',VOICE,'Let me check that for you.'),speechCacheKey('tenant-a',{...VOICE,voice:'cedar'},'Let me check that for you.'),speechCacheKey('tenant-a',{...VOICE,model:'tts-1'},'Let me check that for you.'),
  speechCacheKey('tenant-a',{...VOICE,provider:'elevenlabs'},'Let me check that for you.'),speechCacheKey('tenant-a',VOICE,'Let me check that for you!')])assert.notEqual(other,base);
 assert.equal(speechCacheKey('tenant-a',VOICE,'Let me check that for you.'),base,'The key is stable');
});

test('a prewarm records approved wording, then removes audio whose approved sentence changed or was withdrawn',async()=>{
 const store=memorySpeechStore(),{calls,speak}=provider();
 const voices=[{...VOICE,synthesise:speak}];
 const first=await prewarmSpeech({store,workspace:'tenant-a',voices,texts:['Studios start from £18,000 excluding VAT.','Let me check that for you.']});
 assert.deepEqual(first,{approved:2,synthesised:2,reused:0,removed:0,failed:0});
 const second=await prewarmSpeech({store,workspace:'tenant-a',voices,texts:['Studios start from £19,500 excluding VAT.','Let me check that for you.']});
 assert.deepEqual(second,{approved:2,synthesised:1,reused:1,removed:1,failed:0},'Only the changed sentence is synthesised; the old price audio is removed');
 assert.deepEqual(await files(store,'tenant-a'),[speechCacheKey('tenant-a',VOICE,'Let me check that for you.')+'.mp3',speechCacheKey('tenant-a',VOICE,'Studios start from £19,500 excluding VAT.')+'.mp3'].sort());
 assert.equal(calls.filter(text=>/18,000/.test(text)).length,1);
 const withdrawn=await prewarmSpeech({store,workspace:'tenant-a',voices,texts:[]});
 assert.equal(withdrawn.removed,2);assert.deepEqual(await store.list('tenant-a'),[],'Withdrawn knowledge leaves nothing behind');
});

test('a prewarm respects the per-workspace cap and bounded concurrency, and records failures without content',async()=>{
 const store=memorySpeechStore();let active=0,peak=0;const errors:string[]=[];const original=console.error;console.error=(...args:any[])=>{errors.push(args.join(' '));};
 try{
  const texts=Array.from({length:20},(_,i)=>'Approved sentence number '+(i+1)+'.');
  const voices=[{...VOICE,synthesise:async(text:string)=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,2));active--;if(text.endsWith(' 3.'))throw Error(text);return {audio:audioFor(text),mimeType:'audio/mpeg'};}}];
  const report=await prewarmSpeech({store,workspace:'tenant-a',voices,texts,cap:10,concurrency:2});
  assert.deepEqual(report,{approved:10,synthesised:9,reused:0,removed:0,failed:1});
  assert.ok(peak<=2,'At most two syntheses run at once');
  assert.ok(errors.length&&errors.every(line=>!/Approved sentence/.test(line)),'Errors are logged without wording');
 }finally{console.error=original;}
});

test('tenants never share recorded audio',async()=>{
 const store=memorySpeechStore(),text='Let me check that for you.';
 const a=provider(),b=provider();
 await withSpeechCache(a.speak,{store,workspace:'tenant-a',...VOICE,allowed:new Set([text])})(text);
 const other=withSpeechCache(b.speak,{store,workspace:'tenant-b',...VOICE,allowed:new Set([text])});
 await other.ready;assert.equal(other.has(text),false);
 await other(text);
 assert.deepEqual(b.calls,[text],'Tenant B synthesises its own audio');
 assert.notDeepEqual(await files(store,'tenant-a'),await files(store,'tenant-b'));
 await prewarmSpeech({store,workspace:'tenant-b',voices:[{...VOICE,synthesise:b.speak}],texts:[]});
 assert.equal((await files(store,'tenant-a')).length,1,'Clearing one tenant leaves the other untouched');
});

test('files live under STORAGE_PATH/speech-cache/<workspace>, reject unsafe names, and a tenant purge removes the folder',async()=>{
 const root=await mkdtemp(path.join(tmpdir(),'speech-cache-'));const saved=process.env.STORAGE_PATH;process.env.STORAGE_PATH=root;
 try{
  const store=fileSpeechStore(),{speak}=provider(),text='Let me check that for you.';
  await prewarmSpeech({store,workspace:'tenant-a',voices:[{...VOICE,synthesise:speak}],texts:[text]});
  await prewarmSpeech({store,workspace:'tenant-b',voices:[{...VOICE,synthesise:speak}],texts:[text]});
  const folder=path.join(root,'speech-cache','tenant-a');
  assert.deepEqual((await readdir(folder)).sort(),[speechCacheKey('tenant-a',VOICE,text)+'.mp3','approved.json'].sort());
  assert.ok(!(await readFile(path.join(folder,'approved.json'),'utf8')).includes('check'),'The manifest holds hashes, not wording');
  await assert.rejects(store.write('../escape','approved.json',Buffer.from('x')));
  await assert.rejects(store.read('tenant-a','../../secret.mp3'));
  // The retention purge erases the tenant's recordings with its records.
  const deleted:string[]=[];const table=(rows:any[]=[])=>({filter:async()=>rows,list:async()=>rows,deleteMany:async(q:any)=>{deleted.push(q.workspace_id);},create:async()=>({}),update:async()=>({}),delete:async()=>({})});
  const archived={id:'tenant-a',customer_state:'archived',purge_after:new Date(0).toISOString()};
  const service={entities:{Workspace:{...table([archived]),get:async()=>archived},KnowledgeSource:table(),CustomerErasure:table(),Conversation:table()}};
  const report=await applyRetention({service,lock:async(_id:string,work:any)=>work(),tenantEntities:['Conversation'],eraseFiles:async()=>{},eraseSpeech:(id:string)=>purgeSpeechCache(id,store)});
  assert.equal(report.purged,1);
  await assert.rejects(stat(folder),'The tenant folder is gone');
  assert.ok((await readdir(path.join(root,'speech-cache','tenant-b'))).length,'Other tenants keep their recordings');
 }finally{if(saved===undefined)delete process.env.STORAGE_PATH;else process.env.STORAGE_PATH=saved;await rm(root,{recursive:true,force:true});}
});

test('the approved set holds only business-approved or platform-fixed wording, split as it is spoken',()=>{
 const web={nodes:[{id:'pricing',purpose:'Prices',variants:[{id:'v1',text:'Our garden studios start from £18,000 excluding VAT.',evidence:[{source_id:'s1',quote:'Garden studios start from £18,000 excluding VAT.'}]},{id:'v2',text:'Studios cost £99.',evidence:[{source_id:'s1',quote:'Nothing about that.'}]}]}]};
 const sources=[{id:'s1',approved:true,status:'ready',content:'Garden studios start from £18,000 excluding VAT. Our garden studios start from £18,000 excluding VAT.'}];
 const chunks=[{source_id:'s1',content:'Garden studios start from £18,000 excluding VAT. Delivery is included.'}];
 const texts=approvedSpeech({id:'tenant-a'},{opening:'Hello, I’m the Synthetic Studios assistant. How can I help?',callback:{fields:[{key:'size',label:'Room size',type:'single_select',options:['Small','Large'],required:true}]},questions:[{key:'timeframe',wording:'When would you like it installed?'},{key:'off',wording:'Disabled question?',enabled:false}],web,sources,chunks});
 for(const text of [...Object.values(OPERATIONS).flat(),...Object.values(LATE_OPERATIONS).flat()])assert.ok(texts.includes(text),'Progress phrase: '+text);
 assert.ok(texts.includes('What name should I put on your request?'));
 assert.ok(texts.includes('What is your email address? You can spell it out and say at and dot.'));
 assert.ok(texts.some(text=>/^Please tell me: room size\. Options are Option 1: Small\./i.test(text)),'Configured request-form field question');
 assert.ok(texts.includes('When would you like it installed?'));assert.ok(!texts.includes('Disabled question?'));
 assert.ok(texts.includes('Our garden studios start from £18,000 excluding VAT.'),'Valid Conversation Web variant');
 assert.ok(!texts.includes('Studios cost £99.'),'A variant whose evidence fails is excluded');
 assert.ok(texts.some(text=>text.startsWith('Garden studios start from £18,000 excluding VAT.')),'Approved price wording');
 assert.ok(texts.some(text=>text.startsWith('Hello, I’m the Synthetic Studios assistant.')));
 for(const text of texts)assert.deepEqual(speechSegments(text),[text],'Each entry is one spoken segment');
 assert.equal(new Set(texts).size,texts.length);
});

test('a workspace prewarm loads approved inputs only when a voice is usable, and live sessions use the same voice and instructions',async()=>{
 const store=memorySpeechStore();let loads=0;
 await store.write('tenant-a','approved.json',Buffer.from('{"keys":[]}'));
 const none=await prewarmWorkspaceSpeech({},{id:'tenant-a',voice_enabled:false},{store,load:async()=>{loads++;return {};}});
 assert.equal(loads,0);assert.equal(none.approved,0);assert.deepEqual(await store.list('tenant-a'),[],'Voice off clears earlier recordings');
 assert.deepEqual(prewarmVoices({},{id:'tenant-a',voice_enabled:true},{env:{}}),[],'No provider key, no prewarm');
 assert.deepEqual(prewarmVoices({},{id:'tenant-a',voice_enabled:true,capabilities:['native_voice_v1']},{env:{OPENAI_API_KEY:'synthetic',ENGAGE_CAPABILITIES:'native_voice_v1'}}).map((v:any)=>[v.provider,v.model,v.voice]).at(-1),['openai','gpt-4o-mini-tts','coral']);
 // Test changed 08/12 (release audit B2): with no voice saved, cached speech now uses the live session's default
 // (coral, via realtimeVoiceFor), not marin, so cached clips and live speech are the same voice.
 assert.deepEqual(speechVoice({realtime_voice_name:'cedar'},{realtime:true}),{provider:'openai',model:'gpt-4o-mini-tts',voice:'cedar'});
 assert.equal(speechVoice({},{eleven:true}),null,'An incomplete ElevenLabs voice turns caching off');
 const {speak}=provider();
 const report=await prewarmWorkspaceSpeech({},{id:'tenant-a',voice_enabled:true},{store,voices:[{...VOICE,synthesise:speak}],load:async()=>{loads++;return {opening:'Welcome to Synthetic Studios.',callback:{fields:[]}};}});
 assert.equal(loads,1);assert.ok(report.synthesised>10);
 const source=await readFile(new URL('../../server/runtime/live-voice.ts',import.meta.url),'utf8');
 assert.ok(source.includes(SPEECH_INSTRUCTIONS),'Prewarmed audio uses the same speaking instructions as live audio');
 assert.ok(source.includes('liveSpeechCache(auth.workspace'),'Live voice wraps its exact-wording speech in the cache');
});

test('a live session stores only wording in the prewarm manifest and reports hits and misses as counts',async()=>{
 const store=memorySpeechStore(),approved='Let me check that for you.',workspace={id:'tenant-a',realtime_voice_name:'marin'};
 await store.write('tenant-a','approved.json',Buffer.from(JSON.stringify({keys:[speechCacheKey('tenant-a',VOICE,approved)]})));
 const {calls,speak}=provider(),cached=liveSpeechCache(workspace,{realtime:true,store})(speak);
 await cached(approved);await cached('Garden studios take three weeks.');await cached(approved);
 assert.deepEqual(calls,[approved,'Garden studios take three weeks.']);
 assert.equal((await files(store,'tenant-a')).length,1);
 const output=createApplicationVoiceOutput({speak:cached,onAudio:()=>{},onError:()=>{}});
 assert.deepEqual(output.cacheStats,{hits:1,misses:2});
 const summary=deliverySummary(new Map(),output.cacheStats);
 assert.equal(summary.speech_cache_hits,1);assert.equal(summary.speech_cache_misses,2);
 assert.ok(!JSON.stringify(summary).includes('check'),'No wording in telemetry');
 assert.equal('speech_cache_hits' in deliverySummary(new Map()),false,'Unchanged without a cache');
});

test('the native coordinator voices an already recorded reply through the exact adapter, and claims still never go native',async()=>{
 const store=memorySpeechStore(),question='Which size of room do you mean?';
 await store.write('tenant-a',speechCacheKey('tenant-a',VOICE,question)+'.mp3',Buffer.from('recorded'));
 const {calls,speak}=provider(),cached=withSpeechCache(speak,{store,workspace:'tenant-a',...VOICE,allowed:new Set()});await cached.ready;
 const clips:any[]=[],nativeSaid:string[]=[];
 const strict=createApplicationVoiceOutput({speak:cached,onAudio:(clip:any)=>clips.push(clip),onError:()=>{}});
 const coordinator=createVoiceCoordinator({native:{speak:(text:string)=>nativeSaid.push(text),interrupt:()=>{}},strict,issued:new Map()});
 const decision=coordinator.reply({answer:question,answerStatus:'clarification'});
 await strict.drain();
 assert.deepEqual([decision.renderer,decision.reason],['strict','cached']);
 assert.deepEqual(nativeSaid,[],'The native model does not voice it');
 assert.deepEqual(calls,[],'Played from the recording, with no provider call');
 assert.equal(clips.length,1);assert.equal(Buffer.from(clips[0].audio,'base64').toString(),'recorded');
 // A reply that is not recorded still goes native, and a claim is strict whatever the cache says.
 assert.equal(coordinator.reply({answer:'Which colour would you like?',answerStatus:'clarification'}).renderer,'native');
 assert.equal(rendererFor({answer:'Did you mean the £18,000 studio?',answerStatus:'clarification'},{cached:()=>false}).renderer,'strict');
 assert.equal(rendererFor({answer:'Did you mean the £18,000 studio?',answerStatus:'clarification'},{cached:()=>true}).reason,'detail');
});

test('end to end: a native session plays a recorded clarifying question from the cache in the exact voice',async()=>{
 const sent:any[]=[];let socket:any;
 class FakeSocket extends EventEmitter{readyState=1;constructor(){super();socket=this;queueMicrotask(()=>this.emit('open'));}send(raw:string){sent.push(JSON.parse(raw));}close(){this.readyState=3;this.emit('close');}terminate(){this.close();}}
 const question='Which size of room do you mean?',store=memorySpeechStore();
 await store.write('cache-tenant',speechCacheKey('cache-tenant',VOICE,question)+'.mp3',Buffer.from('recorded'));
 const spoken:string[]=[];
 const entry:any=await startLiveVoice(new Request('https://engage-dev.mialab.co.uk/api/functions/manageLiveVoice'),{sdp:'v=0 synthetic-offer',key:'public-key',sessionToken:'chat-secret',voiceProvider:'openai-realtime'},
  {apiKey:'server-test-key',workspace:{id:'cache-tenant',realtime_voice_name:'marin',assistant_behaviour:{}}},{id:'conversation-cache',message_count:1},{
  Socket:FakeSocket,speechCacheStore:store,unheard:async()=>{},prefetch:async()=>{},ask:async()=>({answer:question,answerStatus:'clarification'}),
  applicationSpeech:async(text:string)=>{spoken.push(text);return {audio:'AAAA',mimeType:'audio/mpeg'};},
  fetch:async()=>new Response('v=0 synthetic-answer',{status:201,headers:{location:'/v1/realtime/calls/rtc_synthetic'}})});
 const live=findLiveVoice(entry.id,entry.secret,'cache-tenant','conversation-cache');
 try{
  for(const event of [{type:'input_audio_buffer.speech_started',item_id:'i1'},{type:'input_audio_buffer.speech_stopped',item_id:'i1'},{type:'conversation.item.input_audio_transcription.completed',item_id:'i1',transcript:'Can you fit one?'}])socket.emit('message',Buffer.from(JSON.stringify(event)));
  await new Promise(resolve=>setTimeout(resolve,30));await live.speech.drain();
  assert.deepEqual(live.coordinator.decisions.at(-1),{renderer:'strict',reason:'cached'});
  assert.ok(!spoken.includes(question),'No provider call for the recorded question');
  assert.equal(Buffer.from(live.audio.at(-1).audio,'base64').toString(),'recorded');
  assert.equal(live.speech.cacheStats.hits,1);
  assert.ok(!sent.some(e=>e.type==='response.create'&&JSON.stringify(e).includes(question)),'The native model is not asked to say it');
 }finally{live.close();}
});

// Integration gap closed: a knowledge change refreshes the cache, so withdrawn price wording is removed without
// waiting for the next publication. Each mutating path schedules the refresh after it writes.
test('approving, withdrawing, archiving or deleting knowledge schedules a speech cache refresh',async()=>{
 const source=await readFile(new URL('../../server/functions/manageKnowledgeSource/entry.ts',import.meta.url),'utf8');
 assert.match(source,/import\('..\/..\/shared\/speech-prewarm.ts'\)\.then\(module=>module\.schedulePrewarm\(service,workspace\)\)/);
 const single=source.indexOf('await service.entities.KnowledgeSource.update(source.id,changes);');
 assert.ok(single>0&&source.indexOf('refreshSpeech(service,auth.workspace)',single)>single,'single-source change refreshes');
 const approveMany=source.indexOf("if(body.action==='approveMany')");
 assert.ok(source.slice(approveMany,source.indexOf("if(body.action==='deleteMany')await")).includes('refreshSpeech(service,auth.workspace)'),'bulk approval refreshes');
 const bulk=source.indexOf("if(body.action==='deleteMany')await");
 assert.ok(source.slice(bulk,source.indexOf("const source = await service.entities.KnowledgeSource.get")).includes('refreshSpeech(service,auth.workspace)'),'bulk archive, restore and delete refresh');
});

// Build six speed (2026.12.15): the clips a Live call plays in the browser come only from the workspace's own recorded
// approved or platform wording; anything not recorded is left to Live, and a store that fails never breaks the call.
import {createLocalClips,localHoldingLines} from '../../server/shared/local-voice-clips.ts';
test('build six speed: local call clips use only this tenant\'s recordings, every segment or none, and fail safe',async()=>{
 const workspace={id:'tenant-a'},voice=speechVoice(workspace,{realtime:true})!,store=memorySpeechStore();
 const record=async(id:string,text:string)=>{for(const segment of speechSegments(text))await store.write(id,speechCacheKey(id,voice,segment)+'.mp3',Buffer.from('mp3:'+segment));};
 const lines=localHoldingLines();
 assert.ok(lines.length>=6&&lines.length<=12,'A rotation of short lines');assert.ok(lines.every((l:string)=>l.split(/\s+/).length<=5));
 assert.ok(approvedSpeech({id:'tenant-a'}).includes(lines[0]),'The holding lines are platform wording the prewarm records');
 await record('tenant-a',lines[0]);await record('tenant-a',lines[1]);await record('tenant-b',lines[2]);
 const answer='We open at nine. Our showroom is on the high street.';await record('tenant-a',answer);
 await record('tenant-b','We close at five.');
 const clips=createLocalClips(workspace,{store,enabled:true});await clips.holdingReady;
 assert.deepEqual(clips.lines(),[lines[0],lines[1]],'Only lines recorded for this tenant; another tenant\'s recording is never used');
 assert.equal(Buffer.from(clips.holding()[0].audio,'base64').toString(),'mp3:'+lines[0]);
 await clips.refresh([answer,'We close at five.','An answer with no recording.']);
 assert.deepEqual(clips.instant(answer)!.map(c=>c.text),speechSegments(answer),'Every segment, word for word');
 assert.equal(clips.instant('We close at five.'),null,'Recorded for another tenant only: not used');
 assert.equal(clips.instant('An answer with no recording.'),null);
 // A reply with one segment missing is not played in part.
 const partial='Yes, we do. Please book a fitting.';await record('tenant-a','Yes, we do.');
 await clips.refresh([partial]);assert.equal(clips.instant(partial),null);
 // Switched off: nothing, so every line is said by Live as before.
 const off=createLocalClips(workspace,{store,enabled:false});assert.deepEqual(await off.holdingReady,[]);await off.refresh([answer]);assert.equal(off.instant(answer),null);
 // A store that throws: no clips and no error.
 const broken={...store,read:async()=>{throw Error('disk unavailable');}} as any;
 const failing=createLocalClips(workspace,{store:broken,enabled:true});
 assert.deepEqual(await failing.holdingReady,[]);await failing.refresh([answer]);assert.equal(failing.instant(answer),null);
});

// 2026.12.16 voice speed (voice selection fix). Every voice a customer or staff can choose goes through the same Live
// session configuration and the same recordings path, and a newly chosen voice has its live-call recordings (holding
// lines, opening and instant replies) made first and in full. Before the fix the cap was shared between voices, so a
// call voice the standard speech list lacks (ash, ballad, verse) got about half the recordings with the instant replies
// cut, and a new voice was recorded in list order with its holding lines and instant replies last.
import {AI_CATALOG} from '../../server/shared/ai.ts';
import {LIVE_VOICES,REALTIME_VOICES} from '../../server/shared/tenant-preferences.mjs';
import {liveVoiceSession} from '../../server/runtime/live-brain-voice.ts';
import {liveCallSpeech,RETAINED_VOICES} from '../../server/shared/speech-cache.ts';
const TTS_VOICES=AI_CATALOG.voices['gpt-4o-mini-tts'];
const OFFERED_VOICES=[...new Set([...TTS_VOICES.filter((v:string)=>REALTIME_VOICES.includes(v)&&LIVE_VOICES.includes(v)),...LIVE_VOICES.filter((v:string)=>REALTIME_VOICES.includes(v))])];

test('every offered voice uses the same live session path and gets its live-call recordings first and in full',async()=>{
 assert.ok(OFFERED_VOICES.length>=10,'Customer and staff voices are all covered');
 const withVoice=(session:any,voice:string)=>({...session,audio:{...session.audio,output:{...session.audio.output,voice}}});
 const base=liveVoiceSession({instructions:'Synthetic instructions.',voice:'coral',deviceClassName:'desktop'});
 const opening='Welcome to Synthetic Studios.';
 const inputs={opening,callback:{fields:[]},questions:Array.from({length:30},(_,i)=>({key:'q'+i,wording:'Synthetic approved question number '+(i+1)+'?'}))};
 const priority=liveCallSpeech({id:'tenant-a'},inputs);
 assert.ok(priority.length>=localHoldingLines().length+1&&localHoldingLines().every(line=>priority.includes(line))&&priority.includes(opening));
 for(const voice of OFFERED_VOICES){
  assert.deepEqual(liveVoiceSession({instructions:'Synthetic instructions.',voice,deviceClassName:'desktop'}),withVoice(base,voice),voice+': same model and session settings, only the voice differs');
  const workspace={id:'tenant-a',voice_enabled:true,realtime_voice_name:voice,live_voice_name:voice,voice_name:TTS_VOICES.includes(voice)?voice:'coral'};
  const call=speechVoice(workspace,{realtime:true});
  assert.deepEqual(call,{provider:'openai',model:'gpt-4o-mini-tts',voice},voice+': recordings use the same speech path');
  const listed=prewarmVoices({},workspace,{env:{OPENAI_API_KEY:'synthetic'}});
  assert.deepEqual([listed[0].provider,listed[0].model,listed[0].voice],[call!.provider,call!.model,call!.voice],voice+': the call voice is recorded first');
  const store=memorySpeechStore(),order:string[]=[];
  const voices=listed.map((v:any)=>({provider:v.provider,model:v.model,voice:v.voice,synthesise:async(text:string)=>{order.push(v.voice+'|'+text);return {audio:audioFor(text),mimeType:'audio/mpeg'};}}));
  const report=await prewarmWorkspaceSpeech({},workspace,{store,voices,cap:priority.length+2,load:async()=>inputs});
  assert.equal(report.failed,0);
  for(const text of priority)assert.ok(await store.read('tenant-a',speechCacheKey('tenant-a',call!,text)+'.mp3'),voice+': recorded "'+text+'"');
  assert.deepEqual(order.slice(0,priority.length),priority.map(text=>voice+'|'+text),voice+': live-call wording is recorded before anything else');
 }
});

test('a voice chosen again keeps its recordings, so switching back records nothing',async()=>{
 const store=memorySpeechStore(),texts=['Let me check that for you.','One moment.','Studios start from £18,000 excluding VAT.'];
 const voice=(name:string)=>{const calls:string[]=[];return {calls,v:{provider:'openai',model:'gpt-4o-mini-tts',voice:name,synthesise:async(text:string)=>{calls.push(text);return {audio:audioFor(text),mimeType:'audio/mpeg'};}}};};
 const coral=voice('coral'),echo=voice('echo'),coralAgain=voice('coral');
 assert.equal((await prewarmSpeech({store,workspace:'tenant-a',voices:[coral.v],texts})).synthesised,3);
 assert.equal((await prewarmSpeech({store,workspace:'tenant-a',voices:[echo.v],texts})).synthesised,3);
 const back=await prewarmSpeech({store,workspace:'tenant-a',voices:[coralAgain.v],texts});
 assert.deepEqual([back.synthesised,back.reused,coralAgain.calls.length],[0,3,0],'The earlier voice is ready at once');
 const manifest=(await store.read('tenant-a','approved.json'))!.toString('utf8');
 assert.ok(!/check|moment|Studios/.test(manifest),'The manifest still holds no wording');
 // Changed wording is still removed in every kept voice, and at most RETAINED_VOICES earlier voices are kept.
 await prewarmSpeech({store,workspace:'tenant-a',voices:[coralAgain.v],texts:texts.slice(0,2)});
 assert.equal(await store.read('tenant-a',speechCacheKey('tenant-a',echo.v,texts[2])+'.mp3'),null,'Withdrawn wording is removed in an earlier voice too');
 for(const name of ['sage','shimmer','alloy'])await prewarmSpeech({store,workspace:'tenant-a',voices:[voice(name).v],texts:texts.slice(0,2)});
 const voicesKept=new Set<string>();
 for(const name of ['coral','echo','sage','shimmer','alloy'])if(await store.read('tenant-a',speechCacheKey('tenant-a',{provider:'openai',model:'gpt-4o-mini-tts',voice:name},texts[0])+'.mp3'))voicesKept.add(name);
 assert.deepEqual([...voicesKept].sort(),['alloy','sage','shimmer'].sort(),'The current voice and the last '+RETAINED_VOICES+' earlier voices');
});
