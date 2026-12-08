// v0.14 ChatGPT Live voice: one Live session speaks in one voice; the server runs lookups, saves both sides, shows the
// booking button and records timings. The Live session is simulated (no network). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveVoiceBrain,liveVoiceSession,liveTurnDetection,liveNoiseReduction,createLookupMemo,liveVoicePrefetchEnabled} from '../../server/runtime/live-brain-voice.ts';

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

// RC2.1 speed: a knowledge lookup starts while the transcript and the save are still in flight; nothing reaches Live
// earlier, and a guarded turn still gives Live nothing.
const call=(name:string,args:any,id='c1')=>({type:'function_call',name,call_id:id,arguments:JSON.stringify(args)});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('RC2.1 speed: the lookup starts early, but its result reaches Live only after the transcript and the guards',async()=>{
 const sent:any[]=[],early:string[]=[],ran:string[]=[];let saved:(()=>void)|null=null;
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),
  tools:async(name,args)=>{ran.push(name+':'+args.query);return {results:[{source:'Catalogue',text:'Fittings last an hour.'}]};},
  prefetch:(name,args)=>{early.push(name+':'+args.query);},
  saveVisitor:()=>new Promise(resolve=>{saved=()=>resolve({id:'m1'});}),saveAgent:async()=>({}),onTurn:()=>{}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'response.function_call_arguments.done',name:'search_knowledge',call_id:'c1',arguments:'{"query":"fitting length"}'});
 await brain.handle({type:'response.function_call_arguments.done',name:'booking_options',call_id:'c2',arguments:'{}'});
 assert.deepEqual(early,['search_knowledge:fitting length'],'Only the read-only knowledge search is started early');
 const done1=brain.handle(done([call('search_knowledge',{query:'fitting length'})]));await tick();
 assert.equal(sent.length,0,'Nothing is given to Live before the visitor\'s transcript has arrived');
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'How long is a fitting?'});
 await done1;
 assert.deepEqual(ran,['search_knowledge:fitting length']);
 assert.equal(sent.at(-1).type,'response.create','A search-only lookup does not wait for the visitor\'s words to be saved');
 saved?.();
});

test('RC2.1 speed: a guarded turn gives Live nothing, even when its lookup was started early',async()=>{
 const sent:any[]=[],early:string[]=[];
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),tools:async()=>({results:[]}),prefetch:name=>{early.push(name);},
  saveVisitor:async()=>({id:'m1'}),saveAgent:async()=>({}),onTurn:()=>{},saveGuard:async()=>null,
  screen:raw=>/card/.test(raw)?{reply:'Please do not share card details here.'}:null});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});await brain.handle({type:'input_audio_buffer.committed'});
 await brain.handle({type:'response.function_call_arguments.done',name:'search_knowledge',call_id:'c1',arguments:'{"query":"pay"}'});
 const pending=brain.handle(done([call('search_knowledge',{query:'pay'})]));await tick();
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Can I give you my card number?'});
 await pending;
 assert.ok(early.length>=1&&early.every(name=>name==='search_knowledge'),'Started early (the memo shares one search between repeats)');
 assert.ok(!sent.some(e=>e.item?.type==='function_call_output'),'No lookup result is given to Live on a guarded turn');
 assert.equal(sent.filter(e=>e.type==='response.create').length,1,'Only the fixed approved wording is asked for');
});

test('RC2.1 speed: saving details and other lookups still wait for the visitor\'s words to be saved; the server time is recorded',async()=>{
 const sent:any[]=[],order:string[]=[],agent:any[]=[];let clock=0;let saved:(()=>void)|null=null;
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),now:()=>clock,prefetch:()=>{},
  tools:async name=>{order.push(name);return {};},
  saveVisitor:()=>new Promise(resolve=>{saved=()=>{order.push('saved');resolve({id:'m1'});};}),saveAgent:async reply=>{agent.push(reply);return {};},onTurn:()=>{}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Book me in please'});
 const pending=brain.handle(done([call('search_knowledge',{query:'booking'}),call('booking_options',{},'c2')]));await tick();
 assert.deepEqual(order,[],'A turn that opens a booking step waits for the save');
 clock=40;saved?.();await pending;
 assert.deepEqual(order,['saved','search_knowledge','booking_options']);
 clock=900;await brain.handle({type:'output_audio_buffer.started'});
 await brain.handle(done([msg('Lovely, the form is on your screen.')]));
 assert.equal(agent[0].timings.server_lookup_ms,40,'The server\'s own time between the lookup request and Live answering is kept with the reply');
});

test('RC2.1 speed: the lookup memo shares one search, expires, forgets failures; LIVE_VOICE_PREFETCH=off turns it off',async()=>{
 let clock=0,calls=0,fail=true;
 const memo=createLookupMemo(async(query:string)=>{calls++;if(query==='bad'&&fail)throw Error('down');return [{content:query}];},{ttlMs:1000,now:()=>clock});
 const [a,b]=await Promise.all([memo('fit',10),memo('fit',10)]);
 assert.equal(calls,1);assert.equal(a,b);
 await memo('fit',5);assert.equal(calls,2,'A different result count is a different search');
 clock=1500;await memo('fit',10);assert.equal(calls,3,'Kept for a few seconds only');
 await assert.rejects(memo('bad',10));fail=false;await tick();
 assert.deepEqual(await memo('bad',10),[{content:'bad'}],'A failed search is tried again');
 memo.clear();await memo('fit',10);assert.equal(calls,6,'Cleared at the end of each turn, so the next turn searches afresh');
 const before=process.env.LIVE_VOICE_PREFETCH;
 try{process.env.LIVE_VOICE_PREFETCH='off';assert.equal(liveVoicePrefetchEnabled(),false);delete process.env.LIVE_VOICE_PREFETCH;assert.equal(liveVoicePrefetchEnabled(),true);}
 finally{if(before===undefined)delete process.env.LIVE_VOICE_PREFETCH;else process.env.LIVE_VOICE_PREFETCH=before;}
});

test('L-RC21-3: with a slow visitor save, a search-only reply is still saved after the visitor\'s words',async()=>{
 const order:string[]=[];let release:(()=>void)|null=null;
 const brain=createLiveVoiceBrain({send:()=>{},prefetch:()=>{},tools:async()=>({results:[]}),
  saveVisitor:()=>new Promise(resolve=>{release=()=>{order.push('visitor');resolve({id:'m1'});};}),
  saveAgent:async()=>{order.push('agent');return {};},onTurn:()=>{}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'How long is a fitting?'});
 await brain.handle(done([call('search_knowledge',{query:'fitting'})]));
 const answer=brain.handle(done([msg('A fitting lasts an hour.')]));
 await new Promise(resolve=>setTimeout(resolve,1700));
 assert.deepEqual(order,[],'Past the old 1.5 s limit the reply still waits for the visitor\'s words');
 release?.();await answer;
 assert.deepEqual(order,['visitor','agent']);
});
