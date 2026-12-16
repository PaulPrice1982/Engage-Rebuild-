// v0.14 ChatGPT Live voice: one Live session speaks in one voice; the server runs lookups, saves both sides, shows the
// booking button and records timings. The Live session is simulated (no network). Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createLiveVoiceBrain,liveVoiceSession,liveTurnDetection,liveNoiseReduction,createLookupMemo,liveVoicePrefetchEnabled,unsupportedFigureSoFar,unsourcedFiguresMode,FIGURE_CORRECTION} from '../../server/runtime/live-brain-voice.ts';
import {readFileSync} from 'node:fs';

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
 // Changed 2026.12.09 (instant first): the call's stats now also keep samples by answer source and the simple/grounded
 // split for the latency budgets, so an exact match on the whole object was wrong; the two original samples are unchanged,
 // and this looked-up answer is recorded as a knowledge (grounded) answer.
 const {useful_samples,holding_samples,knowledge_samples,grounded_samples,instant_samples}=brain.stats();
 assert.deepEqual({useful_samples,holding_samples},{useful_samples:[1100],holding_samples:[400]},'Holding line at 0.4 s, answer at 1.1 s after the visitor stopped');
 assert.deepEqual({knowledge_samples,grounded_samples,instant_samples},{knowledge_samples:[1100],grounded_samples:[1100],instant_samples:[]});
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

// H-REL-2: a figure nothing supports is stopped as Live's words stream in (LIVE_UNSOURCED_FIGURES=hold, the default).
const stream=async(brain:any,id:string,text:string,size=5)=>{for(let i=0;i<text.length;i+=size)await brain.handle({type:'response.output_audio_transcript.delta',response_id:id,delta:text.slice(i,i+size)});};
const figureBrain=(sent:any[],agent:any[],extra:string[]=[],cuts={n:0})=>createLiveVoiceBrain({send:e=>sent.push(e),core:'Fittings last 90 minutes.',
 tools:async()=>({results:[{source:'Prices',text:'Bridal gowns start from £950. Alterations are quoted after the first fitting.'}]}),
 saveVisitor:async()=>({id:'m1'}),saveAgent:async reply=>{agent.push(reply);return {};},onTurn:()=>{},
 figures:{support:()=>extra,onCut:()=>{cuts.n++;sent.push({type:'say',text:FIGURE_CORRECTION});}}});
const lookupTurn=async(brain:any,question:string)=>{
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:question});
 await brain.handle({...done([msg('Let me check that for you.'),call('search_knowledge',{query:question})]),response:{id:'r1',status:'completed',output:[msg('Let me check that for you.'),call('search_knowledge',{query:question})]}});
};

test('H-REL-2 (a): an invented price is cut before the end of its sentence, corrected once, and never saved',async()=>{
 const sent:any[]=[],agent:any[]=[],cuts={n:0};const brain=figureBrain(sent,agent,[],cuts);
 await lookupTurn(brain,'How much are your gowns?');
 const reply='Our gowns start from £950. Alterations are £200 each, and the team will confirm.';
 const before=sent.length;
 await stream(brain,'r2',reply);
 const cancelAt=sent.findIndex((e,i)=>i>=before&&e.type==='response.cancel');
 assert.ok(cancelAt>0,'Stopped while streaming');
 const heard=sent.slice(before,cancelAt).length;assert.ok(heard>=0);
 assert.equal(sent[cancelAt+1].type,'output_audio_buffer.clear','Queued audio cleared at once');
 assert.equal(cuts.n,1,'One correction');
 await brain.handle({type:'response.done',response:{id:'r2',status:'cancelled',output:[msg('Our gowns start from £950. Alterations are £200')]}});
 assert.equal(agent.length,1);assert.equal(agent[0].figureCut,true);
 assert.equal(agent[0].text,'Our gowns start from £950.','The saved reply keeps the supported sentence and drops the one with the invented figure');
 assert.ok(!agent[0].text.includes('200'));
});

test('H-REL-2 (a): the cut happens before the sentence with the figure ends, and a figure at the very end is still caught',async()=>{
 // Streamed one character at a time: the stop comes as soon as the figure's digits are complete.
 const sent:any[]=[],agent:any[]=[],cuts={n:0};const brain=figureBrain(sent,agent,[],cuts);
 await lookupTurn(brain,'How long is delivery?');
 const reply='Delivery takes 12 weeks from ordering.';
 let cutAfter=-1;for(let i=0;i<reply.length;i++){await brain.handle({type:'response.output_audio_transcript.delta',response_id:'r2',delta:reply[i]});if(cutAfter<0&&cuts.n)cutAfter=i;}
 assert.ok(cutAfter>0&&cutAfter<reply.indexOf(' from'),'Stopped at "12 " before the sentence ends (at character '+cutAfter+')');
 // A reply whose last words are the figure: the end-of-reply check stops the rest of its audio and keeps it out.
 const sent2:any[]=[],agent2:any[]=[],cuts2={n:0};const brain2=figureBrain(sent2,agent2,[],cuts2);
 await lookupTurn(brain2,'How much is a fitting?');
 await stream(brain2,'r2','A fitting is free. The deposit is 150');
 await brain2.handle({type:'response.done',response:{id:'r2',status:'completed',output:[msg('A fitting is free. The deposit is 150')]}});
 assert.equal(cuts2.n,1);assert.ok(sent2.some(e=>e.type==='output_audio_buffer.clear'));
 assert.equal(agent2[0].text,'A fitting is free.');assert.equal(agent2[0].figureCut,true);
});

test('H-REL-2 (b): supported figures play on: lookups, the core pack, the visitor\'s words, approved answers and other formats of the same figure',async()=>{
 const sent:any[]=[],agent:any[]=[],cuts={n:0};const brain=figureBrain(sent,agent,['Approved: We are open 9am to 5pm, Monday to Saturday.'],cuts);
 await lookupTurn(brain,'We have 4 guests coming, how much are gowns?');
 const reply='Gowns start from 950 pounds, which is £950.00, and fittings last 90 minutes. Your 4 guests are welcome, and we are open 9am to 5pm.';
 await stream(brain,'r2',reply,3);
 await brain.handle({type:'response.done',response:{id:'r2',status:'completed',output:[msg(reply)]}});
 assert.equal(cuts.n,0,'Nothing cut');assert.ok(!sent.some(e=>e.type==='response.cancel'));
 assert.equal(agent[0].text,reply);assert.equal(agent[0].figureCut,undefined);
});

test('H-REL-2 (b): no false positives over the evaluation corpus (evaluation/journeys.json)',async()=>{
 const journeys=JSON.parse(readFileSync('evaluation/journeys.json','utf8')).journeys;
 let supported=0,falseCuts=0,invented=0,missed=0;
 for(const journey of journeys){
  const facts:string[]=journey.approved_facts||[];
  for(const fact of facts.filter(f=>/\d/.test(f))){
   // The approved wording, and the same figures written another way (no symbol or commas, "pounds").
   const variants=[fact,fact.replace(/£([\d,]+)/g,(_m,n)=>n.replace(/,/g,'')+' pounds'),fact.replace(/,(?=\d{3})/g,'')];
   for(const variant of variants){supported++;
    for(const size of [1,4,9]){let cut=false;for(let i=size;i<=variant.length+size;i+=size){if(unsupportedFigureSoFar(variant.slice(0,i),[...facts,...journey.turns]))cut=true;}
     if(cut||unsupportedFigureSoFar(variant,[...facts,...journey.turns],{final:true}))falseCuts++;}}
   // The same sentence with one figure changed: it must be stopped.
   // Changed to a number that appears nowhere in the journey (its digits plus 1,007, then 9 appended).
   const changed=fact.replace(/\d[\d,]*/,m=>String(Number(m.replace(/,/g,''))+1007)+'9');invented++;
   if(!unsupportedFigureSoFar(changed,[...facts,...journey.turns],{final:true}))missed++;
  }
 }
 assert.ok(supported>=100,'corpus size '+supported);
 console.log('H-REL-2 corpus: '+supported+' supported replies x 3 stream sizes, '+falseCuts+' cut; '+invented+' invented figures, '+missed+' missed');
 assert.equal(falseCuts,0,'False positives over '+supported+' supported replies, each streamed three ways');
 assert.equal(missed,0,'Invented figures missed over '+invented);
});

