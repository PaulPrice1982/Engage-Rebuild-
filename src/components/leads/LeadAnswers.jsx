import { Badge } from '@/components/ui/badge';

export default function LeadAnswers({ answers }) {
  if (!answers.length) {
    return <p className="text-sm text-muted-foreground">No qualification answers were recorded. The conversation is still available below.</p>;
  }
  return (
    <div className="space-y-3">
      {answers.map((answer) => (
        <div key={answer.id || answer.key + answer.at} className="rounded-sm border border-border p-4">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">{String(answer.key).replace(/_/g, ' ')}</p>
            <Badge variant={answer.source === 'visitor' ? 'default' : 'secondary'}>{answer.source}</Badge>
            {answer.confirmed === true
              ? <Badge variant="outline">Confirmed</Badge>
              : <Badge variant="secondary">Not confirmed — check before acting</Badge>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Question version {answer.questionVersion||"not recorded"} · extraction confidence {typeof answer.confidence==="number"?Math.round(answer.confidence*100)+"%":"not recorded"}</p>
          <p className="mt-2 text-sm">{answer.value}</p>
          {answer.raw && answer.raw !== answer.value && <p className="mt-1 text-xs text-muted-foreground">Visitor said: “{answer.raw}”</p>}
          {(answer.evidence?.length || answer.quotes?.length)>0 && (
            <div className="mt-3 space-y-2 border-l-2 border-border pl-3">
              <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Evidence</p>
              {answer.evidence?.length ? answer.evidence.map(item=><div key={item.id}><p className="text-xs leading-relaxed text-muted-foreground">“{item.content}”</p><button type="button" className="mt-1 text-xs underline" onClick={()=>{const target=document.getElementById('lead-message-'+item.id);target?.scrollIntoView({behavior:'smooth',block:'center'});target?.focus();}}>View supporting message</button></div>) : answer.quotes.map((quote) => <p key={quote} className="text-xs leading-relaxed text-muted-foreground">“{quote}”</p>)}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}