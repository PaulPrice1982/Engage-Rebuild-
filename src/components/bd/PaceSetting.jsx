import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {assistantBehaviour,ASSISTANT_GOALS} from '../../../server/shared/assistant-behaviour.mjs';
import {PACE_GOALS,PACE_OPTIONS,paceOf} from '@/lib/nextStepMessages';

// Build six: the assistant's goal, read the same way the Assistant page reads it (the saved behaviour, or the published
// enquiry configuration for an older workspace). null while it loads.
export function useAssistantGoal(workspace){
 const saved=workspace?.assistant_behaviour?assistantBehaviour(workspace).goal:null;
 const [goal,setGoal]=useState(saved);
 useEffect(()=>{
  if(saved){setGoal(saved);return undefined;}
  let current=true;setGoal(null);
  base44.functions.invoke('updateAgentSettings',{action:'get',workspaceId:workspace.id}).then(response=>{
   const data=response?.data??response;if(current)setGoal(data?.behaviour?.goal||ASSISTANT_GOALS[0].value);
  }).catch(()=>{if(current)setGoal(ASSISTANT_GOALS[0].value);});
  return()=>{current=false;};
 },[workspace?.id,saved]);
 return goal;
}

// Build six: "How hard should the assistant work towards a booking?" Shown only for the goals that work towards a
// booking (qualify_and_book, qualify_only). Saves as soon as a choice is made (manageNextStepMessages set_pace), like How
// appointment requests are handled. A workspace with no saved choice uses Helpful first.
export default function PaceSetting({workspace,pace,call,onSaved}){
 const goal=useAssistantGoal(workspace);
 const [value,setValue]=useState(paceOf(pace));
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[error,setError]=useState('');
 useEffect(()=>{setValue(paceOf(pace));},[pace]);
 if(!goal||!PACE_GOALS.includes(goal))return null;
 const goalLabel=ASSISTANT_GOALS.find(item=>item.value===goal)?.label;
 const choose=async next=>{
  if(next===value||busy)return;
  const before=value;setValue(next);setBusy(true);setNotice('');setError('');
  try{await call('set_pace',{pace:next});setNotice('Saved. New conversations use '+PACE_OPTIONS.find(o=>o.value===next).label.replace(' (recommended)','')+'.');onSaved?.(next);}
  catch(err){setValue(before);setError(err?.response?.data?.error||err?.message||'That could not be saved. Please try again.');}
  finally{setBusy(false);}
 };
 return <section className="ep-card md:p-6" aria-label="Booking pace" data-next-step-pace="">
  <fieldset disabled={busy}>
   <legend className="ep-ns-legend">How hard should the assistant work towards a booking?</legend>
   <p className="mt-1 text-sm text-muted-foreground">Your assistant’s goal: {goalLabel}. This sets how soon it asks your qualifying questions and offers a booking, in typed chat and voice. A visitor who asks to book is always helped straight away, whichever you choose.</p>
   <div className="ep-ns-choices">
    {PACE_OPTIONS.map(option=><label key={option.value} className="ep-ns-choice" data-checked={value===option.value}>
     <input type="radio" name={'pace-'+workspace.id} value={option.value} checked={value===option.value} onChange={()=>choose(option.value)} aria-describedby={'pace-'+option.value+'-detail'}/>
     <span><strong>{option.label}</strong><small id={'pace-'+option.value+'-detail'}>{option.detail}</small></span>
    </label>)}
   </div>
  </fieldset>
  {error&&<p role="alert" className="ep-error mt-3">{error}</p>}
  <p role="status" className={notice?'mt-3 text-sm':'sr-only'}>{notice}</p>
 </section>;
}
