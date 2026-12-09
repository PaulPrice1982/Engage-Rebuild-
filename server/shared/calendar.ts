// Host calendars: per-host Microsoft 365 / Outlook authorization, availability snapshots, idempotent
// booking, change and cancel, and recovery. A provider token is only reachable while its host is the
// signed-in caller, so visitor-facing availability is served from a snapshot the host publishes from
// their own calendar, and appointments reach the calendar when the host is next active.
import { list } from './bd.ts';

// Release gate: cached availability and host-initiated writes cannot satisfy live booking.
// Enable only after server credential access, atomic holds, live rechecks and recovery pass testing.
export const LIVE_BOOKING_IMPLEMENTED = false;
export const OUTLOOK_SCOPES = ['offline_access', 'User.Read', 'Calendars.ReadWrite'];
export const GRAPH = 'https://graph.microsoft.com/v1.0';
export const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const DEFAULT_HOURS = ['1:09:00-17:00', '2:09:00-17:00', '3:09:00-17:00', '4:09:00-17:00', '5:09:00-17:00'];
export const SNAPSHOT_STALE_HOURS = 36;
export const PENDING_GRACE_MINUTES = 60;
export const SLOT_LIMIT = 160;
export const BOOKING_STATES = ['pending', 'booked', 'rescheduled', 'cancelled', 'failed'];
export const MARKER_PREFIX = 'KB-';

export function connectorId() {
  try { return String(process.env.OUTLOOK_CONNECTOR_ID || ''); } catch { return ''; }
}

export function providerInfo() {
  const id = connectorId();
  return { liveBookingImplemented: LIVE_BOOKING_IMPLEMENTED, id: 'outlook', name: 'Microsoft 365 / Outlook', account: 'Microsoft 365 calendar', scopes: OUTLOOK_SCOPES, connectorId: id, configured: !!id && !!process.env.MICROSOFT_CLIENT_ID && !!process.env.MICROSOFT_CLIENT_SECRET };
}

// ---------------------------------------------------------------- time helpers

const pad = (value) => String(value).padStart(2, '0');

export function zoneParts(date, timeZone) {
  const parts = {};
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  for (const part of formatter.formatToParts(date)) if (part.type !== 'literal') parts[part.type] = part.value;
  const hour = Number(parts.hour) % 24;
  const date$ = parts.year + '-' + parts.month + '-' + parts.day;
  return {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour, minute: Number(parts.minute),
    date: date$, minutes: hour * 60 + Number(parts.minute),
    weekday: new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))).getUTCDay(),
  };
}

function zoneOffsetMs(date, timeZone) {
  const parts = zoneParts(date, timeZone);
  const stamp = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  return stamp - Math.floor(date.getTime() / 60000) * 60000;
}

export function zonedToUtc({ year, month, day, minutes }, timeZone) {
  const guess = Date.UTC(year, month - 1, day, 0, minutes);
  let stamp = guess - zoneOffsetMs(new Date(guess), timeZone);
  stamp = guess - zoneOffsetMs(new Date(stamp), timeZone);
  return new Date(stamp);
}

export function validTimezone(value) {
  const clean = String(value || '').trim().slice(0, 60);
  try { new Intl.DateTimeFormat('en-GB', { timeZone: clean }); return clean; } catch { return ''; }
}

export const APPOINTMENT_GOODBYE = 'Thanks for booking. Goodbye!';

export function slotLabel(iso, timeZone, timeFormat='12') {
  try {
    const date=new Date(iso);
    const day=new Intl.DateTimeFormat('en-GB',{timeZone,weekday:'long',day:'numeric',month:'long'}).format(date);
    // 09/12 audit: an older saved '24h' means the same as '24'.
    if(/^24h?$/i.test(String(timeFormat||'').trim())){
      const time=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(date);
      return day+' at '+time;
    }
    const parts=new Intl.DateTimeFormat('en-GB',{timeZone,hour:'numeric',minute:'2-digit',hour12:true}).formatToParts(date);
    const part=type=>parts.find(item=>item.type===type)?.value||'';
    return day+' at '+part('hour')+(part('minute')==='00'?'':'.'+part('minute'))+part('dayPeriod').toLowerCase();
  } catch { return String(iso); }
}

// ---------------------------------------------------------------- working hours

export const minutesOf = (text) => {
  const match = String(text || '').trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return NaN;
  const hours = Number(match[1]), minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return NaN;
  return hours * 60 + minutes;
};

