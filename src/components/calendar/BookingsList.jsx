import { CalendarCheck, CircleSlash, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {formatDateTime} from '@/lib/format';

const STATES = {
  pending: { label: 'Awaiting your calendar', variant: 'secondary' },
  rescheduled: { label: 'Move to apply', variant: 'secondary' },
  booked: { label: 'In your calendar', variant: 'default' },
  cancelled: { label: 'Cancelled', variant: 'outline' },
  failed: { label: 'Failed', variant: 'destructive' },
};

const when = (booking) => booking.slot_label || formatDateTime(booking.slot_start);

export default function BookingsList({ bookings = [], pending, busy, onCommit, onCancel }) {
  const needsHost = bookings.filter((booking) => ['pending', 'rescheduled'].includes(booking.state) || (booking.state === 'cancelled' && booking.needs_attention));

  return (
    <section className="space-y-4 rounded-sm border border-border p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-heading text-sm uppercase tracking-[0.18em] text-muted-foreground">Appointments</h3>
          <p className="mt-2 max-w-2xl text-xs text-muted-foreground">Automatic booking is not enabled yet. Callback requests are available in Leads; appointments will appear here once the live booking checks are complete.</p>
        </div>
        <Button size="sm" disabled={!!busy || !needsHost.length} onClick={onCommit}>
          <CalendarCheck className="mr-1.5 h-4 w-4" />{busy === 'commit' ? 'Working through the calendar…' : 'Confirm ' + needsHost.length + ' appointment' + (needsHost.length === 1 ? '' : 's')}
        </Button>
      </div>

      {pending > 0 && <p className="flex items-center gap-2 rounded-sm border border-border bg-muted/40 p-3 text-xs"><TriangleAlert className="h-4 w-4 shrink-0" />{pending} appointment{pending === 1 ? '' : 's'} waiting for a host calendar.</p>}

      {!bookings.length && <p className="rounded-sm border border-dashed border-border p-4 text-sm text-muted-foreground">No appointments yet. Callback requests are shown in Leads.</p>}

      {bookings.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
              <tr><th className="py-2">Visitor</th><th className="py-2">Time</th><th className="py-2">State</th><th className="py-2">Notes</th><th className="py-2" /></tr>
            </thead>
            <tbody>
              {bookings.map((booking) => (
                <tr key={booking.id} className="border-t border-border align-top">
                  <td className="py-3">
                    <p>{booking.visitor_name || 'Visitor'}</p>
                    <p className="text-xs text-muted-foreground">{booking.visitor_email || booking.visitor_phone || 'No contact'}</p>
                  </td>
                  <td className="py-3">{when(booking)}{booking.previous_start ? <p className="text-xs text-muted-foreground">moved from {formatDateTime(booking.previous_start)}</p> : null}</td>
                  <td className="py-3"><Badge variant={STATES[booking.state]?.variant || 'secondary'}>{STATES[booking.state]?.label || booking.state}</Badge></td>
                  <td className="py-3 max-w-[260px] text-xs text-muted-foreground">
                    {booking.needs_attention && <span className="flex items-center gap-1 text-destructive"><CircleSlash className="h-3 w-3" />Needs your attention</span>}
                    {booking.notification_state && <span className="block">{booking.notification_state}</span>}
                    {booking.last_error && <span className="block">{booking.last_error}</span>}
                    {booking.reference || booking.marker ? <span className="block">Ref {booking.marker}</span> : null}
                  </td>
                  <td className="py-3 text-right">
                    {booking.state !== 'cancelled' && (
                      <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => onCancel(booking.id, 'Cancelled by the host')}>Cancel</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}