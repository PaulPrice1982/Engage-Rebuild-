import { useState } from 'react';
import { ChevronRight, Info, X } from 'lucide-react';

// Shared pieces of the Engage list-page layout (UI prototype, 07/12/2026): the usage month and activity row, the
// "Used in N answers this month" line on a record, the Quick actions grid and the "How answers work together" explainer.
// Instant replies, Knowledge and Conversation Web all use these so the three pages stay identical in structure.

export const currentMonth = () => new Date().toISOString().slice(0, 7);

// month: 'YYYY-MM'. activity: 'all' | 'used' | 'unused'. Both are controlled by the page.
export function UsageFilters({ month, onMonth, activity, onActivity }) {
  const [explain, setExplain] = useState(false);
  return (
    <div className="ep-usage-tools">
      <label>Usage month
        <input type="month" value={month} max={currentMonth()} onChange={(e) => onMonth(e.target.value || currentMonth())} aria-label="Usage month" />
      </label>
      <label>Activity
        <select value={activity} onChange={(e) => onActivity(e.target.value)} aria-label="Activity">
          <option value="all">All records</option>
          <option value="used">Used this month</option>
          <option value="unused">Not used this month</option>
        </select>
      </label>
      <button type="button" className="ep-btn" onClick={() => setExplain(true)}>How answers work together</button>
      {explain && (
        <div className="ep-explain" role="dialog" aria-modal="true" aria-label="How answers work together" onKeyDown={(e) => e.key === 'Escape' && setExplain(false)}>
          <div className="ep-explain-card">
            <button type="button" className="ep-panel-close" aria-label="Close" onClick={() => setExplain(false)} autoFocus><X size={16} /></button>
            <h2>How answers work together</h2>
            <p>Every message, typed or spoken, is answered in this order:</p>
            <ol>
              <li><b>Instant replies</b> come first. A common question is answered straight away, word for word, when the wording you approved still matches your knowledge.</li>
              <li><b>Conversation Web</b> comes next. When a visitor says one of the things listed under What visitors say on a published step, the assistant answers with that step's response, in its own natural words, and then guides the visitor through the journey one step at a time.</li>
              <li><b>Knowledge</b> answers everything else, and is the approved material every answer is checked against. Nothing outside it is stated as fact.</li>
            </ol>
            <p className="ep-small">Hits count how often each record was used in a visitor conversation in the chosen month.</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function HitsLine({ count }) {
  const n = Number(count) || 0;
  return <span className="ep-hits">Used in {n} {n === 1 ? 'answer' : 'answers'} this month</span>;
}

// Applies the Activity filter to a list, given a key function and a Map of key -> hits.
export function byActivity(items, activity, hits, keyOf) {
  if (activity === 'used') return items.filter((item) => (hits.get(keyOf(item)) || 0) > 0);
  if (activity === 'unused') return items.filter((item) => !(hits.get(keyOf(item)) || 0));
  return items;
}

// items: [{ label, detail, icon (lucide component), onClick, disabled }]
export function QuickActions({ items }) {
  if (!items?.length) return null;
  return (
    <section className="ep-quick" aria-label="Quick actions">
      <h2>Quick actions</h2>
      <div className="ep-quick-grid">
        {items.map(({ label, detail, icon: Icon = Info, onClick, disabled }) => (
          <button key={label} type="button" className="ep-quick-card" onClick={onClick} disabled={disabled}>
            <i aria-hidden="true"><Icon size={16} /></i>
            <span><strong>{label}</strong><small>{detail}</small></span>
            <ChevronRight size={16} aria-hidden="true" className="ep-quick-arrow" />
          </button>
        ))}
      </div>
    </section>
  );
}
