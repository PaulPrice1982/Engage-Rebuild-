// Spec v3.1 UP-01, SCALE-07: which lock (if any) the API holds around a function call.
//
// Before v3.1 almost every function ran inside one SQL transaction holding an exclusive lock on the whole customer
// workspace for its full duration. A knowledge upload (parsing and indexing on the API process) therefore blocked
// every settings change, every voice start and, through chat admission, every visitor of that customer.
//
// Now each function falls into one of three groups:
//  - unlocked: the function takes its own short locks where it needs them (chat, uploads, jobs) or only reads.
//  - scoped: the function still runs in one transaction, but under a lock for its own feature area of the workspace,
//    so an upload, a Conversation Web edit and an instant-reply decision no longer wait for each other.
//  - workspace: every other function keeps the original whole-workspace lock (unchanged behaviour).
export const UNLOCKED=new Set([
 // Pre-v3.1 direct functions: their own short locks.
 'chatWithAgent','switchConversationMode','manageCallbacks','manageInternalCalendar','converseWithAgent','askDetent','manageCustomerOnboarding','manageBridalSpeechEngine',
 // v3.1: an upload only stages files and queues a job; the worker indexes under per-source locks (shared/jobs.ts).
 'ingestDocument','manageJobs',
 // v0.7 seller: Your best seller queues jobs and takes its own 'seller-profile' lock; Before and After samples may call Live.
 'manageSellerProfile',
 // v3.1: Detent staff retirement control; queues jobs and takes its own 'guidance-retirement' lock.
 'manageGuidanceRetirement',
 // v0.7 cost: Detent staff provider rates and costs; reads, or writes under its own 'provider-rates' and workspace locks,
 // and the OpenAI cost import must not hold a transaction open while it calls OpenAI.
 'manageProviderCosts',
 // v0.7 staff console: the audit log only reads; an export queues a job (its own lock) and a download only reads a file.
 'manageStaffAudit','manageCustomerExport',
 // v0.7 Detent Actions: test runs and MCP listings make network calls, so the handler takes its own short
 // 'detent-actions:<workspace>' lock for saves instead of holding a transaction across a request.
 'manageDetentActions',
 // v0.7 scale: the paged Customers list only reads.
 'listCustomers',
 // Reads, or a single self-locking record update.
 // v0.7 handoff stream: live handover inbox and widget polling, pipeline reads; each takes its own short locks.
 'manageLiveHandover','visitorLive','managePipeline',
 // v0.7 commerce: the widget's shop actions take short per-basket and per-order locks; no store or payment call runs
 // inside a workspace transaction.
 'shopWithAgent',
 // v0.7 commerce: Shop and payments settings write under 'commerce-settings:<workspace>'; order changes take per-order locks.
 'manageCommerce',
 'getWidgetConfig','resumeConversation','getWorkspaceData','getAgentTelemetry','getUsageHits','recordDisplayTiming','recordBookingLinkClick',
 // v0.7: proactive-message counts take their own per-message lock (shared/proactive.ts).
 'recordProactiveEvent',
 // v0.7 billing: reads, and short 'billing:', 'plan-catalogue' and 'usage-summary:' locks of its own.
 'manageBilling',
 // v0.7 handover: settings take a short 'handover-recipients:' lock and send confirmation emails outside any transaction.
 'manageHandover',
 // v0.7 limits: today's message usage for the Command Centre; reads only.
 'manageUsageLimits',
 // Listings catalogue: Refresh now reads a feed over the network, so writes take their own short 'catalogue:<workspace>'
 // lock (shared/catalogue.ts) instead of holding a transaction while the feed loads.
 'manageCatalogue',
 // Build five website imports: discovery and single-page reads call the extraction service (up to 45 s); they ran
 // inside the whole-workspace lock that lead forms and bookings use. Saves take 'website-pages:<workspace>' through
 // exclusive(); site imports only queue a job.
 'manageWebsite',
]);
// Feature-area locks. The key is '<area>:<workspace>' (or the narrower record named in the request).
export const SCOPED:Record<string,string>={
 manageInstantReplies:'instant-replies',manageConversationWeb:'conversation-web',manageLearning:'learning',manageSectorLearning:'sector-learning',
 importConversationTranscript:'transcript-import',manageKnowledgeSource:'knowledge-source',deleteKnowledgeSource:'knowledge-source',
 ingestText:'knowledge-ingest',ingestWebsite:'knowledge-ingest',getAIIntegrationStatus:'ai-status',
 transcribeVoice:'speech',speakAgentReply:'speech',manageLiveVoice:'voice',
 manageProactiveMessages:'proactive',manageNextStepMessages:'next-step-messages',
 manageTeamCalendars:'team-calendars',manageContent:'content',
};
// Live voice actions that run against an open call and take no transaction (unchanged from before v3.1).
// v0.7 limits: start, ready and stop are unlocked too. A start held the customer's 'voice:' transaction lock for its
// whole length, including the provider call (up to 20 s), so one customer's voice starts queued behind each other
// (measured with 1,000 calls on one customer). Admission is lock-free on the shared voice leases, a start writes one
// new conversation row, ready only asks Live to greet, and stop closes this call.
const VOICE_UNLOCKED=['edit','answer','transcript','status','start','ready','stop'];

// Returns null for no wrapper transaction, or the lock key to hold.
export function lockKeyFor(name:string,body:any,fallback:string){
 if(UNLOCKED.has(name))return null;
 if(name==='manageLiveVoice'&&VOICE_UNLOCKED.includes(body?.action))return null;
 // Build 6.1 Build with AI: drafting a flow only reads approved knowledge and waits for the model (up to 60 s); it
 // writes nothing, so it holds no transaction (the business saves the reviewed flow with the locked 'save').
 if(name==='manageConversationWeb'&&body?.action==='draft_flow')return null;
 const workspace=String(body?.workspaceId||body?.key||'');
 const area=SCOPED[name];
 if(area){
  // A source-level call locks only that source (before v3.1 a call with only sourceId fell back to the request path,
  // a lock shared by every customer on the platform).
  if(area==='knowledge-source'&&body?.sourceId)return area+':'+String(body.sourceId).slice(0,80);
  if(area==='speech'&&body?.conversationId)return area+':'+String(body.conversationId).slice(0,80);
  return area+':'+(workspace||fallback);
 }
 return workspace||fallback;
}
