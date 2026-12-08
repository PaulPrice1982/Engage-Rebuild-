import {createHash,createHmac,randomBytes,timingSafeEqual} from 'node:crypto';
import WebSocket,{WebSocketServer} from 'ws';
import {conversationTurn} from '../functions/converseWithAgent/entry.ts';
import {LIVE_VOICE_ORIGIN} from '../shared/live-voice.ts';
import {voiceCallLimitMs} from '../shared/voice-capacity.ts';
import {bridalSpeechEngine,speechEnginePath} from '../shared/speech-engine.ts';
import {dbContext,entity} from './store.ts';
import {bridalUpstreamHeader,bridalWelcomeVoice,hasBridalUpstreamSecret,matchesBridalUpstreamToken} from './speech-engine-settings.ts';
import {assistantOpening,readAssistantBehaviour} from '../shared/assistant-behaviour.mjs';
import {createApplicationVoiceOutput} from '../shared/eleven-voice-output.ts';
import {elevenSpeech,recordElevenUsage} from '../shared/elevenlabs.ts';
import {PENDING_STATUS,answeredResponse} from '../shared/conversation-turns.ts';

const byConversation = new Map();
const byLease = new Map();
let starting = 0;
const leaseToken = () => randomBytes(24).toString('hex');

export function verifySpeechEngineJwt(value, apiKey, now = Date.now()/1000) {
 if (typeof value !== 'string' || value.length > 4096 || !apiKey) return false;
 // ElevenLabs can send the signed token with an HTTP Bearer prefix.
 const token = value.trim().replace(/^Bearer +/i,'').trim();
 const parts = token.split('.');
 if (parts.length !== 3 || parts.some(part => !/^[\w-]+$/.test(part))) return false;
 try {
  const [header,payload,signature] = parts;
  const decode = value => JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
  const claims = decode(payload);
  if (decode(header).alg !== 'HS256' || claims.iss !== 'https://api.elevenlabs.io/convai/speech-engine' ||
   claims.sub !== 'convai_speech_engine_upstream' || !Number.isFinite(claims.exp) || claims.exp < now-60 ||
   (claims.nbf !== undefined && (!Number.isFinite(claims.nbf) || claims.nbf > now+60))) return false;
  const expected = createHmac('sha256',createHash('sha256').update(apiKey).digest()).update(header+'.'+payload).digest();
  const received = Buffer.from(signature,'base64url');
  return received.length === expected.length && timingSafeEqual(received,expected);
 } catch { return false; }
}

// Each upstream event supersedes outstanding speech immediately. The queue
// serialises changes to Engage's conversation and its versioned booking form.
export function createSpeechEngineTurns({ask,publish,speak,onQuestion,onDone}) {
 let newest = -1, revision = 0, closed = false, queue = Promise.resolve(), inFlight;
 const run = (text,eventId,formVersion?,fieldEdits?) => {
  inFlight?.abort();
  const abort = new AbortController();
  inFlight = abort;
  const current = ++revision;
  const isCurrent = () => !closed && current === revision;
  onQuestion();
  const work = queue.then(async () => {
   if (!isCurrent()) return;
   let reply;
   try {
    reply = await ask(text,{isCurrent,formVersion,fieldEdits,signal:abort.signal,spoken:eventId!==null});
   } catch {
    reply = {answer:'I couldn’t check that just now. Could you try again?',retryable:true};
   }
   if (!isCurrent()) {
    // A booking already accepted by the calendar still needs a visible receipt.
    if (!closed && reply?.bd?.voiceForm?.phase === 'complete') publish(text,reply,true);
    return;
   }
   if (reply?.formEditErrors) { onDone(); return reply; }
   if (reply?.answer) {
    publish(text,reply,false);
    const followUp = reply.bd?.question?.wording?.trim();
    if (eventId !== null) speak(eventId,followUp && !reply.answer.trim().endsWith(followUp)?reply.answer+' '+followUp:reply.answer);
   }
   onDone();
   return reply;
  });
  queue = work.catch(() => undefined);
  return work;
 };
 return {
  transcript(event) {
   if (closed || !Number.isSafeInteger(event.event_id) || event.event_id <= newest ||
       !Array.isArray(event.user_transcript)) return;
   const latest = event.user_transcript.findLast(item => item?.role === 'user');
   if (typeof latest?.content !== 'string' || !latest.content.trim()) return;
   newest = event.event_id;
   return run(latest.content.trim().slice(0,1200),newest);
  },
  answer(text,formVersion,fieldEdits?) { return run(text,null,formVersion,fieldEdits); },
  edit(fieldEdits,formVersion) { return run('Update the selected details.',null,formVersion,fieldEdits); },
  close() { closed = true; revision++; inFlight?.abort(); },
 };
}

