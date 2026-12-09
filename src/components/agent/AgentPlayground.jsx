import {randomId} from '@/lib/randomId';
import {useCallback,useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import WidgetChat from '@/components/widget/WidgetChat';
import TestTraceDetails from '@/components/agent/TestTraceDetails';
import {widgetHostOrigin} from '@/lib/widget-origin';
import {BookOpen,ExternalLink} from 'lucide-react';
export default function AgentPlayground({workspace}) {
 const [config,setConfig]=useState(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0),[reviews,setReviews]=useState([]);
 const [knowledge,setKnowledge]=useState(null),[knowledgeLoading,setKnowledgeLoading]=useState(false),[knowledgeError,setKnowledgeError]=useState('');
 const showKnowledgeReview=config?.guidedHandoffEnabled===true;
 const reportField=useRef(null);
 useEffect(()=>{if(knowledge)reportField.current?.scrollIntoView({block:'nearest'});},[knowledge]);
 async function reviewKnowledge(){
  if(!showKnowledgeReview||knowledgeLoading)return;
  setKnowledgeLoading(true);setKnowledgeError('');setKnowledge(null);
  try{
   const {data}=await base44.functions.invoke('getWorkspaceData',{action:'knowledgeReview',workspaceId:workspace.id});
   setKnowledge(data);
  }catch(err){setKnowledgeError(err?.response?.data?.error||'The approved knowledge could not be loaded. Try again.');}
  finally{setKnowledgeLoading(false);}
 }
 useEffect(()=>{let cancelled=false;setConfig(null);setError('');setReviews([]);
 base44.functions.invoke('getWidgetConfig',{key:workspace.embed_key,hostOrigin:widgetHostOrigin(),testHarness:true}).then(response=>{const data=response?.data??response;if(data.error)throw Error(data.error);if(data.status==='off')throw Error('The assistant is switched off, so it cannot be tried here. Switch it on from the Dashboard or Add to website.');if(!data.config)throw Error('This assistant is unavailable.');if(!cancelled)setConfig(data.config);}).catch(err=>{if(!cancelled)setError(err?.response?.data?.error||err?.message||'The agent could not be opened. Check that it is active and try again.');});
 return ()=>{cancelled=true;};},[workspace.id,workspace.embed_key,attempt]);
 const reviewTrace=useCallback((entry)=>{if(!entry?.trace)return;setReviews(current=>[{...entry,id:randomId(),time:entry.createdAt?new Date(entry.createdAt).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):new Date().toLocaleTimeString([],{hour:'numeric',minute:'2-digit'})},...current].slice(0,12));},[]);
 return <div className="space-y-4">
  <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
   <div><p className="mt-1 text-sm text-muted-foreground">See which approved knowledge supports each reply and how the assistant qualifies the enquiry.</p></div>
   <a target="_blank" rel="noreferrer" href={'/widget?key='+encodeURIComponent(workspace.embed_key)} className="inline-flex h-9 items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium hover:bg-muted"><ExternalLink className="h-4 w-4"/>Open separately</a>
  </header>
  <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(360px,420px)]">
   <section className="min-h-[640px] rounded-xl border bg-card p-5" aria-label="Knowledge used in the test conversation">
    <div className="flex items-start gap-3 border-b pb-4"><span className="flex h-9 w-9 items-center justify-center rounded-md bg-muted"><BookOpen className="h-4 w-4"/></span><div><h3 className="font-semibold">Test trace</h3><p className="mt-1 text-xs text-muted-foreground">What the assistant looked up, how long it took and which of your knowledge it used, for each reply.</p></div></div>
    {!reviews.length?<div className="py-12 text-center"><p className="text-sm font-medium">Test details will appear here</p><p className="mx-auto mt-2 max-w-sm text-xs leading-relaxed text-muted-foreground">Ask the assistant about a service or policy. Each reply shows how long finding and checking the answer took, and the exact parts of your approved knowledge it used.</p></div>:<div className="max-h-[570px] space-y-4 overflow-y-auto py-4" aria-live="polite">{reviews.map((review,index)=><article key={review.id} className="space-y-3 rounded-lg border bg-background p-4"><div className="flex items-center justify-between gap-2"><span className="text-[11px] font-medium text-muted-foreground">{index===0?'Latest reply':'Earlier reply'}</span><time className="text-[11px] text-muted-foreground">{review.time}</time></div><p className="text-sm font-medium">{review.question}</p><TestTraceDetails trace={review.trace}/></article>)}</div>}
    <details className="border-t pt-3 text-xs text-muted-foreground"><summary className="cursor-pointer">Testing voice</summary><p className="mt-2">Voice answers use the same approved response path. Detent manages voice settings. If microphone access is blocked here, open the assistant separately.</p></details>
    <details className="border-t pt-3 text-xs text-muted-foreground" data-cards-preview=""><summary className="cursor-pointer">Product and page cards: {workspace.cards_enabled===true?'on':'off'}</summary><p className="mt-2">{workspace.cards_enabled===true?'Ask about a page, a listing or a product here and the matching cards appear under the reply, exactly as visitors see them. Listings come from your catalogue on Workspace → Catalogue. Cards only use your own records: your website, your catalogue and your store.':'Switch on Product and page cards in Assistant settings to preview them here.'}</p></details>
   </section>
   <div className="h-[640px] overflow-hidden rounded-xl border bg-card shadow-sm">{error?<div className="space-y-3 p-5 text-sm"><p role="alert">{error}</p><button type="button" className="rounded-md border px-3 py-2" onClick={()=>setAttempt(value=>value+1)}>Try again</button></div>:config?<WidgetChat key={workspace.id} workspaceKey={workspace.embed_key} config={config} testHarness onTestTrace={reviewTrace} onKnowledgeReview={showKnowledgeReview?reviewKnowledge:undefined} onNewConversation={()=>setReviews([])}/>:<p className="p-5 text-sm text-muted-foreground">Opening assistant…</p>}</div>
  </div>
  {showKnowledgeReview&&<section className="space-y-3 rounded-xl border bg-card p-5" aria-labelledby="knowledge-review-title">
   <div className="flex flex-wrap items-start justify-between gap-3">
    <div><h3 id="knowledge-review-title" className="font-semibold">Knowledge review</h3><p className="mt-1 text-sm text-muted-foreground">Review approved knowledge by source. Type or say “review knowledge” in the test chat.</p></div>
    <button type="button" className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted" disabled={knowledgeLoading} onClick={reviewKnowledge}>{knowledgeLoading?'Reviewing…':'Review knowledge'}</button>
   </div>
   {knowledgeError&&<p role="alert" className="text-sm text-destructive">{knowledgeError}</p>}
   {knowledgeLoading&&<p role="status" className="text-sm text-muted-foreground">Loading approved knowledge…</p>}
   {knowledge&&<>
    <p role="status" className="text-sm text-muted-foreground">{knowledge.workspaceName} · {knowledge.groups.length} approved {knowledge.groups.length===1?'source':'sources'}</p>
    <textarea ref={reportField} aria-label="Approved knowledge report" className="min-h-64 w-full rounded-md border bg-background p-3 text-sm leading-relaxed" readOnly value={knowledge.groups.length?knowledge.groups.map(group=>[group.title,...(group.paragraphs.length?group.paragraphs:['No readable text in this source.'])].join('\n\n')).join('\n\n──────────\n\n'):'This workspace has no active approved knowledge.'}/>
   </>}
  </section>}
 </div>;
}
