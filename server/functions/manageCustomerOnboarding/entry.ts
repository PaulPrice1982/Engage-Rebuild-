import {atomic} from '../../runtime/store.ts';
import {readableChunks} from '../../shared/knowledge.ts';
import {defaultQuestionCollection} from '../../shared/question-collection.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser,randomSecret} from '../../shared/pilot.ts';
import {OnboardingInputError,ONBOARDING_STEPS,newCustomer,businessInput,accessInput,assistantInput,calendarInput,nextProgress,onboardingChecklist} from '../../shared/customer-onboarding.ts';
import {SECTORS} from '../../shared/persona.ts';
import {applySectorPreset} from '../../shared/sector-preset.ts';
import {AI_CATALOG,AI_DEFAULTS} from '../../shared/ai.ts';
import {ensureDraft,validateBank,list,ANSWER_TYPES,TARGET_FIELDS} from '../../shared/bd.ts';
import {readAssistantBehaviour} from '../../shared/assistant-behaviour.mjs';
import {callbackDraft} from '../../shared/callback-config.ts';
import {activeSources} from '../../shared/website-workflow.ts';
import manageBdSetup from '../manageBdSetup/entry.ts';
import manageCallbacks from '../manageCallbacks/entry.ts';
import {auditStaff} from '../../shared/staff-governance.ts';

