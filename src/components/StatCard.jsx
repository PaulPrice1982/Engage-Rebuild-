export default function StatCard({ label, value, hint = '' }) {
  return (
    <div className="rounded-sm border border-border bg-card p-5">
      <p className="font-heading text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">{label}</p>
      <p className="mt-3 font-display text-4xl leading-none text-foreground">{value ?? 'None'}</p>
      {hint && <p className="mt-2 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
