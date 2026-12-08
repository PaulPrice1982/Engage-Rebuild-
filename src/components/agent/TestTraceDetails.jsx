export default function TestTraceDetails({trace}){
 const timing=trace?.timings||{},items=Array.isArray(trace?.knowledgeUsed)?trace.knowledgeUsed:[];
 const metrics=[['Knowledge fetch',timing.knowledgeFetchMs],['Passage match',timing.knowledgeMatchMs],['Answer draft',timing.answerGenerationMs],...(timing.answerVerificationMs!==undefined?[['Answer verification',timing.answerVerificationMs]]:[]),['Conversation routing',timing.qualificationMs],['Total',timing.totalMs]];
 const scope=trace?.scope==='outside_approved_knowledge'?'Outside approved knowledge':trace?.scope==='answered_from_approved_knowledge'?'Answered from approved knowledge':trace?.scope==='approved_service_verified'?'Approved service verified':'No business knowledge used';
 const bd=trace?.bd;
 const actions={follow_up:'Asked a qualification question',handoff_offer:'Offered team contact',request_details:'Started collecting request details',answer_only:'No qualification question asked',clarification:'Clarified the visitor’s question',scope_declined:'Declined an unrelated request',unavailable:'Could not complete enquiry routing'};
 const knowledgeSearch={built:'Built workspace search index',reused:'Reused workspace search index',direct:'Searched directly',empty:'No approved knowledge',skipped:'Knowledge search skipped'}[trace?.knowledgeIndex];
 return <div className="space-y-3 text-xs">
  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
   {metrics.map(([label,value])=><div key={label} className="rounded-md border bg-background px-2.5 py-2 font-medium tabular-nums">{label} {Number.isFinite(Number(value))?Math.max(0,Math.round(Number(value))):0} ms</div>)}
  </div>
  {bd&&<section aria-label="Enquiry routing details" className="space-y-1.5 rounded-md border bg-background p-3">
   <h4 className="font-semibold">Enquiry routing</h4>
   {bd.version>0&&<p className="text-muted-foreground">Enquiry configuration version {bd.version}</p>}
   <p>{actions[bd.action]||actions.answer_only}</p>
   {bd.objective&&<p className="text-muted-foreground">Objective · {bd.objective}</p>}
   {bd.question&&<p className="whitespace-pre-wrap text-sm font-medium">{bd.question}</p>}
  </section>}
  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
   <span>{scope}</span>
   {knowledgeSearch&&<span>{knowledgeSearch}</span>}
   {trace?.replyMode&&<span>{{summary:'Checked summary',recovered:'Answer rebuilt from your approved knowledge',quotation:'Exact quotation requested',unavailable:'Reply withheld',escalation:'Answer unavailable for a verified service'}[trace.replyMode]}</span>}
   <span>{Number(trace?.knowledgeMatches)||0} possible matches in your knowledge</span>
   <span>{items.length} used in the answer</span>
   {trace?.provider&&<span>{trace.provider}{trace.model?' · '+trace.model:''}</span>}
  </div>
  {items.length?<ul className="space-y-2">{items.map((item,index)=><li key={item.sourceId||index} className="rounded-md bg-muted/60 p-3">
   <p className="font-semibold">{item.title||'Approved knowledge'}</p>
   <p className="mt-1 whitespace-pre-wrap leading-relaxed text-muted-foreground">{item.excerpt}</p>
   {item.sourceId&&<p className="mt-2 font-mono text-[10px] text-muted-foreground">Source ID · {item.sourceId}</p>}
  </li>)}</ul>:<p className="rounded-md bg-muted/60 p-3 leading-relaxed text-muted-foreground">{trace?.scope==='outside_approved_knowledge'?'The request was outside the business’s approved information. The assistant redirected the visitor to business topics.':trace?.scope==='approved_service_verified'?'Approved knowledge verified the service for qualification.':'Nothing in your approved knowledge supported this reply. If you expected an answer, check the knowledge is approved and uses the words visitors use.'}</p>}
 </div>;
}
