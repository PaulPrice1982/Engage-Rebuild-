// v0.13: the Conversation Web (where each business designs its own flows and uploads example conversations) is on for
// every business by default, has its own "Conversation flows" page, and Detent staff can still switch it off for one
// business. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {staffChanges,workspaceControls} from '../../server/functions/manageStaffControls/entry.ts';
import {WORKSPACE_SECTIONS,ADMIN_WORKSPACE_GROUPS,workspaceSections} from '../../src/lib/workspaceNavigation.js';
import {workspaceHas} from '../../src/lib/backendCapabilities.js';

const ENV={ENGAGE_CAPABILITIES:'conversation_web_v1,native_voice_v1'};

test('staff switching the Conversation Web off for a business records it, and switching it on clears it',()=>{
 const off=staffChanges({capabilities:[]},{capabilities:[]},ENV);
 assert.deepEqual(off.changes.capabilities_off,['conversation_web_v1']);
 const on=staffChanges({capabilities:[],capabilities_off:['conversation_web_v1']},{capabilities:['conversation_web_v1']},ENV);
 assert.deepEqual(on.changes.capabilities_off,[]);
 const features=(workspace:any)=>Object.fromEntries(workspaceControls(workspace,ENV).features.map((f:any)=>[f.key,f.enabled]));
 assert.equal(features({capabilities:[]}).conversation_web_v1,true,'Staff see it as on by default');
 assert.equal(features({capabilities:['conversation_web_v1'],capabilities_off:['conversation_web_v1']}).conversation_web_v1,false,'Switched off always wins');
 assert.equal(features({capabilities:[]}).native_voice_v1,false,'Pilot features stay off until switched on');
});

test('The Conversation Web has its own page in the console, next to Enquiry setup',()=>{
 assert.ok(WORKSPACE_SECTIONS.some(item=>item.id==='flows'&&item.label==='Conversation Web'));
 assert.ok(workspaceSections(false).some(item=>item.id==='flows'),'Customers see it, not only staff');
 assert.ok(ADMIN_WORKSPACE_GROUPS.find(group=>group.id==='enquiries')!.sections.includes('flows'));
 assert.equal(workspaceHas({},'conversation_web_v1'),true);
 assert.equal(workspaceHas({capabilities_off:['conversation_web_v1']},'conversation_web_v1'),false);
});
