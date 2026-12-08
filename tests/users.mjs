import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {encodeVoiceWav,createVoiceCapture} from '../src/lib/voiceCapture.js';
const cache=new Map();let moduleCount=0,checks=0;
async function load(path){
 if(cache.has(path))return cache.get(path);
 let source=fs.readFileSync(path,'utf8');if(path.endsWith('/ai.ts')||path.endsWith('\\ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if((match[2].startsWith('npm:')||match[2].endsWith('/runtime/client.ts')))source=source.replace(match[0],'const createClientFromRequest=()=>globalThis.__client;');
  else if(match[2].startsWith('node:'))continue;
  else {const target=fileURLToPath(new URL(match[2],pathToFileURL(path)));const module=await load(target),key='__voice_module_'+moduleCount++;globalThis[key]=module;source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');}
 }
 const result=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
 cache.set(path,result);return result;
}
const check=(value,label)=>{assert.ok(value,label);checks++;};
const env=process.env;globalThis.Deno={env:{get:name=>env[name]}};

const manage=(await load('server/functions/manageWorkspaceUsers/entry.ts')).default,dataFn=(await load('server/functions/getWorkspaceData/entry.ts')).default;
const access=await load('server/shared/access.ts'),guards=await load('server/shared/guardrails.ts');
let user=null,invites=[],updates=0;
const ws={id:'tenantA',business_name:'Synthetic customer',owner_email:'owner@example.com',admin_emails:[],member_emails:[],status:'active',access_mode:'internal',embed_key:'test-embed-key'};
const accounts=[{email:'owner@example.com',full_name:'Owner'},{email:'existing@example.com',role:'user'}];
function matches(row,query){return Object.entries(query).every(([key,value])=>value&&typeof value==='object'&&'$in' in value?(Array.isArray(row[key])?row[key].some(item=>value.$in.includes(item)):value.$in.includes(row[key])):row[key]===value);}
const service={entities:{
 PilotGrant:{filter:async()=>[],update:async()=>{}},
 Workspace:{get:async id=>id===ws.id?ws:null,filter:async query=>[ws].filter(row=>matches(row,query)),update:async(id,values)=>{updates++;Object.assign(ws,values);}},
 User:{filter:async query=>accounts.filter(row=>matches(row,query))},
 KnowledgeSource:{filter:async()=>[{id:'source',workspace_id:ws.id,owner_email:'owner@example.com'}]},
 Conversation:{get:async id=>({id,workspace_id:id==='other'?'tenantB':ws.id}),filter:async()=>[{id:'conv',workspace_id:ws.id}]},
 Message:{filter:async()=>[{id:'message',workspace_id:ws.id}]}
}};
globalThis.__client={auth:{me:async()=>user},asServiceRole:service,users:{inviteUser:async(email,role)=>invites.push({email,role})}};
const req=body=>new Request('https://app.example',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:ws.id,...body})});
const call=async(fn,body)=>{const response=await fn(req(body));return {status:response.status,data:await response.json()};};
let r=await call(manage,{action:'list'});check(r.status===401,'Anonymous denied user management');
user={email:'owner@example.com',role:'user'};check((await call(manage,{action:'add',email:'intruder@example.com',role:'customer_admin'})).status===403&&updates===0,'Customer owner cannot grant admin roles through super-admin endpoint');
user={email:'super@example.com',role:'admin',staff_role:'owner'};
check((await call(manage,{action:'add',email:'new@example.com',role:'admin'})).status===400,'Platform admin role cannot be assigned as tenant role');
r=await call(manage,{action:'add',email:' NEW@Example.com ',role:'customer_admin'});
check(r.status===200&&ws.admin_emails.includes('new@example.com')&&invites.length===0,'Adding normalizes customer admin and sends no email');
check((await call(manage,{action:'add',email:'new@example.com',role:'agent_user'})).status===409,'Duplicate rejected');
user={email:'new@example.com',role:'user'};
check(!(await access.authorizeWorkspace(globalThis.__client,user,ws.id)).error,'Additional customer admin can administer own workspace');
check(await guards.widgetAccess(globalThis.__client,ws,req({}),''),'Additional customer admin can use internal agent');
r=await call(dataFn,{action:'workspaces'});check(r.data.workspaces[0].accessRole==='customer_admin','Additional admin discovers own workspace');
check((await call(dataFn,{action:'sources'})).status===200,'Additional admin reads knowledge using checked endpoint');
check((await call(dataFn,{action:'messages',conversationId:'other'})).status===404,'Cross-tenant conversation denied');
user={email:'super@example.com',role:'admin',staff_role:'owner'};
await call(manage,{action:'update',email:'new@example.com',role:'agent_user'});
user={email:'new@example.com',role:'user'};
check((await call(dataFn,{action:'sources'})).status===403,'Demoted user immediately loses knowledge-management access');
r=await call(dataFn,{action:'workspaces'});check(r.data.workspaces[0].accessRole==='agent_user'&&!('owner_email' in r.data.workspaces[0].workspace),'Agent-only discovery does not expose admin settings');
check(await guards.widgetAccess(globalThis.__client,ws,req({}),''),'Agent user retains internal chat access');
user={email:'super@example.com',role:'admin',staff_role:'owner'};await call(manage,{action:'remove',email:'new@example.com'});
user={email:'new@example.com',role:'user'};check(!await guards.widgetAccess(globalThis.__client,ws,req({}),''),'Removed user loses internal agent access on next request');
check((await call(dataFn,{action:'workspaces'})).data.workspaces.length===0,'Removed user no longer discovers workspace');
user={email:'super@example.com',role:'admin',staff_role:'owner'};
check((await call(manage,{action:'remove',email:ws.owner_email})).status===400,'Primary admin cannot be removed without transfer');
await call(manage,{action:'add',email:'pending@example.com',role:'agent_user'});
r=await call(manage,{action:'invite',email:'pending@example.com'});check(r.status===200&&invites[0].role==='user','Explicit invitation always uses global standard-user role');
await call(manage,{action:'transfer',email:'existing@example.com'});
check(ws.owner_email==='existing@example.com','Primary admin transfer is persisted');
user={email:'owner@example.com',role:'user'};check((await call(dataFn,{action:'sources'})).status===403,'Old primary admin cannot read historical sources despite stale owner fields');
user={email:'existing@example.com',role:'user'};check((await call(dataFn,{action:'sources'})).status===200,'New primary admin can read historical knowledge');
for(const name of ['Workspace','KnowledgeSource','Conversation','Message','VoiceUsage']){const schema=JSON.parse(fs.readFileSync('server/schemas/'+name+'.jsonc','utf8'));check(schema.rls.read.user_condition.role==='admin',name+' direct reads cannot bypass live membership revocation');}
console.log(checks+' customer user-management and access-revocation checks passed.');
