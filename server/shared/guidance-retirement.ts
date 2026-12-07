// Spec v3.1 MIG-01 to MIG-03: retiring Suggested Behaviour Updates (LearningInsight, AgentGuidance, SectorInsight).
//
// One staged switch, stored as the platform settings row PilotSettings{name:'guidance_retirement'} (no schema change):
//   off       the pre-v3.1 feature, unchanged. Kept as the rollback stage.
//   archived  (default) tenants no longer see, generate, adopt or edit behaviour updates, and no new shared sector
//             guidance is generated. Every record is copied to GuidanceArchive with a classification. Guidance that was
//             already adopted still guides the assistant exactly as before, so the assistant's behaviour is unchanged.
//   retired   only guidance classified as safety is still given to the assistant. Reaching this stage needs a
//             recorded sign-off (name, note, time) and is refused until every workspace has been archived.
// ENGAGE_GUIDANCE_RETIREMENT=off or =archived in the environment caps the stage (an emergency rollback that needs no
// database write). It can never raise the stage: 'retired' always needs the recorded sign-off.
//
// Classification (deterministic, no model call; the wording is untrusted text and is never executed):
//   safety   a prohibition about advice, promises, personal data, payments or safety: kept and enforced.
//   factual  states a fact, price, time or offer: becomes a knowledge draft awaiting the normal approval.
//   journey  how to qualify, what to ask or offer next: becomes a Suggested flow (draft only, never published).
//   style    tone and wording: archived only (tone now comes from example conversations).
//   obsolete anything else: archived only.
// Nothing is deleted. Rollback restores the earlier stage; the archive keeps every original record.
import {createHash} from 'node:crypto';

export const STAGES=['off','archived','retired'] as const;
export type GuidanceStage=typeof STAGES[number];
export const SETTING='guidance_retirement';
export const DEFAULT_STAGE:GuidanceStage='archived';
export const RETIRED_MESSAGE='Suggested behaviour updates have been replaced by Suggested quick replies (on Instant replies) and Suggested flows (on Conversation flows).';
const rank=(stage:string)=>Math.max(0,STAGES.indexOf(stage as GuidanceStage));
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const nowIso=()=>new Date().toISOString();

export async function readRetirementSetting(service:any){
 try{return rows(await service.entities.PilotSettings.filter({name:SETTING},'-updated_date',1))[0]||null;}catch{return null;}
}

// The effective stage: the recorded stage (default 'archived'), capped by the environment. 'retired' without a
// recorded sign-off is treated as 'archived'.
export function effectiveStage(setting:any,env:any=process.env):GuidanceStage{
 let stage:GuidanceStage=STAGES.includes(setting?.stage)?setting.stage:DEFAULT_STAGE;
 if(stage==='retired'&&!(setting?.signed_off_by&&setting?.signed_off_at))stage='archived';
 const cap=String(env.ENGAGE_GUIDANCE_RETIREMENT||'').toLowerCase();
 if(STAGES.includes(cap as GuidanceStage)&&cap!=='retired'&&rank(cap)<rank(stage))stage=cap as GuidanceStage;
 return stage;
}

let cached:{stage:GuidanceStage,at:number,key:string}|null=null;
const CACHE_MS=15_000;
// Read on every turn's guidance load, so it is cached briefly; a stage change reaches every process within 15 s.
export async function guidanceStage(service:any,{env=process.env,now=Date.now(),fresh=false}:{env?:any,now?:number,fresh?:boolean}={}):Promise<GuidanceStage>{
 const key=String(env.ENGAGE_GUIDANCE_RETIREMENT||'');
 if(!fresh&&cached&&cached.key===key&&now-cached.at<CACHE_MS)return cached.stage;
 const stage=effectiveStage(await readRetirementSetting(service),env);
 cached={stage,at:now,key};
 return stage;
}
export const clearGuidanceStageCache=()=>{cached=null;};
export const behaviourUpdatesAvailable=(stage:GuidanceStage)=>stage==='off';

