import TeamHandoverEditor from './TeamHandoverEditor';
import AppointmentHandling from '@/components/calendar/AppointmentHandling';
import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Link } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// Enquiry setup, card 1 (How visitors book) and card 4 (Team routing). BdSetupPanel renders them apart, with the
// callback form and qualification questions between, by passing part="booking" or part="routing"; with no part both
// are shown together. Values and saving are unchanged: Save booking choices (the parent form) stores the booking method,
// booking link and service name through manageBdSetup, and each routing change is saved from its own dialog.
// First look 08/12: How appointment requests are handled ("Book into our diary" or "Enquiry form only") is set only
// here now. The Calendar page used to show the same switch, which wrote the same value (manageCallbacks setHandling);
// it now links here instead. An older saved "calendar" or "callback_request" value both read as the first option.
const METHODS = [
  ['callback_request', 'Use How appointment requests are handled', 'Choose below: Book into our diary offers real free times, Enquiry form only never offers a time and your team arranges it.'],
  ['booking_link', 'Send my booking link', 'Open your booking page in a new tab. The click is counted as an outcome.'],
];

export default function BdHandoffSettings({ workspace = null, meta, onChange, onSaveTeam = undefined, part = 'all' }) {
  const set = (patch) => onChange({ ...meta, ...patch });
  // Under "Enquiry form only" no booking link is offered (no self-booking anywhere), so the link option says so.
  const [handling, setHandling] = useState(null);
  useEffect(() => { if (!workspace?.id || part === 'routing') return; let active = true; base44.functions.invoke('manageCallbacks', { workspaceId: workspace.id, action: 'handling' }).then((r) => { if (active) setHandling(r?.data?.handling || null); }).catch(() => {}); return () => { active = false; }; }, [workspace?.id, part]);
  const saved = meta.booking_mode_requested || meta.booking_mode || 'callback_request';
  const method = saved === 'booking_link' ? 'booking_link' : 'callback_request';
  const booking = (
    <div className="ep-booking" aria-label="How visitors book" role="group">
      <p className="text-sm">When a visitor wants an appointment, the assistant first asks your questions, then:</p>
      <fieldset>
        <legend>Booking method</legend>
        {METHODS.map(([value, label, help]) => (
          <label key={value} className="ep-method">
            <input type="radio" name="booking-method" value={value} checked={method === value} onChange={() => set({ booking_mode: value, booking_mode_requested: value })} />
            <span><strong>{label}</strong><small>{help}</small>{value === 'booking_link' && handling?.bookingLink === false && <small role="note">Your appointment setting is Enquiry form only, so no booking link is offered.</small>}</span>
          </label>
        ))}
      </fieldset>
      {/* Release audit 08/12: shown for every method, because Enquiry form only also turns the booking link off. */}
      {workspace?.id && <AppointmentHandling workspace={workspace} embedded onChange={setHandling} />}
      {method === 'booking_link' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="bd-link">Booking page address</Label>
            <Input id="bd-link" type="url" inputMode="url" required placeholder="https://" value={meta.booking_link_url || ''} maxLength={500} onChange={(event) => set({ booking_link_url: event.target.value })} />
            {meta.booking_link_url && !/^https:\/\/[^\s/]+\.[^\s]+/.test(meta.booking_link_url) && <p role="alert" className="text-xs text-destructive">Use the full secure address, starting https://</p>}
          </div>
          <div className="space-y-1">
            <Label htmlFor="bd-link-label">Button wording</Label>
            <Input id="bd-link-label" placeholder="Book your appointment" value={meta.booking_link_label || ''} maxLength={60} onChange={(event) => set({ booking_link_label: event.target.value })} />
          </div>
        </div>
      )}
      <div className="ep-enq-service">
        <Label htmlFor="bd-service">Service name</Label>
        <Input id="bd-service" value={meta.service_label || ''} maxLength={80} onChange={(event) => set({ service_label: event.target.value })} placeholder="specialist callback" />
        <small>What the assistant calls the appointment or callback it arranges. Name, email and phone are always required on the visitor form.</small>
      </div>
      <p className="ep-enq-aside">Free times come from your working hours, unavailable time and connected diary, set on the <Link to={{ search: '?section=calendar' }}>Calendar</Link> page. Visitors review their details and explicitly confirm. A scheduled callback is shown only after its calendar reservation is verified.</p>
    </div>
  );
  const routing = <TeamHandoverEditor value={meta.team_handover} onChange={onSaveTeam || ((team_handover) => set({ team_handover }))} step={part === 'routing' ? 4 : undefined} />;
  if (part === 'booking') return booking;
  if (part === 'routing') return routing;
  return <div className="space-y-3"><section className="ep-card">{booking}</section><section className="ep-card" aria-label="Team routing">{routing}</section></div>;
}
