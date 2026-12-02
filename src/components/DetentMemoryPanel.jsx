import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// Detent Memory: what the assistant has learned from this business's own conversations. Questions visitors keep asking
// are answered in advance (and fully checked), so they become instant replies; follow-up questions that visitors answer
// and that lead to requests are asked more readily, and ones they ignore less. Rebuilt daily, or now with Refresh.
export default function DetentMemoryPanel({workspace}){
 const [memory,setMemory]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 useEffect(()=>{if(!workspace?.id)return;let current=true;base44.functions.invoke('manageDetentMemory',{workspaceId:workspace.id,action:'get'}).then(({data})=>{if(current)setMemory(data?.memory||null);}).catch(()=>{if(current)setError('Detent Memory could not be loaded.');});return ()=>{current=false;};},[workspace?.id]);
 const refresh=async()=>{setBusy(true);setError('');setNotice('');try{const {data}=await base44.functions.invoke('manageDetentMemory',{workspaceId:workspace.id,action:'refresh'});setMemory(data?.memory||null);setNotice(data?.newQuestions?`${data.newQuestions} newly learned question${data.newQuestions===1?' is':'s are'} being answered in advance.`:'Memory is up to date.');}catch(err){setError(err?.response?.data?.error||'Detent Memory could not be refreshed.');}finally{setBusy(false);}};
 if(!workspace?.id)return null;
 const learned=memory?.learned_questions||[],adjustments=memory?.adjustments||[];
 return <article className="rounded-lg border p-5" aria-label="Detent Memory">
  <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-semibold">Detent Memory</h3>
   <p className="mt-1 text-sm text-muted-foreground">What your assistant has learned from {memory?`${memory.conversations} conversation${memory.conversations===1?'':'s'} in the last ${memory.window_days} days`:'your conversations'}. It keeps learning as more visitors use it.</p></div>
   <Button variant="outline" size="sm" disabled={busy} onClick={refresh}>{busy?'Learning…':'Refresh now'}</Button></div>
  {error&&<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="mt-3 text-sm text-emerald-700">{notice}</p>}
  {!memory&&!error&&<p className="mt-4 text-sm text-muted-foreground">Nothing learned yet. Memory builds once real visitors have used the assistant; choose Refresh now to learn from conversations so far.</p>}
  {memory&&<div className="mt-4 grid gap-5 lg:grid-cols-2">
   <div><h4 className="text-sm font-medium">Questions now answered instantly</h4><p className="mt-1 text-xs text-muted-foreground">Asked by visitors in several conversations. Each is answered in advance and checked against your approved knowledge.</p>
    {learned.length?<ul className="mt-3 space-y-1 text-sm">{learned.slice(0,10).map(item=><li key={item.question} className="flex justify-between gap-3"><span>{item.question}</span><span className="shrink-0 text-muted-foreground">{item.count} conversations</span></li>)}</ul>:<p className="mt-3 text-sm text-muted-foreground">No repeated questions yet.</p>}</div>
   <div><h4 className="text-sm font-medium">Follow-up questions, learned from outcomes</h4><p className="mt-1 text-xs text-muted-foreground">After a question has been asked 20 times, Memory asks it more readily if visitors answer it and go on to make a request, and less if they don’t. Required questions and the appointment offer are never changed.</p>
    {adjustments.length?<ul className="mt-3 space-y-2 text-sm">{adjustments.map(item=><li key={item.key}><span className="font-medium">{item.label}</span><span className={'ml-2 '+(item.change>0?'text-emerald-700':'text-amber-700')}>{item.suppressed?'No longer asked':item.change>0?'Asked more readily':'Asked less often'}</span><span className="block text-xs text-muted-foreground">Asked {item.asked} times · answered {item.answered_rate}% · led to a request {item.outcome_rate}%</span></li>)}</ul>:<p className="mt-3 text-sm text-muted-foreground">Not enough conversations yet. Each question needs 20.</p>}</div>
  </div>}
  {memory?.updated_at&&<p className="mt-4 text-xs text-muted-foreground">Last learned {new Date(memory.updated_at).toLocaleString('en-GB',{dateStyle:'medium',timeStyle:'short'})}.</p>}
 </article>;
}
