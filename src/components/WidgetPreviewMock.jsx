import { ArrowUp } from 'lucide-react';

const SAMPLE_THREAD = [
  { role: 'visitor', text: 'Do you deliver on Saturdays?' },
  {
    role: 'agent',
    text: 'Yes. Saturday delivery is available across mainland UK on orders placed before 2pm on Friday.',
    source: 'Delivery policy.pdf',
  },
];

export default function WidgetPreviewMock() {
  return (
    <div className="w-full max-w-sm overflow-hidden rounded-lg border border-border bg-card shadow-[0_24px_70px_-40px_rgba(0,0,0,0.45)]">
      <div className="flex items-center gap-3 border-b border-border px-4 py-3">
        <div className="h-8 w-8 rounded-full bg-primary" />
        <div className="min-w-0">
          <p className="font-heading text-sm font-semibold leading-tight">Northgate Cycles</p>
          <p className="text-[11px] text-muted-foreground">Answers from your knowledge only</p>
        </div>
        <span className="ml-auto h-2 w-2 rounded-full bg-emerald-500" />
      </div>

      <div className="space-y-3 px-4 py-4">
        {SAMPLE_THREAD.map((m, i) => (
          <div key={i} className={m.role === 'visitor' ? 'flex justify-end' : 'flex justify-start'}>
            <div className="max-w-[85%]">
              <div
                className={
                  m.role === 'visitor'
                    ? 'rounded-lg rounded-br-sm bg-primary px-3.5 py-2.5 text-sm leading-relaxed text-primary-foreground'
                    : 'rounded-lg rounded-bl-sm bg-muted px-3.5 py-2.5 text-sm leading-relaxed text-foreground'
                }
              >
                {m.text}
              </div>
              {m.source && (
                <p className="mt-1.5 text-[11px] text-muted-foreground">Source · {m.source}</p>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-border px-4 py-3">
        <div className="flex items-center gap-2 rounded-md border border-input px-3 py-2">
          <span className="text-sm text-muted-foreground">Ask a question…</span>
          <span className="ml-auto flex h-6 w-6 items-center justify-center rounded-sm bg-primary text-primary-foreground">
            <ArrowUp className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
    </div>
  );
}