import 'dotenv/config';
import {createApp} from './app.ts';
import {closeDatabase} from './runtime/store.ts';
import {closeLiveVoiceSessions} from './runtime/live-voice.ts';
import {startDailyMaintenance} from './runtime/daily-maintenance.ts';
import {startMemoryAndWarm} from './runtime/memory-and-warm.ts';
import {attachSpeechEngine} from './runtime/speech-engine.ts';
import {configureAnswerCache,defaultAnswerStore} from './shared/answer-cache.ts';
import {scheduleAnswerPrewarm} from './shared/speech-prewarm.ts';
if(process.env.NODE_ENV==='production'&&!/^https:\/\/[^/]+$/.test(process.env.PUBLIC_ORIGIN||''))throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash.');
// Fast first words: the answer cache is on for the API process (ANSWER_CACHE=off turns it off). A newly cached
// voice answer schedules a refresh of the workspace's pre-recorded speech.
configureAnswerCache({store:defaultAnswerStore(),onCached:(workspace,service)=>scheduleAnswerPrewarm(service,workspace)});
const app=await createApp(),port=Number(process.env.PORT||3001);
const server=app.listen(port,'127.0.0.1',()=>console.log('Engage API listening on 127.0.0.1:'+port));
const stopSpeechEngine=attachSpeechEngine(server);
const stopMaintenance=startDailyMaintenance();
// v0.12: instant replies and Detent Memory are refreshed shortly after start and daily, on every host.
const stopMemoryAndWarm=startMemoryAndWarm();
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{stopMaintenance();stopMemoryAndWarm();stopSpeechEngine();const voices=closeLiveVoiceSessions();server.close(async()=>{await voices;await closeDatabase();process.exit(0);});setTimeout(()=>process.exit(1),15000).unref();});
