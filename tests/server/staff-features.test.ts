// Detent staff controls list only features that have a working switch. streaming_answers_v1 is a tenant capability
// kept for reporting (streaming follows STREAM_ANSWERS), so it must not appear as a blank checkbox that does nothing,
// and a staff save must neither reject nor wipe it. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {FEATURES,STAFF_FEATURES,staffChanges,workspaceControls} from '../../server/functions/manageStaffControls/entry.ts';
import {TENANT_CAPABILITIES} from '../../server/shared/capabilities.ts';

const ENV={ENGAGE_CAPABILITIES:'conversation_web_v1,native_voice_v1,streaming_answers_v1'};

test('every feature listed to staff has a label and a description; streaming is not listed',()=>{
 const features=workspaceControls({capabilities:['streaming_answers_v1']},ENV).features;
 assert.ok(features.length>0);
 for(const feature of features){
  assert.ok(feature.label&&feature.detail,'No blank switch for '+feature.key);
  assert.ok(FEATURES[feature.key]);
 }
 assert.equal(features.some((f:any)=>f.key==='streaming_answers_v1'),false);
 assert.ok((TENANT_CAPABILITIES as readonly string[]).includes('streaming_answers_v1'),'The capability itself remains for reporting');
 assert.deepEqual(STAFF_FEATURES,Object.keys(FEATURES).filter(key=>(TENANT_CAPABILITIES as readonly string[]).includes(key)));
});

test('a staff save keeps a reporting-only capability and refuses to switch it from this screen',()=>{
 const saved=staffChanges({capabilities:['streaming_answers_v1','conversation_web_v1']},{capabilities:['native_voice_v1']},ENV);
 assert.ok(!('error' in saved));
 assert.ok(saved.changes.capabilities.includes('streaming_answers_v1'));
 assert.ok(saved.changes.capabilities.includes('native_voice_v1'));
 assert.ok(!saved.changes.capabilities.includes('conversation_web_v1'));
 assert.match(staffChanges({},{capabilities:['streaming_answers_v1']},ENV).error,/Unknown feature/);
});

test('the platform panel names every environment capability, including streaming',()=>{
 const source=fs.readFileSync('src/components/admin/PlatformControlsPanel.jsx','utf8');
 assert.match(source,/streaming_answers_v1:'[^']+'/);
});
