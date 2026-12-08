// Durable recovery for appointments. Runs on a schedule without a host signed in, so it only does
// what needs no calendar token: it retires availability that can no longer be trusted, and it tells
// the host about appointments still waiting to be confirmed, and about ones that need removing.
import { createClientFromRequest } from '../../runtime/client.ts';
import { list } from '../../shared/bd.ts';
import { PENDING_GRACE_MINUTES, SNAPSHOT_STALE_HOURS, sendTemplate, slotLabel } from '../../shared/calendar.ts';

const OPEN_STATES = ['pending', 'rescheduled'];
const REMIND_AFTER_MINUTES = PENDING_GRACE_MINUTES;
const MAX_ROWS = 400;

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await base44.auth.me().catch((error) => (error?.status === 401 ? null : Promise.reject(error)));
    if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });
    if (user.role !== 'admin') return Response.json({ error: 'You do not have access to this.' }, { status: 403 });
    const service = base44.asServiceRole;
    const now = Date.now();
    const summary = { snapshots_retired: 0, hosts_reminded: 0, bookings_flagged: 0, cancellations_pending: 0 };

    // 1. Availability published from a calendar nobody has refreshed cannot be promised to visitors.
    const connections = list(await service.entities.CalendarConnection.filter({ snapshot_state: 'fresh' }, '-snapshot_at', MAX_ROWS));
    for (const connection of connections) {
      const stamp = Date.parse(connection.snapshot_at || '');
      if (!Number.isFinite(stamp) || now - stamp > SNAPSHOT_STALE_HOURS * 3600000) {
        await service.entities.CalendarConnection.update(connection.id, { snapshot_state: 'stale' });
        summary.snapshots_retired += 1;
      }
    }

    // 2. Appointments waiting for the host beyond the grace period are surfaced to that host.
    const open = list(await service.entities.Booking.filter({ state: { $in: OPEN_STATES } }, '-slot_start', MAX_ROWS));
    const grouped = new Map();
    for (const booking of open) {
      const age = now - Date.parse(booking.created_date || '');
      if (!Number.isFinite(age) || age < REMIND_AFTER_MINUTES * 60000) continue;
      const reminded = String(booking.notification_state || '').includes('reminder sent');
      if (!reminded && Date.parse(booking.slot_start) > now) {
        const key = booking.host_email + '|' + booking.workspace_id;
        if (!grouped.has(key)) grouped.set(key, []);
        grouped.get(key).push(booking);
      }
      if (!booking.needs_attention && Number(booking.attempts) >= 3) {
        await service.entities.Booking.update(booking.id, { needs_attention: true });
        summary.bookings_flagged += 1;
      }
    }
    for (const [key, bookings] of grouped) {
      const [hostEmail, workspaceId] = key.split('|');
      const workspace = await service.entities.Workspace.get(workspaceId).catch(() => null);
      if (!workspace) continue;
      const first = bookings[0];
      const sent = await sendTemplate(service, {
        to: hostEmail, templateName: 'BookingAttention.html',
        variables: {
          business_name: workspace.business_name || '', host_name: hostEmail, visitor_name: first.visitor_name || 'a visitor',
          visitor_email: first.visitor_email || '', visitor_phone: first.visitor_phone || '', service_label: first.service_label || 'Specialist callback',
          slot_local: slotLabel(first.slot_start, first.timezone || 'Europe/London'), reference: first.marker || '',
          pending_count: String(bookings.length), oldest_slot: slotLabel(bookings.map((row) => row.slot_start).sort()[0], first.timezone || 'Europe/London'),
        },
      });
      for (const booking of bookings) {
        await service.entities.Booking.update(booking.id, {
          notification_state: [booking.notification_state, sent.sent ? 'reminder sent' : 'reminder not sent'].filter(Boolean).join(' · '),
          host_notified_at: sent.sent ? new Date().toISOString() : booking.host_notified_at || '',
        });
      }
      if (sent.sent) summary.hosts_reminded += 1;
    }

    // 3. A cancelled appointment whose event is still in the host's calendar needs the host's own hand.
    const cancelled = list(await service.entities.Booking.filter({ state: 'cancelled', needs_attention: true }, '-cancelled_at', MAX_ROWS));
    summary.cancellations_pending = cancelled.filter((booking) => booking.event_id).length;

    return Response.json({ ok: true, summary, ran_at: new Date().toISOString() });
  } catch (error) {
    return Response.json({ error: 'Recovery could not complete.', detail: String(error?.message || error) }, { status: 500 });
  }
}