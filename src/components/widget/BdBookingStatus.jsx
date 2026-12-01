import { CalendarClock } from 'lucide-react';

const STATE_TEXT = {
  pending: 'Reserved — waiting for the host calendar',
  rescheduled: 'Move requested — waiting for the host calendar',
  booked: 'Confirmed in the host calendar',
};

export default function BdBookingStatus({ booking, busy, onChange, onCancel }) {
  if (!booking) return null;
  const open = ['pending', 'rescheduled', 'booked'].includes(booking.state);
  return (
    <section className="border-t border-border bg-background px-4 py-2" aria-label="Your appointment">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.16em] text-muted-foreground"><CalendarClock className="h-3.5 w-3.5" />Your appointment</p>
          <p className="mt-1 truncate text-xs">{booking.slot_label}</p>
          <p className="text-[11px] text-muted-foreground">{STATE_TEXT[booking.state] || 'Cancelled'}</p>
        </div>
        {open && (
          <div className="flex shrink-0 gap-2">
            <button type="button" disabled={busy} onClick={onChange} className="text-xs underline disabled:opacity-50">Change</button>
            <button type="button" disabled={busy} onClick={onCancel} className="text-xs text-muted-foreground underline disabled:opacity-50">Cancel</button>
          </div>
        )}
      </div>
    </section>
  );
}