test('H-REL-2 (c): LIVE_UNSOURCED_FIGURES=flag (the default) keeps today\'s behaviour exactly (nothing cut, the audit flags the figure)',async()=>{
 const before=process.env.LIVE_UNSOURCED_FIGURES;
 try{process.env.LIVE_UNSOURCED_FIGURES='hold';assert.equal(unsourcedFiguresMode(),'hold');process.env.LIVE_UNSOURCED_FIGURES='flag';assert.equal(unsourcedFiguresMode(),'flag');delete process.env.LIVE_UNSOURCED_FIGURES;assert.equal(unsourcedFiguresMode(),'flag','flag is the default (audit H-RC21-3)');}
 finally{if(before===undefined)delete process.env.LIVE_UNSOURCED_FIGURES;else process.env.LIVE_UNSOURCED_FIGURES=before;}
 // Flag mode: live-voice.ts passes no `figures`, so the brain runs as before this change.
 const sent:any[]=[],agent:any[]=[];
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),core:'Fittings last 90 minutes.',tools:async()=>({results:[{source:'Prices',text:'Gowns from £950.'}]}),
  saveVisitor:async()=>({id:'m1'}),saveAgent:async reply=>{agent.push(reply);return {};},onTurn:()=>{}});
 await lookupTurn(brain,'How much are alterations?');
 const reply='Alterations are £200 each.';const before2=sent.length;
 await stream(brain,'r2',reply);
 assert.equal(sent.length,before2,'Nothing is sent while the reply streams');
 await brain.handle({type:'response.done',response:{id:'r2',status:'completed',output:[msg(reply)]}});
 assert.equal(agent[0].text,reply);assert.equal(agent[0].figureCut,undefined);
 assert.deepEqual(agent[0].audit.unsupported,['£200'],'The figure is flagged on the reply, as today');
});

// KNOWN RC2.2 (audit H-RC21-3): the auditor's probes, recording what `hold` does TODAY. These are wrong results kept on
// purpose so RC2.2 can see them change; hold is off by default for this reason. Do not "fix" them by weakening a check.
test('KNOWN RC2.2: hold mode today cuts these correct answers (false cuts) and misses a price the visitor said first',()=>{
 const cuts=(reply:string,support:string[])=>!!unsupportedFigureSoFar(reply,support,{final:true});
 assert.equal(cuts('We open at 9:30.',['We open at 9.30am.']),true,'"9:30" against "9.30am": cut today (RC2.2: times)');
 assert.equal(cuts('We open at 9.30am.',['We open at 9:30.']),true,'"9.30am" against "9:30": cut today (RC2.2: times)');
 assert.equal(cuts('We are open 7 days a week.',['Open every day.']),true,'"7 days a week" against "Open every day": cut today (RC2.2: number words)');
 assert.equal(cuts('You can bring up to 3 guests.',['Brides may bring three guests.']),true,'"up to 3 guests" against "three guests": cut today (RC2.2: number words)');
 assert.equal(cuts('Appointments last 90 minutes.',['Appointments last an hour and a half.']),true,'"90 minutes" against "an hour and a half": cut today (RC2.2: units)');
 assert.equal(cuts('Book 2 weeks ahead.',['Please book two weeks ahead.']),true,'"Book 2 weeks ahead." against "two weeks": cut today (RC2.2: number words)');
 assert.equal(cuts('Yes, that one is £500.',['Is the Ava gown £500?']),false,'A made-up price confirmed from the visitor\'s own words: missed today (RC2.2: visitor currency is not support)');
 assert.match(FIGURE_CORRECTION,/get back to you/,'The correction always offers a callback today, also on guarded and no-callback calls (RC2.2)');
});

test('H-RC21-3: with the default (flag) nothing is cut, even for a figure nothing supports, and nothing extra is sent',async()=>{
 const before=process.env.LIVE_UNSOURCED_FIGURES;delete process.env.LIVE_UNSOURCED_FIGURES;
 try{assert.equal(unsourcedFiguresMode(),'flag');}finally{if(before!==undefined)process.env.LIVE_UNSOURCED_FIGURES=before;}
 const sent:any[]=[],agent:any[]=[];
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),tools:async()=>({results:[]}),saveVisitor:async()=>({id:'m1'}),saveAgent:async reply=>{agent.push(reply);return {};},onTurn:()=>{}});
 await brain.handle({type:'input_audio_buffer.speech_stopped'});
 await brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'When do you open?'});
 const reply='We open at 9:30 and appointments last 90 minutes.';
 await stream(brain,'r1',reply,2);
 await brain.handle({type:'response.done',response:{id:'r1',status:'completed',output:[msg(reply)]}});
 assert.deepEqual(sent,[],'No cancel, no clear, no correction');
 assert.equal(agent[0].text,reply);assert.equal(agent[0].figureCut,undefined);
});

// Build six speed (2026.12.15): pre-recorded holding lines and instant replies played in the browser, the fallbacks
// when a clip cannot play, and the loudspeaker silence. Live is simulated; synthetic data only.
const pause=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
function localBrain(extra:any={}){
 const sent:any[]=[],cues:string[]=[],cancelled:string[]=[],states:string[]=[],turns:any[]=[];let ready=true,playOk=true,instantOk=true;
 const localHolding={ready:()=>ready,ms:10,play:(line:string)=>{if(!playOk)return false;cues.push(line);return true;},stop:()=>{cues.push('stop');}};
 const brain:any=createLiveVoiceBrain({send:e=>sent.push(e),tools:async()=>({}),saveVisitor:async()=>({id:'m1'}),saveAgent:async()=>({}),onTurn:t=>turns.push(t),
  onState:s=>states.push(s),onInstantCancelled:id=>cancelled.push(id),holdingLine:()=>'One moment while I check.',holdingMs:200,localHolding,
  localInstant:()=>instantOk,instant:(text:string)=>/hours/.test(text)?{answer:'We open at nine.',said:'We open at nine.'}:null,saveInstant:async()=>({messageId:'instant-1'}),...extra});
 const modelHolds=()=>sent.filter(e=>e.type==='response.create'&&e.response?.metadata?.kind==='holding');
 const forcedInstant=()=>sent.filter(e=>e.type==='response.create'&&e.response?.metadata?.kind==='instant');
 return {brain,sent,cues,cancelled,states,turns,modelHolds,forcedInstant,set:(o:any)=>{if('ready' in o)ready=o.ready;if('playOk' in o)playOk=o.playOk;if('instantOk' in o)instantOk=o.instantOk;}};
}

test('build six speed: the holding line is a local clip cued straight away, cut at once when the visitor speaks, and never a model response',async()=>{
 const c=localBrain();
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 assert.deepEqual(c.cues,['One moment while I check.'],'Cued after the short local wait, not the 200 ms model wait');
 // Changed v0.24 (auditor S1): this test counted the cue as heard, which is the defect: a cue is only a request to
 // the browser. It is now kept as cued, and heard only when the browser reports the clip started (tested below).
 assert.equal(c.modelHolds().length,0);assert.equal(c.brain.stats().holding_cued_samples.length,1);assert.equal(c.brain.stats().holding_samples.length,0);
 await c.brain.handle({type:'input_audio_buffer.speech_started'});
 assert.deepEqual(c.cues,['One moment while I check.','stop'],'The visitor talking stops the clip');
 // Live answering quickly: no clip at all.
 const quick=localBrain();await quick.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await quick.brain.handle({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'Yes'});await pause(40);
 assert.deepEqual(quick.cues,[]);
});

test('build six speed: without clips (none recorded, or the browser has not got them) Live says the holding line as before',async()=>{
 const c=localBrain();c.set({ready:false});
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 assert.equal(c.modelHolds().length,0,'The model line keeps its own 200 ms wait');await pause(220);
 assert.equal(c.modelHolds().length,1);assert.deepEqual(c.cues,[]);
 const refused=localBrain();refused.set({playOk:false});
 await refused.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 assert.equal(refused.modelHolds().length,1,'A clip that cannot be cued falls back to Live at once');
});

test('build six speed: a holding clip that fails in the browser is said by Live if nothing has been heard yet, and not otherwise',async()=>{
 const c=localBrain();await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 c.set({ready:false});c.brain.localHoldingFailed();
 assert.equal(c.modelHolds().length,1,'Live says the line instead');assert.equal(c.brain.stats().holding_samples.length,0,'The failed clip is not counted as heard');
 c.brain.localHoldingFailed();assert.equal(c.modelHolds().length,1,'Only once');
 const late=localBrain();await late.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 await late.brain.handle({type:'output_audio_buffer.started',response_id:'r1'});await late.brain.handle({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'Yes'});
 late.set({ready:false});late.brain.localHoldingFailed();
 assert.equal(late.modelHolds().length,0,'Live is already answering: no line is added');
 const spoke=localBrain();await spoke.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 await spoke.brain.handle({type:'input_audio_buffer.speech_started'});spoke.set({ready:false});spoke.brain.localHoldingFailed();
 assert.equal(spoke.modelHolds().length,0,'The visitor is talking: nothing is said over them');
});

