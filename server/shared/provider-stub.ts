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

export function stubLiveTurn(env:any=process.env){
 const first=Number(env.PROVIDER_STUB_FIRST_MS||450),answer=Number(env.PROVIDER_STUB_ANSWER_MS||650);
 return async({userText,tools,onHolding}:{userText:string,tools:(name:string,args:any)=>Promise<any>,onHolding:(text:string)=>void})=>{
  const started=Date.now();
  await wait(jitter(first));
  onHolding('Let me find that for you.');
  const found:any=await tools('search_knowledge',{query:String(userText||'').slice(0,300)});
  await wait(jitter(answer));
  const text=String(found?.results?.[0]?.text||'');
  const sentence=(text.match(/[^.!?]+[.!?]/)||[text])[0].trim();
  const reply=sentence?sentence:'I will check that with the team for you.';
  return {reply,calls:[{name:'search_knowledge'}],lookups:[JSON.stringify(found)],timings:{first_text_ms:Date.now()-started,total_ms:Date.now()-started},simulated:true};
 };
}
