// v0.7 handoff stream: the chat handler's way in to live handover and content email. The two modules read the store
// directly, so they are loaded here rather than imported at the top of chatWithAgent: the handler's static import graph
// stays as it was (several source-level test loaders walk it). Loading starts as soon as the handler is loaded, so the
// first visitor turn does not wait for it, and the modules are cached afterwards. A load failure is treated by the
// caller like any other failure of these optional steps: the turn carries on as a normal assistant reply.
const once=<T>(load:()=>Promise<T>)=>{let pending:Promise<T>|null=null;return ()=>pending||=load().catch(error=>{pending=null;throw error;});};
const liveModule=once(()=>import('./live-handover.ts')),contentModule=once(()=>import('./content-send.ts'));
liveModule().catch(()=>{});contentModule().catch(()=>{});
export async function liveTurn(args:any){return (await liveModule()).liveHandoverTurn(args);}
export async function contentTurn(args:any){return (await contentModule()).contentEmailTurn(args);}
// v0.7: the widget's Talk to a person option (server/shared/person-request.ts) asks for a live person first.
export async function liveOffer(args:any){return (await liveModule()).offerLiveHandover(args);}
export async function liveStart(args:any){return (await liveModule()).startLiveHandover(args);}