test('build six speed: an instant reply plays from its clips word for word; Live\'s own reply is cancelled and Live is told what was said',async()=>{
 const c=localBrain();
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await c.brain.handle({type:'input_audio_buffer.committed'});
 await c.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 assert.equal(c.forcedInstant().length,0,'No model round for the words');
 const item=c.sent.find(e=>e.type==='conversation.item.create');
 assert.deepEqual(item.item.content,[{type:'output_text',text:'We open at nine.'}]);assert.equal(item.item.role,'assistant');
 await c.brain.handle({type:'response.created',response:{id:'live-own'}});
 assert.ok(c.sent.some(e=>e.type==='response.cancel'&&e.response_id==='live-own'),'Live starting its own reply afterwards is cancelled');
 assert.equal(c.brain.stats().instant_samples.length,1);await pause(5);assert.equal(c.turns[0].reply.answer,'We open at nine.');
 // Not recorded in this voice: forced through Live exactly as before.
 const unrecorded=localBrain();unrecorded.set({instantOk:false});
 await unrecorded.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await unrecorded.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 assert.equal(unrecorded.forcedInstant().length,1);assert.ok(unrecorded.forcedInstant()[0].response.instructions.includes(JSON.stringify('We open at nine.')));
});

test('build six speed: an instant clip that fails to play is said by Live out of band; one the visitor talked over is not repeated',async()=>{
 const c=localBrain();
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await c.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 c.brain.localInstantFailed();
 assert.equal(c.forcedInstant().length,1,'The same approved words, forced through Live');const forced=c.forcedInstant()[0].response;
 assert.ok(forced.instructions.includes(JSON.stringify('We open at nine.')));assert.equal(forced.conversation,'none','Not added to Live\'s conversation a second time');
 c.brain.localInstantFailed();assert.equal(c.forcedInstant().length,1,'Only once');
 // The visitor has moved on to a new turn: nothing is replayed, and the saved reply is marked as not heard.
 const moved=localBrain();
 await moved.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await moved.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 await moved.brain.handle({type:'input_audio_buffer.speech_started'});await moved.brain.handle({type:'input_audio_buffer.speech_stopped'});
 moved.brain.localInstantFailed();await pause(5);
 assert.equal(moved.forcedInstant().length,0);assert.deepEqual(moved.cancelled,['instant-1']);
 // Talked over: marked as cancelled, never repeated.
 const cut=localBrain();
 await cut.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await cut.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 cut.brain.localInstantCut();await pause(5);assert.equal(cut.forcedInstant().length,0);assert.deepEqual(cut.cancelled,['instant-1']);
});

test('build six speed: guards still win over local clips (safeguarding wording is forced through Live, the holding clip is stopped)',async()=>{
 const c=localBrain({screen:(raw:string)=>/15/.test(raw)?{kind:'safeguarding',reply:'Approved safeguarding wording.'}:null,saveGuard:async()=>null});
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 await c.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'I am 15'});
 assert.equal(c.cues.at(-1),'stop');
 const guard=c.sent.find(e=>e.type==='response.create'&&e.response?.metadata?.kind==='guard');
 assert.ok(guard.response.instructions.includes(JSON.stringify('Approved safeguarding wording.')));
 assert.equal(c.sent.some(e=>e.type==='conversation.item.create'),false);
});

test('build six speed: the loudspeaker silence stays 650 ms unless Dev sets LIVE_VOICE_SILENCE_MS within 400 to 1200 ms',()=>{
 const before=process.env.LIVE_VOICE_SILENCE_MS;
 try{delete process.env.LIVE_VOICE_SILENCE_MS;assert.equal((liveTurnDetection('speakerphone') as any).silence_duration_ms,650);
  process.env.LIVE_VOICE_SILENCE_MS='500';assert.equal((liveTurnDetection('speakerphone') as any).silence_duration_ms,500);
  process.env.LIVE_VOICE_SILENCE_MS='100';assert.equal((liveTurnDetection('speakerphone') as any).silence_duration_ms,650,'Out of range: the default');
  assert.equal(liveTurnDetection('wired_headset').type,'semantic_vad');}
 finally{if(before===undefined)delete process.env.LIVE_VOICE_SILENCE_MS;else process.env.LIVE_VOICE_SILENCE_MS=before;}
});

// Auditor S1 (v0.24): a cued holding clip is counted as heard only when the browser reports it started.
const until=async(check:()=>boolean,ms=2000)=>{const end=Date.now()+ms;while(!check()){if(Date.now()>end)throw new Error('timed out');await pause(10);}};
test('S1: a cued clip is kept as cued; heard only when the browser reports it started, once, and both are in the turn trace',async()=>{
 const saved:any[]=[];const c=localBrain({saveAgent:async(r:any)=>{saved.push(r);return {};}});
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 assert.equal(c.brain.stats().holding_cued_samples.length,1);assert.equal(c.brain.stats().holding_samples.length,0,'Not heard yet');
 await pause(30);c.brain.localHoldingStarted();c.brain.localHoldingStarted();
 const heard=c.brain.stats().holding_samples;assert.equal(heard.length,1,'Counted once');
 assert.ok(heard[0]>=c.brain.stats().holding_cued_samples[0]+25,'Heard is the start report, later than the cue');
 await c.brain.handle({type:'input_audio_buffer.committed'});
 await c.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'Do you have size 12?'});
 await c.brain.handle({type:'output_audio_buffer.started',response_id:'r1'});
 await c.brain.handle({type:'response.output_audio_transcript.delta',response_id:'r1',delta:'Yes, we do.'});
 await c.brain.handle({type:'response.done',response:{id:'r1',status:'completed',output:[{type:'message',content:[{type:'output_audio',transcript:'Yes, we do.'}]}]}});
 await until(()=>saved.length>0);
 assert.equal(saved[0].timings.holding_cued_ms,c.brain.stats().holding_cued_samples[0]);assert.equal(saved[0].timings.holding_heard_ms,heard[0]);
 assert.equal(c.brain.stats().holding_samples.length,1,'Live\'s audio is not counted as the holding line as well');
 // A report for no cue, or after the call has moved on to the next turn, counts nothing.
 const idle=localBrain();idle.brain.localHoldingStarted();assert.equal(idle.brain.stats().holding_samples.length,0);
 const next=localBrain();await next.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 next.set({ready:false});await next.brain.handle({type:'input_audio_buffer.speech_started'});await next.brain.handle({type:'input_audio_buffer.speech_stopped'});
 next.brain.localHoldingStarted();assert.equal(next.brain.stats().holding_samples.length,0,'The next turn has no cued clip');
});

test('S1: the clip report reaching the server after the answer\'s audio still records the earlier time; never two samples',async()=>{
 const c=localBrain();await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 // Live's audio arrives first (no response id: it must not be taken for the clip), then the late clip report.
 await c.brain.handle({type:'output_audio_buffer.started'});
 assert.equal(c.brain.stats().holding_samples.length,0,'Live\'s audio is never counted as the browser\'s clip');
 c.brain.localHoldingStarted();assert.equal(c.brain.stats().holding_samples.length,1);
});

test('S1: a clip that fails before it started is never counted; Live says the line and that is what is heard',async()=>{
 const c=localBrain();await c.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 // An earlier heard sample from another call path must not be removed by this failure.
 c.set({ready:false});c.brain.localHoldingFailed();
 assert.equal(c.brain.stats().holding_samples.length,0,'Nothing heard yet, nothing taken back');
 assert.equal(c.modelHolds().length,1,'Live says the line');
 await c.brain.handle({type:'output_audio_buffer.started'});
 assert.equal(c.brain.stats().holding_samples.length,1,'Live\'s holding line is the first thing heard');
 c.brain.localHoldingStarted();assert.equal(c.brain.stats().holding_samples.length,1,'A stale clip report after the failure counts nothing');
 // Failing after it started (it broke off): the heard sample is taken back and Live says the line instead.
 const d=localBrain();await d.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);d.brain.localHoldingStarted();
 assert.equal(d.brain.stats().holding_samples.length,1);d.set({ready:false});d.brain.localHoldingFailed();
 assert.equal(d.brain.stats().holding_samples.length,0);assert.equal(d.modelHolds().length,1);
 // Two turns: the second turn's failure leaves the first turn's heard sample alone.
 const e=localBrain();await e.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);e.brain.localHoldingStarted();
 await e.brain.handle({type:'input_audio_buffer.speech_started'});await e.brain.handle({type:'input_audio_buffer.speech_stopped'});await pause(40);
 e.set({ready:false});e.brain.localHoldingFailed();assert.equal(e.brain.stats().holding_samples.length,1,'The first turn stays counted');
});

