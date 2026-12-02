// Speed step 1: show a typed answer as soon as it is checked, before the follow-up question, qualification and
// storage finish. The widget asks for this with earlyAnswer:true. The turn runs exactly as before; when the chat
// handler releases a checked, grounded answer (the same onAnswerReady release voice already uses), the HTTP reply is
// sent at once with that answer and partial:true, while the turn carries on and records its full result as usual.
// The widget then collects the full result by resending the same turnId: the existing durable-turn replay returns
// the recorded outcome, or "still being answered" until it is ready. No streaming is needed, so nothing depends on a
// proxy passing chunked responses through. Turns without an early answer (clarifications, bookings, handoffs,
// anything not grounded) reply exactly as before.

export function earlyAnswerPayload(early:any){
 if(!early||typeof early.answer!=='string'||!early.answer.trim()||!early.conversationId||!early.sessionToken)return null;
 return {answer:early.answer,partial:true,conversationId:early.conversationId,sessionToken:early.sessionToken,turnId:early.turnId||'',
  sources:Array.isArray(early.sources)?early.sources:[],
  // v0.14: Live's holding line arrives first and is marked as such; it is never a grounded answer.
  ...(early.holding===true?{grounded:false,answerStatus:'holding',holding:true}:{grounded:true,answerStatus:'answered'})};
}

// run(onAnswerReady) starts the turn and resolves to its normal Response.
export async function withEarlyAnswer(run:(onAnswerReady:(early:any)=>void)=>Promise<Response>){
 let release:(value:any)=>void=()=>{};
 const early=new Promise<any>(resolve=>{release=resolve;});
 const full=run(value=>{const payload=earlyAnswerPayload(value);if(payload)release(payload);});
 const first:any=await Promise.race([early.then(payload=>({payload})),full.then(response=>({response}),error=>({error}))]);
 if(first.response)return first.response;
 if(first.error)throw first.error;
 // The rest of the turn finishes in the background and is recorded against the turn as usual.
 full.catch(()=>console.error('A turn failed after its early answer was sent.'));
 return Response.json(first.payload);
}
