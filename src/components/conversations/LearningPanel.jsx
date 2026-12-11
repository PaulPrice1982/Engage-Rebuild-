import { useCallback, useEffect, useState } from 'react';
import { Lightbulb, Loader2, Pencil, Sparkles, Undo2, X } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {useRegionalFormat} from '@/lib/RegionalContext';
import SectorInsights from '@/components/conversations/SectorInsights';
import { useRangeSelection } from '@/hooks/useRangeSelection';

const ORIGIN = { client_learning: 'From your conversations', sector_learning: 'Shared sector guidance' };
// The same limits the server applies when it saves a suggestion.
const TITLE_LIMIT = 90;
const GUIDANCE_LIMIT = 600;

// asPanel shows this as the Knowledge side panel (Engage v1.3); onClose closes that panel.
export default function LearningPanel({ workspace, asPanel = false, onClose = undefined }) {
 const {formatDateTime}=useRegionalFormat();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Wording the business has changed, keyed by suggestion or guidance ID. Untouched items show the drafted wording.
  const [edits, setEdits] = useState({});
  const [editingGuidance, setEditingGuidance] = useState('');
  // Suggestions ticked for Adopt selected. Separate from the knowledge source selection.
  const [chosen, setChosen] = useState([]);
  // Build five: Shift-click ticks a range of the suggestions shown.
  const range = useRangeSelection({ selected: chosen, setSelected: setChosen });
  const wording = (item) => edits[item.id] || { title: item.title || '', guidance: item.guidance || '' };
  const change = (item, field, value) => setEdits((current) => ({ ...current, [item.id]: { ...(current[item.id] || { title: item.title || '', guidance: item.guidance || '' }), [field]: value } }));

  const load = useCallback(async () => {
    const response = await base44.functions.invoke('manageLearning', { workspaceId: workspace.id, action: 'list' });
    const data = response?.data ?? response;
    if (data.error) throw new Error(data.error);
    setState(data);
  }, [workspace.id]);

  useEffect(() => {
    setState(null);
    setError('');
    setNotice('');
    setEdits({});
    setEditingGuidance('');
    setChosen([]);
    load().catch(() => setError('Improvements could not be loaded. Refresh to retry.'));
  }, [load]);

  const run = async (action, payload, message) => {
    setBusy(action);
    setError('');
    setNotice('');
    try {
      const response = await base44.functions.invoke('manageLearning', { workspaceId: workspace.id, action, ...payload });
      const data = response?.data ?? response;
      if (data.error) throw new Error(data.error);
      await load();
      setNotice(typeof message === 'function' ? message(data) : message);
      return true;
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'That could not be completed. Please try again.');
      return false;
    } finally {
      setBusy('');
    }
  };

  if (error && !state) return <p role="alert" className="py-10 text-sm text-destructive">{error}</p>;
  if (!state) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading improvements…
      </div>
    );
  }

  const suggested = state.insights.filter((item) => item.status === 'suggested');
  const dismissed = state.insights.filter((item) => item.status === 'dismissed');
  const adopted = state.guidance.filter((item) => item.status === 'adopted');
  const retired = state.guidance.filter((item) => item.status !== 'adopted');
  const ticked = suggested.filter((item) => chosen.includes(item.id) && wording(item).title.trim() && wording(item).guidance.trim());
  const adoptSelected = async () => {
    if (!ticked.length) return;
    setBusy('adopt_selected');
    setError('');
    setNotice('');
    let done = 0;
    try {
      for (const item of ticked) {
        const response = await base44.functions.invoke('manageLearning', { workspaceId: workspace.id, action: 'adopt', insightId: item.id, title: wording(item).title, guidance: wording(item).guidance });
        const data = response?.data ?? response;
        if (data.error) throw new Error(data.error);
        done++;
      }
      setChosen([]);
      setNotice(`${done} improvement${done === 1 ? '' : 's'} adopted. ${done === 1 ? 'It now guides' : 'They now guide'} your assistant.`);
    } catch (err) {
      setError((done ? `${done} adopted before an error. ` : '') + (err?.response?.data?.error || err?.message || 'That could not be completed. Please try again.'));
    } finally {
      await load().catch(() => {});
      setBusy('');
    }
  };

  return (
    <section aria-label="Suggested improvements" className={asPanel ? 'ep-side-panel' : 'mt-10 border-t border-border pt-8'}>
      {asPanel && onClose && <button type="button" className="ep-menu-trigger ep-panel-close" aria-label="Close suggested improvements" onClick={onClose}>×</button>}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-heading text-lg font-semibold tracking-tight">Suggested improvements</h2>
          <p className={asPanel ? 'ep-panel-intro' : 'mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground'}>
            Review suggestions drawn from recent conversations and your approved knowledge. Change the wording if you like; they only take effect when you adopt them.
          </p>
        </div>
        <Button disabled={!!busy} onClick={() => run('analyse', {}, (data) => `Reviewed ${data.scanned?.conversations ?? 0} conversations with ${data.scanned?.unanswered ?? 0} unanswered questions, and ${data.scanned?.knowledge ?? 0} approved knowledge sources.` + (data.insights?.length ? '' : ' No new suggestions this time: the ideas found are already in your list.'))}>
          {busy === 'analyse' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
          Find suggestions
        </Button>
      </div>

      {notice && <p role="status" className="mt-4 rounded-sm border border-border bg-muted/50 p-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-heading text-sm font-medium">To review</h3>
        {!!suggested.length && <Button size="sm" variant="outline" disabled={!!busy || !ticked.length} onClick={adoptSelected}>{busy === 'adopt_selected' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Adopt selected ({ticked.length})</Button>}
        <span className="sr-only" aria-live="polite" data-range-announcer="">{range.announcement}</span>
      </div>
      {!suggested.length ? (
        <p className="mt-3 rounded-sm border border-dashed border-border p-4 text-sm text-muted-foreground">
          Nothing to review yet. Press Find suggestions once you have approved some knowledge or your visitors have had a few conversations.
        </p>
      ) : (
        <ul className="mt-3">
          {suggested.map((item) => (
            <li key={item.id} className="ep-suggestion" data-selected={chosen.includes(item.id)}>
              <div className="flex flex-wrap items-start gap-3">
                <input type="checkbox" className="ep-check mt-2.5" aria-label={'Choose suggestion ' + (wording(item).title || 'without a title')} checked={chosen.includes(item.id)} {...range.input(item.id, suggested.map((entry) => entry.id))} />
                {!asPanel && <Lightbulb className="mt-2.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.6} />}
                <div className="min-w-0 flex-1">
                  <Input aria-label="Suggestion title" maxLength={TITLE_LIMIT} value={wording(item).title} onChange={(event) => change(item, 'title', event.target.value)} />
                  <Textarea aria-label="Suggestion guidance" className="ep-proposed" rows={asPanel ? 5 : 3} maxLength={GUIDANCE_LIMIT} value={wording(item).guidance} onChange={(event) => change(item, 'guidance', event.target.value)} />
                  {!!item.knowledge_titles?.length && <p className="mt-2 text-xs text-muted-foreground">Points your assistant to: {item.knowledge_titles.join(', ')}</p>}
                  {item.rationale && <p className="mt-2 text-xs text-muted-foreground">{item.rationale}</p>}
                  {!!item.evidence?.length && (
                    <div className="mt-3 rounded-sm bg-muted/60 p-3">
                      <p className="font-heading text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Private evidence · only you can see this</p>
                      <ul className="mt-1.5 space-y-1 text-xs italic text-muted-foreground">
                        {item.evidence.map((quote, index) => <li key={index}>“{quote}”</li>)}
                      </ul>
                    </div>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">
                    Analysed {item.conversations_scanned || 0} conversations · {item.unanswered_count || 0} unanswered questions
                    {item.generated_at ? ` · ${formatDateTime(item.generated_at)}` : ''}
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" disabled={!!busy || !wording(item).title.trim() || !wording(item).guidance.trim()} onClick={() => run('adopt', { insightId: item.id, title: wording(item).title, guidance: wording(item).guidance }, 'Improvement adopted. It now guides your assistant.')}>Adopt</Button>
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run('dismiss', { insightId: item.id }, 'Suggestion dismissed.')}><X className="mr-1.5 h-4 w-4" />Dismiss</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!!dismissed.length && <p className="mt-3 text-xs text-muted-foreground">{dismissed.length} dismissed suggestion{dismissed.length === 1 ? '' : 's'} kept out of your agent.</p>}

      <h3 className="mt-8 font-heading text-sm font-medium">Adopted guidance</h3>
      {!adopted.length ? (
        <p className="mt-3 text-sm text-muted-foreground">Nothing adopted yet. Adopted improvements shape how your assistant handles enquiries.</p>
      ) : (
        <ul className="mt-3 divide-y divide-border border-y border-border">
          {adopted.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-4 py-4">
              {editingGuidance === item.id ? (
                <div className="min-w-0 flex-1 space-y-2">
                  <Input aria-label="Guidance title" maxLength={TITLE_LIMIT} value={wording(item).title} onChange={(event) => change(item, 'title', event.target.value)} />
                  <Textarea aria-label="Guidance wording" rows={3} maxLength={GUIDANCE_LIMIT} value={wording(item).guidance} onChange={(event) => change(item, 'guidance', event.target.value)} />
                  <div className="flex gap-2">
                    <Button size="sm" disabled={!!busy || !wording(item).title.trim() || !wording(item).guidance.trim()} onClick={async () => { if (await run('edit_guidance', { guidanceId: item.id, title: wording(item).title, guidance: wording(item).guidance }, 'Guidance saved. Your assistant now uses the new wording.')) setEditingGuidance(''); }}>Save</Button>
                    <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => { setEditingGuidance(''); setEdits((current) => { const next = { ...current }; delete next[item.id]; return next; }); }}>Cancel</Button>
                  </div>
                </div>
              ) : (
                <div className="min-w-0 flex-1">
                  {item.title && <p className="text-sm font-medium">{item.title}</p>}
                  <p className="text-sm">{item.guidance}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {ORIGIN[item.origin] || 'Adopted'}{item.adopted_by ? ` · adopted by ${item.adopted_by}` : ''}{item.edited_by ? ` · edited by ${item.edited_by}` : ''}
                  </p>
                </div>
              )}
              {editingGuidance !== item.id && item.origin !== 'sector_learning' && (
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setEditingGuidance(item.id)}><Pencil className="mr-1.5 h-4 w-4" />Edit</Button>
              )}
              <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('retire', { guidanceId: item.id }, 'Guidance retired and no longer used.')}>Retire</Button>
            </li>
          ))}
        </ul>
      )}

      {!!retired.length && (
        <>
          <h3 className="mt-8 font-heading text-sm font-medium">Retired</h3>
          <ul className="mt-3 divide-y divide-border border-y border-border">
            {retired.map((item) => (
              <li key={item.id} className="flex flex-wrap items-start gap-4 py-4">
                <p className="min-w-0 flex-1 text-sm text-muted-foreground">{item.guidance}</p>
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run('restore', { guidanceId: item.id }, 'Guidance restored.')}><Undo2 className="mr-1.5 h-4 w-4" />Restore</Button>
              </li>
            ))}
          </ul>
        </>
      )}

      <SectorInsights
        state={state}
        busy={busy}
        onAdopt={(id) => run('adopt_sector', { insightId: id }, 'Shared sector improvement adopted.')}
      />
    </section>
  );
}