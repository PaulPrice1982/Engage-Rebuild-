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
  else if(match[2].endsWith('/runtime/integrations.ts'))source=source.replace(match[0],'const extractDocument=async()=>{globalThis.__pilotExtracted=true;return ({text:"Synthetic reference text sufficiently long to index in the test.",file_uri:"local-private:synthetic.pdf"});};');
  // Node built-ins load as they are (as in guardrails.mjs); knowledge uploads now read zip files with node:zlib.
  else if(match[2].startsWith('node:'))continue;
  else {const target=fileURLToPath(new URL(match[2],pathToFileURL(path)));const module=await load(target),key='__voice_module_'+moduleCount++;globalThis[key]=module;source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');}
 }
 const result=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
 cache.set(path,result);return result;
}
const check=(value,label)=>{assert.ok(value,label);checks++;};
const env=process.env;globalThis.Deno={env:{get:name=>env[name]}};

const pilot=await load('server/shared/pilot.ts'),login=(await load('server/functions/pilotLogin/entry.ts')).default,manage=(await load('server/functions/managePilotAccess/entry.ts')).default,access=await load('server/shared/access.ts'),guards=await load('server/shared/guardrails.ts');
let user={email:'platform@example.com',role:'admin',staff_role:'owner'},settings=[],grants=[],sessions=[];
const ws={id:'tenantA',business_name:'Synthetic pilot',status:'active',owner_email:'owner@example.com',admin_emails:[],member_emails:['staff@example.com'],access_mode:'internal'};
function match(row,q){return Object.entries(q).every(([k,v])=>v&&typeof v==='object'&&'$in'in v?v.$in.includes(row[k]):row[k]===v);}
function entity(rows,prefix){return {filter:async q=>rows.filter(row=>match(row,q)),get:async id=>rows.find(row=>row.id===id)||null,create:async values=>{const row={id:prefix+rows.length,...values};rows.push(row);return row;},update:async(id,values)=>Object.assign(rows.find(row=>row.id===id),values)};}
const client={auth:{me:async()=>user},asServiceRole:{entities:{PilotSettings:entity(settings,'setting'),PilotGrant:entity(grants,'grant'),PilotSession:entity(sessions,'session'),Workspace:{get:async id=>id===ws.id?ws:null}}}};globalThis.__client=client;
const request=body=>new Request('https://app.example',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
const call=async(fn,body)=>{const response=await fn(request(body));return {status:response.status,data:await response.json()};};
check((await call(manage,{workspaceId:ws.id})).data.enabled===false,'Pilot defaults disabled');
check((await call(login,{workspaceId:ws.id,email:ws.owner_email,password:'x'.repeat(64)})).status===403,'Disabled mode rejects pilot sign-in');
user={email:ws.owner_email,role:'user'};check((await call(manage,{action:'toggle',enabled:true})).status===403,'Customer cannot enable pilot mode');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};await call(manage,{action:'toggle',enabled:true});
check((await call(manage,{action:'issue',workspaceId:ws.id,email:'unassigned@example.com'})).status===400,'Unassigned email cannot receive pilot access');
check((await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email,days:31})).status===400,'Grant expiry capped at 30 days');
let issued=await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email,days:7});
check(issued.status===200&&issued.data.password.length===64,'Strong temporary password issued');
check(!JSON.stringify(grants).includes(issued.data.password)&&grants[0].salt.length===64,'Only salted password hash is persisted');
check(!(await call(manage,{action:'status',workspaceId:ws.id})).data.password,'Password cannot be recovered through status');
user=null;
let r=await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password});check(r.status===200&&r.data.token.length===64,'Unverified customer can authenticate with issued pilot password');
const token=r.data.token;
check(!JSON.stringify(sessions).includes(token),'Only session-token digest is persisted');
let principal=await pilot.pilotPrincipal(client,token);
check(principal.role==='user'&&principal.pilot_workspace_id===ws.id&&principal.pilot_role==='customer_admin','Pilot identity is tenant-bound and never platform admin');
check(!(await access.authorizeWorkspace(client,principal,ws.id)).error,'Pilot admin may manage its assigned tenant');
check((await access.authorizeWorkspace({...client,asServiceRole:{entities:{Workspace:{get:async()=>({...ws,id:'tenantB'})}}}},principal,'tenantB')).status===403,'Pilot identity cannot access another tenant even with same owner email');
check((await pilot.requestUser(client,request({_pilotSession:token}))).email===ws.owner_email,'JSON session reaches authenticated tenant handlers');
const consumed=request({_pilotSession:token});await consumed.json();check(await guards.widgetAccess(client,ws,consumed,'',token),'Pilot widget access works after its JSON body has been consumed');
check(!await pilot.requestUser(client,request({_pilotSession:'forged'})),'Invalid pilot token never becomes native identity');
const form=new FormData();form.set('_pilotSession',token);form.set('file',new File(['test'],'source.txt'));check((await pilot.requestUser(client,new Request('https://app.example',{method:'POST',body:form}))).email===ws.owner_email,'Multipart uploads carry pilot identity');
check(!await guards.widgetAccess(client,{...ws,id:'tenantB'},request({_pilotSession:token}),''),'Pilot cannot ask another internal tenant');
user={email:'platform@example.com',role:'admin',staff_role:'owner'};await call(manage,{action:'revoke',workspaceId:ws.id,email:ws.owner_email});check(!await pilot.pilotPrincipal(client,token),'Revocation immediately invalidates sessions');
issued=await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email});user=null;r=await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password});const second=r.data.token;
sessions.at(-1).expires_at=new Date(Date.now()-1000).toISOString();check(!await pilot.pilotPrincipal(client,second),'Expired session is rejected');
r=await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password});const third=r.data.token;
user={role:'admin',staff_role:'owner',email:'platform@example.com'};await call(manage,{action:'toggle',enabled:false});check(!await pilot.pilotPrincipal(client,third),'Global off switch immediately invalidates active sessions');
await call(manage,{action:'toggle',enabled:true});user=null;check((await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password})).status===401,'Re-enabling never resurrects old passwords');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};issued=await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email});user=null;
for(let i=0;i<5;i++)await call(login,{workspaceId:ws.id,email:ws.owner_email,password:'wrong'.repeat(16)});
check((await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password})).status===429,'Five failures temporarily lock credential');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};issued=await call(manage,{action:'issue',workspaceId:ws.id,email:'staff@example.com'});user=null;r=await call(login,{workspaceId:ws.id,email:'staff@example.com',password:issued.data.password});principal=await pilot.pilotPrincipal(client,r.data.token);
check(principal.pilot_role==='agent_user'&&(await access.authorizeWorkspace(client,principal,ws.id)).status===403,'Pilot staff user cannot administer customer');
ws.member_emails=[];check(!await pilot.pilotPrincipal(client,r.data.token),'Removing tenant membership also blocks pilot session');
ws.member_emails=['staff@example.com'];await pilot.revokePilotEmails(client,ws.id,['staff@example.com']);check(!await pilot.pilotPrincipal(client,r.data.token),'Explicit membership revocation prevents old credentials being resurrected by re-adding the email');
user={role:'admin',staff_role:'owner',email:'platform@example.com'};issued=await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email});user=null;r=await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password});const priorToken=r.data.token;user={role:'admin',staff_role:'owner',email:'platform@example.com'};await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email});check(!await pilot.pilotPrincipal(client,priorToken),'Reissuing a password invalidates prior sessions');
grants.find(g=>g.email===ws.owner_email).expires_at=new Date(Date.now()-1000).toISOString();user=null;check((await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password})).status===401,'Expired password grant cannot sign in');

