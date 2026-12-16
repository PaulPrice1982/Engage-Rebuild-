import {CLOSING_EXAMPLE,CLOSING_LIMIT,CLOSING_OUTCOMES,closingProblem} from '@/lib/closingMessage';

// Engage 6.1.1: on a step that ends in a booking or a callback, what the assistant says once the visitor has finished
// (sent the form, booked or asked for the callback). Optional; blank uses the closing message on the Instant replies
// page, if there is one. Published with the Conversation Web, and used word for word.
export default function ClosingMessageField({outcome,value,onChange,disabled=false,label='this step'}){
 if(!CLOSING_OUTCOMES.has(String(outcome||'')))return null;
 const problem=closingProblem(value);
 return <label className="ep-cw-label block">After they finish, say <span className="ep-cw-optional">(optional)</span>
  <textarea aria-label={'After they finish, say, for '+label} className="ep-field mt-1 w-full rounded border p-2" rows={2} maxLength={CLOSING_LIMIT} value={value||''} disabled={disabled}
   placeholder={'For example: '+CLOSING_EXAMPLE} aria-invalid={!!problem} onChange={e=>onChange(e.target.value)}/>
  <span className="ep-cw-hint mt-1 block text-xs text-muted-foreground">Said once, as its own message, after the visitor completes the form, booking or callback. Leave it blank to use your closing message on the Instant replies page.</span>
  {problem&&<span role="alert" className="ep-error block text-xs">{problem}</span>}
 </label>;
}
