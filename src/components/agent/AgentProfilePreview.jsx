import { Sparkles } from 'lucide-react';

const ROW = 'grid gap-1 border-t border-border pt-3';

function Block({ label, children }) {
  return (
    <div className={ROW}>
      <p className="font-heading text-[11px] uppercase tracking-[0.18em] text-muted-foreground">{label}</p>
      <p className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{children}</p>
    </div>
  );
}

export default function AgentProfilePreview({ profile, sectorKey, sectors }) {
  const live = (sectors || []).find((item) => item.key === sectorKey);
  const persona = live?.persona || profile?.persona || '';
  const guidance = profile?.guidance || [];
  const active = guidance.filter((item) => item.status === 'adopted');

  return (
    <aside className="space-y-4 rounded-sm border border-border bg-muted/40 p-6">
      <div>
        <p className="font-heading text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Effective configuration</p>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          What your assistant works from in text and voice conversations, newest settings last saved.
        </p>
      </div>
      <p className="grid gap-3">
        <span className="grid grid-cols-[110px_1fr] gap-2 text-sm">
          <span className="text-muted-foreground">Sector</span>
          <span>{live?.label || profile?.sectorLabel || 'Not set'}</span>
        </span>
        <span className="grid grid-cols-[110px_1fr] gap-2 text-sm">
          <span className="text-muted-foreground">Tone</span>
          <span>{profile?.tone || 'Not set'}</span>
        </span>
        <span className="grid grid-cols-[110px_1fr] gap-2 text-sm">
          <span className="text-muted-foreground">Language</span>
          <span>{profile?.language || 'Follows the visitor'}</span>
        </span>
      </p>
      {persona && <Block label="Persona">{persona}</Block>}
      {profile?.instructions && <Block label="Your instructions">{profile.instructions}</Block>}
      {profile?.script && <Block label="Script">{profile.script}</Block>}
      <div className={ROW}>
        <p className="font-heading text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Adopted improvements</p>
        {active.length ? (
          <ul className="mt-1 space-y-2 text-sm">
            {active.map((item) => (
              <li key={item.id} className="flex gap-2">
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span>
                  <span className="text-muted-foreground">{item.origin === 'sector_learning' ? 'Sector · ' : 'Your conversations · '}</span>
                  {item.guidance}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-sm text-muted-foreground">None adopted yet. Approved improvements appear in the Conversations tab.</p>
        )}
      </div>
      <p className="border-t border-border pt-3 text-xs leading-relaxed text-muted-foreground">
        Your own instructions outrank shared sector guidance. All of this shapes wording only: facts still come from your approved knowledge, and approval and access rules are untouched.
      </p>
    </aside>
  );
}