// Accepts "weekday:HH:MM-HH:MM" entries (weekday 0 is Sunday) and never stores anything invalid.
export function normaliseHours(input) {
  const rows = [];
  for (const entry of (Array.isArray(input) ? input : []).slice(0, 21)) {
    const text = typeof entry === 'string' ? entry
      : entry && typeof entry === 'object' ? String(entry.weekday) + ':' + String(entry.start) + '-' + String(entry.end) : '';
    const match = text.trim().match(/^([0-6])\s*:\s*(\d{1,2}:\d{2})(?::\d{2})?\s*-\s*(\d{1,2}:\d{2})(?::\d{2})?$/);
    if (!match) continue;
    const start = minutesOf(match[2]), end = minutesOf(match[3]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    rows.push({ weekday: Number(match[1]), start: start, end: end, text: match[1] + ':' + pad(Math.floor(start / 60)) + ':' + pad(start % 60) + '-' + pad(Math.floor(end / 60)) + ':' + pad(end % 60) });
  }
  return rows;
}

export const hoursText = (input) => normaliseHours(input).map((row) => row.text);

const clamp = (value, min, max, fallback) => {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(Math.max(Math.round(number), min), max) : fallback;
};

export function settingsOf(connection = {}) {
  return {
    timezone: validTimezone(connection.timezone) || 'Europe/London',
    call_minutes: clamp(connection.call_minutes, 10, 180, 20),
    buffer_minutes: clamp(connection.buffer_minutes, 0, 120, 10),
    min_notice_hours: clamp(connection.min_notice_hours, 0, 168, 2),
    horizon_days: clamp(connection.horizon_days, 1, 60, 14),
    working_hours: normaliseHours(connection.working_hours && connection.working_hours.length ? connection.working_hours : DEFAULT_HOURS),
  };
}

// ---------------------------------------------------------------- availability

const asMs = (value) => {
  const text = String(value || '').trim();
  if (!text) return NaN;
  return Date.parse(/[zZ]$|[+-]\d{2}:\d{2}$/.test(text) ? text : text + 'Z');
};

const toInterval = (row) => {
  const start = asMs(row && (row.start?.dateTime || row.start));
  const end = asMs(row && (row.end?.dateTime || row.end));
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
};

export function busyIntervals(events) {
  return (Array.isArray(events) ? events : []).map(toInterval).filter(Boolean);
}

function blocksBusy(startMs, endMs, intervals, bufferMs) {
  return intervals.some((interval) => startMs - bufferMs < interval.end && endMs + bufferMs > interval.start);
}

function blockedByException(startMs, endMs, exception, parts, timeZone) {
  const start = minutesOf(exception.start), end = minutesOf(exception.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return true; // whole day
  const from = zonedToUtc({ ...parts, minutes: start }, timeZone).getTime();
  const to = zonedToUtc({ ...parts, minutes: end }, timeZone).getTime();
  return startMs < to && endMs > from;
}

// The published open start times a visitor may pick. Pure function of the host's rules and busy times.
export function buildSlots({ connection, exceptions = [], busy = [], now = new Date() }) {
  const settings = settingsOf(connection);
  const tz = settings.timezone;
  const durationMs = settings.call_minutes * 60000;
  const bufferMs = settings.buffer_minutes * 60000;
  const earliest = now.getTime() + settings.min_notice_hours * 3600000;
  const weekly = settings.working_hours;
  const busyList = Array.isArray(busy) && busy.length && typeof busy[0] === 'number' ? busy : busyIntervals(busy);
  const slots = [];
  for (let offset = 0; offset <= settings.horizon_days && slots.length < SLOT_LIMIT; offset++) {
    const parts = zoneParts(new Date(now.getTime() + offset * 86400000), tz);
    const blocked = (exceptions || []).filter((row) => row.date === parts.date && row.kind === 'unavailable');
    const extra = (exceptions || []).filter((row) => row.date === parts.date && row.kind === 'extra');
    const windows = [
      ...weekly.filter((row) => row.weekday === parts.weekday).map((row) => ({ start: row.start, end: row.end })),
      ...extra.map((row) => ({ start: minutesOf(row.start), end: minutesOf(row.end) })).filter((row) => Number.isFinite(row.start) && Number.isFinite(row.end) && row.end > row.start),
    ].filter((row) => Number.isFinite(row.start) && Number.isFinite(row.end) && row.end > row.start).sort((a, b) => a.start - b.start);
    for (const window of windows) {
      for (let cursor = window.start; cursor + settings.call_minutes <= window.end; cursor += settings.call_minutes + settings.buffer_minutes) {
        const start = zonedToUtc({ ...parts, minutes: cursor }, tz);
        const end = new Date(start.getTime() + durationMs);
        if (start.getTime() < earliest) continue;
        if (blocksBusy(start.getTime(), end.getTime(), busyList, bufferMs)) continue;
        if (blocked.some((row) => blockedByException(start.getTime(), end.getTime(), row, parts, tz))) continue;
        slots.push(start.toISOString());
        if (slots.length >= SLOT_LIMIT) break;
      }
      if (slots.length >= SLOT_LIMIT) break;
    }
  }
  return slots;
}

export function snapshotFresh(connection, now = Date.now()) {
  if (!connection || connection.snapshot_state !== 'fresh') return false;
  const stamp = Date.parse(connection.snapshot_at || '');
  return Number.isFinite(stamp) && now - stamp <= SNAPSHOT_STALE_HOURS * 3600000;
}

// ---------------------------------------------------------------- provider: Microsoft Graph

export async function graphRequest(token, path, options = {}) {
  const response = await fetch(GRAPH + path, {
    ...options,
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: 'outlook.timezone="UTC"', ...(options.headers || {}) },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    const error = new Error('graph_' + response.status + ': ' + detail.slice(0, 240));
    error.status = response.status;
    throw error;
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

export async function providerProfile(token) {
  const me = await graphRequest(token, '/me?$select=displayName,mail,userPrincipalName');
  return { name: String(me?.displayName || '').slice(0, 120), email: String(me?.mail || me?.userPrincipalName || '').toLowerCase().slice(0, 200) };
}

export async function providerBusy(token, { from, to }) {
  const query = '/me/calendarView?startDateTime=' + encodeURIComponent(from) + '&endDateTime=' + encodeURIComponent(to)
    + '&$select=start,end,showAs,isCancelled,subject&$top=250&$orderby=start/dateTime';
  const data = await graphRequest(token, query);
  return list(data?.value).filter((event) => event?.isCancelled !== true).map((event) => ({
    start: event?.start?.dateTime, end: event?.end?.dateTime, showAs: String(event?.showAs || 'busy'), subject: String(event?.subject || '').slice(0, 120),
  })).filter((event) => Number.isFinite(asMs(event.start)) && Number.isFinite(asMs(event.end)));
}

export async function providerEventsBetween(token, { from, to }) {
  const query = '/me/calendarView?startDateTime=' + encodeURIComponent(from) + '&endDateTime=' + encodeURIComponent(to)
    + '&$select=id,subject,bodyPreview,start,end,isCancelled&$top=100';
  const data = await graphRequest(token, query);
  return list(data?.value);
}

export const providerCreateEvent = (token, payload) => graphRequest(token, '/me/events', { method: 'POST', body: JSON.stringify(payload) });
export const providerUpdateEvent = (token, eventId, patch) => graphRequest(token, '/me/events/' + encodeURIComponent(eventId), { method: 'PATCH', body: JSON.stringify(patch) });
export const providerDeleteEvent = (token, eventId) => graphRequest(token, '/me/events/' + encodeURIComponent(eventId), { method: 'DELETE' });

export const provider = { profile: providerProfile, busy: providerBusy, eventsBetween: providerEventsBetween, createEvent: providerCreateEvent, updateEvent: providerUpdateEvent, deleteEvent: providerDeleteEvent };

// ---------------------------------------------------------------- booking identity

const hash = (text) => {
  let value = 2166136261;
  for (let index = 0; index < String(text).length; index++) { value ^= String(text).charCodeAt(index); value = Math.imul(value, 16777619); }
  return (value >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 8);
};

export const idempotencyKey = ({ workspaceId, hostEmail, slotStart, leadId = '', conversationId = '' }) =>
  [workspaceId, String(hostEmail || '').toLowerCase(), slotStart, leadId || conversationId].join('|');

export const markerFor = (key) => MARKER_PREFIX + hash(key);

export function eventPayload({ booking, hostName = '', businessName = '', notes = '' }) {
  const attendee = String(booking.visitor_email || '').trim();
  const lines = [
    '<p>' + escapeHtml(booking.service_label || 'Specialist callback') + ' with ' + escapeHtml(booking.visitor_name || 'a website visitor') + '.</p>',
    booking.visitor_email ? '<p>Email: ' + escapeHtml(booking.visitor_email) + '</p>' : '',
    booking.visitor_phone ? '<p>Telephone: ' + escapeHtml(booking.visitor_phone) + '</p>' : '',
    notes ? '<p>' + escapeHtml(notes) + '</p>' : '',
    '<p>Reference ' + escapeHtml(booking.marker || '') + '. Requested through the ' + escapeHtml(businessName || 'website') + ' assistant.</p>',
  ].filter(Boolean);
  return {
    subject: (booking.service_label || 'Callback') + ' · ' + (booking.visitor_name || 'Website visitor') + ' · ' + (booking.marker || ''),
    body: { contentType: 'HTML', content: lines.join('') },
    start: { dateTime: booking.slot_start, timeZone: 'UTC' },
    end: { dateTime: booking.slot_end, timeZone: 'UTC' },
    isReminderOn: true,
    reminderMinutesBeforeStart: 30,
    ...(attendee ? { attendees: [{ emailAddress: { address: attendee, name: booking.visitor_name || attendee }, type: 'required' }] } : {}),
  };
}

export const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

// ---------------------------------------------------------------- app data

export const connectionsFor = async (service, workspaceId) => list(await service.entities.CalendarConnection.filter({ workspace_id: workspaceId }, '-created_date', 50));
export const exceptionsFor = async (service, workspaceId, hostEmail) => list(await service.entities.CalendarException.filter({ workspace_id: workspaceId, host_email: String(hostEmail).toLowerCase() }, 'date', 200));
export const bookingsFor = async (service, workspaceId, filters = {}, limit = 200) => list(await service.entities.Booking.filter({ workspace_id: workspaceId, ...filters }, '-slot_start', limit));

export async function connectionFor(service, workspace, hostEmail) {
  const email = String(hostEmail || '').toLowerCase();
  const existing = list(await service.entities.CalendarConnection.filter({ workspace_id: workspace.id, host_email: email }, '-created_date', 5))[0];
  if (existing) return existing;
  return await service.entities.CalendarConnection.create({
    workspace_id: workspace.id, owner_email: workspace.owner_email, host_email: email, host_name: '', provider: 'outlook',
    status: 'disconnected', timezone: 'Europe/London', call_minutes: 20, buffer_minutes: 10, min_notice_hours: 2, horizon_days: 14,
    working_hours: DEFAULT_HOURS, is_default: true, test_passed: false, snapshot: [], snapshot_state: 'never',
  });
}

export async function defaultHost(service, workspaceId, preferredEmail = '') {
  const rows = await connectionsFor(service, workspaceId);
  const wanted = String(preferredEmail || '').toLowerCase();
  return rows.find((row) => row.host_email === wanted && row.status === 'connected')
    || rows.find((row) => row.status === 'connected' && row.is_default === true)
    || rows.find((row) => row.status === 'connected')
    || null;
}

// Live booking needs a registered provider, a host who signed in and passed the provider test, and
// availability published from that host's own calendar recently enough to still be true.
export async function calendarReadiness(service, workspaceId) {
  const info = providerInfo();
  const connections = await connectionsFor(service, workspaceId);
  const live = connections.filter((row) => row.status === 'connected' && row.test_passed === true);
  const host = live.find((row) => row.is_default === true) || live[0] || null;
  const base = { provider: info, connections, host, live: false, reason: '' };
  if (!LIVE_BOOKING_IMPLEMENTED) return { ...base, reason: 'Live booking is awaiting server-side calendar integration and conflict/recovery verification. Calendar settings are available; visitors can save callback requests.' };
  if (!info.configured) return { ...base, reason: 'No Microsoft 365 app is registered for this assistant yet.' };
  if (!host) return { ...base, reason: 'No host has connected and tested their calendar yet.' };
  if (!snapshotFresh(host)) return { ...base, reason: 'The published availability is out of date. Refresh it from the calendar view.' };
  if (!host.snapshot?.length) return { ...base, reason: 'The host calendar has no open time in the published window.' };
  return { ...base, live: true };
}

export async function logLeadActivity(service, { workspace, leadId, actor, action, detail = '' }) {
  if (!leadId) return;
  await service.entities.LeadActivity.create({
    workspace_id: workspace.id, owner_email: workspace.owner_email, lead_id: String(leadId), actor: String(actor || '').slice(0, 200),
    action: String(action || '').slice(0, 80), detail: String(detail || '').slice(0, 400), at: new Date().toISOString(),
  });
}

// Best-effort email. Hosts are app users; a visitor address is only reached when the app's email
// domain allows it, so a refusal is recorded rather than treated as a failure.
export async function sendTemplate(service, { to, templateName, subject, variables }) {
  if (!to) return { sent: false, reason: 'no_address' };
  try {
    await service.integrations.Core.SendEmail({ to, template_name: templateName, subject, variables });
    return { sent: true };
  } catch (error) {
    return { sent: false, reason: String(error?.message || error).slice(0, 200) };
  }
}
