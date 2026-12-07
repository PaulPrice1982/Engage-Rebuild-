import { useState, useEffect, useCallback, useRef } from 'react';
import { base44 } from '@/api/base44Client';

// A booked or requested time in the workspace's time zone with GMT or BST, 24-hour unless the workspace chose 12-hour.
const bookingTime = (value, workspace) => { try { return new Intl.DateTimeFormat('en-GB', { timeZone: workspace.display_timezone || 'Europe/London', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: workspace.time_format === '12', timeZoneName: 'short' }).format(new Date(value)).replace(',', ''); } catch { return String(value || ''); } };

export default function LeadRequests({ workspace }) {
  // A workspace change must never display the previous customer's requests.
  return <WorkspaceRequests key={workspace.id} workspace={workspace} />;
}

function WorkspaceRequests({ workspace }) {
  const [items, setItems] = useState([]);
  // v0.7 polish D7: callback and appointment requests and bookings saved from the chat or the calendar form (the
  // callback list in Leads). Shown read-only here; their status is changed in Leads.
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
        base44.functions.invoke('manageLeads', { workspaceId: workspace.id }).then(r => r?.data?.items || [], () => null),
      ]);
      if (data?.error) throw new Error(data.error);
      const rows = Array.isArray(data?.items) ? data.items : data?.items?.items;
      if (!Array.isArray(rows)) throw new Error('Invalid enquiries response');
      if (current !== request.current) return;
      setItems(rows);
      setBookings(Array.isArray(booked) ? booked.filter(row => row.source === 'callback') : []);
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
    <p className="text-sm text-muted-foreground">Requests and bookings visitors made with your assistant. A request still needs your team to follow up and is not a confirmed appointment; a booking shows its time. The same items are in Leads, where you change a booking's status.</p>
    {error && <div className="space-y-2"><p role="alert">{error}</p><button type="button" disabled={loading || busy} onClick={load} className="rounded border px-3 py-2 text-sm">Retry loading enquiries</button></div>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading enquiries…</p>}
    {!loading && !error && loaded && !items.length && !bookings.length && <p className="text-sm text-muted-foreground">No requests or bookings yet. They appear here when a visitor asks your assistant for a callback or an appointment, or books a time.</p>}
    {!!bookings.length && <ul aria-label="Callbacks and appointments" className="max-h-96 divide-y overflow-auto">{bookings.map(row => <li key={row.id} className="space-y-1 py-4 text-sm">
      <p className="font-medium">{row.name || 'Visitor'} · {row.type === 'Appointment' ? (row.start ? 'Appointment booked' : 'Appointment request') : (row.start ? 'Callback booked' : 'Callback request')}{row.appointmentType ? ' · ' + row.appointmentType : ''}</p>
      <p>{row.email} {row.phone}</p>{row.summary && <p className="whitespace-pre-wrap">{row.summary}</p>}
      <p className="text-xs text-muted-foreground">{row.start ? 'Time: ' + bookingTime(row.start, workspace) + ' · ' : row.preferredTime ? 'Preferred time: ' + row.preferredTime + ' · ' : ''}Status: {row.status}</p>
    </li>)}</ul>}
    {!!items.length && <ul className="max-h-96 divide-y overflow-auto">{items.map(item => <li key={item.id} className="space-y-2 py-4 text-sm">
      <div className="flex flex-wrap justify-between gap-3"><p className="font-medium">{item.name} · {item.request_type === 'booking' ? 'Booking request' : item.request_type === 'callback' ? 'Callback request' : 'Enquiry'}</p><select aria-label={'Follow-up status for ' + item.name} value={item.status} disabled={busy || loading} onChange={e => update(item, e.target.value)} className="rounded border p-1"><option value="new">New</option><option value="contacted">Contacted</option><option value="closed">Closed</option></select></div>
      <p>{item.email} {item.phone}</p><p className="whitespace-pre-wrap">{item.details}</p>{item.preferred_time && <p>Preferred time: {item.preferred_time}</p>}
      {(item.consent_at || item.delivery_status) && <p className="text-xs text-muted-foreground">{item.consent_at ? 'Consent given ' + new Date(item.consent_at).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short', timeZone: workspace.display_timezone || 'Europe/London' }) : ''}{item.consent_at && item.delivery_status ? ' · ' : ''}{item.delivery_status}</p>}
    </li>)}</ul>}
  </section>;
}
