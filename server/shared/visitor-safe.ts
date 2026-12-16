// Build six: visitors never see which knowledge source an answer came from. Every response a visitor-facing function
// sends to the browser (chat, voice, resume, the Live voice call's status and pushed early answers) is passed through
// visitorSafe at the HTTP boundary (server/app.ts), which removes source lists, source titles, file names, chunk and
// excerpt ids and evidence at any depth. The sources stay on the stored assistant message, where the customer console's
// conversation view reads them for audit. The Test trace (testTrace, sent only to a signed-in owner trying their own
// assistant) keeps them: a response's sources are moved into its testTrace before the rest is cleaned.
export const SOURCE_KEYS=new Set(['sources','source','source_title','source_titles','sourceTitle','sourceTitles','source_id','source_ids','sourceId','sourceIds',
 'source_url','sourceUrl','file_name','fileName','filename','chunk_id','chunk_ids','chunkId','chunkIds','excerpt_id','excerpt_ids','excerptId','evidence','citations','passages',
 // Build 6.1: where a reply came from (message-source.mjs replySource) is for the business's Conversations view only.
 'reply_source','replySource']);
const KEEP='testTrace';

export function visitorSafe(value:any,depth=0):any{
 if(depth>40)return value;
 if(Array.isArray(value))return value.map(item=>visitorSafe(item,depth+1));
 if(!value||typeof value!=='object')return value;
 const out:any={};
 for(const [key,item] of Object.entries(value)){
  if(key===KEEP){out[key]=item&&typeof item==='object'&&!Array.isArray(item)&&Array.isArray((value as any).sources)&&!('sources' in item)?{...item,sources:(value as any).sources}:item;continue;}
  if(SOURCE_KEYS.has(key))continue;
  out[key]=visitorSafe(item,depth+1);
 }
 return out;
}

// A visitor's call names its assistant by embed key. The customer console calls a few of the same functions (a lead's
// detail in Leads, for example) by workspaceId as a signed-in member, and the handler checks that membership; those
// responses are the business's own audit view, so they keep their sources.
export async function consoleRequest(request:Request):Promise<boolean>{
 if(!(request.headers.get('content-type')||'').includes('application/json'))return false;
 const body:any=await request.clone().json().catch(()=>null);
 return !!body&&typeof body.workspaceId==='string'&&!!body.workspaceId&&!(typeof body.key==='string'&&body.key);
}

const JSON_TYPE=/application\/json/i,LINES_TYPE=/application\/x-ndjson/i;
// The same Response with a cleaned body: JSON in full, or a pushed reply (one JSON object per line) line by line as it
// is written, so an early answer is not held back.
export async function visitorSafeResponse(response:Response):Promise<Response>{
 const type=response.headers.get('content-type')||'';
 if(JSON_TYPE.test(type)){
  const text=await response.text();let body:any;try{body=JSON.parse(text);}catch{return new Response(text,{status:response.status,headers:response.headers});}
  const headers=new Headers(response.headers);headers.delete('content-length');
  return new Response(JSON.stringify(visitorSafe(body)),{status:response.status,headers});
 }
 if(LINES_TYPE.test(type)&&response.body){
  const decoder=new TextDecoder(),encoder=new TextEncoder();let held='';
  const clean=(line:string)=>{if(!line.trim())return line;try{return JSON.stringify(visitorSafe(JSON.parse(line)));}catch{return line;}};
  const body=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
   transform(chunk,controller){held+=decoder.decode(chunk,{stream:true});const lines=held.split('\n');held=lines.pop()||'';for(const line of lines)controller.enqueue(encoder.encode(clean(line)+'\n'));},
   flush(controller){held+=decoder.decode();if(held)controller.enqueue(encoder.encode(clean(held)));}}));
  const headers=new Headers(response.headers);headers.delete('content-length');
  return new Response(body,{status:response.status,headers});
 }
 return response;
}
