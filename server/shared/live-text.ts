// ChatGPT Live for typed chat (v0.14): one Realtime session per conversation, in text mode, kept open between messages
// so each reply starts at once. A session closes after IDLE_MS without a message; the next message opens a new one and
// replays the recent conversation into it, so a restart or an idle close loses nothing. Server-side only: the API key
// never reaches the browser, and nothing from one conversation is ever sent to another conversation's session.
import {liveModel,runTurn,TOOLS} from './live-brain.ts';

export const IDLE_MS=3*60*1000;
export const TURN_TIMEOUT_MS=20_000;
export const HISTORY_REPLAY=16;

type Session={send:(event:any)=>void,nextDone:()=>Promise<any>,close:()=>void,lastUsed:number,busy:Promise<any>,closed:boolean,responses?:number,seen?:Set<string>,onUsage?:(usage:any)=>void};
const sessions=new Map<string,Session>();
// v0.7 live: a session being opened, so a second message (a widget retry, or text overlapping voice) waits for the same
// connection instead of opening another that would never be closed.
const opening=new Map<string,Promise<Session>>();

// Opens a Realtime WebSocket in text mode. Socket is injectable for tests.
// toolDefinitions: extra tools registered for this workspace (v0.7 Detent Actions), offered after the four lookups.
export async function openTextSession({apiKey,instructions,Socket,model=liveModel(),timeoutMs=8000,toolDefinitions=[]}:{apiKey:string,instructions:string,Socket?:any,model?:string,timeoutMs?:number,toolDefinitions?:any[]}):Promise<Session>{
 const WS=Socket||(await import('ws')).default;
 const socket=new WS('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+apiKey},handshakeTimeout:timeoutMs,maxPayload:4*1024*1024});
 const done:any[]=[],waiting:{resolve:(v:any)=>void,reject:(e:any)=>void}[]=[];let failure:any=null,closed=false,responses=0;
 // v0.7 live: the session is marked closed when OpenAI, a proxy or the network ends it, so the next turn opens a new one.
 const holder:{session?:Session}={};
 const fail=(error:any)=>{failure=error;for(const w of waiting.splice(0))w.reject(error);};
 socket.on('message',(bytes:any)=>{
  let event:any;try{event=JSON.parse(String(bytes));}catch{return;}
  if(event.type==='response.done'){responses++;if(holder.session)holder.session.responses=responses;
   // v0.7 fix-staff (scope audit gap 14): each response's provider usage goes to the turn that asked for it.
   if(event.response?.usage)try{holder.session?.onUsage?.(event.response.usage);}catch{}
   const w=waiting.shift();if(w)w.resolve(event);else done.push(event);}
  else if(event.type==='error'&&event.error?.type!=='invalid_request_error'){fail(Error('Live error'));}
 });
 socket.on('error',()=>{if(holder.session)holder.session.closed=true;fail(Error('Live connection error'));});
 socket.on('close',()=>{closed=true;if(holder.session)holder.session.closed=true;fail(Error('Live connection closed'));});
 await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Live connection timed out')),timeoutMs);(timer as any).unref?.();
  socket.once('open',()=>{clearTimeout(timer);resolve();});socket.once('error',(e:any)=>{clearTimeout(timer);reject(e);});});
 const send=(event:any)=>{if(!closed)socket.send(JSON.stringify(event));};
 send({type:'session.update',session:{type:'realtime',instructions,tools:[...TOOLS,...toolDefinitions],tool_choice:'auto',output_modalities:['text']}});
 const session:Session={send,closed,lastUsed:Date.now(),busy:Promise.resolve(),responses,seen:new Set<string>(),
  nextDone:()=>{if(failure)return Promise.reject(failure);if(done.length)return Promise.resolve(done.shift());return new Promise((resolve,reject)=>waiting.push({resolve,reject}));},
  close:()=>{session!.closed=true;closed=true;try{socket.close();}catch{}},
 };
 holder.session=session;
 return session;
}

const timeout=<T>(work:Promise<T>,ms:number)=>new Promise<T>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Live reply timed out')),ms);(timer as any).unref?.();work.then(v=>{clearTimeout(timer);resolve(v);},e=>{clearTimeout(timer);reject(e);});});

const toolKey=(definitions:any)=>(Array.isArray(definitions)?definitions:[]).map((d:any)=>String(d?.name||'')).join(',');
const itemFor=(message:any)=>{const text=String(message?.content||'').trim();if(!text)return null;
 return message.role==='visitor'?{type:'message',role:'user',content:[{type:'input_text',text}]}:{type:'message',role:'assistant',content:[{type:'output_text',text}]};};
