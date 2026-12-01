import SectorLearningPanel from '@/components/admin/SectorLearningPanel';

export default function AdminSectorLearning() {
  return (
    <div>
      <div className="border-b border-border pb-6">
        <p className="font-heading text-[11px] uppercase tracking-[0.24em] text-muted-foreground">Command centre</p>
        <h1 className="mt-2 font-display text-4xl leading-tight text-foreground">Sector learning</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Anonymised patterns shared by participating clients in the same sector, so common enquiry and booking journeys improve for everyone. Only aggregated topic counts are collected, and nothing is visible to clients until you publish it.
        </p>
      </div>
      <div className="mt-8"><SectorLearningPanel /></div>
    </div>
  );
}