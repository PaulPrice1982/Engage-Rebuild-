import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Pencil, RefreshCw, Undo2, X } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

// The common questions the assistant answers straight away, what it says, and the business's decision on each.
const STATUS = {
  automatic: 'Answered automatically',
  confirmed: 'Confirmed by you',
  edited: 'Your own reply',
  removed: 'Not answered instantly',
};

const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';

export default function InstantRepliesPanel({ workspace }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');

  const call = useCallback(async (action, payload = {}) => {
    const response = await base44.functions.invoke('manageInstantReplies', { workspaceId: workspace.id, action, ...payload });
    const data = response?.data ?? response;
    if (data?.error) throw new Error(data.error);
    return data;
  }, [workspace.id]);

  const load = useCallback(async () => {
    setState(await call('list'));
  }, [call]);

  useEffect(() => {
    setState(null);
    setError('');
    setNotice('');
    setEditing(null);
    load().catch(() => setError('Instant replies could not be loaded. Refresh to retry.'));
  }, [load]);

  const act = async (action, payload, message) => {
    setBusy(action + ':' + (payload.question || ''));
    setError('');
    setNotice('');
    try {
      const data = await call(action, payload);
      if (data.items) setState((current) => ({ ...current, items: data.items }));
      setNotice(message || data.message || '');
      return true;
    } catch (err) {
      setError(readError(err));
      return false;
    } finally {
      setBusy('');
    }
  };

  const refresh = async () => {
    if (await act('refresh', {}, '')) await load().catch(() => {});
  };

  const save = async (question) => {
    if (await act('edit', { question, answer: draft }, 'Your reply is saved. Visitors who ask this now get your wording.')) setEditing(null);
  };

  if (error && !state) return <p role="alert" className="py-10 text-sm text-destructive">{error}</p>;
  if (!state) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading instant replies…
      </div>
    );
  }

  const items = state.items || [];

  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-heading text-lg font-semibold tracking-tight">Instant replies</h2>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            These are the common questions your assistant answers straight away, from your approved knowledge. Check what it says.
            Confirm a reply you are happy with, write your own wording, or stop a question being answered instantly.
            Any prices or figures in your own wording must already be in your approved knowledge.
          </p>
        </div>
        <Button variant="outline" disabled={!!busy || state.live === false} onClick={refresh}>
          {busy === 'refresh:' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Refresh
        </Button>
      </div>

      {state.message && <p className="mt-4 rounded-sm border border-dashed border-border p-3 text-sm text-muted-foreground">{state.message}</p>}
      {notice && <p role="status" className="mt-4 rounded-sm border border-border bg-muted/50 p-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

      {!items.length ? (
        <p className="mt-6 rounded-sm border border-dashed border-border p-4 text-sm text-muted-foreground">
          No common questions yet. Add example questions to your conversation flows, or questions to your approved knowledge, then press Refresh.
        </p>
      ) : (
        <ul aria-label="Instant replies" className="mt-6 space-y-4">
          {items.map((item) => {
            const reply = item.status === 'edited' ? item.business_answer : item.kept_answer || item.confirmed_answer;
            const isEditing = editing === item.question;
            const working = !!busy;
            return (
              <li key={item.question} className="rounded-sm border border-border p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="font-medium">{item.question}</p>
                  <span className="text-xs text-muted-foreground">{STATUS[item.status] || STATUS.automatic}</span>
                </div>
                {isEditing ? (
                  <div className="mt-3 space-y-2">
                    <Textarea aria-label={'Your reply to ' + item.question} rows={4} value={draft} onChange={(event) => setDraft(event.target.value)} />
                    <div className="flex gap-2">
                      <Button size="sm" disabled={working || !draft.trim()} onClick={() => save(item.question)}>Save</Button>
                      <Button size="sm" variant="ghost" disabled={working} onClick={() => setEditing(null)}>Cancel</Button>
                    </div>
                  </div>
                ) : (
                  <p className={'mt-2 whitespace-pre-line text-sm leading-relaxed' + (item.status === 'removed' ? ' text-muted-foreground line-through' : '')}>
                    {reply || 'No instant reply has been prepared for this question yet.'}
                  </p>
                )}
                {!!item.needs_check?.length && (
                  <p className="mt-2 text-xs text-destructive">
                    {item.needs_check.join(', ')} is no longer in your approved knowledge, so this reply is not being used. Update the reply or your knowledge.
                  </p>
                )}
                {!isEditing && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {item.status !== 'removed' && item.kept && item.status !== 'confirmed' && (
                      <Button size="sm" disabled={working} onClick={() => act('confirm', { question: item.question }, 'Reply confirmed.')}><Check className="mr-1.5 h-4 w-4" />Confirm</Button>
                    )}
                    {item.status !== 'removed' && (
                      <Button size="sm" variant="outline" disabled={working} onClick={() => { setEditing(item.question); setDraft(reply || ''); }}><Pencil className="mr-1.5 h-4 w-4" />Edit</Button>
                    )}
                    {item.status === 'removed' ? (
                      <Button size="sm" variant="ghost" disabled={working} onClick={() => act('restore', { question: item.question }, 'This question is answered instantly again.')}><Undo2 className="mr-1.5 h-4 w-4" />Restore</Button>
                    ) : (
                      <Button size="sm" variant="ghost" disabled={working} onClick={() => act('remove', { question: item.question }, 'This question will no longer be answered instantly.')}><X className="mr-1.5 h-4 w-4" />Remove</Button>
                    )}
                    {(item.status === 'edited' || item.status === 'confirmed') && (
                      <Button size="sm" variant="ghost" disabled={working} onClick={() => act('restore', { question: item.question }, 'This question is answered automatically again.')}><Undo2 className="mr-1.5 h-4 w-4" />Use automatic reply</Button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
