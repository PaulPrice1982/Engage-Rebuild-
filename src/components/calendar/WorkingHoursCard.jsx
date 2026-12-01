import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const pad = (minutes) => String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0');
const toMinutes = (text) => {
  const match = String(text || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return NaN;
  return Number(match[1]) * 60 + Number(match[2]);
};

const rowsFrom = (settings) => DAYS.map((name, weekday) => {
  const row = (settings?.working_hours || []).find((item) => Number(item.weekday) === weekday);
  return { weekday, name, enabled: !!row, start: row ? pad(row.start) : '09:00', end: row ? pad(row.end) : '17:00' };
});

export default function WorkingHoursCard({ settings, busy, onSave }) {
  const [rows, setRows] = useState(() => rowsFrom(settings));
  const [form, setForm] = useState({
    host_name: '', timezone: settings?.timezone || 'Europe/London', call_minutes: settings?.call_minutes || 30,
    buffer_minutes: settings?.buffer_minutes || 15, min_notice_hours: settings?.min_notice_hours || 4, horizon_days: settings?.horizon_days || 14,
  });
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(rowsFrom(settings));
    setForm((prev) => ({ ...prev, timezone: settings?.timezone || prev.timezone, call_minutes: settings?.call_minutes || prev.call_minutes,
      buffer_minutes: settings?.buffer_minutes ?? prev.buffer_minutes, min_notice_hours: settings?.min_notice_hours ?? prev.min_notice_hours,
      horizon_days: settings?.horizon_days || prev.horizon_days }));
  }, [settings]);

  const save = () => {
    const working = rows.filter((row) => row.enabled).map((row) => {
      const start = toMinutes(row.start), end = toMinutes(row.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) { setError('Check the start and end times for each working day.'); return null; }
      return row.weekday + ':' + row.start + '-' + row.end;
    });
    if (working.some((row) => row === null)) return;
    if (!working.length) { setError('Add at least one working day.'); return; }
    setError('');
    onSave({ ...form, working_hours: working });
  };

  return (
    <section className="space-y-4 rounded-sm border border-border p-5">
      <div>
        <h3 className="font-heading text-sm uppercase tracking-[0.18em] text-muted-foreground">Working hours</h3>
        <p className="mt-2 text-xs text-muted-foreground">Times are written in your own time zone. Visitors see every published time converted, with the zone named.</p>
      </div>

      <div className="space-y-2">
        {rows.map((row) => (
          <div key={row.weekday} className="flex flex-wrap items-center gap-3 text-sm">
            <label className="flex w-40 items-center gap-2">
              <input type="checkbox" checked={row.enabled} onChange={(event) => setRows((prev) => prev.map((item) => item.weekday === row.weekday ? { ...item, enabled: event.target.checked } : item))} />
              {row.name}
            </label>
            <Input className="w-[110px]" aria-label={row.name + ' start'} value={row.start} disabled={!row.enabled} maxLength={5}
              onChange={(event) => setRows((prev) => prev.map((item) => item.weekday === row.weekday ? { ...item, start: event.target.value } : item))} />
            <span className="text-muted-foreground">to</span>
            <Input className="w-[110px]" aria-label={row.name + ' end'} value={row.end} disabled={!row.enabled} maxLength={5}
              onChange={(event) => setRows((prev) => prev.map((item) => item.weekday === row.weekday ? { ...item, end: event.target.value } : item))} />
          </div>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2"><Label htmlFor="cal-host-name">Host name shown to visitors</Label>
          <Input id="cal-host-name" maxLength={120} value={form.host_name} onChange={(event) => setForm({ ...form, host_name: event.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="cal-timezone">Time zone</Label>
          <Input id="cal-timezone" maxLength={60} value={form.timezone} onChange={(event) => setForm({ ...form, timezone: event.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="cal-minutes">Call length (minutes)</Label>
          <Input id="cal-minutes" type="number" min={10} max={180} value={form.call_minutes} onChange={(event) => setForm({ ...form, call_minutes: event.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="cal-buffer">Gap between calls (minutes)</Label>
          <Input id="cal-buffer" type="number" min={0} max={120} value={form.buffer_minutes} onChange={(event) => setForm({ ...form, buffer_minutes: event.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="cal-notice">Minimum notice (hours)</Label>
          <Input id="cal-notice" type="number" min={0} max={168} value={form.min_notice_hours} onChange={(event) => setForm({ ...form, min_notice_hours: event.target.value })} /></div>
        <div className="space-y-2"><Label htmlFor="cal-horizon">Publish this many days ahead</Label>
          <Input id="cal-horizon" type="number" min={1} max={60} value={form.horizon_days} onChange={(event) => setForm({ ...form, horizon_days: event.target.value })} /></div>
      </div>

      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button size="sm" disabled={!!busy} onClick={save}><Save className="mr-1.5 h-4 w-4" />{busy === 'saveSettings' ? 'Saving…' : 'Save hours'}</Button>
      <p className="text-xs text-muted-foreground">Changing hours retires the published availability, so visitors are only ever offered time that was refreshed afterwards.</p>
    </section>
  );
}