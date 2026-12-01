import { useCallback, useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {useRegionalFormat} from '@/lib/RegionalContext';

const STATUS = { draft: 'Draft', published: 'Published', retired: 'Retired' };

export default function SectorLearningPanel() {
 const {formatDateTime}=useRegionalFormat();
  const [state, setState] = useState(null);
  const [sector, setSector] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    const response = await base44.functions.invoke('manageSectorLearning', { action: 'list' });
    const data = response?.data ?? response;
    if (data.error) throw new Error(data.error);
    setState(data);
  }, []);

  useEffect(() => {
    load().catch(() => setError('Sector learning could not be loaded. Refresh to retry.'));
  }, [load]);

  const run = async (action, payload, message) => {
    setBusy(action + (payload.insightId || ''));
    setError('');
    setNotice('');
    try {
      const response = await base44.functions.invoke('manageSectorLearning', { action, ...payload });
      const data = response?.data ?? response;
      if (data.error) throw new Error(data.error);
      await load();
      setNotice(typeof message==='function'?message(data):message);
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'That could not be completed. Please try again.');
    } finally {
      setBusy('');
    }
  };

  if(error&&!state)return <p role="alert" className="py-6 text-sm text-destructive">{error}</p>;
  if (!state) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading sector learning…
      </div>
    );
  }

  const selected = state.sectors.find((item) => item.key === sector);

  return (
    <div>
      <div className="rounded-sm border border-border p-5">
        <label className="block font-heading text-sm font-medium" htmlFor="sector">Draft improvements for a sector</label>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Only aggregated topic categories from participating clients are used. Transcripts, client names, matters, prices and business facts never take part. One participating business can contribute after conversation activity creates categories to aggregate; Detent reviews every draft before publishing.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Select value={sector} onValueChange={setSector}>
            <SelectTrigger id="sector" className="w-64"><SelectValue placeholder="Choose a sector" /></SelectTrigger>
            <SelectContent>
              {state.sectors.map((item) => <SelectItem key={item.key} value={item.key}>{item.label} · {item.participating} participating</SelectItem>)}
            </SelectContent>
          </Select>
          <Button disabled={!sector || !!busy} onClick={() => run('generate', { sector }, (data) => `Drafted ${(data.items || []).length} improvement(s). Review before publishing.`)}>
            {busy === 'generate' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Draft from participation
          </Button>
          {selected && selected.participating < 3 && <span className="text-xs text-muted-foreground">Needs at least 3 participating clients with this sector selected.</span>}
        </div>
      </div>

      {notice && <p role="status" className="mt-4 rounded-sm border border-border bg-muted/50 p-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}

      <h2 className="mt-8 font-heading text-sm font-medium">Sector improvements</h2>
      {!state.items.length ? (
        <p className="mt-3 rounded-sm border border-dashed border-border p-4 text-sm text-muted-foreground">Nothing drafted yet.</p>
      ) : (
        <ul className="mt-3 space-y-4">
          {state.items.map((item) => (
            <li key={item.id} className="rounded-sm border border-border p-5">
              <div className="flex flex-wrap items-start gap-4">
                <Users className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.6} />
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{item.title}</p>
                  <p className="mt-1 text-xs uppercase tracking-[0.18em] text-muted-foreground">{item.sector} · {STATUS[item.status] || item.status}</p>
                  {item.summary && <p className="mt-2 text-xs text-muted-foreground">{item.summary}</p>}
                  <p className="mt-2 text-sm leading-relaxed">{item.guidance}</p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    {item.contributing_clients || 0} contributing clients · {item.supporting_signals || 0} aggregated signals
                    {item.published_at ? ` · published ${formatDateTime(item.published_at)}` : item.generated_at ? ` · drafted ${formatDateTime(item.generated_at)}` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {item.status === 'draft' && <Button size="sm" disabled={!!busy} onClick={() => run('publish', { insightId: item.id }, 'Published to participating clients.')}>Publish</Button>}
                  {item.status !== 'retired' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => run('retire', { insightId: item.id }, 'Retired.')}>Retire</Button>}
                  {item.status === 'draft' && <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run('delete', { insightId: item.id }, 'Draft deleted.')}>Delete</Button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
