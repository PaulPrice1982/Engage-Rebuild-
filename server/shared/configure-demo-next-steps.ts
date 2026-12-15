// Build six: the six approved next-step messages for The Dressing Rooms Bridal demo workspace (the bridal demo key in
// speech-engine.ts), seeded live, word for word from server/content/tdr-next-step-messages.json. This workspace only:
// any other workspace is refused and nothing is changed. Run again, it changes nothing unless the approved wording
// differs from what is stored (then that message is saved as a new live version, with the old one in its history).
// Messages the business has added itself are kept as they are.
import {readAssistantBehaviour} from './assistant-behaviour.mjs';
import {bridalDemoKey} from './speech-engine.ts';
import {nextStepMessages,normaliseNextStepMessage,snapshotOf,withNextStepLock,NEXT_STEP_LIMITS,type NextStepMessage} from './next-step-messages.ts';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';

const file=import.meta.url.startsWith('file:')?new URL('../content/tdr-next-step-messages.json',import.meta.url):resolve('server/content/tdr-next-step-messages.json');
export const TDR_NEXT_STEP_MESSAGES:any[]=JSON.parse(readFileSync(file,'utf8')).messages;
const SEEDED_BY='dev-demo-next-steps';
// What is compared: the approved fields only (not the version, dates or history).
const approved=(m:any)=>JSON.stringify({name:m.name,triggers:m.triggers,strict:m.strict,timing:m.timing,repeats:m.repeats,message:m.message,spoken:m.spoken,active_from:m.active_from,active_to:m.active_to,status:m.status});

export function seededNextSteps(current:NextStepMessage[],now:string){
 let changed=0;const list=[...current];
 for(const raw of TDR_NEXT_STEP_MESSAGES){
  const wanted=normaliseNextStepMessage({...raw,status:'live',updated_at:now,updated_by:SEEDED_BY});
  const index=list.findIndex(m=>m.id===wanted.id);
  if(index<0){list.push(wanted);changed++;continue;}
  const existing=list[index];
  if(approved(existing)===approved(wanted))continue;
  list[index]={...wanted,version:existing.version+1,history:[...existing.history,{version:existing.version,at:existing.updated_at||now,by:existing.updated_by||SEEDED_BY,snapshot:snapshotOf(existing)}].slice(-NEXT_STEP_LIMITS.history)};
  changed++;
 }
 return {list,changed};
}

export async function configureDemoNextSteps(service:any,workspace:any,now=new Date().toISOString()){
 if(workspace?.embed_key!==bridalDemoKey)throw Error('Next-step messages are seeded only into The Dressing Rooms Bridal demo workspace. No settings changed.');
 return withNextStepLock(service,workspace,async(latest:any)=>{
  if(latest?.embed_key!==bridalDemoKey)throw Error('Next-step messages are seeded only into The Dressing Rooms Bridal demo workspace. No settings changed.');
  const {list,changed}=seededNextSteps(nextStepMessages(latest),now);
  // The demo workspace runs on Helpful first, set explicitly in its Assistant settings (an existing workspace with no
  // pace would otherwise keep Book actively). Its other settings are kept as they read now.
  const paced=latest.assistant_behaviour?.pace==='helpful_first';
  const behaviour=paced?null:{...await readAssistantBehaviour(service,latest),pace:'helpful_first'};
  if(!changed&&paced)return {messages:list.length,changed:0,unchanged:true,pace:'helpful_first'};
  await service.entities.Workspace.update(latest.id,{...(changed?{next_step_messages:list}:{}),...(behaviour?{assistant_behaviour:behaviour}:{})});
  return {messages:list.length,changed,unchanged:false,pace:'helpful_first'};
 });
}
