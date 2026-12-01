import { cn } from '@/lib/utils';

const STYLES = {
  active: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  ready: 'border-emerald-200 bg-emerald-50 text-emerald-700',
  paused: 'border-amber-200 bg-amber-50 text-amber-700',
  failed: 'border-rose-200 bg-rose-50 text-rose-700',
};

export default function StatusPill({ status, label }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-heading text-[11px] font-medium',
        STYLES[status] || 'border-border bg-muted text-muted-foreground'
      )}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {label || status}
    </span>
  );
}