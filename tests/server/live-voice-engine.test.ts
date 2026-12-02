// v0.14 ChatGPT Live voice: one Live session speaks in one voice; the server runs lookups, saves both sides, shows the
// booking button and records timings. The Live session is simulated (no network). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveVoiceBrain,liveVoiceSession,liveTurnDetection,liveNoiseReduction} from '../../server/runtime/live-brain-voice.ts';

test('the Live voice session: its own instructions and lookups, one voice, interruptible, loudspeaker-safe turn-taking',()=>{
 const session:any=liveVoiceSession({instructions:'Be warm.',voice:'marin',deviceClassName:'speakerphone'});
 assert.equal(session.instructions,'Be warm.');assert.equal(session.output_modalities[0],'audio');assert.equal(session.audio.output.voice,'marin');
 assert.deepEqual(session.tools.map((t:any)=>t.name),['search_knowledge','conversation_guidance','record_details','booking_options']);
 assert.equal(session.audio.input.turn_detection.interrupt_response,true,'The visitor can talk over Live');
 assert.equal(session.audio.input.turn_detection.create_response,true);
 assert.equal(liveTurnDetection('speakerphone').type,'server_vad','iPad and loudspeakers: a fixed silence, not semantic waiting');
 assert.equal(liveTurnDetection('wired_headset').type,'semantic_vad');
 assert.equal(liveNoiseReduction('speakerphone'),'far_field');assert.equal(liveNoiseReduction('bluetooth_headset'),'near_field');
});

const done=(output:any[],status='completed')=>({type:'response.done',response:{status,output}});
const msg=(text:string)=>({type:'message',role:'assistant',content:[{type:'output_audio',transcript:text}]});

test('a spoken turn: visitor saved, holding line, lookup, answer saved and shown; an interruption is marked; timings kept',async()=>{
 let clock=1000;const sent:any[]=[],saved:any[]=[],turns:any[]=[];
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),now:()=>clock,
  tools:async(name)=>name==='search_knowledge'?{results:[{source:'Catalogue',text:'Aurora gown: sizes 8 to 16.'}]}:{},
  saveVisitor:async text=>{saved.push(['visitor',text]);return {id:'m1'};},
  saveAgent:async reply=>{saved.push(['agent',reply.text,reply.audit.ok]);return {bd:{state:'link_offered'}};},
  onTurn:t=>turns.push(t)});
 await brain.handle({type:'input_audio_buffer.speech_started'});
 clock=2000;await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Do you have the Aurora in a 14?'});
 clock=2400;await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle(done([msg('Bear with me one moment.'),{type:'function_call',name:'search_knowledge',call_id:'c1',arguments:'{"query":"Aurora 14"}'}]));
 assert.ok(sent.some(e=>e.item?.type==='function_call_output'&&e.item.call_id==='c1'));assert.equal(sent.at(-1).type,'response.create');
 clock=3100;await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle(done([msg('Yes, the Aurora comes in sizes 8 to 16, so a 14 is fine.')]));
 assert.deepEqual(saved,[['visitor','Do you have the Aurora in a 14?'],['agent','Yes, the Aurora comes in sizes 8 to 16, so a 14 is fine.',true]]);
 assert.equal(turns[0].question,'Do you have the Aurora in a 14?');assert.equal(turns[0].reply.bd.state,'link_offered');assert.equal(turns[0].interrupted,false);
 assert.deepEqual(brain.stats(),{useful_samples:[1100],holding_samples:[400]},'Holding line at 0.4 s, answer at 1.1 s after the visitor stopped');
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Actually, what about colours?'});
 await brain.handle(done([msg('We have ivory and')],'cancelled'));
 assert.equal(turns[1].interrupted,true,'Talked over: marked as interrupted');
});
