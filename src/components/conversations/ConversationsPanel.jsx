import { useEffect, useState } from 'react';
import { Loader2, MessagesSquare } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import LeadRequests from './LeadRequests';
import ConversationHandoverLink from '@/components/handover/ConversationHandoverLink';
import TestTraceDetails from '@/components/agent/TestTraceDetails';
import { cn } from '@/lib/utils';
import {useRegionalFormat} from '@/lib/RegionalContext';

export default function ConversationsPanel({ workspace }) {
 const {formatDateTime}=useRegionalFormat();
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError(''); setConversations([]); setActive(null); setMessages([]);
    base44.functions.invoke('getWorkspaceData', {workspaceId:workspace.id,action:'conversations'}).then((result) => {
      if (cancelled) return;
      const list = result.data?.items || [];
      setConversations(list);
      setActive(list[0] || null);
      setLoading(false);
    }).catch(() => { if (!cancelled) { setError('Conversations could not be loaded. Refresh to retry.'); setLoading(false); } });
    return () => {
      cancelled = true;
    };
  }, [workspace.id]);

  useEffect(() => {
    if (!active) {
      setMessages([]);
      return;
    }
    let cancelled = false;
    setLoadingThread(true); setMessages([]); setError('');
    base44.functions.invoke('getWorkspaceData', {workspaceId:workspace.id,action:'messages',conversationId:active.id}).then((result) => {
      if (cancelled) return;
      setMessages(result.data?.items || []);
      setLoadingThread(false);
    }).catch(() => { if (!cancelled) { setError('The transcript could not be loaded. Please try again.'); setLoadingThread(false); } });
    return () => {
      cancelled = true;
    };
  }, [active]);

  if (error) return <p role="alert" className="py-10 text-sm">{error}</p>;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading conversations…
      </div>
    );
  }

  if (!conversations.length) {
    return (
      <div className="rounded-sm border border-dashed border-border px-6 py-14 text-center">
        <MessagesSquare className="mx-auto h-5 w-5 text-muted-foreground" strokeWidth={1.6} />
        <p className="mt-4 font-display text-2xl text-foreground">No conversations yet</p>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
          Every chat visitors have with your assistant appears here, with the knowledge it answered from.
        </p>
      </div>
    );
  }

  return (
    <><LeadRequests workspace={workspace}/><div className="grid gap-6 lg:grid-cols-[300px_1fr]">
      <div>
        <h2 className="font-heading text-lg font-semibold tracking-tight">Visitor conversations</h2>
        <ul className="kb-scroll mt-4 max-h-[540px] divide-y divide-border overflow-y-auto border-y border-border">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                onClick={() => setActive(conversation)}
                className={cn(
                  'w-full px-1 py-3 text-left transition-colors',
                  active?.id === conversation.id ? 'bg-muted' : 'hover:bg-muted/60'
                )}
              >
                <p className="truncate text-sm text-foreground">{conversation.preview || 'New conversation'}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDateTime(conversation.updated_date || conversation.created_date)} · {conversation.message_count || 0} messages{conversation.bd_score_percentage!==undefined?' · '+conversation.bd_score_percentage+'%'+(conversation.bd_lead_qualified?' · Lead':''):''}
                </p>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="rounded-sm border border-border">
        <div className="border-b border-border px-4 py-3">
          <p className="font-heading text-sm font-medium">Transcript</p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {active?.visitor_id ? 'Visitor ' + String(active.visitor_id).slice(0, 8) : 'Visitor'}
            {active?.page_url ? ` · ${active.page_url}` : ''}
          </p>
          {active?.topics?<p className="mt-0.5 text-xs text-muted-foreground">Topics: {active.topics}</p>:null}
          {active&&<ConversationHandoverLink workspace={workspace} conversationId={active.id}/>}
        </div>

        <div className="kb-scroll max-h-[500px] space-y-4 overflow-y-auto px-4 py-4">
          {loadingThread ? (
            <div className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading transcript…
            </div>
          ) : (
            messages.map((message) => (
              <div key={message.id} className={message.role === 'visitor' ? 'flex justify-end' : 'flex justify-start'}>
                <div className="max-w-[80%]">
                  <div
                    className={cn(
                      'whitespace-pre-line rounded-lg px-3.5 py-2.5 text-sm leading-relaxed',
                      message.role === 'visitor'
                        ? 'rounded-br-sm bg-primary text-primary-foreground'
                        : 'rounded-bl-sm bg-muted text-foreground'
                    )}
                  >
                    {message.content}
                  </div>
                  {/* Cards the visitor was shown with this reply (product, listing or page), as stored on the message. */}
                  {message.cards?.length>0&&<ul aria-label="Cards shown to the visitor" className="mt-1.5 space-y-1 rounded-md border bg-card p-2 text-xs">
                    {message.cards.map((card,i)=><li key={card.type+':'+(card.id||i)} className="flex flex-wrap gap-x-2"><span className="text-muted-foreground">{card.type==='page'?'Page':card.type==='listing'?'Listing':card.upsell?'Suggested product':'Product'}</span><span className="font-medium">{card.title}</span>{card.price&&<span>{card.price}</span>}{/^https?:\/\//.test(card.url||'')&&<a href={card.url} target="_blank" rel="noopener noreferrer" className="underline">Open</a>}</li>)}
                  </ul>}
                  <p className="mt-1.5 text-[11px] text-muted-foreground">
                    {formatDateTime(message.created_date)}
                    {message.sources?.length ? ` · from ${message.sources.join(', ')}` : ''}
                    {message.role === 'agent' && message.grounded === false ? ' · not covered by knowledge' : ''}
                  </p>
                  {message.test_trace&&<details className="mt-2 rounded-md border bg-card p-3 text-xs"><summary className="cursor-pointer font-medium">Test audit · {Math.max(0,Math.round(Number(message.test_trace.timings?.totalMs)||0))} ms total</summary><div className="mt-3"><TestTraceDetails trace={message.test_trace}/></div></details>}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div></>
  );
}
