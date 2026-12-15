import {reconcileErasureLedger} from './runtime/retention.ts';
import {ensureFeatureSchema} from './runtime/feature-schema.ts';
import express from 'express';
import {effectiveLogoUrl} from './shared/logo-url.mjs';
import {savedColours} from './shared/widget-colours.mjs';
import {randomUUID} from 'node:crypto';
import {sharedRateLimit} from './runtime/shared-rate-limit.ts';
import {releaseCommit} from './runtime/release.ts';// RC2: the release on /api/health/ready gates the website publish
import {lockKeyFor} from './runtime/lock-policy.ts';
import {counterHit,counterRelease,counterValue,PROCESS_ID} from './runtime/coordination.ts';
import {isInternalRequest} from './runtime/internal.ts';
import {counterAdmission} from './shared/chat-admission.ts';
import {enqueueUpload} from './shared/jobs.ts';
import {guidanceStage} from './shared/guidance-retirement.ts';
import {readdir} from 'node:fs/promises';
import {atomic,query,entity,lockStats,queryMeter,queryStats,outsideTransaction,traceStatements,offPath} from './runtime/store.ts';
import {capabilityEnabled} from './shared/capabilities.ts';
import {authAction,invite,nativePrincipal} from './runtime/auth.ts';
import {oauthStart,oauthCallback} from './runtime/oauth.ts';
import {createClientFromRequest} from './runtime/client.ts';
import {requestUser} from './shared/pilot.ts';
import {HttpError} from './runtime/errors.ts';
import {openAiKeySettings} from './runtime/openai-key.ts';
import {anthropicKeySettings} from './runtime/anthropic-key.ts';
import {elevenLabsKeySettings} from './runtime/elevenlabs-key.ts';
// e2e-staff: the readiness list names elevenlabs-v1 where ElevenLabs is switched on, so the Command Centre hides the link elsewhere.
import {elevenLabsEnabled} from './shared/elevenlabs.ts';
// RC2 F1: the readiness list names anthropic-v1 only while the answer catalogue offers Claude, so the staff console shows
// the Claude page only then (it is OpenAI-only in v0.7).
import {AI_CATALOG} from './shared/ai.ts';
import {liveVoiceEnabled} from './shared/live-voice.ts';
import {guardrailsEnabled} from './shared/platform-guardrails.mjs';
import {guidedHandoffEnabled} from './shared/handoff.ts';
import {initializeBridalSpeechEngine} from './runtime/speech-engine-settings.ts';
import {answerCacheOptions} from './shared/answer-cache.ts';
import {withEarlyAnswer,turnPushEnabled,pushProbeResponse} from './shared/early-answer.ts';
import {logoResponse} from './shared/workspace-logo.ts';
import {VISITOR_FUNCTIONS,visitorGate,assistantOffReason,WIDGET_CONFIG_MAX_AGE_S} from './shared/kill-switch.ts';
import {visitorSafeResponse,consoleRequest} from './shared/visitor-safe.ts';
import {registerCommerceRoutes} from './shared/commerce/routes.ts';
import {handoverConfirmPage,handoverConfirmPost} from './shared/handover-confirm.ts';
import {workspaceByEmbedKey,configCacheStats,configCacheEnabled} from './runtime/config-cache.ts';// v0.7 scale
export async function createApp(){
 await ensureFeatureSchema();
 await reconcileErasureLedger();
 try{await elevenLabsKeySettings.initialize();}catch{console.error('Saved ElevenLabs key could not be loaded. Re-enter it in ElevenLabs integration.');}
 try{await initializeBridalSpeechEngine();}catch{console.error('Saved Bridal Speech Engine settings could not be loaded.');}
 try{await anthropicKeySettings.initialize();}catch{console.error('Saved Anthropic key could not be loaded. Re-enter it in Anthropic integration.');}
 try{await openAiKeySettings.initialize();}catch{console.error('Saved OpenAI key could not be loaded. Re-enter it in OpenAI integration.');}
 const app=express();app.disable('x-powered-by');app.set('trust proxy','loopback');
 // Spec v3.1 SCALE-01: app.locals.draining is set when the process is asked to stop (server/index.ts). Readiness then
 // reports 503 so the proxy sends new visitors to another process while requests already in flight finish.
 app.locals.draining=false;app.locals.inflight=0;
 app.use((req,res,next)=>{const id=/^[\w-]{8,64}$/.test(String(req.get('x-request-id')||''))?String(req.get('x-request-id')):randomUUID();(req as any).requestId=id;res.setHeader('X-Request-Id',id);app.locals.inflight++;res.once('close',()=>{app.locals.inflight--;});next();});
 app.use((req,res,next)=>{res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');if(req.path.startsWith('/api'))res.setHeader('Cache-Control','no-store');if(process.env.NODE_ENV==='production')res.setHeader('Strict-Transport-Security','max-age=31536000');next();});
 app.get('/api/health/live',(_req,res)=>res.json({status:'ok'}));
 app.get('/api/health/ready',async(_req,res)=>{if(app.locals.draining)return res.status(503).json({status:'draining'});try{await query('SELECT TOP 1 id FROM [engage].[Workspace]');for(const table of ['Contact','CallbackRequest','CallbackConfig','CallbackActivity'])await query('SELECT TOP 1 id FROM [engage].['+table+']');const transcriptStore=await query('SELECT TOP 1 id FROM [engage].[TranscriptImport]').then(()=>true,()=>false);const coordination=await query('SELECT TOP 1 id FROM [engage].[RateCounter]').then(()=>true,()=>false);res.json({status:'ready',process:PROCESS_ID,release:releaseCommit(),capabilities:['callbacks-v1',...(coordination?['shared-coordination-v1','background-jobs-v1','suggestion-boards-v1',...((await guidanceStage({entities:{PilotSettings:entity('PilotSettings')}}))!=='off'?['behaviour-updates-retired-v1']:[])]:[]),'conversation-state-v2','durable-turns-v1','mode-switch-v1',...(transcriptStore?['transcript-import-store-v1']:[]),...(capabilityEnabled('conversation_web_v1')?['conversation-web-v1']:[]),...(liveVoiceEnabled()?['conversational-voice-v1','streaming-voice-segments-v1']:[]),...(guidedHandoffEnabled()?['conversation-handoff-v1','customer-console-v2','spoken-forms-v1','spoken-form-turns-v1','customer-lead-types-v1','calendar-availability-config-v1','ask-detent-v1','calendar-blocks-v1','conversation-recovery-v1','local-time-form-controls-v1','callback-preference-first-v1','engagement-bank-v1','agent-led-editable-summary-v1','local-phone-input-v1','team-routing-question-bank-v1','customer-onboarding-help-v1','daily-knowledge-telemetry-v1','conversational-journey-v2','conversational-journey-v3','conversational-journey-v4','elevenlabs-voice-v1','elevenlabs-speech-io-v2','bd-instructions-v1','test-harness-v1','answer-first-qualification-v1','assistant-behaviour-v1','approved-scope-v1','callback-subject-v1','checked-response-v1','voice-sample-v1']:[]),...(guardrailsEnabled()?['platform-guardrails-v1']:[]),...(elevenLabsEnabled()?['elevenlabs-v1']:[]),...((AI_CATALOG.answer_provider as readonly string[]).includes('anthropic')?['anthropic-v1']:[]),...(process.env.PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk'?['bridal-speech-engine-v1','bridal-realtime-comparison-v1','bridal-turn-order-v1']:[])]});}catch{res.status(503).json({status:'database-unavailable'});}});
 // Spec v3.1 SCALE-09: the same limits as before, counted across every serving process (runtime/shared-rate-limit.ts).
 // v0.7 scale START: database statements are counted per API route (functions by name) for /api/metrics, so the
 // queries a visitor turn or a console page costs can be measured under load and checked against tenant count.
 const routeStats=new Map<string,{requests:number,count:number}>();
 const routeName=(path:string)=>{const parts=path.split('/').filter(Boolean);return (parts[0]==='functions'?parts[1]:parts[0])||'api';};
 app.use('/api',(req,res,next)=>{const name=routeName(req.path).slice(0,60);let bucket=routeStats.get(name);if(!bucket){if(routeStats.size>200)return next();bucket={requests:0,count:0};routeStats.set(name,bucket);}bucket.requests++;(req as any).meter=bucket;queryMeter.run(bucket,()=>traceStatements(req,res,next));});
 // v0.7 scale END
 // v0.7 scale: the widget configuration (read by every open web page every 20 seconds, and every 2 seconds during a
 // voice call) is answered from the configuration cache; counting it in the shared database counter would make it
 // cost a database write per read. It keeps the same per-address limit, counted in this process.
 // v0.7 limits: the general per-address API limit was 300 a minute. A Live voice call polls its status about four
 // times a second (about 240 a minute), so two callers behind one shop wifi or mobile network address were cut off
 // ("Voice status could not reconnect"). Voice calls are exempt (each needs its own call secret, and starts are
 // governed by voice capacity); the rest is ENGAGE_API_ADDRESS_LIMIT a minute (default 3,000). Visitor chat has its
 // own per-visitor and per-address abuse limits (shared/chat-admission.ts); sign-in keeps its own limits below.
 const apiAddressLimit=Math.max(60,Math.floor(Number(process.env.ENGAGE_API_ADDRESS_LIMIT))||3000);
 const apiLimit=sharedRateLimit({name:'api',windowMs:60000,limit:apiAddressLimit}),widgetLimit=sharedRateLimit({name:'widget-config',windowMs:60000,limit:apiAddressLimit,hit:async()=>{throw new Error('local');}});
 app.use('/api',(req,res,next)=>req.path==='/widget-config'?widgetLimit(req,res,next):req.path==='/functions/manageLiveVoice'?next():apiLimit(req,res,next));
 // RC2.1 speed (audit H-RC21-2): proves a proxy in front passes pushed replies on line by line (scripts/check-push-iis.mjs).
 // Counted by the per-address API limit above; holds a connection for about a second and touches no data.
 app.get('/api/health/push-probe',(_req,res)=>{void send(res,pushProbeResponse());});
 // The sign-in limit counts credential attempts (login, register, codes, resets) only. Checking who is signed in (me)
 // and signing out are not attempts: every portal page load and every widget load on a customer's website asks 'me',
 // so counting them signed people out after 40 page views in 15 minutes from one address (a shop's own network).
 const authAttempts=sharedRateLimit({name:'auth',windowMs:900000,limit:40});
 app.use('/api/auth',(req,res,next)=>['/me','/logout'].includes(req.path)?next():authAttempts(req,res,next));
 // v0.7 security review: per-function limits are chosen by the decoded function name, the one the handler runs, so a
 // percent-encoded name (unifiedLogi%6E) cannot skip them. v0.7: proactive-message counts are public; at most 120 events
 // a minute per client address.
 const functionLimits=new Map<string,any>([...['adminPasswordLogin','unifiedLogin','pilotLogin'].map(name=>[name,sharedRateLimit({name,windowMs:900000,limit:30})] as [string,any]),['recordProactiveEvent',sharedRateLimit({name:'recordProactiveEvent',windowMs:60000,limit:120})]]);
 app.all('/api/functions/:name',(req,res,next)=>{const limit=functionLimits.get(String(req.params.name));return limit?limit(req,res,next):next();});
 // Spec v3.2 E2: a workspace's uploaded logo, public (it is shown on the business's website) and cached for a year
 // at an address that contains its content hash. Only the workspace's current logo is served.
 app.get('/api/logo/:workspace/:file',async(req,res)=>{try{const result=await logoResponse({workspaceId:String(req.params.workspace),file:String(req.params.file),getWorkspace:id=>entity('Workspace').get(id)});
  if(result.status===302){res.setHeader('Cache-Control','no-store');return res.redirect(302,String(result.location));}
  if(result.status!==200){res.setHeader('Cache-Control','no-store');return res.status(404).json({error:'Logo not found.'});}
  for(const [key,value] of Object.entries(result.headers||{}))res.setHeader(key,String(value));res.status(200).end(result.bytes);}catch{res.setHeader('Cache-Control','no-store');res.status(404).json({error:'Logo not found.'});}});
 // Spec v3.1 SCALE-07: process metrics for the operator (lock waits, in-flight requests). Internal callers only.
 app.get('/api/metrics',(req,res)=>{if(!isInternalRequest(req.get('x-engage-internal'),req.socket.remoteAddress))return res.status(404).json({error:'Unknown API route.'});const memory=process.memoryUsage();res.json({process:PROCESS_ID,uptime_s:Math.round(process.uptime()),draining:app.locals.draining,inflight:app.locals.inflight,rss_mb:Math.round(memory.rss/1048576),heap_mb:Math.round(memory.heapUsed/1048576),locks:lockStats,/* v0.7 scale */config_cache:configCacheStats,queries:{total:queryStats.total,...(queryStats.shapes?{shapes:queryStats.shapes}:{}),routes:Object.fromEntries([...routeStats].map(([k,v])=>[k,{requests:v.requests,queries:v.count}]))}});});
 // Spec v3.2 C1: the public widget configuration the embed script reads before it draws the launcher. It says only
 // "on" or "off", so it may be read from the customer's website (any origin) and cached for a short time; fresh=1
 // skips the cache (the chat's check during a voice call). An unknown key is "off": the script then draws nothing.
 const killService={entities:{PilotSettings:entity('PilotSettings')}};
 const workspaceByKey=(key:string)=>workspaceByEmbedKey(key);// v0.7 scale: cached, invalidated across processes (runtime/config-cache.ts)
 // v0.7 handover: the link in a handover address's confirmation email. GET shows a page with a Confirm button (so a
 // mail scanner that opens links never confirms an address); the button's POST confirms it.
 app.get('/api/handover-confirm',handoverConfirmPage);app.post('/api/handover-confirm',express.urlencoded({extended:false,limit:'4kb'}),handoverConfirmPost);
 app.get('/api/widget-config',async(req,res)=>{const fresh=req.query.fresh==='1';res.setHeader('Access-Control-Allow-Origin','*');res.setHeader('Cache-Control',fresh?'no-store':'public, max-age='+WIDGET_CONFIG_MAX_AGE_S);res.setHeader('Vary','Origin');
  try{const ws=await workspaceByKey(String(req.query.key||''));/* v0.7 scale: fresh=1 is served from the configuration cache, which is revalidated against the shared epoch at least once a second *//* 09/12 audit: the chat button's colour and logo come from here too, so a change in the Command Centre reaches websites without the code being copied again. */const state=await assistantOffReason(killService,ws,{fresh:fresh&&!configCacheEnabled()})?'off':'on';const look:any={};if(state==='on'&&ws){if(/^#[a-f0-9]{6}$/i.test(String(ws.accent_colour||'')))look.accentColour=ws.accent_colour;const logo=effectiveLogoUrl(ws,process.env.PUBLIC_ORIGIN||'');if(/^https:\/\//.test(String(logo||'')))look.logoUrl=logo;/* Build six: the chat colours, only those set */Object.assign(look,savedColours(ws));}res.json({status:state,...look});}catch{res.setHeader('Cache-Control','no-store');res.status(503).json({status:'unknown'});}});
 app.use('/api',(req,res,next)=>{const origin=req.get('origin');if(origin&&origin!==process.env.PUBLIC_ORIGIN&&!(process.env.NODE_ENV!=='production'&&/^http:\/\/(localhost|127\.0\.0\.1):5173$/.test(origin)))return res.status(403).json({error:'Cross-origin API requests are denied. Embed the widget iframe instead.'});next();});
 // Raw bytes preserve multipart boundaries and uploaded audio/documents for Web Request handlers.
 // Knowledge uploads may be a zip of up to 60 MB; every other route keeps the 24 MB limit.
 app.use('/api/functions/ingestDocument',express.raw({type:()=>true,limit:'64mb'}));
 app.use('/api',express.raw({type:()=>true,limit:'24mb'}));
 // v0.7 scale: body parsing leaves the request's metering scope; re-enter it for the handlers below.
 app.use('/api',(req,res,next)=>{const bucket=(req as any).meter;const go=()=>traceStatements(req,res,next);if(bucket)queryMeter.run(bucket,go);else go();});
 // v0.7 limits: the shared usage counters run outside the turn's transaction, on their own connection pool
 // (runtime/store.ts outsideTransaction): held inside it, the counter rows queued and deadlocked a busy customer's turns.
 const admission=counterAdmission({hit:(...a:Parameters<typeof counterHit>)=>outsideTransaction(()=>counterHit(...a)),release:(...a:Parameters<typeof counterRelease>)=>outsideTransaction(()=>counterRelease(...a)),value:(...a:Parameters<typeof counterValue>)=>outsideTransaction(()=>counterValue(...a))},process.env,{deferUsage:true,detach:offPath});// Speed (lat-db): usage counted beside the reply, not before it
 // Spec v3.1 UP-01: uploads are queued for a worker unless ENGAGE_BACKGROUND_UPLOADS=off (the rollback switch).
 const backgroundUploads=String(process.env.ENGAGE_BACKGROUND_UPLOADS||'on').toLowerCase()!=='off';
 const handlers=new Map();for(const name of await readdir(new URL('./functions/',import.meta.url))){const module=await import('./functions/'+name+'/entry.ts');handlers.set(name,module.default);}
 const webRequest=(req:any)=>{const headers=new Headers();for(const[k,v]of Object.entries<any>(req.headers))if(v!==undefined&&!['host','content-length','transfer-encoding','x-engage-internal'].includes(k))headers.set(k,Array.isArray(v)?v.join(','):v);return new Request((process.env.PUBLIC_ORIGIN||'http://localhost:3001')+req.originalUrl,{method:req.method,headers,...(!['GET','HEAD'].includes(req.method)&&req.body?.length?{body:req.body}: {})});};
 const send=async(res:any,response:Response)=>{res.status(response.status);response.headers.forEach((v,k)=>res.setHeader(k,v));if(response.headers.get('x-engage-push')&&response.body)return sendPushed(res,response.body);res.end(Buffer.from(await response.arrayBuffer()));};
 // RC2.1 speed (review F15): a pushed reply (shared/early-answer.ts) is written line by line as each line is ready, not
 // gathered first, so the early answer is on screen at once and the full reply follows the moment the turn finishes.
 // A visitor who leaves stops the writing; the turn itself carries on and is recorded as usual.
 const sendPushed=async(res:any,body:ReadableStream<Uint8Array>)=>{res.socket?.setNoDelay?.(true);res.flushHeaders?.();const reader=body.getReader();let gone=false;res.once('close',()=>{gone=true;reader.cancel().catch(()=>{});});
  try{for(;;){const {done,value}=await reader.read();if(done||gone)break;res.write(Buffer.from(value));}}catch{/* the widget falls back to collecting the turn */}finally{if(!gone)res.end();}};
 const execute=async(req:any,res:any,work:(r:Request)=>Promise<Response>,transactional:boolean|((body:any)=>string|null)=true)=>{try{const request=webRequest(req);let body:any={};try{body=(request.headers.get('content-type')||'').includes('multipart/form-data')?Object.fromEntries(await request.clone().formData()):await request.clone().json();}catch{}let workspaceId=body.workspaceId;if(!workspaceId&&body.key){const workspace=await workspaceByEmbedKey(String(body.key));workspaceId=workspace?.id;}const fallback=String(workspaceId||body.key||body.email||body.resetToken||req.path);const run=async()=>{try{const result=await work(request);if(result.status>=500)throw Object.assign(new Error('Workflow failed'),{response:result});return result;}catch(error){if(error instanceof HttpError&&error.status<500)return Response.json({error:error.message},{status:error.status});throw error;}};const key=typeof transactional==='function'?transactional({...body,workspaceId:workspaceId||body.workspaceId}):transactional?fallback:null;const response=key?await atomic(key,run):await run();await send(res,response);}catch(error){if((error as any)?.response instanceof Response)return send(res,(error as any).response);const status=error instanceof HttpError?error.status:500;console.error(JSON.stringify({event:'request_failed',request_id:req.requestId,path:req.path,status,message:error instanceof Error?error.message:'unknown'}));res.status(status).json({error:status<500?(error as Error).message:'The server could not complete this request.'});}};
 app.get('/api/settings',(_req,res)=>res.json({id:'engage',public_settings:{name:'Detent Engage'},auth_config:{google:!!process.env.GOOGLE_CLIENT_ID,registration:process.env.ALLOW_REGISTRATION==='true'}}));
 // Spec v3.2 C1: while any switch has the assistant off, every visitor chat, voice and form call is refused here,
 // before its handler runs, so no new turn can start (shared/kill-switch.ts lists the visitor functions).
 app.post('/api/functions/:name',async(req,res,next)=>{if(!VISITOR_FUNCTIONS.includes(req.params.name))return next();try{const request=webRequest(req);let body:any={};try{body=(request.headers.get('content-type')||'').includes('multipart/form-data')?Object.fromEntries(await request.formData()):await request.json();}catch{}
  const blocked=await visitorGate(killService,req.params.name,body,workspaceByKey);if(blocked)return res.status(blocked.status).json(blocked.body);}catch{/* v0.7 booking reliability (L3): fail closed */return res.status(503).json({error:'Sorry, the assistant is unavailable just now. Please try again in a moment.',retry:true});}next();});
 app.post('/api/functions/:name',(req,res)=>{const handler=handlers.get(req.params.name);if(!handler)return res.status(404).json({error:'Unknown function.'});const name=req.params.name;// Spec v3.1: the lock (if any) comes from runtime/lock-policy.ts.
 const transactional=(body:any)=>lockKeyFor(name,body,String(body.workspaceId||body.key||body.email||body.resetToken||req.path));// Chat is not run inside one workspace-wide transaction: that held a tenant lock across retrieval and model
 // calls, so one visitor's answer delayed every other visitor of the same customer. Admission (usage limits
 // and the visitor message) and each conversation's commits are serialised with short SQL locks instead.
 const sharedAdmission=(workspace:any,visitorKey:string)=>admission(workspace,visitorKey==='anonymous'?'address:'+String(req.ip||''):visitorKey,String(req.ip||''));
 // v0.7 limits: converseWithAgent (typed turns when spoken forms are on) gets the shared admission too; it was missing.
 const base=req.params.name==='chatWithAgent'?(request:Request,extra:any={})=>handler(request,{admit:(run:any,key:string)=>atomic(key,run),admission:sharedAdmission,lock:(key:string,run:any)=>atomic(key,run),...answerCacheOptions(),...extra}):req.params.name==='converseWithAgent'?(request:Request,extra:any={})=>handler(request,{admission:sharedAdmission,...extra}):(request:Request,extra:any={})=>handler(request,extra);
 // Speed step 1: a typed turn can reply with its checked answer first (server/shared/early-answer.ts).
 const work=['chatWithAgent','converseWithAgent'].includes(req.params.name)?async(request:Request)=>{const body:any=await request.clone().json().catch(()=>({}));return body?.earlyAnswer===true&&body?.inputMode!=='voice'?withEarlyAnswer(onAnswerReady=>base(request,{onAnswerReady}),{push:body?.push===true&&turnPushEnabled()}):base(request);}:name==='ingestDocument'&&backgroundUploads?(request:Request)=>handler(request,{enqueue:enqueueUpload}):handler;
 // Build six: what a visitor-facing function sends to the browser never names a knowledge source (shared/visitor-safe.ts).
 const visitorWork=VISITOR_FUNCTIONS.includes(name)?async(request:Request)=>{const staff=await consoleRequest(request);const response=await work(request);return staff?response:visitorSafeResponse(response);}:work;
 return execute(req,res,visitorWork,transactional);});
 app.all('/api/auth/:action',(req,res)=>{if(!['GET','POST'].includes(req.method)||(req.method==='GET'&&req.params.action!=='me'))return res.sendStatus(405);return execute(req,res,async request=>{if(req.params.action==='invite'){const user=await requestUser(createClientFromRequest(request),request);if(user?.role!=='admin')return Response.json({error:'Administrator access required.'},{status:403});const body=await request.json();return Response.json(await invite(body.email));}return authAction(String(req.params.action),request);});});
 app.get('/api/oauth/:provider/start',(req,res)=>execute(req,res,r=>oauthStart(String(req.params.provider),r)));
 app.get('/api/oauth/:provider/callback',(req,res)=>execute(req,res,r=>oauthCallback(String(req.params.provider),r)));
 // v0.7 commerce: signed provider webhooks, the payment return page and the built-in test payment pages.
 registerCommerceRoutes(app);
 app.use('/api',(_req,res)=>res.status(404).json({error:'Unknown API route.'}));
 app.use((error:any,_req:any,res:any,_next:any)=>res.status(error.status===413?413:400).json({error:error.status===413?'Upload is too large.':'Invalid request.'}));
 return app;
}
