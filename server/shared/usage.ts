export function providerTokens(provider,usage){
 const valid=value=>Number.isSafeInteger(value)&&value>=0;
 if(!usage||!valid(usage.input_tokens)||!valid(usage.output_tokens))return {tokens_reported:false};
 const cached=provider==='anthropic'?(usage.cache_read_input_tokens||0):(usage.input_tokens_details?.cached_tokens||0);
 const input=usage.input_tokens+(provider==='anthropic'?(usage.cache_read_input_tokens||0)+(usage.cache_creation_input_tokens||0):0);
 return {tokens_reported:true,input_tokens:input,output_tokens:usage.output_tokens,cached_tokens:cached,total_tokens:input+usage.output_tokens,
  ...(provider==='anthropic'?{cache_write_tokens:usage.cache_creation_input_tokens||0}:{})};
}
export async function recordModelUsage(service,workspace,provider,model,data,channel?:'text'|'voice'){
 if(!service?.entities?.AgentUsage?.create||!workspace?.id)return;
 try{await service.entities.AgentUsage.create({workspace_id:workspace.id,provider,model,operation:'model',...(channel?{channel}:{}),status:data.status||data.stop_reason||'returned',...providerTokens(provider,data.usage)});}catch{console.error(JSON.stringify({event:'usage_record_failed',workspaceId:workspace.id}));}
}

export async function recordSpeechUsage(service,workspace,provider,model,operation,measuredUsage){
 if(!service?.entities?.AgentUsage?.create)return;
 try{await service.entities.AgentUsage.create({workspace_id:workspace.id,provider,model,operation,channel:'voice',status:'completed',tokens_reported:false,...measuredUsage});}
 catch{console.error('Speech usage record failed.');}
}
