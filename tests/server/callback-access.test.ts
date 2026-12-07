import * as scope from '../../server/shared/approved-scope.ts';
import * as team from '../../server/shared/team-handover.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import ts from 'typescript';
import * as access from '../../server/shared/access.ts';
import * as schema from '../../server/shared/callback-schema.ts';
import * as errors from '../../server/runtime/errors.ts';
import {publicResult} from '../../server/shared/callback-service.ts';
test('callback API enforces tenant, role, origin, session, expiry and revocation boundaries',async()=>{
 let user:any=null,originAllowed=true;
 const rows:any={Workspace:[{id:'A',owner_email:'a@example.com',embed_key:'embed-key-A',status:'active',access_version:'v1'},{id:'B',owner_email:'b@example.com',embed_key:'embed-key-B',status:'active'}],Conversation:[{id:'convA',workspace_id:'A',access_version:'v1',session_digest:schema.hash('synthetic-token'),expires_at:new Date(Date.now()+600000).toISOString(),callback_config:{...schema.DEFAULT_CALLBACK,host_account_id:'private-host',version:1}}],KnowledgeSource:[{id:'approved-A',workspace_id:'A',status:'ready',approved:true}],CallbackRequest:[{id:'requestB',workspace_id:'B',contact_id:'private-contact'}]};
 const matches=(row:any,q:any)=>Object.entries(q||{}).every(([k,v])=>row[k]===v);
 const entity=(name:string)=>({get:async(id:string)=>{const r=(rows[name]||[]).find((r:any)=>r.id===id);if(!r)throw Error('missing');return {...r};},filter:async(q:any)=>(rows[name]||[]).filter((r:any)=>matches(r,q)),count:async(q:any)=>(rows[name]||[]).filter((r:any)=>matches(r,q)).length,update:async(id:string,v:any)=>Object.assign(rows[name].find((r:any)=>r.id===id),v)});
 const client={asServiceRole:{entities:new Proxy({},{get:(_,name:string)=>entity(name)})}};
 const deps:any={'../../shared/approved-scope.ts':scope,'../../shared/team-handover.ts':team,'../../shared/handoff.ts':{handoffConfig:async()=>null},
 '../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{entity,atomic:async(_key:any,work:any)=>work()},'../../runtime/errors.ts':errors,
 '../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':access,'../../shared/guardrails.ts':{widgetAccess:async()=>originAllowed,digestToken:async(token:string)=>schema.hash(token)},
 '../../shared/callback-config.ts':{},'../../shared/callback-schema.ts':schema,'../../shared/callback-calendar.ts':{},
 '../../shared/callback-service.ts':{publicResult,createCallback:async()=>({row:{id:'requestA',contact_id:'private-contact',workspace_id:'A',status:'New',reservation_state:'none'}})},
 // v0.7 handoff: manageCallbacks now imports team calendar routing. This hand-rolled loader needs every import stubbed;
 // with no team calendars the real module returns the calendar config unchanged, which is what this stub does.
 '../../shared/team-calendars.ts':{routedCallbackConfig:async(_workspace:any,_conversation:any,config:any)=>config,recordAssignment:async(_w:any,_c:any,row:any)=>row},
 };
 let source=await readFile('server/functions/manageCallbacks/entry.ts','utf8');let count=0;
 for(const match of [...source.matchAll(/import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"];?/g)]){const key='__callback_access_'+count++;(globalThis as any)[key]=deps[match[2]];source=source.replace(match[0],`const {${match[1]}}=globalThis[${JSON.stringify(key)}];`);}
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 const handler=(await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'))).default;
 const call=async(body:any)=>{const response=await handler(new Request('https://example.test/api/functions/manageCallbacks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}));return {status:response.status,data:await response.json()};};
 assert.equal((await call({action:'list',workspaceId:'A'})).status,401);
 user={id:'ownerA',email:'a@example.com',role:'user'};
 assert.equal((await call({action:'list',workspaceId:'B'})).status,403);
 assert.equal((await call({action:'saveDefault',workspaceId:'A',config:{}})).status,403);
 assert.equal((await call({action:'detail',workspaceId:'A',requestId:'requestB'})).status,404);
 const visitor={action:'context',key:'embed-key-A',conversationId:'convA',sessionToken:'synthetic-token'};
 assert.equal((await call({...visitor,sessionToken:'wrong'})).status,403);
 assert.equal((await call({...visitor,key:'embed-key-B'})).status,403);
 originAllowed=false;assert.equal((await call(visitor)).status,403);originAllowed=true;
 rows.Conversation[0].expires_at='invalid';assert.equal((await call(visitor)).status,403);rows.Conversation[0].expires_at=new Date(Date.now()+600000).toISOString();
 rows.Conversation[0].access_version='revoked';assert.equal((await call(visitor)).status,403);rows.Conversation[0].access_version='v1';
 const context=await call(visitor);assert.equal(context.status,200);assert(!JSON.stringify(context.data).includes('private-host'));
 assert.equal((await call({...visitor,action:'submit'})).status,403);
 assert.equal((await call({...visitor,action:'availability'})).status,403);
 Object.assign(rows.Conversation[0],{approved_handoff_source_id:'approved-A',approved_handoff_scope_key:'passage-A',bd_handoff:'accepted'});
 const result=await call({...visitor,action:'submit'});assert.equal(result.status,200);assert.deepEqual(Object.keys(result.data).sort(),['message','pending','requestId','status']);assert(!JSON.stringify(result.data).includes('private-contact'));
 rows.KnowledgeSource[0].approved=false;assert.equal((await call({...visitor,action:'submit'})).status,403);
});

test('calendar and enquiry edits preserve the other section even when a browser draft is stale',async()=>{
 const {loadSource}=await import('./helpers/load-source.ts');let config:any={...schema.DEFAULT_CALLBACK,provider:'internal',host_account_id:'internal:A',fields:[{key:'project',label:'Project',type:'short_text',required:false}]};
 const entity=name=>({get:async()=>({id:'A',owner_email:'owner@example.invalid'}),filter:async()=>[]});
 const deps:any={'../../shared/approved-scope.ts':scope,'../../shared/team-handover.ts':team,'../../shared/handoff.ts':{handoffConfig:async()=>null},'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:{entities:{Workspace:entity('Workspace')}}})},'../../runtime/store.ts':{entity,atomic:async(_key,fn)=>fn()},'../../runtime/errors.ts':errors,'../../shared/pilot.ts':{requestUser:async()=>({id:'owner',email:'owner@example.invalid'})},'../../shared/access.ts':access,'../../shared/guardrails.ts':{},'../../shared/callback-config.ts':{callbackDraft:async()=>({draft:{config:structuredClone(config)},defaults:{config:schema.DEFAULT_CALLBACK}}),saveCallbackDraft:async(_id,input)=>{config=schema.validateConfig(input.config);}},'../../shared/callback-schema.ts':schema,'../../shared/callback-service.ts':{},'../../shared/callback-calendar.ts':{}};
 const handler=(await loadSource('server/functions/manageCallbacks/entry.ts',deps)).default;
 const call=async body=>{const response=await handler(new Request('https://dev.example/api',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));assert.equal(response.status,200,JSON.stringify(await response.json()));};
 await call({action:'saveDraft',scope:'availability',config:{...config,duration:30,fields:[]}});assert.equal(config.duration,30);assert.equal(config.fields[0].key,'project');
 await call({action:'saveDraft',scope:'questions',config:{...schema.DEFAULT_CALLBACK,duration:5,fields:[{key:'service',label:'Service',type:'short_text',required:true}]}});assert.equal(config.duration,30);assert.equal(config.fields[0].key,'service');
 await call({action:'reset',scope:'availability'});assert.equal(config.duration,schema.DEFAULT_CALLBACK.duration);assert.equal(config.fields[0].key,'service');
 await call({action:'reset',scope:'questions'});assert.equal(config.provider,'internal');assert.deepEqual(config.fields,[]);
});
