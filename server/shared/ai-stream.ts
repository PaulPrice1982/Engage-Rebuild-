// Streamed answer generation (speed plan step 2). Wired into chatWithAgent behind streaming_answers_v1: see
// docs/STREAMING_ANSWERS.md.
//
// streamEvidence makes the same JSON-schema call as generateEvidence, but with streaming switched on, and resolves
// to the same parsed object. While the model is still writing, an incremental JSON reader watches named top-level
// string fields (draft_answer, brief_answer and so on) and reports their text as it grows, so the caller can check
// and release complete sentences early. Nothing here releases text to a visitor: that is sentence-release.ts plus
// the caller's existing checks.
//
// Rules kept from generateEvidence: the same request body (plus stream:true), the same timeout and abort handling,
// usage recorded once per provider response through recordModelUsage, and the same error wording. Any streaming
// failure that leaves time on the clock falls back to the non-streamed generateEvidence call. Credentials stay in
// the openAI/anthropic helpers and are never logged.
import {anthropic,generateEvidence,openAI,strictSchema,tenantAI,validateAI} from './ai.ts';
import {recordModelUsage} from './usage.ts';

export const STREAMED_FIELDS=['draft_answer','brief_answer'];
const DEFAULT_TIMEOUT_MS=45_000;
// Below this, a second (non-streamed) attempt cannot finish in time, so the streaming error is returned instead.
const MIN_FALLBACK_MS=1_000;

type FieldListener=(name:string,text:string,done:boolean)=>void;

// ---------------------------------------------------------------------------------------------------------------
// Incremental JSON string-field extractor.
// Feed it the model's output in chunks of any size (a chunk may end inside a key, inside an escape such as \" or
// \u00a3, or between the halves of a surrogate pair). It tracks nesting, so only string values that belong directly
// to the root object are reported; a nested object or array that happens to use the same key name is ignored.
// onField is called at most once per push() for each watched field whose text grew, and once more with done=true
// when the closing quote arrives.
// ---------------------------------------------------------------------------------------------------------------
const SIMPLE_ESCAPES:Record<string,string>={'"':'"','\\':'\\','/':'/',b:'\b',f:'\f',n:'\n',r:'\r',t:'\t'};

export function createFieldExtractor(fields:string[],onField:FieldListener){
 const watch=new Set(fields);
 const containers:('{'|'[')[]=[];
 const expectKey:boolean[]=[];
 const values=new Map<string,{text:string;done:boolean}>();
 let inString=false,isKey=false,capture=false,escape=false,unicode:string|null=null;
 let keyBuffer='',valueBuffer='',rootKey='',lastEmitted='';
 const visible=(text:string)=>{const last=text.charCodeAt(text.length-1);return last>=0xd800&&last<=0xdbff?text.slice(0,-1):text;};
 const emit=(done:boolean)=>{
  const text=done?valueBuffer:visible(valueBuffer);
  if(!done&&text===lastEmitted)return;
  lastEmitted=text;values.set(rootKey,{text,done});
  try{onField(rootKey,text,done);}catch{console.error(JSON.stringify({event:'stream_field_listener_failed',field:rootKey}));}
 };
 const append=(text:string)=>{if(isKey)keyBuffer+=text;else if(capture)valueBuffer+=text;};
 function push(chunk:string){
  for(const ch of String(chunk??'')){
   if(inString){
    if(unicode!==null){
     unicode+=ch;
     if(unicode.length===4){const code=Number.parseInt(unicode,16);append(Number.isNaN(code)?'':String.fromCharCode(code));unicode=null;}
     continue;
    }
    if(escape){escape=false;if(ch==='u'){unicode='';continue;}append(SIMPLE_ESCAPES[ch]??ch);continue;}
    if(ch==='\\'){escape=true;continue;}
    if(ch==='"'){
     inString=false;
     if(isKey){if(containers.length===1)rootKey=keyBuffer;isKey=false;}
     else if(capture){capture=false;emit(true);}
     continue;
    }
    append(ch);continue;
   }
   const depth=containers.length,top=containers[depth-1];
   if(ch==='"'){
    inString=true;
    isKey=top==='{'&&expectKey[depth-1]===true;
    if(isKey)keyBuffer='';
    else{capture=depth===1&&top==='{'&&watch.has(rootKey);valueBuffer='';lastEmitted='';}
   }
   else if(ch==='{'||ch==='['){containers.push(ch);expectKey.push(ch==='{');}
   else if(ch==='}'||ch===']'){containers.pop();expectKey.pop();}
   else if(ch===':'&&top==='{')expectKey[depth-1]=false;
   else if(ch===','&&top==='{')expectKey[depth-1]=true;
  }
  if(capture)emit(false);
 }
 return {
  push,
  value:(name:string)=>values.get(name)?.text??'',
  done:(name:string)=>values.get(name)?.done===true,
 };
}

