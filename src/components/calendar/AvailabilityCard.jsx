import { RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {formatDateTime} from '@/lib/format';

const stateLabel = (connection) => {
  if (connection.snapshot_state === 'fresh') return 'Published';
  if (connection.snapshot_state === 'stale') return 'Out of date';
  return 'Not published';
};

export default function AvailabilityCard({ connection, busy, onPublish }) {
  const settings = connection.settings || {};
  const slots = connection.preview || [];
  const canPublish = connection.status === 'connected';

  return (
    <section className="space-y-4 rounded-sm border border-border p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-heading text-sm uppercase tracking-[0.18em] text-muted-foreground">Published availability</h3>
          <p className="mt-2 text-xs text-muted-foreground">This is a calendar snapshot for staff review. Visitors are not offered these times while live booking is disabled.</p>
        </div>
        <Badge variant={connection.snapshot_state === 'fresh' ? 'default' : 'secondary'}>{stateLabel(connection)}</Badge>
      </div>

      <div className="grid gap-3 text-sm sm:grid-cols-3">
        <div><p className="text-xs text-muted-foreground">Open times</p><p className="mt-1 font-heading text-2xl">{connection.snapshot_count || 0}</p></div>
        <div><p className="text-xs text-muted-foreground">Busy appointments read</p><p className="mt-1 font-heading text-2xl">{connection.snapshot_busy_count || 0}</p></div>
        <div><p className="text-xs text-muted-foreground">Last published</p><p className="mt-1 text-sm">{connection.snapshot_at ? formatDateTime(connection.snapshot_at) : 'Never'}</p></div>
      </div>

      {slots.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {slots.map((slot) => <span key={slot.start} className="rounded-full border border-border px-2.5 py-1 text-xs">{slot.label}</span>)}
        </div>
      )}

      <Button size="sm" disabled={!canPublish || !!busy} onClick={onPublish}>
        <RefreshCw className="mr-1.5 h-4 w-4" />{busy === 'publish' ? 'Reading your calendar…' : connection.snapshot_state === 'fresh' ? 'Refresh published availability' : 'Publish availability'}
      </Button>
      <p className="text-xs text-muted-foreground">Working hours are {settings.call_minutes || 30} minute calls with a {settings.buffer_minutes ?? 15} minute gap, {settings.min_notice_hours || 4} hours notice, published {settings.horizon_days || 14} days ahead in {settings.timezone}.</p>
    </section>
  );
}