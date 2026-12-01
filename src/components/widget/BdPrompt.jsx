import { useState } from 'react';
import { cn } from '@/lib/utils';

export default function BdPrompt({ bd, busy, onAnswer }) {
  const [picked, setPicked] = useState([]);
  const question = bd?.question;
  if (!question) return null;
  const choices = question.choices || [];
  const type = question.answer_type || 'text';
  const send = (text) => { setPicked([]); onAnswer(text); };

  return (
    <section className="border-t border-border bg-muted/40 px-4 py-3" aria-label="Question from the assistant">
      <p className="text-[11px] uppercase tracking-[0.18em] text-muted-foreground">One quick question</p>
      <p className="mt-1.5 text-sm font-medium text-foreground">{question.wording}</p>
      {question.help_text && <p className="mt-1 text-[11px] text-muted-foreground">{question.help_text}</p>}

      {type === 'single_choice' && choices.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {choices.map((choice) => (
            <button key={choice} type="button" disabled={busy} onClick={() => send(choice)}
              className="rounded-full border border-border bg-background px-3 py-1.5 text-xs transition-colors hover:border-foreground disabled:opacity-50">
              {choice}
            </button>
          ))}
        </div>
      )}

      {type === 'multi_choice' && choices.length > 0 && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-2">
            {choices.map((choice) => (
              <button key={choice} type="button" disabled={busy}
                onClick={() => setPicked((prev) => (prev.includes(choice) ? prev.filter((item) => item !== choice) : [...prev, choice]))}
                className={cn('rounded-full border px-3 py-1.5 text-xs transition-colors disabled:opacity-50',
                  picked.includes(choice) ? 'border-foreground bg-foreground text-background' : 'border-border bg-background hover:border-foreground')}>
                {choice}
              </button>
            ))}
          </div>
          <button type="button" disabled={busy || !picked.length} onClick={() => send(picked.join(', '))}
            className="rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-40">
            {picked.length ? 'Send ' + picked.length + ' answer' + (picked.length === 1 ? '' : 's') : 'Choose one or more'}
          </button>
        </div>
      )}

      {type === 'confirmation' && (
        <div className="mt-3 flex gap-2">
          <button type="button" disabled={busy} onClick={() => send('Yes')} className="rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50">Yes</button>
          <button type="button" disabled={busy} onClick={() => send('No')} className="rounded-sm border border-border px-3 py-1.5 text-xs disabled:opacity-50">No</button>
        </div>
      )}

      {['text', 'number', 'email', 'phone', 'timezone', 'date_window'].includes(type) && (
        <p className="mt-2 text-[11px] text-muted-foreground">Type your answer below and send it as a normal message.</p>
      )}
    </section>
  );
}