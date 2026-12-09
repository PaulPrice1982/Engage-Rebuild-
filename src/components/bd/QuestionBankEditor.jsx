import {qualificationWeights,percentageQuestions} from '../../../server/shared/qualification.mjs';
import { useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import QuestionEditorDialog from './QuestionEditorDialog';
import QuestionImport from './QuestionImport';

const requiredLabels = { optional: 'Optional', required_qualification: 'Needed to qualify', required_booking: 'Needed to book' };

export default function QuestionBankEditor({ questions, onChange, answerTypes, targetFields, onRestore }) {
  const weights=qualificationWeights(questions);
  const [editing, setEditing] = useState(null);
  const [open, setOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState('');
  const [error, setError] = useState('');

  const [search,setSearch]=useState(''),[sector,setSector]=useState('all'),[page,setPage]=useState(0);
  const filtered=questions.filter(question=>question.collect_in_form!==true&&(sector==='all'||question.sector===sector)&&(!search||(question.wording+' '+question.label+' '+question.topic).toLowerCase().includes(search.toLowerCase())));
  const asked = filtered.slice(page*20,page*20+20);
  const formCollected = questions.filter((question) => question.collect_in_form === true);
  const move = (index, direction) => {
    const target = index + direction;
    if (target < 0 || target >= questions.length) return;
    const next = percentageQuestions(questions);
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next.map((question, order) => ({ ...question, order: order + 1 })));
  };
  const replace = (index, patch) => onChange(questions.map((question, position) => (position === index ? { ...question, ...patch } : question)));
  const save = (row) => {
    if (!row.key) { setError('Reopen the question and try again.'); return; }
    if (questions.some((question, position) => question.key === row.key && position !== editing)) { setError('This question conflicts with an existing one. Reopen it and try again.'); return; }
    setError('');
    const next=percentageQuestions(questions);
    if (editing === -1) onChange([...next, { ...row, order: questions.length + 1 }]);
    else onChange(next.map((question,index)=>index===editing?{...question,...row}:question));
    setOpen(false);
  };
  const remove = (index) => {
    const key = questions[index].key;
    const referenced = questions.some((question) => (question.ask_when || []).some((entry) => String(entry).split(':')[0].trim() === key));
    if (referenced) { setError('Another question still asks only when ' + key + ' is answered. Update that condition before deleting it.'); return; }
    setError('');
    onChange(questions.filter((question, position) => position !== index).map((question, order) => ({ ...question, order: order + 1 })));
    setConfirmDelete('');
  };

  const row = (question, index) => (
    <div key={question.key + index} className="flex flex-wrap items-start gap-3 border-t border-border py-4 first:border-t-0">
      <div className="flex flex-col">
        <Button variant="ghost" size="icon" aria-label="Move up" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
        <Button variant="ghost" size="icon" aria-label="Move down" disabled={index === questions.length - 1} onClick={() => move(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
      </div>
      <div className="min-w-[240px] flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="font-medium">{question.wording || question.label || 'Untitled question'}</p>
          {question.enabled === false && <Badge variant="secondary">Disabled</Badge>}
          {question.collect_in_form === true && <Badge variant="outline">Callback form</Badge>}
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Key {question.key} · {String(question.answer_type || 'text').replace(/_/g, ' ')} · {requiredLabels[question.required_mode] || 'Optional'}
          {Number(question.priority) ? ' · priority ' + question.priority : ''}
          {weights[question.key] ? ' · ' + (Math.round(weights[question.key]*100)/100) + '% qualification' : ''}
        </p>
        {question.supporting_answer&&<p className="mt-1 text-xs text-muted-foreground">Includes a supporting answer</p>}
        {question.help_text && <p className="mt-1 text-xs text-muted-foreground">Why we ask: {question.help_text}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="sm" onClick={() => { setEditing(index); setOpen(true); }}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
        <Button variant="ghost" size="sm" onClick={() => onChange([...questions, { ...question, key: question.key.slice(0, 24) + '_copy_' + Date.now().toString(36), label: (question.label || question.key) + ' (copy)', order: questions.length + 1 }])}><Copy className="mr-1 h-3.5 w-3.5" />Clone</Button>
        <Button variant="ghost" size="sm" onClick={() => replace(index, { enabled: question.enabled === false })}>{question.enabled === false ? 'Enable' : 'Disable'}</Button>
        {confirmDelete === question.key ? (
          <span className="flex items-center gap-2">
            <Button variant="destructive" size="sm" onClick={() => remove(index)}>Confirm remove</Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete('')}>Keep</Button>
          </span>
        ) : (
          <Button variant="ghost" size="sm" onClick={() => setConfirmDelete(question.key)}><Trash2 className="mr-1 h-3.5 w-3.5" />Remove</Button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-heading text-base font-semibold">Question bank</h3>
          <p className="mt-1 text-sm text-muted-foreground">Questions keep the conversation moving. Add supporting answers for secondary knowledge. The assistant asks one relevant unanswered question at a time.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" onClick={() => { setEditing(-1); setOpen(true); }}><Plus className="mr-1 h-3.5 w-3.5" />Add question</Button>
          <Button variant="ghost" size="sm" onClick={onRestore}><RotateCcw className="mr-1 h-3.5 w-3.5" />Restore default bank</Button>
        </div>
      </div>

      {error && <p role="alert" className="rounded-sm border border-destructive p-3 text-sm text-destructive">{error}</p>}

      <div className="flex flex-wrap items-center gap-3 text-sm"><label>Find a question<input aria-label="Find a question" className="ml-2 rounded-md border p-2" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></label><label>Sector<select className="ml-2 rounded-md border p-2" value={sector} onChange={event=>{setSector(event.target.value);setPage(0);}}><option value="all">All groups</option>{[...new Set(questions.map(q=>q.sector).filter(Boolean))].map(name=><option key={name}>{name}</option>)}</select></label><span>{filtered.length} questions · {questions.filter(q=>q.enabled!==false).length} enabled</span><Button size="sm" variant="outline" disabled={!page} onClick={()=>setPage(page-1)}>Previous</Button><Button size="sm" variant="outline" disabled={(page+1)*20>=filtered.length} onClick={()=>setPage(page+1)}>Next</Button></div>
      <div className="rounded-sm border border-border px-4">
        {asked.length ? asked.map((question) => row(question, questions.indexOf(question))) : <p className="py-6 text-sm text-muted-foreground">No conversational questions yet. Add one, or restore the default collection.</p>}
      </div>

      {formCollected.length > 0 && (
        <div className="rounded-sm border border-border px-4">
          <p className="pt-4 text-xs uppercase tracking-[0.18em] text-muted-foreground">Collected in the callback form</p>
          {formCollected.map((question) => row(question, questions.indexOf(question)))}
        </div>
      )}

      <QuestionImport questions={questions} onChange={onChange} answerTypes={answerTypes}/>
      <QuestionEditorDialog
        open={open}
        question={editing === -1 ? null : {...questions[editing],qualification_percent:Math.round(weights[questions[editing]?.key]*10000)/10000}}
        answerTypes={answerTypes}
        targetFields={targetFields}
        onOpenChange={setOpen}
        onSave={save}
      />
    </div>
  );
}