#!/usr/bin/env node
// Production smoke test (go-live, 08/12/2026). Plain Node 24, no dependencies, so it runs from any machine.
//
// Runs against one workspace, the internal "Detent test" workspace, never a customer's, and checks:
//   1. health          /api/health/live and /api/health/ready
//   2. widget config   the public on/off check and the widget's configuration (voice ready; Shop and proactive
//                      messages off, as day one requires)
//   3. typed chat      one real turn through ChatGPT Live, exactly as the widget sends it (scripts/load/qualify.mjs):
//                      time to the first words on screen, to the answer, and to the full recorded reply
//   4. voice start     a Live voice session is issued (session id and the provider's connection answer). No audio is
//                      sent; the session is stopped at once
//   5. callback slots  the visitor's "Talk to a person" route, the callback form and the list of open times
//   6. callback        a callback request is saved (clearly marked as a smoke test)
//   7. Outlook         "Outlook configured: yes/no" from the server's existing configured flag (no value shown)
//   9. settings     a voice saved by Detent staff is the voice of the next live call, and a saved chat button
//                      colour reaches the website (both put back afterwards; test workspace and staff sign-in only)
//   8. kill switch     Detent's switch for the test workspace off: the widget reports "off" and a chat turn is
//                      refused; then back on (always switched back on, even when a step fails)
// Each line prints PASS, FAIL, WARN or SKIP with its timing, against the responsiveness budgets in the code
// (server/shared/latency-budgets.ts and scripts/load/qualify.mjs; tests/server/golive.test.ts keeps them in step).
// One turn is one sample, not a 95th percentile: a slow first turn after a restart can be cold, so run it twice.
//
// Settings (environment variables; the base URL may also be the first argument):
//   SMOKE_BASE_URL          for example https://engage.example.co.uk (required)
//   SMOKE_WORKSPACE_KEY     the test workspace's public embed key, from Add to website (required)
//   SMOKE_HOST_ORIGIN       a website address listed as allowed for the test workspace (required)
//   SMOKE_WORKSPACE_ID      the test workspace id (needed for the kill switch check)
//   SMOKE_ADMIN_EMAIL, SMOKE_ADMIN_PASSWORD   a Detent staff sign-in, for the kill switch check (optional; skipped without)
//   SMOKE_QUESTION          the typed question (default "What are your opening hours?")
//   SMOKE_EXPECT            text the answer must contain, for example "9" (optional)
//   SMOKE_CONTACT_EMAIL     email on the smoke callback request (default smoke-test@detent.invalid)
//   SMOKE_SKIP              comma list of checks to skip: voice,callback,outlook,killswitch,settings
//   SMOKE_ALLOW_ANY_WORKSPACE=yes   allow the callback and kill switch checks on a workspace whose name does not
//                           contain "Detent test". Do not use this on a customer's workspace.
//   SMOKE_VOICE_SDP_FILE    a real browser WebRTC offer to send instead of the built-in one (optional)
//   SMOKE_JSON_OUT          also write the results as JSON to this file (optional)
// Nothing secret is printed: the key is shortened, and passwords, session tokens and voice secrets are never shown.
//
// Exit code: 0 when nothing failed, 1 when any check failed, 2 when the settings are incomplete.
import {readFileSync,writeFileSync} from 'node:fs';
import {randomBytes,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

// TECH-03 budgets (server/shared/latency-budgets.ts BUDGETS) and the PERF-01 targets (scripts/load/qualify.mjs DEADLINE).
export const BUDGETS={voice_ack:1000,text_simple:1500,text_grounded:3000};
export const DEADLINE={instant:1000,verified:2000};
// The kill switch must reach websites within this time (spec v3.2 C1; server/shared/kill-switch.ts).
export const SWITCH_BUDGET_MS=60_000;
export const TEST_WORKSPACE_MARK=/detent test/i;

export function readSettings(env=process.env,argv=process.argv.slice(2)){
 const base=String(argv.find(a=>/^https?:\/\//.test(a))||env.SMOKE_BASE_URL||'').replace(/\/+$/,'');
 const settings={base,key:String(env.SMOKE_WORKSPACE_KEY||''),hostOrigin:String(env.SMOKE_HOST_ORIGIN||'').replace(/\/+$/,''),workspaceId:String(env.SMOKE_WORKSPACE_ID||''),
  adminEmail:String(env.SMOKE_ADMIN_EMAIL||''),adminPassword:String(env.SMOKE_ADMIN_PASSWORD||''),question:String(env.SMOKE_QUESTION||'What are your opening hours?'),
  expect:String(env.SMOKE_EXPECT||''),contactEmail:String(env.SMOKE_CONTACT_EMAIL||'smoke-test@detent.invalid'),
  skip:new Set(String(env.SMOKE_SKIP||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean)),allowAny:String(env.SMOKE_ALLOW_ANY_WORKSPACE||'')==='yes',
  sdpFile:String(env.SMOKE_VOICE_SDP_FILE||''),jsonOut:String(env.SMOKE_JSON_OUT||''),timeoutMs:Number(env.SMOKE_TIMEOUT_MS||30000)};
 const missing=[['SMOKE_BASE_URL',settings.base],['SMOKE_WORKSPACE_KEY',settings.key],['SMOKE_HOST_ORIGIN',settings.hostOrigin]].filter(([,v])=>!v).map(([n])=>n);
 return {settings,missing};
}
export const mask=value=>{const s=String(value||'');return s.length<=10?'***':s.slice(0,7)+'…'+s.slice(-3);};

// A WebRTC offer with one audio track and the events channel, as a browser sends it. Random ICE and fingerprint
// values: the provider answers it, but nothing ever connects, so no audio flows. CRLF line endings, as SDP requires.
export function syntheticOffer(){
 const hex=n=>randomBytes(n).toString('hex'),fingerprint=randomBytes(32).toString('hex').toUpperCase().match(/../g).join(':');
 const ufrag=hex(2),pwd=randomBytes(18).toString('base64url').slice(0,24);
 const common=['c=IN IP4 0.0.0.0','a=ice-ufrag:'+ufrag,'a=ice-pwd:'+pwd,'a=ice-options:trickle','a=fingerprint:sha-256 '+fingerprint,'a=setup:actpass'];
 return ['v=0','o=- '+BigInt('0x'+hex(7)).toString()+' 2 IN IP4 127.0.0.1','s=-','t=0 0','a=group:BUNDLE 0 1','a=msid-semantic: WMS',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',...common,'a=rtcp:9 IN IP4 0.0.0.0','a=mid:0','a=sendrecv','a=rtcp-mux','a=rtpmap:111 opus/48000/2','a=fmtp:111 minptime=10;useinbandfec=1',
  'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',...common,'a=mid:1','a=sctp-port:5000','a=max-message-size:262144',''].join('\r\n');
}

// One timing against a budget: PASS within it, FAIL above it. A missing timing is a FAIL.
export function timing(name,ms,budget,{note=''}={}){
 if(!Number.isFinite(ms))return {name,status:'FAIL',ms:null,budget_ms:budget,detail:'no timing recorded'+(note?'; '+note:'')};
 return {name,status:ms<=budget?'PASS':'FAIL',ms:Math.round(ms),budget_ms:budget,detail:note};
}

export async function runSmoke(settings,{fetchImpl=fetch,log=console.log,sleep=ms=>new Promise(r=>setTimeout(r,ms))}={}){
 const results=[],add=r=>{results.push(r);log(line(r));return r;};
 const base=settings.base,host=settings.hostOrigin,key=settings.key,limit=settings.timeoutMs;
 const call=async(path,{method='POST',body,headers={}}={})=>{
  const started=performance.now();
  try{
   const response=await fetchImpl(base+path,{method,headers:{...(body?{'content-type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(limit)});
   let data={};try{data=await response.json();}catch{}
   return {status:response.status,data,ms:performance.now()-started};
  }catch(error){return {status:0,data:{error:error?.name==='TimeoutError'?'timed out':'could not connect'},ms:performance.now()-started};}
 };
 const fn=(name,body,headers)=>call('/api/functions/'+name,{body,headers});
 const reason=r=>r.status?('HTTP '+r.status+(r.data?.error?': '+String(r.data.error).slice(0,160):'')):String(r.data?.error||'no response');
 let simulated=false,businessName='';

 // 1. Health.
 const live=await call('/api/health/live',{method:'GET'});
 add({name:'health: live',status:live.status===200&&live.data?.status==='ok'?'PASS':'FAIL',ms:Math.round(live.ms),detail:live.status===200?'':reason(live)});
 const ready=await call('/api/health/ready',{method:'GET'});
 const caps=Array.isArray(ready.data?.capabilities)?ready.data.capabilities:[];
 add({name:'health: ready',status:ready.status===200&&ready.data?.status==='ready'&&caps.includes('callbacks-v1')?'PASS':'FAIL',ms:Math.round(ready.ms),detail:ready.status===200?caps.length+' capabilities reported':reason(ready)});

 // 2. Widget configuration.
 const onOff=await call('/api/widget-config?fresh=1&key='+encodeURIComponent(key),{method:'GET'});
 add({name:'widget: on/off check',status:onOff.status===200&&onOff.data?.status==='on'?'PASS':'FAIL',ms:Math.round(onOff.ms),detail:onOff.status===200?'assistant is '+onOff.data?.status:reason(onOff)});
 const config=await fn('getWidgetConfig',{key,hostOrigin:host});
 const c=config.data?.config||{};businessName=String(c.businessName||'');
 add({name:'widget: configuration',status:config.status===200&&config.data?.status==='on'&&!!businessName?'PASS':'FAIL',ms:Math.round(config.ms),
  detail:config.status===200?'workspace "'+businessName+'", key '+mask(key):reason(config)+' (is '+host+' an allowed website for this workspace?)'});
 if(config.status===200){
  const extras=[c.commerce?'Shop and payments is on':'',c.proactive?'proactive messages are on':''].filter(Boolean);
  add({name:'widget: day-one scope',status:extras.length?'FAIL':'PASS',detail:extras.length?extras.join('; ')+' (day one ships with these off)':'Shop and payments off, proactive messages off'});
  add({name:'widget: voice ready',status:c.voiceEnabled&&c.voiceReady?'PASS':'WARN',detail:c.voiceEnabled?(c.voiceReady?'voice on, provider configured':'voice on, but no provider key is configured'):'voice is not enabled for this workspace'});
 }
 const testWorkspace=TEST_WORKSPACE_MARK.test(businessName)||settings.allowAny;

 // 3. A typed chat turn through Live (the widget's protocol: earlyAnswer, then the same turn resent until recorded).
 const turnId=randomUUID().replace(/-/g,'').slice(0,32),visitorId='smoke'+randomUUID().slice(0,8);
 const body={key,message:settings.question,turnId,visitorId,inputMode:'text',earlyAnswer:true,hostOrigin:host};
 const t0=performance.now();let firstText=NaN,answerAt=NaN,fullAt=NaN,answer='',data={},status=0,responseClass='',chatError='';
 let session={conversationId:'',sessionToken:''};
 try{
  let r=await fn('chatWithAgent',body);status=r.status;data=r.data;
  for(;;){
   if(status>=400&&status!==409){chatError=reason(r);break;}
   const text=typeof data?.answer==='string'?data.answer.trim():'';
   if(text&&!Number.isFinite(firstText))firstText=performance.now()-t0;
   if(text&&data.holding!==true&&data.answerStatus!=='holding'&&!Number.isFinite(answerAt)){answerAt=performance.now()-t0;}
   if(data?.conversationId){session={conversationId:data.conversationId,sessionToken:data.sessionToken||session.sessionToken};body.conversationId=session.conversationId;body.sessionToken=session.sessionToken;}
   if(data?.simulated)simulated=true;
   if(status===200&&data&&!data.partial&&data.answer!==undefined){fullAt=performance.now()-t0;answer=String(data.answer||'');responseClass=String(data.responseClass||'');if(!Number.isFinite(answerAt)&&answer)answerAt=fullAt;break;}
   if(performance.now()-t0>limit){chatError='no complete reply within '+limit+' ms';break;}
   await sleep(150);
   r=await fn('chatWithAgent',{...body,earlyAnswer:false});status=r.status;data=r.data;
   if(status===409&&/still being answered|in progress/i.test(String(data?.error||'')))status=202;
  }
 }catch(error){chatError=String(error?.message||error);}
 const provider=simulated?' (SIMULATED provider: engineering timing only, not Live latency)':'';
 const instant=responseClass==='instant';
 const expectOk=!settings.expect||answer.toLowerCase().includes(settings.expect.toLowerCase());
 add({name:'chat: reply through Live',status:!chatError&&answer&&expectOk?'PASS':'FAIL',
  detail:chatError||(!answer?'empty reply':!expectOk?'reply does not contain "'+settings.expect+'"':'"'+answer.replace(/\s+/g,' ').slice(0,120)+(answer.length>120?'…':'')+'"'+(responseClass?' ['+responseClass+']':''))+provider});
 add(timing('chat: first words on screen',firstText,BUDGETS.voice_ack,{note:'acknowledgement budget (holding line or answer)'+provider}));
 const answerBudget=instant?BUDGETS.text_simple:BUDGETS.text_grounded,target=instant?DEADLINE.instant:DEADLINE.verified;
 const a=timing('chat: answer on screen',answerAt,answerBudget,{note:(instant?'simple':'grounded')+' answer budget; PERF-01 target '+target+' ms'+provider});
 if(a.status==='PASS'&&a.ms>target)a.status='WARN';add(a);
 add(timing('chat: full reply recorded',fullAt,answerBudget,{note:'complete turn saved'+provider}));

 // 4. Live voice session start (no audio).
 if(settings.skip.has('voice'))add({name:'voice: session start',status:'SKIP',detail:'skipped by SMOKE_SKIP'});
 else{
  const sdp=settings.sdpFile?readFileSync(settings.sdpFile,'utf8'):syntheticOffer();
  const v=await fn('manageLiveVoice',{action:'start',key,hostOrigin:host,visitorId,sdp,device:{class:'desktop'}});
  const issued=v.status===200&&typeof v.data?.id==='string'&&typeof v.data?.secret==='string'&&String(v.data?.sdp||'').startsWith('v=0');
  if(issued){
   add({name:'voice: session start',status:'PASS',ms:Math.round(v.ms),detail:'Live voice session issued ('+(v.data.voiceProvider||'live')+'); no audio sent'});
   const stop=await fn('manageLiveVoice',{action:'stop',key,hostOrigin:host,id:v.data.id,secret:v.data.secret,conversationId:v.data.conversationId,sessionToken:v.data.sessionToken});
   add({name:'voice: session stop',status:stop.status===200?'PASS':'WARN',ms:Math.round(stop.ms),detail:stop.status===200?'stopped':reason(stop)+' (the session ends by itself)'});
  }else if(simulated&&v.status===503)add({name:'voice: session start',status:'SKIP',ms:Math.round(v.ms),detail:'no OpenAI key on a simulated provider: '+reason(v)});
  else add({name:'voice: session start',status:'FAIL',ms:Math.round(v.ms),detail:reason(v)});
 }

 // 5 and 6. Talk to a person, callback times and a callback request.
 if(settings.skip.has('callback'))add({name:'callback: request',status:'SKIP',detail:'skipped by SMOKE_SKIP'});
 else if(!testWorkspace)add({name:'callback: request',status:'SKIP',detail:'workspace name does not contain "Detent test"; set SMOKE_ALLOW_ANY_WORKSPACE=yes only for another test workspace'});
 else{
  const start=await fn('manageCallbacks',{action:'start',key,hostOrigin:host});
  const s={conversationId:start.data?.conversationId,sessionToken:start.data?.sessionToken};
  const person=start.status===200?await fn('manageCallbacks',{action:'personRequest',key,hostOrigin:host,...s,channel:'text'}):start;
  add({name:'callback: talk to a person',status:person.status===200?'PASS':'FAIL',ms:Math.round(person.ms),detail:person.status===200?'route '+person.data?.route:reason(person)});
  const context=await fn('manageCallbacks',{action:'context',key,hostOrigin:host,...s});
  const av=await fn('manageCallbacks',{action:'availability',key,hostOrigin:host,...s});
  const slots=Array.isArray(av.data?.slots)?av.data.slots:[];
  add({name:'callback: open times listed',status:av.status!==200?'FAIL':slots.length?'PASS':'WARN',ms:Math.round(av.ms),
   detail:av.status!==200?reason(av):slots.length?slots.length+' times, first '+slots[0].label+' ('+(av.data.timezone||'')+')':'no times offered: '+(av.data?.reason||'check Calendar working hours and Publish callback changes')});
  const fields=Array.isArray(context.data?.config?.fields)?context.data.config.fields:[];
  // Required extra questions get a plain test answer so the request can be saved.
  const answers=Object.fromEntries(fields.filter(f=>f.required).map(f=>[f.key,f.type==='yes_no'?false:f.type==='multi_select'?[f.options?.[0]].filter(Boolean):['single_select'].includes(f.type)?f.options?.[0]:f.type==='date'?new Date(Date.now()+30*86400000).toISOString().slice(0,10):'Smoke test']));
  const submit=await fn('manageCallbacks',{action:'submit',key,hostOrigin:host,...s,name:'Smoke Test',email:settings.contactEmail,phone:'07700 900123',
   details:'Automated go-live smoke test. Please ignore and close.',preferredTime:'Smoke test, no call needed',answers,start:'',idempotencyKey:randomUUID(),consent:true,confirmed:true,marketingOptIn:false});
  add({name:'callback: request saved',status:submit.status===200&&submit.data?.requestId?'PASS':'FAIL',ms:Math.round(submit.ms),detail:submit.status===200?'status '+submit.data?.status+'; find "Smoke Test" in Leads and close it':reason(submit)});
 }

 // Staff sign-in, shared by the Outlook and kill switch checks (once per run; signed out at the end).
 let login=null;
 const signIn=async()=>{
  if(!login){const r=await call('/api/auth/login',{body:{email:settings.adminEmail,password:settings.adminPassword}});login={...r,token:r.data?.access_token||'',staff:r.data?.user?.role==='admin'};
   if(r.status!==200||!login.token)add({name:'staff sign in',status:'FAIL',ms:Math.round(r.ms),detail:reason(r)});}
  return login.token?login:null;
 };
 const canSignIn=!!(settings.adminEmail&&settings.adminPassword&&settings.workspaceId);

 // Outlook (Microsoft 365) calendar connection: is the Microsoft app configured on this server? Reads only the
 // existing configured flag (MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET present); no value is ever returned or shown.
 if(settings.skip.has('outlook'))add({name:'Outlook configured',status:'SKIP',detail:'skipped by SMOKE_SKIP'});
 else{
  let configured=null,how='';
  const staff=canSignIn?await signIn():null;
  if(staff){const r=await fn('manageCallbacks',{action:'getConfig',workspaceId:settings.workspaceId},{authorization:'Bearer '+staff.token});
   const outlook=(Array.isArray(r.data?.connections)?r.data.connections:[]).find(c=>c.provider==='outlook');
   if(r.status===200&&outlook){configured=outlook.configured===true;how=outlook.connected?'; this staff account has a calendar connected':'';}}
  if(configured===null){
   // Without a sign-in: the connection start answers 503 "not configured" before it asks anyone to sign in.
   const started=performance.now();let status=0;
   try{status=(await fetchImpl(base+'/api/oauth/outlook/start',{method:'GET',redirect:'manual',signal:AbortSignal.timeout(limit)})).status;}catch{}
   if(status===503)configured=false;else if(status===401||status===302)configured=true;
   how+=' (checked without signing in, '+Math.round(performance.now()-started)+' ms)';
  }
  add({name:'Outlook configured',status:configured===null?'FAIL':configured?'PASS':'WARN',detail:configured===null?'could not tell':'Outlook configured: '+(configured?'yes':'no')+how+(configured?'':'. Set MICROSOFT_CLIENT_ID and MICROSOFT_CLIENT_SECRET (runbook section 16)')});
 }

 // 7. Kill switch on the test workspace.
 if(settings.skip.has('killswitch'))add({name:'kill switch',status:'SKIP',detail:'skipped by SMOKE_SKIP'});
 else if(!canSignIn)add({name:'kill switch',status:'SKIP',detail:'set SMOKE_ADMIN_EMAIL, SMOKE_ADMIN_PASSWORD and SMOKE_WORKSPACE_ID to test it'});
 else if(!testWorkspace)add({name:'kill switch',status:'SKIP',detail:'refused: workspace name does not contain "Detent test"'});
 else{
  const staff=await signIn();
  if(staff){
   const token=staff.token,auth={authorization:'Bearer '+token},action=staff.staff?'setDetent':'setCustomer',label=staff.staff?'Detent switch':'customer switch';
   const set=on=>fn('manageAssistantSwitch',{action,workspaceId:settings.workspaceId,on,confirm:true,reason:'Go-live smoke test'},auth);
   const waitFor=async want=>{const t=performance.now();while(performance.now()-t<SWITCH_BUDGET_MS){const r=await call('/api/widget-config?fresh=1&key='+encodeURIComponent(key),{method:'GET'});if(r.data?.status===want)return performance.now()-t;await sleep(1000);}return NaN;};
   let switchedOff=false;
   try{
    const off=await set(false);switchedOff=off.status===200;
    add({name:'kill switch: off ('+label+')',status:switchedOff&&off.data?.switches?.on===false?'PASS':'FAIL',ms:Math.round(off.ms),detail:switchedOff?'':reason(off)});
    if(switchedOff){
     add(timing('kill switch: widget reports off',await waitFor('off'),SWITCH_BUDGET_MS,{note:'reaches websites within 60 s'}));
     const refused=await fn('chatWithAgent',{key,message:'Hello',turnId:randomUUID().replace(/-/g,'').slice(0,32),visitorId,inputMode:'text',hostOrigin:host});
     add({name:'kill switch: chat refused',status:refused.status===403&&/switched off/i.test(String(refused.data?.error||''))?'PASS':'FAIL',ms:Math.round(refused.ms),detail:reason(refused)});
    }
   }finally{
    if(switchedOff){
     const on=await set(true);
     add({name:'kill switch: back on',status:on.status===200&&on.data?.switches?.on===true?'PASS':'FAIL',ms:Math.round(on.ms),detail:on.status===200?'':reason(on)+' SWITCH IT BACK ON BY HAND in Command Centre'});
     add(timing('kill switch: widget reports on',await waitFor('on'),SWITCH_BUDGET_MS));
    }
   }
  }
 }
 // 8. Saved settings reach the assistant (screen action audit, 09/12/2026): a voice saved by Detent staff is the voice
 // of the next live call, and a saved chat button colour reaches the website. Each value is put back afterwards.
 if(settings.skip.has('settings'))add({name:'settings reach assistant',status:'SKIP',detail:'skipped by SMOKE_SKIP'});
 else if(!canSignIn)add({name:'settings reach assistant',status:'SKIP',detail:'set SMOKE_ADMIN_EMAIL, SMOKE_ADMIN_PASSWORD and SMOKE_WORKSPACE_ID to test it'});
 else if(!testWorkspace)add({name:'settings reach assistant',status:'SKIP',detail:'refused: workspace name does not contain "Detent test"'});
 else{
  const staff=await signIn();
  if(staff?.staff){
   const auth={authorization:'Bearer '+staff.token},ws=settings.workspaceId;
   // Voice: save a different voice, start a call, read the voice the call was opened with, then put the old one back.
   if(settings.skip.has('voice'))add({name:'settings: voice reaches calls',status:'SKIP',detail:'skipped by SMOKE_SKIP'});
   else{
    const prefs=await fn('configureTenantPreferences',{action:'get',workspaceId:ws},auth);
    // shimmer and alloy are offered by every speech model and by live calls, so the save is never refused for the model.
    // The voice live calls use now is read from a first call, as it can differ from the stored assistant voice.
    const probe=await fn('manageLiveVoice',{action:'start',key,hostOrigin:host,visitorId:'smoke'+randomUUID().slice(0,8),sdp:syntheticOffer(),device:{class:'desktop'}});
    if(probe.status===200&&probe.data?.id)await fn('manageLiveVoice',{action:'stop',key,hostOrigin:host,id:probe.data.id,secret:probe.data.secret,conversationId:probe.data.conversationId,sessionToken:probe.data.sessionToken});
    const before=String(prefs.data?.settings?.voice_name||'coral'),beforeLive=String(probe.data?.voice||''),wanted=[before,beforeLive].includes('shimmer')?'alloy':'shimmer';
    const saved=await fn('configureTenantAI',{workspaceId:ws,settings:{voice_name:wanted},voiceChanged:true},auth);
    try{
     if(saved.status!==200)add({name:'settings: voice reaches calls',status:'FAIL',ms:Math.round(saved.ms),detail:'save: '+reason(saved)});
     else{
      const v=await fn('manageLiveVoice',{action:'start',key,hostOrigin:host,visitorId:'smoke'+randomUUID().slice(0,8),sdp:syntheticOffer(),device:{class:'desktop'}});
      if(v.status===200&&v.data?.id){
       add({name:'settings: voice reaches calls',status:v.data.voice===wanted?'PASS':'FAIL',ms:Math.round(v.ms),detail:'saved '+wanted+', call opened with '+(v.data.voice||'an unreported voice')});
       await fn('manageLiveVoice',{action:'stop',key,hostOrigin:host,id:v.data.id,secret:v.data.secret,conversationId:v.data.conversationId,sessionToken:v.data.sessionToken});
      }else add({name:'settings: voice reaches calls',status:simulated&&v.status===503?'SKIP':'FAIL',ms:Math.round(v.ms),detail:reason(v)});
     }
    }finally{
     if(saved.status===200){const back=await fn('configureTenantAI',{workspaceId:ws,settings:{voice_name:before},voiceChanged:true},auth);
      // The live call voice is put back too, where it differed from the assistant voice.
      const backLive=back.status===200&&beforeLive&&beforeLive!==before?await fn('configureTenantPreferences',{action:'save',workspaceId:ws,settings:{realtime_voice_name:beforeLive}},auth):back;
      if(back.status!==200||backLive.status!==200)add({name:'settings: voice put back',status:'FAIL',detail:reason(back.status!==200?back:backLive)+'. SET THE VOICE BACK TO '+before.toUpperCase()+(beforeLive&&beforeLive!==before?' (live calls: '+beforeLive.toUpperCase()+')':'')+' in Command Centre'});}
    }
   }
   // Chat button colour: save a test colour, wait for the website's status check to report it, then put it back.
   const widget=async()=>(await call('/api/widget-config?fresh=1&key='+encodeURIComponent(key),{method:'GET'})).data||{};
   const was=String((await widget()).accentColour||'');
   if(!/^#[0-9a-f]{6}$/i.test(was))add({name:'settings: colour reaches website',status:'SKIP',detail:'the status check reports no colour to restore afterwards'});
   else{
    const test=was.toLowerCase()==='#123456'?'#654321':'#123456';
    const saved=await fn('updateAgentSettings',{workspaceId:ws,settings:{accent_colour:test}},auth);
    try{
     if(saved.status!==200)add({name:'settings: colour reaches website',status:'FAIL',ms:Math.round(saved.ms),detail:'save: '+reason(saved)});
     else{const t=performance.now();let seen=NaN;while(performance.now()-t<SWITCH_BUDGET_MS){if(String((await widget()).accentColour||'').toLowerCase()===test){seen=performance.now()-t;break;}await sleep(1000);}
      add(timing('settings: colour reaches website',seen,SWITCH_BUDGET_MS,{note:'chat button colour'}));}
    }finally{
     if(saved.status===200){const back=await fn('updateAgentSettings',{workspaceId:ws,settings:{accent_colour:was}},auth);
      if(back.status!==200)add({name:'settings: colour put back',status:'FAIL',detail:reason(back)+'. SET THE COLOUR BACK TO '+was+' in Command Centre'});}
    }
   }
  }else if(staff)add({name:'settings reach assistant',status:'SKIP',detail:'needs a Detent staff sign-in'});
 }
 if(login?.token)await call('/api/auth/logout',{body:{},headers:{authorization:'Bearer '+login.token}}).catch(()=>{});

 const failed=results.filter(r=>r.status==='FAIL').length,warned=results.filter(r=>r.status==='WARN').length;
 return {base,workspace:businessName,simulated_provider:simulated,started_at:new Date().toISOString(),results,failed,warned,passed:failed===0};
}

export const line=r=>(r.status.padEnd(5)+r.name.padEnd(36)+(r.ms!=null&&r.ms!==undefined?(String(r.ms)+' ms').padStart(9):''.padStart(9))+(r.budget_ms?(' / '+r.budget_ms+' ms').padEnd(12):''.padEnd(12))+'  '+(r.detail||'')).trimEnd();

async function main(){
 const {settings,missing}=readSettings();
 if(missing.length){console.error('Missing settings: '+missing.join(', ')+'. See the top of scripts/smoke-prod.mjs.');process.exit(2);}
 console.log('Detent Engage smoke test: '+settings.base+' at '+new Date().toLocaleString('en-GB',{timeZone:'Europe/London'})+'\n'+'RESULT'.padEnd(5)+' CHECK'.padEnd(37)+'TIME'.padStart(9)+' / BUDGET');
 const report=await runSmoke(settings);
 console.log('\n'+(report.passed?'PASS':'FAIL')+': '+report.results.filter(r=>r.status==='PASS').length+' passed, '+report.failed+' failed, '+report.warned+' warnings, '+report.results.filter(r=>r.status==='SKIP').length+' skipped.'+(report.simulated_provider?' Simulated provider: the timings are not Live latency.':''));
 if(settings.jsonOut)writeFileSync(settings.jsonOut,JSON.stringify(report,null,1));
 process.exitCode=report.passed?0:1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();
