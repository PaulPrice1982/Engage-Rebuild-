import { useEffect, useState } from 'react';
import { Loader2, MessageSquareHeart } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { CLOSING_EXAMPLE, CLOSING_LIMIT, closingProblem } from '@/lib/closingMessage';

// Engage 6.1.1: the workspace's optional closing message, said once after a visitor completes a request form, a booking
// or a callback, when the Conversation Web step has no closing message of its own. Blank switches it off. Saved through
// manageInstantReplies (closing_get, closing_save) on this workspace only.
export default function ClosingMessageCard({ workspace }) {
  const [saved, setSaved] = useState(null);
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const call = async (action, payload = {}) => (await base44.functions.invoke('manageInstantReplies', { workspaceId: workspace.id, action, ...payload })).data;
  useEffect(() => {
    let active = true;
    if (!workspace?.id) return undefined;
    call('closing_get').then((data) => { if (active) { setSaved(data?.closing?.text || ''); setText(data?.closing?.text || ''); } }).catch(() => { if (active) setSaved(''); });
    return () => { active = false; };
  }, [workspace?.id]);
  const problem = closingProblem(text);
  const save = async (value) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await call('closing_save', { text: value });
      setSaved(data?.closing?.text || ''); setText(data?.closing?.text || ''); setNotice(data?.message || 'Saved.');
      if (!data?.closing?.text) setOpen(false);
    } catch (err) {
      setError(err?.response?.data?.error || 'The closing message could not be saved. Nothing was changed. Please try again.');
    } finally { setBusy(false); }
  };
  const on = !!String(saved || '').trim();
  return (
    <section aria-label="Closing message" className="my-3 rounded-md border p-3 text-sm" data-closing-card="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 font-semibold"><MessageSquareHeart className="h-4 w-4" aria-hidden="true" />Closing message <span className="font-normal text-muted-foreground">(optional)</span></h3>
          <p className="text-xs text-muted-foreground">{saved === null ? 'Loading…' : on ? 'On: ' + saved : 'Off. Nothing extra is said after a visitor sends a form, books or asks for a callback.'}</p>
        </div>
        <Button type="button" variant="outline" size="sm" aria-expanded={open} disabled={saved === null} onClick={() => { setOpen(!open); setError(''); setNotice(''); }}>{open ? 'Close' : on ? 'Edit' : 'Add a closing message'}</Button>
      </div>
      {notice && !open && <p role="status" className="mt-2 text-xs">{notice}</p>}
      {open && (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-muted-foreground">Said once, as its own message, after a visitor completes a request form, a booking or a callback. It is used word for word, typed and spoken. A step in Conversation Web can have its own closing message, which is used instead of this one.</p>
          <label className="block">
            <span className="sr-only">Closing message</span>
            <textarea aria-label="Closing message" className="ep-field w-full rounded border p-2" rows={3} maxLength={CLOSING_LIMIT} value={text} disabled={busy} aria-invalid={!!problem}
              placeholder={'For example: ' + CLOSING_EXAMPLE} onChange={(event) => setText(event.target.value)} />
          </label>
          <p className="text-xs text-muted-foreground">{text.trim().length} of {CLOSING_LIMIT} characters</p>
          {problem && <p role="alert" className="ep-error text-xs">{problem}</p>}
          {error && <p role="alert" className="ep-error text-xs">{error}</p>}
          {notice && <p role="status" className="text-xs">{notice}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" disabled={busy || !!problem || text.trim() === String(saved || '').trim()} onClick={() => save(text)}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}Save closing message</Button>
            {on && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => save('')}>Switch off</Button>}
          </div>
        </div>
      )}
    </section>
  );
}
