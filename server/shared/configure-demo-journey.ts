import {activeConfig,rowFor,validateBank} from './bd.ts';
import {readAssistantBehaviour} from './assistant-behaviour.mjs';
const SOURCE='user-approved-service-need-60-appointment-v1';
const metadata=raw=>Object.fromEntries(['workspace_id','owner_email','question_bank_source','team_handover','host_name','host_email','service_label','call_minutes','booking_mode','booking_mode_requested','booking_link_url','booking_link_label','calendar_ready'].filter(key=>raw?.[key]!==undefined).map(key=>[key,raw[key]]));
export async function configureTaylorRoseJourney(service,workspace,lock){
 if(workspace?.status!=='active'||(workspace.customer_state&&workspace.customer_state!=='active')||workspace?.id!=='e9de96330d85f02c2ef30f76'||workspace.embed_key!=='kb_97ef6b0242b499b61c44133e0c11a71b'||!/taylor rose/i.test(workspace.business_name||''))throw Error('Expected the authorised Taylor Rose Dev demo workspace.');
 return lock(workspace.id,async()=>{
  const versions=await service.entities.BDConfigVersion.filter({workspace_id:workspace.id},'-version',1000);
  const current=await activeConfig(service,workspace.id);
  if(!current)throw Error('Publish the imported demo question bank before configuring its journey.');
  if(versions.some(row=>row.demo_journey_source===SOURCE))return {version:current.version,unchanged:true};
  const need=current.questions.find(q=>q.key==='g001'&&q.enabled!==false&&q.topic==='Intent');
  if(!need)throw Error('The published imported service-need question is missing. No settings changed.');
  const questions=current.questions.map(q=>q.key==='g001'?{...q,qualification_percent:60,score_points:0,score_values:[]}:q);
  const changes={service_label:'Initial consultation'};
  const behaviour=await readAssistantBehaviour(service,workspace);
  const meta={...metadata(current.meta),...changes};
  const validation=validateBank(questions,meta);if(validation.errors.length)throw Error('The proposed demo configuration does not pass publication checks: '+validation.errors.join(' '));
  const version=versions.reduce((max,row)=>Math.max(max,Number(row.version)||0),0)+1;
  await service.entities.BDConfigVersion.updateMany({workspace_id:workspace.id,status:'published'},{$set:{status:'retired'}});
  await service.entities.BDQuestion.updateMany({workspace_id:workspace.id,status:'published'},{$set:{status:'retired'}});
  await service.entities.BDQuestion.bulkCreate(questions.map(q=>rowFor(workspace,q,version,'published','dev-demo-journey')));
  await service.entities.BDConfigVersion.create({...meta,version,status:'published',demo_journey_source:SOURCE,published_by:'dev-demo-journey',published_at:new Date().toISOString(),warnings:validation.warnings});
  await service.entities.Workspace.update(workspace.id,{assistant_behaviour:{...behaviour,requestType:'appointment',goal:'qualify_and_book'}});
  // Carry only the approved changes into the draft; preserve unrelated staff edits.
  for(const draft of versions.filter(row=>row.status==='draft'))await service.entities.BDConfigVersion.update(draft.id,changes);
  const draftNeeds=await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:0,status:'draft',key:'g001'},'id',10);
  for(const draft of draftNeeds)await service.entities.BDQuestion.update(draft.id,{qualification_percent:60,score_points:0,score_values:[]});
  return {version,unchanged:false,serviceNeedContribution:60,nextStep:'appointment'};
 });
}
