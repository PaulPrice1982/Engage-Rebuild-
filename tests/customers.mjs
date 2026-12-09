import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {encodeVoiceWav,createVoiceCapture} from '../src/lib/voiceCapture.js';
const cache=new Map();let moduleCount=0,checks=0;
async function load(path){
 if(cache.has(path))return cache.get(path);
 let source=fs.readFileSync(path,'utf8');if(path.replaceAll('\\','/').endsWith('/ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");if(path.endsWith('/ai.ts')||path.endsWith('\\ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");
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

const manage=(await load('server/functions/manageCustomer/entry.ts')).default,access=await load('server/shared/access.ts'),guards=await load('server/shared/guardrails.ts'),dataFn=(await load('server/functions/getWorkspaceData/entry.ts')).default;
let user=null,updates=0,deletes=0;
const ws={id:'tenantA',business_name:'Synthetic lifecycle customer',owner_email:'owner@example.com',admin_emails:[],member_emails:[],status:'active',embed_key:'original-embed-key',access_mode:'internal'};
const client={auth:{me:async()=>user},asServiceRole:{entities:{Workspace:{get:async id=>id===ws.id?ws:null,filter:async q=>q.owner_email===ws.owner_email?[ws]:[],update:async(id,value)=>{updates++;Object.assign(ws,value);return ws;},delete:async()=>{deletes++;}},KnowledgeSource:{filter:async()=>[{id:'retained-source'}]}}}};globalThis.__client=client;
const req=body=>new Request('https://app.example',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({workspaceId:ws.id,...body})});
const call=async(fn,body)=>{const response=await fn(req(body));return {status:response.status,data:await response.json()};};
check((await call(manage,{action:'suspend'})).status===401,'Anonymous lifecycle control denied');
user={role:'user',email:ws.owner_email};check((await call(manage,{action:'delete',confirmName:ws.business_name})).status===403&&updates===0,'Customer admin cannot suspend or delete its account');
// v0.7: suspending now requires a reason of at least 5 characters (staff console, as in Revenue Office), so the suspend
// calls below give one. Changed because the requested behaviour changed; the lifecycle checks themselves are unchanged.
user={role:'admin',staff_role:'owner',email:'platform@example.com'};check((await call(manage,{action:'suspend'})).status===400&&ws.customer_state!=='suspended','Suspension without a reason is refused');
let r=await call(manage,{action:'suspend',reason:'Unpaid invoice for November'});
check(r.status===200&&ws.customer_state==='suspended'&&ws.status==='paused','Suspend stops assistant and marks customer suspended');
const suspendedVersion=ws.access_version;check(suspendedVersion.length===64,'Suspension rotates access epoch');
check(!await guards.widgetAccess(client,ws,req({}),''),'Suspended assistant denies even platform-admin preview');
user={role:'user',email:ws.owner_email};check((await access.authorizeWorkspace(client,user,ws.id)).status===403,'Suspended customer cannot read or manage knowledge');
check((await call(dataFn,{action:'workspaces'})).data.workspaces.length===0,'Suspended customer is omitted from customer portal');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};await call(manage,{action:'reactivate'});check(ws.customer_state==='active'&&ws.status==='active','Reactivation restores prior live assistant state');
// Move booking follow-up: Detent staff listed only as a member of a customer's workspace open it in Portal as a
// manager, but are marked staff:true so Move booking is hidden (the server refuses them); the owner is not marked.
{const filter=client.asServiceRole.entities.Workspace.filter;client.asServiceRole.entities.Workspace.filter=async q=>q.owner_email===ws.owner_email||(q.member_emails?.$in||[]).some(e=>(ws.member_emails||[]).includes(e))?[ws]:[];
 ws.member_emails=['platform@example.com'];
 const staffEntry=(await call(dataFn,{action:'workspaces'})).data.workspaces[0];
 check(staffEntry?.accessRole==='customer_admin'&&staffEntry.staff===true,'Detent staff opening a customer workspace in Portal are marked as staff');
 user={role:'user',email:ws.owner_email};const ownerEntry=(await call(dataFn,{action:'workspaces'})).data.workspaces[0];
 check(ownerEntry?.accessRole==='customer_admin'&&!('staff' in ownerEntry),'The workspace owner is not marked as staff');
 // A person in admin_emails is the business, never marked staff, even when also a platform admin and a member.
 ws.admin_emails=['platform@example.com'];user={role:'admin',staff_role:'owner',email:'Platform@Example.com'};
 const adminEntry=(await call(dataFn,{action:'workspaces'})).data.workspaces[0];
 check(adminEntry?.accessRole==='customer_admin'&&!('staff' in adminEntry),'A workspace admin is never marked as staff');
 user={role:'user',email:'platform@example.com'};check(!('staff' in (await call(dataFn,{action:'workspaces'})).data.workspaces[0]),'A workspace admin without a platform role is not marked as staff');
 ws.admin_emails=[];
 // A pilot share-link user who manages the workspace but is not its owner or an admin is marked staff, as the server
 // refuses them a move; the owner signing in by share link is not.
 user={role:'user',email:'pilot.guest@example.com',pilot_workspace_id:ws.id,pilot_role:'customer_admin'};
 const pilotEntry=(await call(dataFn,{action:'workspaces'})).data.workspaces[0];
 check(pilotEntry?.accessRole==='customer_admin'&&pilotEntry.staff===true,'A pilot share-link manager who is not the business is marked as staff');
 user={role:'user',email:ws.owner_email,pilot_workspace_id:ws.id,pilot_role:'customer_admin'};
 check(!('staff' in (await call(dataFn,{action:'workspaces'})).data.workspaces[0]),'The owner signing in by share link is not marked as staff');
 ws.member_emails=[];client.asServiceRole.entities.Workspace.filter=filter;}
check(ws.access_version===suspendedVersion,'Reactivation never restores old access epoch');
user={role:'admin',staff_role:'administrator',email:'admin@example.com'};check((await call(manage,{action:'delete',confirmName:ws.business_name})).status===403&&ws.customer_state==='active','v0.7: only a platform owner can archive a customer');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};check((await call(manage,{action:'delete',confirmName:'Wrong customer'})).status===400&&ws.customer_state==='active','Deletion requires exact customer name');
await call(manage,{action:'delete',confirmName:ws.business_name});
check(ws.customer_state==='archived'&&ws.status==='paused'&&ws.embed_key!=='original-embed-key','Archive blocks customer and rotates embed key');
check(ws.access_version!==suspendedVersion&&deletes===0,'Archive revokes old sessions without irreversible record deletion');
user={role:'user',email:ws.owner_email};check((await call(dataFn,{action:'sources'})).status===403,'Deleted customer cannot read retained knowledge');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};const deletedKey=ws.embed_key;await call(manage,{action:'restore'});
check(ws.customer_state==='active'&&ws.status==='paused'&&ws.embed_key===deletedKey,'Restore retains new embed key and leaves assistant paused');
check((await call(dataFn,{action:'sources'})).data.items[0].id==='retained-source','Restored data is retained');
check((await call(manage,{action:'restore'})).status===409,'Invalid lifecycle transition rejected');
await call(manage,{action:'suspend',reason:'Contract review'});await call(manage,{action:'reactivate'});check(ws.status==='paused','Suspending a paused assistant never activates it on reactivation');
console.log(checks+' customer lifecycle and access-blocking checks passed.');