// v0.7 live: turns this session did not answer itself (an instant reply, a guard, a handover or content-email turn, a
// voice call) are sent into it before the new message, as stored, so Live knows what the visitor was told. A visitor
// message Live already has (replayed, or one it answered) is skipped together with Live's own reply to it.
export function unseenHistory(history:any[],seen:Set<string>){
 const out:any[]=[];let outside=false;
 for(const message of history){
  const id=String(message?.id||'');
  if(message?.role==='visitor'){outside=!!id&&!seen.has(id);if(outside)out.push(message);}
  else if(outside)out.push(message);
  if(id)seen.add(id);
 }
 return out;
}
// The stored messages as Realtime conversation items (voice uses this when a call starts part-way through a conversation).
export const historyEvents=(messages:any[])=>(Array.isArray(messages)?messages:[]).slice(-HISTORY_REPLAY).map(itemFor).filter(Boolean).map(item=>({type:'conversation.item.create',item}));
const connectionLost=(error:any)=>/Live connection (?:closed|error)/.test(String(error?.message||''));

// One typed turn. history: earlier messages of THIS conversation only ({id?,role:'visitor'|'agent',content}).
// userMessageId: the stored visitor message this turn answers, so a later turn knows Live already has it.
export async function liveTextTurn({conversationId,apiKey,instructions,history=[],userText,userMessageId='',tools,onHolding=(_text:string)=>{},open=openTextSession,now=Date.now,toolDefinitions,onUsage}:{conversationId:string,apiKey:string,instructions:string,
 history?:{id?:string,role:string,content:string}[],userText:string,userMessageId?:string,tools:(name:string,args:any)=>Promise<any>,onHolding?:(text:string)=>void,open?:typeof openTextSession,now?:()=>number,toolDefinitions?:any[],onUsage?:(usage:any)=>void}){
 sweep(now());
 const recent=history.slice(-HISTORY_REPLAY);
 const connect=async()=>{
  let session=sessions.get(conversationId);
  if(session&&!session.closed){
   // v0.7 live: the tools list is sent again only when this workspace's extra tools changed, not on every turn; the
   // instructions only when they changed.
   const key=toolKey(toolDefinitions),changed=key!==((session as any).toolKey??'');(session as any).toolKey=key;
   if(changed||(session as any).instructions!==instructions)session.send({type:'session.update',session:{type:'realtime',instructions,...(changed?{tools:[...TOOLS,...(toolDefinitions||[])]}:{})}});
   (session as any).instructions=instructions;
   for(const message of unseenHistory(recent,session.seen||(session.seen=new Set()))){const item=itemFor(message);if(item)session.send({type:'conversation.item.create',item});}
   return session;
  }
  if(session)sessions.delete(conversationId);
  let pending=opening.get(conversationId);
  if(!pending){
   pending=open({apiKey,instructions,...(toolDefinitions?.length?{toolDefinitions}:{})}).then(created=>{
    sessions.set(conversationId,created);
    created.seen=created.seen||new Set();
    for(const message of recent){const item=itemFor(message);if(item)created.send({type:'conversation.item.create',item});if(message?.id)created.seen.add(String(message.id));}
    (created as any).toolKey=toolKey(toolDefinitions);(created as any).instructions=instructions;
    return created;
   }).finally(()=>opening.delete(conversationId));
   opening.set(conversationId,pending);
   return pending;
  }
  // Another message opened this conversation's session a moment ago: use it once it is ready.
  await pending;return connect();
 };
 const attempt=async(retry:boolean):Promise<any>=>{
  const current=await connect();current.onUsage=onUsage;
  const before=current.responses||0;
  // One turn at a time per conversation.
  const result=current.busy.catch(()=>{}).then(()=>timeout(runTurn({send:current.send,nextDone:current.nextDone,userText,tools,onHolding}),TURN_TIMEOUT_MS));
  current.busy=result.catch(()=>{});current.lastUsed=now();
  try{const value=await result;if(userMessageId)current.seen?.add(String(userMessageId));return value;}
  catch(error){
   current.close();if(sessions.get(conversationId)===current)sessions.delete(conversationId);
   // v0.7 live: a connection that was lost before Live replied (closed by OpenAI, a proxy or the network while the
   // visitor was reading) is reopened once, with the conversation replayed, instead of failing the visitor's message.
   if(retry&&connectionLost(error)&&(current.responses||0)===before)return attempt(false);
   throw error;
  }
 };
 return attempt(true);
}

export function sweep(at=Date.now()){for(const [id,session] of sessions)if(session.closed||at-session.lastUsed>IDLE_MS){session.close();sessions.delete(id);}}
export const openLiveSessions=()=>sessions.size;
export function closeLiveTextSessions(){for(const session of sessions.values())session.close();sessions.clear();opening.clear();}