// Build 6.1 (2026.12.16v0.16): Conversation behaviour per workspace (shared/voice-conversation-settings.ts,
// functions/manageVoiceConversation). Synthetic workspaces only.
import {readVoiceConversation,validateVoiceConversation,voiceToolAllowed,functionsOffInstructions,SettingsError,VOICE_CONVERSATION_FIELD} from '../../server/shared/voice-conversation-settings.ts';
import fsSync from 'node:fs';
import pathMod from 'node:path';
import {pathToFileURL as toUrl} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';

test('conversation behaviour: unset keeps today\'s tuned session exactly; set values reach the next session',()=>{
 delete process.env.LIVE_VOICE_SILENCE_MS;
 const before=(device:string)=>liveVoiceSession({instructions:'i',voice:'marin',deviceClassName:device});
 for(const device of ['speakerphone','desktop','mobile','','wired_headset','bluetooth_headset'])
  assert.deepEqual(liveVoiceSession({instructions:'i',voice:'marin',deviceClassName:device,conversation:readVoiceConversation({id:'w'})}),before(device),'nothing stored: unchanged for '+device);
 assert.deepEqual(liveTurnDetection('speakerphone',{}),{type:'server_vad',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,create_response:true,interrupt_response:true});
 assert.deepEqual(liveTurnDetection('wired_headset',{}),{type:'semantic_vad',eagerness:'high',create_response:true,interrupt_response:true});
 // A malformed stored value never stops a call: it falls back to the recommended value.
 assert.deepEqual(readVoiceConversation({[VOICE_CONVERSATION_FIELD]:{mode:'push_to_talk',threshold:7,silence_duration_ms:'x',functions_off:['search_knowledge','nope']}}),{});
 const ws={[VOICE_CONVERSATION_FIELD]:{threshold:0.75,prefix_padding_ms:400,silence_duration_ms:900,idle_timeout_ms:12000,eagerness:'low'}};
 const loud:any=liveVoiceSession({instructions:'i',voice:'marin',deviceClassName:'speakerphone',conversation:readVoiceConversation(ws)}).audio.input.turn_detection;
 assert.deepEqual(loud,{type:'server_vad',threshold:0.75,prefix_padding_ms:400,silence_duration_ms:900,create_response:true,interrupt_response:true,idle_timeout_ms:12000});
 assert.deepEqual(liveTurnDetection('wired_headset',readVoiceConversation(ws)),{type:'semantic_vad',eagerness:'low',create_response:true,interrupt_response:true},'headsets keep meaning based detection, with the owner\'s eagerness');
 assert.equal((liveTurnDetection('wired_headset',readVoiceConversation({[VOICE_CONVERSATION_FIELD]:{mode:'server_vad',idle_timeout_ms:8000}})) as any).idle_timeout_ms,8000,'forced server VAD on every device');
 assert.equal(liveTurnDetection('speakerphone',readVoiceConversation({[VOICE_CONVERSATION_FIELD]:{mode:'semantic_vad'}})).type,'semantic_vad');
 // Functions switched off are not offered; looking up knowledge cannot be switched off.
 const off=readVoiceConversation({[VOICE_CONVERSATION_FIELD]:{functions_off:['booking_options','detent_actions','shop']}});
 const tools=liveVoiceSession({instructions:'i',voice:'marin',deviceClassName:'',conversation:off,toolDefinitions:[{type:'function',name:'detent_action_x_1'},{type:'function',name:'show_pages'},{type:'function',name:'basket_add'}]}).tools.map((t:any)=>t.name);
 assert.deepEqual(tools,['search_knowledge','conversation_guidance','record_details','show_pages']);
 assert.equal(voiceToolAllowed('booking_options',off),false,'the server refuses it too (live-voice.ts voiceTools)');
 assert.equal(voiceToolAllowed('search_knowledge',off),true);
});

test('conversation behaviour validation: ranges, unknown keys, MCP refused, only changed values stored',()=>{
 const v=(raw:any)=>validateVoiceConversation(raw,{silenceDefault:650});
 assert.deepEqual(v({mode:'recommended',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,eagerness:'high',idle_timeout_ms:null,functions_off:[]}),{},'the recommended values store nothing');
 assert.deepEqual(v({silence_duration_ms:800,idle_timeout_ms:10000}),{silence_duration_ms:800,idle_timeout_ms:10000});
 for(const [raw,message] of [[{threshold:0.1},/Threshold must be between 0.3 and 0.9/],[{threshold:'abc'},/Threshold/],[{prefix_padding_ms:5000},/Prefix padding/],[{silence_duration_ms:100},/Silence duration must be between 300 and 1500 ms/],
  [{idle_timeout_ms:2000},/Idle timeout must be between 5 and 30 seconds/],[{mode:'off'},/turn detection type/],[{eagerness:'max'},/eagerness/],[{functions_off:['search_knowledge']},/always on/],
  [{functions_off:['make_payment']},/Unknown function/],[{voice:'marin'},/Unsupported/],[{mcp_servers:[{url:'https://x.example'}]},/MCP servers are coming soon/]] as any[])
  assert.throws(()=>v(raw),(e:any)=>e instanceof SettingsError&&message.test(e.message),JSON.stringify(raw));
});