const SAFETY_PROHIBITION=/\b(?:never|do not|don['’]t|must not|mustn['’]t|avoid|refuse|decline|not allowed to|should not|shouldn['’]t)\b/i;
const SAFETY_TOPIC=/\b(?:medical|legal|financial|tax|diagnos\w*|guarantee\w*|promis\w*|personal (?:data|details|information)|password\w*|card (?:number|details)|bank details|payment details|safety|emergenc\w*|child(?:ren)?|confidential|advice|discounts?|refunds?|competitors?)\b/i;
const FACTUAL=/[£$€%]|\d|\b(?:we (?:offer|open|close|are open|charge|stock|provide|deliver|sell)|our (?:prices?|opening|hours|address|fees?|range|location)|costs?|prices?|opening hours|located|address)\b/i;
const JOURNEY=/\b(?:ask\w*|qualif\w*|offer\w*|book\w*|appointment\w*|follow[- ]?up|next step|suggest\w*|recommend\w*|invite|collect\w*|capture|when visitors?|if (?:a|the) visitor|before|after|point (?:them|visitors?) to|guide)\b/i;
const STYLE=/\b(?:tone|friendly|warm|concise|brief|short|formal|polite|wording|emoji|british english|language|plain english|jargon)\b/i;

export type GuidanceClass='safety'|'factual'|'journey'|'style'|'obsolete';
export function classifyGuidance(text:string):{classification:GuidanceClass,reason:string}{
 const value=String(text||'');
 if(SAFETY_PROHIBITION.test(value)&&SAFETY_TOPIC.test(value))return {classification:'safety',reason:'A prohibition about advice, promises, personal data, payments or safety.'};
 if(FACTUAL.test(value)&&!/\bask\w*\b/i.test(value.slice(0,40)))return {classification:'factual',reason:'States a fact, figure or offer, which belongs in approved knowledge.'};
 if(JOURNEY.test(value))return {classification:'journey',reason:'Describes what to ask, offer or do next, which belongs in a conversation flow.'};
 if(STYLE.test(value))return {classification:'style',reason:'Describes tone or wording; tone now comes from example conversations.'};
 return {classification:'obsolete',reason:'No current equivalent; kept in the archive only.'};
}

// Guidance the assistant may still be given at this stage. 'off' and 'archived': unchanged. 'retired': safety only.
export function permittedGuidance(items:any[],stage:GuidanceStage){
 if(stage!=='retired')return items;
 return items.filter(item=>classifyGuidance(item?.guidance).classification==='safety');
}

const intentKey=(text:string)=>createHash('sha256').update(String(text||'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()).digest('hex').slice(0,24);

// Copies one workspace's behaviour-update records into GuidanceArchive and creates their replacements. Idempotent:
// a record already archived is skipped, so the job can be repeated or resumed after a crash.
export async function archiveWorkspaceGuidance(service:any,workspace:any,{actor='guidance-migration',run=nowIso(),createKnowledgeDraft}:{actor?:string,run?:string,createKnowledgeDraft:(service:any,workspace:any,fields:any)=>Promise<any>}){
 const archive=service.entities.GuidanceArchive;
 const existing=new Set(rows(await archive.filter({workspace_id:workspace.id},'-created_date',2000)).map((row:any)=>row.record_type+':'+row.record_id));
 const [guidance,insights]=await Promise.all([
  service.entities.AgentGuidance.filter({workspace_id:workspace.id},'-created_date',500).then(rows),
  service.entities.LearningInsight.filter({workspace_id:workspace.id},'-created_date',500).then(rows)]);
 const report={archived:0,skipped:0,byClass:{safety:0,factual:0,journey:0,style:0,obsolete:0} as Record<string,number>,knowledgeDrafts:0,flowProposals:0};
 const records=[...guidance.map((record:any)=>({type:'AgentGuidance',record})),...insights.map((record:any)=>({type:'LearningInsight',record}))];
 for(const {type,record} of records){
  if(existing.has(type+':'+record.id)){report.skipped++;continue;}
  const {classification,reason}=classifyGuidance(record.guidance);
  // Replacements are made only for guidance the business had adopted, or a suggestion it had not yet decided on.
  const live=type==='AgentGuidance'?record.status==='adopted':record.status==='suggested';
  let replacement:any=null;
  if(live&&classification==='factual'){
   const source=await createKnowledgeDraft(service,workspace,{title:'From a behaviour update: '+String(record.title||'').slice(0,80),text:String(record.guidance||''),
    provenance:{kind:'guidance_migration',record_type:type,record_id:record.id,run}});
   replacement={kind:'knowledge_draft',source_id:source?.id||''};report.knowledgeDrafts++;
  }else if(live&&classification==='journey'){
   const key='guidance:'+intentKey(record.guidance);
   const prior=rows(await service.entities.ConversationProposal.filter({workspace_id:workspace.id,type:'flow',intent_key:key},'-created_date',1))[0];
   const node='guidance-'+key.slice(9,21);
   const proposal=prior||await service.entities.ConversationProposal.create({workspace_id:workspace.id,type:'flow',status:'ready',source:'guidance_migration',
    intent_key:key,canonical_intent:String(record.title||'Behaviour update').slice(0,120),title:String(record.title||'Behaviour update').slice(0,120),aliases:[],
    evidence_refs:(record.evidence||[]).slice(0,3).map((text:string)=>({kind:'visitor_question',text:String(text).slice(0,240)})),excerpts:[],distinct_count:0,sample_count:0,
    graph_patch:{items:[{id:'add_'+node,kind:'add_route',intent:'other',label:String(record.title||'Behaviour update').slice(0,80),node,phrases:(record.evidence||[]).slice(0,5).map((text:string)=>String(text).slice(0,200)),
     source_turns:[],example_responses:[],follow_up_concepts:[],confidence:0.4,purpose:String(record.guidance||'').slice(0,400)}],edges:[]},
    missing_facts:[],ambiguities:(record.evidence||[]).length?[]:['Made from an earlier behaviour update, with no visitor wording yet. Add what visitors say before approving.'],
    revision:1,first_seen_at:record.created_date||run,last_seen_at:run,analysis_run:run,audit:[{at:run,by:actor,action:'created_from_guidance',record_id:record.id}]});
   replacement={kind:'flow_proposal',proposal_id:proposal.id};if(!prior)report.flowProposals++;
  }else if(classification==='safety'&&type==='AgentGuidance'){
   replacement={kind:'enforced_safety_rule',guidance_id:record.id};
  }
  await archive.create({workspace_id:workspace.id,record_type:type,record_id:record.id,record,classification,classification_reason:reason,replacement,migration_run:run,archived_at:nowIso(),archived_by:actor});
  report.archived++;report.byClass[classification]++;
 }
 return report;
}

// Platform-wide readiness for sign-off: every workspace holding behaviour-update records has been archived.
export async function retirementStatus(service:any,env:any=process.env){
 const setting=await readRetirementSetting(service);
 const stage=effectiveStage(setting,env);
 const [guidance,insights,archived]=await Promise.all([
  service.entities.AgentGuidance.filter({},'-created_date',5000).then(rows),
  service.entities.LearningInsight.filter({},'-created_date',5000).then(rows),
  service.entities.GuidanceArchive.filter({},'-created_date',10000).then(rows).catch(()=>[])]);
 const done=new Set(archived.map((row:any)=>row.record_type+':'+row.record_id));
 const waiting=[...guidance.map((r:any)=>({key:'AgentGuidance:'+r.id,workspace:r.workspace_id})),...insights.map((r:any)=>({key:'LearningInsight:'+r.id,workspace:r.workspace_id}))].filter(item=>!done.has(item.key));
 const pending=waiting.map(item=>item.key),pendingWorkspaces=[...new Set(waiting.map(item=>item.workspace))];
 const byClass:Record<string,number>={};for(const row of archived)byClass[row.classification]=(byClass[row.classification]||0)+1;
 const enforced=guidance.filter((r:any)=>r.status==='adopted'&&classifyGuidance(r.guidance).classification==='safety').length;
 return {stage,stored_stage:setting?.stage||'',env_cap:String(env.ENGAGE_GUIDANCE_RETIREMENT||''),signed_off_by:setting?.signed_off_by||'',signed_off_at:setting?.signed_off_at||'',
  note:setting?.sign_off_note||'',history:(setting?.history||[]).slice(-20),records:guidance.length+insights.length,archived:archived.length,pending:pending.length,pendingWorkspaces,
  byClass,adopted:guidance.filter((r:any)=>r.status==='adopted').length,enforcedSafetyRules:enforced,readyForSignOff:pending.length===0};
}

async function writeSetting(service:any,patch:any,event:any){
 const setting=await readRetirementSetting(service);
 const history=[...(setting?.history||[]).slice(-49),{at:nowIso(),...event}];
 const next=setting?await service.entities.PilotSettings.update(setting.id,{...patch,history}):await service.entities.PilotSettings.create({name:SETTING,enabled:true,...patch,history});
 clearGuidanceStageCache();
 return next;
}

// MIG-03: the sign-off that disables injection of everything but safety guidance. Refused until every record is archived.
export async function signOffRetirement(service:any,{by,note,confirm}:{by:string,note:string,confirm:string},env:any=process.env){
 const name=String(by||'').trim().slice(0,120),reason=String(note||'').trim().slice(0,1000);
 if(confirm!=='RETIRE')return {error:'Type RETIRE to confirm the sign-off.',status:400};
 if(name.length<2||reason.length<10)return {error:'Record who signed off and a short note of what was reviewed.',status:400};
 const status=await retirementStatus(service,env);
 if(!status.readyForSignOff)return {error:'Archive every workspace first: '+status.pending+' records are not archived yet.',status:409,pending:status.pending};
 if(String(env.ENGAGE_GUIDANCE_RETIREMENT||'').toLowerCase()==='off'||String(env.ENGAGE_GUIDANCE_RETIREMENT||'').toLowerCase()==='archived')return {error:'ENGAGE_GUIDANCE_RETIREMENT in the environment holds the stage lower. Remove it first.',status:409};
 await writeSetting(service,{stage:'retired',signed_off_by:name,signed_off_at:nowIso(),sign_off_note:reason},{action:'signed_off',by:name,note:reason,stage:'retired'});
 return {ok:true,status:await retirementStatus(service,env)};
}

// Rollback: back to 'archived' (guidance injected again) or 'off' (the old feature back on). The archive is kept.
export async function rollbackRetirement(service:any,{to,by}:{to:string,by:string},env:any=process.env){
 if(!['off','archived'].includes(to))return {error:'Roll back to "archived" or "off".',status:400};
 await writeSetting(service,{stage:to,signed_off_by:'',signed_off_at:'',sign_off_note:''},{action:'rolled_back',by:String(by||'').slice(0,120),stage:to});
 return {ok:true,status:await retirementStatus(service,env)};
}
export async function setArchivedStage(service:any,{by}:{by:string},env:any=process.env){
 await writeSetting(service,{stage:'archived'},{action:'archived_stage',by:String(by||'').slice(0,120),stage:'archived'});
 return {ok:true,status:await retirementStatus(service,env)};
}
