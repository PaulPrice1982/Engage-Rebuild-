import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export default function QuestionImport({ questions, onChange, answerTypes }) {
  const [text,setText]=useState('');
  const [mapping,setMapping]=useState({ key:'key', wording:'wording', answer_type:'answer_type' });
  const [notice,setNotice]=useState('');
  const parsed=useMemo(()=>{
    try { const value=JSON.parse(text || '[]'); if(!Array.isArray(value)||value.length>400||value.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw new Error('Use a JSON array of up to 400 question objects.');return { rows:value,error:'' }; }
    catch(error){return {rows:[],error:error.message};}
  },[text]);
  const columns=[...new Set(parsed.rows.flatMap(row=>Object.keys(row)))].filter(key=>!['__proto__','constructor','prototype'].includes(key));
  const seen=new Set(questions.map(row=>row.key));
  const preview=parsed.rows.map((row,index)=>{
    const key=String(row[mapping.key]||'').trim();
    const wording=String(row[mapping.wording]||'').trim();
    const type=String(row[mapping.answer_type]||'text').trim();
    let error='';
    if(!/^[a-z][a-z0-9_]{1,40}$/.test(key))error='Invalid answer key';
    else if(seen.has(key))error='Duplicate key — excluded';
    else if(!wording||wording.length>300)error='Wording must be 1–300 characters';
    else if(!answerTypes.includes(type))error='Unsupported answer type';
    else if(['single_choice','multi_choice'].includes(type)&&(!Array.isArray(row.choices)||row.choices.length<2))error='Choice questions need choices';
    seen.add(key);
    return {index,key,wording,error,row:{key,label:String(row.label||key).slice(0,120),wording,answer_type:type,choices:Array.isArray(row.choices)?row.choices.map(String).slice(0,30):[],required_mode:'optional',enabled:true,skip_when_known:true,collect_in_form:false,priority:50,ask_when:[],score_points:0,score_values:[],supporting_answer:String(row.supporting_answer||'').slice(0,800),target_field:''}};
  });
  const valid=preview.filter(row=>!row.error);
  return <details className="rounded border border-border p-4">
    <summary className="cursor-pointer font-medium">Import questions into this draft</summary>
    <div className="mt-4 space-y-4">
      <p className="text-sm text-muted-foreground">Paste a JSON array, map its columns, and review duplicates and errors. Import adds valid rows to this draft only. Required questions, routing and scoring must be reviewed before publishing.</p>
      <Label htmlFor="question-import">Question data</Label>
      <Textarea id="question-import" rows={5} maxLength={400000} value={text} onChange={event=>{setText(event.target.value);setNotice('');}} placeholder={'[{"key":"intended_use","wording":"What would you use it for?","answer_type":"text"}]'}/>
      {parsed.error && <p role="alert" className="text-sm text-destructive">{parsed.error}</p>}
      {parsed.rows.length>0 && <>
        <div className="flex flex-wrap gap-4">{[['key','Answer key'],['wording','Visitor wording'],['answer_type','Answer type']].map(([field,label])=><label key={field} className="space-y-1 text-sm"><span className="block">{label}</span><select className="rounded border border-input bg-background p-2" value={mapping[field]} onChange={event=>setMapping(previous=>({...previous,[field]:event.target.value}))}><option value="">Choose column</option>{columns.map(column=><option key={column} value={column}>{column}</option>)}</select></label>)}</div>
        <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr><th className="p-2">Key</th><th className="p-2">Question</th><th className="p-2">Review</th></tr></thead><tbody>{preview.map(row=><tr key={row.index} className="border-t border-border"><td className="p-2">{row.key}</td><td className="p-2">{row.wording}</td><td className={'p-2 '+(row.error?'text-destructive':'')}>{row.error||'Ready for draft'}</td></tr>)}</tbody></table></div>
        <Button disabled={!valid.length||questions.length+valid.length>400} onClick={()=>{onChange([...questions,...valid.map((item,index)=>({...item.row,order:questions.length+index+1}))]);setText('');setNotice(valid.length+' questions added to the unsaved draft.');}}>Add {valid.length} valid questions to draft</Button>
      </>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </div>
  </details>;
}
