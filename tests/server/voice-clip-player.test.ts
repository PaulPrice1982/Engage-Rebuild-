import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceClipPlayer} from '../../src/lib/voiceClipPlayer.js';
test('ElevenLabs playback queues clips, releases URLs and drops interrupted or late audio',async()=>{
 const players=[],revoked=[],started=[];class Player{onended;onerror;paused=false;constructor(url){this.url=url;players.push(this);}play(){return Promise.resolve();}pause(){this.paused=true;}}
 const output=createVoiceClipPlayer({onStart:text=>started.push(text),onEnd(){},onError:assert.fail},{AudioPlayer:Player,urls:{createObjectURL:()=>String(players.length),revokeObjectURL:url=>revoked.push(url)}});
 output.enqueue({audio:'SUQz',text:'First'});output.enqueue({audio:'SUQz',text:'Second'});assert.equal(players.length,1);players[0].onended();assert.deepEqual(started,['First','Second']);assert.equal(players[0].paused,true);
 const lateEnd=players[1].onended;output.interrupt();lateEnd();assert.equal(players[1].paused,true);assert.equal(players.length,2);assert.equal(revoked.length,2);output.close();output.enqueue({audio:'SUQz',text:'Never'});assert.equal(players.length,2);
});

// 2026.12.02v0.8, iPad and iPhone: a reply blocked by the autoplay policy is kept and plays on the visitor's next tap,
// instead of being dropped with a request to change a browser setting.
test('a reply blocked by autoplay waits for the next tap and then plays, keeping its place in the queue',async()=>{
 const players:any[]=[],started:string[]=[],errors:string[]=[];let blocked=true,resume:any=null,cancelled=0;
 class Player{onended:any;onerror:any;volume=1;constructor(url:string){(this as any).url=url;players.push(this);}play(){return blocked?Promise.reject(Object.assign(Error('blocked'),{name:'NotAllowedError'})):Promise.resolve();}pause(){}}
 const output=createVoiceClipPlayer({onStart:(text:string)=>started.push(text),onEnd(){},onError:(message:string)=>errors.push(message)},
  {AudioPlayer:Player,urls:{createObjectURL:()=>'blob:x',revokeObjectURL(){}},resumeOnNextGesture:(run:any)=>{resume=run;return ()=>{cancelled++;};}});
 output.enqueue({audio:'SUQz',text:'First'});output.enqueue({audio:'SUQz',text:'Second'});
 await new Promise(resolve=>setTimeout(resolve,0));
 assert.deepEqual(errors,['Tap anywhere to hear the assistant.']);
 assert.equal(typeof resume,'function','Playback waits for the next tap');
 blocked=false;resume();
 assert.deepEqual(started,['First','First'],'The blocked reply is played again on the tap, before the next one');
 players.at(-1).onended();
 assert.deepEqual(started,['First','First','Second']);
 players.at(-1).onended();
 // An interruption while waiting cancels the wait.
 blocked=true;output.enqueue({audio:'SUQz',text:'Third'});await new Promise(resolve=>setTimeout(resolve,0));
 output.interrupt();assert.equal(cancelled,1);
});
