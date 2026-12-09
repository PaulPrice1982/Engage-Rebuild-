import TeamHandoverEditor from './TeamHandoverEditor';
import AppointmentHandling from '@/components/calendar/AppointmentHandling';
import { Link } from 'react-router-dom';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// Enquiry setup, card 1 (How visitors book) and card 4 (Team routing). BdSetupPanel renders them apart, with the
// callback form and qualification questions between, by passing part="booking" or part="routing"; with no part both
// are shown together. Save booking choices (the parent form) stores the service name through manageBdSetup, and each
// routing change is saved from its own dialog.
// Booking options (09/12/2026): how visitors book is one setting with three options, Enquiry form only (collect details
// with a form, your team confirms), Book into our diary and Send my booking link, shown by AppointmentHandling and saved
// per workspace with who and when (manageCallbacks setHandling). The booking page address and button wording are entered
// there and saved with the choice. Before, this card had its own two-option "Booking method" (Use How appointment
// requests are handled, or Send my booking link) beside the diary switch, so a link could be chosen here while Enquiry
// form only silently turned it off. An older link saved here (booking_mode, booking_link_url) is still read and shown as
// Send my booking link (server/shared/callback-schema.ts bookingChoice).

export default function BdHandoffSettings({ workspace = null, meta, onChange, onSaveTeam = undefined, part = 'all' }) {
  const set = (patch) => onChange({ ...meta, ...patch });
  const booking = (
    <div className="ep-booking" aria-label="How visitors book" role="group">
      <p className="text-sm">When a visitor wants an appointment, the assistant first answers them and asks your questions, then does one of these three:</p>
      {workspace?.id ? <AppointmentHandling workspace={workspace} embedded /> : <p className="text-sm text-muted-foreground">How visitors book is shown once your workspace has loaded.</p>}
      <div className="ep-enq-service">
        <Label htmlFor="bd-service">Service name</Label>
        <Input id="bd-service" value={meta.service_label || ''} maxLength={80} onChange={(event) => set({ service_label: event.target.value })} placeholder="specialist callback" />
        <small>Shown to your team on requests and handover emails. Name, email and phone are always required on the visitor form.</small>
      </div>
      <p className="ep-enq-aside">Free times come from your working hours, unavailable time and connected diary, set on the <Link to={{ search: '?section=calendar' }}>Calendar</Link> page. Visitors review their details and explicitly confirm. A scheduled callback is shown only after its calendar reservation is verified.</p>
    </div>
  );
  const routing = <TeamHandoverEditor value={meta.team_handover} onChange={onSaveTeam || ((team_handover) => set({ team_handover }))} step={part === 'routing' ? 5 : undefined} />;
  if (part === 'booking') return booking;
  if (part === 'routing') return routing;
  return <div className="space-y-3"><section className="ep-card">{booking}</section><section className="ep-card" aria-label="Team routing">{routing}</section></div>;
}
