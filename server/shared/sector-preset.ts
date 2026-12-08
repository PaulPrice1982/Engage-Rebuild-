// v0.7 bridal stream: applies a sector preset (bridal-preset.ts) to a workspace when its sector is chosen.
//
// Choosing the Bridal sector, in onboarding or in the assistant settings, gives the workspace a high-quality starting
// point that Detent then edits with the customer:
//  - the sector script, when the workspace has none of its own yet (a customer-written script is never replaced);
//  - the preset's assistant guidance as adopted client guidance ("Bridal starter: ..."), so the tone, the order of
//    questions and the safeguarding rules reach typed chat, Live text and Live voice. Each item can be edited or
//    retired like any other improvement; a retired item is never brought back;
//  - the preset's qualification questions in the DRAFT enquiry setup, when a draft already exists (a new draft gets them
//    from defaultQuestionCollection). Nothing is published: the usual review and publish steps still apply.
// It is idempotent and runs only on a settings save, never on a visitor's turn.
import {sectorPreset} from './bridal-preset.ts';
import {sectorTemplate} from './persona.ts';
import {list,rowFor} from './bd.ts';

export const presetInsightId=(sector:string,key:string)=>'preset:'+sector+':'+key;

export async function applySectorPreset(service:any,workspace:any,actor:string,now=new Date().toISOString()){
 const preset=sectorPreset(workspace?.sector);
 const result={applied:false,script:false,guidance:0,questions:0};
 if(!preset||!workspace?.id)return result;
 result.applied=true;
 if(!String(workspace.sector_script||'').trim()){
  const script=sectorTemplate(workspace.sector)?.script||'';
  if(script){await service.entities.Workspace.update(workspace.id,{sector_script:script});result.script=true;}
 }
 const existing=list(await service.entities.AgentGuidance.filter({workspace_id:workspace.id},'-created_date',500));
 const present=new Set(existing.map((row:any)=>String(row.insight_id||'')));
 for(const item of preset.guidance){
  const insightId=presetInsightId(preset.sector,item.key);
  if(present.has(insightId))continue;
  await service.entities.AgentGuidance.create({workspace_id:workspace.id,owner_email:workspace.owner_email||'',title:item.title,guidance:item.guidance,
   origin:'client_learning',insight_id:insightId,sector:preset.sector,status:'adopted',evidence:[],adopted_by:actor,adopted_at:now});
  result.guidance++;
 }
 const drafts=list(await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:0,status:'draft'},'order',500));
 if(drafts.length){
  const keys=new Set(drafts.map((row:any)=>row.key));
  let order=drafts.reduce((max:number,row:any)=>Math.max(max,Number(row.order)||0),0);
  const missing=preset.qualification.filter((question:any)=>!keys.has(question.key)).map((question:any)=>rowFor(workspace,{...question,order:++order},0,'draft',actor));
  if(missing.length){await service.entities.BDQuestion.bulkCreate(missing);result.questions=missing.length;}
 }
 return result;
}
