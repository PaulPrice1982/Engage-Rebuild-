import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Pencil, Search, Sparkles, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { formatDate } from '@/lib/format';
import { useRangeSelection } from '@/hooks/useRangeSelection';

// Spec v3.1 QQ-01 to QQ-05 and FLOW-01 to FLOW-04: the Suggested quick replies and Suggested flows panel. Both come
// from one analysis of real visitor conversations, which runs in the background.
// UI prototype (07/12/2026): by default the panel is docked beside the list. The parent page places it as the second
// column of an `.ep-screen.ep-has-panel` grid, so the list narrows and nothing is dimmed. `docked={false}` keeps the
// older full-height overlay for any caller that still wants it.
// v0.7 knowledge stream: kind="knowledge" is the Knowledge page's Find suggestions panel. It lists the same analysis's
// questions that approved knowledge does not answer yet (quick replies that need an answer), from live conversations
// and from uploaded transcripts and spreadsheets. Supply answer adds the fact to knowledge as a draft to approve; there
// is nothing to accept here.
// Search, filter, sort and paging happen on the server, so counts are accurate however many suggestions there are.
// Nothing is shown as accepted or added to the draft until the server has saved it; each item reports its own result
// and items that could not be used stay selected.
const STATUS_LABEL = { ready: 'Ready', needs_answer: 'Needs an answer', accepted: 'Accepted', drafted: 'In your draft', dismissed: 'Dismissed', superseded: 'Replaced' };
const FILTERS = { quick_reply: ['open', 'ready', 'needs_answer', 'accepted', 'snoozed', 'dismissed', 'all'], flow: ['open', 'ready', 'drafted', 'snoozed', 'dismissed', 'all'], knowledge: ['needs_answer', 'snoozed', 'dismissed', 'all'] };
const FILTER_LABEL = { open: 'Open', all: 'All', snoozed: 'Snoozed', ...STATUS_LABEL };
// 2026.12.16 gaps: each suggestion says what the gap is, how often it happened, an example visitor question and the
// recommended fix, with Create to open the right editor already filled in: Supply answer here for new knowledge,
// the Add instant reply form for a new instant reply, and the Conversation Web's Add a conversation form (trigger and
// preferred response filled in) for a new conversation flow. Snooze hides a suggestion for a week; it comes back by
// itself, or at once with Wake.
const GAP_LABEL = { no_match: 'No good match', fallback: 'Fell back to a general answer', weak: 'Answered only weakly', repeated: 'Asked repeatedly' };
const FIX_LABEL = { instant_reply: 'New instant reply', knowledge: 'New knowledge', flow: 'New conversation flow' };
const CREATE_LABEL = { instant_reply: 'Create instant reply', knowledge: 'Create knowledge', flow: 'Create conversation flow' };
// Where Create goes when the right editor is on another page: the same console URL with the section changed and the
// suggestion's wording passed along (read once by that page, then removed from the address).
export function gapCreateHref(item, href) {
  try {
    const url = new URL(href ?? globalThis.location.href);
    const fix = item?.recommended_fix === 'flow' ? 'flow' : 'instant_reply';
    url.searchParams.set('section', fix === 'flow' ? 'flows' : 'instant');
    url.searchParams.set('gap_fix', fix);
    // gap_id: the suggestion, so saving the reply from the Add instant reply form marks it accepted.
    if (item?.id) url.searchParams.set('gap_id', String(item.id).slice(0, 80)); else url.searchParams.delete('gap_id');
    url.searchParams.set('gap_name', String(item?.title || item?.canonical_intent || '').slice(0, 80));
    url.searchParams.set('gap_q', String(item?.example_question || item?.canonical_intent || '').slice(0, 300));
    if (item?.proposed_answer) url.searchParams.set('gap_a', String(item.proposed_answer).slice(0, 800)); else url.searchParams.delete('gap_a');
    return url.pathname + url.search;
  } catch { return ''; }
}
const SORTS = { rank: 'Most useful first', conversations: 'Most conversations', unanswered: 'Most unanswered', recent: 'Most recent', title: 'A to Z' };
const STAGE = { queued: 'Waiting to start', collecting: 'Finding conversations', 'reading conversations': 'Reading conversations', 'reading uploaded conversations': 'Reading uploaded conversations', 'saving suggestions': 'Saving suggestions' };
const AMBER = 'bg-[#f4a23b] text-[#0e1b2a] hover:bg-[#e8952c]';
const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
// "Missing: How much is it?" must not gain a second full stop.
const sentence = (text) => { const t = String(text || '').trim(); return /[.?!]$/.test(t) ? t : t + '.'; };
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
// First-look review (08/12/2026): an empty Suggested flows panel says why. A flow is suggested from questions asked in
// a row in at least two conversations, and never for questions your draft or live Conversation Web already covers, so
// conversations already turned into journeys by an upload do not come back here as suggestions.
const EMPTY_FLOWS = 'No suggested flows yet. Press Analyse conversations to read your visitors’ conversations and the ones you uploaded. A flow is suggested when visitors ask the same questions in the same order in at least two conversations, and only for questions your Conversation Web does not cover yet.';

