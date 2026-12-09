import { useCallback, useEffect, useState } from 'react';
import { Download, EyeOff, Eye, Loader2, Pencil, Plus, RefreshCw, Trash2, Upload } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useRegionalFormat } from '@/lib/RegionalContext';

// Listings catalogue (Workspace group). The business's own items that are not shop products, such as properties,
// vehicles, courses, rooms or holidays. The assistant searches them and shows suitable ones to a visitor as cards.
// Items come from a CSV upload (checked and previewed before anything is saved), a feed the worker reads on a
// schedule, or the form on this page. Every action calls manageCatalogue; owners, customer administrators and
// Detent staff use the same page, and every change is recorded in the audit log.
const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const BLANK = { title: '', url: '', image_url: '', price: '', currency: 'GBP', summary: '', attributes: '' };
const INTERVAL_LABELS = { 6: 'Every 6 hours', 12: 'Every 12 hours', 24: 'Once a day', 168: 'Once a week', 0: 'Only when I select Refresh now' };
const plural = (n, word) => Number(n || 0).toLocaleString('en-GB') + ' ' + word + (n === 1 ? '' : 's');

export function formatPrice(price, currency) {
  if (price === null || price === undefined || price === '') return 'No price';
  try { return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP', maximumFractionDigits: Number.isInteger(price) ? 0 : 2 }).format(price); }
  catch { return (currency || 'GBP') + ' ' + price; }
}
// "Bedrooms: 3" lines to and from the attributes object.
export function attributesText(attributes) { return Object.entries(attributes || {}).map(([key, value]) => key.replace(/_/g, ' ') + ': ' + value).join('\n'); }
export function parseAttributes(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) { const at = line.indexOf(':'); if (at < 1) continue; const key = line.slice(0, at).trim(), value = line.slice(at + 1).trim(); if (key && value) out[key] = value; }
  return out;
}
// Reads a chosen CSV file as text. A file saved as UTF-8 is read as it is; one that is not valid UTF-8 is read as
// Windows-1252, the encoding Excel's UK "CSV (Comma delimited)" export uses, so a pound sign arrives as a pound sign.
export const readCsvFile = async (file) => {
  if (typeof file?.arrayBuffer !== 'function' || typeof TextDecoder === 'undefined') return file.text();
  const bytes = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
};
export function matchesSearch(item, query) {
  const words = String(query || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = [item.title, item.summary, item.url, ...Object.values(item.attributes || {})].join(' ').toLowerCase();
  return words.every((word) => text.includes(word));
}

function ItemEditor({ draft, setDraft, busy, onSave, onCancel }) {
  const set = (key, value) => setDraft({ ...draft, [key]: value });
  return (
    <section className="ep-row-edit space-y-3" aria-label={draft.id ? 'Edit item' : 'New item'}>
      <label className="block text-sm">Title<input className="ep-field w-full" maxLength={200} value={draft.title} onChange={(e) => set('title', e.target.value)} /></label>
      <label className="block text-sm">Link to the item (https://)<input className="ep-field w-full" type="url" maxLength={2000} value={draft.url} onChange={(e) => set('url', e.target.value)} /></label>
      <label className="block text-sm">Image address (https://, optional)<input className="ep-field w-full" type="url" maxLength={2000} value={draft.image_url} onChange={(e) => set('image_url', e.target.value)} /></label>
      <p className="ep-small">When the assistant shows this item as a card in the conversation, the card opens this link and shows this photo. They can be on your own website or another site you use, such as a property portal, as long as each address starts with https://.</p>
      <div className="flex flex-wrap gap-3">
        <label className="block text-sm">Price (optional)<input className="ep-field w-40" inputMode="decimal" value={draft.price} onChange={(e) => set('price', e.target.value)} /></label>
        <label className="block text-sm">Currency<input className="ep-field w-24" maxLength={3} value={draft.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} /></label>
      </div>
      <label className="block text-sm">Summary<Textarea aria-label="Summary" rows={3} maxLength={1000} value={draft.summary} onChange={(e) => set('summary', e.target.value)} /></label>
      <label className="block text-sm">Details (one per line, for example Bedrooms: 3)<Textarea aria-label="Details" rows={4} value={draft.attributes} onChange={(e) => set('attributes', e.target.value)} /></label>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={onSave}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save item</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

function CsvPreview({ preview, busy, onImport, onCancel }) {
  const problems = preview.rows.filter((row) => row.errors?.length);
  const notes = preview.rows.filter((row) => !row.errors?.length && row.warnings?.length);
  const good = preview.rows.filter((row) => !row.errors?.length);
  return (
    <section className="ep-row-edit space-y-3" aria-label="Check your file">
      <p className="text-sm"><strong>{plural(preview.counts.add, 'new item')}</strong> to add and <strong>{plural(preview.counts.update, 'item')}</strong> to update. {problems.length ? plural(problems.length, 'row') + ' cannot be imported.' : 'Every row can be imported.'}</p>
      {preview.full && <p role="alert" className="ep-error">Your catalogue does not have room for every new item. Only the first {plural(preview.counts.room, 'new item')} will be added.</p>}
      {problems.length > 0 && <div><p className="text-sm font-semibold">Rows that will be skipped</p><ul className="ep-small list-disc pl-5" aria-label="Rows that will be skipped">{problems.map((row) => <li key={row.line}>Row {row.line}: {row.errors.join(' ')}</li>)}</ul></div>}
      {notes.length > 0 && <ul className="ep-small list-disc pl-5" aria-label="Notes">{notes.map((row) => <li key={row.line}>Row {row.line}: {row.warnings.join(' ')}</li>)}</ul>}
      {good.length > 0 && <table className="ep-small w-full" aria-label="Items in your file">
        <thead><tr><th className="pr-3 text-left">Row</th><th className="pr-3 text-left">Title</th><th className="pr-3 text-left">Price</th><th className="text-left">What happens</th></tr></thead>
        <tbody>{good.slice(0, 20).map((row) => <tr key={row.line}><td className="pr-3">{row.line}</td><td className="pr-3">{row.title}</td><td className="pr-3">{formatPrice(row.price, row.currency)}</td><td>{row.action === 'update' ? 'Updated' : 'Added'}</td></tr>)}</tbody>
      </table>}
      {good.length > 20 && <p className="ep-small">And {plural(good.length - 20, 'more item')}.</p>}
      <div className="flex gap-2">
        <Button disabled={busy || !good.length} onClick={onImport}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}Import {plural(good.length, 'item')}</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

export default function CatalogueManager({ workspace }) {
  const { formatDateTime } = useRegionalFormat();
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState([]);
  const [notice, setNotice] = useState('');
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState(null);
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState(null);
  const [feedUrl, setFeedUrl] = useState('');
  const [interval, setIntervalHours] = useState('24');

  const call = useCallback(async (action, payload = {}) => {
    const response = await base44.functions.invoke('manageCatalogue', { workspaceId: workspace.id, action, ...payload });
    const data = response?.data ?? response;
    if (data?.error) throw Object.assign(new Error(data.error), { data });
    return data;
  }, [workspace.id]);
  const show = (data) => { setState(data); setFeedUrl(data.feed?.url || ''); setIntervalHours(String(data.feed ? data.feed.interval_hours : data.limits?.defaultInterval ?? 24)); };

  useEffect(() => {
    setState(null); setError(''); setNotice(''); setDraft(null); setPreview(null);
    call('list').then(show).catch(() => setError('Your catalogue could not be loaded. Refresh the page to try again.'));
  }, [call]);

  const run = async (action, payload) => {
    setBusy(true); setError(''); setErrors([]); setNotice('');
    try {
      const data = await call(action, payload);
      if (data.items) show(data);
      setNotice(data.message || '');
      if (data.result?.errors?.length) setErrors(data.result.errors);
      if (data.feedFailed) setError(data.message || 'The feed could not be imported.');
      return data;
    } catch (err) { setError(readError(err)); return null; } finally { setBusy(false); }
  };
  const chooseFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError(''); setNotice(''); setErrors([]); setPreview(null);
    if (file.size > (state?.limits?.csvBytes || 1000000)) { setError('The file is larger than 1 MB. Split it into smaller files.'); return; }
    const text = await readCsvFile(file);
    setCsv(text);
    setBusy(true);
    try { setPreview(await call('previewCsv', { csv: text })); } catch (err) { setError(readError(err)); } finally { setBusy(false); }
  };
  const importCsv = async () => { if (await run('importCsv', { csv })) { setPreview(null); setCsv(''); } };
  const saveItem = async () => {
    const item = { title: draft.title, url: draft.url, image_url: draft.image_url, price: draft.price, currency: draft.currency, summary: draft.summary, attributes: parseAttributes(draft.attributes) };
    if (await run('save', { id: draft.id, item })) setDraft(null);
  };
  const remove = async (item) => {
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('Delete "' + item.title + '"? This cannot be undone.')) return;
    await run('delete', { id: item.id });
  };

  if (error && !state) return <p role="alert" className="ep-error">{error}</p>;
  if (!state) return <div role="status" className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading your catalogue…</div>;
  const items = state.items || [];
  const shown = items.filter((item) => matchesSearch(item, search));
  const feed = state.feed;
  const full = state.counts.total >= state.limits.items;

  return (
    <section className="min-w-0 space-y-6">
      <p className="text-sm">Add the things you list that are not shop products, such as properties, vehicles, courses, rooms or holidays. When a visitor describes what they are looking for, the assistant can show suitable items as cards with a photo, the price, a few details and a link to the page on your website.</p>
      {notice && <p role="status" className="ep-notice">{notice}</p>}
      {error && <p role="alert" className="ep-error">{error}</p>}
      {errors.length > 0 && <ul className="ep-small list-disc pl-5" aria-label="Rows that were skipped">{errors.map((row) => <li key={row.line}>Row {row.line}: {row.errors.join(' ')}</li>)}</ul>}

      <div className="ep-toolbar flex flex-wrap items-center gap-2">
        <Button disabled={busy || full} onClick={() => { setDraft({ ...BLANK }); setPreview(null); }}><Plus className="mr-2 h-4 w-4" />Add item</Button>
        <a className="ep-button-secondary inline-flex items-center text-sm underline" href={'data:text/csv;charset=utf-8,' + encodeURIComponent(state.template || '')} download="catalogue-template.csv"><Download className="mr-2 h-4 w-4" />Download the CSV template</a>
        <label className="text-sm">Upload a CSV file <input type="file" accept=".csv,text/csv" aria-label="Upload a CSV file" disabled={busy} onChange={chooseFile} /></label>
      </div>
      {full && <p className="ep-small">Your catalogue is full ({plural(state.limits.items, 'item')}). Delete items you no longer list to add more.</p>}
      <p className="ep-small">The first row of the file names the columns: title and url are required; image_url, price, currency and summary are optional, and source_key is your own reference for each item. Any other column, such as bedrooms or location, becomes a detail the assistant can match. Uploading the file again updates items with the same source_key or link.</p>
      {preview && <CsvPreview preview={preview} busy={busy} onImport={importCsv} onCancel={() => { setPreview(null); setCsv(''); }} />}
      {draft && <ItemEditor draft={draft} setDraft={setDraft} busy={busy} onSave={saveItem} onCancel={() => setDraft(null)} />}

      <section className="space-y-2" aria-label="Feed">
        <h3 className="text-base font-semibold">Read your items from a feed</h3>
        <p className="ep-small">If your website or listings software publishes a CSV file or a JSON list of your items at an https address, Engage can read it on a schedule. Each read replaces the items that came from the feed: new ones are added, changed ones updated and ones no longer in the feed removed. The feed must be under 1 MB and load within 15 seconds.</p>
        <div className="flex flex-wrap items-end gap-2">
          <label className="block text-sm">Feed address<input className="ep-field w-96 max-w-full" type="url" placeholder="https://" value={feedUrl} onChange={(e) => setFeedUrl(e.target.value)} /></label>
          <label className="block text-sm">How often<select className="ep-field" value={interval} onChange={(e) => setIntervalHours(e.target.value)}>
            {[...state.limits.intervals, 0].map((hours) => <option key={hours} value={String(hours)}>{INTERVAL_LABELS[hours] || 'Every ' + hours + ' hours'}</option>)}
          </select></label>
          <Button disabled={busy} onClick={() => run('saveFeed', { url: feedUrl, interval: Number(interval) })}>Save feed</Button>
          {feed && <Button variant="outline" disabled={busy} onClick={() => run('refreshFeed')}><RefreshCw className="mr-2 h-4 w-4" />Refresh now</Button>}
          {feed && <Button variant="ghost" disabled={busy} onClick={() => run('removeFeed')}>Remove feed</Button>}
        </div>
        {feed && <p className="ep-small" aria-label="Feed status">{feed.last_run_at
          ? 'Last read ' + formatDateTime(feed.last_run_at) + ': ' + (feed.last_status === 'failed' ? 'not imported. ' + feed.last_error : plural(feed.last_counts?.created || 0, 'item') + ' added, ' + plural(feed.last_counts?.updated || 0, 'item') + ' updated, ' + plural(feed.last_counts?.removed || 0, 'item') + ' removed.' + (feed.last_error ? ' ' + feed.last_error : ''))
          : 'Not read yet.'}{feed.next_run_at && feed.interval_hours ? ' Next read after ' + formatDateTime(feed.next_run_at) + '.' : ''}</p>}
        {feed?.last_counts?.held > 0 && <Button variant="outline" disabled={busy} onClick={() => run('refreshFeed', { confirmRemoval: true })}>Read the feed and remove the missing items</Button>}
      </section>

      <section className="space-y-2" aria-label="Your items">
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-sm"><span className="sr-only">Search your catalogue</span><input className="ep-field" type="search" aria-label="Search your catalogue" placeholder="Search your catalogue" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
          <p className="ep-small" aria-live="polite">{search ? plural(shown.length, 'item') + ' found of ' + state.counts.total.toLocaleString('en-GB') : plural(state.counts.total, 'item')} ({state.counts.active.toLocaleString('en-GB')} shown to visitors, {state.counts.hidden.toLocaleString('en-GB')} hidden)</p>
        </div>
        {!items.length && <p className="ep-small">Your catalogue is empty. Upload a CSV file, add a feed or add an item to get started.</p>}
        {items.length > 0 && !shown.length && <p className="ep-small">No item matches your search.</p>}
        {shown.length > 0 && <ul className="space-y-2" aria-label="Catalogue items">{shown.map((item) => (
          <li key={item.id} className="ep-row flex flex-wrap items-start justify-between gap-3 rounded-md border p-3">
            <div className="flex min-w-0 gap-3">
              {item.image_url && <img src={item.image_url} alt="" className="h-16 w-16 rounded object-cover" loading="lazy" referrerPolicy="no-referrer" />}
              <div className="min-w-0">
                <a className="font-semibold underline" href={item.url} target="_blank" rel="noopener noreferrer">{item.title}</a>
                <p className="ep-small">{formatPrice(item.price, item.currency)}{Object.keys(item.attributes || {}).length ? ' · ' + Object.entries(item.attributes).slice(0, 4).map(([key, value]) => key.replace(/_/g, ' ') + ': ' + value).join(' · ') : ''}</p>
                {item.summary && <p className="ep-small">{item.summary}</p>}
                <p className="ep-small">{item.status === 'hidden' ? 'Hidden: the assistant does not show it.' : 'Shown to visitors.'} Added by {item.source === 'feed' ? 'the feed' : item.source === 'csv' ? 'a CSV upload' : 'hand'}.</p>
              </div>
            </div>
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" disabled={busy} aria-label={'Edit ' + item.title} onClick={() => { setPreview(null); setDraft({ ...BLANK, ...item, price: item.price ?? '', attributes: attributesText(item.attributes) }); }}><Pencil className="h-4 w-4" /></Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={(item.status === 'hidden' ? 'Show ' : 'Hide ') + item.title} onClick={() => run('setStatus', { id: item.id, status: item.status === 'hidden' ? 'active' : 'hidden' })}>{item.status === 'hidden' ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}</Button>
              <Button size="sm" variant="ghost" disabled={busy} aria-label={'Delete ' + item.title} onClick={() => remove(item)}><Trash2 className="h-4 w-4" /></Button>
            </div>
          </li>
        ))}</ul>}
      </section>
    </section>
  );
}
