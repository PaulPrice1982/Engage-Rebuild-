import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {encodeVoiceWav,createVoiceCapture} from '../src/lib/voiceCapture.js';
const cache=new Map();let moduleCount=0,checks=0;
async function load(path){
 if(cache.has(path))return cache.get(path);
 let source=fs.readFileSync(path,'utf8');
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if((match[2].startsWith('npm:')||match[2].endsWith('/runtime/client.ts')))source=source.replace(match[0],'const createClientFromRequest=()=>globalThis.__client;');
  // v0.7: built-in modules (node:crypto, used by the staff audit chain) are imported natively, not loaded from disk.
  else if(match[2].startsWith('node:'))continue;
  else {const target=fileURLToPath(new URL(match[2],pathToFileURL(path)));const module=await load(target),key='__voice_module_'+moduleCount++;globalThis[key]=module;source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');}
 }
 const result=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
 cache.set(path,result);return result;
}
const check=(value,label)=>{assert.ok(value,label);checks++;};
const env=process.env;globalThis.Deno={env:{get:name=>env[name]}};

const ai=await load('server/shared/ai.ts');
check(ai.tenantAI({}).answer_provider==='openai','Standalone tenants default to OpenAI');
assert.throws(()=>ai.validateAI({speech_model:'tts-1',voice_name:'coral'}));checks++;
assert.throws(()=>ai.validateAI({answer_model:'untrusted-model'}));checks++;
let user={role:'user'},updated=null;
globalThis.__client={auth:{me:async()=>user},asServiceRole:{entities:{Workspace:{get:async id=>id==='tenantA'?{id,owner_email:'owner@example.com'}:null,update:async(id,values)=>{updated={id,values};}}}}};
const configure=(await load('server/functions/configureTenantAI/entry.ts')).default,status=(await load('server/functions/getAIIntegrationStatus/entry.ts')).default;
const request=body=>new Request('https://app.example',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
let response=await configure(request({workspaceId:'tenantA',settings:{voice_enabled:true}}));check(response.status===403&&!updated,'Customer cannot change models');
user=null;response=await status(request({}));check(response.status===401,'Anonymous cannot inspect integration');
user={role:'admin',staff_role:'owner'};response=await configure(request({workspaceId:'tenantA',settings:{answer_provider:'openai'}}));check(response.status===400,'Missing key prevents activating OpenAI answers');
env.OPENAI_API_KEY='synthetic-test-key';
response=await configure(request({workspaceId:'tenantA',settings:{answer_provider:'openai',answer_model:'gpt-4.1',speech_model:'tts-1',voice_name:'nova',owner_email:'injected'}}));check(response.status===200&&updated.id==='tenantA'&&updated.values.voice_name==='nova'&&!('owner_email' in updated.values),'Admin assignment is tenant-bound and field-allowlisted');
let payload;globalThis.fetch=async(url,options)=>{payload=options?.body?JSON.parse(options.body):null;return url.endsWith('/models')?Response.json({data:[{id:'gpt-4.1-mini'}]}):Response.json({status:'completed',output:[{content:[{type:'output_text',text:'{"supported":false,"evidence":[]}'}]}]});};
response=await status(request({test:true}));const data=await response.json();check(data.tested&&data.availableModels.includes('gpt-4.1-mini')&&!JSON.stringify(data).includes(env.OPENAI_API_KEY),'Connection test exposes no key');
const schema={type:'object',properties:{supported:{type:'boolean'},evidence:{type:'array',items:{type:'object',properties:{quote:{type:'string'}},required:['quote']}}},required:['supported','evidence']};
await ai.generateEvidence({}, {answer_provider:'openai'}, {prompt:'Synthetic test',response_json_schema:schema});
check(payload.model==='gpt-4.1-mini'&&payload.store===false&&payload.tools.length===0,'Tenant model uses no tools and disables response storage');
check(payload.text.format.schema.additionalProperties===false&&payload.text.format.schema.properties.evidence.items.additionalProperties===false,'Strict nested output schema');
// Claude uses a separate credential, model catalogue and structured answer path.
assert.throws(()=>ai.validateAI({answer_provider:'anthropic',answer_model:'gpt-4.1'}));checks++;
assert.throws(()=>ai.validateAI({answer_provider:'openai',answer_model:'claude-sonnet-5-5'}));checks++;
delete env.ANTHROPIC_API_KEY;
response=await configure(request({workspaceId:'tenantA',settings:{answer_provider:'anthropic',answer_model:'claude-sonnet-5-5'}}));
check(response.status===400,'Claude cannot be activated without its own key');
env.ANTHROPIC_API_KEY='synthetic-anthropic-key';
response=await configure(request({workspaceId:'tenantA',settings:{answer_provider:'anthropic',answer_model:'claude-sonnet-5-5',owner_email:'injected'}}));
check(response.status===200&&updated.values.answer_provider==='anthropic'&&!('owner_email' in updated.values),'Claude assignment is tenant-bound and allowlisted');
let calledUrl,calledHeaders;
globalThis.fetch=async(url,options)=>{calledUrl=url;calledHeaders=options.headers;payload=options.body?JSON.parse(options.body):null;return url.includes('/models')?Response.json({data:[{id:'claude-sonnet-5-5'},{id:'untrusted-model'}]}):Response.json({stop_reason:'end_turn',content:[{type:'text',text:'{"supported":false,"evidence":[]}'}]});};
response=await status(request({provider:'anthropic',test:true}));const claudeStatus=await response.json();
check(claudeStatus.tested&&claudeStatus.availableModels.length===1&&claudeStatus.providers.anthropic.configured&&!JSON.stringify(claudeStatus).includes(env.ANTHROPIC_API_KEY),'Claude connection test filters models and exposes no key');
check(calledHeaders['x-api-key']===env.ANTHROPIC_API_KEY&&!calledHeaders.Authorization&&calledUrl.startsWith('https://api.anthropic.com/v1/models'),'Claude test uses its own API and credential');
delete env.OPENAI_API_KEY;
const evidence=await ai.generateEvidence({}, {answer_provider:'anthropic',answer_model:'claude-sonnet-5-5'}, {prompt:'Synthetic approved knowledge',response_json_schema:schema});
check(evidence.supported===false&&calledUrl==='https://api.anthropic.com/v1/messages'&&payload.model==='claude-sonnet-5-5','Local preview uses Claude when selected even without an OpenAI key');
check(payload.output_config.format.schema.properties.evidence.items.additionalProperties===false&&!payload.tools,'Claude evidence uses nested structured output without tools');
for(const stop_reason of ['max_tokens','refusal','tool_use']){
 globalThis.fetch=async()=>Response.json({stop_reason,content:[{type:'text',text:'{"supported":true,"evidence":[]}'}]});
 await assert.rejects(()=>ai.generateEvidence({}, {answer_provider:'anthropic',answer_model:'claude-sonnet-5-5'}, {prompt:'Synthetic',response_json_schema:schema}),/could not complete/);checks++;
}
globalThis.fetch=async()=>Response.json({stop_reason:'end_turn',content:[{type:'text',text:'invalid'}]});
await assert.rejects(()=>ai.generateEvidence({}, {answer_provider:'anthropic',answer_model:'claude-sonnet-5-5'}, {prompt:'Synthetic',response_json_schema:schema}),/invalid answer/);checks++;
for(const statusCode of [401,403,429,500]){
 globalThis.fetch=async()=>new Response(env.ANTHROPIC_API_KEY,{status:statusCode});
 await assert.rejects(()=>ai.anthropic('models'),error=>!error.message.includes(env.ANTHROPIC_API_KEY));checks++;
}
user={role:'user'};response=await status(request({provider:'anthropic',test:true}));check(response.status===403,'Customers cannot inspect or test the shared Claude connection');
user={role:'admin',staff_role:'owner'};response=await status(request({provider:'unknown'}));check(response.status===400,'Unknown providers are rejected');
console.log(checks+' central integration and tenant configuration checks passed.');
