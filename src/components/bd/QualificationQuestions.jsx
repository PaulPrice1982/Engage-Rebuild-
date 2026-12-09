import {useEffect,useState} from 'react';
import {Loader2,Save} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import QuestionBankEditor from './QuestionBankEditor';
import BdPublishPanel from './BdPublishPanel';
import BdDraftTest from './BdDraftTest';

// 09/12 audit: the questions the assistant asks were stored, published and used, but no screen showed them, so a business
// could not change them. This card edits the draft question bank, tests it, and publishes it (manageBdSetup get,
// saveDraft, seedBank, publish, rollback). Publishing keeps the booking choices and team routing already saved.
export default function QualificationQuestions({workspace,step=undefined}){
 const [data,setData]=useState(null),[questions,setQuestions]=useState(null),[dirty,setDirty]=useState(false);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const take=next=>{setData(next);setQuestions(next.draft.questions||[]);setDirty(false);};
 useEffect(()=>{let active=true;setData(null);setError('');
  base44.functions.invoke('manageBdSetup',{workspaceId:workspace.id,action:'get'}).then(({data:next})=>{if(active)take(next);})
   .catch(err=>{if(active)setError(err?.response?.data?.error||'Your questions could not be loaded. Refresh to retry.');});
  return()=>{active=false;};},[workspace.id]);
 const run=async(action,extra,done)=>{
  setBusy(true);setError('');setNotice('');
  try{const {data:next}=await base44.functions.invoke('manageBdSetup',{workspaceId:workspace.id,action,...extra});take(next);setNotice(done);return true;}
  catch(err){const body=err?.response?.data;setError([body?.error,...(Array.isArray(body?.errors)?body.errors:[])].filter(Boolean).join(' ')||'That could not be saved. Please try again.');return false;}
  finally{setBusy(false);}
 };
 const saveDraft=()=>run('saveDraft',{questions},'Draft questions saved. Publish them to use them in new conversations.');
 // Unsaved edits are saved first, so what is published is what is on screen.
 const publish=async()=>{if(dirty&&!(await run('saveDraft',{questions},'')))return;await run('publish',{},'Questions published. New conversations use them now.');};
 const heading=step?<h2 className="ep-step-title"><span className="ep-step-no" aria-hidden="true">{step}</span>Qualification questions</h2>:<h2 className="text-xl font-semibold">Qualification questions</h2>;
 if(!data||!questions)return <section className="ep-card md:p-6" aria-label="Qualification questions">{heading}
  <p role={error?'alert':'status'} className="mt-2 flex items-center gap-2 text-sm text-muted-foreground">{error||<><Loader2 className="h-4 w-4 animate-spin"/>Loading your questions…</>}</p></section>;
 return <section className="ep-card md:p-6" aria-label="Qualification questions">{heading}
  <p className="mt-1 text-sm text-muted-foreground">The questions your assistant asks to understand an enquiry, one at a time, in typed chat and voice. Edit them here, save a draft, test it, then publish. Conversations already under way keep the questions they started with.</p>
  <fieldset disabled={busy} className="mt-4">
   <QuestionBankEditor questions={questions} answerTypes={data.answerTypes} targetFields={data.targetFields}
    onChange={next=>{setQuestions(next);setDirty(true);setNotice('');}}
    onRestore={()=>run('seedBank',{},'The starter questions for your sector are back in the draft. Publish them to use them.')}/>
  </fieldset>
  {error&&<p role="alert" className="ep-error mt-3">{error}</p>}{notice&&<p role="status" className="mt-3 text-sm">{notice}</p>}
  <div className="ep-card-actions"><p className="ep-card-actions-note">{dirty?'You have unsaved changes to your questions.':'Save draft keeps your changes without using them yet.'}</p>
   <Button type="button" variant="outline" disabled={busy||!dirty} onClick={saveDraft}><Save className="mr-1.5 h-4 w-4"/>Save draft</Button></div>
  <details className="mt-4"><summary className="cursor-pointer text-sm font-medium">Test the saved draft</summary>
   <div className="mt-3"><BdDraftTest workspaceId={workspace.id} questions={data.draft.questions} meta={data.draft.meta}/></div></details>
  <div className="mt-6"><BdPublishPanel data={{...data,draftChanged:data.draftChanged||dirty}} busy={busy} onPublish={publish}
   onRollback={version=>run('rollback',{version},'Version '+version+' restored. New conversations use it now.')}/></div>
 </section>;
}
