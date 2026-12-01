import {defaultQuestionCollection} from './question-collection.ts';
import {activeConfig,applicableQuestions} from './bd.ts';
import {readAssistantBehaviour} from './assistant-behaviour.mjs';
import {capabilityEnabled} from './capabilities.ts';
// CH11: explicit environment capability (ENGAGE_CAPABILITIES); the Dev origin keeps it by default.
export const guidedHandoffEnabled=()=>capabilityEnabled('guided_handoff');

// Qualification before a contact form is separate from a fully qualified CRM
// lead, which still requires reviewed contact details and consent.
export async function handoffConfig(service,workspace,conversation,behaviour){
 const published=await activeConfig(service,workspace.id,conversation.bd_version||0);
 const config=published||(guidedHandoffEnabled()&&(conversation.guided_handoff_config||{version:-2,meta:{booking_mode:'callback_request',service_label:'callback'},
  questions:defaultQuestionCollection(workspace.sector||workspace.business_sector)}));
 return config?{...config,behaviour:behaviour||await readAssistantBehaviour(service,workspace)}:null;
}
export function handoffQualification(config,discussionUseful,requesting=false){
 return requesting||(config.behaviour?.goal!=='answer_only'&&discussionUseful===true);
}
export function nextHandoffQuestion(config,known,{qualified,declined,requesting,suggestedKey='',askedKeys=[],allowRepeat=false}){
 if((config.behaviour?.goal==='answer_only'&&!requesting)||declined)return null;
 const available=applicableQuestions({...config,questions:config.questions.map(q=>({...q,skip_when_known:true}))},known,{handoffDeclined:declined,bookingRequested:false,askedKeys,allowRepeat}).filter(q=>(!requesting||q.key!=='buying_stage')&&(!q.candidate||q.key===suggestedKey));
 if(requesting)return null;
 if(!qualified)return available.find(q=>q.key!=='handoff_interest')||null;
 return available.find(q=>q.key==='handoff_interest')||{key:'handoff_interest',wording:'Would you like the team to call you to discuss this?',answer_type:'single_choice',choices:['yes|Yes please','no|Not for now']};
}

export function nextAnswerFirstQuestion(config,known,{qualified,discussionUseful,handoff,suggestedKey='',askedKeys=[]}){
 if(config.behaviour?.goal==='answer_only'||handoff==='declined')return null;
 const available=applicableQuestions({...config,questions:config.questions.map(q=>({...q,skip_when_known:true}))},known,{askedKeys});
 if(qualified&&discussionUseful&&!handoff&&!askedKeys.includes('handoff_interest')){
  return available.find(q=>q.key==='handoff_interest')||{key:'handoff_interest',wording:'Would you like the team to call you to discuss this?',answer_type:'single_choice',choices:['yes|Yes please','no|Not for now']};
 }
 return available.find(q=>q.key===suggestedKey&&q.key!=='handoff_interest'&&!/\b(?:expertise|skill level|experience level|proficiency)\b/i.test([q.key.replace(/_/g,' '),q.label,q.wording].join(' ')))||null;
}
