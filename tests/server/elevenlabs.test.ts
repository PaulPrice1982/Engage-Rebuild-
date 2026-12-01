import test from 'node:test';
import assert from 'node:assert/strict';
import {elevenCatalog,elevenRequest,elevenSpeech,elevenTranscribe,recordElevenUsage} from '../../server/shared/elevenlabs.ts';
import {createElevenVoiceOutput,elevenReviewText} from '../../server/shared/eleven-voice-output.ts';
import {summariseTelemetry} from '../../server/shared/telemetry.ts';
const settings={elevenlabs_model:'eleven_flash_v2_5',elevenlabs_voice_id:'BuiltInVoice'};
async function configured(run){const previous={origin:process.env.PUBLIC_ORIGIN,key:process.env.ELEVENLABS_API_KEY};process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';process.env.ELEVENLABS_API_KEY='synthetic-eleven-key-not-a-credential';try{await run();}finally{for(const [name,value]of [['PUBLIC_ORIGIN',previous.origin],['ELEVENLABS_API_KEY',previous.key]])if(value===undefined)delete process.env[name];else process.env[name]=value;}}
test('ElevenLabs catalogue keeps credentials server-side and excludes private account voices',async()=>configured(async()=>{
 const calls=[];const catalog=await elevenCatalog(true,async(url,options)=>{calls.push(url);assert.equal(options.headers['xi-api-key'],process.env.ELEVENLABS_API_KEY);return url.includes('models')?Response.json([{model_id:'eleven_flash_v2_5',can_do_text_to_speech:true,name:'Flash'},{model_id:'unknown',can_do_text_to_speech:true}]):Response.json({voices:[{voice_id:'BuiltInVoice',name:'British demo',category:'premade',labels:{accent:'british'}},{voice_id:'PrivateVoice',name:'Another customer name',category:'cloned'}],has_more:false});});
 assert.equal(catalog.models.length,1);assert.equal(catalog.voices.length,1);assert.doesNotMatch(JSON.stringify(catalog),/synthetic-eleven|Another customer|PrivateVoice/);assert.equal(calls.length,2);
}));
test('ElevenLabs speech accepts only bounded approved settings and returns audio without credentials',async()=>configured(async()=>{
 let posted;const result=await elevenSpeech('Hello, how can I help?',settings,{upstream:async(url,options)=>{assert.match(url,/BuiltInVoice\/stream\?output_format=mp3_44100_128$/);posted=JSON.parse(options.body);return new Response(new Uint8Array([73,68,51,1]),{headers:{'Content-Type':'audio/mpeg'}});}});assert.equal(posted.model_id,'eleven_flash_v2_5');assert.equal(result.charactersSubmitted,22);assert.equal(result.mimeType,'audio/mpeg');assert.doesNotMatch(JSON.stringify(result),/synthetic-eleven/);
 await assert.rejects(elevenSpeech('text',{...settings,elevenlabs_voice_id:'../secret'}),/Choose/);await assert.rejects(elevenSpeech('text',settings,{upstream:async()=>Response.json({error:'not audio'})}),/audio format/);
 const rows=[];await recordElevenUsage({entities:{AgentUsage:{create:async row=>rows.push(row)}}},{id:'tenant'},settings.elevenlabs_model,22);assert.equal(rows[0].characters_submitted,22);assert.equal(rows[0].tokens_reported,false);assert.equal(rows[0].total_tokens,undefined);
}));
test('ElevenLabs speech recognition sends audio server-side without exposing the key or routing through OpenAI',async()=>configured(async()=>{
 let posted;const file=new File([new Uint8Array([1,2,3])],'question.wav',{type:'audio/wav'});const transcript=await elevenTranscribe(file,'en-GB',async(url,options)=>{assert.equal(url,'https://api.elevenlabs.io/v1/speech-to-text');assert.equal(options.headers['xi-api-key'],process.env.ELEVENLABS_API_KEY);posted=options.body;return Response.json({text:'We have had an offer accepted on a house.'});});assert.equal(transcript,'We have had an offer accepted on a house.');assert.equal(posted.get('model_id'),'scribe_v2');assert.equal(posted.get('language_code'),'eng');assert.ok(posted.get('file'));
}));
test('ElevenLabs rejects missing keys, provider refusal and non-Dev use without exposing upstream bodies',async()=>configured(async()=>{
 await assert.rejects(elevenRequest('v1/models',{},async()=>new Response('sensitive upstream body',{status:401})),/rejected/);
 process.env.PUBLIC_ORIGIN='https://engage.example.invalid';await assert.rejects(elevenRequest('v1/models',{},assert.fail),/Dev only/);
}));
test('speech output batches the approved answer and drops interrupted in-flight audio',async()=>{
 const audio=[],texts=[],errors=[];let finish;const output=createElevenVoiceOutput({speak:async(text,signal)=>{texts.push(text);if(text==='Old answer')return new Promise(resolve=>{finish=resolve;signal.addEventListener('abort',()=>resolve({audio:'old'}));});return {audio:'new'};},onAudio:clip=>audio.push(clip),onError:error=>errors.push(error)});
 const event=(type,data)=>output.handle({type,content:JSON.stringify(data)});
 event('session.commentary.append',{progress:'I am checking.'});
 event('session.thinking.append',{answerParts:2,followUp:'Which date suits you?'});event('session.commentary.append',{approvedAnswer:'First sentence. '});assert.equal(texts.length,0);event('session.commentary.append',{approvedAnswer:'Second sentence.'});await output.drain();assert.deepEqual(texts,['First sentence. Second sentence. Which date suits you?']);
 event('session.thinking.append',{answerParts:1});event('session.commentary.append',{approvedAnswer:'Old answer'});await new Promise(resolve=>setImmediate(resolve));output.interrupt();finish({audio:'old'});await output.drain();assert.equal(audio.length,1);assert.deepEqual(errors,[]);output.close();
});
test('ElevenLabs review speaks one connected confirmation with the exact corrected email and verified time',()=>{
 const text=elevenReviewText({bd:{voiceForm:{phase:'review',kind:'appointment',timeLabel:'Friday 20 November at 11am',fields:[{key:'name',value:'Alex Example'},{key:'email',value:'alex.corrected@example.invalid'},{key:'phone',value:'07700900123'},{key:'question_1',label:'Service',value:'buy a house'},{key:'details',value:'buy a house'}]}}});assert.match(text,/alex.corrected@example.invalid/);assert.equal((text.match(/buy a house/g)||[]).length,1);assert.equal((text.match(/Shall I confirm/g)||[]).length,1);assert.doesNotMatch(text,/is booked|GMT/);
});
test('ElevenLabs request measurements stay separate from model tokens and billing credits',()=>{
 const data={conversations:[],messages:[],leads:[],callbacks:[],voice:[],usage:[{created_date:'2026-11-20T08:00:00Z',provider:'elevenlabs',operation:'speech',status:'completed',characters_submitted:22,tokens_reported:false},{created_date:'2026-11-20T08:00:00Z',provider:'elevenlabs',operation:'speech_recognition',status:'completed',tokens_reported:false}]};const {summary}=summariseTelemetry(data,new Date('2026-11-20'),new Date('2026-11-21'));assert.equal(summary.elevenCharacters,22);assert.equal(summary.elevenSpeechRequests,1);assert.equal(summary.elevenTranscriptionRequests,1);assert.equal(summary.totalTokens,0);assert.equal(summary.modelCalls,0);
});
