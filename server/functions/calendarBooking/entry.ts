// Visitor-facing appointment flow: published open times, review and confirmation, change and cancel.
// The visitor session that owns the conversation is the only authority accepted here.
import { createClientFromRequest } from '../../runtime/client.ts';
import { findWorkspaceByKey } from '../../shared/access.ts';
import { digestToken, widgetAccess } from '../../shared/guardrails.ts';
import {HANDOFF_SCOPE_REQUIRED,hasApprovedHandoff} from '../../shared/approved-scope.ts';
import { activeConfig, list } from '../../shared/bd.ts';
import { deliverClosing } from '../../shared/closing-message.ts';
import {
  APPOINTMENT_GOODBYE, LIVE_BOOKING_IMPLEMENTED, bookingsFor, buildSlots, connectionFor, defaultHost, exceptionsFor, idempotencyKey, logLeadActivity,
  markerFor, sendTemplate, settingsOf, slotLabel as formattedSlot, snapshotFresh, validTimezone,
} from '../../shared/calendar.ts';

const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const OPEN_STATES = ['pending', 'rescheduled'];
const MAX_BOOKINGS_PER_CONVERSATION = 5;

async function openConversation(service, workspace, body) {
  const conversation = await service.entities.Conversation.get(String(body.conversationId || '')).catch(() => null);
  if (!conversation || conversation.workspace_id !== workspace.id) return { error: 'Start a conversation before choosing a time.', status: 403 };
  if ((conversation.access_version || '') !== (workspace.access_version || '')) return { error: 'This chat session has expired. Start a new conversation.', status: 403 };
  if (conversation.session_digest !== await digestToken(String(body.sessionToken || ''))) return { error: 'This chat session has expired. Start a new conversation.', status: 403 };
  if (!Number.isFinite(Date.parse(conversation.expires_at)) || Date.parse(conversation.expires_at) <= Date.now()) return { error: 'This chat session has expired. Start a new conversation.', status: 403 };
  return { conversation };
}

