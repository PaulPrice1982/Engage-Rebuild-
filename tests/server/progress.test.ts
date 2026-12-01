// CH07 coverage: truthful, deduplicated progress; renderer suppression once the answer is ready; recoverable
// audio warnings keep the voice connection.
import test from 'node:test';
import assert from 'node:assert/strict';
import {createProgressGate,OPERATIONS} from '../../server/shared/progress.ts';
import {createApplicationVoiceOutput} from '../../server/shared/eleven-voice-output.ts';
import {loadSource} from './helpers/load-source.ts';

function manualClock(){const tasks:any[]=[];return {schedule:(fn,ms)=>{const task={fn,ms,done:false};tasks.push(task);return task;},cancel:task=>{task.done=true;},run(){for(const task of tasks.splice(0))if(!task.done)task.fn();}};}

test('AT23 progress is emitted once per operation, only if work is still pending, with rotating wording',()=>{
 const clock=manualClock(),events:any[]=[];
 const gate=createProgressGate({emit:e=>events.push(e),schedule:clock.schedule,cancel:clock.cancel});
 gate.start('op-1','answer_lookup');gate.start('op-1','answer_lookup');
 gate.start('op-fast','answer_lookup');gate.finish('op-fast');
 clock.run();
 assert.deepEqual(events.map(e=>e.operation_id),['op-1'],'Duplicate starts and finished work produce nothing extra');
 gate.start('op-1','answer_lookup');clock.run();
 assert.equal(events.length,1,'Never twice for the same operation');
 gate.start('op-2','answer_lookup');clock.run();gate.start('op-3','answer_lookup');clock.run();
 assert.equal(new Set(events.map(e=>e.text)).size,3,'Consecutive updates do not repeat the same phrase');
 gate.start('op-4','availability_check');gate.cancelAll();clock.run();
 assert.equal(events.length,3,'A cancelled update is never released');
 assert.ok(OPERATIONS.availability_check.length>0);
});

test('AT23 the speech renderer speaks a progress update once and drops it if the answer is already queued',async()=>{
 const spoken:string[]=[];let releaseFirst:any;
 const output=createApplicationVoiceOutput({speak:(text)=>{spoken.push(text);return spoken.length===1?new Promise(resolve=>{releaseFirst=()=>resolve({audio:'A'});}):Promise.resolve({audio:'B'});},onAudio(){},onError:assert.fail});
 const commentary=data=>output.handle({type:'session.commentary.append',content:JSON.stringify(data)});
 commentary({progress:{type:'progress',operation_id:'op-1',operation:'answer_lookup',text:'Let me check that for you.'}});
 commentary({progress:{type:'progress',operation_id:'op-1',operation:'answer_lookup',text:'Let me check that for you.'}});
 commentary({progress:'I’m looking into that now for you.'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(spoken,['Let me check that for you.'],'Spoken once; the legacy untyped phrase is ignored');
 // A second update is queued behind the first, then the answer arrives before it is synthesised.
 commentary({progress:{type:'progress',operation_id:'op-2',operation:'answer_lookup',text:'One moment while I check the details.'}});
 output.handle({type:'session.thinking.append',content:JSON.stringify({answerParts:1})});
 commentary({approvedAnswer:'Garden offices start from £18,000.'});
 releaseFirst();await output.drain();
 assert.deepEqual(spoken,['Let me check that for you.','Garden offices start from £18,000.'],'A holding phrase is not spoken once the answer is ready');
});

test('AT69 a recoverable audio warning keeps the live voice connection; edits and answers still work',async()=>{
 let options:any=null;const edits:any[]=[];
 const react={useRef:(value)=>({current:value}),useState:(value)=>[value,()=>{}],useEffect:()=>{}};
 const {default:useLiveVoiceConversation}=await loadSource('src/components/widget/useLiveVoiceConversation.js',{
  react,'@/api/base44Client':{base44:{functions:{invoke:async()=>({data:{}})}}},
  '@/lib/liveVoice':{connectLiveVoice:async opts=>{options=opts;return {closed:false,close(){},edit:async(fields)=>{edits.push(fields);},answer:async()=>{}};}}});
 const errors:string[]=[];
 const hook=useLiveVoiceConversation({workspaceKey:'synthetic-key',session:()=>({}),onSession(){},onTurn(){},onError:message=>errors.push(message)});
 await hook.start();
 options.onError('The assistant voice could not play. Your conversation is saved.');
 await hook.edit({email:'jo@example.invalid'},3);
 assert.deepEqual(edits,[{email:'jo@example.invalid'}],'The connection survived the warning');
 assert.equal(errors.length,1,'The warning is still shown to the visitor');
 options.onState('idle');
 await assert.rejects(hook.edit({email:'x@example.invalid'},4),/Start voice again/,'A terminal failure (idle) does end the connection');
});
