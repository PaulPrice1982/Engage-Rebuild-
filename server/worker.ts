// Spec v3.1 UP-01b, SCALE-02: the background worker process. It serves no visitors. It runs queued jobs (knowledge
// uploads, conversation analysis) and the scheduled jobs (daily maintenance, Detent Memory refresh, housekeeping),
// each guarded by a shared lease so that running several workers, or a worker beside an 'all' process, never runs
// the same scheduled job twice at once. Start it with: node --import tsx server/worker.ts
import 'dotenv/config';
import {closeDatabase} from './runtime/store.ts';
import {reportRequiredSettings} from './runtime/startup-check.ts';
import {openAiKeySettings} from './runtime/openai-key.ts';
import {anthropicKeySettings} from './runtime/anthropic-key.ts';
import {elevenLabsKeySettings} from './runtime/elevenlabs-key.ts';
import {startDailyMaintenance} from './runtime/daily-maintenance.ts';
import {startMemoryAndWarm} from './runtime/memory-and-warm.ts';
import {startJobRunner} from './runtime/job-runner.ts';
import {startHousekeeping} from './runtime/housekeeping.ts';
import {startProviderCostImport} from './runtime/provider-cost-import.ts';
import {startCustomerCare} from './runtime/customer-care.ts';// v0.7 staff2: health, operations and support SLA schedule
import {startCommerceSchedule} from './runtime/commerce-schedule.ts';
import {startBookingMaintenance} from './runtime/booking-maintenance.ts';// v0.7 booking reliability
import {startCatalogueFeeds} from './runtime/catalogue-schedule.ts';// listings catalogue feeds
import {PROCESS_ID} from './runtime/coordination.ts';
// Go-live rehearsal R4: name each missing required setting (never its value); stop only where Engage cannot work.
if(reportRequiredSettings('worker').fatal)process.exit(1);
// Saved provider keys live in the database; the worker's jobs (crawls, analysis, imports) need them as the API process does.
try{await elevenLabsKeySettings.initialize();}catch{console.error('Saved ElevenLabs key could not be loaded. Re-enter it in ElevenLabs integration.');}
try{await anthropicKeySettings.initialize();}catch{console.error('Saved Anthropic key could not be loaded. Re-enter it in Anthropic integration.');}
try{await openAiKeySettings.initialize();}catch{console.error('Saved OpenAI key could not be loaded. Re-enter it in OpenAI integration.');}
const stopJobs=startJobRunner();
// The runner's poll timers do not hold the process open (so the API process can exit cleanly); the worker has nothing
// else to do, so it holds itself open until it is told to stop.
const keepAlive=setInterval(()=>{},60_000);
const schedules=String(process.env.ENGAGE_WORKER_SCHEDULES||'on').toLowerCase()==='off'?[]:[startDailyMaintenance(),startMemoryAndWarm(),startHousekeeping(),startProviderCostImport(),startCustomerCare(),startCommerceSchedule(),startBookingMaintenance(),startCatalogueFeeds()];
console.log(JSON.stringify({event:'worker_started',process:PROCESS_ID}));
let stopping=false;
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,async()=>{if(stopping)return;stopping=true;clearInterval(keepAlive);schedules.forEach(stop=>stop());
 setTimeout(()=>process.exit(1),Math.max(30_000,Number(process.env.ENGAGE_STOP_TIMEOUT_MS)||0)).unref();
 await stopJobs();await closeDatabase();process.exit(0);});