// ---------------------------------------------------------------------------------------------------------------
// Server-sent events reader. Works for both providers: each event's data lines are joined and parsed as JSON.
// ---------------------------------------------------------------------------------------------------------------
export async function* readServerEvents(body:ReadableStream<Uint8Array>|null|undefined){
 if(!body)throw new Error('The answer stream had no body.');
 const reader=body.getReader();
 const decoder=new TextDecoder();
 let buffer='';
 const parse=(block:string)=>{
  const data=block.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).replace(/^ /,'')).join('\n');
  if(!data||data==='[DONE]')return null;
  return JSON.parse(data);
 };
 try{
  for(;;){
   const {value,done}=await reader.read();
   buffer+=done?decoder.decode():decoder.decode(value,{stream:true});
   const blocks=buffer.split(/\r?\n\r?\n/);
   buffer=done?'':blocks.pop()??'';
   for(const block of blocks){const event=parse(block);if(event)yield event;}
   if(done){const event=buffer.trim()?parse(buffer):null;if(event)yield event;return;}
  }
 }
 finally{try{reader.releaseLock();}catch{}}
}

function parseAnswer(output:string,provider:'OpenAI'|'Anthropic'){
 try{return JSON.parse(output);}catch{throw new Error(provider+' returned an invalid answer.');}
}

async function streamOpenAI(service,workspace,request,channel,signal,extractor){
 const settings=validateAI(tenantAI(workspace));
 const response=await openAI('responses',{method:'POST',signal,body:JSON.stringify({model:settings.answer_model,input:request.prompt,store:false,stream:true,tools:[],max_output_tokens:Math.min(4000,Math.max(1600,Number(request.max_output_tokens)||1600)),text:{format:{type:'json_schema',name:'knowledge_evidence',strict:false,schema:strictSchema(request.response_json_schema)}}})});
 let output='';
 for await(const event of readServerEvents(response.body)){
  if(event.type==='response.output_text.delta'&&typeof event.delta==='string'){output+=event.delta;extractor.push(event.delta);}
  else if(event.type==='response.completed'||event.type==='response.incomplete'||event.type==='response.failed'){
   const data=event.response||{};
   await recordModelUsage(service,workspace,'openai',settings.answer_model,data,channel);
   if(data.status!=='completed')throw new Error('OpenAI could not complete the answer.');
   const final=(data.output||[]).flatMap(item=>item.content||[]).filter(item=>item.type==='output_text').map(item=>item.text).join('');
   return parseAnswer(final||output,'OpenAI');
  }
  else if(event.type==='error')throw new Error('OpenAI stream reported an error.');
 }
 throw new Error('OpenAI stream ended before the answer was complete.');
}

async function streamAnthropic(service,workspace,request,channel,signal,extractor){
 const settings=validateAI(tenantAI(workspace));
 const response=await anthropic('messages',{method:'POST',signal,body:JSON.stringify({model:settings.answer_model,max_tokens:4096,stream:true,messages:[{role:'user',content:request.prompt}],output_config:{format:{type:'json_schema',schema:strictSchema(request.response_json_schema)}}})});
 let output='',usage:any={},stopReason='';
 for await(const event of readServerEvents(response.body)){
  if(event.type==='message_start')usage={...(event.message?.usage||{})};
  else if(event.type==='content_block_delta'&&event.delta?.type==='text_delta'&&typeof event.delta.text==='string'){output+=event.delta.text;extractor.push(event.delta.text);}
  else if(event.type==='message_delta'){if(event.delta?.stop_reason)stopReason=event.delta.stop_reason;usage={...usage,...(event.usage||{})};}
  else if(event.type==='message_stop'){
   await recordModelUsage(service,workspace,'anthropic',settings.answer_model,{stop_reason:stopReason,usage},channel);
   if(stopReason!=='end_turn')throw new Error('Anthropic could not complete the answer.');
   return parseAnswer(output,'Anthropic');
  }
  else if(event.type==='error')throw new Error('Anthropic stream reported an error.');
 }
 throw new Error('Anthropic stream ended before the answer was complete.');
}

