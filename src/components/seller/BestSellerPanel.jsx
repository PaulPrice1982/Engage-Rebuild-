import { useCallback, useEffect, useState } from 'react';
import { Loader2, Pencil, Power, Trash2, Upload } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { fileToBase64, waitForJob } from '@/lib/conversationWebView';

// v0.7 "Your best seller". The business uploads conversations, emails or a spreadsheet of replies from their best
// salesperson; a background job learns HOW that person sells (tone, greeting, question order, objection handling,
// moving to a booking) and never WHAT they say is true. The business reviews every trait, edits or removes it, compares
// Before and After replies and publishes. Detent staff see the same page; their changes go to the staff audit log.
// Every action calls manageSellerProfile.
const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const pad = (n) => String(n).padStart(2, '0');
export function ukDate(value) {
  const date = new Date(value || '');
  if (Number.isNaN(date.getTime())) return '';
  return pad(date.getDate()) + '/' + pad(date.getMonth() + 1) + '/' + date.getFullYear();
}
const score = (value) => (value === null || value === undefined ? 'Not measured' : value + '%');
const ms = (value) => (value === null || value === undefined ? 'Not measured' : (value / 1000).toFixed(2) + ' s');

// Plain render functions (no hooks of their own), so the page renders as one tree.
function scoresView(evaluation) {
  if (!evaluation) return <p className="text-sm text-muted-foreground">Not measured yet. Scores appear after your examples are read.</p>;
  const rows = [
    ['Sounds like your best seller', evaluation.before?.style, evaluation.after?.style],
    ['Adds no facts that are not in your knowledge', evaluation.before?.facts, evaluation.after?.facts],
    ['Does not ask the same question twice', evaluation.before?.repeats, evaluation.after?.repeats],
  ];
  const live = evaluation.engine === 'live';
  return (
    <div>
      <table className="ep-table w-full text-sm">
        <thead><tr><th className="text-left">Check</th><th>Before</th><th>After</th></tr></thead>
        <tbody>
          {rows.map(([label, before, after]) => <tr key={label}><td>{label}</td><td className="text-center">{score(before)}</td><td className="text-center">{score(after)}</td></tr>)}
          {live && <tr><td>Time to first words (median, target 1.00 s)</td><td className="text-center">{ms(evaluation.before?.speed?.median_ms)}</td><td className="text-center">{ms(evaluation.after?.speed?.median_ms)}</td></tr>}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted-foreground">
        Measured on {evaluation.cases} conversations held back from learning{evaluation.at ? ' on ' + ukDate(evaluation.at) : ''}.
        Your best seller's own replies score {score(evaluation.seller?.style)} on the same style checks.
        {live ? ' Replies were written by ChatGPT Live.' : ' This is a simulated style check, not ChatGPT Live: use Measure with ChatGPT Live for real replies and timings.'}
        {' '}Adding the style makes the assistant's instructions {evaluation.instructions_overhead?.chars || 0} characters longer, with no extra lookup or model call per reply.
      </p>
    </div>
  );
}

function traitCard(trait, { disabled, onSave, edit, setEdit }) {
  const phrases = Array.isArray(trait.items);
  const editing = edit?.key === trait.key;
  return (
    <li key={trait.key} className={'ep-card p-4' + (trait.enabled ? '' : ' opacity-70')}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="font-medium">{trait.label}{trait.edited ? ' (edited)' : ''}</h4>
        <div className="flex gap-2">
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => setEdit(editing ? null : { key: trait.key, text: phrases ? trait.items.join('\n') : trait.summary })}><Pencil className="h-4 w-4" /> Edit</Button>
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => onSave(trait.key, { enabled: !trait.enabled })}><Power className="h-4 w-4" /> {trait.enabled ? 'Remove' : 'Use this trait'}</Button>
        </div>
      </div>
      {!editing && <p className="mt-1 text-sm">{trait.enabled ? trait.summary : 'Not used: ' + trait.summary}</p>}
      {editing && <div className="mt-2">
        <Textarea aria-label={'Edit ' + trait.label} value={edit.text} onChange={(e) => setEdit({ key: trait.key, text: e.target.value })} rows={phrases ? 4 : 2} />
        <p className="mt-1 text-xs text-muted-foreground">{phrases ? 'One phrase per line.' : 'Describe how they say it.'} No prices, figures, offers or promises: those come from your knowledge.</p>
        <Button size="sm" className="mt-2" disabled={disabled} onClick={async () => { const ok = await onSave(trait.key, phrases ? { items: edit.text.split('\n') } : { summary: edit.text }); if (ok) setEdit(null); }}>Save trait</Button>
      </div>}
      {trait.examples?.length > 0 && <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
        {trait.examples.map((example, index) => <li key={index} className="flex items-start justify-between gap-2">
          <span>“{example}”</span>
          <Button variant="ghost" size="sm" aria-label={'Remove example ' + (index + 1) + ' from ' + trait.label} disabled={disabled} onClick={() => onSave(trait.key, { removeExample: index })}><Trash2 className="h-4 w-4" /></Button>
        </li>)}
      </ul>}
    </li>
  );
}

