import { useState, useEffect, useCallback, useRef } from 'react';
import { base44 } from '@/api/base44Client';

export default function LeadRequests({ workspace }) {
  // A workspace change must never display the previous customer's requests.
  return <WorkspaceRequests key={workspace.id} workspace={workspace} />;
}

function WorkspaceRequests({ workspace }) {
  const [items, setItems] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    setLoading(true);
    setError('');
    try {
      const { data } = await base44.functions.invoke('manageLeadRequest', { workspaceId: workspace.id, action: 'list' });
      if (data?.error) throw new Error(data.error);
      const rows = Array.isArray(data?.items) ? data.items : data?.items?.items;
      if (!Array.isArray(rows)) throw new Error('Invalid enquiries response');
      if (current !== request.current) return;
      setItems(rows);
      setLoaded(true);
    } catch {
      if (current === request.current) setError('Enquiries could not be loaded. Please try again.');
    } finally {
      if (current === request.current) setLoading(false);
    }
  }, [workspace.id]);

  useEffect(() => {
    load();
    return () => { request.current++; };
  }, [load]);

  const update = async (item, status) => {
    setBusy(true);
    setError('');
    try {
      const { data } = await base44.functions.invoke('manageLeadRequest', { workspaceId: workspace.id, action: 'update', leadId: item.id, status });
      if (data?.error) throw new Error(data.error);
      await load();
    } catch {
      setError('Status could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return <section aria-busy={loading || busy} className="mb-8 space-y-3 rounded border p-5">
    <h2 className="text-lg font-semibold">Enquiries and booking requests</h2>
    <p className="text-sm text-muted-foreground">Requests visitors left for your team. Each one still needs your team to follow up; a request is not a confirmed appointment. The same requests are in Leads.</p>
    {error && <div className="space-y-2"><p role="alert">{error}</p><button type="button" disabled={loading || busy} onClick={load} className="rounded border px-3 py-2 text-sm">Retry loading enquiries</button></div>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading enquiries…</p>}
    {!loading && !error && loaded && !items.length && <p className="text-sm text-muted-foreground">No saved requests yet. Requests appear here when a visitor asks your assistant for a callback or an appointment.</p>}
    {!!items.length && <ul className="max-h-96 divide-y overflow-auto">{items.map(item => <li key={item.id} className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap justify-between gap-3"><p className="font-medium">{item.name} · {item.request_type === 'booking' ? 'Booking request' : item.request_type === 'callback' ? 'Callback request' : 'Enquiry'}</p><select aria-label={'Follow-up status for ' + item.name} value={item.status} disabled={busy || loading} onChange={e => update(item, e.target.value)} className="rounded border p-1"><option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option></select></div>
      <p>{item.email} {item.phone}</p><p className="whitespace-pre-wrap">{item.details}</p>{item.preferred_time && <p>Preferred time: {item.preferred_time}</p>}
      {(item.consent_at || item.delivery_status) && <p className="text-xs text-muted-foreground">{item.consent_at ? 'Consent given ' + new Date(item.consent_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: workspace.display_timezone || 'Europe/London' }) : ''}{item.consent_at && item.delivery_status ? ' · ' : ''}{item.delivery_status}</p>}
    </li>)}</ul>}
  </section>;
}
