// ChatGPT Live for typed chat (v0.14): one Realtime session per conversation, in text mode, kept open between messages
// so each reply starts at once. A session closes after IDLE_MS without a message; the next message opens a new one and
// replays the recent conversation into it, so a restart or an idle close loses nothing. Server-side only: the API key
// never reaches the browser, and nothing from one conversation is ever sent to another conversation's session.
import {liveModel,runTurn,TOOLS} from './live-brain.ts';

export const IDLE_MS=3*60*1000;
export const TURN_TIMEOUT_MS=20_000;
export const HISTORY_REPLAY=16;

type Session={send:(event:any)=>void,nextDone:()=>Promise<any>,close:()=>void,lastUsed:number,busy:Promise<any>,closed:boolean,workspaceId?:string,visitorKey?:string,inFlight?:number};
const sessions=new Map<string,Session>();

// v0.7 limits: our own caps never turn a genuine visitor away. Per customer there is no cap on open Live text sockets by
// default (each customer is designed for 5,000 simultaneous typed conversations); staff are alerted once a day when a
// customer reaches ENGAGE_LIVE_TEXT_ALERT (default 4,000, 80%) in one process. ENGAGE_LIVE_TEXT_PER_CUSTOMER sets an
// optional cap (0 or unset: none). Per visitor, ENGAGE_LIVE_TEXT_PER_VISITOR (default 2): the least recently used idle
// socket is closed first, and its conversation loses nothing (the next message replays its history into a new socket).
// Only one visitor holding more busy conversations than that at once (a script) is refused.
export const liveTextCaps=(env:any=process.env)=>({customer:Math.max(0,Math.floor(Number(env.ENGAGE_LIVE_TEXT_PER_CUSTOMER))||0),visitor:Math.max(1,Math.floor(Number(env.ENGAGE_LIVE_TEXT_PER_VISITOR))||2),
 alert:Math.max(1,Math.floor(Number(env.ENGAGE_LIVE_TEXT_ALERT))||4000)});
export function makeRoom(workspaceId:string,visitorKey:string,caps=liveTextCaps()){
 const open=(match:(s:Session)=>boolean)=>[...sessions.entries()].filter(([,s])=>!s.closed&&match(s));
 const trim=(match:(s:Session)=>boolean,cap:number)=>{
  let rows=open(match);
  for(const [id,s] of rows.filter(([,s])=>!s.inFlight).sort((a,b)=>a[1].lastUsed-b[1].lastUsed)){if(rows.length<cap)break;s.close();sessions.delete(id);rows=open(match);}
  return rows.length;
 };
 if(visitorKey&&trim(s=>s.workspaceId===workspaceId&&s.visitorKey===visitorKey,caps.visitor)>=caps.visitor)throw Object.assign(Error('Live is busy for this visitor'),{liveBusy:'visitor'});
 if(workspaceId&&caps.customer>0&&trim(s=>s.workspaceId===workspaceId,caps.customer)>=caps.customer)throw Object.assign(Error('Live is busy for this customer'),{liveBusy:'customer'});
 const customerOpen=workspaceId?open(s=>s.workspaceId===workspaceId).length:0;
 if(workspaceId&&customerOpen+1>=caps.alert)void liveTextAlert(workspaceId,customerOpen+1,caps.alert);
 return customerOpen;
}
// Lazily loaded so this module stays free of the database for its unit tests.
async function liveTextAlert(workspaceId:string,open:number,alert:number){
 try{const [{raiseAlert},{entity}]=await Promise.all([import('./usage-limits.ts'),import('../runtime/store.ts')]);
  if(await raiseAlert({entities:{UsageAlert:entity('UsageAlert')}},{id:workspaceId},{kind:'typed_connections',threshold:alert,detail:{open}}))
   console.warn(JSON.stringify({event:'live_text_customer_alert',workspace_id:workspaceId,open,alert}));}catch{}
}
export const openLiveSessionsFor=(workspaceId:string)=>[...sessions.values()].filter(s=>!s.closed&&s.workspaceId===workspaceId).length;

