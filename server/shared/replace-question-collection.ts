import {defaultQuestionCollection} from './question-collection.ts';
import {rowFor} from './bd.ts';
import {materialiseAssistantBehaviour} from './assistant-behaviour.mjs';
export const COLLECTION_SOURCE='Detent_Engage_Question_Bank_2026-11-18_scope_v1';
export async function replaceQuestionCollection(service,workspace,lock){return lock('question-bank:'+workspace.id,async()=>{
 const versions=await service.entities.BDConfigVersion.filter({workspace_id:workspace.id},'-version',1000),published=versions.find(row=>row.status==='published'),draft=versions.find(row=>row.status==='draft');
 if(versions.some(row=>row.question_bank_source===COLLECTION_SOURCE))return {version:published?.version||0,unchanged:true};
 let version=versions.reduce((max,row)=>Math.max(max,Number(row.version)||0),0);
 await materialiseAssistantBehaviour(service,workspace);
 const cleanMeta=raw=>Object.fromEntries(['question_bank_source','team_handover','host_name','host_email','service_label','call_minutes','booking_mode','booking_mode_requested','booking_link_url','booking_link_label','calendar_ready'].filter(key=>raw?.[key]!==undefined).map(key=>[key,raw[key]]));
 // Keep the superseded draft as a restorable version as well as retaining all live history.
 const previous=await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:0,status:'draft'},'order',500);
 if(draft&&previous.length){version++;await service.entities.BDConfigVersion.create({...cleanMeta(draft),workspace_id:workspace.id,version,status:'retired'});await service.entities.BDQuestion.bulkCreate(previous.map(q=>rowFor(workspace,q,version,'retired','dev-bank-import')));}
 version++;const meta={...cleanMeta(published||draft),workspace_id:workspace.id,owner_email:workspace.owner_email,version,status:'published',question_bank_source:COLLECTION_SOURCE,published_at:new Date().toISOString(),published_by:'dev-bank-import'};
 const questions=defaultQuestionCollection('law_firm');
 await service.entities.BDConfigVersion.updateMany({workspace_id:workspace.id,status:'published'},{$set:{status:'retired'}});
 await service.entities.BDQuestion.updateMany({workspace_id:workspace.id,status:'published'},{$set:{status:'retired'}});
 await service.entities.BDConfigVersion.create(meta);
 await service.entities.BDQuestion.bulkCreate(questions.map(q=>rowFor(workspace,q,version,'published','dev-bank-import')));
 await service.entities.BDQuestion.deleteMany({workspace_id:workspace.id,config_version:0,status:'draft'});
 await service.entities.BDQuestion.bulkCreate(questions.map(q=>rowFor(workspace,q,0,'draft','dev-bank-import')));
 const draftMeta={...meta,version:0,status:'draft'};if(draft)await service.entities.BDConfigVersion.update(draft.id,draftMeta);else await service.entities.BDConfigVersion.create(draftMeta);
 return {version,questions:questions.length,enabled:questions.filter(q=>q.enabled).length,unchanged:false};
});}
