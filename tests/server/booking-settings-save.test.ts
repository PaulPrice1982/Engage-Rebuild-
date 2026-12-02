// "How visitors book" must survive a save and a reload through the real Enquiry setup handler (saveSettings).
// Regression: before this fix only team_handover and service_label were kept from the edit, so the chosen method,
// the booking link and its button wording were silently rebuilt from the old record.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';

async function fixture({calendarLive=false}={}){
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active'}]});
 const file='server/functions/manageBdSetup/entry.ts',deps:any={};
 for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>({role:'user',email:'owner@example.com'}),revokePilotEmails:async()=>{}};
  else if(ref.endsWith('/shared/calendar.ts'))deps[ref]={calendarReadiness:async()=>({live:calendarLive,reason:calendarLive?'':'No host has connected and tested their calendar yet.'})};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async body=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 return {...f,call};
}

test('a booking link, its button wording and the chosen method save and reload',async()=>{
 const f=await fixture();
 const before=await f.call({action:'getSettings'});
 assert.equal(before.status,200);
 const meta={...before.data.meta,booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://diary.example.com/book',booking_link_label:'Book a fitting'};
 const saved=await f.call({action:'saveSettings',meta,version:before.data.version});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const reload=await f.call({action:'getSettings'});
 assert.equal(reload.data.meta.booking_mode,'booking_link');
 assert.equal(reload.data.meta.booking_mode_requested,'booking_link');
 assert.equal(reload.data.meta.booking_link_url,'https://diary.example.com/book');
 assert.equal(reload.data.meta.booking_link_label,'Book a fitting');
 // Switching back to the callback form is saved as well, and the link is kept for later.
 const back=await f.call({action:'saveSettings',meta:{...reload.data.meta,booking_mode:'callback_request',booking_mode_requested:'callback_request'},version:reload.data.version});
 assert.equal(back.status,200,JSON.stringify(back.data));
 const again=await f.call({action:'getSettings'});
 assert.equal(again.data.meta.booking_mode,'callback_request');
 assert.equal(again.data.meta.booking_mode_requested,'callback_request');
 assert.equal(again.data.meta.booking_link_url,'https://diary.example.com/book');
});

test('a non-https booking link is refused rather than silently dropped',async()=>{
 const f=await fixture();
 const before=await f.call({action:'getSettings'});
 const saved=await f.call({action:'saveSettings',meta:{booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'http://diary.example.com/book'},version:before.data.version});
 assert.equal(saved.status,400);
 assert.match(saved.data.errors.join(' '),/https:\/\//);
 const reload=await f.call({action:'getSettings'});
 assert.notEqual(reload.data.meta.booking_mode,'booking_link');
});

test('calendar mode waits for a live calendar but the choice is kept',async()=>{
 const offline=await fixture({calendarLive:false});
 const before=await offline.call({action:'getSettings'});
 const saved=await offline.call({action:'saveSettings',meta:{booking_mode:'calendar',booking_mode_requested:'calendar'},version:before.data.version});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const reload=await offline.call({action:'getSettings'});
 assert.equal(reload.data.meta.booking_mode,'callback_request');
 assert.equal(reload.data.meta.booking_mode_requested,'calendar');

 const live=await fixture({calendarLive:true});
 const first=await live.call({action:'getSettings'});
 assert.equal((await live.call({action:'saveSettings',meta:{booking_mode:'calendar'},version:first.data.version})).status,200);
 const liveReload=await live.call({action:'getSettings'});
 assert.equal(liveReload.data.meta.booking_mode,'calendar');
 assert.equal(liveReload.data.meta.booking_mode_requested,'calendar');
});