async function run(req,handler,body){const response=await handler(new Request(req.url,{method:'POST',headers:req.headers,body:JSON.stringify(body)})),data=await response.json();if(!response.ok)throw new OnboardingInputError(data.errors?.join(' ')||data.error||'Settings could not be saved.');return data;}
async function state(service,workspace,user){
 const bank=await ensureDraft(service,workspace,user.email),callback=await callbackDraft(workspace.id),sources=activeSources(list(await service.entities.KnowledgeSource.filter({workspace_id:workspace.id},'-created_date',500)));
 const chunks=sources.length?readableChunks(list(await service.entities.KnowledgeChunk.filter({workspace_id:workspace.id,source_id:{$in:sources.map(source=>source.id)}},undefined,500))).filter(chunk=>String(chunk.content||'').trim()):[];
 const connections=list(await service.entities.OAuthConnection.filter({account_id:callback.draft.config.host_account_id||user.id},undefined,20));
 const validation=validateBank(bank.questions,bank.meta),details={callback:callback.draft.config,readableSources:new Set(chunks.map(chunk=>chunk.source_id)).size,bankErrors:validation.errors,providers:{openai:!!process.env.OPENAI_API_KEY,anthropic:!!process.env.ANTHROPIC_API_KEY},calendarConnected:connections.some(row=>row.provider===callback.draft.config.provider)};
 return {workspace:{...workspace,assistant_behaviour:await readAssistantBehaviour(service,workspace)},bank:{meta:bank.meta,questions:bank.questions,validation},callback:callback.draft.config,checklist:onboardingChecklist(workspace,details),knowledge:{approved:sources.length,readable:details.readableSources},answerTypes:ANSWER_TYPES,targetFields:TARGET_FIELDS,steps:ONBOARDING_STEPS,sectors:SECTORS.map(({key,label})=>({key,label})),ai:{catalog:AI_CATALOG,defaults:AI_DEFAULTS,providers:details.providers},connections:['outlook','google-calendar'].map(provider=>({provider,connected:connections.some(row=>row.provider===provider),configured:provider==='outlook'?!!process.env.MICROSOFT_CLIENT_ID&&!!process.env.MICROSOFT_CLIENT_SECRET:!!process.env.GOOGLE_CLIENT_ID&&!!process.env.GOOGLE_CLIENT_SECRET}))};
}
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});
 const body=await req.json(),service=client.asServiceRole;
 if(body.action==='bootstrap')return Response.json({answerTypes:ANSWER_TYPES,targetFields:TARGET_FIELDS,steps:ONBOARDING_STEPS,sectors:SECTORS.map(({key,label})=>({key,label})),ai:{catalog:AI_CATALOG,defaults:AI_DEFAULTS}});
 return await atomic(body.action==='start'?'customer-onboarding-create':String(body.workspaceId||'customer-onboarding'),async()=>{
 if(body.action==='start'){
  if(!/^[a-zA-Z0-9-]{16,80}$/.test(String(body.requestId||'')))throw new OnboardingInputError('Reopen onboarding and try again.');
  let workspace=list(await service.entities.Workspace.filter({onboarding_request_id:body.requestId},undefined,1))[0];
  if(!workspace){const input=newCustomer(body.values||{},body.requestId,user.email);const duplicate=list(await service.entities.Workspace.filter({business_name:input.business_name,owner_email:input.owner_email,website_url:input.website_url,customer_state:{$ne:'deleted'}},undefined,1))[0];if(duplicate)return Response.json({error:'This customer already exists. Open their workspace or resume onboarding.',existingWorkspaceId:duplicate.id},{status:409});workspace=await service.entities.Workspace.create(input);await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.created',after:{business_name:workspace.business_name,owner_email:workspace.owner_email,website_url:workspace.website_url||'',sector:workspace.sector||''}});const draft=await ensureDraft(service,workspace,user.email);await applySectorPreset(service,workspace,user.email);await service.entities.BDConfigVersion.update(draft.meta.id,{team_handover:{locations:[],departments:[{id:'general',name:'General enquiries'}],members:[{id:'primary',name:workspace.primary_contact_name||'Customer team',email:workspace.contact_email,active:true,locations:[],departments:[]}]}});}
  return Response.json(await state(service,workspace,user));
 }
 let workspace=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);if(!workspace?.onboarding)return Response.json({error:'Onboarding record not found.'},{status:404});
 if(body.action==='get')return Response.json(await state(service,workspace,user));
 if(body.action==='defaultBank')return Response.json({questions:defaultQuestionCollection(workspace.sector)});
 if(workspace.customer_state!=='active')return Response.json({error:'Restore or reactivate the customer before continuing onboarding.'},{status:409});
 if(body.action==='finish'&&workspace.onboarding.status==='complete')return Response.json(await state(service,workspace,user));
 if(workspace.onboarding.status==='complete')return Response.json({error:'Onboarding is complete. Use the customer workspace to make changes.'},{status:409});
 if(!Number.isInteger(body.revision)||body.revision!==workspace.onboarding.revision)return Response.json({error:'Onboarding changed in another window. Reload the saved setup before continuing.'},{status:409});
 if(body.action==='save'){
  const step=body.step,raw=body.values||{};if(step==='review'&&ONBOARDING_STEPS.includes(body.nextStep)){workspace=await service.entities.Workspace.update(workspace.id,{onboarding:{...workspace.onboarding,step:body.nextStep,revision:workspace.onboarding.revision+1}});return Response.json(await state(service,workspace,user));}if(!ONBOARDING_STEPS.includes(step)||step==='review')throw new OnboardingInputError('Choose a setup step.');let changes={};
  if(step==='business'){changes=businessInput(raw);if(changes.owner_email!==workspace.owner_email)changes.access_version=randomSecret();}
  if(step==='access')changes=accessInput(raw,workspace.owner_email);
  if(step==='assistant'){try{changes=assistantInput(raw);}catch(error){throw new OnboardingInputError(error.message);}}
  if(step==='knowledge')changes={auto_approve_sources:raw.auto_approve_sources===true};
  if(step==='enquiries'){
   const current=await callbackDraft(workspace.id);await run(req,manageCallbacks,{action:'saveDraft',workspaceId:workspace.id,scope:'questions',inherit:current.draft.inherit,config:{...current.draft.config,fields:raw.fields||[]}});
  }
  if(step==='team'){const bank=await ensureDraft(service,workspace,user.email);const validation=validateBank(bank.questions,{...bank.meta,team_handover:raw});if(validation.errors.length)throw new OnboardingInputError(validation.errors.join(' '));await run(req,manageBdSetup,{action:'saveDraft',workspaceId:workspace.id,meta:{team_handover:raw}});}
  if(step==='calendar'){const current=await callbackDraft(workspace.id);await run(req,manageCallbacks,{action:'saveDraft',workspaceId:workspace.id,scope:'availability',inherit:current.draft.inherit,config:calendarInput({...current.draft.config,...raw})});}
  const progress=nextProgress(workspace,step);if(step==='business'&&Object.keys(changes).some(key=>JSON.stringify(changes[key])!==JSON.stringify(workspace[key])))progress.completed=['business'];
  const sectorChanged=step==='business'&&changes.sector!==workspace.sector;
  workspace=await service.entities.Workspace.update(workspace.id,{...changes,status:'paused',onboarding:{...progress,...(ONBOARDING_STEPS.includes(body.nextStep)?{step:body.nextStep}:{})}});if(sectorChanged)await applySectorPreset(service,workspace,user.email);return Response.json(await state(service,workspace,user));
 }
 if(body.action==='finish'){
  const saved=await state(service,workspace,user);if(!saved.checklist.find(check=>check.key==='review').ready)throw new OnboardingInputError('Review and save each setup step before finishing.');if(saved.bank.validation.errors.length)throw new OnboardingInputError(saved.bank.validation.errors.join(' '));
  if(body.activate===true&&saved.checklist.some(check=>!check.ready))throw new OnboardingInputError('Before activation, complete: '+saved.checklist.filter(check=>!check.ready).map(check=>check.label).join(', ')+'.');
  await run(req,manageCallbacks,{action:'publish',workspaceId:workspace.id});await run(req,manageBdSetup,{action:'publish',workspaceId:workspace.id});
  // REVIEW-STAFF 10: switching the assistant on here is the Detent switch (Workspace.status), so it records the same
  // switch fields and the same staff audit entry as setDetentSwitch (kill_switch.detent.on, with who and why).
  const on=body.activate===true,switchedAt=new Date().toISOString();
  workspace=await service.entities.Workspace.update(workspace.id,{status:on?'active':'paused',...(on?{detent_switch_changed_at:switchedAt,detent_switch_changed_by:user.email,detent_switch_reason:'Onboarding finished with Activate ticked'}:{}),onboarding:{...workspace.onboarding,status:'complete',step:'review',revision:workspace.onboarding.revision+1,completed:[...new Set([...workspace.onboarding.completed,'review'])],completed_at:new Date().toISOString(),completed_by:user.email}});
  await auditStaff(service,user,{workspaceId:workspace.id,action:'customer.onboarding_finished',after:{assistant:body.activate===true?'active':'paused'}});
  if(on)await auditStaff(service,user,{workspaceId:workspace.id,action:'kill_switch.detent.on',before:{on:false},after:{on:true},reason:'Onboarding finished with Activate ticked'});
  return Response.json({...await state(service,workspace,user),finished:true});
 }
 throw new OnboardingInputError('Choose a valid onboarding action.');
 });
}catch(error){if(error instanceof OnboardingInputError)return Response.json({error:error.message},{status:400});return Response.json({error:'Customer onboarding could not be saved. Your last saved step is retained.'},{status:500});}}
