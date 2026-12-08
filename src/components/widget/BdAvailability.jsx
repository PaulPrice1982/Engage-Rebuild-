import { useEffect, useState } from 'react';
import { CalendarX2, Loader2, RefreshCw } from 'lucide-react';
import { base44 } from '@/api/base44Client';

const dayOf = (iso, timeZone) => {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
  } catch {
    return new Date(iso).toDateString();
  }
};

export default function BdAvailability({ bd, workspaceKey, hostOrigin, session, busy, onPick, onCancelBooking }) {
  const [state, setState] = useState({ loading: true, error: '', slots: [], timezone: '', hostName: '' });
  const booking = bd?.booking;
  const open = booking && ['pending', 'rescheduled', 'booked'].includes(booking.state);

  const load = async () => {
    setState((prev) => ({ ...prev, loading: true, error: '' }));
    try {
      const { data } = await base44.functions.invoke('calendarBooking', { action: 'slots', key: workspaceKey, hostOrigin, ...session() });
      if (data?.error) throw new Error(data.error);
      setState({ loading: false, error: '', slots: data.slots || [], timezone: data.timezone || '', hostName: data.host_name || '' });
    } catch (err) {
      setState({ loading: false, error: err?.response?.data?.error || err?.message || 'Times could not be loaded.', slots: [], timezone: '', hostName: '' });
    }
  };

  useEffect(() => { load(); }, []);


  return (
    <section className="border-t border-border bg-muted/40 px-4 py-3" aria-label="Choose an appointment time">
      <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{open ? 'Change your appointment' : 'Choose a time'}</p>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {open ? 'Your appointment is ' + (booking.slot_label || '') + '. Pick another published time to move it.' : 'Published times from ' + (state.hostName || 'the host') + '\u2019s calendar. You review everything before it is sent.'}
      </p>

      {state.loading && <p className="mt-3 flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />Checking published times…</p>}
      {state.error && (
        <div className="mt-3 space-y-2">
          <p role="alert" className="text-[11px] text-rose-600">{state.error}</p>
          <button type="button" className="flex items-center gap-1 text-xs underline" onClick={load}><RefreshCw className="h-3 w-3" />Try again</button>
        </div>
      )}

      {!state.loading && !state.error && (
        state.slots.length ? (
          <div className="mt-3 max-h-56 space-y-3 overflow-y-auto pr-1">
            {state.slots.map((slot, index) => {
              const day = dayOf(slot.start, state.timezone);
              const previous = index > 0 ? dayOf(state.slots[index - 1].start, state.timezone) : '';
              return (
                <div key={slot.start}>
                  {day !== previous && <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">{day}</p>}
                  <button type="button" disabled={busy} onClick={() => onPick(slot)}
                    className="mt-1 flex w-full items-center justify-between rounded-sm border border-border bg-background px-3 py-2 text-left text-xs transition-colors hover:border-foreground disabled:opacity-50">
                    <span>{slot.label}</span>
                  </button>
                </div>
              );
            })}
          </div>
        ) : <p className="mt-3 text-xs text-muted-foreground">No open times are published right now. The team will confirm a time with you instead.</p>
      )}

      {open && (
        <button type="button" disabled={busy} onClick={() => onCancelBooking(booking.id)}
          className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground underline disabled:opacity-50">
          <CalendarX2 className="h-3.5 w-3.5" />Cancel this appointment
        </button>
      )}
    </section>
  );
}