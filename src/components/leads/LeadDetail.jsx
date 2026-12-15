import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, BadgeCheck, Loader2, StickyNote } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/components/ui/use-toast';
import {useRegionalFormat} from '@/lib/RegionalContext';
import LeadAnswers from './LeadAnswers';
import HandoverPanel from '@/components/handover/HandoverPanel';
import MoveBookingDialog from '@/components/calendar/MoveBookingDialog';
import MoveSwitchLink from '@/components/calendar/MoveSwitchLink';

const STAGES = [['new', 'New'], ['qualifying', 'Qualifying'], ['qualified', 'Qualified'], ['follow_up', 'Follow up'], ['converted', 'Converted'], ['closed', 'Closed']];
const CALLBACKS = [['none', 'No callback'], ['requested', 'Requested'], ['pending', 'Pending'], ['confirmed', 'Confirmed'], ['cancelled', 'Cancelled'], ['completed', 'Completed'], ['no_show', 'No show']];
// A booking that still holds its time (Scheduled, Contacted or Needs follow-up, and reserved) and has not started yet
// can be moved. Detent staff (staff) do not see Move booking. Build six: while the business has switched moving bookings
// off (Calendar, Moving bookings; a missing setting means on), Move booking is hidden and the lead says why.
// 15/12/2026 QA: "Moving bookings" in the reason links to the switch on Calendar for an owner or admin (MoveSwitchLink).
// Auditor N1: when this page still offered Move booking after the switch went off elsewhere, the move window's refusal
// hides it here at once (switchedOff) and tells the console (onWorkspaceChange), so it cannot be pressed again.
const MOVE_OFF_START = 'Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under ';
const MOVABLE_STATUSES = ['Scheduled', 'Contacted', 'Needs follow-up'];
const movable = (booking) => MOVABLE_STATUSES.includes(booking?.status) && booking.reservation === 'reserved' && Date.parse(booking.start) > Date.now();
const labelOf = (rows, value, fallback) => (rows.find(([key]) => key === value) || [null, fallback])[1];

const Section = ({ title, children }) => (
  <section className="space-y-4">
    <h3 className="font-heading text-sm uppercase tracking-[0.18em] text-muted-foreground">{title}</h3>
    {children}
  </section>
);

