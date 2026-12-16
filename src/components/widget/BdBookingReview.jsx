import { useState } from 'react';
import { base44 } from '@/api/base44Client';

const resolvedTimezone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; } };
const baseField = 'w-full rounded border border-input bg-background p-2 text-sm outline-none focus:border-foreground';

// Review and confirmation: the visitor checks every detail and the exact time before anything is sent.
export default function BdBookingReview({ bd, slot, collectedFields = [], workspaceKey, hostOrigin, session, onDone, onBack }) {
  const answers = bd?.answers || {};
  const [step, setStep] = useState('form');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [values, setValues] = useState({
    name: answers.name || '', email: answers.email || '', phone: answers.phone || '', company: answers.company || '',
    timezone: answers.timezone || resolvedTimezone(), details: answers.need || answers.intended_use || '',
  });
  const [extra, setExtra] = useState({});
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const extraFields = collectedFields.filter((field) => !['name', 'email', 'phone', 'timezone', 'need', 'details', 'product', 'confirmation'].includes(field.key));

  const send = async () => {
    setBusy(true); setError('');
    try {
      const { data: saved } = await base44.functions.invoke('manageLeadRequest', {
        action: 'submit', key: workspaceKey, hostOrigin, ...session(), source: 'bd', requestType: 'booking',
        hostEmail: bd?.hostEmail || '', name: values.name, email: values.email, phone: values.phone, company: values.company,
        timezone: values.timezone, preferredTime: slot.label, details: values.details || answers.need || '',
        preferredWindows: [slot.label], extra, consent: true, marketingOptIn: marketing, closingLater: true,
      });
      if (saved?.error) throw new Error(saved.error);
      const { data: booked } = await base44.functions.invoke('calendarBooking', {
        action: 'confirm', key: workspaceKey, hostOrigin, ...session(), leadId: saved.id, slotStart: slot.start,
      });
      if (booked?.error) {
        // The details are safely with the team even when the calendar will not take the time.
        onDone(booked.error + ' Your details are saved, and ' + (bd?.hostName || 'the team') + ' will confirm a time with you.');
        return;
      }
      onDone(booked.message || 'Your time is reserved.', booked.closing || null);
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'That could not be sent. Check the details and try again.');
      setStep('form');
    } finally {
      setBusy(false);
    }
  };

  const review = [
    ['Time', slot.label],
    ['With', bd?.hostName || slot.hostName || 'the team'],
    ['Name', values.name], ['Email', values.email], ['Telephone', values.phone], ['Business', values.company],
    ['Time zone', values.timezone], ['What you need', values.details],
    ...extraFields.map((field) => [field.label, extra[field.key] || '']),
  ].filter(([, value]) => String(value || '').trim().length);

  return (
    <section className="border-t border-border bg-muted/40 px-4 py-3" aria-label="Review your appointment">
      {step === 'form' && (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (values.name.trim() && (values.email.trim() || values.phone.trim()) && consent) setStep('review'); }}>
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Your details</p>
          <p className="text-xs text-muted-foreground">{slot.label} with {bd?.hostName || 'the team'}{bd?.callMinutes ? ' · about ' + bd.callMinutes + ' minutes' : ''}. The time is reserved when you confirm, and the host adds it to their calendar.</p>
          <input aria-label="Your name" required maxLength={100} className={baseField} placeholder="Your name" value={values.name} onChange={(event) => setValues({ ...values, name: event.target.value })} />
          <input aria-label="Email address" type="email" maxLength={200} className={baseField} placeholder="Email address" value={values.email} onChange={(event) => setValues({ ...values, email: event.target.value })} />
          <input aria-label="Telephone" maxLength={60} className={baseField} placeholder="Telephone" value={values.phone} onChange={(event) => setValues({ ...values, phone: event.target.value })} />
          <input aria-label="Business" maxLength={120} className={baseField} placeholder="Business (optional)" value={values.company} onChange={(event) => setValues({ ...values, company: event.target.value })} />
          <input aria-label="Time zone" maxLength={60} className={baseField} placeholder="Time zone" value={values.timezone} onChange={(event) => setValues({ ...values, timezone: event.target.value })} />
          <textarea aria-label="What you need" rows={2} maxLength={2000} className={baseField} placeholder="Briefly tell us what you need. Avoid confidential or sensitive details." value={values.details} onChange={(event) => setValues({ ...values, details: event.target.value })} />
          {extraFields.map((field) => (
            <input key={field.key} aria-label={field.label} maxLength={300} required={field.required} className={baseField} placeholder={field.label}
              value={extra[field.key] || ''} onChange={(event) => setExtra((prev) => ({ ...prev, [field.key]: event.target.value }))} />
          ))}
          <label className="flex gap-2 text-[11px]"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.target.checked)} required />I agree to share these details and this conversation with this business’s team for this appointment.</label>
          <label className="flex gap-2 text-[11px]"><input type="checkbox" checked={marketing} onChange={(event) => setMarketing(event.target.checked)} />Send me occasional updates (optional)</label>
          {error && <p role="alert" className="text-[11px] text-rose-600">{error}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={busy || !values.name.trim() || (!values.email.trim() && !values.phone.trim()) || !consent}
              className="rounded-sm bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-40">Review</button>
            <button type="button" disabled={busy} onClick={onBack} className="rounded-sm border border-border px-3 py-2 text-xs">Choose another time</button>
          </div>
        </form>
      )}

      {step === 'review' && (
        <div className="space-y-3">
          <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Check before reserving</p>
          <dl className="space-y-1 text-xs">
            {review.map(([label, value]) => (
              <div key={label} className="flex gap-2"><dt className="w-32 shrink-0 text-muted-foreground">{label}</dt><dd className="flex-1">{value}</dd></div>
            ))}
          </dl>
          <p className="text-[11px] text-muted-foreground">Confirming reserves this time and sends your details to {bd?.hostName || 'the team'}, who add it to their calendar. You receive the invitation once it is in the calendar.</p>
          {error && <p role="alert" className="text-[11px] text-rose-600">{error}</p>}
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={send} className="rounded-sm bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-40">{busy ? 'Reserving…' : 'Confirm this time'}</button>
            <button type="button" disabled={busy} onClick={() => setStep('form')} className="rounded-sm border border-border px-3 py-2 text-xs">Edit details</button>
          </div>
        </div>
      )}
    </section>
  );
}