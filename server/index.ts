import 'dotenv/config';
import {createApp} from './app.ts';
import {closeDatabase} from './runtime/store.ts';
import {reportRequiredSettings} from './runtime/startup-check.ts';
import {closeLiveVoiceSessions} from './runtime/live-voice.ts';
import {startDailyMaintenance} from './runtime/daily-maintenance.ts';
import {startMemoryAndWarm} from './runtime/memory-and-warm.ts';
import {startJobRunner} from './runtime/job-runner.ts';
import {startHousekeeping} from './runtime/housekeeping.ts';
import {startProviderCostImport} from './runtime/provider-cost-import.ts';
import {startCustomerCare} from './runtime/customer-care.ts';// v0.7 staff2: health, operations and support SLA schedule
import {startCommerceSchedule} from './runtime/commerce-schedule.ts';
import {startBookingMaintenance} from './runtime/booking-maintenance.ts';// v0.7 booking reliability
import {startCatalogueFeeds} from './runtime/catalogue-schedule.ts';// listings catalogue feeds
import {attachSpeechEngine} from './runtime/speech-engine.ts';
import {configureAnswerCache,defaultAnswerStore} from './shared/answer-cache.ts';
import {scheduleAnswerPrewarm} from './shared/speech-prewarm.ts';
// Go-live rehearsal R4: name each missing required setting (never its value); stop only where Engage cannot work.
if(reportRequiredSettings('api').fatal)process.exit(1);
if(process.env.NODE_ENV==='production'&&!/^https:\/\/[^/]+$/.test(process.env.PUBLIC_ORIGIN||''))throw new Error('PUBLIC_ORIGIN must be an HTTPS origin without a trailing slash.');
// Spec v3.1 SCALE-02: ENGAGE_ROLE chooses what this process does.
//   all (default)  one process serves visitors and also runs background jobs and schedules (the pre-v3.1 layout).
//   web            serves visitors only; background jobs and schedules run in server/worker.ts.
const role=String(process.env.ENGAGE_ROLE||'all').toLowerCase();
// Fast first words: the answer cache is on for the API process (ANSWER_CACHE=off turns it off). A newly cached
// voice answer schedules a refresh of the workspace's pre-recorded speech.
configureAnswerCache({store:defaultAnswerStore(),onCached:(workspace,service)=>scheduleAnswerPrewarm(service,workspace)});
// The API listens on every interface (0.0.0.0) unless HOST says otherwise. A loopback-only default left the process
// healthy but unreachable from a preview proxy or a container port mapping. On the IIS server only IIS ports 80/443
// are open to the network (Windows Firewall); set HOST=127.0.0.1 in .env to keep the API on loopback as well.
const app=await createApp(),port=Number(process.env.PORT||3001),host=process.env.HOST||'0.0.0.0';
// v0.7 limits: Express 5 passes a listen failure (for example the port already in use) to this callback instead of
// throwing. It was ignored, so the process logged "listening", then either exited with code 0 (nothing left to run;
// a service manager can read that as a clean stop) or stayed up without serving. A failure now stops the process with
// code 1 and says why, so it is restarted and the cause is visible.
const server=app.listen(port,host,(error?:any)=>{
 if(error){console.error(JSON.stringify({event:'api_listen_failed',host,port,code:error?.code||'',message:String(error?.message||error)}));process.exit(1);}
 console.log('Engage API ('+role+') listening on '+host+':'+port);
});
const stopSpeechEngine=attachSpeechEngine(server);
const background=role==='web'?[]:[startDailyMaintenance(),startMemoryAndWarm(),startHousekeeping(),startProviderCostImport(),startCustomerCare(),startCommerceSchedule(),startBookingMaintenance(),startCatalogueFeeds()];
const stopJobs=role==='web'?async()=>{}:startJobRunner();
// Spec v3.1 SCALE-01/08: on stop, readiness turns to 503 at once (the proxy stops sending new visitors here), the
// process waits ENGAGE_DRAIN_MS for that to take effect, then stops accepting connections and lets requests in
// flight, open voice calls and the job in hand finish before closing the database.
let stopping=false;
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{if(stopping)return;stopping=true;app.locals.draining=true;
 const drainMs=Math.max(0,Math.min(60_000,Number(process.env.ENGAGE_DRAIN_MS)||0));
 setTimeout(()=>{background.forEach(stop=>stop());stopSpeechEngine();const voices=closeLiveVoiceSessions();const jobs=stopJobs();server.close(async()=>{await voices;await jobs;await closeDatabase();process.exit(0);});},drainMs).unref();
 setTimeout(()=>process.exit(1),drainMs+Math.max(15_000,Number(process.env.ENGAGE_STOP_TIMEOUT_MS)||0)).unref();});
