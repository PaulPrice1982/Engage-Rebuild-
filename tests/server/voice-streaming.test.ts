// CH05 coverage: segmented approved-wording delivery, immediate local interruption, delivery receipts and
// event-driven status. These are deterministic checks of the shipped modules; real microphone, speaker
// echo and latency on devices still require browser and provider testing.
import test from 'node:test';
// The product's deadline timers (AbortSignal.timeout, settle and wait timers) are deliberately unref'd so they never hold a
// server or worker open. With nothing else running, Node 22's test runner then sees an empty event loop while a test
// still awaits such a deadline and cancels it and every later test in this file (Node 24 does not). One ref'd timer keeps
// the loop alive for this file's tests only; every deadline is still measured as before.
const keepAlive=setInterval(()=>{},1000);test.after(()=>clearInterval(keepAlive));
import assert from 'node:assert/strict';
import {speechSegments,sameWords} from '../../server/shared/speech-segments.ts';
import {createApplicationVoiceOutput} from '../../server/shared/eleven-voice-output.ts';
import {issueClip,applyReceipts,unheardQuestionPatch,createWaiter} from '../../server/shared/voice-delivery.ts';
import {recordQuestion,readState} from '../../server/shared/conversation-state.ts';
import {createVoiceClipPlayer} from '../../src/lib/voiceClipPlayer.js';
import {onsetTracker,isLikelyEcho} from '../../src/lib/speechOnset.js';
import {connectLiveVoice} from '../../src/lib/liveVoice.js';
import {whileOpen} from './helpers/open-handle.ts';

const LONG='Synthetic Garden Rooms designs and installs insulated garden offices across Surrey and Sussex. Garden offices start from £18,000. Prices exclude VAT and groundworks. Installation usually takes two weeks once the base is ready. We also offer a ten-year structural guarantee on every building we install. Would you like to know about sizes?';

test('AT21 segments reproduce the approved words exactly and keep conditions with the claim they qualify',()=>{
 const segments=speechSegments(LONG);
 assert.ok(segments.length>=2,'A long answer is spoken in more than one unit');
 assert.ok(sameWords(segments.join(' '),LONG),'Joining the segments reproduces the answer word for word');
 const price=segments.find(segment=>segment.includes('£18,000'));
 assert.match(price,/Prices exclude VAT and groundworks\./,'The exclusion is never separated from the price');
 for(const text of ['The fee is £250. But this does not include travel.','Lessons cost £40 per hour. Excluding materials.','From £1,200. VAT applies at 20%.']){
  assert.equal(speechSegments(text).length,1,text);
 }
 assert.deepEqual(speechSegments('Call Dr. Smith on Friday. The rate is 2.5 percent.'),['Call Dr. Smith on Friday. The rate is 2.5 percent.']);
 assert.deepEqual(speechSegments(''),[]);
});

