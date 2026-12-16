import { useEffect, useRef, useState } from 'react';
import { Loader2, MessagesSquare, Search, Trash2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import LeadRequests from './LeadRequests';
import ConversationHandoverLink from '@/components/handover/ConversationHandoverLink';
import TestTraceDetails from '@/components/agent/TestTraceDetails';
import { cn } from '@/lib/utils';
import {useRegionalFormat} from '@/lib/RegionalContext';
import {messageSourceLabel,replySourceView} from '../../../server/shared/message-source.mjs';

// Booking options (09/12/2026): the booking link outcome of a conversation. Sent: the assistant gave the visitor the
// business's own Book button (booking_link_offered_at). Opened: the visitor clicked it (booking_link_clicked_at,
// recorded by recordBookingLinkClick). Nothing about the visitor is sent to the booking page, so this is the outcome.
export const bookingLinkOutcome = (conversation) => conversation?.booking_link_clicked_at ? 'Booking link opened' : conversation?.booking_link_offered_at ? 'Booking link sent' : '';

// 09/12/2026 (product owner: "Conversations has no search or delete, and shows at most 50"): the list loads 50 at a
// time with Load more, Search looks through visitor details, topics and message text on the server (this workspace and
// its history window only), and the business owner or an admin can delete a conversation after confirming. Deleting
// removes the transcript; a lead or booking made from it stays in Leads (functions/manageConversations). Detent staff
// (staff) do not see Delete: they use the subject request in the staff console.
// A system line in the transcript (a callback or booking status, a handover notice or a person's message) is not an
// answer from knowledge, so it is never labelled "not covered by knowledge".
const systemLine = (message) => Boolean(message.callback_request_id || message.booking_id || message.live_notice === true || message.live_handover_id || ['person', 'handover_notice'].includes(String(message.author_kind || '')));

export default function ConversationsPanel({ workspace, staff = false }) {
 const {formatDateTime}=useRegionalFormat();
  const [conversations, setConversations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [error, setError] = useState('');
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [queryText, setQueryText] = useState('');
  const [search, setSearch] = useState(null);
  const [listError, setListError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [notice, setNotice] = useState('');
  const request = useRef(0);
  // Two fast clicks on Delete conversation send one request: state updates are not seen until the next render.
  const deletingNow = useRef(false);
  // QA 09/12/2026: focus returns to the Delete button when the dialog closes, or after a delete to the conversation now
  // selected (the list heading when none is left), never to the page body.
  const deleteOpener = useRef(null);
  const listHeading = useRef(null);
  const justDeleted = useRef(false);
  const focusAfterDialog = (event) => {
    event.preventDefault();
    const deleted = justDeleted.current; justDeleted.current = false;
    const next = deleted && typeof document !== 'undefined' ? document.querySelector('[data-conversation-row][aria-current="true"]') : null;
    (deleted ? next || listHeading.current : deleteOpener.current || listHeading.current)?.focus?.();
  };

  // One page of the list or of a search. append keeps what is already shown (Load more); base is the list to add to
  // when the caller has just changed it (a delete), and select picks the first row of the result.
  const load = async ({ query = '', cursor = null, append = false, base = null, select = !append } = {}) => {
    const ticket = ++request.current;
    setListError('');
    if (append) setLoadingMore(true);
    else if (query) setSearching(true);
    try {
      const result = await base44.functions.invoke('getWorkspaceData', { workspaceId: workspace.id, action: 'conversations', ...(query ? { query } : {}), ...(cursor ? { cursor } : {}) });
      if (ticket !== request.current) return;
      const data = result.data || {};
      if (data.error) throw new Error(data.error);
      const page = data.items || [];
      const shown = base || conversations;
      const list = append ? [...shown, ...page.filter((row) => !shown.some((seen) => seen.id === row.id))] : page;
      setConversations(list);
      setNextCursor(data.nextCursor || null);
      setSearch(query ? { query: data.query || query, total: Number(data.total) || 0, limited: data.limited === true } : null);
      if (select) setActive(list[0] || null);
    } catch (problem) {
      if (ticket !== request.current) return;
      const message = problem?.response?.data?.error || (problem?.message && !/status code|network/i.test(problem.message) ? problem.message : '');
      if (append) setListError(message || 'More conversations could not be loaded. Please try again.');
      else if (query) setListError(message || 'The search could not be completed. Please try again.');
      else setError('Conversations could not be loaded. Refresh to retry.');
    } finally {
      if (ticket === request.current) { setLoading(false); setLoadingMore(false); setSearching(false); }
    }
  };

  useEffect(() => {
    setLoading(true); setError(''); setConversations([]); setActive(null); setMessages([]); setNextCursor(null); setSearch(null); setQueryText(''); setNotice(''); setListError('');
    load();
    return () => { request.current++; };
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

  const runSearch = (event) => {
    event?.preventDefault?.();
    const query = queryText.replace(/\s+/g, ' ').trim();
    setNotice('');
    if (!query) { load(); return; }
    if (query.length < 2) { setListError('Type at least 2 characters to search.'); return; }
    load({ query });
  };
  const clearSearch = () => { setQueryText(''); setNotice(''); load(); };
  const loadMore = () => load({ query: search?.query || '', cursor: nextCursor, append: true });

  const removeActive = async () => {
    if (!active || deletingNow.current) return;
    deletingNow.current = true;
    setDeleting(true); setDeleteError('');
    try {
      const result = await base44.functions.invoke('manageConversations', { workspaceId: workspace.id, action: 'delete', conversationId: active.id, confirm: true });
      const data = result.data || {};
      if (data.error) throw new Error(data.error);
      const index = conversations.findIndex((row) => row.id === active.id);
      const rest = conversations.filter((row) => row.id !== active.id);
      setConversations(rest);
      setActive(rest[Math.min(Math.max(index, 0), rest.length - 1)] || null);
      if (search) setSearch({ ...search, total: Math.max(0, search.total - 1) });
      setNotice(data.notice || 'Conversation deleted.');
      justDeleted.current = true;
      setConfirmDelete(false);
      // Every loaded row is gone but there are more: fetch the next page rather than show an empty list.
      if (!rest.length && nextCursor) load({ query: search?.query || '', cursor: nextCursor, append: true, base: [], select: true });
    } catch (problem) {
      const message = problem?.response?.data?.error || (problem?.message && !/status code|network/i.test(problem.message) ? problem.message : '');
      setDeleteError(message || 'The conversation could not be deleted. Nothing was changed. Please try again.');
    } finally {
      deletingNow.current = false;
      setDeleting(false);
    }
  };

  if (error) return <p role="alert" className="py-10 text-sm">{error}</p>;

  if (loading) {
    return (
      <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading conversations…
      </div>
    );
  }

  if (!conversations.length && !search && !nextCursor && !loadingMore) {
    return (
      <>
      {notice && <p role="status" className="mb-4 text-sm">{notice}</p>}
      <div className="rounded-sm border border-dashed border-border px-6 py-14 text-center">
        <MessagesSquare className="mx-auto h-5 w-5 text-muted-foreground" strokeWidth={1.6} />
        <p className="mt-4 font-display text-2xl text-foreground">No conversations yet</p>
        <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-muted-foreground">
          Every chat visitors have with your assistant appears here, with the knowledge it answered from.
        </p>
      </div>
      </>
    );
  }

  const days = Math.min(30, Math.max(1, Number(workspace.conversation_retention_days) || 30));

  return (
    <><LeadRequests workspace={workspace}/><div className="grid grid-cols-1 gap-6 lg:grid-cols-[300px_minmax(0,1fr)]">
      <div className="min-w-0">
        <h2 ref={listHeading} tabIndex={-1} className="font-heading text-lg font-semibold tracking-tight focus:outline-none">Visitor conversations</h2>
        <form role="search" aria-label="Search conversations" className="mt-3 flex gap-2" onSubmit={runSearch}>
          <Input className="min-w-0 flex-1" aria-label="Search conversations" value={queryText} maxLength={100} placeholder="Name, email, phone or words used" onChange={(event) => setQueryText(event.target.value)} />
          <Button type="submit" variant="outline" size="sm" className="shrink-0" aria-label="Search" disabled={searching}><Search className="h-4 w-4" /></Button>
        </form>
        {searching && <p role="status" className="mt-2 text-xs text-muted-foreground">Searching…</p>}
        <p aria-live="polite" className="mt-2 text-xs text-muted-foreground">
          {search
            ? (search.total === 1 ? '1 conversation matches' : search.total + ' conversations match') + ' “' + search.query + '”.'
            : 'Showing ' + (nextCursor ? 'the latest ' : '') + conversations.length + (conversations.length === 1 ? ' conversation' : ' conversations') + ' from the last ' + days + (days === 1 ? ' day.' : ' days.')}
          {search && <> <button type="button" className="underline" onClick={clearSearch}>Clear search</button></>}
        </p>
        {search?.limited && <p className="mt-1 text-xs text-muted-foreground">Only your most recent conversations were searched.</p>}
        {listError && <p role="alert" className="mt-2 text-sm text-destructive">{listError}</p>}
        {notice && <p role="status" className="mt-2 text-sm">{notice}</p>}
        {search && !conversations.length ? (
          <p className="mt-4 rounded-sm border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            No conversations match “{search.query}”. Try a name, an email address, a phone number or a word the visitor used.
          </p>
        ) : (
        <ul aria-label="Visitor conversations" className="kb-scroll mt-4 max-h-[540px] divide-y divide-border overflow-y-auto border-y border-border">
          {conversations.map((conversation) => (
            <li key={conversation.id}>
              <button
                type="button"
                data-conversation-row=""
                aria-current={active?.id === conversation.id ? 'true' : undefined}
                onClick={() => { setActive(conversation); setDeleteError(''); }}
                className={cn(
                  'w-full px-1 py-3 text-left transition-colors',
                  active?.id === conversation.id ? 'bg-muted' : 'hover:bg-muted/60'
                )}
              >
                <p className="truncate text-sm text-foreground">{conversation.preview || 'New conversation'}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDateTime(conversation.updated_date || conversation.created_date)} · {conversation.message_count || 0} messages{conversation.bd_score_percentage!==undefined?' · '+conversation.bd_score_percentage+'%'+(conversation.bd_lead_qualified?' · Lead':''):''}{bookingLinkOutcome(conversation)?' · '+bookingLinkOutcome(conversation):''}
                </p>
                {conversation.matched?.length ? <p className="mt-0.5 text-xs text-muted-foreground">Found in: {conversation.matched.join(', ')}</p> : null}
              </button>
            </li>
          ))}
        </ul>
        )}
        {nextCursor && (
          <Button type="button" variant="outline" size="sm" className="mt-3 w-full" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? 'Loading…' : 'Load more'}
          </Button>
        )}
      </div>

      <div className="min-w-0 rounded-sm border border-border">
        <div className="border-b border-border px-4 py-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-heading text-sm font-medium">Transcript</p>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {active?.visitor_id ? 'Visitor ' + String(active.visitor_id).slice(0, 8) : 'Visitor'}
                {active?.page_url ? ` · ${active.page_url}` : ''}
              </p>
            </div>
            {active && !staff && (
              <Button ref={deleteOpener} type="button" variant="outline" size="sm" className="shrink-0" onClick={() => { setDeleteError(''); setConfirmDelete(true); }}>
                <Trash2 className="h-4 w-4" /> Delete conversation
              </Button>
            )}
          </div>
          {active?.topics?<p className="mt-0.5 text-xs text-muted-foreground">Topics: {active.topics}</p>:null}
          {bookingLinkOutcome(active)?<p className="mt-0.5 text-xs text-muted-foreground" data-booking-link-outcome="">{bookingLinkOutcome(active)}{active.booking_link_clicked_at?' '+formatDateTime(active.booking_link_clicked_at):''}</p>:null}
          {active&&<ConversationHandoverLink workspace={workspace} conversationId={active.id}/>}
        </div>

        <div className="kb-scroll max-h-[500px] space-y-4 overflow-y-auto px-4 py-4">
          {!active ? (
            <p className="py-6 text-sm text-muted-foreground">Choose a conversation to read it here.</p>
          ) : loadingThread ? (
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
                    {/* Build two: a system line (callback, booking, live notice, a person) is never labelled not covered by knowledge. */}
                    {messageSourceLabel(systemLine(message) ? { ...message, grounded: null } : message)}
                  </p>
                  {/* Build 6.1: where this reply came from (area, the record, and when, DD/MM/YYYY HH:MM UK time). Shown to the business only. */}
                  {(() => { const source = replySourceView(message); if (!source) return null;
                    return source.recorded
                      ? <p data-reply-source="" className="mt-0.5 text-[11px] text-muted-foreground"><span className="font-medium">Source:</span> <span data-reply-source-area="">{source.area}</span> · <span data-reply-source-record="">{source.record}</span> · <time data-reply-source-time="" dateTime={message.reply_source?.at || message.created_date}>{source.when}</time></p>
                      : <p data-reply-source="" className="mt-0.5 text-[11px] text-muted-foreground">{source.record}{source.when ? ' · ' + source.when : ''}</p>; })()}
                  {message.test_trace&&<details className="mt-2 rounded-md border bg-card p-3 text-xs"><summary className="cursor-pointer font-medium">Test audit · {Math.max(0,Math.round(Number(message.test_trace.timings?.totalMs)||0))} ms total</summary><div className="mt-3"><TestTraceDetails trace={message.test_trace}/></div></details>}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
    <Dialog open={confirmDelete} onOpenChange={(open) => { if (!deleting) setConfirmDelete(open); }}><DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-lg" onCloseAutoFocus={focusAfterDialog}>
      <DialogHeader>
        <DialogTitle>Delete this conversation?</DialogTitle>
        <DialogDescription>This cannot be undone. The transcript is removed for good. If the visitor left their details or booked, the lead and any booking stay in Leads, but without the transcript.</DialogDescription>
      </DialogHeader>
      {deleteError && <p role="alert" className="text-sm text-destructive">{deleteError}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" disabled={deleting} onClick={() => setConfirmDelete(false)}>Cancel</Button>
        <Button type="button" variant="destructive" disabled={deleting} onClick={removeActive}>{deleting ? 'Deleting…' : 'Delete conversation'}</Button>
      </div>
    </DialogContent></Dialog></>
  );
}