export default function SuggestionsDrawer({ kind, open, onClose, call, listAction, draftRevision = null, onPreview = null, onDrafted = null, docked = true, onCreate = null }) {
  const flow = kind === 'flow';
  const gaps = kind === 'knowledge';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState(kind === 'knowledge' ? 'needs_answer' : 'open');
  const [sort, setSort] = useState('rank');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState([]);
  const [results, setResults] = useState({});
  const [supplying, setSupplying] = useState('');
  const [answer, setAnswer] = useState('');
  const [editing, setEditing] = useState('');
  const [edited, setEdited] = useState('');
  const [detail, setDetail] = useState({});
  const acceptKey = useRef('');
  // Build five: Shift-click ticks a range of the suggestions on this page. Each load (a new search, filter, sort or
  // page, or a refresh) forgets the anchor and drops ticked suggestions that are no longer listed.
  const range = useRangeSelection({ selected, setSelected, resetKey: data });
  const panel = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  const load = useCallback(async () => {
    const next = await call(listAction, { q: search, status, sort, page, pageSize: 20 });
    setData(next);
    return next;
  }, [call, listAction, search, status, sort, page]);

  useEffect(() => {
    if (!open) return undefined;
    let stop = false;
    load().catch((err) => !stop && setError(readError(err)));
    return () => { stop = true; };
  }, [open, load]);

  // Focus moves to the panel when it opens and back to whatever opened it when it closes. Escape closes it, unless a
  // menu inside the page has already used the key.
  useEffect(() => {
    if (!open) return undefined;
    const opener = /** @type {HTMLElement | null} */ (typeof document !== 'undefined' ? document.activeElement : null);
    panel.current?.focus?.();
    const onKey = (event) => { if (event.key === 'Escape' && !event.defaultPrevented) closeRef.current?.(); };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (opener && opener.isConnected !== false) opener.focus?.();
    };
  }, [open]);

  // While the analysis runs, check its progress every few seconds; the list reloads once it has finished.
  const running = !!data?.job && ['queued', 'processing', 'cancel_requested'].includes(data.job.status);
  useEffect(() => {
    if (!open || !running) return undefined;
    const timer = setInterval(() => { load().catch(() => {}); }, 3000);
    return () => clearInterval(timer);
  }, [open, running, load]);

  if (!open) return null;

  const items = data?.items || [];
  const counts = data?.counts || {};
  const selectable = (item) => !gaps && item.status === 'ready';
  const selectableIds = items.filter(selectable).map((item) => item.id);
  const run = async (label, work) => {
    setBusy(label); setError(''); setNotice('');
    try { return await work(); } catch (err) { setError(readError(err)); return null; } finally { setBusy(''); }
  };

  const analyse = () => run('generate', async () => {
    const out = await call('generate', { requestId: newKey() });
    setNotice(out.message || (out.duplicate ? 'An analysis is already running.' : 'Analysing your conversations in the background.'));
    await load();
  });

  const applySelected = () => run('apply', async () => {
    range.clearAnchor();
    const ids = selected.slice();
    // One key per attempt: pressing again after a network error returns the first result rather than repeating it.
    if (!acceptKey.current) acceptKey.current = newKey();
    const out = flow
      ? await call('apply_proposals', { ids, expectedRevision: draftRevision })
      : await call('accept', { ids, revisions: Object.fromEntries(items.filter((i) => ids.includes(i.id)).map((i) => [i.id, i.revision])), idempotencyKey: acceptKey.current });
    acceptKey.current = '';
    const byId = Object.fromEntries((out.results || []).map((r) => [r.id, r]));
    setResults(byId);
    const ok = (out.results || []).filter((r) => r.outcome === (flow ? 'drafted' : 'accepted')).map((r) => r.id);
    setSelected(ids.filter((id) => !ok.includes(id)));
    const failed = ids.length - ok.length;
    setNotice((flow ? ok.length + ' added to your draft.' : ok.length + ' accepted.') + (failed ? ' ' + failed + ' could not be used; they are still selected with the reason shown.' : ''));
    if (flow && ok.length) onDrafted?.(out);
    await load();
  });

  const change = (item, action, extra = {}) => run(action + item.id, async () => {
    const out = await call(action, { id: item.id, expectedRevision: item.revision, ...extra });
    setNotice(out.message || (action.startsWith('dismiss') ? 'Dismissed.' : action.startsWith('restore') ? 'Restored.' : action.startsWith('snooze') ? 'Snoozed.' : 'Saved.'));
    setSupplying(''); setAnswer(''); setEditing(''); setEdited('');
    await load();
  });

  const preview = (item, action) => run(action + item.id, async () => {
    const out = await call(action, { proposalId: item.id });
    setDetail((current) => ({ ...current, [item.id]: { ...(current[item.id] || {}), [action]: out } }));
    return out;
  });

  const openFlow = async (item) => { const out = await preview(item, 'preview_proposal'); if (out?.valid) onPreview?.(out.graph, item.id, out); };
  // Create: the editor that fills this gap, already filled in.
  const create = (item) => {
    const fix = item.recommended_fix;
    if (fix === 'knowledge' || (fix !== 'flow' && item.status === 'needs_answer')) { setSupplying(item.id); setAnswer(item.proposed_answer || ''); return; }
    if (item.type === 'flow' && flow) { void openFlow(item); return; }
    // onCreate: the Instant replies page opens its own Add instant reply form; anything else goes to its page.
    if (onCreate && fix === 'instant_reply') { onCreate(item); return; }
    const href = gapCreateHref(item);
    if (href) globalThis.location?.assign?.(href);
  };
  const snoozedNow = (item) => !!item.snoozed_until;
  const title = flow ? 'Suggested flows' : gaps ? 'Knowledge suggestions' : 'Suggested quick replies';
  const last = data?.lastRun;
  // An open quick reply whose answer is backed by approved knowledge can have its wording changed before it is added.
  const canEditAnswer = (item) => !flow && ['ready', 'needs_answer'].includes(item.status) && !!item.proposed_answer && !!item.knowledge_refs?.length;
  const addLabel = (flow ? 'Approve into draft' : 'Add selected') + ' (' + selected.length + ')';

  const body = (
    <>
      <header className="ep-suggest-head">
        <div className="min-w-0">
          <h2><Sparkles aria-hidden="true" className="ep-suggest-icon" />{title}</h2>
          <p className="ep-panel-intro">Review the proposed items before adding them.</p>
          <p className="ep-suggest-meta">
            {flow ? 'Common paths visitors take. Nothing goes live until you publish.'
              : gaps ? 'Questions from your conversations and uploaded transcripts and spreadsheets that your approved knowledge does not answer yet. Supply an answer to add it to your knowledge as a draft.'
              : 'Questions your visitors keep asking, with answers taken word for word from your approved knowledge.'}
            {last?.finished_at ? ' Last analysed ' + formatDate(last.finished_at) + (last.result?.conversations !== undefined ? ' from ' + last.result.conversations + ' conversations.' : '.') : ' Not analysed yet.'}
          </p>
        </div>
        <button type="button" aria-label={'Close ' + title} className="ep-panel-close-btn" onClick={onClose}><X aria-hidden="true" /></button>
      </header>

      <div className="ep-suggest-tools">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" disabled={!!busy || running} onClick={analyse}>{running ? 'Analysing…' : 'Analyse conversations'}</Button>
          {running && <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />{STAGE[data.job.stage] || 'Working'} · {data.job.progress?.percent ?? 0}%</span>}
        </div>
        <form className="ep-suggest-filters" onSubmit={(e) => { e.preventDefault(); setPage(1); setSearch(query.trim()); }}>
          <label className="ep-search"><span className="sr-only">Search suggestions</span><Search aria-hidden="true" />
            <input className="ep-field" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search suggestions…" />
          </label>
          <label><span className="sr-only">Status</span>
            <select className="ep-field" value={status} onChange={(e) => { setPage(1); setStatus(e.target.value); }}>
              {FILTERS[kind].map((key) => <option key={key} value={key}>{FILTER_LABEL[key]} ({counts[key] ?? counts.total ?? 0})</option>)}
            </select>
          </label>
          <label><span className="sr-only">Sort</span>
            <select className="ep-field" value={sort} onChange={(e) => setSort(e.target.value)}>
              {Object.entries(SORTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        </form>
        {notice && <p role="status" className="ep-notice">{notice}</p>}
        {error && <p role="alert" className="ep-error">{error}</p>}
        <span className={selected.length ? 'ep-count' : 'sr-only'} role="status" data-selected-count="">{range.countText(selected.length)}</span>
        {!!selected.length && <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setSelected([])}>Clear selection</Button>
        </div>}
      </div>

      <div className="ep-suggest-body">
        {!data ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading suggestions…</p>
          : !items.length ? <p className="ep-empty">{counts.total ? 'No suggestions match.' : flow ? EMPTY_FLOWS : 'No suggestions yet. Press Analyse conversations once your assistant has had some real conversations, or upload example conversations in Upload and go.'}</p>
            : <ul aria-label={title} className="ep-suggest-list">
              {items.map((item) => {
                const result = results[item.id];
                const d = detail[item.id] || {};
                const chosen = selected.includes(item.id);
                const conversations = Number(item.distinct_count) || 0;
                return (
                  <li key={item.id} className="ep-suggestion" data-status={item.status} data-selected={chosen}>
                    <div className="flex items-start gap-3">
                      <input type="checkbox" className="ep-check mt-0.5" aria-label={'Select ' + item.title} disabled={!selectable(item)} checked={chosen} {...range.input(item.id, selectableIds)} />
                      <div className="min-w-0 flex-1 space-y-1 text-sm">
                        <div className="flex flex-wrap items-center gap-2"><strong className="break-words">{item.title}</strong><span className="ep-badge">{STATUS_LABEL[item.status] || item.status}</span></div>
                        <p className="text-xs text-muted-foreground">Asked in {item.distinct_count} of {item.sample_count} conversations{item.imported_count ? ' (' + item.imported_count + ' uploaded)' : ''}{item.unanswered_count ? ', unanswered ' + item.unanswered_count + ' times' : ''}{item.date_range?.from ? ' · ' + formatDate(item.date_range.from) + ' to ' + formatDate(item.date_range.to) : ''}</p>
                        {item.renewal_reason && <p className="text-xs">{item.renewal_reason}</p>}
                        {item.gap_kind && <div className="ep-gap space-y-0.5 text-xs" data-gap={item.gap_kind} data-fix={item.recommended_fix || ''}>
                          <p><span className="font-semibold">Gap: {GAP_LABEL[item.gap_kind] || item.gap_kind}.</span> Asked {plural(Number(item.asked_count) || conversations, 'time')}{item.gap_count ? ', not properly answered ' + plural(Number(item.gap_count), 'time') : ''}.</p>
                          {item.example_question && <p>Example visitor question: “{item.example_question}”</p>}
                          {item.recommended_fix && <p>Recommended fix: {FIX_LABEL[item.recommended_fix] || item.recommended_fix}</p>}
                        </div>}
                        {snoozedNow(item) && <p className="text-xs">Snoozed until {formatDate(item.snoozed_until)}.</p>}

                        {!flow && (item.proposed_answer || editing === item.id) && <div className="ep-proposed">
                          <div className="flex items-start justify-between gap-2">
                            <small>Proposed answer</small>
                            {canEditAnswer(item) && editing !== item.id && <button type="button" className="ep-icon-btn" aria-label={'Edit the proposed answer to ' + item.title} disabled={!!busy} onClick={() => { setEditing(item.id); setEdited(item.proposed_answer || ''); }}><Pencil aria-hidden="true" /></button>}
                          </div>
                          {editing === item.id ? <div className="space-y-2">
                            <Textarea aria-label={'Proposed answer to ' + item.title} rows={4} value={edited} onChange={(e) => setEdited(e.target.value)} />
                            <p className="text-xs text-muted-foreground">Every price, figure or claim must already be in your approved knowledge.</p>
                            <div className="flex gap-2"><Button size="sm" disabled={!!busy || edited.trim().length < 2} onClick={() => change(item, 'proposal_edit', { answer: edited.trim() })}>Save answer</Button><Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setEditing('')}>Cancel</Button></div>
                          </div> : <p className="whitespace-pre-line">{item.proposed_answer}</p>}
                          {item.knowledge_refs?.[0] && <p className="mt-1 text-xs text-muted-foreground">From your approved knowledge{item.knowledge_refs[0].title ? ': ' + item.knowledge_refs[0].title : ''}</p>}
                        </div>}
                        {flow && <div className="ep-proposed"><small>Proposed flow</small><ol className="list-decimal pl-5">{(item.graph_patch?.items || []).map((step) => <li key={step.id}>{step.label}</li>)}</ol></div>}

                        {!!item.aliases?.length && <p className="text-xs text-muted-foreground">Also asked as: {item.aliases.slice(0, 5).join(' · ')}</p>}
                        {item.missing_facts?.map((fact, i) => <p key={i} className="ep-row-note">Missing: {sentence(fact.question)} {fact.reason}</p>)}
                        {item.ambiguities?.map((text, i) => <p key={i} className="ep-row-note">{text}</p>)}
                        {result && <p role="status" className={result.outcome === 'accepted' || result.outcome === 'drafted' ? 'ep-notice' : 'ep-error'}>{result.message}{result.errors?.length ? ' ' + result.errors.join(' ') : ''}</p>}
                        {d.preview_proposal && <p className="text-xs">{d.preview_proposal.valid ? 'Adds ' + d.preview_proposal.added.nodes.length + ' steps and ' + d.preview_proposal.added.edges.length + ' connections to your draft.' : 'Would not be valid: ' + d.preview_proposal.errors.join(' ')}</p>}
                        {d.simulate && <p className="text-xs">Simulated visitor reached {d.simulate.reached} of {d.simulate.expected} steps. Nothing was saved.</p>}
                        {supplying === item.id && <div className="space-y-2">
                          <Textarea aria-label={'Your answer to ' + item.title} rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="The answer visitors should receive" />
                          <p className="text-xs text-muted-foreground">This is added to your knowledge as a draft. Once you approve it on the Knowledge page, this suggestion can be accepted.</p>
                          <div className="flex gap-2"><Button size="sm" disabled={!!busy || answer.trim().length < 2} onClick={() => change(item, 'supply', { answer })}>Add to knowledge</Button><Button size="sm" variant="ghost" onClick={() => setSupplying('')}>Cancel</Button></div>
                        </div>}
                        <div className="flex flex-wrap gap-2 pt-1">
                          {item.recommended_fix && ['ready', 'needs_answer'].includes(item.status) && !snoozedNow(item) && supplying !== item.id && <Button size="sm" className={AMBER} disabled={!!busy} onClick={() => create(item)}>{CREATE_LABEL[item.recommended_fix] || 'Create'}</Button>}
                          {!flow && item.status === 'needs_answer' && supplying !== item.id && item.recommended_fix !== 'knowledge' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setSupplying(item.id); setAnswer(item.proposed_answer || ''); }}>Supply answer</Button>}
                          {flow && item.status === 'ready' && <>
                            {!item.recommended_fix && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => openFlow(item)}>Open in editor</Button>}
                            <Button size="sm" variant="outline" disabled={!!busy} onClick={() => preview(item, 'simulate')}>Simulate</Button>
                          </>}
                          {['ready', 'needs_answer'].includes(item.status) && !snoozedNow(item) && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => change(item, 'snooze_proposal', { days: 7 })}>Snooze for a week</Button>}
                          {snoozedNow(item) && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => change(item, 'unsnooze_proposal')}>Wake</Button>}
                          {['ready', 'needs_answer'].includes(item.status) && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => change(item, flow ? 'dismiss_proposal' : 'dismiss')}>Dismiss</Button>}
                          {item.status === 'dismissed' && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => change(item, 'restore_proposal')}>Restore</Button>}
                        </div>
                        <details className="ep-source">
                          <summary>Source: {plural(conversations, 'recent conversation')}</summary>
                          <div className="ep-source-body">
                            {item.date_range?.from && <p>Seen between {formatDate(item.date_range.from)} and {formatDate(item.date_range.to)}.</p>}
                            {item.excerpts?.length ? <><p className="font-semibold">What visitors said</p><ul className="list-disc pl-5">{item.excerpts.map((x, i) => <li key={i}>{x}</li>)}</ul></>
                              : <p>No visitor wording was kept for this suggestion.</p>}
                          </div>
                        </details>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>}

        {data && data.pages > 1 && <nav aria-label="Suggestion pages" className="ep-suggest-pages">
          <Button size="sm" variant="outline" disabled={page <= 1 || !!busy} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {data.page} of {data.pages} · {data.matching} suggestions</span>
          <Button size="sm" variant="outline" disabled={page >= data.pages || !!busy} onClick={() => setPage(page + 1)}>Next</Button>
        </nav>}
      </div>

      <footer className="ep-suggest-foot">
        <Button size="sm" variant="outline" onClick={onClose}>{gaps ? 'Close' : 'Cancel'}</Button>
        {!gaps && <Button size="sm" className={AMBER} disabled={!selected.length || !!busy || (flow && !Number.isInteger(draftRevision))} onClick={applySelected}>
          {busy === 'apply' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}{addLabel}
        </Button>}
      </footer>
    </>
  );

  if (docked) {
    return (
      <aside ref={panel} tabIndex={-1} role="dialog" aria-modal="false" aria-label={title} className="ep-side-panel ep-suggest">
        {body}
      </aside>
    );
  }
  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/30" onClick={onClose}>
      <aside ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title} className="ep-suggest ep-suggest-overlay flex h-full w-full max-w-2xl flex-col overflow-hidden bg-background shadow-xl" onClick={(e) => e.stopPropagation()}>
        {body}
      </aside>
    </div>
  );
}