export function findSpeechEngine(id,secret,workspaceId,conversationId) {
 const entry = byLease.get(id);
 return entry?.secret === secret && entry.workspaceId === workspaceId && entry.conversationId === conversationId ? entry : null;
}

export async function startSpeechEngine(req,body,auth,conversation,engineId) {
 if (starting+[...byLease.values()].filter(entry => !entry.closed).length >= 2 ||
     [...byLease.values()].some(entry => !entry.closed && entry.conversationId === conversation.id)) {
  throw Error('Voice is busy for this customer. Try again shortly.');
 }
 starting++;
 try {
  const response = await fetch('https://api.elevenlabs.io/v1/convai/conversation/token?agent_id='+encodeURIComponent(engineId),{
   headers:{'xi-api-key':process.env.ELEVENLABS_API_KEY},signal:AbortSignal.timeout(8000),
  });
  if (!response.ok) throw Error('Live voice is unavailable for the configured ElevenLabs account. You can still type your question.');
  const {token,conversation_id:providerId} = await response.json();
  if (typeof token !== 'string' || !token || typeof providerId !== 'string' || !/^conv_[\w-]{1,160}$/.test(providerId) || byConversation.has(providerId)) {
   throw Error('Live voice is unavailable for this ElevenLabs Speech Engine. You can still type your question.');
  }
  if ([...byLease.values()].some(entry => !entry.closed && entry.conversationId === conversation.id)) {
   throw Error('Voice is busy for this customer. Try again shortly.');
  }
  const headers = new Headers(req.headers);
  headers.set('Content-Type','application/json');
  headers.delete('content-length');
  headers.delete('transfer-encoding');
  const entry = {
   id:leaseToken(),secret:leaseToken(),workspaceId:auth.workspace.id,conversationId:conversation.id,
   // The call length is decided here, where the workspace is known; the socket handler below has no auth in scope.
   callLimitMs:voiceCallLimitMs(auth.workspace),
   providerId,closed:false,error:'',voiceState:'starting',seq:0,turns:[],
   formVersion:conversation.voice_form?.version,socket:null,controller:null,timer:null,close:null,
   audio:[],audioError:'',speech:null,ready:null,
  };
  const voiceId=bridalWelcomeVoice()||auth.workspace.elevenlabs_voice_id;
  let welcoming=false,visitorStarted=false;
  entry.speech=createApplicationVoiceOutput({
   speak:(text,signal)=>dbContext.run(undefined,async()=>{
    const model='eleven_flash_v2_5';
    const audio=await elevenSpeech(text,{elevenlabs_voice_id:voiceId,elevenlabs_model:model},{signal:AbortSignal.any([signal,AbortSignal.timeout(5000)])});
    void recordElevenUsage({entities:{AgentUsage:entity('AgentUsage')}},auth.workspace,model,text.length);
    return audio;
   }),
   onAudio:clip=>{entry.audio=[clip];},onError:()=>{},
  });
  entry.ready=()=>{
   if(entry.closed||welcoming||visitorStarted||conversation.message_count||conversation.voice_form||!voiceId||!entry.socket)return;
   welcoming=true;
   void dbContext.run(undefined,async()=>{
    const behaviour=await readAssistantBehaviour({entities:{BDConfigVersion:entity('BDConfigVersion')}},auth.workspace);
    if(!entry.closed&&!visitorStarted)entry.speech.handle({type:'session.commentary.append',content:JSON.stringify({opening:assistantOpening(behaviour)})});
   }).catch(()=>{});
  };
  const ask = (question,control) => dbContext.run(undefined,async () => {
   if (bridalSpeechEngine(body.key,body.hostOrigin) !== engineId) { entry.close(); return null; }
   const request = new Request(req.url,{method:'POST',headers,signal:control.signal,body:JSON.stringify({
    key:body.key,hostOrigin:body.hostOrigin,_pilotSession:body._pilotSession,conversationId:conversation.id,
    sessionToken:body.sessionToken,turnId:'speech_engine_'+leaseToken(),message:question,inputMode:'voice',
    formVersion:control.formVersion??entry.formVersion,fieldEdits:control.fieldEdits,
   })});
   const result = await conversationTurn(request,{...control,settleConfirmation:control.spoken});
   const reply = await result.json();
   if (result.status === 400 && control.fieldEdits) return {formEditErrors:reply.fields||{details:reply.error}};
   if (result.status === 409 || result.status === PENDING_STATUS) {
    const fresh = await entity('Conversation').get(conversation.id);
    entry.formVersion = fresh?.voice_form?.version;
    if (!control.isCurrent()) return null;
   }
   if (result.status === 403) { entry.close(); return null; }
   if (!answeredResponse(result)) throw Error('Voice answer unavailable.');
   if (!reply.knowledgeReview) entry.formVersion = reply.bd?.voiceForm?.version;
   return reply;
  });
  entry.controller = createSpeechEngineTurns({
   ask,onQuestion:()=>{visitorStarted=true;entry.speech.interrupt();entry.audio=[];entry.voiceState='thinking';},onDone:()=>{entry.voiceState=null;},
   publish(question,reply,interrupted) {
    entry.turns.push({question,reply,interrupted,seq:++entry.seq});
    if (entry.turns.length > 12) entry.turns.shift();
   },
   speak(eventId,content) {
    for (const packet of [{content,is_final:false},{content:'',is_final:true}]) {
     if (entry.socket?.readyState === WebSocket.OPEN) entry.socket.send(JSON.stringify({
      type:'agent_response',event_id:eventId,...packet,
     }));
    }
   },
  });
  entry.close = () => {
   if (entry.closed) return;
   entry.closed = true;
   entry.controller.close();
   entry.speech.close();
   entry.audio=[];
   clearTimeout(entry.timer);
   byConversation.delete(providerId);
   entry.socket?.terminate();
   setTimeout(()=>byLease.delete(entry.id),30000).unref();
  };
  byLease.set(entry.id,entry);
  byConversation.set(providerId,entry);
  entry.timer = setTimeout(entry.close,20000);
  entry.timer.unref();
  return {id:entry.id,secret:entry.secret,conversationToken:token,voiceProvider:'elevenlabs-speech-engine',maxDurationMs:voiceCallLimitMs(auth.workspace)};
 } finally { starting--; }
}