async function conversationFixture(workspace:any){
 const f=memoryService({Workspace:[{id:'W1',owner_email:'owner@example.invalid',admin_emails:['admin@example.invalid'],member_emails:['agent@example.invalid'],...workspace}]});
 const file='server/functions/manageVoiceConversation/entry.ts',deps:any={},audits:any[]=[];let user:any=null,auditFails=false;
 for(const match of fsSync.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>user};
  else if(ref.endsWith('/shared/staff-audit.ts'))deps[ref]={recordStaffAudit:async(_s:any,input:any)=>{if(auditFails)throw Error('audit store down');audits.push(input);}};
  else deps[ref]=await import(toUrl(pathMod.resolve(pathMod.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(as:any,body:any)=>{user=as;const r=await handler(new Request('https://engage.example/api/test',{method:'POST',body:JSON.stringify({workspaceId:'W1',...body})}));const text=await r.text();return {status:r.status,data:JSON.parse(text),text};};
 return {...f,call,audits,failAudit:(v:boolean)=>{auditFails=v;}};
}
const OWNER={role:'user',email:'owner@example.invalid'},ADMIN={role:'user',email:'ADMIN@example.invalid'},AGENT={role:'user',email:'agent@example.invalid'},STAFF={role:'admin',email:'staff@detent.invalid'};

test('conversation behaviour API: owner and admins change it, other users read only, reset restores the recommended settings',async()=>{
 delete process.env.LIVE_VOICE_SILENCE_MS;
 const f=await conversationFixture({});
 const first=await f.call(OWNER,{action:'get'});
 assert.equal(first.status,200);assert.equal(first.data.canEdit,true);assert.equal(first.data.customised,false);
 assert.deepEqual(first.data.settings,{mode:'recommended',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,eagerness:'high',idle_timeout_ms:null,functions_off:[]},'defaults are today\'s values');
 assert.ok(first.data.functions.find((x:any)=>x.key==='search_knowledge').locked);
 const read=await f.call(AGENT,{action:'get'});assert.equal(read.status,200);assert.equal(read.data.canEdit,false,'an agent user sees the settings read-only');
 const refused=await f.call(AGENT,{action:'save',settings:{silence_duration_ms:900}});assert.equal(refused.status,403);
 assert.equal((await f.call(AGENT,{action:'reset'})).status,403);
 assert.equal((await f.call({role:'user',email:'stranger@example.invalid'},{action:'get'})).status,403);
 assert.equal(f.tables.Workspace[0][VOICE_CONVERSATION_FIELD],undefined,'nothing written by a refused call');
 const bad=await f.call(OWNER,{action:'save',settings:{silence_duration_ms:50}});assert.equal(bad.status,400);assert.match(bad.data.error,/Silence duration/);
 const saved=await f.call(ADMIN,{action:'save',settings:{...first.data.settings,silence_duration_ms:900,idle_timeout_ms:15000,functions_off:['shop']}});
 assert.equal(saved.status,200,saved.text);assert.equal(saved.data.customised,true);
 assert.deepEqual(f.tables.Workspace[0][VOICE_CONVERSATION_FIELD],{silence_duration_ms:900,idle_timeout_ms:15000,functions_off:['shop']},'only the changes are stored');
 const reset=await f.call(OWNER,{action:'reset'});assert.equal(reset.status,200);
 assert.equal(f.tables.Workspace[0][VOICE_CONVERSATION_FIELD],null);assert.equal(reset.data.settings.silence_duration_ms,650);
 assert.deepEqual(liveTurnDetection('speakerphone',readVoiceConversation(f.tables.Workspace[0])),liveTurnDetection('speakerphone'),'after reset the session is the default one');
});

test('MCP servers: off until Detent staff allow them (audited), owners cannot add one even by direct API call, nothing secret is ever returned',async()=>{
 const f=await conversationFixture({});
 const got=await f.call(OWNER,{action:'get'});
 assert.equal(got.data.mcp.allowed,false);assert.equal(got.data.mcp.message,'Not available yet. Connecting your own MCP servers is coming soon.');
 for(const action of ['add_mcp_server','save_mcp_server'])
  {const r=await f.call(OWNER,{action,server:{label:'CRM',url:'https://mcp.example.com',authorization:'Bearer synthetic-secret-1'}});assert.equal(r.status,403,action);assert.equal(r.data.mcpGate,false);}
 const viaSave=await f.call(OWNER,{action:'save',settings:{mcp_servers:[{url:'https://169.254.169.254/'}]}});assert.equal(viaSave.status,403,'not through save either');
 const ownerGate=await f.call(OWNER,{action:'set_mcp_gate',allowed:true});assert.equal(ownerGate.status,403,'only staff switch the gate');
 assert.equal(f.tables.Workspace[0].mcp_servers_allowed,undefined);assert.equal(f.audits.length,0);
 const on=await f.call(STAFF,{action:'set_mcp_gate',allowed:true,reason:'Pilot'});
 assert.equal(on.status,200);assert.equal(on.data.mcp.allowed,true);assert.equal(f.tables.Workspace[0].mcp_servers_allowed,true);
 assert.deepEqual(f.audits.map(a=>[a.action,a.actor,a.before.allowed,a.after.allowed]),[['voice.mcp_servers_allowed','staff@detent.invalid',false,true]]);
 // Gate on: still Coming soon. Nothing is stored and no MCP address or secret reaches a voice session.
 const add=await f.call(OWNER,{action:'add_mcp_server',server:{label:'CRM',url:'https://mcp.example.com',authorization:'Bearer synthetic-secret-1'}});
 assert.equal(add.status,409);assert.equal(add.data.comingSoon,true);
 const all=JSON.stringify(f.tables)+add.text+(await f.call(OWNER,{action:'get'})).text;
 assert.doesNotMatch(all,/synthetic-secret-1|mcp\.example\.com/);
 assert.ok(!liveVoiceSession({instructions:'i',voice:'marin',deviceClassName:'',conversation:readVoiceConversation(f.tables.Workspace[0])}).tools.some((t:any)=>t.type!=='function'),'no MCP tool in a session');
});

test('v0.16.1 audit: the MCP switch never changes without its audit record; switched-off functions are named in the instructions; idle timeout is off by default',async()=>{
 const f=await conversationFixture({});
 f.failAudit(true);
 const r=await f.call(STAFF,{action:'set_mcp_gate',allowed:true});
 assert.equal(r.status,503);assert.equal(f.tables.Workspace[0].mcp_servers_allowed,undefined,'the switch stays off when the audit cannot be written');
 f.failAudit(false);
 assert.equal((await f.call(STAFF,{action:'set_mcp_gate',allowed:true})).status,200);assert.equal(f.tables.Workspace[0].mcp_servers_allowed,true);assert.equal(f.audits.length,1);
 assert.equal(functionsOffInstructions({}),'','nothing added to the instructions by default');
 const note=functionsOffInstructions({functions_off:['booking_options','conversation_guidance']});
 assert.match(note,/overrides every instruction to call booking_options/);assert.match(note,/booking is not available in this voice call/);assert.match(note,/Do not call it/);
 const got=await f.call(OWNER,{action:'get'});
 assert.ok(got.data.functions.find((x:any)=>x.key==='booking_options').warning&&got.data.functions.find((x:any)=>x.key==='conversation_guidance').warning,'both switches carry a warning');
 // Idle timeout is off by default, so the pacing and holding lines (tuned without it) are unchanged for every device.
 for(const device of ['speakerphone','desktop','mobile','','wired_headset'])assert.equal('idle_timeout_ms' in (liveTurnDetection(device,readVoiceConversation({id:'w'})) as any),false,device);
});

// Build 6.1 sequencing (16/12/2026): an instant reply played from clips is still being heard after Live's own (cancelled)
// audio is cleared, so the call stays 'speaking' until the browser says it has ended. Anything that waits for the call to
// be free (a next-step message, a notice) then follows the instant reply instead of starting over it.
test('6.1 sequencing: the call stays speaking while an instant reply plays from clips, until the browser reports it ended',async()=>{
 const c=localBrain();
 await c.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await c.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 assert.equal(c.states.at(-1),'speaking');
 // Live's own reply is cancelled and cleared: the provider reports its buffer cleared and stopped.
 await c.brain.handle({type:'output_audio_buffer.cleared'});await c.brain.handle({type:'output_audio_buffer.stopped'});
 assert.equal(c.states.at(-1),'speaking','Still speaking: the instant reply is still playing in the browser');
 c.brain.localInstantDone();
 assert.equal(c.states.at(-1),'listening','Free once the instant reply has ended');
 await c.brain.handle({type:'output_audio_buffer.cleared'});assert.equal(c.states.at(-1),'listening');
 // The visitor talking over it ends it at once; a cut reply does too.
 const spoke=localBrain();
 await spoke.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await spoke.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 await spoke.brain.handle({type:'input_audio_buffer.speech_started'});await spoke.brain.handle({type:'output_audio_buffer.cleared'});
 assert.equal(spoke.states.at(-1),'listening');
 const cut=localBrain();
 await cut.brain.handle({type:'input_audio_buffer.speech_stopped'});
 await cut.brain.handle({type:'conversation.item.input_audio_transcription.completed',transcript:'What are your hours?'});
 cut.brain.localInstantCut();await cut.brain.handle({type:'output_audio_buffer.cleared'});
 assert.equal(cut.states.at(-1),'listening');
 // No holding line is cued once the instant reply has started.
 assert.deepEqual(c.cues.filter(cue=>cue!=='stop'),[]);
});

// Build 6.1 sequencing (product owner's timing rules, 16/12/2026): a holding line only when the answer has not begun by
// the 2 s mark from the visitor's end of speech, then the next line of the rotation in turn (no repeats, never two at
// once) until the answer starts, when they stop. With the default timings: the end-of-speech event comes 650 ms after
// the visitor stops, and the cue goes 500 ms before the mark so the clip is heard by 2 s (v0.8.1: was 250 ms, which
// missed the mark on about a quarter of slow turns).
test('6.1 sequencing: the 2 s hold trigger, the rotation with no repeats, and a clean stop when the answer starts',async()=>{
 const {voiceHoldAfterMs,voiceModelHoldAfterMs,HOLD_START_MS}=await import('../../server/shared/holding-lines.mjs');
 const {HOLDING_AFTER_MS,LOCAL_HOLDING_AFTER_MS,LIVE_SPEAKER_SILENCE_MS}=await import('../../server/runtime/live-brain-voice.ts');
 assert.equal(HOLD_START_MS,2000);assert.equal(LOCAL_HOLDING_AFTER_MS,voiceHoldAfterMs(LIVE_SPEAKER_SILENCE_MS));
 assert.equal(HOLDING_AFTER_MS,voiceModelHoldAfterMs(LIVE_SPEAKER_SILENCE_MS));assert.equal(HOLDING_AFTER_MS,550,'A model-spoken line is cued earlier, for the model\'s time to first audio');
 assert.equal(LIVE_SPEAKER_SILENCE_MS+LOCAL_HOLDING_AFTER_MS+500,2000,'Cued 500 ms before the 2 s mark, so the line is heard by it (v0.8.1: cue to audio is 350 to 400 ms)');
 const lines=['One moment while I check.','Just checking that now.','Bear with me a moment.'];let next=0;
 const cues:{line:string,at:number}[]=[];const t0={at:0};
 const localHolding={ready:()=>true,play:(line:string)=>{cues.push({line,at:Date.now()-t0.at});return true;},stop:()=>{cues.push({line:'stop',at:Date.now()-t0.at});}};
 const brain:any=createLiveVoiceBrain({send:()=>{},tools:async()=>({}),saveVisitor:async()=>({id:'m1'}),saveAgent:async()=>({}),onTurn:()=>{},holdingLine:()=>lines[next++%lines.length],localHolding});
 t0.at=Date.now();await brain.handle({type:'input_audio_buffer.speech_stopped'});
 // A lookup starting early does not bring the line forward any more.
 await brain.handle({type:'response.output_item.added',response_id:'r1',item:{type:'function_call',name:'search_knowledge'}});
 await pause(LOCAL_HOLDING_AFTER_MS-150);assert.deepEqual(cues,[],'Nothing before the 2 s mark');
 await pause(250);assert.equal(cues.length,1,'The first line at the 2 s mark');
 assert.ok(cues[0].at>=LOCAL_HOLDING_AFTER_MS-5&&cues[0].at<LOCAL_HOLDING_AFTER_MS+150,'Cued at '+cues[0].at+' ms after the end-of-speech event');
 await pause(3100);assert.equal(cues.length,2,'The next line of the rotation follows');
 assert.notEqual(cues[1].line,cues[0].line,'Never the same line twice');
 // Live's answer starts: the rotation stops at once and no further line is cued.
 await brain.handle({type:'response.output_audio_transcript.delta',response_id:'r2',delta:'Yes'});
 await pause(3200);assert.deepEqual(cues.slice(2).filter(c=>c.line!=='stop'),[],'No hold statement once the answer has started');
});

// Build 6.1.1: phones. Paul (16/12/2026): on a phone a tap, a scroll or background noise stopped the answer and could
// start a reply; tablets and computers work as expected and must not change.
import {isPhoneDevice,createSpeechConfirmGate,confirmedSpeech,realWords as phoneRealWords,speechDuration,PHONE_TURN} from '../../server/shared/phone-voice.ts';
import {liveConfirmsSpeech} from '../../server/runtime/live-brain-voice.ts';
// The 6.1 sessions, key for key (from 7e4e74b): computers, tablets, the built-in phone class without a form factor and
// headsets keep exactly these.
const SESSION_61_LOUD={type:'server_vad',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,create_response:true,interrupt_response:true};
const SESSION_61_HEADSET={type:'semantic_vad',eagerness:'high',create_response:true,interrupt_response:true};

test('6.1.1 phone profile: only a phone on its own speaker is chosen; tablets, computers, headsets and older widgets are not',()=>{
 assert.equal(isPhoneDevice({form:'mobile',output:'speaker',class:'mobile',formFactor:'phone'}),true,'iPhone or Android phone on its speaker');
 assert.equal(isPhoneDevice({form:'mobile',output:'speaker',class:'speakerphone',formFactor:'tablet'}),false,'iPad on its speaker');
 assert.equal(isPhoneDevice({form:'mobile',output:'speaker',class:'mobile',formFactor:'tablet'}),false,'Android tablet');
 assert.equal(isPhoneDevice({form:'desktop',output:'unknown',class:'desktop',formFactor:'desktop'}),false,'computer');
 assert.equal(isPhoneDevice({form:'mobile',output:'headset',class:'bluetooth_headset',formFactor:'phone'}),false,'phone with AirPods');
 assert.equal(isPhoneDevice({form:'mobile',output:'headset',class:'wired_headset',formFactor:'phone'}),false,'phone with wired earphones');
 assert.equal(isPhoneDevice({form:'mobile',output:'speaker',class:'mobile'}),false,'an older widget without a form factor is unchanged');
 assert.equal(isPhoneDevice(null),false);assert.equal(isPhoneDevice('phone'),false);
});

test('6.1.1 session config per device: computer, tablet and headset byte for byte as 6.1; a phone gets the phone profile',()=>{
 delete process.env.LIVE_VOICE_SILENCE_MS;
 const session=(deviceClassName:string,phone=false)=>liveVoiceSession({instructions:'i',voice:'marin',deviceClassName,...(phone?{phone:true}:{})});
 for(const device of ['desktop','default','','speakerphone','mobile']){
  assert.deepEqual(session(device).audio.input.turn_detection,SESSION_61_LOUD,'unchanged for '+(device||'unknown'));
  assert.equal(JSON.stringify(session(device)),JSON.stringify(liveVoiceSession({instructions:'i',voice:'marin',deviceClassName:device})),'no phone option: identical');
  assert.equal(session(device).audio.input.noise_reduction.type,'far_field');}
 for(const device of ['wired_headset','bluetooth_headset']){assert.deepEqual(session(device).audio.input.turn_detection,SESSION_61_HEADSET);assert.equal(session(device).audio.input.noise_reduction.type,'near_field');}
 const phone:any=session('mobile',true);
 assert.deepEqual(phone.audio.input.turn_detection,{type:'server_vad',threshold:0.8,prefix_padding_ms:400,silence_duration_ms:650,create_response:false,interrupt_response:false});
 assert.equal(phone.audio.input.noise_reduction.type,'far_field');assert.equal(liveConfirmsSpeech(phone.audio.input.turn_detection),true);
 assert.equal(liveConfirmsSpeech(session('desktop').audio.input.turn_detection),false);assert.equal(liveConfirmsSpeech(SESSION_61_HEADSET),false);
 // Everything else in the phone session is the same as the 6.1 one.
 const rest=(s:any)=>JSON.stringify({...s,audio:{...s.audio,input:{...s.audio.input,turn_detection:null}}});
 assert.equal(rest(phone),rest(session('mobile')));
 assert.deepEqual(PHONE_TURN,{threshold:0.8,prefix_padding_ms:400});
});

test('6.1.1 owner settings still win on a phone: values the owner set apply; a mode the owner chose applies as on every device',()=>{
 delete process.env.LIVE_VOICE_SILENCE_MS;
 const set={[VOICE_CONVERSATION_FIELD]:{threshold:0.7,silence_duration_ms:900,idle_timeout_ms:12000}};
 assert.deepEqual(liveTurnDetection('mobile',readVoiceConversation(set),{phone:true}),{type:'server_vad',threshold:0.7,prefix_padding_ms:400,silence_duration_ms:900,create_response:false,interrupt_response:false,idle_timeout_ms:12000});
 const chosen={[VOICE_CONVERSATION_FIELD]:{mode:'server_vad',threshold:0.65}};
 assert.deepEqual(liveTurnDetection('mobile',readVoiceConversation(chosen),{phone:true}),liveTurnDetection('mobile',readVoiceConversation(chosen)),'server VAD chosen by the owner: as before');
 assert.equal(liveConfirmsSpeech(liveTurnDetection('mobile',readVoiceConversation(chosen),{phone:true})),false,'no confirm gate under an owner-chosen mode');
 const semantic={[VOICE_CONVERSATION_FIELD]:{mode:'semantic_vad'}};
 assert.deepEqual(liveTurnDetection('mobile',readVoiceConversation(semantic),{phone:true}),{type:'semantic_vad',eagerness:'high',create_response:true,interrupt_response:true});
});

test('6.1.1 what counts as speech: real words and at least 300 ms, or one short answer word',()=>{
 for(const noise of ['','.','...','[tapping]','(coughs)','*click*','Mm.','Hmm','mm-hm','Uh','Ah!','um, uh'])assert.equal(phoneRealWords(noise),false,JSON.stringify(noise));
 for(const words of ['Do you have the Aurora in a 14?','yes','No.','Thank you.'])assert.equal(phoneRealWords(words),true,words);
 assert.equal(confirmedSpeech('Do you have it in ivory?',900),true);
 assert.equal(confirmedSpeech('Thank you.',120),false,'a hallucinated "thank you" on a tap is too short');
 assert.equal(confirmedSpeech('Yes.',200),true,'a short answer word');assert.equal(confirmedSpeech('Stop',150),true);
 assert.equal(confirmedSpeech('Hmm.',800),false,'a filler is never a turn');
 assert.equal(confirmedSpeech('Sure thing',299),false);assert.equal(confirmedSpeech('Sure thing',300),true);
 assert.equal(speechDuration({audioStart:1000,audioEnd:2350},{prefixMs:400,silenceMs:650}),300,'padding and silence taken off');
 assert.equal(speechDuration({startedAt:0,stoppedAt:700},{prefixMs:400,silenceMs:650}),50);
 assert.equal(speechDuration({},{prefixMs:400,silenceMs:650}),null);
});

function phoneGate(){
 const delivered:any[]=[],sent:any[]=[],decisions:any[]=[];
 const gate=createSpeechConfirmGate({deliver:e=>delivered.push(e),send:e=>sent.push(e),prefixMs:400,silenceMs:650,now:()=>5000,onDecision:d=>decisions.push(d)});
 const segment=(item:string,start:number,end:number)=>{gate.handle({type:'input_audio_buffer.speech_started',item_id:item,audio_start_ms:start});gate.handle({type:'input_audio_buffer.speech_stopped',item_id:item,audio_end_ms:end});gate.handle({type:'input_audio_buffer.committed',item_id:item});};
 return {gate,delivered,sent,decisions,segment,types:()=>delivered.map(e=>e.type)};
}
test('6.1.1 confirm gate: a tap, a scroll or a cough is dropped with no reply and no interruption, even mid-answer',()=>{
 const g=phoneGate();
 g.gate.handle({type:'response.created',response:{id:'r1'}});g.gate.handle({type:'output_audio_buffer.started',response_id:'r1'});
 g.segment('tap',10000,11100);// 50 ms of "speech"
 assert.deepEqual(g.types(),['response.created','output_audio_buffer.started'],'nothing about the tap reaches the brain yet');
 g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'tap',transcript:''});
 g.segment('cough',20000,21300);g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'cough',transcript:'(coughs)'});
 g.segment('short',30000,31150);g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'short',transcript:'Thank you.'});
 g.segment('lost',40000,41300);g.gate.handle({type:'conversation.item.input_audio_transcription.failed',item_id:'lost'});
 assert.deepEqual(g.types(),['response.created','output_audio_buffer.started'],'the brain never hears of them: no holding line, no new turn');
 assert.deepEqual(g.sent,[{type:'conversation.item.delete',item_id:'tap'},{type:'conversation.item.delete',item_id:'cough'},{type:'conversation.item.delete',item_id:'short'},{type:'conversation.item.delete',item_id:'lost'}],'no cancel, no clear, no reply; the noise is removed from the conversation');
 assert.deepEqual(g.decisions.map(d=>[d.outcome,d.reason]),[['dropped','no_words'],['dropped','no_words'],['dropped','too_short'],['dropped','transcription_failed']]);
 assert.equal(g.gate.pending,0);
});
test('6.1.1 confirm gate: real words get a reply; talking over the answer stops it first; the end of speech keeps its real time',()=>{
 const g=phoneGate();
 g.segment('q1',1000,3400);
 g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'q1',transcript:'Do you have the Aurora in a 14?'});
 assert.deepEqual(g.sent,[{type:'response.create'}],'not speaking: a reply is asked for, nothing is stopped');
 assert.deepEqual(g.types(),['input_audio_buffer.speech_started','input_audio_buffer.speech_stopped','input_audio_buffer.committed','conversation.item.input_audio_transcription.completed']);
 assert.equal(g.delivered[1].engage_stopped_at,5000,'the time the speech really stopped');
 g.gate.handle({type:'response.created',response:{id:'r2'}});g.gate.handle({type:'output_audio_buffer.started',response_id:'r2'});
 g.segment('q2',9000,10600);g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'q2',transcript:'Sorry, what about a 16?'});
 assert.deepEqual(g.sent.slice(1),[{type:'response.cancel'},{type:'output_audio_buffer.clear'},{type:'response.create'}],'barge-in: the answer is stopped, then the reply asked for');
 assert.deepEqual(g.decisions.map(d=>d.outcome),['reply','barge_in']);
 // A holding line (out of band) is not a reply in progress: the brain stops it itself.
 const h=phoneGate();h.gate.handle({type:'response.created',response:{id:'h',metadata:{engage:'forced',kind:'holding'}}});
 h.segment('q',1000,2500);h.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'q',transcript:'Hello there'});
 assert.deepEqual(h.sent,[{type:'response.create'}]);
});
test('6.1.1 confirm gate: voice confirmed by the phone stops the answer before the transcript; a reply follows',()=>{
 const g=phoneGate();
 g.gate.handle({type:'response.created',response:{id:'r1'}});g.gate.handle({type:'output_audio_buffer.started',response_id:'r1'});
 g.gate.handle({type:'input_audio_buffer.speech_started',item_id:'q',audio_start_ms:1000});
 assert.equal(g.gate.confirmVoice(),true);assert.equal(g.gate.confirmVoice(),false,'once');
 assert.deepEqual(g.sent,[{type:'response.cancel'},{type:'output_audio_buffer.clear'}],'stopped at once');
 assert.equal(g.types().at(-1),'input_audio_buffer.speech_started','the brain now knows the visitor is speaking');
 g.gate.handle({type:'output_audio_buffer.cleared'});
 g.gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'q',audio_end_ms:3000});
 assert.equal(g.types().includes('input_audio_buffer.speech_stopped'),false,'v0.101: the end of speech still waits for the decision');
 g.gate.handle({type:'input_audio_buffer.committed',item_id:'q'});
 g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'q',transcript:''});
 assert.deepEqual(g.sent.slice(2),[{type:'response.create'}],'the answer was stopped by 1600 ms of voice, so the call does not fall silent even when no words came');
 assert.deepEqual(g.types().slice(-3),['input_audio_buffer.speech_stopped','input_audio_buffer.committed','conversation.item.input_audio_transcription.completed']);
 // Without a stopped answer, voice that turns out to have no words is dropped.
 const n=phoneGate();n.gate.handle({type:'input_audio_buffer.speech_started',item_id:'x',audio_start_ms:0});n.gate.confirmVoice();
 n.gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'x',audio_end_ms:1200});
 n.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'x',transcript:'Mm.'});
 assert.deepEqual(n.sent,[{type:'conversation.item.delete',item_id:'x'}]);assert.deepEqual(n.types(),['input_audio_buffer.speech_started']);
});
test('6.1.1 the brain behind the gate: a forced instant reply still replaces Live\'s own; the holding wait runs from the real end of speech',async()=>{
 let clock=10000;const sent:any[]=[];
 const brain=createLiveVoiceBrain({send:e=>sent.push(e),now:()=>clock,tools:async()=>({}),saveVisitor:async()=>({id:'m'}),saveAgent:async()=>({}),onTurn:()=>{},
  instant:(text:string)=>/opening hours/i.test(text)?{answer:'We open at nine.',said:'We open at nine.'}:null,holdingLine:()=>'One moment.',holdingMs:1000});
 const gate=createSpeechConfirmGate({deliver:e=>{void brain.handle(e);},send:e=>sent.push(e),prefixMs:400,silenceMs:650,now:()=>clock});
 gate.handle({type:'input_audio_buffer.speech_started',item_id:'a',audio_start_ms:0});
 gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'a',audio_end_ms:2000});gate.handle({type:'input_audio_buffer.committed',item_id:'a'});
 clock=10600;// the transcript arrives 600 ms after the end of speech
 gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'a',transcript:'What are your opening hours?'});
 await new Promise(r=>setTimeout(r,20));
 const order=sent.map(e=>e.type+(e.response?.metadata?.kind?':'+e.response.metadata.kind:''));
 assert.deepEqual(order,['response.create','response.cancel','output_audio_buffer.clear','response.create:instant'],'Live\'s reply is asked for, then replaced by the approved words, as with the voice service\'s own reply');
 // A plain question: the holding line is cued 1000 ms after the real end of speech, not after the transcript.
 sent.length=0;clock=20000;
 gate.handle({type:'input_audio_buffer.speech_started',item_id:'b',audio_start_ms:0});gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'b',audio_end_ms:2000});
 clock=20700;gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'b',transcript:'Tell me about the Aurora gown please'});
 await new Promise(r=>setTimeout(r,200));assert.equal(sent.some(e=>e.response?.metadata?.kind==='holding'),false,'not yet: 300 ms of the wait are left');
 await new Promise(r=>setTimeout(r,250));assert.equal(sent.some(e=>e.response?.metadata?.kind==='holding'),true,'cued at the 1000 ms mark from the end of speech');
 brain.close();
});

