import test from 'node:test';
import assert from 'node:assert/strict';
import {entity,entities,query,atomic,closeDatabase} from '../../server/runtime/store.ts';
import {configureTaylorRoseJourney} from '../../server/shared/configure-demo-journey.ts';
import {activeConfig,scoreLead} from '../../server/shared/bd.ts';

test('real SQL demo policy is atomic, versioned, repeatable and tenant-scoped',{skip:process.env.SQL_TEST!=='true'},async()=>{
 if(!/^EngageTest/.test(process.env.SQL_DATABASE||''))throw Error('Demo policy tests require a disposable EngageTest database.');
 const workspace={id:'e9de96330d85f02c2ef30f76',embed_key:'kb_97ef6b0242b499b61c44133e0c11a71b',business_name:'Taylor Rose synthetic test',owner_email:'synthetic@example.invalid',status:'active'},service={entities:entities()};
 let seeded=false,other;
 try{
  assert.equal(await entity('Workspace').count({id:workspace.id}),0,'test identity must not already exist');
  await query('INSERT INTO engage.Workspace (id,data,created_date,updated_date,created_by,created_by_id) VALUES (@p0,@p1,@p2,@p2,@p3,@p3)',[workspace.id,JSON.stringify(workspace),new Date().toISOString(),'synthetic-sql-test']);seeded=true;
  await entity('BDConfigVersion').create({workspace_id:workspace.id,version:3,status:'published',goal:'qualify_and_book',lead_threshold_percent:60,service_label:'specialist callback'});
  await entity('BDConfigVersion').create({workspace_id:workspace.id,version:0,status:'draft',tone:'formal'});
  other=await entity('BDConfigVersion').create({workspace_id:'other-synthetic-tenant',version:1,status:'published'});
  const question={key:'g001',topic:'Intent',wording:'What can I help you find today?',answer_type:'text',enabled:true,qualification_percent:0,score_points:0,order:1};
  await entity('BDQuestion').create({...question,workspace_id:workspace.id,config_version:3,status:'published'});
  const draft=await entity('BDQuestion').create({...question,workspace_id:workspace.id,config_version:0,status:'draft'});
  await assert.rejects(()=>atomic('synthetic-demo-policy-rollback',async()=>{await configureTaylorRoseJourney(service,workspace,atomic);throw Error('synthetic policy rollback');}),/synthetic policy rollback/);
  assert.equal((await activeConfig(service,workspace.id)).version,3);assert.equal((await entity('BDQuestion').get(draft.id)).qualification_percent,0);
  const result=await configureTaylorRoseJourney(service,workspace,atomic);assert.equal(result.version,4);
  const live=await activeConfig(service,workspace.id);assert.equal((await entity('Workspace').get(workspace.id)).assistant_behaviour.requestType,'appointment');assert.equal(live.meta.lead_threshold_percent,undefined);assert.equal(scoreLead(live,{g001:'Buying a house'}).percentage,60);
  assert.equal((await activeConfig(service,workspace.id,3)).questions[0].qualification_percent,0);
  assert.equal((await entity('BDConfigVersion').get(other.id)).status,'published');assert.equal((await entity('BDQuestion').get(draft.id)).qualification_percent,60);
  const count=await entity('BDQuestion').count({workspace_id:workspace.id});assert.equal((await configureTaylorRoseJourney(service,workspace,atomic)).unchanged,true);assert.equal(await entity('BDQuestion').count({workspace_id:workspace.id}),count);
 }finally{
  if(seeded){await entity('BDQuestion').deleteMany({workspace_id:workspace.id});await entity('BDConfigVersion').deleteMany({workspace_id:workspace.id});await entity('Workspace').delete(workspace.id);}
  if(other)await entity('BDConfigVersion').delete(other.id);await closeDatabase();
 }
});
