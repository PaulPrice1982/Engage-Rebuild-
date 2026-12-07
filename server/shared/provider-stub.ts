// Load-test provider simulator (spec v3.1 TEST-01). NEVER a production engine.
//
// When ENGAGE_PROVIDER_STUB=on and NODE_ENV is not production, typed Live turns are answered by this simulator instead
// of OpenAI, so the serving stack (admission, locks, lookups, state, storage, concurrency) can be load-tested on a
// machine with no provider key. It behaves like Live: a first model round that asks for a knowledge lookup (and says a
// holding line), the lookup through the real tools, then a second round that answers from what the lookup returned.
// Each round waits a simulated model delay (PROVIDER_STUB_FIRST_MS, PROVIDER_STUB_ANSWER_MS, with +/-25% jitter).
//
// Results produced with the simulator measure Engage's own overhead plus a fixed assumed model time. They are
// engineering evidence only and must never be reported as provider or production latency (docs/spec-v3.1).
export const providerStubEnabled=(env:any=process.env)=>String(env.ENGAGE_PROVIDER_STUB||'').toLowerCase()==='on'&&env.NODE_ENV!=='production';

const jitter=(ms:number)=>Math.max(0,Math.round(ms*(0.75+Math.random()*0.5)));
const wait=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

// v0.7 Detent Actions: when a Detent Action tool is offered and the visitor's words match its "Use when" (two or more
// words of five letters or more in common), the simulator proposes it, filling each detail written as "<detail> is <value>"
// or "<detail>: <value>". A later "yes" repeats the last proposal in that conversation, as Live does after confirming.
const proposals=new Map<string,{name:string,args:any}>();
const longWords=(text:string)=>new Set((String(text).toLowerCase().match(/[a-z]{5,}/g)||[]));
export function stubActionProposal(conversationId:string,userText:string,definitions:any[]=[]){
 const actions=(definitions||[]).filter(d=>String(d?.name||'').startsWith('detent_action_'));
 if(!actions.length)return null;
 const last=proposals.get(conversationId);
 if(last&&/^\s*(?:yes|yeah|yep|sure|ok|confirm|go ahead|please do)\b/i.test(userText))return last;
 const said=longWords(userText);
 for(const definition of actions){
  const when=/Use when:\s*([^]*?)(?: What it does:| Before calling,|$)/.exec(String(definition.description||''))?.[1]||'';
  if([...longWords(when)].filter(w=>said.has(w)).length<2)continue;
  const args:any={};
  for(const key of Object.keys(definition.parameters?.properties||{})){
   const words=key.replace(/_/g,'[ _]');
   const found=new RegExp('\\b'+words+'(?:\\s+is|\\s*:|\\s*=)\\s*([^\\s,;]+)','i').exec(userText);
   if(found)args[key]=found[1].replace(/[.?!]+$/,'');
  }
  const proposal={name:definition.name,args};proposals.set(conversationId,proposal);return proposal;
 }
 return null;
}

export const BOOKING_REQUEST=/\b(?:book|booking|appointment|arrange|call (?:me|back)|callback|ring me|speak to (?:someone|a person)|talk to (?:someone|a person))\b/i;
// A plain information question that only mentions an appointment ("How long is a bridal appointment?") is looked up, as
// a real model would answer it, not treated as a request to book. Asking to book, arrange or be called still is.
const ASKS_ABOUT=/^\s*(?:how|what|when|where|which|why|who|is|are|does|do)\b[^?]*\?\s*$/i;
const ASKS_TO_BOOK=/\b(?:book|booking|arrange|call (?:me|back)|callback|ring me|speak to (?:someone|a person)|talk to (?:someone|a person))\b/i;
export const bookingRequest=(text:any)=>{const said=String(text||'');return BOOKING_REQUEST.test(said)&&(ASKS_TO_BOOK.test(said)||!ASKS_ABOUT.test(said));};

export function stubLiveTurn(env:any=process.env){
 const first=Number(env.PROVIDER_STUB_FIRST_MS||450),answer=Number(env.PROVIDER_STUB_ANSWER_MS||650);
 return async({userText,tools,onHolding,toolDefinitions=[],conversationId=''}:{userText:string,tools:(name:string,args:any)=>Promise<any>,onHolding:(text:string)=>void,toolDefinitions?:any[],conversationId?:string})=>{
  const started=Date.now();
  await wait(jitter(first));
  const proposal=stubActionProposal(conversationId,userText,toolDefinitions);
  if(proposal){
   const result:any=await tools(proposal.name,proposal.args);
   if(result?.status!=='needs_confirmation')proposals.delete(conversationId);
   await wait(jitter(answer));
   return {reply:String(result?.say||'I will check that with the team for you.'),calls:[{name:proposal.name,args:proposal.args}],lookups:[],timings:{first_text_ms:Date.now()-started,total_ms:Date.now()-started},simulated:true};
  }
  // Booking journeys: like Live, the simulator calls booking_options whenever the visitor asks to book, arrange a call or
  // speak to someone, and tells them what it returned (the exact line, when the tool gives one).
  if(bookingRequest(userText)){
   const options:any=await tools('booking_options',{});
   await wait(jitter(answer));
   const told=String(options?.tell_visitor||'');
   const exact=/Say exactly: "([^"]+)"/.exec(told)?.[1];
   const reply=exact||(options?.method==='calendar'?'Here are the times we have available.':options?.method==='booking_link'?'You can choose a time using the button below.':'I can arrange that for you. What is your name?');
   return {reply,calls:[{name:'booking_options',args:{}}],lookups:[],timings:{first_text_ms:Date.now()-started,total_ms:Date.now()-started},simulated:true};
  }
  onHolding('Let me find that for you.');
  const found:any=await tools('search_knowledge',{query:String(userText||'').slice(0,300)});
  await wait(jitter(answer));
  const text=String(found?.results?.[0]?.text||'');
  const sentence=(text.match(/[^.!?]+[.!?]/)||[text])[0].trim();
  const reply=sentence?sentence:'I will check that with the team for you.';
  return {reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:Date.now()-started,total_ms:Date.now()-started},simulated:true};
 };
}