test('6.1.1 v0.101 (audit): TV and room noise transcribed as "Thank you" or "you" does not barge in; a short wordless stop asks for nothing',()=>{
 for(const text of ['Thank you.','you','Thanks for watching!','Bye.','Thank you very much.'])assert.equal(confirmedSpeech(text,450),false,text);
 assert.equal(confirmedSpeech('Thank you.',900),true,'said for 800 ms or more it is the visitor');
 assert.equal(confirmedSpeech('Thank you.',450,{voiceConfirmed:true}),true,'or the phone heard voice');
 assert.equal(confirmedSpeech('Thank you.',null),false,'unknown length: noise');
 assert.equal(confirmedSpeech('Okay.',250),true,'a quick "okay" is a real answer');assert.equal(confirmedSpeech('Thank you, that is lovely',450),true);
 const g=phoneGate();
 g.gate.handle({type:'response.created',response:{id:'r1'}});g.gate.handle({type:'output_audio_buffer.started',response_id:'r1'});
 g.segment('tv',1000,2450);// 400 ms of sound
 g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'tv',transcript:'Thank you.'});
 assert.deepEqual(g.sent,[{type:'conversation.item.delete',item_id:'tv'}],'no cancel, no clear, no reply');
 // A stop by the phone's voice check that was short and wordless (a host-page scroll the iframe could not see).
 g.gate.handle({type:'input_audio_buffer.speech_started',item_id:'s',audio_start_ms:5000});g.gate.confirmVoice();
 g.gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'s',audio_end_ms:6500});// 450 ms
 g.gate.handle({type:'input_audio_buffer.committed',item_id:'s'});
 g.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'s',transcript:''});
 // v0.102 (re-audit MAJOR B): this test was changed because the required behaviour changed: the stopped answer is now
 // picked up again (not left silent); the noise itself is still removed and still gets no reply of its own.
 assert.deepEqual(g.sent.slice(1,4),[{type:'response.cancel'},{type:'output_audio_buffer.clear'},{type:'conversation.item.delete',item_id:'s'}],'no reply to the noise');
 assert.equal(g.sent[4]?.response?.metadata?.kind,'resume','the answer is picked up again');
 assert.equal(g.types().includes('input_audio_buffer.speech_stopped'),false,'no holding line is armed for it');
 // A transcript whose segment is no longer held still gets a reply when it has words.
 const e=phoneGate();e.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'gone',transcript:'Do you open on Sundays?'});
 assert.deepEqual(e.sent,[{type:'response.create'}]);assert.equal(e.types().at(-1),'conversation.item.input_audio_transcription.completed');
});