// Opens a Realtime WebSocket in text mode. Socket is injectable for tests.
// toolDefinitions: extra tools registered for this workspace (v0.7 Detent Actions), offered after the four lookups.
export async function openTextSession({apiKey,instructions,Socket,model=liveModel(),timeoutMs=8000,toolDefinitions=[]}:{apiKey:string,instructions:string,Socket?:any,model?:string,timeoutMs?:number,toolDefinitions?:any[]}):Promise<Session>{
 const WS=Socket||(await import('ws')).default;
 const socket=new WS('wss://api.openai.com/v1/realtime?model='+encodeURIComponent(model),{headers:{Authorization:'Bearer '+apiKey},handshakeTimeout:timeoutMs,maxPayload:4*1024*1024});
 const done:any[]=[],waiting:{resolve:(v:any)=>void,reject:(e:any)=>void}[]=[];let failure:any=null,closed=false;
 const fail=(error:any)=>{failure=error;for(const w of waiting.splice(0))w.reject(error);};
 socket.on('message',(bytes:any)=>{
  let event:any;try{event=JSON.parse(String(bytes));}catch{return;}
  if(event.type==='response.done'){const w=waiting.shift();if(w)w.resolve(event);else done.push(event);}
  else if(event.type==='error'&&event.error?.type!=='invalid_request_error'){fail(Error('Live error'));}
 });
 socket.on('error',()=>fail(Error('Live connection error')));
 socket.on('close',()=>{closed=true;fail(Error('Live connection closed'));});
 await new Promise<void>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Live connection timed out')),timeoutMs);(timer as any).unref?.();
  socket.once('open',()=>{clearTimeout(timer);resolve();});socket.once('error',(e:any)=>{clearTimeout(timer);reject(e);});});
 const send=(event:any)=>{if(!closed)socket.send(JSON.stringify(event));};
 send({type:'session.update',session:{type:'realtime',instructions,tools:[...TOOLS,...toolDefinitions],tool_choice:'auto',output_modalities:['text']}});
 const session:Session={send,closed:false,lastUsed:Date.now(),busy:Promise.resolve(),
  nextDone:()=>{if(failure)return Promise.reject(failure);if(done.length)return Promise.resolve(done.shift());return new Promise((resolve,reject)=>waiting.push({resolve,reject}));},
  close:()=>{session.closed=true;closed=true;try{socket.close();}catch{}},
 };
 return session;
}

const timeout=<T>(work:Promise<T>,ms:number)=>new Promise<T>((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('Live reply timed out')),ms);(timer as any).unref?.();work.then(v=>{clearTimeout(timer);resolve(v);},e=>{clearTimeout(timer);reject(e);});});

const toolKey=(definitions:any)=>(Array.isArray(definitions)?definitions:[]).map((d:any)=>String(d?.name||'')).join(',');
// One typed turn. history: earlier messages of THIS conversation only ({role:'visitor'|'agent',content}).
export async function liveTextTurn({conversationId,apiKey,instructions,history=[],userText,tools,onHolding=(_text:string)=>{},open=openTextSession,now=Date.now,toolDefinitions,workspaceId='',visitorKey=''}:{conversationId:string,apiKey:string,instructions:string,
 history?:{role:string,content:string}[],userText:string,tools:(name:string,args:any)=>Promise<any>,onHolding?:(text:string)=>void,open?:typeof openTextSession,now?:()=>number,toolDefinitions?:any[],workspaceId?:string,visitorKey?:string}){
 sweep(now());
 let session=sessions.get(conversationId);
 if(!session||session.closed){
  makeRoom(workspaceId,visitorKey);// v0.7 limits
  session=await open({apiKey,instructions,...(toolDefinitions?.length?{toolDefinitions}:{})});
  session.workspaceId=workspaceId;session.visitorKey=visitorKey;session.inFlight=0;
  sessions.set(conversationId,session);
  for(const message of history.slice(-HISTORY_REPLAY)){
   const text=String(message.content||'').trim();if(!text)continue;
   session.send({type:'conversation.item.create',item:message.role==='visitor'?{type:'message',role:'user',content:[{type:'input_text',text}]}:{type:'message',role:'assistant',content:[{type:'output_text',text}]}});
  }
  (session as any).toolKey=toolKey(toolDefinitions);
 }else{
  // v0.7 live: the tools list is sent again only when this workspace's extra tools changed, not on every turn.
  const key=toolKey(toolDefinitions),changed=key!==((session as any).toolKey??'');(session as any).toolKey=key;
  session.send({type:'session.update',session:{type:'realtime',instructions,...(changed?{tools:[...TOOLS,...(toolDefinitions||[])]}:{})}});
 }
 const current=session;
 // One turn at a time per conversation.
 const result=current.busy.catch(()=>{}).then(()=>timeout(runTurn({send:current.send,nextDone:current.nextDone,userText,tools,onHolding}),TURN_TIMEOUT_MS));
 current.busy=result.catch(()=>{});current.lastUsed=now();current.inFlight=(current.inFlight||0)+1;
 try{return await result;}
 catch(error){current.close();sessions.delete(conversationId);throw error;}
 finally{current.inFlight=Math.max(0,(current.inFlight||1)-1);current.lastUsed=now();}
}

export function sweep(at=Date.now()){for(const [id,session] of sessions)if(session.closed||at-session.lastUsed>IDLE_MS){session.close();sessions.delete(id);}}
export const openLiveSessions=()=>sessions.size;
export function closeLiveTextSessions(){for(const session of sessions.values())session.close();sessions.clear();}