export default function BestSellerPanel({ workspace, adminMode = false }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [sellerName, setSellerName] = useState('');
  const [files, setFiles] = useState([]);
  const [compare, setCompare] = useState(null);
  const [edit, setEdit] = useState(null);
  const call = useCallback(async (action, payload = {}) => (await base44.functions.invoke('manageSellerProfile', { workspaceId: workspace.id, action, ...payload })).data, [workspace.id]);
  const load = useCallback(async () => { try { setState(await call('get')); } catch (err) { setError(readError(err)); } }, [call]);
  useEffect(() => { load(); }, [load]);
  const run = async (label, work) => {
    setBusy(label); setError(''); setNotice('');
    try { await work(); } catch (err) { setError(readError(err)); } finally { setBusy(''); }
  };
  const follow = async (job, done) => {
    const finished = await waitForJob((name, args) => base44.functions.invoke(name, args), workspace.id, job.id, { onProgress: (j) => setBusy(String(j.stage || 'Waiting to start') + ' (' + (j.progress?.percent || 0) + '%)') });
    await load();
    if (finished && finished.status !== 'completed') throw new Error(finished.error || 'Your examples could not be read. Nothing was changed; try again.');
    setNotice(finished ? done : 'Still working in the background. You can leave this page; your profile will appear here when ready.');
  };
  const upload = () => run('Uploading…', async () => {
    if (!files.length) throw new Error('Choose at least one file.');
    const payload = [];
    for (const file of files) payload.push({ fileName: file.name, contentBase64: await fileToBase64(file) });
    const data = await call('upload', { files: payload, sellerName });
    setFiles([]);
    await follow(data.job, 'Your best seller\'s style is ready to review. Nothing changes on your website until you publish. The uploaded files have been deleted.');
  });
  const saveTrait = async (key, change) => {
    let ok = false;
    await run('Saving…', async () => { setState(await call('updateTrait', { key, ...change })); setCompare(null); ok = true; });
    return ok;
  };
  const measure = () => run('Measuring…', async () => { const data = await call('evaluate'); await follow(data.job, 'Scores updated.'); });
  const showCompare = () => run('Writing sample replies…', async () => setCompare(await call('compare')));
  const publish = () => run('Publishing…', async () => { const data = await call('publish', { expectedRevision: state.profile.revision }); setState(data); setNotice(data.notice || 'Published.'); });
  const unpublish = () => run('Switching off…', async () => { const data = await call('unpublish'); setState(data); setNotice(data.notice || 'Switched off.'); });

  if (!state && !error) return <p className="text-sm text-muted-foreground"><Loader2 className="inline h-4 w-4 animate-spin" /> Loading your best seller…</p>;
  const profile = state?.profile, published = state?.published, disabled = !!busy;
  const enabled = (profile?.traits || []).filter((t) => t.enabled).length;
  return (
    <div className="space-y-6">
      <section className="ep-card p-5">
        <h3 className="text-lg font-semibold">Teach your assistant to sell like your best person</h3>
        <p className="mt-1 text-sm">Upload chats, call transcripts, emails or a spreadsheet of replies from your best salesperson. Engage learns how they come across: their tone, how they greet, the order they ask questions in, how they handle worries about price or timing and how they suggest a booking.</p>
        <p className="mt-1 text-sm text-muted-foreground">It learns style only. Prices, product details and policies always come from your approved knowledge. Names, contact details, prices and figures are removed from every example, and your files are deleted once they have been read.</p>
        {adminMode && <p className="mt-1 text-xs text-muted-foreground">Detent staff: every change you make here is recorded in this customer's audit log.</p>}
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm">Your best seller's name or role in the files (optional)
            <input className="ep-field mt-1 w-full" aria-label="Seller name" value={sellerName} maxLength={60} placeholder="For example Sophie or Bridal Consultant" onChange={(e) => setSellerName(e.target.value)} />
          </label>
          <label className="text-sm">Files (text, Word, email, subtitles or a spreadsheet, up to 10)
            <input className="ep-field mt-1 w-full" type="file" multiple aria-label="Best seller files" accept={(state?.formats || []).map((f) => '.' + f).join(',')} onChange={(e) => setFiles(Array.from(e.target.files || []))} />
          </label>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{state?.audio_message || 'Audio recordings are not supported yet.'} Leave the name blank and Engage picks the person who replies to customers.</p>
        <Button className="mt-3" disabled={disabled} onClick={upload}><Upload className="h-4 w-4" /> Learn from these examples</Button>
      </section>

      {(busy || error || notice) && <div role="status" aria-live="polite" className="text-sm">
        {busy && <p><Loader2 className="inline h-4 w-4 animate-spin" /> {busy}</p>}
        {error && <p className="text-destructive">{error}</p>}
        {notice && <p>{notice}</p>}
      </div>}

      {state?.job && !['completed', 'cancelled'].includes(state.job.status) && !busy && <p className="text-sm text-muted-foreground">A background job is {state.job.status === 'failed' ? 'finished with a problem' : 'running'}: {state.job.stage || state.job.status}.</p>}

      {!profile && <p className="text-sm text-muted-foreground">No profile yet. Upload some examples to start.</p>}
      {profile && <>
        <section className="ep-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold">{published ? 'Published' : 'Draft'}{profile.unpublished_changes ? ': you have changes that are not published' : ''}</h3>
              <p className="text-sm text-muted-foreground">
                Learned from {profile.source_counts?.conversations || 0} conversations and {profile.source_counts?.emails || 0} written messages{profile.seller_name ? ' by ' + profile.seller_name : ''}.
                {published ? ' Published on ' + ukDate(published.published_at) + (published.published_by ? ' by ' + published.published_by : '') + '.' : ' Not on your website yet.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={disabled || !enabled} onClick={publish}>Publish to my website</Button>
              {published && <Button variant="outline" disabled={disabled} onClick={unpublish}>Stop using this style</Button>}
            </div>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">What the assistant is given: {profile.compiled?.chars || 0} of {profile.compiled?.budget || state.budget} characters, most important traits first.{profile.compiled?.left_out?.length ? ' Left out to stay short: ' + profile.compiled.left_out.length + ' trait' + (profile.compiled.left_out.length === 1 ? '' : 's') + '.' : ''}</p>
        </section>

        <section>
          <h3 className="mb-2 text-lg font-semibold">How your best seller comes across</h3>
          <ul className="space-y-3">{profile.traits.map((trait) => traitCard(trait, { disabled, onSave: saveTrait, edit, setEdit }))}</ul>
        </section>

        <section className="ep-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-lg font-semibold">How close your assistant is to your best seller</h3>
            <div className="flex gap-2">
              <Button variant="outline" disabled={disabled || !profile.eval_cases} onClick={showCompare}>Show Before and After</Button>
              <Button variant="outline" disabled={disabled || !profile.eval_cases} onClick={measure}>{state.live_available ? 'Measure with ChatGPT Live' : 'Measure again'}</Button>
            </div>
          </div>
          <div className="mt-3">{scoresView(profile.evaluation)}</div>
          {compare && <div className="mt-4 space-y-3">
            <p className="text-xs text-muted-foreground">{compare.engine === 'live' ? 'Written by ChatGPT Live with your knowledge.' : 'A simulated style preview: ChatGPT Live is not connected, so these show the style, not real replies.'}</p>
            {(compare.samples || []).map((sample, index) => <div key={index} className="ep-card p-3 text-sm">
              <p><strong>Visitor:</strong> {sample.visitor}</p>
              <p className="mt-1"><strong>Before:</strong> {sample.before || 'No reply'}</p>
              <p className="mt-1"><strong>After:</strong> {sample.after || 'No reply'}</p>
              <p className="mt-1 text-muted-foreground"><strong>Your best seller said:</strong> {sample.seller}</p>
            </div>)}
          </div>}
        </section>
      </>}
    </div>
  );
}
