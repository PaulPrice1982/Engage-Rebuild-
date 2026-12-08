// Go-live rehearsal R5: a failed OpenAI call (typed chat or a Live session start) left nothing in the API log. Log the
// outcome with four facts only: HTTP status, OpenAI's error code, the model and OpenAI's request id. Never the key,
// the prompt, the instructions, the visitor's words or the response body.
const SAFE=/^[A-Za-z0-9._:\/\-]{1,120}$/;
const safe=(value:any)=>{const text=String(value??'').trim();return SAFE.test(text)?text:'';};

// Reads OpenAI's error code from a failed response without keeping anything else from the body.
export async function openAIErrorCode(response:any){
 try{const body=await response.clone().json();return safe(body?.error?.code)||safe(body?.error?.type);}catch{return '';}
}
export function openAIRequestId(response:any){
 try{return safe(response?.headers?.get?.('x-request-id')??response?.headers?.['x-request-id']);}catch{return '';}
}
export function logOpenAIFailure(call:string,{status=0,code='',model='',requestId=''}:{status?:number,code?:string,model?:string,requestId?:string}){
 console.error(JSON.stringify({event:'openai_call_failed',call:safe(call),status:Number(status)||0,code:safe(code),model:safe(model),request_id:safe(requestId)}));
}
// For a fetch Response that is not ok: logs it and returns nothing.
export async function logOpenAIResponse(call:string,response:any,model=''){
 logOpenAIFailure(call,{status:response?.status,code:await openAIErrorCode(response),model,requestId:openAIRequestId(response)});
}
// For a call that failed before any response (timeout, network): the error's name stands in for the code. A call the
// caller cancelled itself is not logged.
export function logOpenAIException(call:string,error:any,model=''){
 if(error?.name==='AbortError')return;// the caller cancelled (a newer message replaced the turn): not a failure
 logOpenAIFailure(call,{status:0,code:safe(error?.name)||'network_error',model});
}
