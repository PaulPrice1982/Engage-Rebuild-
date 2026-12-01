import RequestDetailsEditor from './RequestDetailsEditor';
import {Button} from '@/components/ui/button';
export default function ConversationForm({form,voiceActive,busy,onAnswer,onType,onEdit}){
 if(!form?.active)return null;
 const reviewing=['review','confirm','correction'].includes(form.phase);
 const reviewedTime=reviewing&&form.timeLabel;
 const fields=(form.fields||[]).filter(field=>field.value!==''&&field.value!==undefined&&!(reviewedTime&&field.key==='preferred'));
 return <section className="space-y-3 border-t border-border bg-muted/30 px-4 py-3" aria-label="Spoken request details">
  <h3 className="text-sm font-semibold">{form.kind==='appointment'?'Your appointment request':'Your callback request'}</h3>
  {form.privacyText&&form.phase==='field'&&<p className="text-xs text-muted-foreground">{form.privacyText}</p>}
  <p className="text-xs text-muted-foreground">{voiceActive?'Reply aloud. I’ll check each detail before sending.':'Start voice to answer aloud, or type your reply below.'}</p>
  {reviewedTime&&<p className="rounded border border-border bg-background px-3 py-2 text-sm"><strong>{form.kind==='appointment'?'Appointment time':'Callback time'}</strong><br/>{reviewedTime}</p>}
  {fields.length>0&&<details open={['review','confirm'].includes(form.phase)} className="text-xs"><summary className="cursor-pointer">Collected details</summary><dl className="mt-2 space-y-2">{fields.map(field=><div key={field.key}><dt className="text-muted-foreground">{field.label}</dt><dd className="break-words">{Array.isArray(field.value)?field.value.join(', '):typeof field.value==='boolean'?(field.value?'Yes':'No'):String(field.value)}</dd></div>)}</dl></details>}
  {onEdit&&reviewing&&<RequestDetailsEditor form={form} busy={busy} onSave={onEdit}/>}
  {!!form.choices?.length&&<div className="flex flex-wrap gap-2">{form.choices.map(choice=><Button key={choice.value} type="button" size="sm" variant="outline" disabled={busy||form.phase==='submitting'} onClick={()=>onAnswer(choice.value)}>{choice.label}</Button>)}</div>}
  <div className="flex flex-wrap gap-3">{voiceActive&&<button type="button" className="text-xs underline" onClick={onType}>Type instead</button>}<button type="button" className="text-xs underline disabled:opacity-50" disabled={busy||form.phase==='submitting'} onClick={()=>onAnswer('Cancel this request')}>Cancel request</button></div>
 </section>;
}
