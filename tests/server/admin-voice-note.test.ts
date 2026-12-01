import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
import {authorizeWorkspace} from '../../server/shared/access.ts';
import {validateWav} from '../../server/shared/voice.ts';

test('admin voice notes require tenant management access and validate audio before provider use',async()=>{
 let user:any=null,allowed=true,providerCalls=0,reservations=0;
 const workspace={id:'A',owner_email:'owner@example.invalid',voice_enabled:false,customer_state:'active'};
 const client={asServiceRole:{entities:{Workspace:{get:async(id)=>{if(id!=='A')throw Error('missing');return workspace;}}}}};
 const dependencies={createClientFromRequest:()=>client,requestUser:async()=>user,authorizeWorkspace,validateWav,reserveVoiceUse:async()=>{reservations++;return allowed;},openAIRequest:async()=>{providerCalls++;return Response.json({text:'Use a warm and concise tone.'});}};
 const key='__adminNoteTest';globalThis[key]=dependencies;
 const source=fs.readFileSync('server/functions/transcribeAdminNote/entry.ts','utf8').replace(/^import .*;\r?\n/gm,'');
 const handler=(await import('data:text/javascript;base64,'+Buffer.from('const {createClientFromRequest,requestUser,authorizeWorkspace,validateWav,reserveVoiceUse,openAIRequest}=globalThis.'+key+';\n'+ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'))).default;
 const wav=new Uint8Array(44+16000),view=new DataView(wav.buffer),put=(at,text)=>{for(let i=0;i<text.length;i++)wav[at+i]=text.charCodeAt(i);};
 put(0,'RIFF');view.setUint32(4,wav.length-8,true);put(8,'WAVE');put(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);put(36,'data');view.setUint32(40,16000,true);
 const call=async(audio=wav)=>{const form=new FormData();form.set('workspaceId','A');form.set('file',new Blob([audio]),'note.wav');return handler(new Request('https://dev.example/api/functions/transcribeAdminNote',{method:'POST',body:form}));};
 const old=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='synthetic-key';
 try{
  assert.equal((await call()).status,401);user={email:'foreign@example.invalid'};assert.equal((await call()).status,403);
  user={email:workspace.owner_email,pilot_workspace_id:'B'};assert.equal((await call()).status,403);
  user={email:workspace.owner_email};workspace.customer_state='suspended';assert.equal((await call()).status,403);workspace.customer_state='active';
  assert.equal((await call(new Uint8Array(50))).status,400);assert.equal(providerCalls,0);assert.equal(reservations,0);
  allowed=false;assert.equal((await call()).status,429);assert.equal(providerCalls,0);
  allowed=true;const result=await call();assert.equal(result.status,200);assert.deepEqual(await result.json(),{text:'Use a warm and concise tone.'});assert.equal(providerCalls,1);
  // Draft transcription works even when visitor voice is disabled, and never updates settings.
  assert.equal(workspace.voice_enabled,false);
  delete process.env.OPENAI_API_KEY;assert.equal((await call()).status,503);assert.equal(providerCalls,1);
 }finally{if(old===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=old;delete globalThis[key];}
});
