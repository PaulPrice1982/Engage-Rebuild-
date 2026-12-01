import {useState} from 'react';
import {Button} from '@/components/ui/button';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
const input='w-full rounded-sm border border-input bg-background p-2 text-sm';
const types=['short_text','long_text','email','phone','single_select','multi_select','yes_no','date'];
export default function CallbackQuestionDialog({open,onOpenChange,fields,onAdd,question:initial=null}) {
 const [question,setQuestion]=useState(()=>initial?structuredClone(initial):{label:'',type:'short_text',required:false,help:'',options:[],condition:null,max_length:300}),[error,setError]=useState('');
 const set=patch=>setQuestion(q=>({...q,...patch}));
 const submit=e=>{e.preventDefault();setError('');const options=question.options.map(s=>s.trim()).filter(Boolean);if(!question.label.trim()){setError('Enter a question.');return;}if(['single_select','multi_select'].includes(question.type)&&(options.length<2||options.length>20||new Set(options).size!==options.length)){setError('Add between 2 and 20 different options.');return;}let index=1;while(fields.some(f=>f.key==='question_'+index))index++;onAdd({...question,label:question.label.trim(),options,key:initial?.key||'question_'+index});onOpenChange(false);};
 return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90vh] overflow-y-auto"><DialogHeader><DialogTitle>{initial?'Edit question':'Add question'}</DialogTitle><DialogDescription>Choose what to ask when a visitor requests a callback.</DialogDescription></DialogHeader>
 <form className="space-y-4" onSubmit={submit}>
 <label className="block space-y-1 text-sm">Question<input autoFocus required maxLength={120} className={input} value={question.label} onChange={e=>set({label:e.target.value})}/></label>
 <label className="block space-y-1 text-sm">Answer type<select className={input} value={question.type} onChange={e=>set({type:e.target.value,max_length:e.target.value==='long_text'?2000:300})}>{types.map(type=><option key={type} value={type}>{type.replaceAll('_',' ')}</option>)}</select></label>
 <label className="flex gap-2 text-sm"><input type="checkbox" checked={question.required} onChange={e=>set({required:e.target.checked})}/>Required answer</label>
 <label className="block space-y-1 text-sm">Help text<input maxLength={300} className={input} value={question.help} onChange={e=>set({help:e.target.value})}/></label>
 {['single_select','multi_select'].includes(question.type)&&<label className="block space-y-1 text-sm">Options (one per line)<textarea className={input} rows={4} value={question.options.join('\n')} onChange={e=>set({options:e.target.value.split('\n')})}/></label>}
 { ['short_text','long_text'].includes(question.type)&&<label className="block space-y-1 text-sm">Maximum answer length<input type="number" min={1} max={question.type==='long_text'?2000:300} className={input} value={question.max_length} onChange={e=>set({max_length:Number(e.target.value)})}/></label>}
 <label className="block space-y-1 text-sm">Show when an earlier answer…<select className={input} value={question.condition?.key||''} onChange={e=>set({condition:e.target.value?{key:e.target.value,equals:''}:null})}><option value="">Always show</option>{fields.map(field=><option key={field.key} value={field.key}>{field.label}</option>)}</select></label>
 {question.condition&&<label className="block space-y-1 text-sm">…equals<input className={input} maxLength={120} value={question.condition.equals} onChange={e=>set({condition:{...question.condition,equals:e.target.value}})}/></label>}
 {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={()=>onOpenChange(false)}>Cancel</Button><Button type="submit">{initial?'Save question':'Add question'}</Button></div>
 </form></DialogContent></Dialog>;
}
