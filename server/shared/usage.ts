// v0.7 billing: the conversation (and, where known, the message) a usage record belongs to. A request handler opens a
// context with withUsageContext and fills in the conversation once it is known; every usage record written inside it
// carries conversation_id (and message_id). Nothing is read from the database and nothing is awaited, so replies are
// not slowed.
// Loaded with getBuiltinModule rather than a static import so modules that import this file can still be loaded by the
// workflow test loaders, which only follow relative imports.
const {AsyncLocalStorage}=process.getBuiltinModule('node:async_hooks') as typeof import('node:async_hooks');
export const usageContext=new AsyncLocalStorage<{conversationId?:string;messageId?:string}>();
export const withUsageContext=<T>(context:{conversationId?:string;messageId?:string},work:()=>T):T=>usageContext.run({...context},work);
export function setUsageConversation(conversationId:string,messageId?:string){const store=usageContext.getStore();if(!store)return;if(conversationId)store.conversationId=String(conversationId);if(messageId)store.messageId=String(messageId);}
export function usageLinks(){const store=usageContext.getStore();return {...(store?.conversationId?{conversation_id:store.conversationId}:{}),...(store?.messageId?{message_id:store.messageId}:{})};}
export function providerTokens(provider,usage){
 const valid=value=>Number.isSafeInteger(value)&&value>=0;
 if(!usage||!valid(usage.input_tokens)||!valid(usage.output_tokens))return {tokens_reported:false};
 const cached=provider==='anthropic'?(usage.cache_read_input_tokens||0):(usage.input_tokens_details?.cached_tokens||0);
 const input=usage.input_tokens+(provider==='anthropic'?(usage.cache_read_input_tokens||0)+(usage.cache_creation_input_tokens||0):0);
 return {tokens_reported:true,input_tokens:input,output_tokens:usage.output_tokens,cached_tokens:cached,total_tokens:input+usage.output_tokens,
  ...(provider==='anthropic'?{cache_write_tokens:usage.cache_creation_input_tokens||0}:{})};
}
// Realtime (ChatGPT Live) usage names its cached tokens input_token_details; map it to the shape providerTokens reads.
export const realtimeTokens=(usage:any)=>usage?{input_tokens:usage.input_tokens,output_tokens:usage.output_tokens,input_tokens_details:{cached_tokens:usage.input_token_details?.cached_tokens||0}}:usage;
export async function recordModelUsage(service,workspace,provider,model,data,channel?:'text'|'voice'){
 if(!service?.entities?.AgentUsage?.create||!workspace?.id)return;
 try{await service.entities.AgentUsage.create({workspace_id:workspace.id,provider,model,operation:'model',...(channel?{channel}:{}),...usageLinks(),status:data.status||data.stop_reason||'returned',...providerTokens(provider,data.usage)});}catch{console.error(JSON.stringify({event:'usage_record_failed',workspaceId:workspace.id}));}
}

export async function recordSpeechUsage(service,workspace,provider,model,operation,measuredUsage){
 if(!service?.entities?.AgentUsage?.create)return;
 try{await service.entities.AgentUsage.create({workspace_id:workspace.id,provider,model,operation,channel:'voice',status:'completed',tokens_reported:false,...usageLinks(),...measuredUsage});}
 catch{console.error('Speech usage record failed.');}
}
