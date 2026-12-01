// Host calendar: connect a Microsoft 365 / Outlook calendar, set working hours and exceptions,
// publish availability, test the provider flow, confirm appointments, change or cancel them, and
// recover bookings that were waiting for the host. Provider tokens belong to the signed-in host.
import { createClientFromRequest } from '../../runtime/client.ts';
import { requestUser } from '../../shared/pilot.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { list } from '../../shared/bd.ts';
import {
  LIVE_BOOKING_IMPLEMENTED, BOOKING_STATES, SNAPSHOT_STALE_HOURS, buildSlots, calendarReadiness, connectionFor, connectionsFor,
  defaultHost, eventPayload, exceptionsFor, bookingsFor, logLeadActivity, provider, providerInfo, sendTemplate,
  settingsOf, slotLabel, validTimezone,
} from '../../shared/calendar.ts';

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const OPEN_STATES = ['pending', 'rescheduled'];

function connectionPayload(connection, exceptions = [], readiness = null) {
  const settings = settingsOf(connection);
  return {
    id: connection.id, host_email: connection.host_email, host_name: connection.host_name || '',
    provider: connection.provider || 'outlook', status: connection.status || 'disconnected',
    account_email: connection.account_email || '', account_name: connection.account_name || '',
    test_passed: connection.test_passed === true, tested_at: connection.tested_at || '', test_detail: connection.test_detail || '',
    snapshot_at: connection.snapshot_at || '', snapshot_state: connection.snapshot_state || 'never',
    snapshot_count: (connection.snapshot || []).length, snapshot_busy_count: Number(connection.snapshot_busy_count) || 0,
    connected_at: connection.connected_at || '', last_checked_at: connection.last_checked_at || '', last_error: connection.last_error || '',
    is_default: connection.is_default === true, settings,
    preview: (connection.snapshot || []).filter((slot) => Date.parse(slot) > Date.now()).slice(0, 12).map((slot) => ({ start: slot, label: slotLabel(slot, settings.timezone) })),
    exceptions: exceptions.map((row) => ({ id: row.id, date: row.date, kind: row.kind, start: row.start || '', end: row.end || '', note: row.note || '' })),
    readiness: readiness ? { live: readiness.live === true, reason: readiness.reason || '' } : undefined,
  };
}

function bookingPayload(booking) {
  return {
    id: booking.id, lead_id: booking.lead_id || '', state: booking.state, host_email: booking.host_email,
    slot_start: booking.slot_start, slot_end: booking.slot_end, previous_start: booking.previous_start || '',
    visitor_name: booking.visitor_name || '', visitor_email: booking.visitor_email || '', visitor_phone: booking.visitor_phone || '',
    service_label: booking.service_label || '', marker: booking.marker || '', event_link: booking.event_link || '',
    attempts: Number(booking.attempts) || 0, needs_attention: booking.needs_attention === true, last_error: booking.last_error || '',
    notification_state: booking.notification_state || '', cancel_reason: booking.cancel_reason || '',
    created_date: booking.created_date, booked_at: booking.booked_at || '', cancelled_at: booking.cancelled_at || '',
    slot_label: slotLabel(booking.slot_start, booking.timezone || 'Europe/London'),
  };
}

async function tokenFor(service) {
  const info = providerInfo();
  if (!info.configured) return { token: '', reason: 'Calendar connection is not set up for this assistant yet.' };
  try {
    const { accessToken } = await service.connectors.getCurrentAppUserConnection(info.connectorId);
    if (!accessToken) return { token: '', reason: 'Microsoft 365 did not return an access token. Connect the calendar again.' };
    return { token: accessToken, reason: '' };
  } catch (error) {
    return { token: '', reason: 'Sign in with the Microsoft 365 account that holds this calendar.', detail: clean(error?.message, 200) };
  }
}

async function markSnapshotStale(service, connection) {
  if (!connection?.id) return;
  await service.entities.CalendarConnection.update(connection.id, { snapshot_state: connection.snapshot?.length ? 'stale' : 'never' });
}