export function attachSpeechEngine(server) {
 const upstream = new WebSocketServer({noServer:true,maxPayload:1024*1024,perMessageDeflate:false});
 server.on('upgrade',(req,socket,head) => {
  if (req.url !== speechEnginePath || process.env.PUBLIC_ORIGIN !== LIVE_VOICE_ORIGIN) { socket.destroy(); return; }
  const apiKey=process.env.ELEVENLABS_API_KEY;
  const authenticated=hasBridalUpstreamSecret()
   ?matchesBridalUpstreamToken(req.headers[bridalUpstreamHeader],apiKey)
   :verifySpeechEngineJwt(req.headers['x-elevenlabs-speech-engine-authorization'],apiKey);
  if (!process.env.ELEVENLABS_BRIDAL_SPEECH_ENGINE_ID || !authenticated) {
   socket.end('HTTP/1.1 401 Unauthorized\r\nX-Engage-Speech-Engine: 1\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
   return;
  }
  upstream.handleUpgrade(req,socket,head,ws => {
   let entry;
   const initialize = setTimeout(()=>ws.terminate(),5000);
   initialize.unref();
   ws.on('error',()=>ws.terminate());
   ws.on('close',()=>{clearTimeout(initialize);entry?.close();});
   ws.on('message',bytes => {
    let event;
    try { event = JSON.parse(bytes.toString()); } catch { ws.terminate(); return; }
    if (!entry) {
     const pending = event?.type === 'init' && byConversation.get(event.conversation_id);
     if (!pending || pending.closed || pending.socket) { ws.terminate(); return; }
     clearTimeout(initialize);
     entry = pending;
     entry.socket = ws;
     entry.voiceState = null;
     clearTimeout(entry.timer);
     entry.timer = setTimeout(entry.close,entry.callLimitMs);
     entry.timer.unref();
     entry.ready();
     return;
    }
    if (event?.type === 'ping') ws.send('{"type":"pong"}');
    if (event?.type === 'user_transcript') void entry.controller.transcript(event)?.catch(()=>entry.close());
    if (event?.type === 'close' || event?.type === 'error') entry.close();
   });
  });
 });
 return () => {
  for (const entry of byLease.values()) entry.close();
  for (const ws of upstream.clients) ws.terminate();
  upstream.close();
 };
}