import {RESUME_AFTER_NOISE_INSTRUCTIONS,TRANSCRIPT_RELEASE_MS} from '../../server/shared/phone-voice.ts';
test('6.1.1 v0.102 (re-audit): a loud noise that stopped the answer resumes it; a lost transcript is released after 3 s',()=>{
 const timers=new Map<number,()=>void>();let seq=0;
 const make=()=>{const delivered:any[]=[],sent:any[]=[],decisions:any[]=[];
  const gate=createSpeechConfirmGate({deliver:e=>delivered.push(e),send:e=>sent.push(e),prefixMs:400,silenceMs:650,now:()=>5000,onDecision:d=>decisions.push(d),
   setTimer:(fn,ms)=>{assert.equal(ms,TRANSCRIPT_RELEASE_MS);const id=++seq;timers.set(id,fn);return id;},clearTimer:id=>timers.delete(id)});
  const answering=()=>{gate.handle({type:'response.created',response:{id:'r'+(++seq)}});gate.handle({type:'output_audio_buffer.started'});};
  const segment=(item:string,start:number,end:number)=>{gate.handle({type:'input_audio_buffer.speech_started',item_id:item,audio_start_ms:start});gate.confirmVoice();
   gate.handle({type:'input_audio_buffer.speech_stopped',item_id:item,audio_end_ms:end});gate.handle({type:'input_audio_buffer.committed',item_id:item});};
  return {gate,delivered,sent,decisions,answering,segment};};
 const resumeEvent={type:'response.create',response:{metadata:{kind:'resume'},instructions:RESUME_AFTER_NOISE_INSTRUCTIONS}};
 // A door bang: the phone's voice check stopped the answer, the transcript is empty and short. It resumes, never silence.
 const a=make();a.answering();a.segment('bang',1000,2400);// 350 ms
 assert.equal(timers.size,1,'a release timer is armed at the end of speech');
 a.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'bang',transcript:''});
 assert.equal(timers.size,0,'the transcript clears it');
 assert.deepEqual(a.sent,[{type:'response.cancel'},{type:'output_audio_buffer.clear'},{type:'conversation.item.delete',item_id:'bang'},resumeEvent]);
 assert.deepEqual(a.decisions.map(d=>d.outcome+'/'+d.reason),['resumed/noise']);
 assert.equal(a.delivered.some(e=>e.type==='input_audio_buffer.speech_stopped'),false,'no holding line is armed for the noise');
 // The transcript never arrives. Short and confirmed over the answer: resumed. Long enough: a reply. Neither: removed.
 const b=make();b.answering();b.segment('lost',1000,2400);[...timers.values()][0]();timers.clear();
 assert.deepEqual(b.sent.slice(2),[{type:'conversation.item.delete',item_id:'lost'},resumeEvent]);
 assert.equal(b.decisions[0].reason,'timeout');
 b.gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:'lost',transcript:'Hello there'});
 assert.equal(b.sent.length,4,'a transcript after the release is not answered twice');
 const c=make();c.gate.handle({type:'input_audio_buffer.speech_started',item_id:'long',audio_start_ms:0});
 c.gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'long',audio_end_ms:2050});[...timers.values()][0]();timers.clear();// 1000 ms
 assert.deepEqual(c.sent,[{type:'response.create'}]);assert.deepEqual(c.decisions.map(d=>d.outcome+'/'+d.reason),['reply/timeout']);
 assert.equal(c.delivered.at(-1).type,'input_audio_buffer.speech_stopped','the brain hears the turn end, then the reply');
 const d=make();d.gate.handle({type:'input_audio_buffer.speech_started',item_id:'tap',audio_start_ms:0});
 d.gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'tap',audio_end_ms:1250});[...timers.values()][0]();timers.clear();// 200 ms
 assert.deepEqual(d.sent,[{type:'conversation.item.delete',item_id:'tap'}]);assert.equal(d.decisions[0].outcome,'dropped');
 // Closing the call clears any armed timer.
 const e=make();e.gate.handle({type:'input_audio_buffer.speech_started',item_id:'x',audio_start_ms:0});e.gate.handle({type:'input_audio_buffer.speech_stopped',item_id:'x',audio_end_ms:2000});
 assert.equal(timers.size,1);e.gate.close();assert.equal(timers.size,0);assert.equal(e.gate.pending,0);
});

