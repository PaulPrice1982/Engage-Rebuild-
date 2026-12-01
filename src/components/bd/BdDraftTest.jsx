import VoiceNoteButton from '@/components/agent/VoiceNoteButton';
import { useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function BdDraftTest({ workspaceId, questions, meta }) {
  const [message, setMessage] = useState('');
  const [history, setHistory] = useState([]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const generation=useRef(0);
  const [speaking,setSpeaking]=useState(false);
  const stopSpeech=()=>{window.speechSynthesis?.cancel();setSpeaking(false);};
  useEffect(()=>()=>{generation.current++;window.speechSynthesis?.cancel();},[workspaceId]);
  const speak=text=>{stopSpeech();if(!window.speechSynthesis||!window.SpeechSynthesisUtterance){setError('Spoken replies are unavailable in this browser. The text is shown below.');return;}const utterance=new window.SpeechSynthesisUtterance(text);utterance.lang='en-GB';utterance.onend=()=>setSpeaking(false);utterance.onerror=()=>setSpeaking(false);setSpeaking(true);window.speechSynthesis.speak(utterance);};
  const run = async (text,voice=false) => {
    const token=++generation.current;stopSpeech();setBusy(true); setError('');
    try {
      const { data } = await base44.functions.invoke('manageBdSetup', {
        action:'simulate', workspaceId, questions, meta, message:text, history,
        known:result?.known || {}, handoff:result?.handoff || '', bookingRequested:result?.bookingRequested || false, askedKeys:result?.askedKeys || [],
      });
      if(token!==generation.current)return;
      setHistory(rows => [...rows, {role:'visitor',content:text}, {role:'agent',content:data.reply}]);
      setResult(data); setMessage('');if(voice)speak(data.reply);
    } catch (err) { if(token===generation.current)setError(err?.response?.data?.errors?.join(' ') || err?.response?.data?.error || 'The simulation could not run.'); }
    finally { if(token===generation.current)setBusy(false); }
  };
  return <section className="space-y-5">
    <div><h3 className="font-heading text-base font-semibold">Test instructions</h3>
      <p className="mt-2 text-sm text-muted-foreground">Type or record a visitor message against the draft enquiry configuration. Internal qualification objectives are used flexibly. This simulation creates no leads, appointments or notifications. It tests qualification and handoff; approved product answers and calendar availability are not part of this simulation.</p></div>
    <Button variant="outline" disabled={busy} onClick={()=>{generation.current++;stopSpeech();setBusy(false);setHistory([]);setResult(null);setError('');}}>Restart simulation</Button>
    {result?.reply&&<Button type="button" variant="outline" onClick={()=>speaking?stopSpeech():speak(result.reply)}>{speaking?'Stop speaking':'Listen to reply'}</Button>}
    <div role="log" aria-live="polite" className="space-y-3">
      {history.map((item,index)=><p key={index} className="rounded border border-border p-3 text-sm"><strong>{item.role==='visitor'?'Visitor: ':'Assistant: '}</strong>{item.content}</p>)}
    </div>
    <form className="space-y-3" onSubmit={event=>{event.preventDefault();run(message);}}>
      <Label htmlFor="bd-test-message">Visitor message</Label>
      <div className="flex items-start gap-2"><Input id="bd-test-message" value={message} maxLength={1200} disabled={busy} onChange={event=>setMessage(event.target.value)} placeholder="I am interested in a hybrid vessel for coastal trips."/><VoiceNoteButton workspaceId={workspaceId} disabled={busy} onText={text=>run(text,true)}/></div>
      <p className="text-xs text-muted-foreground">Draft replies use your browser’s voice.</p>
      <Button disabled={busy || message.trim().length<2}>{busy?'Testing…':'Send test message'}</Button>
    </form>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {result && <div className="space-y-2 text-sm">
      {result.score!==undefined&&<p>Lead score: {typeof result.score==='object'?result.score.percentage:result.score}%</p>}
      <p className="text-muted-foreground">Captured answers are shown below so you can check what would be skipped.</p>
      <dl>{Object.entries(result.known || {}).map(([key,value])=><div className="flex gap-3 border-b border-border py-2" key={key}><dt className="font-medium">{key.replace(/_/g,' ')}</dt><dd>{String(value)}</dd></div>)}</dl>
      {result.requesting && <p role="status">The callback form would open. Nothing has been saved or booked.</p>}
    </div>}
  </section>;
}
