// Speed step 1: show a typed answer as soon as it is checked, before the follow-up question, qualification and
// storage finish. The widget asks for this with earlyAnswer:true. The turn runs exactly as before; when the chat
// handler releases a checked, grounded answer (the same onAnswerReady release voice already uses), the HTTP reply is
// sent at once with that answer and partial:true, while the turn carries on and records its full result as usual.
// The widget then collects the full result by resending the same turnId: the existing durable-turn replay returns
// the recorded outcome, or "still being answered" until it is ready. No streaming is needed, so nothing depends on a
// proxy passing chunked responses through. Turns without an early answer (clarifications, bookings, handoffs,
// anything not grounded) reply exactly as before.
//
// RC2.1 speed (review F15, 08/12/2026): the resend loop added up to 600 ms (often 1.5 s) between "reply recorded on the
// server" and "reply on screen", and each resend cost a shared rate-limit UPDATE and a Conversation read. The widget now
// also sends push:true. The rest of the turn always finishes in the process that sent the early answer (it is the same
// request), so that process can send it down the same HTTP response the moment it is ready: no polling, no extra
// database statement, and nothing that depends on which of the serving processes a later request reaches. The reply is
// then two JSON lines (application/x-ndjson): the early answer, then {final:true,status,body} with exactly the reply
// the resend would have collected. If the second line never arrives (a proxy cut the response, the turn outlived
// PUSH_LIMIT_MS, the turn failed), the widget falls back to the resend loop, which works exactly as before.
//
// Off by default (audit H-RC21-2). A proxy that buffers responses (IIS ARR with its default response buffer) would hold
// the early answer back until the turn ends, which is later than the resend loop shows it. ENGAGE_TURN_PUSH=on is set
// by scripts/Enable-PushedReplies.ps1 only after it has set ARR's responseBufferLimit to 0 and proved, through IIS, that
// the two lines of /api/health/push-probe arrive at different times (scripts/check-push-iis.mjs).
export const PUSH_CONTENT_TYPE='application/x-ndjson; charset=utf-8';
// Longer than the turn's own deadlines (8 s connection, 20 s turn); after this the widget's resend loop takes over.
export const PUSH_LIMIT_MS=30_000;
export const turnPushEnabled=(env:any=process.env)=>String(env.ENGAGE_TURN_PUSH||'').trim().toLowerCase()==='on';
export const PUSH_PROBE_GAP_MS=1200;

// /api/health/push-probe: one line at once, the second PUSH_PROBE_GAP_MS later, sent exactly like a pushed reply. Through
// a proxy that passes lines on as they are written the first arrives at once; through a buffering proxy both arrive at
// the end. No data, no database.
export function pushProbeResponse(gapMs=PUSH_PROBE_GAP_MS){
 const encoder=new TextEncoder();
 const body=new ReadableStream({async start(controller){
  controller.enqueue(encoder.encode(JSON.stringify({probe:1,at:Date.now()})+'\n'));
  await new Promise(resolve=>setTimeout(resolve,gapMs));
  controller.enqueue(encoder.encode(JSON.stringify({probe:2,at:Date.now()})+'\n'));controller.close();
 }});
 return new Response(body,{status:200,headers:{'Content-Type':PUSH_CONTENT_TYPE,'Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no','X-Engage-Push':'1'}});
}

export function earlyAnswerPayload(early:any){
 if(!early||typeof early.answer!=='string'||!early.answer.trim()||!early.conversationId||!early.sessionToken)return null;
 return {answer:early.answer,partial:true,conversationId:early.conversationId,sessionToken:early.sessionToken,turnId:early.turnId||'',
  sources:Array.isArray(early.sources)?early.sources:[],
  // v0.14: Live's holding line arrives first and is marked as such; it is never a grounded answer.
  ...(early.holding===true?{grounded:false,answerStatus:'holding',holding:true}:{grounded:true,answerStatus:'answered'})};
}

// run(onAnswerReady) starts the turn and resolves to its normal Response.
export async function withEarlyAnswer(run:(onAnswerReady:(early:any)=>void)=>Promise<Response>,{push=false,limitMs=PUSH_LIMIT_MS}:{push?:boolean,limitMs?:number}={}){
 let release:(value:any)=>void=()=>{};
 const early=new Promise<any>(resolve=>{release=resolve;});
 const full=run(value=>{const payload=earlyAnswerPayload(value);if(payload)release(payload);});
 const first:any=await Promise.race([early.then(payload=>({payload})),full.then(response=>({response}),error=>({error}))]);
 if(first.response)return first.response;
 if(first.error)throw first.error;
 // The rest of the turn finishes in the background and is recorded against the turn as usual.
 full.catch(()=>console.error('A turn failed after its early answer was sent.'));
 if(!push)return Response.json(first.payload);
 return pushedReply(first.payload,full,limitMs);
}

// The early answer at once, then the full reply as it would have been collected. A failed turn, a server error or a
// turn that outlives limitMs ends the response without the second line, so the widget collects it as before (the
// recorded outcome, "still being answered", or "could not be completed").
function pushedReply(payload:any,full:Promise<Response>,limitMs:number){
 const encoder=new TextEncoder();let timer:any;
 const body=new ReadableStream({
  async start(controller){
   controller.enqueue(encoder.encode(JSON.stringify(payload)+'\n'));
   try{
    const response=await Promise.race([full,new Promise<null>(resolve=>{timer=setTimeout(()=>resolve(null),limitMs);timer.unref?.();})]);
    if(response&&response.status<500){
     const data=await response.json().catch(()=>null);
     if(data&&typeof data==='object')controller.enqueue(encoder.encode(JSON.stringify({final:true,status:response.status,body:data})+'\n'));
    }
   }catch{/* the widget collects the outcome by resending the turn */}
   finally{clearTimeout(timer);controller.close();}
  },
 });
 return new Response(body,{status:200,headers:{'Content-Type':PUSH_CONTENT_TYPE,'Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no','X-Engage-Push':'1'}});
}
