import {recordModelUsage} from './usage.ts';
import {logOpenAIResponse,logOpenAIException} from './openai-log.ts';
export const AI_CATALOG={
 // v0.7 live: ChatGPT (OpenAI) is the only answer engine. Claude models are no longer offered or used.
 answer_provider:['openai'],answer_model:['gpt-4.1-mini','gpt-4.1'],
 answer_models:{openai:['gpt-4.1-mini','gpt-4.1']},
 transcription_model:['whisper-1','gpt-transcribe'],speech_model:['gpt-4o-mini-tts','tts-1','tts-1-hd'],
 // 6.1.1: ash, ballad and verse are gpt-4o-mini-tts voices too, so the console can offer every voice live calls have.
 voices:{'gpt-4o-mini-tts':['coral','marin','cedar','alloy','sage','echo','fable','onyx','nova','shimmer','ash','ballad','verse'],'tts-1':['alloy','echo','fable','onyx','nova','shimmer'],'tts-1-hd':['alloy','echo','fable','onyx','nova','shimmer']}
};
export const AI_DEFAULTS={answer_provider:'openai',answer_model:'gpt-4.1-mini',transcription_model:'whisper-1',speech_model:'gpt-4o-mini-tts',voice_name:'coral',voice_enabled:false};
// v0.7 live START: every workspace answers with OpenAI. A workspace saved with another provider (or a Claude model)
// before this change is read as OpenAI with the default model, so nothing is ever sent to another provider.
export function tenantAI(workspace){
 const values:any=Object.fromEntries(Object.entries(AI_DEFAULTS).map(([key,value])=>[key,workspace?.[key]??value]));
 values.answer_provider='openai';
 if(!AI_CATALOG.answer_models.openai.includes(values.answer_model))values.answer_model=AI_DEFAULTS.answer_model;
 return values;
}
export function validateAI(settings){
 if(settings?.answer_provider!=null&&!['openai','base44'].includes(settings.answer_provider))throw new Error('ChatGPT (OpenAI) is the only supported answer provider.');
 if(settings?.answer_model!=null&&!AI_CATALOG.answer_model.includes(settings.answer_model))throw new Error('Choose a supported answer model.');
 const values=tenantAI(settings);
 // v0.7 live END
 for(const key of ['answer_provider','answer_model','transcription_model','speech_model'])if(!AI_CATALOG[key].includes(values[key]))throw new Error('Choose a supported '+key.replaceAll('_',' ')+'.');
 if(!AI_CATALOG.answer_models[values.answer_provider].includes(values.answer_model))throw new Error('Choose an answer model supported by the selected provider.');
 if(typeof values.voice_enabled!=='boolean'||!AI_CATALOG.voices[values.speech_model].includes(values.voice_name))throw new Error('Choose a voice supported by the speech model.');
 return values;
}
export async function openAI(path,options={}){
 const key=process.env.OPENAI_API_KEY;
 if(!key)throw new Error('OpenAI is awaiting configuration in the Command Centre.');
 // Go-live rehearsal R5: a failure is logged with status, error code, model and request id only (shared/openai-log.ts).
 const model=(()=>{try{return String(JSON.parse(String((options as any).body||'{}')).model||'');}catch{return '';}})();
 let response;
 try{response=await fetch('https://api.openai.com/v1/'+path,{...options,headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},signal:options.signal||AbortSignal.timeout(45000)});}
 catch(error){logOpenAIException(path,error,model);throw error;}
 if(!response.ok)await logOpenAIResponse(path,response,model);
 if(!response.ok)throw new Error(response.status===401?'OpenAI rejected the configured key.':response.status===429?'OpenAI quota or rate limit reached.':'OpenAI request failed. Check model access and connection settings.');
 return response;
}
// An explicit short output cap (under 1,600 tokens, at least 256) is honoured by both providers, for example the main
// answer call (speed plan step 4). Without one, or with a larger one, the previous ceilings apply unchanged.
const shortCap=request=>{const cap=Number(request?.max_output_tokens);return Number.isFinite(cap)&&cap>0&&cap<1600?Math.max(256,Math.round(cap)):0;};
export function strictSchema(schema){const result={...schema};if(result.type==='object'){result.additionalProperties=false;result.properties=Object.fromEntries(Object.entries(result.properties).map(([k,v])=>[k,strictSchema(v)]));}if(result.items)result.items=strictSchema(result.items);return result;}
export async function generateEvidence(service,workspace,request,channel?:'text'|'voice',cancel?:AbortSignal){
 cancel?.throwIfAborted();
 const timeout=cancel||request.timeoutMs?AbortSignal.timeout(request.timeoutMs||45000):undefined;
 const signal=cancel?AbortSignal.any([cancel,timeout]):timeout;
 if(tenantAI(workspace).answer_provider==='anthropic'){
  const settings=validateAI(tenantAI(workspace));
  const response=await anthropic('messages',{method:'POST',signal,body:JSON.stringify({model:settings.answer_model,max_tokens:shortCap(request)||4096,messages:[{role:'user',content:request.prompt}],output_config:{format:{type:'json_schema',schema:strictSchema(request.response_json_schema)}}})});
  const data=await response.json();
  await recordModelUsage(service,workspace,'anthropic',settings.answer_model,data,channel);
  if(data.stop_reason!=='end_turn')throw new Error('Anthropic could not complete the answer.');
  const output=(data.content||[]).filter(item=>item.type==='text').map(item=>item.text).join('');
  try{return JSON.parse(output);}catch{throw new Error('Anthropic returned an invalid answer.');}
 }
 if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);
 const settings=validateAI(tenantAI(workspace));
 const response=await openAI('responses',{method:'POST',signal,body:JSON.stringify({model:settings.answer_model,input:request.prompt,store:false,tools:[],max_output_tokens:shortCap(request)||Math.min(4000,Math.max(1600,Number(request.max_output_tokens)||1600)),text:{format:{type:'json_schema',name:'knowledge_evidence',strict:false,schema:strictSchema(request.response_json_schema)}}})});
 const data=await response.json();
 await recordModelUsage(service,workspace,'openai',settings.answer_model,data,channel);
 if(data.status!=='completed')throw new Error('OpenAI could not complete the answer.');
 const output=(data.output||[]).flatMap(item=>item.content||[]).filter(item=>item.type==='output_text').map(item=>item.text).join('');
 try{return JSON.parse(output);}catch{throw new Error('OpenAI returned an invalid answer.');}
}

export async function anthropic(path,options={}){
 if(!process.env.ANTHROPIC_API_KEY)throw new Error('Anthropic is awaiting configuration in the Command Centre.');
 let response;
 try{response=await fetch('https://api.anthropic.com/v1/'+path,{...options,headers:{'x-api-key':process.env.ANTHROPIC_API_KEY,'anthropic-version':'2023-06-01','Content-Type':'application/json'},signal:options.signal||AbortSignal.timeout(45000)});}
 catch(error){throw new Error(error.name==='TimeoutError'?'Anthropic connection timed out.':'Anthropic connection failed. Try again.');}
 if(!response.ok)throw new Error(response.status===401||response.status===403?'Anthropic rejected the configured key or access permissions.':response.status===429?'Anthropic quota or rate limit reached.':'Anthropic request failed. Check model access and connection settings.');
 return response;
}
