import { useEffect, useRef, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

// v0.7 knowledge stream: the two ways a business writes its own instant replies.
//  InstantReplyForm   one question and its answer, saved and live straight away (manageInstantReplies 'add').
//  InstantReplyImport a CSV of questions and answers. The file is read and checked in the background; the preview
//                     shows what saving would do to each row (new, update, unchanged, merged duplicate, needs
//                     knowledge, not valid) and nothing is saved until Save is pressed.
// Both are used on the Instant replies page by customers and by Detent staff viewing the customer's console.
const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const newKey = () => (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
const TERMINAL = ['completed', 'partially_failed', 'failed', 'cancelled'];
export const ROW_LABEL = { new: 'New', update: 'Updates your reply', unchanged: 'Already saved', merged: 'Duplicate merged', needs_knowledge: 'Needs knowledge', invalid: 'Not valid', over_limit: 'Over the limit' };
const SAVABLE = ['new', 'update'];
// First look (08/12): a template in exactly the format the importer reads (server/shared/instant-reply-import.ts),
// checked against the real importer in tests/server/v07-knowledge.test.ts.
// Served from public/ at the site root, like /brand/ (import.meta is not available to the UI test harness).
export const CSV_TEMPLATE = '/templates/instant-replies-template.csv';

// initial: a suggestion's question and its answer from approved knowledge (Create instant reply), to check and save.
// initial.proposalId is that suggestion; the server marks it accepted when the reply is saved, so it does not stay open.
export function InstantReplyForm({ call, onSaved, onCancel, initial = null }) {
  const [question, setQuestion] = useState(() => String(initial?.question || ''));
  const [answer, setAnswer] = useState(() => String(initial?.answer || ''));
  const [aliases, setAliases] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      const data = await call('add', { question: question.trim(), answer: answer.trim(), aliases: aliases.split('\n').map((line) => line.trim()).filter(Boolean), ...(initial?.proposalId ? { proposalId: String(initial.proposalId) } : {}) });
      onSaved?.(data);
    } catch (err) {
      setError(readError(err));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="ep-card space-y-3" aria-label="Add instant reply">
      <div>
        <h3 className="font-semibold">Add instant reply</h3>
        <p className="text-sm text-muted-foreground">Write the question and the answer visitors should get. It is live as soon as you save it, in chat and voice, and used exactly as you write it, so check any price, figure or promise in it is right.</p>
      </div>
      {/* 2026.12.16v0.15.1: a form filled in from a suggestion (or a link that looks like one) says so before it can go live. */}
      {(initial?.question || initial?.answer) && <p role="note" className="ep-notice text-sm">Filled in from a suggestion. Check the wording before saving.</p>}
      <label className="block text-sm font-medium">Question
        <Input aria-label="Question" maxLength={300} value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="For example: Do you offer alterations?" />
      </label>
      <label className="block text-sm font-medium">Answer
        <Textarea aria-label="Answer" rows={4} maxLength={1200} value={answer} onChange={(event) => setAnswer(event.target.value)} />
      </label>
      <label className="block text-sm font-medium">Other ways visitors ask this (optional, one per line)
        <Textarea aria-label="Other ways visitors ask this" rows={2} value={aliases} onChange={(event) => setAliases(event.target.value)} />
      </label>
      {error && <p role="alert" className="ep-error">{error}</p>}
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || question.trim().length < 3 || answer.trim().length < 2} onClick={save}>{busy && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Save reply</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

const toBase64 = async (file) => {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};

export function InstantReplyImport({ call, onSaved, onCancel, pollMs = 1500 }) {
  const [job, setJob] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [skipped, setSkipped] = useState([]);
  const timer = useRef(null);

  // While the file is read in the background, its job is checked every couple of seconds.
  const running = !!job && !TERMINAL.includes(job.status);
  useEffect(() => {
    if (!running) return undefined;
    timer.current = setInterval(() => {
      call('import_status', { jobId: job.id }).then((data) => setJob(data.job)).catch((err) => setError(readError(err)));
    }, pollMs);
    return () => clearInterval(timer.current);
  }, [running, job?.id, call, pollMs]);

  const choose = async (file) => {
    if (!file) return;
    setError('');
    setSkipped([]);
    if (!/\.csv$/i.test(file.name)) { setError('Choose a CSV file (.csv) with a Question column and an Answer column.'); return; }
    if (file.size > 1024 * 1024) { setError('Choose a CSV file smaller than 1 MB.'); return; }
    setBusy('upload');
    try {
      const data = await call('import', { fileName: file.name, contentBase64: await toBase64(file), requestId: newKey() });
      setJob(data.job);
    } catch (err) {
      setError(readError(err));
    } finally {
      setBusy('');
    }
  };

  const result = job?.status === 'completed' ? job.result : null;
  const rows = result?.rows || [];
  const toSave = rows.filter((row) => SAVABLE.includes(row.status) && !skipped.includes(row.line));
  const save = async () => {
    setBusy('save');
    setError('');
    try {
      const data = await call('import_save', { jobId: job.id, skipLines: skipped });
      onSaved?.(data);
    } catch (err) {
      setError(readError(err));
    } finally {
      setBusy('');
    }
  };
  const toggle = (line) => setSkipped((current) => current.includes(line) ? current.filter((n) => n !== line) : [...current, line]);
  const counts = result?.counts || {};

  return (
    <section className="ep-card space-y-3" aria-label="Import instant replies">
      <div>
        <h3 className="font-semibold">Import instant replies</h3>
        <p className="text-sm text-muted-foreground">Upload a CSV file with a Question column and an Answer column. You can add an "Also asked as" column with other wordings separated by |. Duplicate questions are merged, and you see a preview before anything is saved.</p>
        <a className="ep-iflow-csv mt-1" href={CSV_TEMPLATE} download="instant-replies-template.csv"><Download aria-hidden="true" />Download CSV template</a>
      </div>
      {!job && (
        <label className={'inline-flex cursor-pointer items-center rounded-md border px-3 py-1.5 text-sm ' + (busy ? 'pointer-events-none opacity-50' : '')}>
          {busy === 'upload' ? 'Uploading…' : 'Choose CSV file'}
          <input type="file" accept=".csv,text/csv" className="sr-only" aria-label="Choose CSV file" disabled={!!busy} onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ''; }} />
        </label>
      )}
      {running && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Reading and checking your file…</p>}
      {job && ['failed', 'cancelled'].includes(job.status) && <p role="alert" className="ep-error">{job.error || 'The file could not be read. Nothing was changed.'}</p>}
      {result && (
        <>
          <p role="status" className="text-sm">
            {result.file_name}: {counts.rows || 0} rows. {counts.new || 0} new, {counts.update || 0} updating a reply you have, {counts.merged || 0} duplicates merged, {counts.unchanged || 0} already saved, {(counts.needs_knowledge || 0) + (counts.invalid || 0) + (counts.over_limit || 0)} cannot be saved.
          </p>
          <ul aria-label="Import preview" className="ep-rows">
            {rows.map((row) => {
              const savable = SAVABLE.includes(row.status);
              return (
                <li key={row.line} className="ep-row" data-status={row.status}>
                  {savable ? <input type="checkbox" className="ep-check" aria-label={'Save row ' + row.line} checked={!skipped.includes(row.line)} onChange={() => toggle(row.line)} /> : <span aria-hidden="true" />}
                  <div className="ep-row-copy">
                    <strong>Row {row.line}: {row.question || 'No question'}</strong>
                    <p className="whitespace-pre-line">{row.answer || 'No answer'}</p>
                    {!!row.aliases?.length && <p className="text-xs text-muted-foreground">Also asked as: {row.aliases.join(' · ')}</p>}
                    {row.message && <p className={savable || row.status === 'merged' || row.status === 'unchanged' ? 'text-xs text-muted-foreground' : 'ep-row-note'}>{row.message}</p>}
                  </div>
                  <div className="ep-row-actions"><span className={savable ? 'ep-badge ep-live' : row.status === 'merged' || row.status === 'unchanged' ? 'ep-badge' : 'ep-badge ep-disabled'}>{ROW_LABEL[row.status] || row.status}</span></div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      {error && <p role="alert" className="ep-error">{error}</p>}
      <div className="flex flex-wrap gap-2">
        {result && <Button size="sm" disabled={!!busy || !toSave.length || !!result.saved_at} onClick={save}>{busy === 'save' && <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />}Save {toSave.length} {toSave.length === 1 ? 'reply' : 'replies'}</Button>}
        {job && TERMINAL.includes(job.status) && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setJob(null); setSkipped([]); setError(''); }}>Choose another file</Button>}
        <Button size="sm" variant="ghost" disabled={busy === 'save'} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}
