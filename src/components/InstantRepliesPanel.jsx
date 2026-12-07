import { useCallback, useEffect, useState } from 'react';
import { Check, Info, Lightbulb, Loader2, Pencil, RefreshCw, Search, Undo2, X } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import RowMenu from '@/components/portal/RowMenu';
import SuggestionsDrawer from '@/components/SuggestionsDrawer';

export const AMBER_BUTTON = 'bg-[#f4a23b] text-[#0e1b2a] hover:bg-[#e8952c]';

// The common questions the assistant answers straight away, what it says, and the business's decision on each.
// Layout follows the Engage v1.3 record list: search and status filter, tick boxes with select all, bulk actions and a
// per-row menu. Every action calls the existing manageInstantReplies handler.
const STATUS = {
  automatic: 'Answered automatically',
  confirmed: 'Confirmed by you',
  edited: 'Your own reply',
  removed: 'Not answered instantly',
};
const BADGE = { automatic: 'ep-badge', confirmed: 'ep-badge ep-live', edited: 'ep-badge ep-live', removed: 'ep-badge ep-disabled' };

const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';

export default function InstantRepliesPanel({ workspace }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState([]);
  const [expanded, setExpanded] = useState('');
  const [showInfo, setShowInfo] = useState(true);
  const [suggestions, setSuggestions] = useState(false);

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
    setSelected([]);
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

  if (error && !state) return <p role="alert" className="ep-error">{error}</p>;
  if (!state) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading instant replies…
      </div>
    );
  }

  const items = state.items || [];
  const replyOf = (item) => item.status === 'edited' ? item.business_answer : item.kept_answer || item.confirmed_answer;
  const needle = query.trim().toLowerCase();
  const visible = items.filter((item) => (filter === 'all' || (item.status || 'automatic') === filter)
    && (!needle || (item.question + ' ' + (replyOf(item) || '')).toLowerCase().includes(needle)));
  const chosen = items.filter((item) => selected.includes(item.question));
  const allVisibleChosen = visible.length > 0 && visible.every((item) => selected.includes(item.question));
  const toggle = (question) => setSelected((current) => current.includes(question) ? current.filter((q) => q !== question) : [...current, question]);
  const toggleAll = () => setSelected((current) => allVisibleChosen
    ? current.filter((q) => !visible.some((item) => item.question === q))
    : [...new Set([...current, ...visible.map((item) => item.question)])]);
  const canConfirm = (item) => item.status !== 'removed' && item.kept && item.status !== 'confirmed';
  const bulk = async (action, targets, message) => {
    if (!targets.length) return;
    if (action === 'remove' && !window.confirm(`Stop answering ${targets.length} selected question${targets.length === 1 ? '' : 's'} instantly? You can restore them later.`)) return;
    setBusy('bulk:' + action);
    setError('');
    setNotice('');
    try {
      for (const item of targets) await call(action, { question: item.question });
      await load();
      setSelected([]);
      setNotice(message);
    } catch (err) {
      setError(readError(err));
      await load().catch(() => {});
    } finally {
      setBusy('');
    }
  };
  const working = !!busy;
  const confirmable = chosen.filter(canConfirm), removable = chosen.filter((item) => item.status !== 'removed'), restorable = chosen.filter((item) => item.status === 'removed');

  return (
    <section>
      <SuggestionsDrawer kind="quick_reply" open={suggestions} call={call} listAction="proposals"
        onClose={() => { setSuggestions(false); load().catch(() => {}); }} />
      <div className="ep-toolbar">
        <Button className={AMBER_BUTTON} disabled={!!busy} onClick={() => setSuggestions(true)}><Lightbulb className="mr-2 h-4 w-4" />Suggested quick replies</Button>
        <Button variant="outline" disabled={!!busy || state.live === false} onClick={refresh}>
          {busy === 'refresh:' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Refresh
        </Button>
        <label className="ep-search"><span className="sr-only">Search questions or answers</span><Search aria-hidden="true" />
          <input className="ep-field" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search questions or answers…" />
        </label>
        <label><span className="sr-only">Status</span>
          <select className="ep-field" value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All statuses</option>
            {Object.entries(STATUS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>

      {showInfo && <div className="ep-info"><Info aria-hidden="true" /><div><strong>How instant replies work</strong>
        <p>Your assistant answers these common questions straight away, from your approved knowledge. Confirm a reply you are happy with, write your own wording, or stop a question being answered instantly. Any prices or figures in your own wording must already be in your approved knowledge.</p></div>
        <button type="button" className="ep-dismiss" aria-label="Hide how instant replies work" onClick={() => setShowInfo(false)}>×</button></div>}

      {state.message && <p className="ep-info">{state.message}</p>}
      {notice && <p role="status" className="ep-notice">{notice}</p>}
      {error && <p role="alert" className="ep-error">{error}</p>}

      {!items.length ? (
        <p className="ep-empty">
          No common questions yet. Add example questions to your conversation flows, or questions to your approved knowledge, then press Refresh.
        </p>
      ) : (
        <>
          <div className="ep-bulk">
            <label><input type="checkbox" className="ep-check" checked={allVisibleChosen} disabled={!visible.length} onChange={toggleAll} />Select all</label>
            {!!chosen.length && <>
              <span className="ep-count" role="status">{chosen.length} selected</span>
              <Button size="sm" variant="outline" disabled={working || !confirmable.length} onClick={() => bulk('confirm', confirmable, 'Selected replies confirmed.')}>Confirm selected</Button>
              <Button size="sm" variant="outline" disabled={working || !removable.length} onClick={() => bulk('remove', removable, 'Selected questions will no longer be answered instantly.')}>Stop answering selected</Button>
              <Button size="sm" variant="outline" disabled={working || !restorable.length} onClick={() => bulk('restore', restorable, 'Selected questions are answered instantly again.')}>Restore selected</Button>
              <Button size="sm" variant="ghost" disabled={working} onClick={() => setSelected([])}>Clear selection</Button>
            </>}
          </div>
          {!visible.length && <p className="ep-empty">No instant replies match this search.</p>}
          <ul aria-label="Instant replies" className="ep-rows">
            {visible.map((item) => {
              const reply = replyOf(item);
              const isEditing = editing === item.question;
              const isChosen = selected.includes(item.question);
              const open = expanded === item.question;
              return (
                <li key={item.question} className="ep-row" data-selected={isChosen}>
                  <input type="checkbox" className="ep-check" aria-label={'Select ' + item.question} checked={isChosen} onChange={() => toggle(item.question)} />
                  <div className="ep-row-copy">
                    <strong>{item.question}</strong>
                    {!isEditing && (
                      <p className={'whitespace-pre-line' + (open ? ' ep-open' : '') + (item.status === 'removed' ? ' line-through' : '')}>
                        {reply || 'No instant reply has been prepared for this question yet.'}
                      </p>
                    )}
                    {!!item.needs_check?.length && (
                      <p className="ep-row-note">
                        {item.needs_check.join(', ')} is no longer in your approved knowledge, so this reply is not being used. Update the reply or your knowledge.
                      </p>
                    )}
                  </div>
                  <div className="ep-row-actions">
                    <span className={BADGE[item.status] || BADGE.automatic}>{STATUS[item.status] || STATUS.automatic}</span>
                    {!isEditing && (
                      <div className="ep-controls">
                        {canConfirm(item) && (
                          <Button size="sm" variant="outline" disabled={working} onClick={() => act('confirm', { question: item.question }, 'Reply confirmed.')}><Check className="mr-1 h-3.5 w-3.5" />Confirm</Button>
                        )}
                        {item.status !== 'removed' && (
                          <Button size="sm" variant="outline" disabled={working} onClick={() => { setEditing(item.question); setDraft(reply || ''); }}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                        )}
                        {item.status === 'removed' ? (
                          <Button size="sm" variant="outline" disabled={working} onClick={() => act('restore', { question: item.question }, 'This question is answered instantly again.')}><Undo2 className="mr-1 h-3.5 w-3.5" />Restore</Button>
                        ) : (
                          <Button size="sm" variant="outline" disabled={working} onClick={() => act('remove', { question: item.question }, 'This question will no longer be answered instantly.')}><X className="mr-1 h-3.5 w-3.5" />Remove</Button>
                        )}
                      </div>
                    )}
                  </div>
                  <RowMenu label={'More actions for ' + item.question} items={[
                    { label: open ? 'Hide details' : 'View details', onSelect: () => setExpanded(open ? '' : item.question) },
                    (item.status === 'edited' || item.status === 'confirmed') && { label: 'Use automatic reply', disabled: working, onSelect: () => act('restore', { question: item.question }, 'This question is answered automatically again.') },
                  ]} />
                  {isEditing && (
                    <div className="ep-row-edit space-y-2">
                      <Textarea aria-label={'Your reply to ' + item.question} rows={4} value={draft} onChange={(event) => setDraft(event.target.value)} />
                      <div className="flex gap-2">
                        <Button size="sm" disabled={working || !draft.trim()} onClick={() => save(item.question)}>Save</Button>
                        <Button size="sm" variant="ghost" disabled={working} onClick={() => setEditing(null)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