import {MAX_RESUMES} from '../../server/shared/phone-voice.ts';
test('6.1.1 v0.103 (re-audit D and E): the resume uses the caller\'s instructions at that moment; three noises in one answer give two resumes, then it plays through',()=>{
 let clock=0,instructions='SESSION v1';const sent:any[]=[];
 const gate=createSpeechConfirmGate({deliver:()=>{},send:e=>sent.push(e),prefixMs:400,silenceMs:650,now:()=>clock,setTimer:()=>0,clearTimer:()=>{},
  resumeInstructions:()=>instructions+'\n\n'+RESUME_AFTER_NOISE_INSTRUCTIONS});
 gate.handle({type:'response.created',response:{id:'a'}});gate.handle({type:'output_audio_buffer.started'});
 const noise=(id:string)=>{clock+=2000;gate.handle({type:'input_audio_buffer.speech_started',item_id:id,audio_start_ms:clock});const stopped=gate.confirmVoice();
  gate.handle({type:'input_audio_buffer.speech_stopped',item_id:id,audio_end_ms:clock+1400});gate.handle({type:'conversation.item.input_audio_transcription.completed',item_id:id,transcript:''});
  return stopped;};
 const resumes=()=>sent.filter(e=>e.response?.metadata?.kind==='resume'),cancels=()=>sent.filter(e=>e.type==='response.cancel').length;
 assert.equal(noise('n1'),true);assert.equal(resumes()[0].response.instructions,'SESSION v1\n\n'+RESUME_AFTER_NOISE_INSTRUCTIONS);
 instructions='SESSION v2';// a session.update since
 gate.handle({type:'response.created',response:{id:'b'}});gate.handle({type:'output_audio_buffer.started'});
 assert.equal(noise('n2'),true);assert.equal(resumes()[1].response.instructions,'SESSION v2\n\n'+RESUME_AFTER_NOISE_INSTRUCTIONS,'not a stale copy');
 assert.equal(MAX_RESUMES,2);assert.equal(gate.limited,true);
 gate.handle({type:'response.created',response:{id:'c'}});gate.handle({type:'output_audio_buffer.started'});
 assert.equal(noise('n3'),false,'the third noise does not stop the answer');
 assert.equal(cancels(),2,'no third cancel');assert.equal(resumes().length,2);
 assert.deepEqual(sent.at(-1),{type:'conversation.item.delete',item_id:'n3'},'the noise is still removed');
 // The answer plays to its end: the streak clears; after 20 s with no resume the voice check stops answers again.
 gate.handle({type:'response.done',response:{id:'c',status:'completed'}});gate.handle({type:'output_audio_buffer.stopped'});
 assert.equal(gate.limited,true,'still within 20 s of two resumes');clock+=20001;assert.equal(gate.limited,false);
 gate.handle({type:'response.created',response:{id:'d'}});gate.handle({type:'output_audio_buffer.started'});assert.equal(noise('n4'),true);
});
