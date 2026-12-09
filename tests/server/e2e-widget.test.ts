// v0.7 widget e2e: the server side of what the embedded widget relies on, found while running the real widget in a
// browser on a host page (iPhone 14, iPad and desktop profiles). Real API on SQLite with the provider stub; the
// bridal workspace comes from scripts/e2e-booking-seed.ts. No provider is called.
// - The embed script reads /api/widget-config from the customer's website: any origin, no credentials, cached for no
//   longer than the script's own re-check, and never cached when fresh=1 (the open chat's own check).
// - The appointment request form (booking off) shows each refused detail under its own box, so the server must name
//   the field (fields.phone, fields.email, fields.name) as well as the general message.
// - The chat at /widget loads its configuration with no console sign-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-e2e-widget-'));
const ORIGIN='https://bridal-widget.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'w'.repeat(48)});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const kill=await import('../../server/shared/kill-switch.ts');
const killAdmin=await import('../../server/shared/kill-switch-admin.ts');
const {seedBridalWorkspace}=await import('../../scripts/e2e-booking-seed.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

async function post(name:string,body:any){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
let seeded:any=null;
const bridal=async()=>seeded||(seeded=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_widget_e2e_test_0001'}));

test('widget-config: readable from any website without credentials, cached no longer than the embed re-check, fresh=1 never cached',async()=>{
 const {workspace}=await bridal();
 const cached=await fetch(API+'/api/widget-config?key='+workspace.embed_key,{headers:{origin:'https://www.bridal-shop.example'}});
 assert.equal(cached.status,200);
 assert.equal(cached.headers.get('access-control-allow-origin'),'*');
 assert.equal(cached.headers.get('access-control-allow-credentials'),null,'the website never sends or receives credentials');
 const maxAge=Number(/max-age=(\d+)/.exec(cached.headers.get('cache-control')||'')?.[1]);
 assert.ok(maxAge>0&&maxAge*1000<=kill.EMBED_RECHECK_MS,'a cached answer is never older than the next re-check');
 // Changed 09/12/2026 (screen action audit): while on, the check also carries the chat button's colour and logo, so a
 // change saved in the Command Centre reaches the website without new code. Nothing else is added.
 const cachedBody=await cached.json();assert.equal(cachedBody.status,'on');
 assert.ok(Object.keys(cachedBody).every(k=>['status','accentColour','logoUrl'].includes(k)));
 const fresh=await fetch(API+'/api/widget-config?fresh=1&key='+workspace.embed_key);
 assert.equal(fresh.headers.get('cache-control'),'no-store');
 const service={entities:store.entities()};
 await killAdmin.setCustomerSwitch(service,await store.entity('Workspace').get(workspace.id),{actor:'owner@bridal-e2e.invalid',on:false,confirm:true});
 try{
  assert.deepEqual(await (await fetch(API+'/api/widget-config?fresh=1&key='+workspace.embed_key)).json(),{status:'off'},'the open chat\'s own check sees the switch at once');
 }finally{
  await killAdmin.setCustomerSwitch(service,await store.entity('Workspace').get(workspace.id),{actor:'owner@bridal-e2e.invalid',on:true,confirm:true});
 }
});

test('the chat loads its configuration with no console sign-in, from the business website',async()=>{
 const {workspace}=await bridal();
 const config=await post('getWidgetConfig',{key:workspace.embed_key,hostOrigin:ORIGIN});
 assert.equal(config.status,200,JSON.stringify(config.data));
 assert.equal(config.data.status,'on');
 assert.equal(config.data.config.agentName,'Ivy');
 assert.equal(config.data.config.voiceEnabled,true,'the voice button is shown only when voice is on');
 const other=await post('getWidgetConfig',{key:workspace.embed_key,hostOrigin:'https://not-the-business.example'});
 assert.equal(other.status,403,'another website cannot load this assistant');
});

test('appointment request (booking off): a refused detail is named, so the form can show it under its own box',async()=>{
 const {workspace}=await bridal();
 const session:any={};
 const turn=await post('converseWithAgent',{key:workspace.embed_key,hostOrigin:ORIGIN,message:'Can I book a bridal appointment please?',turnId:randomUUID(),inputMode:'text'});
 assert.equal(turn.status,200,JSON.stringify(turn.data));
 assert.equal(turn.data.bd?.requestType,'appointment','the appointment form is on screen');
 session.conversationId=turn.data.conversationId;session.sessionToken=turn.data.sessionToken;
 const base={key:workspace.embed_key,hostOrigin:ORIGIN,...session,action:'submit',name:'Beth Green',email:'beth@example.invalid',details:'June wedding',requestType:'booking',timezone:'Europe/London',consent:true};
 const refused=await post('manageLeadRequest',{...base,phone:'12'});
 assert.equal(refused.status,400);
 assert.equal(refused.data.error,'Check the highlighted details.');
 assert.ok(refused.data.fields?.phone,'the phone number is named: '+JSON.stringify(refused.data.fields));
 assert.equal(refused.data.fields.email,undefined,'details that were accepted are not named');
 const saved=await post('manageLeadRequest',{...base,phone:'07700 900456'});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.match(saved.data.message,/appointment request has been saved/);
 const lead=await store.entity('LeadRequest').get(saved.data.id);
 assert.equal(lead.appointment_request,true);
});
