// v0.7 bridal stream: applies a sector preset (bridal-preset.ts) to a workspace when its sector is chosen.
//
// Choosing the Bridal sector, in onboarding or in the assistant settings, gives the workspace a high-quality starting
// point that Detent then edits with the customer:
//  - the sector script, when the workspace has none of its own yet (a customer-written script is never replaced);
//  - the preset's assistant guidance as adopted client guidance ("Bridal starter: ..."), so the tone, the order of
//    questions and the safeguarding rules reach typed chat, Live text and Live voice. Each item can be edited or
//    retired like any other improvement; a retired item is never brought back;
//  - the preset's qualification questions in the DRAFT enquiry setup, when a draft already exists (a new draft gets them
//    from defaultQuestionCollection). Nothing is published: the usual review and publish steps still apply;
//  - RC2.1: the booking form questions (wedding date, who is coming) and the starter appointment types in the callback
//    and enquiry form, draft and published, so the brief gets them from the first request. Only what is missing is
//    added: a customer's own questions and appointment types are never replaced, and no wedding date question is added
//    when the form already asks a date. Types are asked on appointments only, never on callbacks (QA D12).
// It is idempotent and runs only on a settings save, never on a visitor's turn.
import {sectorPreset} from './bridal-preset.ts';
import {DEFAULT_CALLBACK,TYPE_KEY,appointmentTypes,validateConfig} from './callback-schema.ts';
import {sectorTemplate} from './persona.ts';
import {list,rowFor} from './bd.ts';

export const presetInsightId=(sector:string,key:string)=>'preset:'+sector+':'+key;

export async function applySectorPreset(service:any,workspace:any,actor:string,now=new Date().toISOString()){
 const preset=sectorPreset(workspace?.sector);
 const result={applied:false,script:false,guidance:0,questions:0,form:0};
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
 result.form=await presetCallbackForm(service,workspace,preset,actor);
 return result;
}

// The preset's form questions and appointment types added to one callback config, or null when nothing is missing.
export function withPresetForm(config:any,preset:any){
 const fields=Array.isArray(config?.fields)?config.fields:[];
 const add=preset.booking.fields.filter((f:any)=>f.key!==TYPE_KEY&&!fields.some((own:any)=>own.key===f.key)&&!(f.type==='date'&&fields.some((own:any)=>own.type==='date')));
 const types=appointmentTypes(config).length?[]:preset.appointment_types.map((t:any)=>({label:t.label,duration:t.minutes}));
 if(!add.length&&!types.length)return null;
 try{return validateConfig({...config,fields:[...fields,...add],...(types.length?{appointment_types:types}:{})});}catch{return null;}
}

// Writes the preset form into the draft and publishes it, as the visitor sees it now plus the preset questions, so the
// calendar provider and handling are unchanged. Returns how many configs changed (0 to 2).
async function presetCallbackForm(service:any,workspace:any,preset:any,actor:string){
 const CallbackConfig=service.entities.CallbackConfig;
 const work=async()=>{
  const defaults=(await CallbackConfig.filter({workspace_id:'__platform__',kind:'default'},'-version',1))[0]||{version:1,config:DEFAULT_CALLBACK};
  const published=(await CallbackConfig.filter({workspace_id:workspace.id,kind:'published'},'-version',1))[0]||null;
  const draft=(await CallbackConfig.filter({workspace_id:workspace.id,kind:'draft'},undefined,1))[0]||null;
  const visitorSees=published?.config||{...defaults.config,provider:'internal',host_workspace_id:workspace.id,host_account_id:'internal:'+workspace.id,fields:[]};
  let changed=0;
  const nextDraft=withPresetForm(draft?.config||visitorSees,preset);
  if(nextDraft){changed++;const values={workspace_id:workspace.id,kind:'draft',inherit:draft?draft.inherit!==false:published?published.inherit!==false:true,default_version:defaults.version,config:nextDraft,updated_by:actor};
   if(draft)await CallbackConfig.update(draft.id,values);else await CallbackConfig.create(values);}
  const nextPublished=withPresetForm(visitorSees,preset);
  if(nextPublished){changed++;await CallbackConfig.create({workspace_id:workspace.id,kind:'published',version:(published?.version||0)+1,inherit:published?published.inherit!==false:true,default_version:defaults.version,config:nextPublished,published_by:actor});}
  return changed;
 };
 return typeof service.atomic==='function'?service.atomic('callback-config:'+workspace.id,work):work();
}