export default function LeadDetail({ workspace, leadId, onClose, staff = false, onWorkspaceChange = undefined }) {
 const {formatDateTime,formatBookingTime}=useRegionalFormat();
  // The lead's booked time in the calendar's time zone, 12 or 24 hour as the workspace chose, with "UK time" wording.
  const bookedAt = (value, zone) => formatBookingTime(value, zone);
  const { toast } = useToast();
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [owner, setOwner] = useState({ email: '', name: '' });
  const [nextAction, setNextAction] = useState('');
  const [moving, setMoving] = useState(false);
  // Focus goes back to Move booking when the move window closes.
  const moveOpener = useRef(null);
  const moveNote = useRef(null);
  const [switchedOff, setSwitchedOff] = useState(false);
  const moveOff = switchedOff || workspace.booking_move_enabled === false;
  const moveRefused = () => { setSwitchedOff(true); if (workspace.booking_move_enabled !== false) onWorkspaceChange?.({ ...workspace, booking_move_enabled: false }); };

  const load = useCallback(async () => {
    setError('');
    try {
      const { data: payload } = await base44.functions.invoke('manageLeadRequest', { workspaceId: workspace.id, action: 'detail', leadId });
      if (payload.error) throw new Error(payload.error);
      setData(payload);
      setOwner({ email: payload.lead.owner_host || '', name: payload.lead.owner_host_name || '' });
      setNextAction(payload.lead.next_action || '');
    } catch (err) {
      setError(err?.response?.data?.error || 'This lead could not be loaded.');
    }
  }, [workspace.id, leadId]);

  useEffect(() => { load(); }, [load]);

  const act = async (payload, message) => {
    setBusy(true); setError('');
    try {
      const { data: result } = await base44.functions.invoke('manageLeadRequest', { workspaceId: workspace.id, leadId, ...payload });
      if (result.error) throw new Error(result.error);
      if (message) toast({ title: message });
      await load();
      return true;
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Could not save that change.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (error && !data) {
    return (
      <div className="space-y-4">
        <Button variant="outline" size="sm" onClick={onClose}><ArrowLeft className="mr-1.5 h-4 w-4" />Back to leads</Button>
        <p role="alert" className="text-sm text-destructive">{error}</p>
      </div>
    );
  }
  if (!data) return <p className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading lead…</p>;

  const { lead, answers, messages, activity, booking } = data;
  const callback=lead.request_type==='callback'||!(lead.appointment_request||lead.request_type==='enquiry'||lead.source==='enquiry');
  const inbound = messages.filter((message) => message.role === 'visitor').length;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Button variant="outline" size="sm" onClick={onClose}><ArrowLeft className="mr-1.5 h-4 w-4" />Back to leads</Button>
          <h2 className="mt-4 font-display text-3xl">{lead.name || 'Visitor'}</h2>
          <p className="mt-2 text-sm text-muted-foreground">{[lead.email, lead.phone, lead.company, lead.timezone].filter(Boolean).join(' · ') || 'No contact details'}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline">{callback?'Callback':'Enquiry'}</Badge><Badge variant="outline">{labelOf(STAGES, lead.stage, 'New')}</Badge>
          <Badge variant={lead.callback_state === 'confirmed' ? 'default' : 'secondary'}>{labelOf(CALLBACKS, lead.callback_state, 'Requested')}</Badge>
          <Badge variant="secondary">{Number(lead.qualification_score) || 0}%</Badge>
        </div>
      </div>

      {error && <p role="alert" className="rounded-sm border border-destructive p-3 text-sm text-destructive">{error}</p>}

      {/* v0.7 handover: the brief, email status, Resend and Copy brief at the top of the lead. */}
      <HandoverPanel workspace={workspace} source="enquiry" id={lead.id} compact />

      <div className="grid gap-10 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-10">
          {lead.team_handover&&<Section title="Team handover"><p className="text-sm">{[lead.team_handover.location,lead.team_handover.department,lead.owner_host_name||lead.team_handover.memberName||'Unassigned'].filter(Boolean).join(' · ')}</p></Section>}
          <Section title="Summary">
            <div className="rounded-sm border border-border p-5 text-sm">
              <p><span className="text-muted-foreground">Need: </span>{lead.need || 'Not captured'}</p>
              <p className="mt-2"><span className="text-muted-foreground">Product or use: </span>{[lead.product, lead.details].filter(Boolean).join(' · ') || 'Not captured'}</p>
              <p className="mt-2"><span className="text-muted-foreground">Timeframe: </span>{lead.timeframe || 'Not captured'}</p>
              <p className="mt-2"><span className="text-muted-foreground">Request: </span>{callback?(lead.service_label||'Callback'):lead.appointment_request?'Appointment request':'Enquiry'} with {lead.owner_host_name || lead.owner_host || 'the team'}</p>
              <p className="mt-2"><span className="text-muted-foreground">Requested: </span>{formatDateTime(lead.created_date)}{lead.preferred_windows?.length ? ' · preferred ' + lead.preferred_windows.join(', ') : ''}</p>
              <p className="mt-2"><span className="text-muted-foreground">Next action: </span>{lead.next_action || 'Not set'}</p>
              {lead.qualification_reasons?.length > 0 && (
                <div className="mt-4 border-t border-border pt-3">
                  <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Qualification signals</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-xs text-muted-foreground">{lead.qualification_reasons.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                </div>
              )}
              <p className="mt-4 flex items-start gap-2 text-xs text-muted-foreground"><BadgeCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />{lead.delivery_status || 'Request saved in this workspace.'}</p>
            </div>
          </Section>

          <Section title="Answers and evidence">
            <LeadAnswers answers={answers} />
          </Section>

          <Section title={'Conversation · ' + inbound + ' visitor message' + (inbound === 1 ? '' : 's')}>
            {messages.length ? (
              <div className="space-y-4 rounded-sm border border-border p-5">
                {messages.map((message) => (
                  <div key={message.id} id={"lead-message-"+message.id} tabIndex={-1} className="scroll-mt-6 rounded focus:outline-none focus:ring-2 focus:ring-primary">
                    <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">{message.role === 'visitor' ? 'Visitor' : 'Assistant'} · {formatDateTime(message.created_date)}</p>
                    <p className="mt-1 whitespace-pre-wrap text-sm">{message.content}</p>
                    {message.sources?.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Sources: {message.sources.join(', ')}</p>}
                  </div>
                ))}
              </div>
            ) : <p className="text-sm text-muted-foreground">{data.transcriptDeleted ? 'The transcript was deleted on the Conversations page. The lead’s details and answers are kept.' : data.transcriptExpired ? 'The transcript was removed at the end of your conversation history window. The lead’s details and answers are kept.' : 'No messages are attached to this lead.'}</p>}
          </Section>
        </div>

        <div className="space-y-10">
          {booking && (
            <Section title="Booking">
              <div className="space-y-3 rounded-sm border border-border p-5 text-sm">
                <p>{booking.start ? bookedAt(booking.start, booking.timezone) : 'No time booked'}</p>
                <p className="text-muted-foreground">{booking.status === 'Cancelled' ? 'Cancelled' : booking.reservation === 'reserved' ? 'Confirmed' + (booking.status !== 'Scheduled' ? ', ' + booking.status.toLowerCase() : '') : 'Awaiting confirmation'}</p>
                {booking.movedFrom && <p className="text-muted-foreground">Moved from {bookedAt(booking.movedFrom, booking.timezone)}</p>}
                {staff ? null : movable(booking) && moveOff ? <p ref={moveNote} tabIndex={-1} className="text-xs text-muted-foreground outline-none">{MOVE_OFF_START}<MoveSwitchLink canChange={!staff}>Moving bookings</MoveSwitchLink>.</p> : movable(booking) ? <Button ref={moveOpener} size="sm" variant="outline" disabled={busy} onClick={() => setMoving(true)}>Move booking</Button> : <p className="text-xs text-muted-foreground">{booking.status === 'Cancelled' ? 'A cancelled booking cannot be moved.' : !(Date.parse(booking.start) > Date.now()) ? 'This booking time has passed.' : ['processing', 'unknown'].includes(booking.reservation) ? 'The diary has not confirmed this booking yet. Check it here first, then move it.' : 'This booking cannot be moved.'}</p>}
              </div>
              {moving && <MoveBookingDialog workspace={workspace} booking={{ id: booking.id, start: booking.start, timezone: booking.timezone, name: booking.name }} onSwitchedOff={moveRefused} returnFocus={() => (moveOpener.current || moveNote.current)?.focus()} onClose={() => setMoving(false)} onMoved={async (_moved, message) => { setMoving(false); toast({ title: 'Booking moved', description: message }); await load(); }} />}
            </Section>
          )}

          <Section title="Stage and ownership">
            <div className="space-y-5 rounded-sm border border-border p-5">
              <div className="space-y-2">
                <Label>Stage</Label>
                <Select value={lead.stage || 'new'} onValueChange={(value) => act({ action: 'update', stage: value }, 'Stage updated')} disabled={busy}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{STAGES.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>{callback?'Callback status':'Follow-up status'}</Label>
                <Select value={lead.callback_state || 'requested'} onValueChange={(value) => act({ action: 'update', callbackState: value }, 'Callback state updated')} disabled={busy}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{CALLBACKS.map(([key, text]) => <SelectItem key={key} value={key} disabled={key==='confirmed'}>{text}</SelectItem>)}</SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">Confirmed is set only after the connected calendar confirms the appointment. A completed calendar event never counts as a completed call on its own.</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="lead-owner">Lead owner</Label>
                <Input id="lead-owner" value={owner.name} placeholder="John" maxLength={120} onChange={(event) => setOwner((prev) => ({ ...prev, name: event.target.value }))} />
                <Input aria-label="Lead owner email" type="email" list="approved-lead-owners" value={owner.email} placeholder="john@business.com" maxLength={200} onChange={(event) => setOwner((prev) => ({ ...prev, email: event.target.value }))} />
                <datalist id="approved-lead-owners">{(data.approvedOwners||[]).map(email=><option key={email} value={email}/>)}</datalist>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act({ action: 'update', ownerHost: owner.email, ownerHostName: owner.name }, 'Callback owner updated')}>Save owner</Button>
              </div>
              <div className="space-y-2">
                <Label htmlFor="lead-next">Next action</Label>
                <Input id="lead-next" value={nextAction} maxLength={200} placeholder="Confirm a callback time with the visitor" onChange={(event) => setNextAction(event.target.value)} />
                <Button size="sm" variant="outline" disabled={busy} onClick={() => act({ action: 'update', nextAction }, 'Next action updated')}>Save next action</Button>
              </div>
            </div>
          </Section>

          <Section title="Activity">
            <Textarea rows={2} maxLength={600} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note for the team" />
            <Button size="sm" disabled={busy || !note.trim()} onClick={async () => { if (await act({ action: 'note', note }, 'Note added')) setNote(''); }}>
              <StickyNote className="mr-1.5 h-4 w-4" />Add note
            </Button>
            <div className="space-y-3 border-l-2 border-border pl-4">
              {activity.map((entry) => (
                <div key={entry.id}>
                  <p className="text-sm">{entry.action}{entry.detail ? ' · ' + entry.detail : ''}</p>
                  <p className="text-xs text-muted-foreground">{entry.actor || 'system'} · {formatDateTime(entry.at || entry.created_date)}</p>
                </div>
              ))}
              <div>
                <p className="text-sm">Lead created from a website conversation</p>
                <p className="text-xs text-muted-foreground">{lead.email || 'visitor'} · {formatDateTime(lead.created_date)}</p>
              </div>
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}