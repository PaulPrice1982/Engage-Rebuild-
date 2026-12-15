import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import DateWords from '@/components/ui/date-words';

const KIND_LABEL = { unavailable: 'Blocked', extra: 'Extra time open' };

export default function CalendarExceptions({ exceptions = [], busy, onAdd, onDelete }) {
  const [form, setForm] = useState({ date: '', kind: 'unavailable', start: '', end: '', note: '' });
  const [error, setError] = useState('');

  const add = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) { setError('Choose the date for this exception.'); return; }
    if (form.kind === 'extra' && (!form.start || !form.end)) { setError('Extra time open needs a start and end time.'); return; }
    setError('');
    onAdd(form);
    setForm({ date: '', kind: 'unavailable', start: '', end: '', note: '' });
  };

  return (
    <section className="space-y-4 rounded-sm border border-border p-5">
      <div>
        <h3 className="font-heading text-sm uppercase tracking-[0.18em] text-muted-foreground">Exceptions</h3>
        <p className="mt-2 text-xs text-muted-foreground">Holidays, blocked-afternoons and one-off extra time. A block with no times covers the whole day.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="ex-date">Date</Label>
          <DateWords><Input id="ex-date" type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></DateWords></div>
        <div className="space-y-2"><Label htmlFor="ex-kind">Kind</Label>
          <Select value={form.kind} onValueChange={(kind) => setForm({ ...form, kind })}>
            <SelectTrigger id="ex-kind"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="unavailable">Blocked</SelectItem>
              <SelectItem value="extra">Extra time open</SelectItem>
            </SelectContent>
          </Select></div>
        <div className="space-y-2"><Label htmlFor="ex-start">From (optional)</Label>
          <Input id="ex-start" placeholder="14:00" maxLength={5} value={form.start} onChange={(event) => setForm({ ...form, start: event.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="ex-end">To (optional)</Label>
          <Input id="ex-end" placeholder="17:00" maxLength={5} value={form.end} onChange={(event) => setForm({ ...form, end: event.target.value })} /></div>
      </div>
      <Input aria-label="Note" placeholder="Note (optional)" maxLength={160} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button size="sm" disabled={!!busy} onClick={add}><Plus className="mr-1.5 h-4 w-4" />Add exception</Button>

      {exceptions.length > 0 && (
        <ul className="space-y-2 border-t border-border pt-4 text-sm">
          {exceptions.map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-3">
              <span>{row.date} · {KIND_LABEL[row.kind] || row.kind}{row.start || row.end ? ' ' + (row.start || 'start') + '–' + (row.end || 'end') : ''}{row.note ? ' · ' + row.note : ''}</span>
              <Button size="sm" variant="ghost" aria-label="Remove exception" disabled={!!busy} onClick={() => onDelete(row.id)}><Trash2 className="h-4 w-4" /></Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}