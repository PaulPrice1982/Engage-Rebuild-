// In-console help (09/12/2026): which Command Centre screen each Engage help guide describes. Ask Detent uses it to
// favour guides for the screen the customer has open, to offer "Go to <screen>" beside a cited guide, and to name the
// screen in a hand-off to Detent support. The labels match the customer menu (src/lib/workspaceNavigation.js).
export const HELP_SCREENS:Record<string,string>={
 dashboard:'Dashboard',instant:'Instant replies',flows:'Conversation Web',knowledge:'Knowledge',catalogue:'Catalogue',live:'Live conversations',bd:'Enquiry setup',
 seller:'Your best seller',proactive:'Proactive messages',leads:'Leads',calendar:'Calendar',team:'Team calendars',content:'Content',
 preferences:'Voice & region',agent:'Assistant',connections:'Connections',actions:'Detent Actions',shop:'Shop and payments',charges:'Charges',
 conversations:'Conversations',preview:'Try assistant',embed:'Add to website',support:'Support',help:'Ask Detent',
 people:'Users',// build5 users
};
const GUIDES:Record<string,string[]>={
 dashboard:['customer-dashboard','usage-hits','pipeline-report','responsiveness'],
 knowledge:['knowledge-overview','knowledge-website','knowledge-documents','knowledge-text','knowledge-approval','knowledge-review','knowledge-improvements','knowledge-bulk-actions','knowledge-find-suggestions','troubleshoot-missing-answer'],
 catalogue:['catalogue-overview','catalogue-csv-template','catalogue-feeds','catalogue-visitor-cards'],
 agent:['assistant-settings','assistant-logo','assistant-access','assistant-fallback','agent-answer-sources','small-talk','how-the-assistant-replies','conversation-topics','safeguarding','talk-to-a-person','chat-cards'],
 instant:['instant-replies','instant-replies-import','suggested-quick-replies'],
 bd:['enquiry-overview','enquiry-contact','extra-question-editor','qualification-bank','qualification-fields','qualification-conditions','qualification-import','enquiry-wording','enquiry-draft-test','enquiry-publishing','team-handover-routing','question-bank-scope','upload-and-go','how-visitors-book','qualification-criteria'],
 flows:['conversation-web','design-your-conversations','suggested-flows','conversation-journeys','flowchart-instant-replies','flowchart-step-types'],
 proactive:['proactive-messages'],
 leads:['leads-overview','leads-status','leads-detail','leads-reconcile','handover-emails'],
 live:['live-handover','live-handover-settings'],
 calendar:['calendar-views','calendar-configuration','calendar-hours','calendar-timing','calendar-providers','calendar-available-times','calendar-add-booking','calendar-email','calendar-cancel','calendar-unavailable-time','booking-not-confirmed','calendar-appointment-handling','troubleshoot-missing-times','troubleshoot-booking'],
 team:['team-calendars'],
 content:['content-emails'],
 preferences:['assistant-language','voice-model-choices','voice-natural','voice-requests','voice-troubleshooting','voice-call-length'],
 connections:['connections-marketplace','handover-email-addresses'],
 actions:['detent-actions','detent-actions-https','detent-actions-mcp','detent-actions-safety'],
 charges:['charges','message-limits','usage-alerts-upgrades'],
 shop:['shop-overview','shop-settings','shop-shopify','shop-stripe','shop-purchases-off','shop-order-status'],
 seller:['best-seller'],
 conversations:['conversations','privacy-retention-archive','visitor-memory'],
 preview:['first-test','website-testing','test-knowledge-review'],
 embed:['website-embed','assistant-on-off'],
 people:['customer-users'],// build5 users
 support:['support-raise','support-report','ask-detent-talk-to-a-person'],
 help:['ask-detent','ask-detent-help-button','ask-detent-answers','ask-detent-talk-to-a-person'],
};
const SECTION_OF=new Map<string,string>();
for(const [section,keys] of Object.entries(GUIDES))for(const key of keys)if(!SECTION_OF.has(key)&&section!=='help')SECTION_OF.set(key,section);
// The screen a guide is about, or '' when it is general (getting started, privacy, Detent staff pages).
export const guideSection=(key:string)=>SECTION_OF.get(String(key||''))||'';
// The guides for one screen, most useful first. An unknown screen has none.
export const sectionGuides=(section:string)=>Object.prototype.hasOwnProperty.call(GUIDES,section)?GUIDES[section]:[];
export const screenLabel=(section:string)=>Object.prototype.hasOwnProperty.call(HELP_SCREENS,section)?HELP_SCREENS[section]:'';
export const knownScreen=(value:any)=>{const id=String(value||'');return /^[a-z]{2,20}$/.test(id)&&!!screenLabel(id)?id:'';};
