// End-to-end bookings and callbacks on the real API and a real SQLite store, with the provider stub in place of OpenAI
// (it calls booking_options when the visitor asks to book or be called back, as Live does). The bridal workspace comes
// from scripts/e2e-booking-seed.ts. Each test drives the same requests the widget and the console make.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readdirSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';

const dir=mkdtempSync(join(tmpdir(),'engage-e2e-booking-'));
const ORIGIN='https://bridal-e2e.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_CAPABILITIES:'guided_handoff,voice_forms,live_voice,elevenlabs,conversation_examples,conversation_web_v1,platform_guardrails',ENGAGE_INTERNAL_SECRET:'e'.repeat(48)});

const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace,BRIDAL_OWNER,BRIDAL_PASSWORD}=await import('../../scripts/e2e-booking-seed.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});

const outbox=()=>{try{return readdirSync(join(dir,'outbox')).sort().map(name=>JSON.parse(readFileSync(join(dir,'outbox',name),'utf8')));}catch{return [];}};
// Team summaries are sent in the background after the visitor's confirmation; wait up to five seconds for one.
async function mailTo(address:string,after:number,ms=5000){const end=Date.now()+ms;while(Date.now()<end){const found=outbox().slice(after).find((m:any)=>m.to===address);if(found)return found;await new Promise(r=>setTimeout(r,100));}return null;}
async function post(name:string,body:any,headers:any={}){
 const response=await fetch(API+'/api/functions/'+name,{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN,...headers},body:JSON.stringify(body)});
 return {status:response.status,data:await response.json().catch(()=>({})) as any};
}
// One visitor: a widget session against one workspace key.
function visitor(key:string){
 const session:any={conversationId:null,sessionToken:null};
 const call=async(name:string,body:any)=>{const result=await post(name,{key,hostOrigin:ORIGIN,...session,...body});if(result.data?.conversationId){session.conversationId=result.data.conversationId;session.sessionToken=result.data.sessionToken||session.sessionToken;}return result;};
 return {session,call,say:(message:string)=>call('converseWithAgent',{message,turnId:randomUUID(),inputMode:'text'})};
}
async function owner(workspaceId:string){
 const login=await fetch(API+'/api/auth/login',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({email:BRIDAL_OWNER,password:BRIDAL_PASSWORD})});
 const {access_token:token}=await login.json() as any;assert.ok(token,'the owner can sign in');
 return (name:string,body:any)=>post(name,{workspaceId,...body},{authorization:'Bearer '+token});
}
let seeded:any=null;
const bridal=async()=>seeded||(seeded=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_bridal_test_0001'}));

test('typed appointment request: the form Live opens is accepted, saved as an appointment request, the team is emailed and the calendar lists it',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Hello, can I book a bridal appointment please?');
 assert.equal(turn.status,200);
 assert.equal(turn.data.bd?.detailsRequired,true,'the appointment form is on screen');
 assert.equal(turn.data.bd?.requestType,'appointment');
 assert.doesNotMatch(turn.data.answer,/\b(?:your|what(?:'s| is))\b.{0,20}\b(?:name|email|phone)\b\?/i,'typed chat never asks for contact details');
 const before=outbox().length;
 // Before the fix this was refused with "Tell the assistant which service you'd like to discuss before arranging a call."
 const saved=await v.call('manageLeadRequest',{action:'submit',name:'Amelia Rose',email:'amelia@example.invalid',phone:'07700 900123',details:'Bridal appointment',preferredTime:'Saturday morning',requestType:'booking',timezone:'Europe/London',consent:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 assert.match(saved.data.message,/appointment request has been saved/);
 const lead=await store.entity('LeadRequest').get(saved.data.id);
 assert.equal(lead.appointment_request,true);assert.equal(lead.callback_state,'requested');assert.equal(lead.workspace_id,workspace.id);
 const team=await mailTo(BRIDAL_OWNER,before);
 assert.ok(team,'the team is emailed');assert.match(team.subject,/Ivory Lane Bridal/);
 const staff=await owner(workspace.id);
 const from=new Date(),to=new Date(Date.now()+14*86400000);
 const listed=await staff('manageInternalCalendar',{action:'list',from:from.toISOString(),to:to.toISOString()});
 assert.equal(listed.status,200);
 assert.ok(listed.data.pending.some((row:any)=>row.id===lead.id),'awaiting confirmation on the Calendar page');
});

test('typed callback request: the callback form offers calendar times, reserves one and emails the visitor and the team',async()=>{
 const {workspace}=await bridal();
 const v=visitor(workspace.embed_key);
 const turn=await v.say('Could you call me back about my dress please?');
 assert.equal(turn.data.bd?.requestType,'callback');
 const times=await v.call('manageCallbacks',{action:'availability'});
 assert.equal(times.status,200,JSON.stringify(times.data));assert.ok(times.data.slots.length>0);
 const before=outbox().length;
 const saved=await v.call('manageCallbacks',{action:'submit',name:'Beth Green',email:'beth@example.invalid',phone:'07700900456',answers:{appointment_type:'Fitting'},start:times.data.slots[0].start,idempotencyKey:randomUUID(),consent:true,confirmed:true});
 assert.equal(saved.status,200,JSON.stringify(saved.data));assert.equal(saved.data.status,'Scheduled');
 assert.ok(await mailTo('beth@example.invalid',before),'the visitor is emailed');
 assert.ok(await mailTo(BRIDAL_OWNER,before),'the team is emailed');
});
