import {useMemo,useRef,useState} from 'react';
import {Pause,Plus,Save,Send,X} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {NEXT_STEP_LIMITS as L,NEXT_STEP_STATUS,addTriggerLines,clashTarget,clashText,defaultSpoken,splitLinks,validateNextStep} from '@/lib/nextStepMessages';
import DateWords from '@/components/ui/date-words';

// The message as a chat bubble, exactly as written, with web addresses as links (they open in a new tab).
export function NextStepBubble({text,name='Preview'}){
 const parts=splitLinks(text);
 return <div className="ep-ns-bubble" data-preview-name={name}>
  {parts.length?parts.map((part,i)=>part.type==='link'?<a key={i} href={part.value} target="_blank" rel="noopener noreferrer">{part.value}</a>:<span key={i}>{part.value}</span>)
   :<span className="ep-ns-bubble-empty">Your message will appear here.</span>}
 </div>;
}

const ids={name:'ns-name',triggers:'ns-trigger-new',message:'ns-message',spoken:'ns-spoken',repeats:'ns-repeats',dates:'ns-from',timing:'ns-timing-immediate'};

// Build six: add or edit one next-step message. Save as draft keeps it out of conversations; Publish makes it live
// (saving first, so what is published is what is on screen); Pause stops a live message. New and edited messages are
// saved as drafts by the server, so a change to a live message reaches visitors only once it is published again.
export default function NextStepEditor({draft,setDraft,others,busy,clashes=[],onSave,onPublish,onPause,onCancel,notice=''}){
 const [attempted,setAttempted]=useState(false);
 const [added,setAdded]=useState('');
 const [newTrigger,setNewTrigger]=useState('');
 const newRef=useRef(null);
 const errors=useMemo(()=>validateNextStep(draft,others),[draft,others]);
 const shown=attempted?errors:{};
 const set=patch=>setDraft({...draft,...patch,dirty:true});
 const triggers=draft.triggers||[];
 const full=triggers.length>=L.triggers;
 const addLines=text=>{
  const result=addTriggerLines(triggers,text);
  if(result.added)set({triggers:result.triggers});
  setAdded(result.added||result.skipped?(result.added+' '+(result.added===1?'trigger':'triggers')+' added'+(result.skipped?', '+result.skipped+' left out (blank, repeated, too long or over the limit of '+L.triggers+')':'')+'.'):'');
  return result.added;
 };
 const addOne=()=>{if(!newTrigger.trim())return;if(addLines(newTrigger)){setNewTrigger('');newRef.current?.focus();}};
 const submit=async action=>{
  setAttempted(true);
  if(Object.keys(errors).length){const first=Object.keys(errors)[0];globalThis.document?.getElementById(ids[first])?.focus();return;}
  await action();
 };
 const describe=(field,help)=>[help,shown[field]&&'ns-err-'+field].filter(Boolean).join(' ')||undefined;
 const dated=draft.dated??!!(draft.active_from||draft.active_to);
 const fallback=defaultSpoken(draft.message);
 const isNew=!draft.id;
 const status=draft.status||'draft';

 return <section className="ep-card ep-ns-editor md:p-6" aria-label={isNew?'New next-step message':'Edit next-step message'} data-next-step-editor="">
  <div className="ep-ns-editor-head">
   <h3>{isNew?'New next-step message':'Edit '+(draft.saved_name||draft.name||'next-step message')}</h3>
   {!isNew&&<span className={status==='live'?'ep-badge ep-live':status==='paused'?'ep-badge ep-disabled':'ep-badge ep-review'}>{NEXT_STEP_STATUS[status]||'Draft'}{draft.dirty?' · unsaved changes':''}</span>}
  </div>
  {attempted&&Object.keys(errors).length>0&&<div role="alert" className="ep-error mt-3"><strong>Check {Object.keys(errors).length===1?'this':'these'} before saving:</strong><ul className="ep-ns-errlist">{Object.entries(errors).map(([field,text])=><li key={field}><a href={'#'+ids[field]}>{text}</a></li>)}</ul></div>}
  <div className="ep-ns-grid">
   <div className="ep-ns-fields">
    <div className="ep-ns-field">
     <label htmlFor="ns-name">Name</label>
     <input id="ns-name" className="ep-field" value={draft.name} maxLength={L.name+20} aria-invalid={!!shown.name} aria-describedby={describe('name','ns-name-help')} onChange={e=>set({name:e.target.value})}/>
     <small id="ns-name-help">For you and your team only. Visitors never see it.</small>
     {shown.name&&<small id="ns-err-name" className="ep-ns-invalid">{shown.name}</small>}
    </div>

    <fieldset className="ep-ns-field" aria-describedby={describe('triggers','ns-triggers-help')}>
     <legend>Triggers <span className="ep-ns-count">{triggers.length} of {L.triggers}</span></legend>
     <small id="ns-triggers-help">Add the questions or statements visitors might use. Paste several lines at once to add one trigger per line.</small>
     {triggers.length>0&&<ol className="ep-ns-triggers">
      {triggers.map((trigger,i)=><li key={i}>
       <input className="ep-field" aria-label={'Trigger '+(i+1)} value={trigger} maxLength={L.trigger} onChange={e=>{const next=[...triggers];next[i]=e.target.value;set({triggers:next});}}/>
       <button type="button" className="ep-ns-remove" aria-label={'Remove trigger '+(i+1)+': '+trigger} onClick={()=>{set({triggers:triggers.filter((_,j)=>j!==i)});setAdded('Trigger removed.');}}><X aria-hidden="true" size={15}/></button>
      </li>)}
     </ol>}
     <div className="ep-ns-add">
      <input id="ns-trigger-new" ref={newRef} className="ep-field" aria-label="Add a trigger" placeholder={full?'You have reached the limit of '+L.triggers+' triggers':'For example: Do you offer gift vouchers?'} disabled={full} maxLength={L.trigger} value={newTrigger}
       onChange={e=>setNewTrigger(e.target.value)}
       onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();addOne();}}}
       onPaste={e=>{const text=e.clipboardData?.getData('text')||'';if(/\r?\n/.test(text.trim())){e.preventDefault();addLines(text);}}}/>
      <Button type="button" variant="outline" disabled={full||!newTrigger.trim()} onClick={addOne}><Plus className="mr-1 h-4 w-4"/>Add trigger</Button>
     </div>
     <p role="status" className={added?'ep-ns-hint':'sr-only'}>{added}</p>
     {shown.triggers&&<small id="ns-err-triggers" className="ep-ns-invalid">{shown.triggers}</small>}
     <label className="ep-ns-toggle">
      <input type="checkbox" className="ep-check" checked={draft.strict===true} onChange={e=>set({strict:e.target.checked})} aria-describedby="ns-strict-help"/>
      <span>Match only this wording</span>
     </label>
     <small id="ns-strict-help">On: only these exact words send the message (capitals and punctuation are ignored). Off: close rewordings send it too.</small>
    </fieldset>

    <fieldset className="ep-ns-field">
     <legend>When to send it</legend>
     <label className="ep-ns-radio"><input id="ns-timing-immediate" type="radio" name="ns-timing" checked={draft.timing==='immediate'} onChange={()=>set({timing:'immediate'})}/>Send straight away</label>
     <div className="ep-ns-radio">
      <input id="ns-timing-repeats" type="radio" name="ns-timing" checked={draft.timing==='after_repeats'} onChange={()=>set({timing:'after_repeats'})} aria-labelledby="ns-timing-repeats-label"/>
      <span id="ns-timing-repeats-label">Send after the visitor has asked about this{' '}
       <select id="ns-repeats" aria-label="Number of times" className="ep-ns-inline" value={draft.repeats||2} aria-invalid={!!shown.repeats} onChange={e=>set({repeats:Number(e.target.value),timing:'after_repeats'})}>
        {[2,3,4,5].map(n=><option key={n} value={n}>{n}</option>)}
       </select>{' '}times</span>
     </div>
     <label className="ep-ns-radio"><input id="ns-timing-end" type="radio" name="ns-timing" checked={draft.timing==='conversation_end'} onChange={()=>set({timing:'conversation_end'})}/>Send when the conversation is ending</label>
     <small>The visitor’s question is always answered first; the message follows in its own bubble. Each message is sent at most once in a conversation. Send when the conversation is ending waits for the visitor to say thanks, goodbye or that they have no more questions, and is not sent if another next-step message or a booking has already happened.</small>
     {shown.repeats&&<small id="ns-err-repeats" className="ep-ns-invalid">{shown.repeats}</small>}
    </fieldset>

    <div className="ep-ns-field">
     <label htmlFor="ns-message">Message</label>
     <textarea id="ns-message" className="ep-field" rows={8} value={draft.message} aria-invalid={!!shown.message} aria-describedby={describe('message','ns-message-help ns-message-count')} onChange={e=>set({message:e.target.value})}/>
     <small id="ns-message-help">Sent exactly as you write it, never reworded. Web addresses starting https:// become links.</small>
     <small id="ns-message-count" className={draft.message.length>L.message?'ep-ns-invalid':'ep-ns-count'}>{draft.message.length.toLocaleString('en-GB')} of {L.message.toLocaleString('en-GB')} characters</small>
     {shown.message&&<small id="ns-err-message" className="ep-ns-invalid">{shown.message}</small>}
    </div>

    <div className="ep-ns-field">
     <label htmlFor="ns-spoken">Spoken version for voice</label>
     <textarea id="ns-spoken" className="ep-field" rows={2} value={draft.spoken} placeholder={fallback} aria-invalid={!!shown.spoken} aria-describedby={describe('spoken','ns-spoken-help')} onChange={e=>set({spoken:e.target.value})}/>
     <small id="ns-spoken-help">In a voice conversation the assistant says this and shows the full message, with its links, on screen. It never reads a web address aloud. Leave it empty to use the first sentence of your message followed by “I've put the details on screen.” {draft.spoken.length} of {L.spoken} characters.</small>
     {!draft.spoken.trim()&&draft.message.trim()&&<small className="ep-ns-hint">Spoken now: “{fallback}”</small>}
     {shown.spoken&&<small id="ns-err-spoken" className="ep-ns-invalid">{shown.spoken}</small>}
    </div>

    <fieldset className="ep-ns-field">
     <legend>Dates</legend>
     <label className="ep-ns-toggle"><input type="checkbox" className="ep-check" checked={dated} onChange={e=>set(e.target.checked?{dated:true}:{dated:false,active_from:'',active_to:''})}/><span>Only show between</span></label>
     {dated&&<div className="ep-ns-dates">
      <label>First date<DateWords><input id="ns-from" type="date" className="ep-field" value={draft.active_from||''} aria-invalid={!!shown.dates} onChange={e=>set({active_from:e.target.value})}/></DateWords></label>
      <label>Last date<DateWords><input id="ns-to" type="date" className="ep-field" value={draft.active_to||''} aria-invalid={!!shown.dates} onChange={e=>set({active_to:e.target.value})}/></DateWords></label>
     </div>}
     <small>Both dates are included, in your workspace time zone. Outside them the message is not sent. Leave a date empty for no limit on that side.</small>
     {shown.dates&&<small id="ns-err-dates" className="ep-ns-invalid">{shown.dates}</small>}
    </fieldset>
   </div>

   <div className="ep-ns-preview">
    <p className="ep-review-label" id="ns-preview-label">Preview: what visitors see</p>
    <figure className="ep-ns-chat" aria-labelledby="ns-preview-label"><NextStepBubble text={draft.message} name="Message preview"/></figure>
    <p className="ep-ns-hint">Links open in a new tab. Clicks are counted in the report below.</p>
   </div>
  </div>

  {clashes.length>0&&<div role="alert" className="ep-ns-clashes">
   <strong>Possible clashes</strong>
   <ul>{clashes.map((clash,i)=><li key={i}>{clash.trigger&&<q>{clash.trigger}</q>} {clashText(clash)} {clashTarget(clash)&&<a href={'#next-step-'+clashTarget(clash)}>Go to {clash.other_name||clash.name}</a>}</li>)}</ul>
  </div>}
  {notice&&<p role="status" className="ep-notice mt-3">{notice}</p>}

  <div className="ep-card-actions">
   <p className="ep-card-actions-note">{draft.dirty&&status==='live'?'You have unsaved changes. Saving as a draft stops this message until you publish it again.':draft.dirty?'You have unsaved changes.':status==='live'?'Live: visitors get this message.':'Not sent to visitors until you publish it.'}</p>
   <Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>{draft.dirty?'Cancel':'Close'}</Button>
   {!isNew&&status==='live'&&<Button type="button" variant="outline" disabled={busy} onClick={onPause}><Pause className="mr-1.5 h-4 w-4"/>Pause</Button>}
   <Button type="button" variant="outline" disabled={busy} onClick={()=>submit(onSave)}><Save className="mr-1.5 h-4 w-4"/>Save as draft</Button>
   <Button type="button" disabled={busy} onClick={()=>submit(onPublish)}><Send className="mr-1.5 h-4 w-4"/>Publish</Button>
  </div>
 </section>;
}