user={role:'admin',staff_role:'owner',email:'platform@example.com'};issued=await call(manage,{action:'issue',workspaceId:ws.id,email:ws.owner_email});user=null;r=await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password});const uploadToken=r.data.token;
ws.status='paused';check(!!await pilot.pilotPrincipal(client,uploadToken),'Pausing only the assistant does not suspend pilot customer portal access');ws.status='active';
let uploadCount=0;const imported=[];
client.asServiceRole.integrations={Core:{UploadPrivateFile:async({file})=>{uploadCount++;return {file_uri:'private://fresh-pilot-file'};},CreateFileSignedUrl:async()=>({signed_url:'https://files.example/fresh-pilot-file'}),InvokeLLM:async()=>({text:'Synthetic pilot document describing an approved consulting service and its delivery process.'})}};
client.asServiceRole.entities.KnowledgeSource=entity(imported,'source');client.asServiceRole.entities.KnowledgeChunk={bulkCreate:async()=>{}};
const documentImport=(await load('server/functions/ingestDocument/entry.ts')).default;
const uploadForm=new FormData();uploadForm.set('_pilotSession',uploadToken);uploadForm.set('workspaceId',ws.id);uploadForm.set('file',new File(['synthetic'],'synthetic.pdf',{type:'application/pdf'}));
const uploaded=await documentImport(new Request('https://app.example',{method:'POST',body:uploadForm}));
check(uploaded.status===200&&globalThis.__pilotExtracted===true&&imported[0].approved===false,'Pilot admin uploads through authorised service storage and source remains unapproved');
ws.access_version='customer-lifecycle-changed';check(!await pilot.pilotPrincipal(client,uploadToken),'Customer access-epoch change revokes pilot sessions permanently');check([401,403].includes((await call(login,{workspaceId:ws.id,email:ws.owner_email,password:issued.data.password})).status),'Old pilot password cannot sign in after a customer access-epoch change');
for(const name of ['PilotSettings','PilotGrant','PilotSession']){const schema=JSON.parse(fs.readFileSync('server/schemas/'+name+'.jsonc','utf8'));check(Object.values(schema.rls).every(rule=>rule.user_condition.role==='__service_only__'),name+' has no browser-readable or writable records');}
console.log(checks+' pilot authentication, expiry, revocation and isolation checks passed.');
