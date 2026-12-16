import { useCallback, useEffect, useState } from 'react';
import { Ban, EyeOff, Eye, FileText, Info, Loader2, Pencil, Plus, RefreshCw, Search, Sparkles, Undo2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import RowMenu from '@/components/portal/RowMenu';
import SuggestionsDrawer from '@/components/SuggestionsDrawer';
import { InstantReplyForm, InstantReplyImport } from '@/components/InstantReplyTools';
import InstantReplyFlow from '@/components/instant/InstantReplyFlow';
import UploadJobs from '@/components/knowledge/UploadJobs';
import { UsageFilters, HitsLine, byActivity, QuickActions, currentMonth } from '@/components/portal/ListParts';
import useUsageHits, { usageKey } from '@/lib/useUsageHits';
import { useRangeSelection } from '@/hooks/useRangeSelection';
import ClosingMessageCard from '@/components/ClosingMessageCard';

export const AMBER_BUTTON = 'bg-[#f4a23b] text-[#0e1b2a] hover:bg-[#e8952c]';

// The common questions the assistant answers straight away, what it says, and the business's decision on each.
// Layout follows the UI prototype list page (07/12/2026): toolbar, usage month and activity, information card, select
// all with bulk actions, rows with Review, Edit and Disable, Quick actions, and the Suggested quick replies panel docked
// beside the list. Every action calls the existing manageInstantReplies handler.
// v0.7: Add instant reply writes a new question and answer (live at once); Import replies reads a CSV in the background
// and shows a preview before saving (components/InstantReplyTools.jsx).
// First look (08/12): the information card opens the approved diagram of how an instant reply is answered
// (components/instant/InstantReplyFlow.jsx).
// 6.1.1: Edit shows every field Add instant reply has, filled in with the reply as it is now: the question, the answer
// and the other ways visitors ask it. Saving changes all three at once (manageInstantReplies 'edit' with newQuestion and
// aliases); a changed question is the same reply under new wording.
const STATUS = {
  automatic: 'Automatic · live',
  confirmed: 'Reviewed',
  edited: 'Reviewed',
  removed: 'Disabled',
};
const FILTER = { automatic: 'Automatic', reviewed: 'Reviewed', removed: 'Disabled' };
const BADGE = { automatic: 'ep-badge', confirmed: 'ep-badge ep-live', edited: 'ep-badge ep-live', removed: 'ep-badge ep-disabled' };
const filterOf = (status) => status === 'confirmed' || status === 'edited' ? 'reviewed' : status || 'automatic';

const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const when = (value) => { const date = value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-GB') : ''; };
const by = (item) => [item.updated_by && 'by ' + item.updated_by, when(item.updated_at) && 'on ' + when(item.updated_at)].filter(Boolean).join(' ');

// Where the reply comes from, shown when a row is opened with Review. 6.1.1 (product owner, 16/12/2026): a reply the
// business wrote counts as approved and is used as written, as for Conversation Web.
function sourceOf(item, reply) {
  if (item.status === 'removed') return 'You chose not to answer this question instantly' + (by(item) ? ' (' + by(item) + ')' : '') + '. It is answered in the normal way from your approved knowledge.';
  if (item.status === 'edited' && item.source === 'manual') return 'Added by you with Add instant reply' + (by(item) ? ', ' + by(item) : '') + '. It is used as written, because you wrote it.';
  if (item.status === 'edited' && item.source === 'import') return 'Imported from your CSV file' + (by(item) ? ', ' + by(item) : '') + '. It is used as written, because you wrote it.';
  if (item.status === 'edited') return 'Your own wording' + (by(item) ? ', saved ' + by(item) : '') + '. It is used as written, because you wrote it.';
  if (item.status === 'confirmed') return 'Prepared by your assistant from your approved knowledge and marked as reviewed' + (by(item) ? ' ' + by(item) : '') + '.';
  return reply ? 'Prepared by your assistant from your approved knowledge. The assistant answers in its own words until you mark it as reviewed. Mark as reviewed to use it word for word.'
    : 'No instant reply is ready yet, so this question is answered in the normal way from your approved knowledge.';
}

// 2026.12.16 gaps: Create on a suggestion from another page opens this page with its wording in the address
// (SuggestionsDrawer gapCreateHref). Read once, then removed from the address so a reload does not open it again.
function takeGapPrefill(fix){
 try{
  const url=new URL(globalThis.location.href);
  if(url.searchParams.get('gap_fix')!==fix)return null;
  const out={name:url.searchParams.get('gap_name')||'',trigger:url.searchParams.get('gap_q')||'',response:url.searchParams.get('gap_a')||'',id:url.searchParams.get('gap_id')||''};
  for(const key of ['gap_fix','gap_name','gap_q','gap_a','gap_id'])url.searchParams.delete(key);
  globalThis.history?.replaceState?.(globalThis.history.state,'',url.pathname+url.search+url.hash);
  return out;
 }catch{return null;}
}

export default function InstantRepliesPanel({ workspace }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [draft, setDraft] = useState('');
  const [draftQuestion, setDraftQuestion] = useState('');
  const [draftAliases, setDraftAliases] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState([]);
  const [expanded, setExpanded] = useState([]);
  const [showInfo, setShowInfo] = useState(true);
  const [showFlow, setShowFlow] = useState(false);
  const [suggestions, setSuggestions] = useState(false);
  const [tool, setTool] = useState('');
  const [month, setMonth] = useState(currentMonth());
  const [activity, setActivity] = useState('all');
  const [prefill, setPrefill] = useState(null);
  const { hits } = useUsageHits(workspace.id, 'instant', month);
  // Build five: Shift-click selects a range of the rows shown; changing filters, search or sort forgets the anchor.
  const range = useRangeSelection({ selected, setSelected, resetKey: [filter, query, activity, month].join('|') });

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
    setExpanded([]);
    load().catch(() => setError('Instant replies could not be loaded. Refresh the page to try again.'));
  }, [load]);
  // Create instant reply on a suggestion from another page arrives here with the question and answer filled in.
  useEffect(() => {
    const from = takeGapPrefill('instant_reply');
    if (from) { setPrefill({ question: from.trigger, answer: from.response, proposalId: from.id }); setTool('add'); }
  }, []);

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
      // Someone else changed this reply (409): the server sends the list as it is now, so the page shows their version.
      const latest = err?.response?.data?.items;
      if (Array.isArray(latest)) setState((current) => ({ ...current, items: latest }));
      return false;
    } finally {
      setBusy('');
    }
  };

  const regenerate = async () => {
    if (await act('refresh', {}, '')) await load().catch(() => {});
  };

  const startEdit = (item, reply) => {
    setEditing(item.question);
    setDraftQuestion(item.question);
    setDraft(reply || '');
    setDraftAliases((item.aliases || []).join('\n'));
  };
  const save = async (question) => {
    // expectedUpdatedAt: the version this page showed, so a colleague's edit to the same reply is never overwritten.
    const shown = (state?.items || []).find((item) => item.question === question);
    const newQuestion = draftQuestion.replace(/\s+/g, ' ').trim();
    const aliases = draftAliases.split('\n').map((line) => line.trim()).filter(Boolean);
    const renamed = newQuestion !== question;
    if (await act('edit', { question, newQuestion, answer: draft, aliases, expectedUpdatedAt: String(shown?.updated_at || '') },
      renamed ? 'Your reply is saved under the new question. Visitors who ask it, or ask it one of the other ways you listed, now get your wording.' : 'Your reply is saved. Visitors who ask this now get your wording.')) {
      setEditing(null);
      // The reply's row is now listed under its new question; selections and open reviews follow it.
      if (renamed) {
        setSelected((current) => current.map((q) => q === question ? newQuestion : q));
        setExpanded((current) => current.map((q) => q === question ? newQuestion : q));
      }
    }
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
  const hitsOf = (item) => hits.get(usageKey(item.question)) || 0;
  const needle = query.trim().toLowerCase();
  const visible = byActivity(items.filter((item) => (filter === 'all' || filterOf(item.status) === filter)
    && (!needle || (item.question + ' ' + (replyOf(item) || '')).toLowerCase().includes(needle))), activity, hits, (item) => usageKey(item.question));
  const chosen = items.filter((item) => selected.includes(item.question));
  const allVisibleChosen = visible.length > 0 && visible.every((item) => selected.includes(item.question));
  const visibleIds = visible.map((item) => item.question);
  const toggleAll = () => setSelected((current) => allVisibleChosen
    ? current.filter((q) => !visible.some((item) => item.question === q))
    : [...new Set([...current, ...visible.map((item) => item.question)])]);
  const toggleReview = (question) => setExpanded((current) => current.includes(question) ? current.filter((q) => q !== question) : [...current, question]);
  const canConfirm = (item) => item.status !== 'removed' && item.kept && item.status !== 'confirmed';
  const bulk = async (action, targets, message) => {
    if (!targets.length) return;
    if (action === 'remove' && !window.confirm(`Disable ${targets.length} selected instant ${targets.length === 1 ? 'reply' : 'replies'}? Visitors who ask ${targets.length === 1 ? 'this question are' : 'these questions are'} answered in the normal way instead. You can restore them later.`)) return;
    setBusy('bulk:' + action);
    range.clearAnchor();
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
  const openSuggestions = () => setSuggestions(true);
  const closeSuggestions = () => { setSuggestions(false); load().catch(() => {}); };

  return (
    <>
      <div className={'ep-screen' + (suggestions ? ' ep-has-panel' : '')}>
        <section className="min-w-0">
          <div className="ep-toolbar">
            <Button className={AMBER_BUTTON} disabled={!!busy} aria-expanded={suggestions} onClick={openSuggestions}><Sparkles className="mr-2 h-4 w-4" />Suggested quick replies</Button>
            <Button variant="outline" disabled={!!busy} aria-expanded={tool === 'add'} onClick={() => setTool(tool === 'add' ? '' : 'add')}><Plus className="mr-2 h-4 w-4" />Add instant reply</Button>
            <Button variant="outline" disabled={!!busy} aria-expanded={tool === 'import'} onClick={() => setTool(tool === 'import' ? '' : 'import')}><FileText className="mr-2 h-4 w-4" />Import replies</Button>
            <Button variant="outline" disabled={!!busy || state.live === false} onClick={regenerate}>
              {busy === 'refresh:' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Regenerate replies
            </Button>
            <label className="ep-search"><span className="sr-only">Search questions or answers</span><Search aria-hidden="true" />
              <input className="ep-field" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search questions or answers…" />
            </label>
            <label><span className="sr-only">Status</span>
              <select className="ep-field" value={filter} onChange={(event) => setFilter(event.target.value)}>
                <option value="all">All statuses</option>
                {Object.entries(FILTER).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          </div>
          <UsageFilters month={month} onMonth={setMonth} activity={activity} onActivity={setActivity} />
          <ClosingMessageCard workspace={workspace} />

          {showInfo && <div className="ep-info"><Info aria-hidden="true" /><div className="ep-info-body"><strong>How instant replies work</strong>
            <p>Your assistant answers these common questions straight away, from your approved knowledge. Review a reply, write your own wording, or disable a reply at any time. Your own wording is used exactly as you write it, so check any prices or figures in it are right.</p>
            <button type="button" className="ep-iflow-toggle" aria-expanded={showFlow} aria-controls="ep-iflow" onClick={() => setShowFlow(!showFlow)}>{showFlow ? 'Hide the diagram' : 'See how it works'}</button>
            {showFlow && <div id="ep-iflow"><InstantReplyFlow /></div>}</div>
            <button type="button" className="ep-dismiss" aria-label="Hide how instant replies work" onClick={() => setShowInfo(false)}>×</button></div>}

          {tool === 'add' && <InstantReplyForm key={prefill ? 'gap:' + prefill.question : 'add'} initial={prefill} call={call} onCancel={() => { setTool(''); setPrefill(null); }} onSaved={(data) => { setTool(''); setPrefill(null); if (data.items) setState((current) => ({ ...current, items: data.items })); setNotice(data.message || 'Your instant reply is live.'); }} />}
          {tool === 'import' && <InstantReplyImport call={call} onCancel={() => setTool('')} onSaved={(data) => { setTool(''); if (data.items) setState((current) => ({ ...current, items: data.items })); setNotice(data.message || 'Your instant replies are saved.'); }} />}
          {/* RC2: CSV imports in the shared uploads feed, with the same honest states as every other upload. */}
          <UploadJobs workspace={workspace} types={['instant_reply_import']} title="Instant reply imports" onFinished={undefined} />
          {state.message && <p className="ep-info">{state.message}</p>}
          {notice && <p role="status" className="ep-notice">{notice}</p>}
          {error && <p role="alert" className="ep-error">{error}</p>}

          {!items.length ? (
            <p className="ep-empty">
              No common questions yet. Press Add instant reply to write one, Import replies to upload a CSV of questions and answers, or add questions to your approved knowledge and press Regenerate replies.
            </p>
          ) : (
            <>
              <div className="ep-bulk">
                <label><input type="checkbox" className="ep-check" checked={allVisibleChosen} disabled={!visible.length} onChange={toggleAll} />Select all</label>
                <span className={chosen.length ? 'ep-count' : 'sr-only'} role="status" data-selected-count="">{range.countText(chosen.length)}</span>
                {!!chosen.length && <>
                  <Button size="sm" variant="outline" disabled={working} onClick={() => setExpanded((current) => [...new Set([...current, ...chosen.map((item) => item.question)])])}>Review selected</Button>
                  <Button size="sm" variant="outline" disabled={working || !confirmable.length} onClick={() => bulk('confirm', confirmable, 'Selected replies marked as reviewed.')}>Mark selected as reviewed</Button>
                  <Button size="sm" variant="outline" disabled={working || !removable.length} onClick={() => bulk('remove', removable, 'Selected replies are disabled. Those questions are answered in the normal way.')}>Disable selected</Button>
                  <Button size="sm" variant="outline" disabled={working || !restorable.length} onClick={() => bulk('restore', restorable, 'Selected questions are answered instantly again.')}>Restore selected</Button>
                  <Button size="sm" variant="ghost" disabled={working} onClick={() => setSelected([])}>Clear selection</Button>
                </>}
              </div>
              {!visible.length && <p className="ep-empty">No instant replies match these filters.</p>}
              <ul aria-label="Instant replies" className="ep-rows">
                {visible.map((item) => {
                  const reply = replyOf(item);
                  const isEditing = editing === item.question;
                  const isChosen = selected.includes(item.question);
                  const open = expanded.includes(item.question);
                  const waiting = item.status === 'automatic' && !reply;
                  return (
                    <li key={item.question} className="ep-row" data-selected={isChosen}>
                      <input type="checkbox" className="ep-check" aria-label={'Select ' + item.question} checked={isChosen} {...range.input(item.question, visibleIds)} />
                      <div className="ep-row-copy">
                        <strong>{item.question}</strong>
                        {!isEditing && (
                          <p className={'whitespace-pre-line' + (item.status === 'removed' ? ' line-through' : '')}>
                            {reply || 'No instant reply is ready yet. This question is answered in the normal way until one is prepared.'}
                          </p>
                        )}
                        {!!item.needs_check?.length && (
                          <p className="ep-row-note">
                            {item.needs_check.join(', ')} is no longer in your approved knowledge, so this reply is not being used. Edit it to use your own wording, or update your knowledge.
                          </p>
                        )}
                        <HitsLine count={hitsOf(item)} />
                      </div>
                      <div className="ep-row-actions">
                        <span className={waiting ? 'ep-badge ep-review' : BADGE[item.status] || BADGE.automatic}>{waiting ? 'Automatic · not ready' : STATUS[item.status] || STATUS.automatic}</span>
                        {!isEditing && (
                          <div className="ep-controls">
                            <Button size="sm" variant="outline" aria-expanded={open} disabled={working} onClick={() => toggleReview(item.question)}>{open ? <EyeOff className="mr-1 h-3.5 w-3.5" /> : <Eye className="mr-1 h-3.5 w-3.5" />}Review</Button>
                            {item.status !== 'removed' && (
                              <Button size="sm" variant="outline" disabled={working} onClick={() => startEdit(item, reply)}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                            )}
                            {item.status === 'removed' ? (
                              <Button size="sm" variant="outline" disabled={working} onClick={() => act('restore', { question: item.question }, 'This question is answered instantly again.')}><Undo2 className="mr-1 h-3.5 w-3.5" />Restore</Button>
                            ) : (
                              <Button size="sm" variant="outline" disabled={working} onClick={() => act('remove', { question: item.question }, 'This reply is disabled. The question is answered in the normal way.')}><Ban className="mr-1 h-3.5 w-3.5" />Disable</Button>
                            )}
                          </div>
                        )}
                      </div>
                      <RowMenu label={'More actions for ' + item.question} items={[
                        canConfirm(item) && { label: 'Mark as reviewed', disabled: working, onSelect: () => act('confirm', { question: item.question }, 'Reply marked as reviewed.') },
                        (item.status === 'edited' || item.status === 'confirmed') && { label: 'Use automatic reply', disabled: working, onSelect: () => act('restore', { question: item.question }, 'This question is answered automatically again.') },
                      ]} />
                      {open && !isEditing && (
                        <div className="ep-row-edit ep-row-review" aria-label={'Review of ' + item.question} role="region">
                          <p className="ep-review-label">Full reply</p>
                          <p className="whitespace-pre-line">{reply || 'No instant reply has been prepared yet.'}</p>
                          <p className="ep-review-label">Source</p>
                          <p>{sourceOf(item, reply)}</p>
                          {(canConfirm(item) || item.status === 'edited' || item.status === 'confirmed') && <div className="flex flex-wrap gap-2 pt-1">
                            {canConfirm(item) && <Button size="sm" variant="outline" disabled={working} onClick={() => act('confirm', { question: item.question }, 'Reply marked as reviewed.')}>Mark as reviewed</Button>}
                            {(item.status === 'edited' || item.status === 'confirmed') && <Button size="sm" variant="ghost" disabled={working} onClick={() => act('restore', { question: item.question }, 'This question is answered automatically again.')}>Use automatic reply</Button>}
                          </div>}
                        </div>
                      )}
                      {isEditing && (
                        <div className="ep-row-edit space-y-2" role="region" aria-label={'Edit instant reply ' + item.question}>
                          <label className="block text-sm font-medium">Question
                            <Input aria-label={'Question for ' + item.question} maxLength={300} value={draftQuestion} onChange={(event) => setDraftQuestion(event.target.value)} />
                          </label>
                          <label className="block text-sm font-medium">Answer
                            <Textarea aria-label={'Your reply to ' + item.question} rows={4} maxLength={1200} value={draft} onChange={(event) => setDraft(event.target.value)} />
                          </label>
                          <label className="block text-sm font-medium">Other ways visitors ask this (optional, one per line)
                            <Textarea aria-label={'Other ways visitors ask ' + item.question} rows={2} value={draftAliases} onChange={(event) => setDraftAliases(event.target.value)} />
                          </label>
                          <p className="text-xs text-muted-foreground">Your changes are live as soon as you save, in chat and voice. Your answer is used exactly as you write it, so check any price or figure in it is right.</p>
                          <div className="flex gap-2">
                            <Button size="sm" disabled={working || draftQuestion.trim().length < 3 || draft.trim().length < 2} onClick={() => save(item.question)}>Save</Button>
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
        <SuggestionsDrawer kind="quick_reply" open={suggestions} call={call} listAction="proposals" onClose={closeSuggestions}
          onCreate={(item) => { setSuggestions(false); setPrefill({ question: item.canonical_intent || item.example_question || '', answer: item.proposed_answer || '', proposalId: item.id || '' }); setTool('add'); }} />
      </div>
      <QuickActions items={[
        { label: 'Add instant reply', detail: 'Write a question and its answer', icon: Plus, onClick: () => setTool('add'), disabled: working },
        { label: 'Import replies', detail: 'Upload a CSV of questions and answers', icon: FileText, onClick: () => setTool('import'), disabled: working },
        { label: 'Suggested quick replies', detail: 'Choose from questions your visitors ask', icon: Sparkles, onClick: openSuggestions, disabled: working },
        { label: 'Show disabled replies', detail: 'Filter to replies you have disabled', icon: Ban, onClick: () => { setFilter('removed'); setActivity('all'); } },
      ]} />
    </>
  );
}
