import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';

// Usage counts for the list pages and the dashboard's Most popular sources table.
// area: 'instant' | 'knowledge' | 'flows'. month: 'YYYY-MM'.
// Returns { hits: Map<key, number>, loading }. Keys:
//   instant   -> the instant reply's normalised question (lower case, trimmed, single spaces)
//   knowledge -> the KnowledgeSource id
//   flows     -> the Conversation Web route id
// Backed by the getUsageHits function. Until it answers, or if it fails, every count is 0 and the page still works.
export const usageKey = (text) => String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();

export default function useUsageHits(workspaceId, area, month) {
  const [state, setState] = useState({ hits: new Map(), loading: true });
  useEffect(() => {
    let live = true;
    setState((s) => ({ hits: s.hits, loading: true }));
    base44.functions.invoke('getUsageHits', { workspaceId, area, month })
      .then((response) => {
        const data = response?.data ?? response;
        if (live) setState({ hits: new Map(Object.entries(data?.hits || {})), loading: false });
      })
      .catch(() => { if (live) setState({ hits: new Map(), loading: false }); });
    return () => { live = false; };
  }, [workspaceId, area, month]);
  return state;
}