async function notify(service, workspace, booking, templateName, eventLabel) {
  const variables = {
    business_name: workspace.business_name || '',
    host_name: booking.host_name || booking.host_email || 'the team',
    visitor_name: booking.visitor_name || 'your visitor',
    visitor_email: booking.visitor_email || '',
    visitor_phone: booking.visitor_phone || '',
    service_label: booking.service_label || 'Specialist callback',
    slot_local: booking.slot_label || slotLabel(booking.slot_start, booking.timezone || 'Europe/London'),
    reference: booking.marker || '',
    change_note: eventLabel || '',
  };
  const host = await sendTemplate(service, { to: booking.host_email, templateName, variables });
  const visitor = booking.visitor_email
    ? await sendTemplate(service, { to: booking.visitor_email, templateName, variables })
    : { sent: false, reason: 'no_address' };
  return { host, visitor };
}

async function applyBooking(service, workspace, { token, connection, booking, actor }) {
  const open = OPEN_STATES.includes(booking.state);
  try {
    if (booking.state === 'cancelled') {
      if (booking.event_id) {
        try { await provider.deleteEvent(token, booking.event_id); } catch (error) { if (error?.status !== 404) throw error; }
        await service.entities.Booking.update(booking.id, { event_id: '', event_link: '', last_error: '', needs_attention: false, recovered_at: new Date().toISOString(), recovered_by: actor });
      }
      return { id: booking.id, ok: true, action: 'removed from the calendar' };
    }
    if (!open) return { id: booking.id, ok: true, action: 'no action needed' };
    let eventId = booking.event_id || '';
    if (!eventId) {
      // Never book twice: an event carrying this booking's marker already counts as the appointment.
      const from = new Date(Date.parse(booking.slot_start) - 4 * 3600000).toISOString();
      const to = new Date(Date.parse(booking.slot_end || booking.slot_start) + 4 * 3600000).toISOString();
      const nearby = await provider.eventsBetween(token, { from, to }).catch(() => []);
      const found = list(nearby).find((event) => booking.marker && (String(event?.subject || '') + ' ' + String(event?.bodyPreview || '')).includes(booking.marker));
      if (found) eventId = found.id;
    }
    if (eventId) {
      await provider.updateEvent(token, eventId, {
        subject: eventPayload({ booking }).subject,
        start: { dateTime: booking.slot_start, timeZone: 'UTC' },
        end: { dateTime: booking.slot_end, timeZone: 'UTC' },
      });
    } else {
      const created = await provider.createEvent(token, eventPayload({ booking, hostName: connection.host_name, businessName: workspace.business_name }));
      eventId = created?.id || '';
    }
    const notifications = await notify(service, workspace, booking, 'BookingConfirmed.html', booking.previous_start ? 'Moved from ' + slotLabel(booking.previous_start, booking.timezone || 'Europe/London') : '');
    await service.entities.Booking.update(booking.id, {
      state: 'booked', event_id: eventId, event_link: created_link(eventId), booked_at: booking.booked_at || new Date().toISOString(),
      previous_start: '', attempts: (Number(booking.attempts) || 0) + 1, last_error: '', needs_attention: false,
      recovered_at: new Date().toISOString(), recovered_by: actor,
      notification_state: [notifications.host.sent ? 'host notified' : 'host email failed', notifications.visitor.sent ? 'visitor emailed' : 'visitor email not sent: ' + (notifications.visitor.reason || '')].join(' · '),
      host_notified_at: notifications.host.sent ? new Date().toISOString() : booking.host_notified_at || '',
      visitor_notified_at: notifications.visitor.sent ? new Date().toISOString() : booking.visitor_notified_at || '',
    });
    await logLeadActivity(service, { workspace, leadId: booking.lead_id, actor, action: 'Appointment confirmed', detail: slotLabel(booking.slot_start, booking.timezone || 'Europe/London') });
    const conversation = booking.conversation_id ? await service.entities.Conversation.get(booking.conversation_id).catch(() => null) : null;
    if (conversation) await service.entities.Conversation.update(conversation.id, { bd_state: 'booked' });
    return { id: booking.id, ok: true, action: eventId ? 'appointment confirmed in the calendar' : 'confirmed' };
  } catch (error) {
    const attempts = (Number(booking.attempts) || 0) + 1;
    await service.entities.Booking.update(booking.id, {
      attempts, last_error: clean(error?.message || error, 240), needs_attention: attempts >= 3,
      recovered_at: new Date().toISOString(), recovered_by: actor,
    });
    return { id: booking.id, ok: false, action: 'could not reach the calendar', error: clean(error?.message || error, 200) };
  }
}

