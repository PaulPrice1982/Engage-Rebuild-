import {useState} from 'react';
import {Loader2,Sparkles,ArrowUp,ArrowDown,Trash2,Plus} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {NEXT_ACTIONS,SIMPLE_LIMITS,figureNote,flowProblems} from '@/lib/simpleFlow';
import {LinesTextarea} from './ConversationWebPanel';
import ClosingMessageField from './ClosingMessageField';

// Build 6.1 (Paul's feedback 16/12/2026): one flow on one screen, in the order a conversation happens.
//   1. Trigger: what the visitor says or asks, a few example phrasings.
//   2. Preferred response: what the assistant says first, and what it offers next.
//   3. Follow-on steps (optional): each a short response or question, with an optional next step.
// flow is a plain value (src/lib/simpleFlow.js readFlow, or the wizard's draft); onChange gets the changed flow.
// Everything else (the flowchart, branches, conditions, transcripts, tests and history) is under More options.
export function NextStepSelect({value,onChange,label,disabled}){
 return <label className="ep-cw-label">Then
  <select aria-label={label} className="ep-field" value={value||''} disabled={disabled} onChange={e=>onChange(e.target.value)}>
   {NEXT_ACTIONS.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>;
}

// A price or figure is only said when it is in approved knowledge: the source and its exact sentence are asked for only
// when the wording holds a figure (or already has a source).
export function FigureSource({text,evidence,sources=[],onChange,disabled,label}){
 const note=figureNote(text,evidence),item=(evidence||[])[0]||{source_id:'',quote:''};
 if(!note&&!(evidence||[]).length)return null;
 return <div role="group" aria-label={'Source for '+label} className="space-y-1.5 rounded border border-amber-500 p-2 text-sm">
  {note&&<p role="note" className="text-xs">{note}</p>}
  <select aria-label={'Approved knowledge for '+label} className="ep-field" value={item.source_id} disabled={disabled} onChange={e=>onChange([{source_id:e.target.value,quote:item.quote}])}>
   <option value="">Choose approved knowledge</option>{sources.map(source=><option key={source.id} value={source.id}>{source.title}</option>)}</select>
  <textarea aria-label={'Exact sentence for '+label} className="ep-field" rows={2} placeholder="Paste the exact sentence from that knowledge" value={item.quote} disabled={disabled}
   onChange={e=>onChange([{source_id:item.source_id,quote:e.target.value}])}/>
 </div>;
}

export default function SimpleFlowEditor({flow,onChange,sources=[],disabled=false,isNew=false,onAdvanced=null,saved=null}){
 if(!flow)return null;
 const set=patch=>onChange({...flow,...patch});
 const steps=flow.steps||[];
 const setStep=(index,patch)=>set({steps:steps.map((step,i)=>i===index?{...step,...patch}:step)});
 const move=(index,by)=>{const next=[...steps],[item]=next.splice(index,1);next.splice(index+by,0,item);set({steps:next});};
 const problems=flowProblems(flow,{isNew,saved});
 return <div aria-label="Flow" role="group" className="space-y-5">
  <section aria-label="Trigger" className="space-y-2">
   <h3 className="text-base font-semibold">1. Trigger: what the visitor says or asks</h3>
   <label className="ep-cw-label">Flow name
    <input className="ep-field" aria-label="Flow name" maxLength={SIMPLE_LIMITS.name} value={flow.name||''} disabled={disabled} onChange={e=>set({name:e.target.value})} placeholder="For example: Bringing guests to an appointment"/></label>
   <label className="ep-cw-label">What a visitor might say (one per line)
    <LinesTextarea aria-label="What a visitor might say" className="ep-field" rows={4} list={flow.triggers} disabled={disabled} onList={triggers=>set({triggers})}/>
    <span className="ep-cw-hint">Give a few different ways of saying it. The assistant uses this flow when a visitor says something similar.</span></label>
  </section>
  <section aria-label="Preferred response" className="space-y-2">
   <h3 className="text-base font-semibold">2. Preferred response</h3>
   <label className="ep-cw-label">What the assistant says
    <textarea aria-label="Preferred response" className="ep-field" rows={3} maxLength={SIMPLE_LIMITS.text} value={flow.response?.text||''} disabled={disabled}
     placeholder="For example: Of course. You are welcome to bring up to four guests to your appointment." onChange={e=>set({response:{...flow.response,text:e.target.value}})}/></label>
   {!String(flow.response?.text||'').trim()&&!isNew&&<p className="ep-cw-hint">With no preferred response the assistant answers from your approved knowledge.</p>}
   {flow.response?.imported&&String(flow.response?.text||'').trim()&&<p className="ep-cw-hint">From your uploaded instant replies. Once published, the assistant gives this response while your approved knowledge supports it. Change it here to make it your own.</p>}
   {!String(flow.response?.text||'').trim()&&(flow.examples||[]).length>0&&<div className="text-xs text-muted-foreground"><p>Wording from your uploaded conversations, for tone only (never sent to visitors):</p><ul className="list-disc pl-5">{flow.examples.map((example,i)=><li key={i}>{example}</li>)}</ul></div>}
   <FigureSource label="the preferred response" text={flow.response?.text} evidence={flow.response?.evidence} sources={sources} disabled={disabled} onChange={evidence=>set({response:{...flow.response,evidence}})}/>
   <NextStepSelect label="Next step after the preferred response" value={flow.action} disabled={disabled} onChange={action=>set({action})}/>
   <ClosingMessageField label="the preferred response" outcome={flow.action} value={flow.closing} disabled={disabled} onChange={closing=>set({closing})}/>
  </section>
  <section aria-label="Follow-on steps" className="space-y-2">
   <h3 className="text-base font-semibold">3. Follow-on steps <span className="ep-cw-optional">(optional)</span></h3>
   {flow.branched?<p role="note" className="ep-cw-hint">This flow has branches, with {flow.laterSteps} later step{flow.laterSteps===1?'':'s'}, so they are edited in the flowchart.{onAdvanced&&<> <button type="button" className="ep-cw-link" onClick={onAdvanced}>Open the flowchart</button></>}</p>:<>
    <p className="ep-cw-hint">Each step is one short response or question that follows on after the visitor replies. Add a next step, such as offering an appointment, where it fits.</p>
    {!steps.length&&<p className="ep-cw-hint">No follow-on steps. The conversation carries on from what the visitor says next.</p>}
    <ol className="space-y-3">{steps.map((step,index)=><li key={step.nodeId||'new-'+index} className="space-y-2 rounded border p-3">
     <label className="ep-cw-label">Step {index+1}: what the assistant says or asks
      <textarea aria-label={'Follow-on step '+(index+1)} className="ep-field" rows={2} maxLength={SIMPLE_LIMITS.text} value={step.text||''} disabled={disabled}
       placeholder={step.asks?'Asks for the details set in the flowchart':'For example: When is your wedding?'} onChange={e=>setStep(index,{text:e.target.value})}/></label>
     <FigureSource label={'step '+(index+1)} text={step.text} evidence={step.evidence} sources={sources} disabled={disabled} onChange={evidence=>setStep(index,{evidence})}/>
     <NextStepSelect label={'Next step after step '+(index+1)} value={step.action} disabled={disabled} onChange={action=>setStep(index,{action})}/>
     <ClosingMessageField label={'step '+(index+1)} outcome={step.action} value={step.closing} disabled={disabled} onChange={closing=>setStep(index,{closing})}/>
     <div className="ep-cw-actions">
      <Button type="button" size="sm" variant="outline" disabled={disabled||index===0} aria-label={'Move step '+(index+1)+' up'} onClick={()=>move(index,-1)}><ArrowUp className="h-3.5 w-3.5"/></Button>
      <Button type="button" size="sm" variant="outline" disabled={disabled||index===steps.length-1} aria-label={'Move step '+(index+1)+' down'} onClick={()=>move(index,1)}><ArrowDown className="h-3.5 w-3.5"/></Button>
      <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={()=>set({steps:steps.filter((_,i)=>i!==index)})}><Trash2 className="mr-1 h-3.5 w-3.5"/>Remove step {index+1}</Button>
     </div>
    </li>)}</ol>
    {steps.length<SIMPLE_LIMITS.steps&&<Button type="button" variant="outline" disabled={disabled} onClick={()=>set({steps:[...steps,{text:'',action:''}]})}><Plus className="mr-1.5 h-4 w-4"/>Add a follow-on step</Button>}
   </>}
  </section>
  {problems.length>0&&<ul role="status" aria-label="Still to do" className="list-disc rounded-md border border-amber-500 p-3 pl-8 text-sm">{problems.map(item=><li key={item}>{item}</li>)}</ul>}
 </div>;
}

// Build with AI: at most three screens. 1 Describe the situation; 2 Check and edit the drafted flow; then Save puts it
// in the draft and the page opens it in the editor (the third screen). Nothing is saved or published until the
// business presses Save to my draft, and visitors see it only after Publish.
export const WIZARD_GOAL_OPTIONS=[
 {value:'answer',label:'Just get a helpful answer'},
 {value:'appointment',label:'Book an appointment'},
 {value:'callback',label:'Ask for a callback'},
 {value:'booking_link',label:'Use my booking link'},
];
export function FlowWizard({onDraft,onSave,onCancel,sources=[],busy=false}){
 const [screen,setScreen]=useState('describe'),[answers,setAnswers]=useState({situation:'',goal:'appointment',tone:'',avoid:''});
 const [flow,setFlow]=useState(null),[warnings,setWarnings]=useState([]),[error,setError]=useState(''),[working,setWorking]=useState(false),[tried,setTried]=useState(false);
 const answer=key=>e=>setAnswers({...answers,[key]:e.target.value});
 const draft=async event=>{
  event?.preventDefault?.();setError('');
  if(answers.situation.trim().length<10){setError('Describe what visitors ask or say, in a sentence or two.');return;}
  setWorking(true);
  try{const out=await onDraft(answers);setFlow(out.flow);setWarnings(out.warnings||[]);setTried(false);setScreen('review');}
  catch(err){setError(err?.response?.data?.error||'The flow could not be drafted just now. Nothing was saved. Try again in a minute.');}
  finally{setWorking(false);}
 };
 const save=async()=>{
  setTried(true);setError('');
  if(flowProblems(flow,{isNew:true}).length)return;
  setWorking(true);
  try{const ok=await onSave(flow);if(!ok)setError('The flow could not be saved. Nothing was changed. Please try again.');}
  catch(err){setError(err?.response?.data?.error||'The flow could not be saved. Nothing was changed. Please try again.');}
  finally{setWorking(false);}
 };
 const off=busy||working;
 return <section aria-label="Build with AI" className="ep-cw-card ep-cw-editor space-y-4">
  <div className="ep-cw-head"><h2><Sparkles className="mr-1.5 inline h-4 w-4" aria-hidden="true"/>Build with AI</h2><Button type="button" variant="outline" disabled={working} onClick={onCancel}>Cancel</Button></div>
  {screen==='describe'?<form aria-label="Describe the situation" className="space-y-3" onSubmit={draft} noValidate>
   <p className="ep-cw-hint">Step 1 of 2: describe the situation. Engage drafts the flow from your answers and your approved knowledge. You check and edit it before anything is saved.</p>
   <label className="ep-cw-label">What do visitors ask or say?
    <textarea aria-label="What do visitors ask or say?" className="ep-field" rows={3} maxLength={1000} value={answers.situation} disabled={off} onChange={answer('situation')}
     placeholder="For example: Brides ask whether they can bring family or friends to their appointment, and how many."/></label>
   <label className="ep-cw-label">What would you like the visitor to do next?
    <select aria-label="What would you like the visitor to do next?" className="ep-field" value={answers.goal} disabled={off} onChange={answer('goal')}>
     {WIZARD_GOAL_OPTIONS.map(item=><option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
   <label className="ep-cw-label">Tone <span className="ep-cw-optional">(optional)</span>
    <input aria-label="Tone" className="ep-field" maxLength={200} value={answers.tone} disabled={off} onChange={answer('tone')} placeholder="For example: warm, reassuring, personal"/></label>
   <label className="ep-cw-label">Anything to avoid? <span className="ep-cw-optional">(optional)</span>
    <input aria-label="Anything to avoid?" className="ep-field" maxLength={500} value={answers.avoid} disabled={off} onChange={answer('avoid')} placeholder="For example: do not mention prices, do not promise same-day appointments"/></label>
   {error&&<p role="alert" className="ep-error">{error}</p>}
   {working&&<p role="status" className="flex items-center gap-2 text-sm"><Loader2 className="h-4 w-4 animate-spin"/>Drafting your flow. This can take up to a minute.</p>}
   <div className="ep-cw-actions"><Button type="submit" disabled={off}><Sparkles className="mr-1.5 h-4 w-4"/>Draft my flow</Button></div>
  </form>:<div className="space-y-4">
   <p className="ep-cw-hint">Step 2 of 2: check and edit the draft. Change anything you like. Saving adds it to your draft as Not published; visitors only see it after you publish.</p>
   {warnings.length>0&&<ul role="note" aria-label="Check before publishing" className="list-disc rounded-md border border-amber-500 p-3 pl-8 text-sm">{warnings.map(item=><li key={item}>{item}</li>)}</ul>}
   <SimpleFlowEditor flow={flow} onChange={setFlow} sources={sources} disabled={off} isNew/>
   {tried&&flowProblems(flow,{isNew:true}).length>0&&<p role="alert" className="ep-error">Finish the items above before saving.</p>}
   {error&&<p role="alert" className="ep-error">{error}</p>}
   <div className="ep-cw-actions">
    <Button type="button" disabled={off} onClick={save}>{working?'Saving…':'Save to my draft'}</Button>
    <Button type="button" variant="outline" disabled={off} onClick={()=>{setError('');setScreen('describe');}}>Back</Button>
   </div>
  </div>}
 </section>;
}
