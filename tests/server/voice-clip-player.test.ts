import test from 'node:test';
import assert from 'node:assert/strict';
import {createVoiceClipPlayer} from '../../src/lib/voiceClipPlayer.js';
test('ElevenLabs playback queues clips, releases URLs and drops interrupted or late audio',async()=>{
 const players=[],revoked=[],started=[];class Player{onended;onerror;paused=false;constructor(url){this.url=url;players.push(this);}play(){return Promise.resolve();}pause(){this.paused=true;}}
 const output=createVoiceClipPlayer({onStart:text=>started.push(text),onEnd(){},onError:assert.fail},{AudioPlayer:Player,urls:{createObjectURL:()=>String(players.length),revokeObjectURL:url=>revoked.push(url)}});
 output.enqueue({audio:'SUQz',text:'First'});output.enqueue({audio:'SUQz',text:'Second'});assert.equal(players.length,1);players[0].onended();assert.deepEqual(started,['First','Second']);assert.equal(players[0].paused,true);
 const lateEnd=players[1].onended;output.interrupt();lateEnd();assert.equal(players[1].paused,true);assert.equal(players.length,2);assert.equal(revoked.length,2);output.close();output.enqueue({audio:'SUQz',text:'Never'});assert.equal(players.length,2);
});
