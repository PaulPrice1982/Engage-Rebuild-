import TeamHandoverEditor from './TeamHandoverEditor';
import AppointmentHandling from '@/components/calendar/AppointmentHandling';
import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Link } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// Engage v1.3 layout: "How visitors book" comes first, then contact details and team routing. Values and saving are
// unchanged: the parent form's Save enquiry settings stores them through manageBdSetup.
// Whether visitors pick a time is decided in one place: Calendar, How appointment requests are handled ("Book into our
// Outlook diary" or "Enquiry form only"). This control no longer contradicts it (QA D2): the first option follows that
// setting, and an older saved "calendar" or "callback_request" value both read as it. The booking link stays a choice.
// The same switch (How appointment requests are handled) is shown and changed right here too, so there is one setting.
const METHODS = [
  ['callback_request', 'Use How appointment requests are handled', 'One setting, shown below and on the Calendar page: Book into our diary offers real free times, Enquiry form only never offers a time and your team arranges it.'],
  ['booking_link', 'Send my booking link', 'Open your booking page in a new tab. The click is counted as an outcome.'],
];

export default function BdHandoffSettings({ workspace = null, meta, onChange, onSaveTeam }) {
  const set = (patch) => onChange({ ...meta, ...patch });
  // Under "Enquiry form only" no booking link is offered (no self-booking anywhere), so the link option says so.
  const [handling, setHandling] = useState(null);
  useEffect(() => { if (!workspace?.id) return; let active = true; base44.functions.invoke('manageCallbacks', { workspaceId: workspace.id, action: 'handling' }).then((r) => { if (active) setHandling(r?.data?.handling || null); }).catch(() => {}); return () => { active = false; }; }, [workspace?.id]);
  const saved = meta.booking_mode_requested || meta.booking_mode || 'callback_request';
  const method = saved === 'booking_link' ? 'booking_link' : 'callback_request';
  return (
    <div className="space-y-3">
      <div className="grid gap-3 lg:grid-cols-2">
        <section className="ep-card ep-booking" aria-label="How visitors book">
          <h2>How visitors book</h2>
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
          {method !== 'booking_link' && workspace?.id && <AppointmentHandling workspace={workspace} />}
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
          <p className="mt-3 text-sm"><Link to={{ search: '?section=calendar' }}>Calendar → Callback availability</Link></p>
          <p className="mt-2 text-sm">Visitors review their details and explicitly confirm. A scheduled callback is shown only after its calendar reservation is verified.</p>
        </section>

        <section className="ep-card" aria-label="Contact details">
          <h2>Contact details</h2>
          <p className="text-sm">Name, email and phone are required.</p>
          <div className="mt-3 space-y-2">
            <Label htmlFor="bd-service">Service name</Label>
            <Input id="bd-service" value={meta.service_label || ''} maxLength={80} onChange={(event) => set({ service_label: event.target.value })} placeholder="specialist callback" />
          </div>
        </section>
      </div>

      <section className="ep-card" aria-label="Team routing">
        <TeamHandoverEditor value={meta.team_handover} onChange={onSaveTeam || ((team_handover) => set({ team_handover }))} />
      </section>
    </div>
  );
}