// The host whose calendar is offered: the lead's named owner first, then the workspace default.
async function resolveHost(service, workspace, preferredHost) {
  const host = await defaultHost(service, workspace.id, preferredHost);
  if (!host) return { error: 'No host calendar is published yet. The team will be in touch to arrange a time.' };
  const readinessLive = host.status === 'connected' && host.test_passed === true && snapshotFresh(host);
  if (!readinessLive) return { error: 'Live times are not available right now. The team will confirm a time with you.' };
  return { host, settings: settingsOf(host) };
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const body = await req.json().catch(() => ({}));
    const service = base44.asServiceRole;
    const workspace = await findWorkspaceByKey(base44, body.key);
    if (!workspace || workspace.status !== 'active') return Response.json({ error: 'Assistant unavailable.' }, { status: 403 });
    if (!await widgetAccess(base44, workspace, req, body.hostOrigin, body._pilotSession)) return Response.json({ error: 'Assistant unavailable.' }, { status: 403 });
    const opened = await openConversation(service, workspace, body);
    if (opened.error) return Response.json({ error: opened.error }, { status: opened.status });
    const conversation = opened.conversation;
    const slotLabel = (start, zone) => formattedSlot(start, zone, workspace.time_format);
    if (!LIVE_BOOKING_IMPLEMENTED) return Response.json({ error: 'Live calendar booking is not enabled. Please save a callback request; the team will confirm a time.', mode: 'callback_request' }, { status: 503 });
    const action = clean(body.action, 20) || 'slots';
    if (['slots','confirm'].includes(action)&&!await hasApprovedHandoff(service,workspace,conversation)) return Response.json({error:HANDOFF_SCOPE_REQUIRED},{status:403});
    const config = await activeConfig(service, workspace.id, conversation.bd_version || 0);
    const bookingCount = (await bookingsFor(service, workspace.id, { conversation_id: conversation.id }, 20)).length;
    if (bookingCount >= MAX_BOOKINGS_PER_CONVERSATION) return Response.json({ error: 'This chat has reached its appointment limit. Please contact the team.' }, { status: 429 });

    if (action === 'slots') {
      const resolved = await resolveHost(service, workspace, body.hostEmail || config?.meta?.host_email || '');
      if (resolved.error) return Response.json({ error: resolved.error }, { status: 400 });
      const host = resolved.host;
      const settings = resolved.settings;
      const open = (host.snapshot || []).filter((slot) => Date.parse(slot) > Date.now() + settings.min_notice_hours * 3600000).slice(0, 24);
      return Response.json({
        ok: true, host_name: host.host_name || 'the team', timezone: settings.timezone, call_minutes: settings.call_minutes,
        service_label: config?.meta?.service_label || 'Specialist callback',
        slots: open.map((slot) => ({ start: slot, label: slotLabel(slot, settings.timezone) })),
        published_at: host.snapshot_at || '',
      });
    }

    const lead = body.leadId ? await service.entities.LeadRequest.get(String(body.leadId)).catch(() => null) : null;
    if (!lead || lead.workspace_id !== workspace.id) return Response.json({ error: 'Send your details before choosing a time.' }, { status: 400 });
    if (lead.conversation_id !== conversation.id && !(lead.conversation_ids || []).includes(conversation.id)) return Response.json({ error: 'That request belongs to another conversation.' }, { status: 403 });

    if (action === 'confirm') {
      const resolved = await resolveHost(service, workspace, lead.owner_host || config?.meta?.host_email || '');
      if (resolved.error) return Response.json({ error: resolved.error }, { status: 400 });
      const host = resolved.host;
      const slotStart = new Date(String(body.slotStart || ''));
      if (!Number.isFinite(slotStart.getTime())) return Response.json({ error: 'Choose a time from the list.' }, { status: 400 });
      if (!(host.snapshot || []).includes(slotStart.toISOString())) return Response.json({ error: 'That time is no longer published. Please choose another.' }, { status: 409 });
      if (slotStart.getTime() < Date.now() + settingsOf(host).min_notice_hours * 3600000) return Response.json({ error: 'That time is too soon. Please choose another.' }, { status: 409 });
      const key = idempotencyKey({ workspaceId: workspace.id, hostEmail: host.host_email, slotStart: slotStart.toISOString(), leadId: lead.id });
      const existing = list(await service.entities.Booking.filter({ workspace_id: workspace.id, idempotency_key: key }, '-created_date', 5))[0] || null;
      if (existing) {
        return Response.json({ ok: true, duplicate: true, bookingId: existing.id, state: existing.state, timezone: existing.timezone,
          slot_label: slotLabel(existing.slot_start, existing.timezone || 'Europe/London'), host_name: host.host_name || 'the team',
          message: confirmationText(slotLabel, existing, host) });
      }
      const settings = settingsOf(host);
      const slotEnd = new Date(slotStart.getTime() + settings.call_minutes * 60000);
      const open = list(await service.entities.Booking.filter({ workspace_id: workspace.id, lead_id: lead.id, state: { $in: OPEN_STATES } }, '-created_date', 5))[0] || null;
      const fields = {
        host_email: host.host_email, provider: host.provider || 'outlook', lead_id: lead.id, conversation_id: conversation.id,
        slot_start: slotStart.toISOString(), slot_end: slotEnd.toISOString(), timezone: settings.timezone, call_minutes: settings.call_minutes,
        service_label: config?.meta?.service_label || 'Specialist callback', visitor_name: lead.name || '', visitor_email: lead.email || '',
        visitor_phone: lead.phone || '', notes: clean(lead.need || lead.details, 500), marker: markerFor(key), idempotency_key: key,
        state: 'pending', attempts: 0, needs_attention: false, last_error: '',
      };
      // A lead keeps one live appointment: choosing another time moves it instead of adding a second.
      const booking = open
        ? await service.entities.Booking.update(open.id, { ...fields, previous_start: open.slot_start, state: open.event_id ? 'rescheduled' : 'pending' })
        : await service.entities.Booking.create({ workspace_id: workspace.id, owner_email: workspace.owner_email, ...fields });
      await logLeadActivity(service, { workspace, leadId: lead.id, actor: lead.email || 'visitor', action: open ? 'Appointment changed by visitor' : 'Appointment time reserved', detail: slotLabel(booking.slot_start, settings.timezone) });
      await service.entities.Conversation.update(conversation.id, { bd_state: 'booking_pending', bd_booking_requested: true, lead_id: lead.id });
      const notice = await sendTemplate(service, {
        to: host.host_email, templateName: 'BookingAttention.html',
        variables: { business_name: workspace.business_name || '', host_name: host.host_name || host.host_email, visitor_name: lead.name || 'a visitor',
          visitor_email: lead.email || '', visitor_phone: lead.phone || '', service_label: fields.service_label,
          slot_local: slotLabel(slotStart, settings.timezone), reference: fields.marker, pending_count: '1' },
      });
      await service.entities.Booking.update(booking.id, {
        notification_state: 'awaiting host confirmation' + (notice.sent ? ' · host notified' : ' · host email failed'),
        host_notified_at: notice.sent ? new Date().toISOString() : '',
      });
      // 6.1.1: the business's optional closing message, once per lead, after the booking is reserved.
      const closing = await deliverClosing(service, { workspace, conversation, config, kind: 'booking', id: lead.id, channel: 'text' });
      return Response.json({ ok: true, bookingId: booking.id, state: booking.state, timezone: settings.timezone,
        slot_label: slotLabel(booking.slot_start, settings.timezone), host_name: host.host_name || 'the team', reference: fields.marker,
        message: confirmationText(slotLabel, booking, host), ...(closing ? { closing } : {}) });
    }

    const booking = body.bookingId ? await service.entities.Booking.get(String(body.bookingId)).catch(() => null) : null;
    if (!booking || booking.workspace_id !== workspace.id || booking.lead_id !== lead.id) return Response.json({ error: 'Appointment not found.' }, { status: 404 });

    if (action === 'change') {
      if (booking.state === 'cancelled') return Response.json({ error: 'This appointment was cancelled. Please choose a new time.' }, { status: 409 });
      const resolved = await resolveHost(service, workspace, booking.host_email);
      if (resolved.error) return Response.json({ error: resolved.error }, { status: 400 });
      const host = resolved.host;
      const slotStart = new Date(String(body.slotStart || ''));
      if (!Number.isFinite(slotStart.getTime()) || !(host.snapshot || []).includes(slotStart.toISOString())) return Response.json({ error: 'That time is no longer published. Please choose another.' }, { status: 409 });
      const settings = settingsOf(host);
      const slotEnd = new Date(slotStart.getTime() + settings.call_minutes * 60000);
      const key = idempotencyKey({ workspaceId: workspace.id, hostEmail: host.host_email, slotStart: slotStart.toISOString(), leadId: lead.id });
      const updated = await service.entities.Booking.update(booking.id, {
        previous_start: booking.slot_start, slot_start: slotStart.toISOString(), slot_end: slotEnd.toISOString(), timezone: settings.timezone,
        state: booking.event_id ? 'rescheduled' : 'pending', idempotency_key: key, marker: markerFor(key), needs_attention: false, last_error: '',
      });
      await logLeadActivity(service, { workspace, leadId: lead.id, actor: lead.email || 'visitor', action: 'Appointment moved by visitor', detail: slotLabel(slotStart, settings.timezone) });
      const notice = await sendTemplate(service, {
        to: host.host_email, templateName: 'BookingChanged.html',
        variables: { business_name: workspace.business_name || '', host_name: host.host_name || host.host_email, visitor_name: lead.name || 'a visitor',
          visitor_email: lead.email || '', visitor_phone: lead.phone || '', service_label: booking.service_label || '',
          slot_local: slotLabel(slotStart, settings.timezone), reference: updated.marker,
          change_note: 'Moved by the visitor from ' + slotLabel(booking.slot_start, settings.timezone) },
      });
      await service.entities.Booking.update(booking.id, { notification_state: notice.sent ? 'host notified · change requested' : 'change requested · host email failed' });
      return Response.json({ ok: true, bookingId: booking.id, state: updated.state, slot_label: slotLabel(slotStart, settings.timezone),
        host_name: host.host_name || 'the team', message: 'Your appointment is now ' + slotLabel(slotStart, settings.timezone) + '. ' + (host.host_name || 'The team') + ' confirms it on their calendar.' });
    }

    if (action === 'cancel') {
      if (booking.state === 'cancelled') return Response.json({ ok: true, state: 'cancelled', message: 'This appointment is already cancelled.' });
      const reason = clean(body.reason, 200) || 'Cancelled by the visitor';
      const updated = await service.entities.Booking.update(booking.id, {
        state: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: 'visitor', cancel_reason: reason, needs_attention: booking.event_id ? true : false,
      });
      await logLeadActivity(service, { workspace, leadId: lead.id, actor: lead.email || 'visitor', action: 'Appointment cancelled by visitor', detail: reason });
      if (booking.host_email) {
        const notice = await sendTemplate(service, {
          to: booking.host_email, templateName: 'BookingChanged.html',
          variables: { business_name: workspace.business_name || '', host_name: booking.host_email, visitor_name: lead.name || 'a visitor',
            visitor_email: lead.email || '', visitor_phone: lead.phone || '', service_label: booking.service_label || '',
            slot_local: slotLabel(booking.slot_start, booking.timezone || 'Europe/London'), reference: booking.marker,
            change_note: 'Cancelled by the visitor' + (booking.event_id ? '. Remove it from your calendar.' : '') },
        });
        await service.entities.Booking.update(booking.id, { notification_state: notice.sent ? 'host notified · cancelled' : 'cancelled · host email failed' });
      }
      await service.entities.Conversation.update(conversation.id, { bd_state: 'requested' });
      return Response.json({ ok: true, state: 'cancelled', message: 'Your appointment is cancelled. You can ask for another time whenever you like.' });
    }

    return Response.json({ error: 'Unsupported request.' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: 'That appointment request could not be completed.' }, { status: 500 });
  }
}

// The visitor is told exactly what is true: the time is held, and the host confirms it from their calendar.
function confirmationText(slotLabel, booking, host) {
  const who = host.host_name || 'the team';
  if (booking.state === 'booked') return 'Your appointment with ' + who + ' is confirmed for ' + slotLabel(booking.slot_start, booking.timezone || 'Europe/London') + '. ' + APPOINTMENT_GOODBYE;
  return 'Your time is reserved: ' + slotLabel(booking.slot_start, booking.timezone || 'Europe/London') + ' with ' + who + '. ' + who + ' confirms it from their calendar and you receive the invitation.';
}