test('AT19 segments are released as each is synthesised, and an interruption cancels the rest',async()=>{
 const pending:any[]=[],clips:any[]=[];
 const output=createApplicationVoiceOutput({speak:(text,signal)=>new Promise((resolve,reject)=>{pending.push({text,resolve});signal.addEventListener('abort',()=>reject(Object.assign(Error('aborted'),{name:'AbortError'})));}),onAudio:clip=>clips.push(clip),onError:assert.fail});
 const event=(type,data)=>output.handle({type,content:JSON.stringify(data)});
 output.reply({bd:{question:{key:'product'}}});
 event('session.thinking.append',{answerParts:1,followUp:'Would you like to know about sizes?'});
 event('session.commentary.append',{approvedAnswer:LONG});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(pending.length,1,'Only the first segment is being synthesised');
 pending[0].resolve({audio:'AAA',mimeType:'audio/mpeg'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(clips.length,1,'The first segment is released before the rest are ready');
 assert.equal(clips[0].segment,0);assert.ok(clips[0].segments>=2);assert.equal(clips[0].question,undefined);
 // Finish the answer to see the question flag on the final segment.
 for(let index=1;index<clips[0].segments;index++){while(pending.length<=index)await new Promise(resolve=>setImmediate(resolve));pending[index].resolve({audio:'BBB'});}
 await output.drain();
 assert.equal(clips.at(-1).question,'product','The clip carrying the follow-up question is marked with its key');
 assert.equal(new Set(clips.map(clip=>clip.response)).size,1);
 // A new answer interrupted mid-synthesis releases nothing further.
 const before=clips.length;
 event('session.thinking.append',{answerParts:1});event('session.commentary.append',{approvedAnswer:LONG});
 await new Promise(resolve=>setImmediate(resolve));
 output.interrupt();
 await output.drain();
 assert.equal(clips.length,before,'No late audio from the interrupted answer');
});

test('AT15 an interrupted question is un-marked as asked; forged or repeated receipts are ignored',()=>{
 const issued=new Map();
 issueClip(issued,{seq:7,generation:2,response:1,segment:0,segments:2});
 issueClip(issued,{seq:8,generation:2,response:1,segment:1,segments:2,question:'timeframe'});
 const result=applyReceipts(issued,[{seq:7,generation:2,status:'played',playedMs:1800},{seq:8,generation:2,status:'interrupted',playedMs:300},{seq:99,generation:2,status:'played'},{seq:7,generation:2,status:'interrupted'}]);
 assert.deepEqual(result,{heard:[],unheard:['timeframe']});
 assert.equal(issued.get(7).status,'played','A receipt cannot be changed once recorded');
 assert.deepEqual(applyReceipts(issued,[{seq:8,generation:3,status:'played'}]),{heard:[],unheard:[]},'A receipt for another generation is ignored');
 const state=recordQuestion(null,{key:'timeframe',concept:'purchase.timeframe',wording:'When are you hoping to start?'}).state;
 const patch=unheardQuestionPatch({bd_asked_keys:['need','timeframe'],bd_pending_question:{key:'timeframe'},conversation_state:state},'timeframe');
 assert.deepEqual(patch.bd_asked_keys,['need']);
 assert.equal(patch.bd_pending_question,null);
 assert.equal(readState({conversation_state:patch.conversation_state}).questions[0].status,'interrupted');
});

test('status waits are woken by new audio and are bounded',async()=>{
 const waiter=createWaiter();
 const woken=waiter.wait(5000);
 waiter.notify();
 assert.equal(await woken,true);
 const started=Date.now();assert.equal(await whileOpen(waiter.wait(30)),false);assert.ok(Date.now()-started>=25);
 const extra=Array.from({length:6},()=>waiter.wait(5000));
 assert.equal(waiter.size,4,'At most four requests wait at once');
 waiter.close();
 assert.deepEqual((await Promise.all(extra)).length,6);
 assert.equal(await waiter.wait(5000),false,'A closed session never waits');
});

test('AT26 the clip player reports played, interrupted and unplayed audio honestly, including blocked autoplay',async()=>{
 const receipts:any[]=[],players:any[]=[];let clock=0;
 class Player{onended;onerror;constructor(){players.push(this);}play(){return Promise.resolve();}pause(){}}
 const output=createVoiceClipPlayer({onStart(){},onEnd(){},onError(){},onReceipt:r=>receipts.push(r)},{AudioPlayer:Player,urls:{createObjectURL:()=>'u',revokeObjectURL(){}},now:()=>clock});
 output.enqueue({audio:'SUQz',text:'One',seq:1,generation:1});output.enqueue({audio:'SUQz',text:'Two',seq:2,generation:1});output.enqueue({audio:'SUQz',text:'Three',seq:3,generation:1});
 clock=900;players[0].onended();
 clock=1200;assert.equal(output.interrupt(),true);
 // P2-02: receipts for audio that started now carry its browser start time (startedAt) for onset timing; unplayed audio has none.
 assert.deepEqual(receipts,[{seq:1,generation:1,status:'played',playedMs:900,startedAt:0},{seq:2,generation:1,status:'interrupted',playedMs:300,startedAt:900},{seq:3,generation:1,status:'unplayed',playedMs:0}]);
 assert.equal(output.interrupt(),false,'Nothing left to stop');
 const blocked:any[]=[];
 class Blocked{onended;onerror;play(){return Promise.reject(Error('NotAllowedError'));}pause(){}}
 const errors:string[]=[];
 const muted=createVoiceClipPlayer({onStart(){},onEnd(){},onError:m=>errors.push(m),onReceipt:r=>blocked.push(r)},{AudioPlayer:Blocked,urls:{createObjectURL:()=>'u',revokeObjectURL(){}}});
 muted.enqueue({audio:'SUQz',text:'Hello',seq:5,generation:1});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(blocked,[{seq:5,generation:1,status:'unplayed',playedMs:0}],'Blocked autoplay never produces a played receipt');
 assert.match(errors[0],/blocked/i);
});

test('AT18 sustained loud input is an interruption; brief noise and echoed assistant words are not',()=>{
 const tracker=onsetTracker({threshold:0.05,minMs:180});
 assert.equal(tracker.frame(0.2,0),false);assert.equal(tracker.frame(0.01,40),false,'A cough-length burst resets');
 assert.equal(tracker.frame(0.2,100),false);assert.equal(tracker.frame(0.2,200),false);assert.equal(tracker.frame(0.2,290),true);
 assert.equal(isLikelyEcho('garden offices start from eighteen thousand',['Garden offices start from eighteen thousand pounds.']),true);
 assert.equal(isLikelyEcho('actually make that Friday please',['Garden offices start from eighteen thousand pounds.']),false);
 assert.equal(isLikelyEcho('yes',['Yes, we can.']),false,'A short reply is never discarded as echo');
});

test('AT13 ElevenLabs voice keeps listening during playback, stops at once on visitor speech and skips the rest of that answer',async()=>{
 const calls:any[]=[];let onSpeech:any,interrupted=0,release:any;
 const clips=[{seq:1,generation:1,audio:'SUQz',text:'First part.'},{seq:2,generation:1,audio:'SUQz',text:'Second part.'}];
 let delivered=false;
 const options={voiceProvider:'elevenlabs',session:()=>({key:'synthetic-key',hostOrigin:'https://example.invalid'}),onSession(){},onTurn(){},onState(){},onCaption(){},onVisitorSpeech(){},onError:assert.fail,
  invoke:async(name,body)=>{calls.push(body);if(body.action==='start')return {data:{id:'lease',secret:'s',maxDurationMs:900000}};if(body.action==='status'){if(!delivered){delivered=true;return {data:{turns:[],audioGeneration:1,audioClips:clips,waited:false}};}await new Promise(resolve=>setTimeout(resolve,20));return {data:{turns:[],audioGeneration:1,audioClips:[],waited:true}};}return {data:{}};}};
 let paused=0;
 const connection=await connectLiveVoice(options,{createVoiceCapture:async(_turn,_error,speech)=>{onSpeech=speech;return {listen(){},pause(){paused++;},interrupt(){interrupted++;release?.();},play:()=>new Promise(resolve=>{release=resolve;}),dispose(){}};}});
 try{
 await new Promise(resolve=>setTimeout(resolve,300));
 assert.equal(paused,0,'The microphone is not paused for playback');
 const before=interrupted;
 onSpeech();
 assert.equal(interrupted,before+1,'Playback stops on visitor speech without a server round trip');
 await new Promise(resolve=>setTimeout(resolve,400)); // the next status request carries the receipts
 const status=calls.filter(body=>body.action==='status');
 const sent=status.flatMap(body=>body.receipts||[]);
 assert.deepEqual(sent.map(r=>[r.seq,r.status]),[[1,'interrupted'],[2,'unplayed']],'The cut segment and the skipped remainder are reported');
 assert.ok(status.every(body=>body.waitMs===4000),'Status requests wait for new audio rather than polling');
 }finally{connection.close();}
});
