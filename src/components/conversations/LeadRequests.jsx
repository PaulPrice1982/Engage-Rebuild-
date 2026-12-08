import { useState, useEffect, useCallback, useRef } from 'react';
import { base44 } from '@/api/base44Client';

export default function LeadRequests({ workspace }) {
  // A workspace change must never display the previous customer's requests.
  return <WorkspaceRequests key={workspace.id} workspace={workspace} />;
}

function WorkspaceRequests({ workspace }) {
  const [items, setItems] = useState([]);
  // v0.7 QA D7: calendar bookings (appointments and callbacks with a time) are listed too; they live in Leads.
  const [bookings, setBookings] = useState([]);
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
      const [{ data }, booked] = await Promise.all([
        base44.functions.invoke('manageLeadRequest', { workspaceId: workspace.id, action: 'list' }),
        Promise.resolve(base44.functions.invoke('manageLeads', { workspaceId: workspace.id, type: 'all' })).catch(() => null),
      ]);
      if (data?.error) throw new Error(data.error);
      const rows = Array.isArray(data?.items) ? data.items : data?.items?.items;
      if (!Array.isArray(rows)) throw new Error('Invalid enquiries response');
      if (current !== request.current) return;
      setItems(rows);
      setBookings((Array.isArray(booked?.data?.items) ? booked.data.items : []).filter(row => row?.source === 'callback'));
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
    {!loading && !error && loaded && !items.length && !bookings.length && <p className="text-sm text-muted-foreground">No saved requests yet. Requests appear here when a visitor asks your assistant for a callback or an appointment.</p>}
    {!!items.length && <ul className="max-h-96 divide-y overflow-auto">{items.map(item => <li key={item.id} className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap justify-between gap-3"><p className="font-medium">{item.name} · {item.request_type === 'booking' ? 'Booking request' : item.request_type === 'callback' ? 'Callback request' : 'Enquiry'}</p><select aria-label={'Follow-up status for ' + item.name} value={item.status} disabled={busy || loading} onChange={e => update(item, e.target.value)} className="rounded border p-1"><option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option></select></div>
      <p>{item.email} {item.phone}</p><p className="whitespace-pre-wrap">{item.details}</p>{item.preferred_time && <p>Preferred time: {item.preferred_time}</p>}
      {(item.consent_at || item.delivery_status) && <p className="text-xs text-muted-foreground">{item.consent_at ? 'Consent given ' + new Date(item.consent_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: workspace.display_timezone || 'Europe/London' }) : ''}{item.consent_at && item.delivery_status ? ' · ' : ''}{item.delivery_status}</p>}
    </li>)}</ul>}
    {!!bookings.length && <div className="space-y-2"><h3 className="text-sm font-semibold">Calendar bookings</h3><ul className="max-h-96 divide-y overflow-auto">{bookings.map(row => <li key={row.id} className="space-y-1 py-3 text-sm">
      <p className="font-medium">{row.name || 'Visitor'} · {row.type === 'Appointment' ? (row.status === 'Scheduled' ? 'Appointment booked' : 'Appointment') : (row.status === 'Scheduled' ? 'Callback booked' : 'Callback')}</p>
      <p>{[row.email, row.phone].filter(Boolean).join(' ')}</p>{row.summary && <p className="whitespace-pre-wrap">{row.summary}</p>}
      <p className="text-xs text-muted-foreground">{row.start ? bookingTime(row.start, workspace.display_timezone) + ' · ' : row.preferredTime ? 'Preferred: ' + row.preferredTime + ' · ' : ''}{row.status}. Manage it in Leads.</p>
    </li>)}</ul></div>}
  </section>;
}
// A booked time in the workspace's time zone, DD/MM/YYYY and 24-hour (v0.7 QA D7).
function bookingTime(value, zone) {
  const date = new Date(value); if (!Number.isFinite(date.getTime())) return '';
  /** @type {Intl.DateTimeFormatOptions} */
  const options = { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' };
  try { return date.toLocaleString('en-GB', { ...options, timeZone: zone || 'Europe/London' }); } catch { return date.toLocaleString('en-GB', { ...options, timeZone: 'Europe/London' }); }
}
