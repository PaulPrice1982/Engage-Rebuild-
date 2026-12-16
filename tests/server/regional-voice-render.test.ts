import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {renderLiveScript} from '../../server/runtime/regional-voice-speech.ts';
import {REGIONAL_LIVE_MODEL} from '../../server/shared/regional-voices.mjs';

test('the Live renderer negotiates PCM and releases the chosen speaker after the complete script and graceful close', async()=>{
 const commands=[];
 class Provider extends EventEmitter {
  readyState=1;
  constructor(url,options){super();assert.equal(url,'wss://api.openai.com/v1/live/sessions');assert.equal(options.headers.Authorization,'Bearer synthetic');queueMicrotask(()=>this.emit('open'));}
  send(body){
   const event=JSON.parse(body);commands.push(event.type);
   const reply=value=>this.emit('message',Buffer.from(JSON.stringify(value)));
   if(event.type==='session.start'){
    assert.equal(event.session.audio.output.voice,'halo');assert.equal(event.session.model,REGIONAL_LIVE_MODEL);assert.equal(event.session.store,false);
    reply({type:'session.started',session:event.session});
   }else if(event.type==='session.input_audio.append'&&commands.length===2){
    reply({type:'session.output_audio.delta',delta:Buffer.alloc(24000,8).toString('base64')});
    reply({type:'session.output_transcript.delta',delta:'Hello there.'});
   }else if(event.type==='session.close')reply({type:'session.closed',usage:{seconds:1}});
  }
  close(){} terminate(){}
 }
 const result=await renderLiveScript('Hello there.','halo','synthetic',undefined,Provider as any);
 assert.equal(commands.at(-1),'session.close');assert.equal(result.pcm.length,24000);assert.equal(result.transcript,'Hello there.');
});

test('a mismatched provider voice and a cancelled request cannot release audio', async()=>{
 let stopped=false;
 class WrongVoice extends EventEmitter{
  constructor(){super();queueMicrotask(()=>this.emit('open'));}
  send(){this.emit('message',Buffer.from('{"type":"session.started","session":{"audio":{"output":{"voice":"marin"}}}}'));}
  terminate(){stopped=true;}
 }
 await assert.rejects(renderLiveScript('Hello','vesper','synthetic',undefined,WrongVoice as any));
 assert.equal(stopped,true);
 assert.throws(()=>renderLiveScript('Hello','vesper','synthetic',AbortSignal.abort()));
});