export type StreamEvidenceOptions={
 onField?:FieldListener;
 // Top-level string fields to report. Defaults to STREAMED_FIELDS. Add 'domain' to gate release on it.
 fields?:string[];
 signal?:AbortSignal;
 channel?:'text'|'voice';
 // Told when streaming failed and the non-streamed call is being made instead. emitted is true when onField had
 // already reported text, so the caller must stop any early release and use the full-answer path.
 onFallback?:(info:{reason:string;emitted:boolean})=>void;
 // Test seam: the non-streamed call. Defaults to generateEvidence.
 fallback?:typeof generateEvidence;
 // Told each raw chunk of the model's output before any field listener sees it (streaming wiring reads the members
 // written before draft_answer from it).
 onChunk?:(chunk:string)=>void;
};

export async function streamEvidence(service,workspace,request,{onField,fields=STREAMED_FIELDS,signal:cancel,channel,onFallback,fallback=generateEvidence,onChunk}:StreamEvidenceOptions={}){
 cancel?.throwIfAborted();
 const provider=tenantAI(workspace).answer_provider;
 // v0.7 limits: tenantAI pins every answer to OpenAI, so the provider it returns is always 'openai'. A workspace whose
 // saved provider has no streaming path (neither OpenAI nor a Claude setting now answered by OpenAI) still takes the
 // non-streamed path, as before the pin; that check reads the saved setting.
 const saved=String(workspace?.answer_provider||'openai');
 if((provider!=='openai'&&provider!=='anthropic')||(saved!=='openai'&&saved!=='anthropic'))return fallback(service,workspace,request,channel,cancel);
 const budget=Number(request.timeoutMs)||DEFAULT_TIMEOUT_MS;
 const startedAt=Date.now();
 // v0.7 limits: the deadline is a normal timer (cleared when the turn ends), not AbortSignal.timeout, whose timer does
 // not keep the process running: with nothing else pending, an expired deadline never fired and the turn hung.
 const deadline=new AbortController(),deadlineTimer=setTimeout(()=>deadline.abort(new DOMException('The operation was aborted due to timeout','TimeoutError')),budget);
 const timeout=deadline.signal;
 const signal=cancel?AbortSignal.any([cancel,timeout]):timeout;
 let emitted=false;
 const fieldExtractor=createFieldExtractor(fields,(name,text,done)=>{if(text)emitted=true;onField?.(name,text,done);});
 const extractor=onChunk?{...fieldExtractor,push:(chunk:string)=>{try{onChunk(chunk);}catch{}fieldExtractor.push(chunk);}}:fieldExtractor;
 try{
  return await (provider==='anthropic'?streamAnthropic:streamOpenAI)(service,workspace,request,channel,signal,extractor);
 }
 catch(error){
  // A cancelled turn or an expired deadline ends here, exactly as generateEvidence would.
  if(cancel?.aborted)throw cancel.reason??error;
  if(timeout.aborted)throw error;
  const remaining=budget-(Date.now()-startedAt);
  if(remaining<MIN_FALLBACK_MS)throw error;
  const reason=error instanceof Error?error.message:'Streaming failed.';
  console.error(JSON.stringify({event:'answer_stream_fallback',provider,emitted,workspaceId:workspace?.id}));
  try{onFallback?.({reason,emitted});}catch{}
  return fallback(service,workspace,{...request,timeoutMs:remaining},channel,cancel);
 }
 finally{clearTimeout(deadlineTimer);}
}
