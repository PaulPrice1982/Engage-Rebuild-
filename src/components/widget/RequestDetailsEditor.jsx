import {useEffect,useState} from 'react';
import {Dialog,DialogContent,DialogDescription,DialogHeader,DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
// Build six (audit P1): a date box shows its value in the browser's own format, so the date is also given in UK words.
import {dateWords} from '@/lib/dateWords';

export default function RequestDetailsEditor({form,busy,onSave}){
 const [open,setOpen]=useState(false),[values,setValues]=useState({}),[saving,setSaving]=useState(false),[error,setError]=useState(''),[editingVersion,setEditingVersion]=useState(form.version);
 useEffect(()=>{if(open){setEditingVersion(form.version);setValues(Object.fromEntries(form.fields.map(field=>[field.key,field.value??''])));setError('');}},[open]);
 const input='w-full rounded-md border border-input bg-background px-3 py-2 text-base';
 const save=async event=>{event.preventDefault();setError('');const edits=Object.fromEntries(form.fields.filter(field=>JSON.stringify(values[field.key])!==JSON.stringify(field.value??'')).map(field=>[field.key,values[field.key]]));if(!Object.keys(edits).length){setOpen(false);return;}setSaving(true);try{await onSave(edits,editingVersion);setOpen(false);}catch(err){const fields=err?.response?.data?.fields;setError(fields?Object.values(fields).join(' '):err?.response?.data?.error||err?.message||'Could not save. Please try again.');}finally{setSaving(false);}};
 return <><Button type="button" size="sm" variant="outline" disabled={busy} onClick={()=>setOpen(true)}>Edit details</Button>
  <Dialog open={open} onOpenChange={value=>{if(!saving)setOpen(value);}}><DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg"><DialogHeader><DialogTitle>Edit your details</DialogTitle><DialogDescription>Update anything that is incorrect. Changes to your preferred time will be checked against the calendar.</DialogDescription></DialogHeader>
   <form onSubmit={save} className="space-y-4">{form.fields.map(field=><label key={field.key} className="block space-y-1 text-sm"><span>{field.label}{field.required?' *':''}</span>
    {field.type==='yes_no'?<select className={input} value={String(values[field.key]??'')} onChange={event=>setValues({...values,[field.key]:event.target.value==='true'})}><option value="">Choose</option><option value="true">Yes</option><option value="false">No</option></select>
     :field.type==='single_select'?<select className={input} required={field.required} value={values[field.key]||''} onChange={event=>setValues({...values,[field.key]:event.target.value})}><option value="">Choose</option>{field.options.map(option=><option key={option} value={option}>{option}</option>)}</select>
     :field.type==='multi_select'?<span className="block space-y-2">{field.options.map(option=><span key={option} className="flex items-center gap-2"><input type="checkbox" checked={(values[field.key]||[]).includes(option)} onChange={event=>setValues({...values,[field.key]:event.target.checked?[...(values[field.key]||[]),option]:(values[field.key]||[]).filter(value=>value!==option)})}/>{option}</span>)}</span>
     :field.type==='long_text'?<textarea className={input} rows={3} required={field.required} maxLength={field.maxLength||2000} value={values[field.key]||''} onChange={event=>setValues({...values,[field.key]:event.target.value})}/>
     :<input className={input} type={field.type==='email'?'email':field.type==='phone'?'tel':field.type==='date'?'date':'text'} autoComplete="off" required={field.required} maxLength={field.maxLength||300} value={values[field.key]||''} onChange={event=>setValues({...values,[field.key]:event.target.value})}/>}{field.type==='date'&&dateWords(values[field.key])&&<span data-date-words="" className="block text-xs text-muted-foreground">{dateWords(values[field.key])}</span>}</label>)}
    {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}<div className="flex justify-end gap-2"><Button type="button" variant="outline" disabled={saving} onClick={()=>setOpen(false)}>Cancel</Button><Button disabled={saving||busy}>{saving?'Saving…':'Save changes'}</Button></div>
   </form></DialogContent></Dialog>
 </>;
}