const created_link = (eventId) => (eventId ? 'https://outlook.office365.com/calendar/item/' + eventId : '');

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44, req);
    if (!user) return Response.json({ error: 'Sign in to manage the calendar.' }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const service = base44.asServiceRole;
    const auth = await authorizeWorkspace(base44, user, body.workspaceId);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });
    const workspace = auth.workspace;
    const me = clean(user.email, 200).toLowerCase();
    const action = clean(body.action, 40) || 'status';

    if (action === 'status') {
      const info = providerInfo();
      let mine = await connectionFor(service, workspace, me);
      if (mine.status === 'connected' && info.configured) {
        const probe = await tokenFor(service);
        if (!probe.token) {
          mine = await service.entities.CalendarConnection.update(mine.id, { status: 'error', last_error: probe.reason, last_checked_at: new Date().toISOString() });
        } else {
          try {
            const profile = await provider.profile(probe.token);
            mine = await service.entities.CalendarConnection.update(mine.id, {
              account_email: profile.email || mine.account_email, account_name: profile.name || mine.account_name,
              status: 'connected', last_error: '', last_checked_at: new Date().toISOString(),
            });
          } catch (error) {
            mine = await service.entities.CalendarConnection.update(mine.id, { status: 'error', last_error: 'The calendar account could not be read. Connect it again.', last_checked_at: new Date().toISOString() });
          }
        }
      }
      const readiness = await calendarReadiness(service, workspace.id);
      const exceptions = await exceptionsFor(service, workspace.id, me);
      const bookings = await bookingsFor(service, workspace.id, {}, 100);
      const pending = bookings.filter((row) => OPEN_STATES.includes(row.state));
      return Response.json({
        provider: { ...info, scopes: undefined },
        connection: connectionPayload(mine, exceptions, readiness),
        readiness: { live: readiness.live === true, reason: readiness.reason || '' },
        connections: (await connectionsFor(service, workspace.id)).map((row) => ({ host_email: row.host_email, host_name: row.host_name || '', status: row.status, test_passed: row.test_passed === true, snapshot_state: row.snapshot_state || 'never', is_default: row.is_default === true })),
        bookings: bookings.map(bookingPayload),
        pending: pending.length,
        stale_hours: SNAPSHOT_STALE_HOURS,
      });
    }

    if (action === 'saveSettings') {
      const mine = await connectionFor(service, workspace, me);
      const settings = settingsOf({ ...mine, ...body.settings, working_hours: body.settings?.working_hours });
      if (!settings.working_hours.length) return Response.json({ error: 'Add at least one working day before saving.' }, { status: 400 });
      if (body.settings?.timezone && !validTimezone(body.settings.timezone)) return Response.json({ error: 'Choose a valid time zone.' }, { status: 400 });
      const updated = await service.entities.CalendarConnection.update(mine.id, {
        host_name: clean(body.settings?.host_name, 120), timezone: settings.timezone, call_minutes: settings.call_minutes,
        buffer_minutes: settings.buffer_minutes, min_notice_hours: settings.min_notice_hours, horizon_days: settings.horizon_days,
        working_hours: settings.working_hours.map((row) => row.text), is_default: body.settings?.is_default !== false,
        snapshot_state: mine.snapshot?.length ? 'stale' : 'never',
      });
      if (body.settings?.is_default !== false) {
        for (const row of await connectionsFor(service, workspace.id)) {
          if (row.id !== updated.id && row.is_default) await service.entities.CalendarConnection.update(row.id, { is_default: false });
        }
      }
      return Response.json({ ok: true, connection: connectionPayload(updated, await exceptionsFor(service, workspace.id, me)) });
    }

    if (action === 'saveException') {
      const mine = await connectionFor(service, workspace, me);
      const date = clean(body.exception?.date, 10);
      const kind = body.exception?.kind === 'extra' ? 'extra' : 'unavailable';
      const start = clean(body.exception?.start, 5), end = clean(body.exception?.end, 5);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return Response.json({ error: 'Choose the date for this exception.' }, { status: 400 });
      if (kind === 'extra' && (!start || !end)) return Response.json({ error: 'Extra time needs a start and end time.' }, { status: 400 });
      const created = await service.entities.CalendarException.create({
        workspace_id: workspace.id, owner_email: workspace.owner_email, host_email: me, date, kind, start, end, note: clean(body.exception?.note, 160),
      });
      await markSnapshotStale(service, mine);
      return Response.json({ ok: true, exception: { id: created.id, date, kind, start, end, note: created.note || '' } });
    }

    if (action === 'deleteException') {
      const row = await service.entities.CalendarException.get(String(body.exceptionId || '')).catch(() => null);
      if (!row || row.workspace_id !== workspace.id || row.host_email !== me) return Response.json({ error: 'Exception not found.' }, { status: 404 });
      await service.entities.CalendarException.delete(row.id);
      await markSnapshotStale(service, await connectionFor(service, workspace, me));
      return Response.json({ ok: true });
    }

    if (action === 'disconnect') {
      const mine = await connectionFor(service, workspace, me);
      const updated = await service.entities.CalendarConnection.update(mine.id, {
        status: 'disconnected', account_email: '', account_name: '', test_passed: false, tested_at: '', test_detail: '',
        snapshot: [], snapshot_state: 'never', snapshot_at: '', disconnected_at: new Date().toISOString(), last_error: '',
      });
      return Response.json({ ok: true, connection: connectionPayload(updated) });
    }

    // Everything below reads or writes the signed-in host's own calendar.
    if (action === 'test' || action === 'publish') {
      const probe = await tokenFor(service);
      const mine = await connectionFor(service, workspace, me);
      if (!probe.token) {
        await service.entities.CalendarConnection.update(mine.id, { status: 'error', last_error: probe.reason, last_checked_at: new Date().toISOString() });
        return Response.json({ error: probe.reason, detail: probe.detail || '', needsConnection: true }, { status: 400 });
      }
      const profile = await provider.profile(probe.token).catch(() => null);
      if (!profile?.email) {
        await service.entities.CalendarConnection.update(mine.id, { status: 'error', last_error: 'The Microsoft 365 account could not be read.', last_checked_at: new Date().toISOString() });
        return Response.json({ error: 'The Microsoft 365 account could not be read. Connect it again.', needsConnection: true }, { status: 400 });
      }
      const settings = settingsOf(mine);
      const now = new Date();

      if (action === 'test') {
        const start = new Date(now.getTime() + 3600000);
        const end = new Date(start.getTime() + settings.call_minutes * 60000);
        let eventId = '';
        try {
          const events = await provider.busy(probe.token, { from: now.toISOString(), to: new Date(now.getTime() + 7 * 86400000).toISOString() });
          const created = await provider.createEvent(probe.token, {
            subject: 'Assistant calendar check', body: { contentType: 'Text', content: 'Created by the assistant to prove the calendar connection, then removed.' },
            start: { dateTime: start.toISOString(), timeZone: 'UTC' }, end: { dateTime: end.toISOString(), timeZone: 'UTC' },
          });
          eventId = created?.id || '';
          if (!eventId) throw new Error('The calendar did not return the created appointment.');
          await provider.updateEvent(probe.token, eventId, { subject: 'Assistant calendar check (updated)' });
          await provider.deleteEvent(probe.token, eventId);
          eventId = '';
          const detail = 'Read ' + events.length + ' existing appointments and created, updated and removed a test appointment in ' + profile.email + '.';
          const updated = await service.entities.CalendarConnection.update(mine.id, {
            status: 'connected', account_email: profile.email, account_name: profile.name, test_passed: true, tested_at: new Date().toISOString(),
            test_detail: detail, last_error: '', last_checked_at: new Date().toISOString(),
          });
          return Response.json({ ok: true, tested: true, detail, connection: connectionPayload(updated, await exceptionsFor(service, workspace.id, me)) });
        } catch (error) {
          if (eventId) await provider.deleteEvent(probe.token, eventId).catch(() => null);
          const detail = 'The provider test failed: ' + clean(error?.message || error, 200);
          const updated = await service.entities.CalendarConnection.update(mine.id, {
            status: 'error', test_passed: false, tested_at: new Date().toISOString(), test_detail: detail, last_error: detail,
          });
          return Response.json({ error: 'The calendar test did not complete.', detail, connection: connectionPayload(updated) }, { status: 400 });
        }
      }

      const from = now.toISOString();
      const to = new Date(now.getTime() + settings.horizon_days * 86400000).toISOString();
      const busy = await provider.busy(probe.token, { from, to });
      const exceptions = await exceptionsFor(service, workspace.id, me);
      const slots = buildSlots({ connection: mine, exceptions, busy, now });
      const updated = await service.entities.CalendarConnection.update(mine.id, {
        status: 'connected', account_email: profile.email, account_name: profile.name,
        snapshot: slots, snapshot_at: now.toISOString(), snapshot_state: 'fresh', snapshot_busy_count: busy.length,
        last_checked_at: now.toISOString(), last_error: '',
      });
      return Response.json({
        ok: true, published: slots.length,
        detail: slots.length ? 'Published ' + slots.length + ' open times from ' + profile.email + '.' : 'No open times in the next ' + settings.horizon_days + ' days. Check the working hours and your calendar.',
        connection: connectionPayload(updated, exceptions),
        preview: slots.slice(0, 12).map((slot) => ({ start: slot, label: slotLabel(slot, settings.timezone) })),
      });
    }

    if (!LIVE_BOOKING_IMPLEMENTED && ['commit', 'recover', 'cancel', 'reschedule'].includes(action)) {
      return Response.json({ error: 'Appointment changes are not enabled until live calendar integration and conflict/recovery verification are complete.' }, { status: 503 });
    }

    if (action === 'commit' || action === 'recover') {
      const probe = await tokenFor(service);
      if (!probe.token) return Response.json({ error: probe.reason, detail: probe.detail || '', needsConnection: true }, { status: 400 });
      const mine = await connectionFor(service, workspace, me);
      if (mine.status !== 'connected') return Response.json({ error: 'Connect the calendar before confirming appointments.', needsConnection: true }, { status: 400 });
      const rows = (await bookingsFor(service, workspace.id, { host_email: me }, 200)).filter((row) => OPEN_STATES.includes(row.state) || row.state === 'cancelled');
      const results = [];
      for (let index = 0; index < rows.length; index += 5) {
        const chunk = rows.slice(index, index + 5);
        const settled = await Promise.allSettled(chunk.map((booking) => applyBooking(service, workspace, { token: probe.token, connection: mine, booking, actor: me })));
        settled.forEach((entry) => results.push(entry.status === 'fulfilled' ? entry.value : { ok: false, action: 'failed', error: clean(entry.reason?.message, 160) }));
      }
      const bookings = await bookingsFor(service, workspace.id, {}, 100);
      return Response.json({ ok: true, results, bookings: bookings.map(bookingPayload), pending: bookings.filter((row) => OPEN_STATES.includes(row.state)).length });
    }

    if (action === 'cancel' || action === 'reschedule') {
      const booking = await service.entities.Booking.get(String(body.bookingId || '')).catch(() => null);
      if (!booking || booking.workspace_id !== workspace.id) return Response.json({ error: 'Appointment not found.' }, { status: 404 });
      if (booking.host_email !== me) return Response.json({ error: 'This appointment belongs to another host calendar.' }, { status: 403 });
      const mine = await connectionFor(service, workspace, me);
      const probe = await tokenFor(service);

      if (action === 'cancel') {
        if (probe.token && booking.event_id) {
          try { await provider.deleteEvent(probe.token, booking.event_id); } catch (error) { if (error?.status !== 404) return Response.json({ error: 'The calendar appointment could not be removed.', detail: clean(error?.message, 200) }, { status: 400 }); }
        }
        const reason = clean(body.reason, 200) || 'Cancelled by ' + me;
        const updated = await service.entities.Booking.update(booking.id, {
          state: 'cancelled', event_id: '', event_link: '', cancelled_at: new Date().toISOString(), cancelled_by: me, cancel_reason: reason,
          needs_attention: false, recovered_at: new Date().toISOString(), recovered_by: me,
        });
        await logLeadActivity(service, { workspace, leadId: booking.lead_id, actor: me, action: 'Appointment cancelled', detail: reason });
        await markSnapshotStale(service, mine);
        const notification = await notify(service, workspace, { ...booking, slot_label: slotLabel(booking.slot_start, booking.timezone || 'Europe/London') }, 'BookingChanged.html', 'Cancelled: ' + reason);
        await service.entities.Booking.update(booking.id, { notification_state: notification.host.sent ? 'host notified' : 'host email failed' });
        return Response.json({ ok: true, booking: bookingPayload(updated) });
      }

      const slotStart = new Date(String(body.slotStart || ''));
      if (!Number.isFinite(slotStart.getTime())) return Response.json({ error: 'Choose a valid time.' }, { status: 400 });
      const settings = settingsOf(mine);
      const slotEnd = new Date(slotStart.getTime() + settings.call_minutes * 60000);
      const patch = { previous_start: booking.slot_start, slot_start: slotStart.toISOString(), slot_end: slotEnd.toISOString(), timezone: settings.timezone, call_minutes: settings.call_minutes };
      if (probe.token && booking.event_id) {
        try {
          await provider.updateEvent(probe.token, booking.event_id, { start: { dateTime: slotStart.toISOString(), timeZone: 'UTC' }, end: { dateTime: slotEnd.toISOString(), timeZone: 'UTC' } });
          patch.state = 'booked';
        } catch (error) {
          return Response.json({ error: 'The calendar appointment could not be moved.', detail: clean(error?.message, 200) }, { status: 400 });
        }
      } else if (!booking.event_id) {
        patch.state = open_or(booking.state);
      }
      const updated = await service.entities.Booking.update(booking.id, { ...patch, needs_attention: false, last_error: '' });
      await logLeadActivity(service, { workspace, leadId: booking.lead_id, actor: me, action: 'Appointment moved', detail: slotLabel(updated.slot_start, settings.timezone) });
      await markSnapshotStale(service, mine);
      const notification = await notify(service, workspace, { ...updated, slot_label: slotLabel(updated.slot_start, settings.timezone) }, 'BookingChanged.html', 'Moved to ' + slotLabel(updated.slot_start, settings.timezone));
      await service.entities.Booking.update(booking.id, { notification_state: notification.host.sent ? 'host notified' : 'host email failed' });
      return Response.json({ ok: true, booking: bookingPayload(updated) });
    }

    if (action === 'availability') {
      const mine = await connectionFor(service, workspace, me);
      const exceptions = await exceptionsFor(service, workspace.id, me);
      const settings = settingsOf(mine);
      const slots = (mine.snapshot || []).filter((slot) => Date.parse(slot) > Date.now()).slice(0, 40).map((slot) => ({ start: slot, label: slotLabel(slot, settings.timezone) }));
      return Response.json({ ok: true, timezone: settings.timezone, slots, snapshot_at: mine.snapshot_at || '', snapshot_state: mine.snapshot_state || 'never', exceptions: exceptions.length });
    }

    return Response.json({ error: 'Unsupported request.' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: 'The calendar request could not be completed.', detail: String(error?.message || error) }, { status: 500 });
  }
}

const open_or = (state) => (BOOKING_STATES.includes(state) && state === 'booked' ? 'booked' : 'rescheduled');