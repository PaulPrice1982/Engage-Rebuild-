import { Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {useRegionalFormat} from '@/lib/RegionalContext';

export default function SectorInsights({ state, busy, onAdopt }) {
 const {formatDateTime}=useRegionalFormat();
  const items = state?.sectorInsights || [];
  return (
    <section className="mt-10 border-t border-border pt-8">
      <h2 className="font-heading text-lg font-semibold tracking-tight">Shared sector improvements</h2>
      <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-muted-foreground">
        Reviewed improvements built from aggregated topic categories in your sector. One participating business can contribute after there is activity to aggregate. No transcripts, names or business facts take part, and your instructions and approved knowledge always take precedence.
      </p>
      {!state?.participation ? (
        <p className="mt-4 rounded-sm border border-dashed border-border p-4 text-sm text-muted-foreground">
          Shared improvements are managed by Detent. Contact the team if you need help.
        </p>
      ) : !items.length ? (
        <p className="mt-4 rounded-sm border border-dashed border-border p-4 text-sm text-muted-foreground">
          Nothing published for your sector yet. Participating businesses see these as soon as enough of them share a pattern.
        </p>
      ) : (
        <ul className="mt-4 divide-y divide-border border-y border-border">
          {items.map((item) => (
            <li key={item.id} className="flex flex-wrap items-start gap-4 py-5">
              <Users className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.6} />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{item.title}</p>
                {item.summary && <p className="mt-1 text-xs text-muted-foreground">{item.summary}</p>}
                <p className="mt-2 text-sm leading-relaxed">{item.guidance}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {item.contributing_clients || 0} participating businesses{item.published_at ? ` · shared ${formatDateTime(item.published_at)}` : ''}
                </p>
              </div>
              <Button size="sm" variant={item.adopted ? 'outline' : 'default'} disabled={!!busy} onClick={() => onAdopt(item.id)}>
                {item.adopted ? 'Adopted' : 'Adopt'}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-muted-foreground">Adopted guidance can be retired at any time, which removes it from future conversations straight away.</p>
    </section>
  );
}
