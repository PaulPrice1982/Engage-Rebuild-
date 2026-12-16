// The "How instant replies work" diagram (approved flow design, 07/12/2026: navy cards with amber edges, steps joined
// by arrows, and a band underneath for what every step relies on). Plain HTML, so it reads as an ordered list to a
// screen reader and wraps to one column on a phone.
// What it says follows the runtime rules, not the other way round:
//  - server/shared/answer-first.ts: a reviewed or your-own reply (status confirmed or edited) is the answer, sent
//    before any model call; never while a request form, booking step or guided question is open; every price, figure
//    and claim word is re-checked against approved knowledge each time, and a reply that fails runs the normal path;
//  - server/shared/instant-match.ts: the match is the exact wording, an "Also asked as" wording, or the same meaning
//    with the same facts (months, days, colours, sizes, numbers, names); anything less is no match;
//  - server/shared/answer-cache.ts: an automatic reply is a checked answer from approved knowledge, reused word for
//    word until that knowledge or the published setup changes;
//  - a disabled question is never answered instantly; a suggestion is not used until it is added;
//  - server/shared/answer-first.ts and server/runtime/live-brain-voice.ts (instant first, 2026.12.09): the approved reply
//    is used before any knowledge lookup, word for word in typed chat and in a live voice call, unless a form is open or
//    the visitor may be answering the assistant's own question (help: instant-replies).
const STEPS = [
  { title: 'Visitor asks', lines: ['A question in chat or by voice'] },
  { title: 'Matched to an instant reply', lines: ['Same wording, an "Also asked as" wording, or the same meaning', 'Days, months, colours, sizes and names must match too', 'Not while a booking or form is open, or while the visitor is answering a question the assistant asked'] },
  { title: 'Answered straight away', lines: ['Your approved reply, word for word', 'Used before your knowledge is searched, aiming for under 1 second', 'Spoken word for word in a voice call too', 'Prices and figures checked against approved knowledge each time'] },
];
const STATES = [
  { label: 'Suggested', className: 'ep-badge ep-review', text: 'Waiting in Suggested quick replies. Not used until you add it.' },
  { label: 'Reviewed', className: 'ep-badge ep-live', text: 'You added it, marked it as reviewed or wrote your own wording. Answers straight away.' },
  { label: 'Automatic · live', className: 'ep-badge', text: 'Prepared from approved knowledge and reused word for word while that knowledge stays the same.' },
  { label: 'Disabled', className: 'ep-badge ep-disabled', text: 'Never answered instantly. The question is answered in the normal way.' },
];

export default function InstantReplyFlow() {
  return (
    <figure className="ep-iflow" aria-labelledby="ep-iflow-title">
      <figcaption id="ep-iflow-title" className="ep-iflow-kicker">How a visitor's question is answered</figcaption>
      <ol className="ep-iflow-steps">
        {STEPS.map((step, index) => (
          <li key={step.title} className="ep-iflow-step">
            <span className="ep-iflow-num" aria-hidden="true">{index + 1}</span>
            <strong>{step.title}</strong>
            <ul>{step.lines.map((line) => <li key={line}>{line}</li>)}</ul>
          </li>
        ))}
      </ol>
      <div className="ep-iflow-else">
        <strong>No match, a disabled question, or knowledge has changed</strong>
        <p>Your assistant uses your published Conversation Web next, then your approved knowledge, so nothing is invented.</p>
      </div>
      <dl className="ep-iflow-states" aria-label="Instant reply states">
        {STATES.map((state) => (
          <div key={state.label}><dt><span className={state.className}>{state.label}</span></dt><dd>{state.text}</dd></div>
        ))}
      </dl>
    </figure>
  );
}
