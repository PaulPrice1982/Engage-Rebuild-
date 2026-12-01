import test from 'node:test';
import assert from 'node:assert/strict';
import {configureTaylorRoseJourney} from '../../server/shared/configure-demo-journey.ts';
import {activeConfig,scoreLead} from '../../server/shared/bd.ts';
import {memoryService} from './helpers/memory-service.ts';
const workspace={id:'e9de96330d85f02c2ef30f76',embed_key:'kb_97ef6b0242b499b61c44133e0c11a71b',business_name:'Taylor Rose — Dev Demo',owner_email:'demo@example.invalid',status:'active'};
function fixture(){
 const need={key:'g001',topic:'Intent',wording:'What can I help you find today?',answer_type:'text',enabled:true,qualification_percent:0,score_points:0,order:1};
 const f=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'live',workspace_id:workspace.id,status:'published',version:3,goal:'qualify_and_book',lead_threshold_percent:60,service_label:'specialist callback'},{id:'draft',workspace_id:workspace.id,status:'draft',version:0,tone:'formal'},{id:'other',workspace_id:'B',status:'published',version:1}],BDQuestion:[{...need,id:'live-need',workspace_id:workspace.id,config_version:3,status:'published'},{...need,id:'draft-need',workspace_id:workspace.id,config_version:0,status:'draft'},{key:'draft_extra',wording:'Keep my unpublished change',id:'draft-extra',workspace_id:workspace.id,config_version:0,status:'draft',enabled:true},{key:'other',id:'other-q',workspace_id:'B',config_version:1,status:'published'}]});
 const entities=new Proxy({},{get:(_,name:string)=>{const base=f.service.entities[name];return {...base,updateMany:async(q,patch)=>{for(const row of await base.filter(q,'id',10000))await base.update(row.id,patch.$set);}};}});
 return {...f,service:{entities}};
}
test('approved demo setup moves appointment behaviour to the assistant record, preserves drafts and is repeatable',async()=>{
 const f=fixture(),keys=[],result=await configureTaylorRoseJourney(f.service,workspace,async(key,work)=>{keys.push(key);return f.lock(key,work);});assert.equal(result.version,4);assert.equal(keys[0],workspace.id,'must use the same lock as portal publication');
 const live=await activeConfig(f.service,workspace.id);assert.equal(f.tables.Workspace[0].assistant_behaviour.requestType,'appointment');assert.equal(live.meta.service_label,'Initial consultation');
 assert.equal(scoreLead(live,{g001:'An accepted offer on a house'}).percentage,60);assert.equal(scoreLead(live,{}).percentage,0);
 assert.equal((await activeConfig(f.service,workspace.id,3)).questions[0].qualification_percent,0,'pinned history must keep its original policy');
 assert.equal(f.tables.BDConfigVersion.find(row=>row.id==='draft').tone,'formal');assert.equal(f.tables.BDQuestion.find(row=>row.id==='draft-extra').wording,'Keep my unpublished change');
 assert.equal(f.tables.BDQuestion.find(row=>row.id==='draft-need').qualification_percent,60);assert.equal(f.tables.BDConfigVersion.find(row=>row.id==='other').status,'published');
 const count=f.tables.BDQuestion.length;assert.equal((await configureTaylorRoseJourney(f.service,workspace,f.lock)).unchanged,true);assert.equal(f.tables.BDQuestion.length,count);
});
test('demo setup rejects the wrong tenant, archived workspaces and conflicting scoring changes without writes',async()=>{
 const f=fixture(),before=structuredClone(f.tables);await assert.rejects(configureTaylorRoseJourney(f.service,{...workspace,id:'B'},f.lock),/authorised/);await assert.rejects(configureTaylorRoseJourney(f.service,{...workspace,status:'archived'},f.lock),/authorised/);assert.deepEqual(f.tables,before);
 await f.service.entities.BDQuestion.create({workspace_id:workspace.id,config_version:3,status:'published',key:'extra',wording:'Another qualifying answer?',answer_type:'text',enabled:true,qualification_percent:50});const changed=structuredClone(f.tables);
 await assert.rejects(configureTaylorRoseJourney(f.service,workspace,f.lock),/publication checks/);assert.deepEqual(f.tables,changed);
});
