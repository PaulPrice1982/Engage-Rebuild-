// "How visitors book" must survive a save and a reload through the real Enquiry setup handler (saveSettings).
// Regression: before this fix only team_handover and service_label were kept from the edit, so the chosen method,
// the booking link and its button wording were silently rebuilt from the old record.
// Changed 09/12/2026 (Booking options): the booking method, link and button wording are now set only through How
// appointment requests are handled (appointment_handling, audited; tests/server/booking-options.test.ts). The earlier
// cases here asserted that saveSettings saved them, which is no longer the intended behaviour, so they now assert that
// saveSettings ignores them and keeps the values already saved, while the team and service name still save.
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

test('saveSettings saves the service name and keeps the saved booking method and link, whatever an older page sends',async()=>{
 const f=await fixture();
 const before=await f.call({action:'getSettings'});
 assert.equal(before.status,200);
 const saved=await f.call({action:'saveSettings',meta:{...before.data.meta,service_label:'bridal fitting',booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://diary.example.com/book',booking_link_label:'Book a fitting'},version:before.data.version});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const reload=await f.call({action:'getSettings'});
 assert.equal(reload.data.meta.service_label,'bridal fitting');
 assert.equal(reload.data.meta.booking_mode,'callback_request');
 assert.equal(reload.data.meta.booking_link_url,'');
 // A link saved the old way stays, and the next save does not clear or change it.
 const live=f.tables.BDConfigVersion.find((row:any)=>row.status==='published'&&row.version===reload.data.version);
 assert.ok(live,'a live version was written');
 Object.assign(live,{booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://diary.example.com/book',booking_link_label:'Book a fitting'});
 const again=await f.call({action:'saveSettings',meta:{service_label:'fitting',booking_mode:'callback_request',booking_link_url:'https://elsewhere.example.com/x'},version:reload.data.version});
 assert.equal(again.status,200,JSON.stringify(again.data));
 const kept=(await f.call({action:'getSettings'})).data.meta;
 assert.equal(kept.service_label,'fitting');
 assert.equal(kept.booking_mode,'booking_link');
 assert.equal(kept.booking_link_url,'https://diary.example.com/book');
 assert.equal(kept.booking_link_label,'Book a fitting');
});

test('an http booking link sent to saveSettings is ignored, not saved',async()=>{
 const f=await fixture();
 const before=await f.call({action:'getSettings'});
 const saved=await f.call({action:'saveSettings',meta:{booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'http://diary.example.com/book'},version:before.data.version});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const reload=await f.call({action:'getSettings'});
 assert.notEqual(reload.data.meta.booking_mode,'booking_link');
 assert.equal(reload.data.meta.booking_link_url,'');
});

test('calendar mode sent to saveSettings is ignored; the diary is chosen through How appointment requests are handled',async()=>{
 const live=await fixture({calendarLive:true});
 const first=await live.call({action:'getSettings'});
 assert.equal((await live.call({action:'saveSettings',meta:{booking_mode:'calendar',booking_mode_requested:'calendar'},version:first.data.version})).status,200);
 const reload=await live.call({action:'getSettings'});
 assert.equal(reload.data.meta.booking_mode,'callback_request');
 assert.equal(reload.data.meta.booking_mode_requested,'callback_request');
});

// Gate case (booking-link re-audit): publishing or rolling back the questions carries the live booking choice forward
// (liveSettings in functions/manageBdSetup/entry.ts). A link set on the live version survives a saveDraft and a publish
// that send a different link in body.meta, and a rollback after that, with the same address and button wording.
test('publish and rollback keep the live booking link, whatever link saveDraft and publish send',async()=>{
 const f=await fixture();
 const first=await f.call({action:'getSettings'});
 assert.equal((await f.call({action:'saveSettings',meta:{service_label:'bridal fitting'},version:first.data.version})).status,200);
 const start=(await f.call({action:'getSettings'})).data.version;
 const live=f.tables.BDConfigVersion.find((row:any)=>row.status==='published'&&row.version===start);
 assert.ok(live,'a live version was written');
 Object.assign(live,{booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://diary.example.com/book',booking_link_label:'Book a fitting'});
 const other={booking_mode:'booking_link',booking_mode_requested:'booking_link',booking_link_url:'https://elsewhere.example.com/x',booking_link_label:'Somewhere else'};
 const draft=await f.call({action:'saveDraft',meta:other});
 assert.equal(draft.status,200,JSON.stringify(draft.data));
 const published=await f.call({action:'publish',meta:other});
 assert.equal(published.status,200,JSON.stringify(published.data));
 assert.ok(published.data.version>start,'a new version was published');
 const afterPublish=(await f.call({action:'getSettings'})).data;
 assert.equal(afterPublish.version,published.data.version);
 assert.equal(afterPublish.meta.booking_mode,'booking_link');
 assert.equal(afterPublish.meta.booking_link_url,'https://diary.example.com/book');
 assert.equal(afterPublish.meta.booking_link_label,'Book a fitting');
 const rolled=await f.call({action:'rollback',version:start});
 assert.equal(rolled.status,200,JSON.stringify(rolled.data));
 const afterRollback=(await f.call({action:'getSettings'})).data.meta;
 assert.equal(afterRollback.booking_mode,'booking_link');
 assert.equal(afterRollback.booking_link_url,'https://diary.example.com/book');
 assert.equal(afterRollback.booking_link_label,'Book a fitting');
});
