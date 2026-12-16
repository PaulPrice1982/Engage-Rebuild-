import {formatDate,formatDateTime,formatZonedDateTime,formatBookingTime} from '../src/lib/format.js';
import {emailDisplay,emailCaption} from '../src/lib/contactDisplay.js';
import {workflowAvailable} from '../src/lib/backendCapabilities.js';
import {dateWords,dateTimeWords} from '../src/lib/dateWords.js';
import {ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS} from '../server/shared/holding-lines.mjs';
// Instant replies (merged in build two): Conversations labels each reply with the shared messageSourceLabel; the real one is used.
import {messageSourceLabel,replySourceView} from '../server/shared/message-source.mjs';
import {colourProblems} from '../server/shared/widget-colours.mjs';
// Engage 6.1.1: the widget adds the closing message bubble with the shared helpers; the real ones are used.
import {CLOSING_EXAMPLE,CLOSING_LIMIT,closingProblem,closingBubble,replyBubbles} from '../src/lib/closingMessage.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as uiMount from './helpers/ui-mount.mjs';
import * as calendarGrid from '../src/lib/calendarGrid.js';
import {mount as calMount,nodes as calNodes,words as calWords} from './helpers/ui-mount.mjs';
const nodes=tree=>!tree||typeof tree!=='object'?[]:Array.isArray(tree)?tree.flatMap(nodes):[tree,...tree.children.flatMap(nodes)];
const words=tree=>Array.isArray(tree)?tree.map(words).join(''):tree&&typeof tree==='object'?words(tree.children):typeof tree==='string'?tree:'';
const flush=()=>new Promise(resolve=>setImmediate(resolve));
// The harness strips imports, so a component that imports the shared randomId helper (src/lib/randomId.js) gets the
// real helper evaluated in its own context: it then sees the crypto the test provides, or none at all.
const withRandomId=source=>/import \{\s*randomId\s*\}/.test(source)?fs.readFileSync('src/lib/randomId.js','utf8').replace(/\bexport (?=function)/,'')+'\n'+source:source;
// Build five: the same for the shared Shift-click range selection hook (src/hooks/useRangeSelection.js), so a list
// component runs the real hook against the harness's useState, useRef, useEffect and useCallback.
const withRangeSelection=source=>/import \{\s*useRangeSelection\s*\}/.test(source)?fs.readFileSync('src/hooks/useRangeSelection.js','utf8')+'\n'+source:source;
// Build five: the visitor chat's branding helpers (src/components/widget/branding.js) are inlined the same way, so the
// stripped import still finds them.
// Changed for build six: branding.js now imports its colour helpers from server/shared/widget-colours.mjs (shared with
// the API), so that module is inlined first and branding.js's import line and re-export list are dropped.
const inlineModule=file=>fs.readFileSync(file,'utf8').replace(/^import .*;\r?\n/gm,'').replace(/^export \{[^}]*\};\r?\n/gm,'').replace(/\bexport (?=const|function)/g,'');
// Build six: the ICO registration line is inlined the same way (src/lib/icoRegistration.js, no imports).
// Build six (audit P1): the visitor forms word their date boxes with src/lib/dateWords.js (no imports), inlined the same way.
const withBranding=source=>(/from '@\/lib\/dateWords';/.test(source)?inlineModule('src/lib/dateWords.js')+'\n':'')+(/from '@\/lib\/icoRegistration';/.test(source)?inlineModule('src/lib/icoRegistration.js')+'\n':'')+(/from '\.\/branding';/.test(source)?inlineModule('server/shared/widget-colours.mjs')+'\n'+inlineModule('src/components/widget/branding.js')+'\n'+source:source);
function mount(file,name,globals){
 const slots=[];let cursor=0,effects=[];
 const changed=(old,deps)=>!old||deps.some((value,i)=>value!==old[i]);
 const hooks={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
  useRef(initial){const i=cursor++;return slots[i]||=( {current:initial});},
  useCallback(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps))slots[i]={deps,fn};return slots[i].fn;},
  useEffect(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=fn();});}},
 };
 const source=withBranding(withRangeSelection(withRandomId(fs.readFileSync(file,'utf8')))).replace(/^import .*;\r?\n/gm,'').replace('export default ','').replace(/\bexport (?=const|function)/g,'');
 // Fragment: the booking form (v0.7 fix-booking) groups times under day headings; the harness renders it as a plain node.
// 15/12/2026 QA: native date fields are wrapped in DateWords; stubbed like every other child unless a test passes its own.
 const context=vm.createContext({...hooks,DateWords:'DateWords',Fragment:'Fragment',formatZonedDateTime,useRegionalFormat:()=>({formatDate,formatDateTime,formatZonedDateTime,formatBookingTime:(value,zone)=>formatBookingTime(value,zone,{})}),...globals,React:{createElement:(type,props,...children)=>({type,props:props||{},children})}});
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText+'\nthis.Component='+name,context);
 return {render(props){cursor=0;effects=[];const result=context.Component(props);effects.forEach(fn=>fn());return result;}};
}
const componentNames=['QualificationCriteria','RowMenu','Search','Info','Sparkles','UploadAndGoPanel','BookingLinkButton','Badge','Plus','FileText','Globe','AlignLeft','Archive','Eye','Undo2','Button','Dialog','DialogContent','DialogHeader','DialogTitle','DialogDescription','Checkbox','WebsiteManager','AddKnowledgeDialog','Input','Label','Tabs','TabsContent','TabsList','TabsTrigger','Textarea','Loader2','ArrowUp','X','Mic','Square','Volume2','EnquiryForm','BdPrompt','BdCallbackForm','BdAvailability','BdBookingReview','BdBookingStatus','ConversationForm','Lightbulb','Sparkles','Pencil','Check','RefreshCw','SectorInsights',
 // Spec v3.1: KnowledgePanel and UploadAndGoPanel now render the UploadJobs progress panel; the harness stubs it like every other child.
 'UploadJobs',
 // 09/12 screen audit: Enquiry setup now has a Qualification questions card; stubbed like every other child and checked below.
 'QualificationQuestions',
 // v0.7 booking reliability: Calendar and Leads render the booking banner; stubbed like every other child.
 'BookingHealthBanner',
 // 09/12 move a booking: Calendar, the lead and callback leads open the Move booking window; stubbed like every other child (checked below).
 'MoveBookingDialog',
 // Build six: Calendar and the staff controls card render the Move booking switch (Moving bookings); stubbed like every other child (checked below).
 'BookingMoveSwitch',
 // 15/12/2026 QA: the reason Move booking is hidden links "Moving bookings" to the switch (MoveSwitchLink); stubbed like every other child (checked below).
 'MoveSwitchLink',
 // Spec v3.1 QQ-01: InstantRepliesPanel now renders the Suggested quick replies drawer and its button icon; stubbed like every other child (tested in spec31-ui.mjs).
 'SuggestionsDrawer','Lightbulb',
 // Spec v3.2 E1: Calendar now renders the hours grid, month mini-calendar and key as child components; stubbed like every other child (grid maths checked below).
 'CalendarGrid','MiniMonth','CalendarLegend',
 // How appointment requests are handled: Enquiry setup (card 1) renders the choice as a child component, since 08/12; stubbed like every other child (checked below).
 'AppointmentHandling',
 // First look 08/12: Calendar and Leads add Quick action icons and links (Leads, Add lead; Calendar, Where appointment
 // settings live); stubbed like every other child.
 'Clock','CalendarPlus','Download','RefreshCw','Link',
 // UI prototype list pages: Instant replies and Knowledge render the shared usage row, hits line and Quick actions (from
 // portal/ListParts.jsx) and two more row icons; stubbed like every other child.
 'UsageFilters','HitsLine','QuickActions','Ban','EyeOff',
 // v0.7 knowledge stream: Instant replies renders the Add instant reply and Import replies tools (tested in spec31-ui.mjs).
 'InstantReplyForm','InstantReplyImport',
 // 09/12/2026 Conversations search, delete and Load more: the panel's children and icons are stubbed like every other child (checked below).
 'LeadRequests','ConversationHandoverLink','TestTraceDetails','MessagesSquare','Trash2',
 // In-console help (09/12/2026): Ask Detent renders the Talk to a person form (HelpHandoff) and the header button renders the panel; stubbed like every other child (checked below).
 'HelpHandoff','AskDetentPanel','CircleHelp',
 // Engage 6.1.1 (v0.131): Instant replies renders the Closing message card; stubbed like every other child (checked below).
 'ClosingMessageCard',
 // Product and page cards (2026-12-09): the widget renders the card row under a reply as a child component; stubbed like every other child (checked below).
 'ChatCards'];
// RC2.1: the widget's rotating holding lines come from the shared module, as in the real bundle.
const components={...Object.fromEntries(componentNames.map(name=>[name,name])),ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS,messageSourceLabel,
 // Build 6.1: Conversations shows each reply's source with the shared replySourceView; the real one is used.
 replySourceView,
 // Engage 6.1.1: the widget's closing message bubbles (src/lib/closingMessage.js); the real helpers are used.
 closingBubble,replyBubbles,
 // The usage hooks and helpers the list pages call: no hits recorded yet, so the Activity filter keeps every row.
 useUsageHits:()=>({hits:new Map(),loading:false}),usageKey:text=>String(text||'').toLowerCase().replace(/\s+/g,' ').trim(),currentMonth:()=>'2026-12',
 // v0.7: the chat's proactive-message bridge (tested below and in tests/server/triggers.test.ts); off by default here.
 listenProactive:()=>()=>{},recordProactive(){},leadSaved:()=>false,
 byActivity:(items,activity,hits,keyOf)=>activity==='used'?items.filter(item=>(hits.get(keyOf(item))||0)>0):activity==='unused'?items.filter(item=>!(hits.get(keyOf(item))||0)):items};
let checks=0;const check=(value,label)=>{assert.ok(value,label);checks++;};
let workspace={id:'tenant-a',auto_approve_sources:true},failure=false,updated,calls=[];
const invoke=async(name,body)=>{calls.push({name,body});if(name==='getWorkspaceData')return {data:{items:[]}};if(failure)throw Error('Save failed');return {data:{workspace:{...workspace,...body.settings}}};};
const knowledge=mount('src/components/knowledge/KnowledgePanel.jsx','KnowledgePanel',{...components,base44:{functions:{invoke}}});
const props=()=>({workspace,onWorkspaceChange:next=>{updated=next;}});
let tree=knowledge.render(props());await flush();tree=knowledge.render(props());
const bulkCalls=[];
const bulkPanel=mount('src/components/knowledge/KnowledgePanel.jsx','KnowledgePanel',{
 ...components,base44:{functions:{invoke:async(name,body)=>{
  bulkCalls.push({name,body});
  return name==='getWorkspaceData'?{data:{items:[
   {id:'current',title:'Current',approved:true,status:'ready'},
   {id:'archived',title:'Archived',archived:true,status:'ready'},
  ]}}:{data:{updated:1,skipped:1}};
 }}},
});
bulkPanel.render(props());await flush();
let bulkTree=bulkPanel.render(props());
check(nodes(bulkTree).filter(node=>node.props['aria-label']?.startsWith('Select ')).length===3,'bulk selection is available on approved and archived rows');
nodes(bulkTree).find(node=>node.props['aria-label']==='Select all knowledge').props.onCheckedChange(true);
bulkTree=bulkPanel.render(props());
check(nodes(bulkTree).find(node=>node.props['aria-label']==='Select all knowledge').props.checked===true,'select all checks the workspace sources');
nodes(bulkTree).find(node=>node.type==='Button'&&words(node)==='Delete selected').props.onClick();
bulkTree=bulkPanel.render(props());
check(bulkCalls.length===1,'delete selection opens confirmation without writing');
await nodes(bulkTree).find(node=>node.type==='Button'&&words(node)==='Delete permanently').props.onClick();
check(bulkCalls[1].body.confirmed===true&&bulkCalls[1].body.sourceIds.join(',')==='current,archived','explicit confirmation commits exactly the selected source IDs');
const reviewPanel=mount('src/components/knowledge/KnowledgePanel.jsx','KnowledgePanel',{
 ...components,base44:{functions:{invoke:async(name,body)=>name==='getWorkspaceData'?{data:{items:[{id:'draft',title:'Prices',status:'ready',approved:false}]}}:
  body.action==='review'?{data:{source:{id:'draft',title:'Prices',status:'ready',approved:false},content:'It costs £500.',previousContent:'',speakability:[{code:'price_without_product',excerpt:'It costs £500.',advice:'Name the product or service in the same sentence as its price, just before the amount.'}]}}:{data:{ok:true}}}},
});
reviewPanel.render(props());await flush();let reviewTree=reviewPanel.render(props());
await nodes(reviewTree).find(node=>node.type==='Button'&&words(node)==='Review').props.onClick();reviewTree=reviewPanel.render(props());
const hardToSay=nodes(reviewTree).find(node=>node.props['aria-label']==='Hard to read aloud');
check(hardToSay&&words(hardToSay).includes('It costs £500.')&&words(hardToSay).includes('Name the product'),'review lists hard-to-read-aloud wording with advice');
check(nodes(reviewTree).find(node=>node.type==='Button'&&words(node)==='Approve for agent')?.props.disabled===false,'speakability warnings never block approval');
check(nodes(tree).find(n=>n.props['aria-label']==='Auto approve').props.value==='on','Knowledge displays current On state');
check(!words(tree).includes('Only approved, active knowledge')&&!words(tree).includes('Change this in Assistant'),'old approval banner is removed');
check(!nodes(tree).some(n=>n.type==='WebsiteManager'),'website panel is not on the main Knowledge page');
await nodes(tree).find(n=>n.props['aria-label']==='Auto approve').props.onChange({target:{value:'off'}});tree=knowledge.render(props());
check(calls.at(-1).body.workspaceId==='tenant-a'&&Object.keys(calls.at(-1).body.settings).join()==='auto_approve_sources','approval update contains only this tenant and setting');
check(calls.at(-1).body.settings.auto_approve_sources===false&&updated.auto_approve_sources===false,'Off is persisted and shared with parent workspace');
check(nodes(tree).find(n=>n.props['aria-label']==='Auto approve').props.value==='off','successful save updates the displayed state');
failure=true;await nodes(tree).find(n=>n.props['aria-label']==='Auto approve').props.onChange({target:{value:'on'}});tree=knowledge.render(props());
check(nodes(tree).find(n=>n.props['aria-label']==='Auto approve').props.value==='off','failed save keeps the last persisted value');
check(words(tree).includes('Save failed'),'failed approval update is visible');
workspace={id:'tenant-b',auto_approve_sources:true};tree=knowledge.render(props());tree=knowledge.render(props());
check(nodes(tree).find(n=>n.props['aria-label']==='Auto approve').props.value==='on','switching tenant reloads that tenant’s setting');
const add=mount('src/components/knowledge/AddKnowledgeDialog.jsx','AddKnowledgeDialog',{...components,FormData,useToast:()=>({toast(){}}),base44:{functions:{invoke}}});
const addProps={workspace:{...workspace,website_url:'https://customer.example'},sources:[{id:'website-a'}],open:true,onOpenChange(){},onSaved(){}};
tree=add.render(addProps);
check(nodes(tree).find(n=>n.type==='Tabs').props.value==='url','Website is the default import type');
check(nodes(tree).filter(n=>n.type==='TabsTrigger').map(n=>n.props.value).join()==='url,file,text','Website is first, followed by file and text');
check(nodes(tree).some(n=>n.type==='WebsiteManager'&&n.props.sources===addProps.sources),'website discovery and refresh are available inside Add knowledge');
check(nodes(tree).find(n=>n.props.id==='source-url').props.value==='','single-page address starts blank');
const websites=mount('src/components/knowledge/WebsiteManager.jsx','WebsiteManager',{...components});
const websiteTree=websites.render({workspace:addProps.workspace,sources:[]});
check(nodes(websiteTree).find(n=>n.props['aria-label']==='Website or sitemap address').props.value===''&&nodes(websiteTree).find(n=>words(n)==='Discover pages'&&n.type==='Button').props.disabled,'discovery starts blank and requires an address even with a saved business website');
nodes(tree).find(n=>n.type==='Tabs').props.onValueChange('file');tree=add.render(addProps);
nodes(tree).find(n=>n.type==='Dialog').props.onOpenChange(false);tree=add.render(addProps);
check(nodes(tree).find(n=>n.type==='Tabs').props.value==='url','reopening Add knowledge returns to Website');
failure=false;
for(const [filename,type] of [['guide.pdf','application/pdf'],['guide.docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document']]){
 nodes(tree).find(n=>n.type==='Tabs').props.onValueChange('file');tree=add.render(addProps);
 const file=new File(['synthetic upload bytes'],filename,{type});
 const fileInput=nodes(tree).find(n=>n.props.id==='source-file');
 fileInput.props.onChange({target:{files:[file]}});
 tree=add.render(addProps);
 const fileForm=nodes(tree).find(n=>n.type==='form'&&nodes(n).some(input=>input.props.id==='source-file'));
 await fileForm.props.onSubmit({preventDefault(){}});
 const {name,body}=calls.at(-1);
 check(name==='ingestDocument'&&body instanceof FormData&&body.get('workspaceId')===workspace.id&&body.get('title')===filename&&body.get('file')===file&&!body.has('url'),'binary document import submits the selected file and no URL');
 tree=add.render(addProps);
}
let liveStarts=0,standardStarts=0,reply={answer:'Approved answer',bd:null};
const win={location:{origin:'https://engage-dev.example'}};win.self=win.top=win;
let unlocks=0;
const chat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio:()=>{unlocks++;},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){standardStarts++;}}),useLiveVoiceConversation:()=>({phase:'idle',start(){liveStarts++;}}),base44:{functions:{invoke:async()=>({data:{...reply,conversationId:'conversation-a',sessionToken:'secret'}})}}});
const chatProps={config:{greeting:'Hello',voiceEnabled:true,voiceReady:true,liveVoiceEnabled:true,guidedHandoffEnabled:true},workspaceKey:'demo-key'};
tree=chat.render(chatProps);
check(!words(tree).includes('Request a callback')&&!words(tree).includes('Contact the team'),'initial chat has no static callback or contact shortcuts');
check(nodes(tree).some(n=>n.type==='input'&&n.props.type==='checkbox'&&n.props.checked===false)&&words(tree).includes('Remember this conversation on this device'),'visitor memory is offered unticked by default');
check(!nodes(tree).some(n=>n.props['aria-label']==='Voice mode')&&!words(tree).includes('Speak naturally'),'voice selector and speak-naturally guidance are removed');
// Changed 09/12/2026 (folded footer): the first press of the microphone now shows the voice privacy notice and starts
// nothing; voice starts from the notice's Continue and start voice. Before, the notice was only a collapsed disclosure.
{const mic=nodes(tree).find(n=>n.type==='button'&&words(n)==='Start voice conversation');
 check(mic&&mic.props['data-voice-button']!==undefined&&mic.props.disabled===false&&mic.props.title==='Start voice conversation','folded footer: the microphone beside Send is named Start voice conversation and is enabled when voice is ready');
 await mic.props.onClick();tree=chat.render(chatProps);
 const notice=nodes(tree).find(n=>n.props?.['data-voice-notice']!==undefined);
 check(notice&&words(notice).includes('Voice privacy')&&words(notice).includes('OpenAI processes speech input and generates the spoken voice.')&&liveStarts===0&&standardStarts===0&&unlocks===0,'folded footer: the first microphone press shows the voice privacy notice before the microphone is requested');
 // Audit 09/12/2026: after Continue the notice closes and focus goes to the microphone button (then End voice once the
 // call is on), without scrolling, instead of falling to the page body.
 const focused=[];mic.props.ref.current={focus:options=>focused.push(options)};
 nodes(tree).find(n=>n.type==='button'&&words(n)==='Continue and start voice').props.onClick();tree=chat.render(chatProps);
 check(focused.length===1&&focused[0]?.preventScroll===true,'folded footer: after Continue and start voice, focus moves to the microphone button without scrolling');}
// Folded footer: one line under the question box keeps "AI assistant" visible; Privacy opens one panel with both
// privacy sections, wording and controls unchanged; Talk to a person and Start a new conversation share one row.
{const footer=nodes(tree).find(n=>n.props?.['data-footer-line']!==undefined);
 check(footer&&words(footer).startsWith('AI assistant·Approved knowledge·Privacy')&&nodes(footer).some(n=>n.type==='img'&&n.props.alt==='Powered by Detent'),'folded footer: one line reads AI assistant · Approved knowledge · Privacy · Powered by Detent');
 check(nodes(tree).some(n=>n.type==='p'&&words(n).includes('· AI assistant')),'folded footer: the header subtitle still says AI assistant');
 const row=nodes(tree).find(n=>n.props?.['data-chat-actions']!==undefined);
 check(row&&nodes(row).some(n=>n.type==='button'&&words(n)==='Talk to a person')&&nodes(row).some(n=>n.type==='button'&&words(n)==='Start a new conversation'),'folded footer: Talk to a person and Start a new conversation are on one row');
 check(!nodes(tree).some(n=>n.type==='summary'&&words(n)==='Voice privacy'),'folded footer: there is no separate voice row any more');
 nodes(footer).find(n=>n.type==='button'&&words(n)==='Privacy').props.onClick();tree=chat.render(chatProps);
 const panel=nodes(tree).find(n=>n.props?.['data-privacy-panel']==='open');
 check(panel&&nodes(panel).some(n=>n.type==='h3'&&words(n)==='Privacy and memory')&&nodes(panel).some(n=>n.type==='h3'&&words(n)==='Voice privacy')&&nodes(panel).some(n=>n.type==='input'&&n.props.type==='checkbox')&&words(panel).includes('Remember this conversation on this device')&&words(panel).includes('Sessions last up to fifteen minutes.'),'folded footer: Privacy opens one panel with Privacy and memory and Voice privacy');
 nodes(tree).find(n=>n.type==='button'&&n.props['aria-label']==='Close privacy').props.onClick();tree=chat.render(chatProps);
 check(!nodes(tree).some(n=>n.props?.['data-privacy-panel']),'folded footer: Close privacy closes the panel');}
{const pending=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){}}),base44:{functions:{invoke:async()=>({data:{}})}}});
 const pendingTree=pending.render({config:{greeting:'Hello',voiceEnabled:true,voiceReady:false},workspaceKey:'demo-key'});
 const mic=nodes(pendingTree).find(n=>n.props?.['data-voice-button']!==undefined);
 check(mic&&words(mic)==='Voice awaiting setup'&&mic.props.disabled===true,'folded footer: before voice is set up the microphone is named Voice awaiting setup and is disabled');}
// Auditor R1: inside a plain http:// retailer page the chat's frame is not a secure context and the browser blocks the
// microphone. Start voice shows one plain line in the chat (not an error, not a blank) and starts nothing.
{const insecureWin={...win,isSecureContext:false};let insecureStarts=0;
 const insecureChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:insecureWin,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){insecureStarts++;}}),useLiveVoiceConversation:()=>({phase:'idle',start(){insecureStarts++;}}),base44:{functions:{invoke:async()=>({data:{}})}}});
 let insecureTree=insecureChat.render(chatProps);
 await nodes(insecureTree).find(n=>n.type==='button'&&words(n)==='Start voice conversation').props.onClick();insecureTree=insecureChat.render(chatProps);
 check(insecureStarts===0,'R1: voice does not start on an insecure page');
 check(words(insecureTree).includes('Voice needs a secure (https) page. You can keep typing here.'),'R1: voice on an http page shows one plain line in the chat');
 check(!nodes(insecureTree).some(n=>n.props?.role==='alert'&&words(n).includes('https')),'R1: the line is a chat message, not an error');}
check(liveStarts===1&&standardStarts===0,'Start voice uses natural conversation by default');
check(unlocks===1,'Start voice unlocks sound for the reply within the tap (iPad and iPhone)');
async function answer(bd){reply={answer:'Answer',bd};tree=chat.render(chatProps);nodes(tree).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'A customer answer'}});tree=chat.render(chatProps);await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});tree=chat.render(chatProps);}
await answer({detailsRequired:true,qualifiedForHandoff:false});check(!nodes(tree).some(n=>n.type==='BdCallbackForm'||n.type==='EnquiryForm'),'unqualified requests cannot display contact forms');
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'callback'});check(nodes(tree).some(n=>n.type==='BdCallbackForm'&&!n.props.appointment),'qualified accepted callback displays its form');
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'appointment'});check(nodes(tree).some(n=>n.type==='EnquiryForm'&&n.props.autoOpen&&n.props.requestType==='booking'),'qualified appointment displays only its request form');check(nodes(tree).find(n=>n.type==='EnquiryForm')?.props.kind==='appointment','RC2.1: the request form starts on An appointment when the visitor asked for one');
// How appointment requests are handled, Enquiry form only: a callback request gets the enquiry form (no times), not the callback form.
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'callback',enquiryOnly:true});check(nodes(tree).some(n=>n.type==='EnquiryForm'&&n.props.autoOpen)&&!nodes(tree).some(n=>n.type==='BdCallbackForm'),'under Enquiry form only, "call me back" opens the enquiry form, not the callback form with times');
check(nodes(tree).find(n=>n.type==='EnquiryForm')?.props.kind==='callback','RC2.1: the request form starts on A callback when the visitor asked to be called back');
// A business with a published bookable calendar lets the visitor pick the appointment time on the same calendar form.
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'appointment',bookable:true});check(nodes(tree).some(n=>n.type==='BdCallbackForm'&&n.props.appointment===true)&&!nodes(tree).some(n=>n.type==='EnquiryForm'),'a bookable appointment shows appointment times, not a request form');
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'appointment',bookable:true,appointmentType:'Fitting'});check(nodes(tree).find(n=>n.type==='BdCallbackForm')?.props.appointmentType==='Fitting','the appointment type the assistant inferred is chosen in the form');
// Spec v3.2 D3: details the visitor typed in the chat are passed to the on-screen form to check, not asked for again.
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'callback',prefill:{name:'Jane Example',email:'jane@example.invalid'}});check(nodes(tree).find(n=>n.type==='BdCallbackForm')?.props.prefill?.email==='jane@example.invalid','typed details reach the callback form as prefill');
await answer({detailsRequired:true,qualifiedForHandoff:true,requestType:'appointment',prefill:{phone:'07700 900123'}});check(nodes(tree).find(n=>n.type==='EnquiryForm')?.props.prefill?.phone==='07700 900123','typed details reach the appointment form as prefill');
{const callbackForm=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async()=>({data:{config:{fields:[],privacy_text:'Privacy',duration:15,timezone:'Europe/London'}}})}},crypto:{randomUUID:()=>'key'}});
 const formProps={workspaceKey:'k',hostOrigin:'https://h.example.invalid',session:()=>({}),onDone(){},prefill:{name:'Jane Example',email:'jane@example.invalid',phone:'07700 900123'}};
 let formTree=callbackForm.render(formProps);await flush();formTree=callbackForm.render(formProps);formTree=callbackForm.render(formProps);
 const valueOf=label=>nodes(formTree).find(n=>n.type==='label'&&words(n).startsWith(label))?.children.flatMap(nodes).find(n=>n.type==='input')?.props.value;
 check(valueOf('Name')==='Jane Example'&&valueOf('Email address')==='jane@example.invalid'&&valueOf('Phone number')==='07700 900123','the callback form opens filled with the typed details');
 check(words(formTree).includes('We have added the details you gave in the chat. Please check them.'),'the visitor is asked to check the filled details');
 // Build six (audit P1): the appointment and callback form words its date boxes in UK form too.
 {const dated=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async()=>({data:{config:{fields:[{key:'wedding_date',label:'Wedding date',type:'date',required:false,max_length:10}],privacy_text:'Privacy',duration:15,timezone:'Europe/London'}}})}},crypto:{randomUUID:()=>'key'}});
  let datedTree=dated.render(formProps);await flush();datedTree=dated.render(formProps);datedTree=dated.render(formProps);
  const dateInput=nodes(datedTree).find(n=>n.props?.field?.type==='date');check(dateInput&&!nodes(datedTree).some(n=>n.props?.['data-date-words']!==undefined),'audit P1: the callback form\'s empty date box shows no date words');
  dateInput?.props.onChange('2027-06-12');datedTree=dated.render(formProps);
  check(nodes(datedTree).some(n=>n.props?.['data-date-words']!==undefined&&words(n)==='Saturday 12 June 2027'),'audit P1: the callback form shows the date in UK words under the box');}
 // Go-live rehearsal R1: on a plain http:// retailer page crypto.randomUUID is undefined (secure contexts only), and the
 // callback form called it unguarded, so "Talk to a person" blanked the whole widget. It must render with no randomUUID,
 // and with no crypto at all; the request key is still a version 4 UUID.
 for(const [label,cryptoApi] of [['crypto.getRandomValues only (http page)',{getRandomValues:bytes=>globalThis.crypto.getRandomValues(bytes)}],['no crypto at all',undefined]]){
  const insecure=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async()=>({data:{config:{fields:[],privacy_text:'Privacy',duration:15,timezone:'Europe/London'}}})}},crypto:cryptoApi});
  let insecureTree=insecure.render(formProps);await flush();insecureTree=insecure.render(formProps);
  const named=nodes(insecureTree).some(n=>n.type==='label'&&words(n).startsWith('Name'));
  check(named&&words(insecureTree).includes('Privacy'),'R1: the callback form renders without crypto.randomUUID ('+label+')');
 }
 // Auditor R1: the same with globalThis.crypto.randomUUID itself deleted (as on an http page), then restored.
 {const proto=Object.getPrototypeOf(globalThis.crypto),saved=Object.getOwnPropertyDescriptor(proto,'randomUUID');delete proto.randomUUID;
  try{check(typeof globalThis.crypto.randomUUID==='undefined','R1: randomUUID is really gone for this check');
   const deleted=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async()=>({data:{config:{fields:[],privacy_text:'Privacy',duration:15,timezone:'Europe/London'}}})}},crypto:globalThis.crypto});
   let deletedTree=deleted.render(formProps);await flush();deletedTree=deleted.render(formProps);
   check(nodes(deletedTree).some(n=>n.type==='label'&&words(n).startsWith('Name'))&&words(deletedTree).includes('Privacy'),'R1: the callback form renders with globalThis.crypto.randomUUID deleted');}
  finally{Object.defineProperty(proto,'randomUUID',saved);}}
 {const {randomId}=await import('../src/lib/randomId.js');const saved=Object.getOwnPropertyDescriptor(globalThis,'crypto');
  Object.defineProperty(globalThis,'crypto',{value:{getRandomValues:bytes=>saved.value.getRandomValues(bytes)},configurable:true});
  try{const ids=new Set(Array.from({length:50},()=>randomId()));check(ids.size===50&&[...ids].every(id=>/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)),'R1: without randomUUID the shared helper still gives unique version 4 UUIDs');}
  finally{Object.defineProperty(globalThis,'crypto',saved);}}
 // Release candidate 2: an appointment with types shows each type's length, starts on the inferred type and checks times
 // for that type.
 const typeCalls=[];const typedForm=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async(name,body)=>{typeCalls.push(body);return {data:body.action==='context'?{config:{fields:[{key:'appointment_type',label:'Appointment type',type:'single_select',required:true,options:['Bridal try-on','Fitting']}],appointment_types:[{label:'Bridal try-on',duration:90},{label:'Fitting',duration:45}],privacy_text:'Privacy',duration:15,timezone:'Europe/London'}}:{slots:[{start:'2026-12-08T09:00:00.000Z',end:'2026-12-08T09:45:00.000Z',label:'Tuesday 8 December at 9am'}],duration:45}};}}},crypto:{randomUUID:()=>'key'}});
 const typedProps={...formProps,appointment:true,appointmentType:'Fitting'};let typedTree=typedForm.render(typedProps);await flush();typedTree=typedForm.render(typedProps);typedTree=typedForm.render(typedProps);
 check(words(typedTree).includes('Bridal try-on: 90 minutes · Fitting: 45 minutes')&&words(typedTree).includes('Book an appointment'),'the appointment form shows each type and its length');
 await nodes(typedTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();typedTree=typedForm.render(typedProps);
 check(typeCalls.some(c=>c.action==='availability'&&c.answers?.appointment_type==='Fitting')&&words(typedTree).includes('Appointment length: 45 minutes.'),'times are checked for the chosen type and its length is shown');
 // v0.7 polish D13: with Manual follow-up chosen there are no times to check, so the form goes straight to review.
 const manualCalls=[];const manualForm=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async(name,body)=>{manualCalls.push(body);return {data:body.action==='context'?{config:{fields:[],privacy_text:'Privacy',duration:15,timezone:'Europe/London',manual:true}}:{}};}}},crypto:{randomUUID:()=>'key'}});
 let manualTree=manualForm.render(formProps);await flush();manualTree=manualForm.render(formProps);manualTree=manualForm.render(formProps);
 check(!words(manualTree).includes('Check callback times')&&nodes(manualTree).some(n=>n.type==='button'&&words(n)==='Continue'),'with Manual follow-up the form offers Continue, not Check callback times');
 await nodes(manualTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();manualTree=manualForm.render(formProps);
 check(!manualCalls.some(c=>c.action==='availability')&&words(manualTree).includes('Check your callback details'),'no times are looked up; the visitor reviews the request');
 const enquiry=mount('src/components/widget/EnquiryForm.jsx','EnquiryForm',{base44:{functions:{invoke:async()=>({data:{}})}}});let enquiryTree=enquiry.render({autoOpen:true,requestType:'booking',session:()=>({}),workspaceKey:'k',hostOrigin:'h',prefill:{email:'jane@example.invalid'}});
 check(nodes(enquiryTree).find(n=>n.type==='input'&&n.props.name==='email')?.props.value==='jane@example.invalid','the appointment form opens filled with the typed email');
 // QA D14: the enquiry-only form asks the appointment type and the shop's own questions (a wedding date), and sends them.
 const sentEnquiry=[];const filled={name:'Jane Holt',email:'jane@example.invalid',phone:'07700900777',details:'Fitting',preferred:'',consent:'on'};
 const extraForm=mount('src/components/widget/EnquiryForm.jsx','EnquiryForm',{FormData:function(){return {get:key=>filled[key]??null};},base44:{functions:{invoke:async(name,body)=>{sentEnquiry.push({name,body});return name==='manageCallbacks'?{data:{config:{fields:[{key:'wedding_date',label:'Wedding date',type:'date',required:true,max_length:10}],enquiry_types:[{label:'Bridal try-on'},{label:'Fitting'}]}}}:{data:{message:'Saved.'}};}}}});
 const extraProps={autoOpen:true,requestType:'booking',session:()=>({conversationId:'c1',sessionToken:'s1'}),workspaceKey:'k',hostOrigin:'h'};
 let extraTree=extraForm.render(extraProps);await flush();extraTree=extraForm.render(extraProps);await flush();extraTree=extraForm.render(extraProps);
 check(sentEnquiry[0]?.name==='manageCallbacks'&&sentEnquiry[0].body.action==='context','the enquiry form reads the shop\'s questions and appointment types');
 const typeBox=nodes(extraTree).find(n=>n.type==='select'&&n.props['aria-label']==='Appointment type'),dateBox=nodes(extraTree).find(n=>n.type==='input'&&n.props['aria-label']==='Wedding date');
 check(typeBox&&words(typeBox).includes('Fitting')&&dateBox?.props.type==='date'&&dateBox.props.required===true,'the enquiry form shows the appointment type and the wedding date');
 check(!nodes(extraTree).some(n=>n.props?.['data-date-words']!==undefined),'audit P1: an empty wedding date shows no date words');
typeBox.props.onChange({target:{value:'Fitting'}});dateBox.props.onChange({target:{value:'2027-06-12'}});extraTree=extraForm.render(extraProps);
 check(nodes(extraTree).some(n=>n.props?.['data-date-words']!==undefined&&words(n)==='Saturday 12 June 2027'),'audit P1: the wedding date is also shown in UK words under the box');
 await nodes(extraTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){},currentTarget:{}});await flush();
 const lead=sentEnquiry.find(c=>c.name==='manageLeadRequest');
 check(lead&&lead.body.appointmentType==='Fitting'&&lead.body.answers?.wedding_date==='2027-06-12','the type and the wedding date are sent with the request');
 check(lead&&!('timezone' in lead.body),'the visitor\'s browser time zone is not sent; the server uses the shop\'s');
 // A bridal shop whose own questions ask no date gets an optional Wedding date box.
 const bridalCalls=[];const bridalForm=mount('src/components/widget/EnquiryForm.jsx','EnquiryForm',{FormData:function(){return {get:key=>filled[key]??null};},base44:{functions:{invoke:async(name,body)=>{bridalCalls.push({name,body});return name==='manageCallbacks'?{data:{config:{fields:[],wedding_date:true,enquiry_types:[{label:'Fitting'}]}}}:{data:{message:'Saved.'}};}}}});
 let bridalTree=bridalForm.render(extraProps);await flush();bridalTree=bridalForm.render(extraProps);await flush();bridalTree=bridalForm.render(extraProps);
 const wedding=nodes(bridalTree).find(n=>n.type==='input'&&n.props['aria-label']==='Wedding date (optional)');
 check(wedding&&wedding.props.type==='date'&&wedding.props.required===false,'a bridal shop\'s enquiry form asks the wedding date, optional');
 // RC2.1 (review H2): the visitor chooses An appointment or A callback; the choice is sent as the request type. No times
 // are offered for either. A callback needs a phone number and makes the appointment type optional.
 const choiceCalls=[];const choiceForm=mount('src/components/widget/EnquiryForm.jsx','EnquiryForm',{FormData:function(){return {get:key=>filled[key]??null};},base44:{functions:{invoke:async(name,body)=>{choiceCalls.push({name,body});return name==='manageCallbacks'?{data:{config:{fields:[],enquiry_types:[{label:'Bridal try-on'},{label:'Alterations consultation'}]}}}:{data:{message:'Saved.'}};}}}});
 const choiceProps={...extraProps,kind:'callback'};let choiceTree=choiceForm.render(choiceProps);await flush();choiceTree=choiceForm.render(choiceProps);
 const radio=value=>nodes(choiceTree).find(n=>n.type==='input'&&n.props.type==='radio'&&n.props.value===value);
 check(words(choiceTree).includes('Callback request')&&words(choiceTree).includes('What would you like?')&&radio('callback')?.props.checked===true&&radio('appointment')?.props.checked===false,'the form starts on A callback when the visitor asked for one');
 check(nodes(choiceTree).find(n=>n.type==='input'&&n.props.name==='phone')?.props.required===true,'a callback asks for a phone number');
 const aboutBox=nodes(choiceTree).find(n=>n.type==='select'&&n.props['aria-label']==='What is it about? (optional)');
 check(aboutBox&&aboutBox.props.required===false&&words(aboutBox).includes('Alterations consultation')&&!words(choiceTree).includes('Check callback times'),'for a callback the appointment type is optional, and no times are offered');
 await nodes(choiceTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){},currentTarget:{}});await flush();
 check(choiceCalls.filter(c=>c.name==='manageLeadRequest').at(-1)?.body.requestType==='callback','the callback choice is sent as the request type');
 const switched=mount('src/components/widget/EnquiryForm.jsx','EnquiryForm',{FormData:function(){return {get:key=>filled[key]??null};},base44:{functions:{invoke:async(name,body)=>{choiceCalls.push({name,body});return name==='manageCallbacks'?{data:{config:{fields:[],enquiry_types:[{label:'Bridal try-on'},{label:'Alterations consultation'}]}}}:{data:{message:'Saved.'}};}}}});
 choiceTree=switched.render(choiceProps);await flush();choiceTree=switched.render(choiceProps);
 radio('appointment').props.onChange();choiceTree=switched.render(choiceProps);
 check(words(choiceTree).includes('Appointment request')&&nodes(choiceTree).find(n=>n.type==='input'&&n.props.name==='phone')?.props.required===false&&nodes(choiceTree).find(n=>n.type==='select'&&n.props['aria-label']==='Appointment type')?.props.required===true,'choosing An appointment makes the phone optional and asks the appointment type');
 nodes(choiceTree).find(n=>n.type==='select'&&n.props['aria-label']==='Appointment type').props.onChange({target:{value:'Bridal try-on'}});choiceTree=switched.render(choiceProps);
 await nodes(choiceTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){},currentTarget:{}});await flush();
 check(choiceCalls.filter(c=>c.name==='manageLeadRequest').at(-1)?.body.requestType==='appointment'&&!/\u2014/.test(words(choiceTree)),'the appointment choice is sent as the request type; no em dashes');
 // Under Enquiry form only the callback form has no "Check callback times" step: it says Continue and goes to review. (RC2: variables renamed; polish D13 uses manual* for its own check above.)
 const enquiryOnlyCalls=[];const enquiryOnlyForm=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{crypto:globalThis.crypto,base44:{functions:{invoke:async(name,body)=>{enquiryOnlyCalls.push(body);return {data:body.action==='context'?{config:{fields:[],manual:true,appointment_types:[]}}:{}};}}}});
 let enquiryOnlyTree=enquiryOnlyForm.render(formProps);await flush();enquiryOnlyTree=enquiryOnlyForm.render(formProps);
 check(!words(enquiryOnlyTree).includes('Check callback times')&&nodes(enquiryOnlyTree).some(n=>n.type==='button'&&words(n).includes('Continue')),'no Check callback times button under Enquiry form only');
 // Booking options (09/12/2026): this check was right for the old card and is wrong now, so it is replaced. How visitors
 // book had its own two-option Booking method (Use How appointment requests are handled, or Send my booking link) with a
 // note when Enquiry form only turned the link off. It is now one setting with three options (AppointmentHandling), so
 // the link can no longer be chosen in a place that a second switch silently overrides, and the note is gone with it.
 const linkHow=mount('src/components/bd/BdHandoffSettings.jsx','BdHandoffSettings',{TeamHandoverEditor:'TeamHandoverEditor',Link:'Link',Input:'Input',Label:'Label',AppointmentHandling:'AppointmentHandling',base44:{functions:{invoke:async()=>({data:{handling:{chosen:'enquiry',effective:'enquiry',bookingLink:false}}})}}});
 const linkProps={workspace:{id:'w-link'},meta:{booking_mode:'booking_link',booking_link_url:'https://ivorylane.example.invalid/book'},onChange(){},onSaveTeam(){}};
 linkHow.render(linkProps);await flush();const linkTree=linkHow.render(linkProps);
 check(nodes(linkTree).some(n=>n.type==='AppointmentHandling'&&n.props.workspace?.id==='w-link')&&!nodes(linkTree).some(n=>n.type==='input'&&n.props.name==='booking-method')&&!words(linkTree).includes('so no booking link is offered'),'How visitors book shows the one three-option setting, not a second method choice');
 // The diary option names the connected diary.
 for(const [provider,label] of [['outlook','Book into our Outlook diary'],['google-calendar','Book into our Google diary'],['internal','Book into our Engage calendar']]){
  const named=mount('src/components/calendar/AppointmentHandling.jsx','AppointmentHandling',{base44:{functions:{invoke:async()=>({data:{handling:{chosen:'diary',effective:'diary',provider,diary:'',changed_at:'',changed_by:'',unavailable:null,diaryReason:''}}})}}});
  named.render({workspace:{id:'w-'+provider}});await flush();const namedTree=named.render({workspace:{id:'w-'+provider}});
  check(words(namedTree).includes(label)&&(provider==='outlook'||!words(namedTree).includes('Outlook')),'the diary option says '+label);
 }
 // Booking options (09/12/2026): replaced for the same reason as the check above (the card's own two radios are gone).
 // An older saved "calendar", "callback_request" or "booking_link" value no longer changes the card: the one setting
 // shows it (server/shared/callback-schema.ts bookingChoice). Choosing Send my booking link shows the address and button
 // wording, an http address is refused on screen, and saving sends the link with the choice.
 for(const saved of ['calendar','callback_request','booking_link']){const how=mount('src/components/bd/BdHandoffSettings.jsx','BdHandoffSettings',{TeamHandoverEditor:'TeamHandoverEditor',Link:'Link',Input:'Input',Label:'Label',AppointmentHandling:'AppointmentHandling',base44:{functions:{invoke:async()=>({data:{}})}}});const howTree=how.render({workspace:{id:'w-how'},meta:{booking_mode:saved},onChange(){},onSaveTeam(){}});
  check(!nodes(howTree).some(n=>n.type==='input'&&n.props.name==='booking-method')&&!words(howTree).includes('Use How appointment requests are handled')&&!words(howTree).includes('Offer times from my calendar')&&nodes(howTree).some(n=>n.type==='AppointmentHandling'&&n.props.workspace?.id==='w-how'),'Enquiry setup shows and changes the one booking setting (saved '+saved+')');}
 {const sent=[];const pick=mount('src/components/calendar/AppointmentHandling.jsx','AppointmentHandling',{URL,base44:{functions:{invoke:async(name,body)=>{sent.push(body);return {data:{handling:body.action==='setHandling'?{chosen:'link',choice:'link',effective:'enquiry',linkReady:true,link:{url:body.link.url,label:body.link.label||'Book your appointment'},provider:'',diaryReason:'Connect your Outlook diary first.'}:{chosen:'enquiry',choice:'enquiry',effective:'enquiry',linkReady:false,link:{url:'',label:'Book your appointment'},provider:'',diaryReason:'Connect your Outlook diary first.'}}};}}}});
  const props={workspace:{id:'w-pick'},embedded:true};pick.render(props);await flush();let tree=pick.render(props);
  const radio=value=>nodes(tree).find(n=>n.type==='input'&&n.props.value===value);
  check(['enquiry','diary','link'].every(value=>radio(value))&&radio('diary').props.disabled===true&&words(tree).includes('Not available yet')&&words(tree).includes('Collect details with a form (your team confirms)')&&words(tree).includes('Send my booking link'),'three options, the calendar one unavailable until a diary is connected');
  radio('link').props.onChange();tree=pick.render(props);const address=nodes(tree).find(n=>n.type==='input'&&n.props.type==='url');
  check(!!address&&words(tree).includes('Button wording')&&sent.length===1,'choosing the link asks for the address first and saves nothing yet');
  address.props.onChange({target:{value:'http://ivorylane.example.invalid/book'}});tree=pick.render(props);
  check(words(tree).includes('Use the full secure address, starting https://')&&nodes(tree).find(n=>n.type==='button'&&words(n).includes('Save booking link')).props.disabled===true,'an http address is refused on screen');
  nodes(tree).find(n=>n.type==='input'&&n.props.type==='url').props.onChange({target:{value:'https://ivorylane.example.invalid/book'}});tree=pick.render(props);
  await nodes(tree).find(n=>n.type==='button'&&words(n).includes('Save booking link')).props.onClick();await flush();tree=pick.render(props);
  check(sent.at(-1).action==='setHandling'&&sent.at(-1).value==='link'&&sent.at(-1).link.url==='https://ivorylane.example.invalid/book'&&words(tree).includes('Visitors get a Book button that opens your booking page.'),'saving sends the link with the choice');}}
// UX-06 (Master Requirements v1.0): Talk to a person is always offered, opens the callback form through one server
// action, and the microphone never starts on its own.
{
 let live=0,standard=0;const sent=[];
 const personChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){standard++;},stop(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){live++;},handover:async()=>{}}),base44:{functions:{invoke:async(name,body)=>{sent.push({name,body});return {data:body.action==='start'?{conversationId:'c-person',sessionToken:'s-person'}:{message:'You can arrange for a member of the team to contact you.'}};}}}});
 let view=personChat.render(chatProps);
 check(live===0&&standard===0,'UX-06: the microphone never starts until the visitor chooses voice');
 check(words(view).includes('AI assistant'),'UX-06: the widget discloses that it is an AI assistant');
 const person=nodes(view).find(n=>n.type==='button'&&n.props['aria-label']==='Talk to a person');
 check(person&&!person.props.disabled,'UX-06: Talk to a person is offered from the first screen');
 await person.props.onClick();await flush();await flush();view=personChat.render(chatProps);
 check(sent.map(c=>c.body.action).join(',')==='start,personRequest'&&sent[1].body.conversationId==='c-person','UX-06: Talk to a person starts a conversation and sends one personRequest to the server');
 check(nodes(view).some(n=>n.type==='BdCallbackForm')&&words(view).includes('Not now, keep chatting'),'UX-06: the callback form opens, not a generic link, and the visitor can decline');
 check(live===0&&standard===0,'UX-06: asking for a person does not start the microphone');
}
// Speed step 1: a typed answer appears as soon as it is checked, and the follow-up arrives after, on the same turn.
{const calls=[];const sequence=[{data:{answer:'Yes, we do.',partial:true,conversationId:'c-early',sessionToken:'s-early',grounded:true,sources:[]}},'pending',{data:{answer:'Yes, we do.\n\nWhen is the wedding?',conversationId:'c-early',sessionToken:'s-early',messageId:'m-early',bd:null}}];
 const earlyChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,setTimeout,emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){standardStarts++;}}),useLiveVoiceConversation:()=>({phase:'idle',start(){liveStarts++;}}),base44:{functions:{invoke:async(name,body)=>{calls.push({name,body});if(name==='recordDisplayTiming')return {data:{ok:true}};const next=sequence.shift();if(next==='pending')throw Object.assign(new Error('Still being answered'),{response:{status:409,data:{pending:true}}});return next;}}}});
 let view=earlyChat.render(chatProps);nodes(view).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Do you do made to order?'}});view=earlyChat.render(chatProps);
 await nodes(view).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});for(let i=0;i<40&&calls.filter(c=>c.name!=='recordDisplayTiming').length<3;i++)await new Promise(r=>setTimeout(r,25));await new Promise(r=>setTimeout(r,60));view=earlyChat.render(chatProps);
 const asks=calls.filter(c=>c.name!=='recordDisplayTiming');
 check(asks[0].body.earlyAnswer===true&&asks.length===3,'typed turns ask for the answer first, then collect the rest');
 check(asks.slice(1).every(c=>c.body.turnId===asks[0].body.turnId&&c.body.earlyAnswer!==true&&c.body.conversationId==='c-early'),'the rest is collected on the same turn and conversation');
 check(words(view).includes('When is the wedding?')&&words(view).split('Yes, we do.').length===2,'the follow-up arrives and the answer is not shown twice');
 check(calls.some(c=>c.name==='recordDisplayTiming'&&c.body.messageId==='m-early'),'on-screen time is reported for the reply');}
// RC2.1 speed (review F15): the rest of a typed turn is pushed down the same reply and drawn without resending the turn;
// a reply cut before the rest arrives falls back to resending the turn, as before.
for(const cut of [false,true]){const calls=[];const streams=[];
 const pushedChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,setTimeout,emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){}}),
  base44:{functions:{stream:async(name,body)=>{streams.push({name,body});return {data:{answer:'Yes, we do.',partial:true,conversationId:'c-push',sessionToken:'s-push',grounded:true,sources:[]},rest:new Promise(resolve=>setTimeout(()=>resolve(cut?null:{status:200,data:{answer:'Yes, we do.\n\nWhen is the wedding?',conversationId:'c-push',sessionToken:'s-push',messageId:'m-push',bd:null}}),30))};},
   invoke:async(name,body)=>{calls.push({name,body});if(name==='recordDisplayTiming')return {data:{ok:true}};return {data:{answer:'Yes, we do.\n\nWhen is the wedding?',conversationId:'c-push',sessionToken:'s-push',messageId:'m-push',bd:null}};}}}});
 let view=pushedChat.render(chatProps);nodes(view).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Do you do made to order?'}});view=pushedChat.render(chatProps);
 await nodes(view).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});for(let i=0;i<40&&!calls.some(c=>c.name==='recordDisplayTiming');i++)await new Promise(r=>setTimeout(r,25));view=pushedChat.render(chatProps);
 const resends=calls.filter(c=>c.name!=='recordDisplayTiming');
 check(streams.length===1&&streams[0].body.earlyAnswer===true&&streams[0].body.push===true,'RC2.1: a typed turn asks for the answer first and for the rest to be pushed');
 check(cut?resends.length===1&&resends[0].body.turnId===streams[0].body.turnId&&resends[0].body.conversationId==='c-push':resends.length===0,cut?'RC2.1: a reply cut before the rest arrives falls back to resending the same turn':'RC2.1: the pushed rest is used without resending the turn');
 check(words(view).includes('When is the wedding?')&&words(view).split('Yes, we do.').length===2,'RC2.1: the follow-up is drawn once and the answer is not shown twice'+(cut?' (fallback)':''));
 check(calls.some(c=>c.name==='recordDisplayTiming'&&c.body.messageId==='m-push'),'RC2.1: on-screen time is still reported for the reply'+(cut?' (fallback)':''));}
// RC2.1 (audit H-RC21-2): while nothing has arrived yet (a proxy holding the pushed reply back), the widget's own
// rotating holding line still appears after half a second, because it is drawn in the browser, not sent by the server.
{let release;const firstLine=new Promise(resolve=>{release=resolve;});
 const heldChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,setTimeout,emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){}}),
  base44:{functions:{stream:async()=>{await firstLine;return {data:{answer:'Yes, we do.',conversationId:'c-held',sessionToken:'s-held',messageId:'m-held',bd:null},rest:null};},invoke:async()=>({data:{ok:true}})}}});
 let view=heldChat.render(chatProps);nodes(view).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Do you do made to order?'}});view=heldChat.render(chatProps);
 const sent=nodes(view).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 view=heldChat.render(chatProps);const early=nodes(view).some(n=>n.props&&'data-holding' in n.props);
 // Changed in Build 6.1 (product owner's timing rule, 16/12/2026): the line now appears at the 2 s mark, not at half a
 // second, so the check looks at 2 s; at half a second nothing is drawn yet.
 await new Promise(r=>setTimeout(r,650));view=heldChat.render(chatProps);const notYet=!nodes(view).some(n=>n.props&&'data-holding' in n.props);
 await new Promise(r=>setTimeout(r,1350));view=heldChat.render(chatProps);
 const holding=nodes(view).find(n=>n.props&&'data-holding' in n.props);
 check(!early&&holding&&ALL_HOLDING_LINES.some(line=>words(holding).includes(line.replace(/[.…]+$/,'').slice(0,12))),'RC2.1: with no reply line yet, the rotating holding line appears (Build 6.1: at the 2 s mark)');
 check(notYet,'6.1 sequencing: no holding line before the 2 s mark');
 release();await sent;}
// Build 6.1 sequencing (16/12/2026, product owner's timing rules): nothing types over anything else. An instant reply
// shown first is never joined by a hold statement under it, and the checked reply replaces it only after it has been
// drawn. When nothing of the answer is on screen, the hold statement appears at the 2 s mark (not before), is the only
// one on screen (a server holding line is not a second one), changes to the next line of the rotation with no repeat,
// and goes the moment the answer is drawn.
for(const kind of ['instant','holding']){let finish;const rest=new Promise(resolve=>{finish=resolve;});
 const first=kind==='instant'?{answer:'Yes, we do.',partial:true,conversationId:'c-seq',sessionToken:'s-seq',grounded:true,sources:[]}:{answer:'Let me check that for you.',partial:true,holding:true,conversationId:'c-seq',sessionToken:'s-seq',grounded:false,sources:[]};
 const seqChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,setTimeout,clearTimeout,emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){}}),
  base44:{functions:{stream:async()=>({data:first,rest:rest.then(()=>({status:200,data:{answer:'Yes, we do.\n\nWhen is the wedding?',conversationId:'c-seq',sessionToken:'s-seq',messageId:'m-seq',bd:null}}))}),invoke:async()=>({data:{ok:true}})}}});
 let view=seqChat.render(chatProps);nodes(view).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Do you do made to order?'}});view=seqChat.render(chatProps);
 const sent=nodes(view).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});const t0=Date.now();
 view=seqChat.render(chatProps);await new Promise(r=>setTimeout(r,20));view=seqChat.render(chatProps);
 const holdNodes=()=>nodes(view).filter(n=>n.props&&'data-holding' in n.props);
 await new Promise(r=>setTimeout(r,1500));view=seqChat.render(chatProps);
 check(holdNodes().length===0&&!words(view).includes('Let me check that for you.'),'6.1 sequencing: no hold statement before the 2 s mark ('+kind+')');
 await new Promise(r=>setTimeout(r,Math.max(0,2050-(Date.now()-t0))));view=seqChat.render(chatProps);
 if(kind==='instant')check(words(view).includes('Yes, we do.')&&holdNodes().length===0,'6.1 sequencing: while an instant reply is on screen no hold statement is drawn under it');
 else{
  const firstLine=words(holdNodes()[0]||{});
  check(holdNodes().length===1&&!words(view).includes('Let me check that for you.')&&firstLine.length>0,'6.1 sequencing: at the 2 s mark exactly one hold statement is on screen (the server holding line is not a second one)');
  await new Promise(r=>setTimeout(r,3100));view=seqChat.render(chatProps);
  const nextLine=words(holdNodes()[0]||{});
  check(holdNodes().length===1&&nextLine!==firstLine&&nextLine.length>0,'6.1 sequencing: the hold statement rotates in place to a different line, one at a time');}
 finish();await sent;view=seqChat.render(chatProps);
 check(words(view).includes('When is the wedding?')&&words(view).split('Yes, we do.').length===2&&holdNodes().length===0,'6.1 sequencing: the checked reply follows ('+kind+'), drawn once, and the hold statement stops at once');}
// v0.7 handoff stream: the visitor is offered a person, sees who joined, the assistant stays silent while a person is in
// control, and the person's messages arrive by polling without touching the reply path.
{const calls=[];let turn={answer:'Would you like me to bring a member of the team into this chat?',liveHandover:{status:'offered',actions:['Yes, bring them in','No thanks']}};
 let poll={handover:{id:'h1',status:'live',personName:'Amy',channel:'text'},messages:[{id:'lm1',role:'agent',content:'Hi, Amy here. How can I help?',author:'Amy',notice:false,created_date:'2026-12-07T10:00:05.000Z'}]};
 const liveChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,setInterval:()=>0,clearInterval(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',useVoiceConversation:()=>({phase:'idle',start(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){}}),
  base44:{functions:{invoke:async(name,body)=>{calls.push({name,body});if(name==='visitorLive')return {data:poll};return {data:{...turn,conversationId:'c-live',sessionToken:'s-live',messageId:'m-'+calls.length}};}}}});
 const props={config:{greeting:'Hello'},workspaceKey:'demo-key'};
 const say=async text=>{let view=liveChat.render(props);nodes(view).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:text}});view=liveChat.render(props);await nodes(view).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});return liveChat.render(props);};
 let view=await say('Can I talk to a person?');
 const offer=nodes(view).find(n=>n.props['aria-label']==='Suggested replies');
 check(offer&&words(offer).includes('Yes, bring them in')&&words(offer).includes('No thanks'),'the visitor is offered a person with clear buttons');
 turn={answer:'I’m letting the team know now. Someone should join this chat shortly.',liveHandover:{id:'h1',status:'waiting'}};
 nodes(offer).find(n=>n.type==='button'&&words(n)==='Yes, bring them in').props.onClick();await flush();await flush();view=liveChat.render(props);
 check(calls.some(c=>c.name==='chatWithAgent'&&c.body.message==='Yes, bring them in'),'the offer button answers in the same chat');
 await flush();await flush();view=liveChat.render(props);
 check(calls.some(c=>c.name==='visitorLive'&&c.body.action==='poll'&&c.body.conversationId==='c-live'&&c.body.sessionToken==='s-live'),'the widget polls for the person with its session');
 await flush();view=liveChat.render(props);
 check(words(view).includes('Hi, Amy here. How can I help?')&&words(view).includes('Amy from the team has joined this chat'),'the visitor sees who joined and their message');
 const before=nodes(view).filter(n=>n.type==='div'&&/^flex justify-(start|end)$/.test(n.props.className||'')).length;
 turn={answer:'',silent:true,liveHandover:{id:'h1',status:'live',personName:'Amy'}};
 view=await say('Thanks Amy');
 const after=nodes(view).filter(n=>n.type==='div'&&/^flex justify-(start|end)$/.test(n.props.className||'')).length;
 check(after===before+1,'while a person is in control the assistant adds no reply of its own');
 check(!calls.some(c=>c.name==='visitorLive'&&c.body.action==='open'),'no open beacon while the frame is hidden');}
// Upload and go: one screen, a checklist of only what the business must confirm, and Go live blocked until promises are confirmed.
{const calls=[];const view={revision:2,separation:false,live:null,graph:{nodes:[{id:'n1'}],routes:[],edges:[]},imports:[{id:'imp-1',conversations:513,merged_items:['add_x'],resolved_items:[],answered_items:[],
  proposal:{items:[{id:'add_x',kind:'add_route'},{id:'gap_1',kind:'evidence_gap',reason:'fact_needed',placeholders:['[APPOINTMENT LENGTH]'],question:'How long is an appointment?'},{id:'conflict_2',kind:'conflict',reason:'claim_needs_confirmation',claim:'complimentary',text:'Alterations are complimentary.',question:'Are alterations included?'}]}}]};
 const globals={...components,AddKnowledgeDialog:'AddKnowledgeDialog',fileToBase64:async()=>'',base44:{functions:{invoke:async(name,body)=>{calls.push({name,body});
  if(name==='getWorkspaceData')return {data:{items:[{id:'s1',approved:true,status:'ready'}]}};if(name==='manageConversationWeb'&&body.action==='get')return {data:view};if(name==='ingestText')return {data:{source:{id:'new-source'}}};return {data:{ok:true}};}}}};
 const panel=mount('src/components/bd/UploadAndGoPanel.jsx','UploadAndGoPanel',globals),ws={id:'tenant-u',business_name:'Synthetic Bridal'};
 let tree2=panel.render({workspace:ws});await flush();tree2=panel.render({workspace:ws});
 const rows=nodes(tree2).filter(n=>typeof n.type==='function'&&n.props.entry);
 check(rows.length===2&&rows.map(n=>n.props.entry.type).sort().join()==='fact,promise','the checklist holds only the fact to supply and the promise to confirm');
 check(words(tree2).includes('513 conversations added so far'),'the screen shows what has been added');
 check(nodes(tree2).find(n=>n.type==='Button'&&words(n)==='Go live')?.props.disabled===true,'Go live waits until promises are confirmed');
 let done=0;const fact=rows.find(n=>n.props.entry.type==='fact').props.entry;
 const row=mount('src/components/bd/UploadAndGoPanel.jsx','ChecklistItem',globals),rowProps={entry:fact,workspace:ws,businessName:'Synthetic Bridal',busy:false,onDone(){done++;}};
 let rowTree=row.render(rowProps);check(words(rowTree).includes('How long is an appointment?'),'each item shows the customer question');
 nodes(rowTree).find(n=>n.type==='input').props.onChange({target:{value:'Around two hours in a private suite.'}});rowTree=row.render(rowProps);
 await nodes(rowTree).find(n=>n.type==='Button'&&words(n)==='Save answer').props.onClick();await flush();
 const saved=calls.find(c=>c.name==='ingestText');
 check(saved&&saved.body.content.includes('How long is an appointment?')&&saved.body.content.includes('Around two hours'),'an answer becomes knowledge with its question');
 check(calls.some(c=>c.name==='manageKnowledgeSource'&&c.body.action==='approve'&&c.body.sourceId==='new-source')&&calls.some(c=>c.name==='manageConversationWeb'&&c.body.action==='answerItem'&&c.body.itemId==='gap_1')&&done===1,'the answer is approved and recorded against the checklist');}
// e2e-portal: after publishing, Upload and go says "live" only while the assistant is on the website.
{const graph={nodes:[{id:'n1'}],routes:[],edges:[]};const published={revision:3,separation:false,live:graph,graph,imports:[{id:'imp-2',conversations:1,merged_items:[],resolved_items:[],answered_items:[],proposal:{items:[]}}]};
 const globals={...components,AddKnowledgeDialog:'AddKnowledgeDialog',fileToBase64:async()=>'',base44:{functions:{invoke:async(name,body)=>{if(name==='getWorkspaceData')return {data:{items:[{id:'s1',approved:true,status:'ready'}]}};if(name==='manageConversationWeb'&&body.action==='get')return {data:published};return {data:{ok:true}};}}}};
 const panel=mount('src/components/bd/UploadAndGoPanel.jsx','UploadAndGoPanel',globals);
 const paused={id:'tenant-p',business_name:'Synthetic Bridal',status:'paused'},active={...paused,status:'active'};
 let t=panel.render({workspace:paused});await flush();t=panel.render({workspace:paused});
 check(words(t).includes('switched off on your website')&&!words(t).includes('Your assistant is live'),'a published Conversation Web is not called live while the assistant is switched off');
 check(words(t).includes('1 conversation added so far, 1 step in your Conversation Web'),'the counts are worded as conversations and steps, singular when one');
 t=panel.render({workspace:active});check(words(t).includes('Your assistant is live with these conversations'),'with the assistant on, the same screen says it is live');}
// Changed for build six: AgentPanel also renders ChatColours and checks colourProblems before saving.
// Build six: Enquiry setup now loads next-step messages and the booking pace (useNextStepMessages) and renders
// PaceSetting and NextStepMessages; this harness stubs them (they have their own tests: next-step-console.test.ts and e2e-next-step).
const settingsGlobals={...components,useNextStepMessages:()=>({data:null,call:async()=>({}),setData(){}}),PaceSetting:'PaceSetting',NextStepMessages:'NextStepMessages',ChatColours:'ChatColours',colourProblems,VoiceNoteButton:'VoiceNoteButton',Select:'Select',SelectContent:'SelectContent',SelectItem:'SelectItem',SelectTrigger:'SelectTrigger',SelectValue:'SelectValue',base44:{functions:{invoke}},useToast:()=>({toast(){}})};
failure=false;workspace={id:'tenant-c',agent_instructions:'Existing style',sector_script:'Existing script'};
const instructions=mount('src/components/agent/AgentInstructionsPanel.jsx','AgentInstructionsPanel',settingsGlobals);
let settingsProps={workspace,onWorkspaceChange(){}};tree=instructions.render(settingsProps);await flush();tree=instructions.render(settingsProps);
check(!words(tree).includes('Style and boundaries')&&!words(tree).includes('Sales or business script'),'enquiry guidance is absent from Assistant');
check(nodes(tree).find(n=>n.type==='Select').props.value==='other','unset sectors default to General business');
check(!words(tree).includes('combined instructions')&&!words(tree).includes('Share anonymised'),'Assistant has no combined preview or sharing controls');
settingsProps={...settingsProps,enquiry:true};tree=instructions.render(settingsProps);
check(words(tree).includes('Style and boundaries')&&words(tree).includes('Sales or business script'),'both guidance fields are available in enquiry setup');
check(nodes(tree).filter(n=>n.type==='VoiceNoteButton').length===2,'both enquiry text fields accept voice notes');
nodes(tree).filter(n=>n.type==='VoiceNoteButton')[0].props.onText('New spoken style');tree=instructions.render(settingsProps);
check(nodes(tree).find(n=>n.props.id==='agent_instructions'&&n.type==='Textarea').props.value==='Existing style\nNew spoken style','voice notes append to the draft for review');
await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
check(Object.keys(calls.at(-1).body.settings).sort().join()==='agent_instructions,sector_script','enquiry guidance saves only its own fields');
const behaviour={opening:'Hello',disclosure:'I am an AI assistant.',goal:'qualify_and_book',tone:'friendly',requestType:'callback'};
const assistant=mount('src/components/agent/AgentPanel.jsx','AgentPanel',{...settingsGlobals,AssistantBehaviourFields:'AssistantBehaviourFields',assistantBehaviour:()=>behaviour});const assistantProps={workspace:{...workspace,assistant_behaviour:behaviour,business_context:'Existing notes',access_mode:'internal',member_emails:['staff@example.invalid']},onWorkspaceChange(){}};tree=assistant.render(assistantProps);tree=assistant.render(assistantProps);
check(!words(tree).includes('Voice:')&&!words(tree).includes('HTTPS')&&!words(tree).includes('How answers stay grounded'),'Assistant clutter is removed');
check(nodes(tree).some(n=>n.type==='AssistantBehaviourFields'),'Assistant contains the single behaviour section');
// Changed 09/12/2026 (screen action audit): the live assistant never reads this field, so the old label "Agent instructions"
// promised an effect it does not have. It is now labelled as team notes; its content is still kept.
check(nodes(tree).some(n=>n.type==='Label'&&n.props.htmlFor==='business_context'&&words(n)==='Team notes (not used by the assistant)')&&nodes(tree).find(n=>n.props.id==='business_context').props.value==='Existing notes','Team notes is labelled as not used by the assistant and preserves its content');
await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
check(!('assistant_behaviour' in calls.at(-1).body.settings),'a save without behaviour edits leaves stored conversation settings alone');
check(!nodes(tree).some(n=>['access_mode','member_emails'].includes(n.props.id))&&
  !('access_mode' in calls.at(-1).body.settings)&&!('member_emails' in calls.at(-1).body.settings),'Assistant edits leave staff-only access settings alone');
tree=assistant.render(assistantProps);
nodes(tree).find(n=>n.type==='AssistantBehaviourFields').props.onChange({...behaviour,opening:'New opening'},'opening');
tree=assistant.render(assistantProps);
await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
check(Object.keys(calls.at(-1).body.settings.assistant_behaviour).join()==='opening'&&calls.at(-1).body.settings.assistant_behaviour.opening==='New opening','editing the opening sends only the changed behaviour field');
// Spec v3.2 E2: Upload logo and the Logo URL field together, preview before saving, clear refusals, remove logo.
{class FakeReader{readAsDataURL(file){this.result='data:'+file.type+';base64,'+Buffer.from(file.body||'x').toString('base64');this.onload();}}
 class FakeImage{set src(value){this.naturalWidth=600;this.naturalHeight=300;this._src=value;this.onload();}}
 const drawn=[];const canvas={width:0,height:0,getContext:()=>({drawImage:(...args)=>drawn.push(args)}),toDataURL:type=>'data:'+type+';base64,UkVTSVpFRA=='};
 const logoCalls=[];const logoInvoke=async(name,body)=>{logoCalls.push({name,body});if(name==='manageWorkspaceLogo')return {data:{workspace:{...workspace,logo_asset:body.action==='upload'?{hash:'c'.repeat(32),ext:'png'}:null}}};return {data:{workspace:{...workspace,...body.settings}}};};
 const logoPanel=mount('src/components/agent/AgentPanel.jsx','AgentPanel',{...settingsGlobals,base44:{functions:{invoke:logoInvoke}},AssistantBehaviourFields:'AssistantBehaviourFields',assistantBehaviour:()=>behaviour,FileReader:FakeReader,Image:FakeImage,document:{createElement:()=>canvas}});
 const logoProps={workspace:{...workspace,assistant_behaviour:behaviour,logo_url:'https://cdn.example.invalid/logo.png'},onWorkspaceChange(){}};
 let logoTree=logoPanel.render(logoProps);logoTree=logoPanel.render(logoProps);
 check(words(logoTree).includes('Identity and appearance'),'Assistant has an Identity and appearance section');
 check(nodes(logoTree).some(n=>n.type==='Button'&&words(n)==='Upload logo')&&nodes(logoTree).some(n=>n.props.id==='logo_url'),'both Upload logo and the Logo URL field are offered');
 check(nodes(logoTree).find(n=>n.props['data-testid']==='logo-preview').props.src==='https://cdn.example.invalid/logo.png','with no upload the Logo URL is shown');
 const fileInput=()=>nodes(logoTree).find(n=>n.props.id==='logo_file');
 check(fileInput().props.accept==='image/png,image/jpeg,image/svg+xml,image/webp','the picker offers PNG, JPEG, SVG and WebP');
 await fileInput().props.onChange({target:{files:[{type:'image/png',size:2*1024*1024}],value:'x'}});logoTree=logoPanel.render(logoProps);
 check(words(logoTree).includes('The logo must be 1 MB or smaller. This file is 2.00 MB.'),'an oversized file is refused with a clear message');
 await fileInput().props.onChange({target:{files:[{type:'image/gif',size:100}],value:'x'}});logoTree=logoPanel.render(logoProps);
 check(words(logoTree).includes('Choose a PNG, JPEG, SVG or WebP image.'),'a wrong file type is refused with a clear message');
 await fileInput().props.onChange({target:{files:[{type:'image/jpeg',size:5000,body:'jpeg'}],value:'x'}});logoTree=logoPanel.render(logoProps);
 check(canvas.width===256&&canvas.height===256&&drawn.at(-1)[1]===0&&drawn.at(-1)[3]===256&&drawn.at(-1)[4]===128,'a raster logo is fitted into 256 by 256');
 check(nodes(logoTree).find(n=>n.props['data-testid']==='logo-preview').props.src==='data:image/png;base64,UkVTSVpFRA=='&&words(logoTree).includes('Preview only. Select Save assistant to use this logo.'),'the logo is previewed before saving');
 check(!logoCalls.some(c=>c.name==='manageWorkspaceLogo'),'nothing is uploaded before saving');
 await nodes(logoTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 const upload=logoCalls.find(c=>c.name==='manageWorkspaceLogo');
 check(upload&&upload.body.action==='upload'&&upload.body.contentType==='image/png'&&upload.body.data==='UkVTSVpFRA=='&&logoCalls.indexOf(upload)<logoCalls.findIndex(c=>c.name==='updateAgentSettings'&&c.body.settings),'Save assistant uploads the resized logo first');
 const withLogo={...logoProps,workspace:{...logoProps.workspace,logo_asset:{hash:'c'.repeat(32),ext:'png'}}};logoTree=logoPanel.render(withLogo);logoTree=logoPanel.render(withLogo);
 check(nodes(logoTree).find(n=>n.props['data-testid']==='logo-preview').props.src==='/api/logo/'+workspace.id+'/'+'c'.repeat(32)+'.png','an uploaded logo takes priority over the Logo URL');
 nodes(logoTree).find(n=>n.type==='Button'&&words(n)==='Remove logo').props.onClick();logoTree=logoPanel.render(withLogo);
 check(nodes(logoTree).find(n=>n.props['data-testid']==='logo-preview').props.src==='https://cdn.example.invalid/logo.png'&&words(logoTree).includes('The Logo URL will be used instead.'),'Remove logo falls back to the Logo URL in the preview');
 await nodes(logoTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 check(logoCalls.filter(c=>c.name==='manageWorkspaceLogo').at(-1).body.action==='remove','Save assistant removes the uploaded logo');
 check(!words(logoTree).includes('HTTPS'),'the logo section adds no protocol clutter');}
const behaviourFields=mount('src/components/agent/AssistantBehaviourFields.jsx','AssistantBehaviourFields',settingsGlobals);const behaviourTree=behaviourFields.render({value:behaviour,onChange(){},workspaceId:workspace.id});
check(!nodes(behaviourTree).some(n=>n.type==='select')&&!/Callback or appointment invitation|After a request is saved/.test(words(behaviourTree)),'Conversation behaviour shows only the remaining wording controls');
check(nodes(behaviourTree).filter(n=>n.type==='VoiceNoteButton').length===2,'editable assistant wording fields accept voice notes');
check(!words(behaviourTree).includes('When an answer is unavailable'),'Assistant Settings hides the unavailable-answer section');
const callbackConfig={provider:'internal',timezone:'Europe/London',duration:15,buffer:10,notice_hours:2,horizon_days:14,hours:['1:09:00-17:00'],privacy_text:'Privacy message',fields:[{key:'question_1',label:'Your project',type:'short_text',required:false}],name_enabled:false};
const callbackSettings=mount('src/components/bd/CallbackSettings.jsx','WorkspaceCallbackSettings',{...components,WeeklyHoursDialog:'WeeklyHoursDialog',hoursSummary:hours=>hours.join(' · '),CallbackQuestionDialog:'CallbackQuestionDialog',Badge:'Badge',base44:{functions:{invoke:async()=>({data:{draft:{config:callbackConfig},defaults:{config:callbackConfig},connections:[]}})}}});
tree=callbackSettings.render({workspace});await flush();tree=callbackSettings.render({workspace});
check(words(tree).includes('Name, email and phone are required')&&!words(tree).includes('Answer ID'),'contact details are mandatory and internal answer IDs are hidden');
check(!nodes(tree).some(n=>n.props['aria-label']==='Callback availability'),'Enquiry setup has no availability configuration');
nodes(tree).find(n=>n.type==='Button'&&words(n)==='+ Add question').props.onClick();tree=callbackSettings.render({workspace});
check(nodes(tree).some(n=>n.type==='CallbackQuestionDialog'&&n.props.open),'Add question opens a popup without changing the draft');
let added;const questionDialog=mount('src/components/bd/CallbackQuestionDialog.jsx','CallbackQuestionDialog',{...components});
const dialogProps={open:true,onOpenChange(){},fields:callbackConfig.fields,onAdd:question=>{added=question;}};
tree=questionDialog.render(dialogProps);nodes(tree).find(n=>n.type==='input'&&n.props.maxLength===120).props.onChange({target:{value:'Preferred finish'}});tree=questionDialog.render(dialogProps);nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
check(added.key==='question_2'&&added.label==='Preferred finish','popup creates a unique hidden ID and preserves question wording');
// Release candidate 2: the calendar's length is "Appointment length", and appointment types each get their own length.
{const saves=[];const hoursSettings=mount('src/components/bd/CallbackSettings.jsx','WorkspaceCallbackSettings',{...components,WeeklyHoursDialog:'WeeklyHoursDialog',hoursSummary:hours=>hours.join(' · '),CallbackQuestionDialog:'CallbackQuestionDialog',Badge:'Badge',base44:{functions:{invoke:async(name,body)=>{if(body.action==='saveDraft')saves.push(body);return {data:{draft:{config:callbackConfig},defaults:{config:callbackConfig},connections:[]}};}}}});
 const props={workspace,availability:true};let view=hoursSettings.render(props);await flush();view=hoursSettings.render(props);
 check(words(view).includes('Appointment length (minutes)')&&!words(view).includes('Callback minutes'),'the calendar length reads "Appointment length" when there are no types');
 let editorChanges=[];const editor=mount('src/components/bd/CallbackSettings.jsx','AppointmentTypes',{...components});
 let editorTree=editor.render({types:[],onChange:types=>editorChanges.push(types)});
 nodes(editorTree).find(n=>n.type==='Button'&&words(n)==='Add appointment type').props.onClick();
 editorTree=editor.render({types:editorChanges.at(-1),onChange:types=>editorChanges.push(types)});
 nodes(editorTree).find(n=>n.type==='input'&&n.props.maxLength===60).props.onChange({target:{value:'Fitting'}});
 check(editorChanges.at(-1)[0].label==='Fitting'&&editorChanges.at(-1)[0].duration===30&&words(editorTree).includes('Length (minutes)'),'the appointment types editor adds a named type with its length');
 nodes(view).find(n=>n.type?.name==='AppointmentTypes').props.onChange(editorChanges.at(-1));view=hoursSettings.render(props);
 check(words(view).includes('Callback length (minutes)'),'with appointment types, the single length is the callback length');
 await nodes(view).find(n=>n.type==='Button'&&words(n)==='Save draft').props.onClick();await flush();
 check(saves.at(-1)?.scope==='availability'&&saves.at(-1).config.appointment_types?.[0]?.label==='Fitting'&&saves.at(-1).config.appointment_types[0].duration===30,'appointment types are saved with the calendar settings');}
let spoken=[],simulated=[];const draft=mount('src/components/bd/BdDraftTest.jsx','BdDraftTest',{...settingsGlobals,window:{speechSynthesis:{cancel(){},speak:utterance=>spoken.push(utterance.text)},SpeechSynthesisUtterance:class{constructor(text){this.text=text;}}},base44:{functions:{invoke:async(name,body)=>{simulated.push({name,body});return {data:{reply:'What would you like help with?',known:{}}};}}}});
const draftProps={workspaceId:workspace.id,questions:[],meta:{}};tree=draft.render(draftProps);await nodes(tree).find(n=>n.type==='VoiceNoteButton').props.onText('I need a consultation');tree=draft.render(draftProps);
check(simulated.at(-1).name==='manageBdSetup'&&simulated.at(-1).body.action==='simulate'&&simulated.at(-1).body.message==='I need a consultation','spoken test input uses the tenant draft simulation');
check(spoken.at(-1)==='What would you like help with?','voice draft tests speak the simulated reply');
check(nodes(tree).some(n=>n.type==='Input')&&nodes(tree).some(n=>n.type==='Button'&&['Listen to reply','Stop speaking'].includes(words(n))),'draft testing retains text input and reply playback');
let savedQuestion;const advancedQuestion=mount('src/components/bd/QuestionEditorDialog.jsx','QuestionEditorDialog',{...settingsGlobals,DialogFooter:'DialogFooter',crypto:globalThis.crypto});
const advancedProps={open:true,question:null,answerTypes:[],targetFields:[],onOpenChange(){},onSave:question=>{savedQuestion=question;}};tree=advancedQuestion.render(advancedProps);tree=advancedQuestion.render(advancedProps);
check(!nodes(tree).some(n=>n.props.id==='q-key'),'advanced questions also hide internal answer IDs');
nodes(tree).find(n=>n.props.id==='q-wording').props.onChange({target:{value:'Which service interests you?'}});tree=advancedQuestion.render(advancedProps);nodes(tree).find(n=>n.type==='Button'&&words(n).trim()==='Save question').props.onClick();
check(/^question_[a-z0-9]{24}$/.test(savedQuestion.key),'advanced questions automatically receive stable IDs');
const calendarView=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,Link:'Link',CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:{items:[],pending:[],connections:[],timezone:'Europe/London'}})}}});
tree=calendarView.render({workspace});await flush();tree=calendarView.render({workspace});check(words(tree).includes('Internal calendar')&&!words(tree).includes('Automatic booking is not available'),'Calendar defaults to the internal week view');check(nodes(tree).some(n=>n.type==='CallbackSettings'&&n.props.availability),'Calendar owns the availability configuration');
nodes(tree).find(n=>n.type==='Button'&&words(n)==='Add booking').props.onClick();tree=calendarView.render({workspace});await nodes(tree).find(n=>n.type?.name==='BookingDialog').props.onSaved({confirmation_email_state:'failed'});tree=calendarView.render({workspace});check(words(tree).includes('Confirmation email failed; open the booking to retry'),'failed confirmation emails are visible after the booking is saved');
nodes(tree).find(n=>n.type==='Button'&&words(n)==='Add booking').props.onClick();tree=calendarView.render({workspace});await nodes(tree).find(n=>n.type?.name==='BookingDialog').props.onSaved({confirmation_email_state:'sending'});tree=calendarView.render({workspace});check(words(tree).includes('Confirmation email pending')&&!words(tree).includes('Confirmation email failed'),'pending sends are not falsely reported as failures');
const spokenProps={...chatProps,config:{...chatProps.config,voiceFormsEnabled:true}};
reply={answer:'What is your name?',bd:{state:'details_required',detailsRequired:true,qualifiedForHandoff:true,voiceForm:{active:true,phase:'field',kind:'callback',question:'What is your name?',fields:[],choices:[]}}};
tree=chat.render(spokenProps);nodes(tree).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Please help me request a callback'}});tree=chat.render(spokenProps);await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});tree=chat.render(spokenProps);
check(nodes(tree).some(n=>n.type==='ConversationForm'),'a spoken request uses the conversational collection card');
check(!nodes(tree).some(n=>n.type==='BdCallbackForm'||n.type==='EnquiryForm'),'spoken collection does not force a visitor into a typed contact form');
const spokenCard=mount('src/components/widget/ConversationForm.jsx','ConversationForm',{Button:'Button'});let supplied;
tree=spokenCard.render({form:{active:true,kind:'callback',phase:'confirm',fields:[{key:'email',label:'Email',value:'synthetic@example.invalid'}],choices:[{label:'Yes',value:'Yes'}]},voiceActive:true,busy:false,onAnswer:text=>{supplied=text;},onType(){}});
check(words(tree).includes('Reply aloud')&&words(tree).includes('synthetic@example.invalid'),'voice collection shows draft details and keeps the spoken path clear');
nodes(tree).find(n=>n.type==='Button').props.onClick();check(supplied==='Yes','confirmation choices use the same conversation handler');

check(!nodes(instructions.render({...settingsProps,enquiry:false})).some(n=>n.type==='VoiceNoteButton'),'Language has no voice note');
const setup=mount('src/components/bd/BdSetupPanel.jsx','BdSetupPanel',{...settingsGlobals,CallbackSettings:'CallbackSettings',AgentInstructionsPanel:'AgentInstructionsPanel',QuestionBankEditor:'QuestionBankEditor',BdHandoffSettings:'BdHandoffSettings',BdPublishPanel:'BdPublishPanel',BdDraftTest:'BdDraftTest',Save:'Save',ConversationWebPanel:'ConversationWebPanel',workflowAvailable,loadBackendCapabilities:async()=>new Set(),base44:{functions:{invoke:async()=>({data:{meta:{},version:0}})}}});
tree=setup.render({workspace});await flush();tree=setup.render({workspace});check(!nodes(tree).some(n=>['AgentInstructionsPanel','BdPromptSettings'].includes(n.type))&&!words(tree).includes('Conversation guidance'),'BDE instructions and conversation guidance are absent from Enquiry setup');check(nodes(tree).some(n=>n.type==='form'&&n.props['aria-label']==='Enquiry setup')&&!nodes(tree).some(n=>n.type==='details'),'enquiry setup sections are always visible');check(!words(tree).includes('Question bank')&&!words(tree).includes('Save draft')&&!nodes(tree).some(n=>['BdPublishPanel','BdDraftTest'].includes(n.type)),'enquiry setup uses a single save and omits testing and history tabs');
// 09/12 screen audit: the questions the assistant asks are editable in Enquiry setup (card 3), and the card saves a draft,
// publishes (saving unsaved edits first) and shows errors from the server.
check(nodes(tree).some(n=>n.type==='QualificationQuestions'&&n.props.step===3),'Enquiry setup shows the Qualification questions card as step 3');
{const calls=[];const bank={draft:{questions:[{key:'service',wording:'What can we help with?'}],meta:{}},published:null,history:[],answerTypes:['text'],targetFields:[],draftChanged:true};
 const invoke=async(_name,body)=>{calls.push(body.action);if(body.action==='publish'&&calls.filter(a=>a==='publish').length>1)throw {response:{data:{error:'Resolve these before publishing.',errors:['Add a question.']}}};return {data:bank};};
 const card=mount('src/components/bd/QualificationQuestions.jsx','QualificationQuestions',{...components,Save:'Save',QuestionBankEditor:'QuestionBankEditor',BdPublishPanel:'BdPublishPanel',BdDraftTest:'BdDraftTest',base44:{functions:{invoke}}});
 let view=card.render({workspace,step:3});await flush();view=card.render({workspace,step:3});
 const editor=nodes(view).find(n=>n.type==='QuestionBankEditor');check(editor&&editor.props.questions[0].key==='service','the question card loads the draft questions');
 editor.props.onChange([{key:'service',wording:'What are you looking for?'}]);view=card.render({workspace,step:3});
 await nodes(view).find(n=>n.type==='BdPublishPanel').props.onPublish();view=card.render({workspace,step:3});
 check(calls.join(',')==='get,saveDraft,publish','publishing saves unsaved question edits first, then publishes');
 check(words(view).includes('Questions published.'),'a confirmed publish is shown');
 await nodes(view).find(n=>n.type==='BdPublishPanel').props.onPublish();view=card.render({workspace,step:3});
 check(words(view).includes('Resolve these before publishing. Add a question.'),'a refused publish shows the reasons');}
// CH14: the Conversation Web appears only when the tenant has it and the backend reports both of its capabilities. First
// look 08/12: it lives on its own page (ConversationFlowsPage), so Enquiry setup never shows it, only a link to that page.
for(const [backend,shown] of [[[],false],[['conversation-web-v1'],false],[['conversation-web-v1','transcript-import-store-v1'],true]]){const gated=mount('src/components/bd/BdSetupPanel.jsx','ConversationFlowsPage',{...settingsGlobals,Set,ConversationWebPanel:'ConversationWebPanel',workflowAvailable,loadBackendCapabilities:async()=>new Set(backend)});const ws={...workspace,capabilities:['conversation_web_v1']};gated.render({workspace:ws});await flush();tree=gated.render({workspace:ws});check(nodes(tree).some(n=>n.type==='ConversationWebPanel')===shown,'Conversation Web '+(shown?'shown':'hidden')+' with backend capabilities ['+backend.join(', ')+']');
 const page=mount('src/components/bd/BdSetupPanel.jsx','BdSetupPanel',{...settingsGlobals,CallbackSettings:'CallbackSettings',BdHandoffSettings:'BdHandoffSettings',Save:'Save',ConversationWebPanel:'ConversationWebPanel',workflowAvailable,loadBackendCapabilities:async()=>new Set(backend),base44:{functions:{invoke:async()=>({data:{meta:{},version:0}})}}});page.render({workspace:ws});await flush();tree=page.render({workspace:ws});check(!nodes(tree).some(n=>['ConversationWebPanel','UploadAndGoPanel'].includes(n.type))&&nodes(tree).some(n=>n.type==='Link'&&n.props.to?.search==='?section=flows'),'Enquiry setup links to the Conversation Web page instead of repeating it (backend ['+backend.join(', ')+'])');}
tree=callbackSettings.render({workspace});check(!nodes(tree).some(n=>n.type==='fieldset'||n.type==='textarea'),'extra questions and hours show summaries instead of inline editors');
nodes(tree).find(n=>n.type==='Button'&&words(n)==='Edit').props.onClick();tree=callbackSettings.render({workspace});const editDialog=nodes(tree).find(n=>n.type==='CallbackQuestionDialog');check(editDialog.props.question.key==='question_1','Edit opens the existing extra question');editDialog.props.onAdd({...editDialog.props.question,label:'Updated project'});editDialog.props.onOpenChange(false);tree=callbackSettings.render({workspace});check(words(tree).includes('Updated project'),'saving the popup updates the question summary');
tree=callbackSettings.render({workspace,availability:true});check(words(tree).includes('Provider')&&!words(tree).includes('Extra questions'),'Calendar availability mode contains only scheduling settings');nodes(tree).find(n=>n.type==='Button'&&words(n)==='Edit hours').props.onClick();tree=callbackSettings.render({workspace,availability:true});check(nodes(tree).some(n=>n.type==='WeeklyHoursDialog'),'calendar weekly hours open in a popup');
const hours=mount('src/components/bd/WeeklyHoursDialog.jsx','WeeklyHoursDialog',{...components});let savedHours;
const hp={hours:['1:09:00-17:00'],onSave:value=>{savedHours=value;},onClose(){}};tree=hours.render(hp);check(nodes(tree).filter(n=>n.type==='select').length===3&&!nodes(tree).some(n=>n.type==='textarea'),'hours use day, opening and closing dropdowns');nodes(tree).find(n=>n.props['aria-label']==='Opens 1').props.onChange({target:{value:'10:00'}});tree=hours.render(hp);check(!savedHours,'hours remain a draft until saved');nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});check(savedHours[0]==='1:10:00-17:00','hours preserve the selected day and time');
const leads=mount('src/components/leads/LeadsInbox.jsx','LeadList',{...components,CallbackCrm:'CallbackCrm',LeadDetail:'LeadDetail',Badge:'Badge',formatDateTime:value=>value,base44:{functions:{invoke:async()=>({data:{items:[{id:'callback:1',requestId:'1',source:'callback',type:'Callback',name:'Alex',status:'New'},{id:'enquiry:2',requestId:'2',source:'enquiry',type:'Enquiry',name:'Sam',status:'New'}],counts:{shown:2,callbacks:1,enquiries:1,followUp:2},statuses:['New']}})}}});
// Test changed 08/12 (first-look review, Leads): the approved design shows leads as a list of rows, not a table, so
// the check looks for the one Leads list. The behaviour checked (both lead types in one place) is unchanged.
tree=leads.render({workspace});await flush();tree=leads.render({workspace});check(nodes(tree).filter(n=>n.type==='ul'&&n.props['aria-label']==='Leads').length===1&&words(tree).includes('Callback')&&words(tree).includes('Enquiry'),'callback and enquiry types share one lead list');nodes(tree).find(n=>n.type==='button'&&words(n)==='Alex').props.onClick();tree=leads.render({workspace});check(nodes(tree).some(n=>n.type==='CallbackCrm'&&n.props.requestId==='1'),'callback leads retain their booking and conversation actions');
{const staffLeads=mount('src/components/leads/LeadsInbox.jsx','LeadList',{...components,CallbackCrm:'CallbackCrm',LeadDetail:'LeadDetail',Badge:'Badge',formatDateTime:value=>value,base44:{functions:{invoke:async()=>({data:{items:[{id:'callback:1',requestId:'1',source:'callback',type:'Callback',name:'Alex',status:'New'},{id:'enquiry:2',requestId:'2',source:'enquiry',type:'Enquiry',name:'Sam',status:'New'}],counts:{shown:2,callbacks:1,enquiries:1,followUp:2},statuses:['New']}})}}});
 let sl=staffLeads.render({workspace,staff:true});await flush();sl=staffLeads.render({workspace,staff:true});nodes(sl).find(n=>n.type==='button'&&words(n)==='Alex').props.onClick();sl=staffLeads.render({workspace,staff:true});
 check(nodes(sl).find(n=>n.type==='CallbackCrm')?.props.staff===true,'Leads passes Detent staff mode on to the lead, so Move booking is hidden');
 const console=fs.readFileSync('src/components/WorkspaceConsole.jsx','utf8');
 // Changed for the Portal follow-up: staff mode is now adminMode or the staff flag Portal passes, so the source looked
 // for changed; the behaviour checked (staff mode reaches Leads and Calendar) is the same.
 // Changed for build six (Move booking switch): Calendar is also given onWorkspaceChange, so the source looked for
 // changed; the test matched the whole tag rather than the staff prop it checks. The behaviour checked is the same.
 // Changed (auditor N1, 15/12/2026): Leads now also gets the console's update function, so a lead that finds moving
// bookings switched off updates the console's workspace. This source check matched the old tag exactly, so it is
// updated to the new one; what it checks (staff mode reaches Leads and Calendar) is unchanged.
check(console.includes('<LeadsInbox workspace={ws} staff={adminMode||staff} onWorkspaceChange={update}/>')&&console.includes('<CalendarPanel workspace={ws} staff={adminMode||staff} onWorkspaceChange={update}/>'),'the Command Centre passes Detent staff mode to Leads and Calendar');
 check(fs.readFileSync('src/pages/Portal.jsx','utf8').includes('<WorkspaceConsole key={ws.id} workspace={ws} staff={entry.staff===true}/>'),'Portal passes staff mode for Detent staff opening a customer workspace, so Move booking is hidden');}
// 09/12 move a booking ("you can't move a booking from the lead"): a lead with a confirmed future booking shows it with
// Move booking, which opens the move window for that booking; after the move the lead reloads and says what happened.
{const future=new Date(Date.now()+5*86400000).toISOString();let detailCalls=0;const toasts=[];
 const detailData={lead:{id:'L1',name:'Amelia Rose',appointment_request:true,appointment_id:'R1',callback_state:'confirmed'},answers:[],messages:[],activity:[],booking:{id:'R1',start:future,end:future,timezone:'Europe/London',status:'Scheduled',reservation:'reserved',provider:'internal',kind:'appointment',name:'Amelia Rose',movedFrom:''}};
 const leadGlobals={...components,ArrowLeft:'ArrowLeft',BadgeCheck:'BadgeCheck',StickyNote:'StickyNote',LeadAnswers:'LeadAnswers',Select:'Select',SelectContent:'SelectContent',SelectItem:'SelectItem',SelectTrigger:'SelectTrigger',SelectValue:'SelectValue',HandoverPanel:'HandoverPanel',useToast:()=>({toast:t=>toasts.push(t)}),base44:{functions:{invoke:async()=>{detailCalls++;return {data:structuredClone(detailData)};}}}};
 const leadView=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);
 const lp={workspace,leadId:'L1',onClose(){}};let lt=leadView.render(lp);await flush();lt=leadView.render(lp);
 const moveButton=nodes(lt).find(n=>n.type==='Button'&&words(n)==='Move booking');
 // Changed (booking move delivery audit, item 10): the lead gives its booked time with the year and "UK time" wording
 // (useRegionalFormat), not the raw zone name.
 check(nodes(lt).some(n=>n.props?.title==='Booking')&&words(lt).includes(' UK time')&&words(lt).includes(String(new Date(future).getUTCFullYear()))&&!words(lt).includes('Europe/London')&&moveButton,'a lead with a confirmed booking shows its time with Move booking');
 moveButton.props.onClick();lt=leadView.render(lp);const moveNode=nodes(lt).find(n=>n.type==='MoveBookingDialog');
 check(moveNode?.props.booking.id==='R1'&&moveNode.props.booking.start===future&&moveNode.props.booking.timezone==='Europe/London','Move booking on the lead opens the move window for the lead\'s booking');
 check(typeof moveNode.props.returnFocus==='function','the lead gives the move window a way back to Move booking for focus');
 const loads=detailCalls;await moveNode.props.onMoved({id:'R1'},'Booking moved to Monday 14 December at 14:00.');await flush();lt=leadView.render(lp);
 check(!nodes(lt).some(n=>n.type==='MoveBookingDialog')&&detailCalls>loads&&toasts[0]?.description==='Booking moved to Monday 14 December at 14:00.','after a move the lead reloads and says what happened');
 detailData.booking={...detailData.booking,status:'Cancelled',reservation:'none'};
 const cancelledLead=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);let ct=cancelledLead.render(lp);await flush();ct=cancelledLead.render(lp);
 check(!nodes(ct).some(n=>n.type==='Button'&&words(n)==='Move booking')&&words(ct).includes('A cancelled booking cannot be moved.'),'a cancelled booking on a lead offers no Move booking');
 // Booking move delivery audit: a booking marked Contacted or Needs follow-up that still holds its time can be moved,
 // and the lead never says it can be moved "once the diary has confirmed it" about a booking the diary has confirmed.
 for(const status of ['Contacted','Needs follow-up']){
  detailData.booking={...detailData.booking,status,reservation:'reserved'};
  const view=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);let vt=view.render(lp);await flush();vt=view.render(lp);
  check(nodes(vt).some(n=>n.type==='Button'&&words(n)==='Move booking')&&!words(vt).includes('once the diary has confirmed it'),'a '+status+' booking on a lead offers Move booking');
  // Detent staff (staff) see the booking but no Move booking, as the server refuses them.
  const staffView=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);let st=staffView.render({...lp,staff:true});await flush();st=staffView.render({...lp,staff:true});
  check(!nodes(st).some(n=>n.type==='Button'&&words(n)==='Move booking')&&words(st).includes(' UK time'),'Detent staff do not see Move booking on a lead');
 }
 // The booked time follows the workspace's 12 or 24 hour choice.
 detailData.booking={...detailData.booking,start:'2030-01-08T14:00:00.000Z',status:'Scheduled',movedFrom:'2030-01-07T11:00:00.000Z'};
 const twelve=mount('src/components/leads/LeadDetail.jsx','LeadDetail',{...leadGlobals,useRegionalFormat:()=>({formatDate,formatDateTime,formatZonedDateTime,formatBookingTime:(value,zone)=>formatBookingTime(value,zone,{time_format:'12'})})});
 let tw=twelve.render(lp);await flush();tw=twelve.render(lp);
 // Browser QA item 6: "Moved from" on its own line, as on Calendar and the callback lead.
 check(words(tw).includes('Moved from Monday, 7 January 2030, 11:00 am UK time')&&!/moved from/.test(words(tw)),'the lead says "Moved from" like Calendar');
 check(words(tw).includes('Tuesday, 8 January 2030, 2:00 pm UK time'),'the lead\'s booked time uses the workspace\'s 12-hour clock with the year and UK time');
 check(formatBookingTime('2030-01-08T14:00:00.000Z','Europe/London',{})==='Tuesday, 8 January 2030, 14:00 UK time'&&formatBookingTime('2030-01-08T14:00:00.000Z','America/New_York',{}).endsWith('09:00 America/New York time'),'booked times name their zone in words');}
// The same for a callback lead (a booking the visitor made in the chat): Move booking opens the move window.
{const future=new Date(Date.now()+4*86400000).toISOString();
 const request={id:'CR1',name:'Jo Visitor',email:'jo@example.invalid',phone:'+447700900333',status:'Scheduled',reservation_state:'reserved',start:future,end:future,timezone:'Europe/London',appointment_kind:'appointment',answers:{},moved_at:'2026-12-09T09:00:00.000Z',previous_start:'2030-01-07T11:00:00.000Z'};
 const crm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',{...components,HandoverPanel:'HandoverPanel',base44:{functions:{invoke:async()=>({data:{request,history:[],messages:[],activity:[]}})}}});
 const cp={workspace,embedded:true,requestId:'CR1',onClose(){}};let crmTree=crm.render(cp);await flush();crmTree=crm.render(cp);
 const crmMove=nodes(crmTree).find(n=>n.type==='Button'&&words(n)==='Move booking');
 check(typeof crmMove?.props.ref==='object'&&crmMove&&words(crmTree).includes('Moved from 7 Jan 2030'),'a callback lead with a confirmed future booking offers Move booking and says where it was moved from');
 crmMove.props.onClick();crmTree=crm.render(cp);
 check(nodes(crmTree).find(n=>n.type==='MoveBookingDialog')?.props.booking.id==='CR1','Move booking on a callback lead opens the move window for that booking');
 // Booking move delivery audit: Detent staff do not see Move booking; a Contacted booking still holding its time can be moved.
 const staffCrm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',{...components,HandoverPanel:'HandoverPanel',base44:{functions:{invoke:async()=>({data:{request,history:[],messages:[],activity:[]}})}}});
 let sc=staffCrm.render({...cp,staff:true});await flush();sc=staffCrm.render({...cp,staff:true});
 check(!nodes(sc).some(n=>n.type==='Button'&&words(n)==='Move booking'),'Detent staff do not see Move booking on a callback lead');
 const contacted={...request,status:'Contacted'};
 const contactedCrm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',{...components,HandoverPanel:'HandoverPanel',base44:{functions:{invoke:async()=>({data:{request:contacted,history:[],messages:[],activity:[]}})}}});
 let cc=contactedCrm.render(cp);await flush();cc=contactedCrm.render(cp);
 check(nodes(cc).some(n=>n.type==='Button'&&words(n)==='Move booking'),'a Contacted callback lead still holding its time offers Move booking');}
// Build six, the Move booking switch: while the business has switched moving bookings off, a lead and a callback lead
// with a booking that could otherwise move offer no Move booking (not even a disabled one) and say why.
{const OFF='Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under Moving bookings.';
 const future=new Date(Date.now()+5*86400000).toISOString(),offWorkspace={...workspace,booking_move_enabled:false};
 const detailData={lead:{id:'L1',name:'Amelia Rose',appointment_request:true,appointment_id:'R1',callback_state:'confirmed'},answers:[],messages:[],activity:[],booking:{id:'R1',start:future,end:future,timezone:'Europe/London',status:'Scheduled',reservation:'reserved',provider:'internal',kind:'appointment',name:'Amelia Rose',movedFrom:''}};
 const leadGlobals={...components,ArrowLeft:'ArrowLeft',BadgeCheck:'BadgeCheck',StickyNote:'StickyNote',LeadAnswers:'LeadAnswers',Select:'Select',SelectContent:'SelectContent',SelectItem:'SelectItem',SelectTrigger:'SelectTrigger',SelectValue:'SelectValue',HandoverPanel:'HandoverPanel',useToast:()=>({toast(){}}),base44:{functions:{invoke:async()=>({data:structuredClone(detailData)})}}};
 const moveShown=tree=>nodes(tree).some(n=>n.type==='Button'&&/Move booking/.test(words(n)));
 const offLead=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);const op={workspace:offWorkspace,leadId:'L1',onClose(){}};let ol=offLead.render(op);await flush();ol=offLead.render(op);
 check(!moveShown(ol)&&words(ol).includes(OFF),'switched off: a lead with a movable booking offers no Move booking and says why');
 const onLead=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);const np={workspace:{...workspace,booking_move_enabled:true},leadId:'L1',onClose(){}};let nl=onLead.render(np);await flush();nl=onLead.render(np);
 check(moveShown(nl)&&!words(nl).includes(OFF),'switched on: the lead offers Move booking');
 detailData.booking={...detailData.booking,status:'Cancelled',reservation:'none'};
 const offCancelled=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);let oc=offCancelled.render(op);await flush();oc=offCancelled.render(op);
 check(words(oc).includes('A cancelled booking cannot be moved.')&&!words(oc).includes(OFF),'switched off: a booking that could not move anyway keeps its own reason');
 const request={id:'CR1',name:'Jo Visitor',email:'jo@example.invalid',phone:'+447700900333',status:'Scheduled',reservation_state:'reserved',start:future,end:future,timezone:'Europe/London',appointment_kind:'appointment',answers:{}};
 const crmGlobals={...components,HandoverPanel:'HandoverPanel',base44:{functions:{invoke:async()=>({data:{request,history:[],messages:[],activity:[]}})}}};
 const offCrm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',crmGlobals);const ocp={workspace:offWorkspace,embedded:true,requestId:'CR1',onClose(){}};let ot=offCrm.render(ocp);await flush();ot=offCrm.render(ocp);
 check(!moveShown(ot)&&words(ot).includes(OFF),'switched off: a callback lead with a movable booking offers no Move booking and says why');
 const staffCrm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',crmGlobals);let sc=staffCrm.render({...ocp,staff:true});await flush();sc=staffCrm.render({...ocp,staff:true});
 check(!moveShown(sc)&&!words(sc).includes(OFF),'Detent staff still see neither Move booking nor the customer note on a callback lead');
 const consoleSource=fs.readFileSync('src/components/WorkspaceConsole.jsx','utf8');
 check(consoleSource.includes('<BookingMoveSwitch workspace={ws} enabled={ws.booking_move_enabled!==false} changed={ws.booking_move_changed||null} readOnly/>')&&consoleSource.includes('<CalendarPanel workspace={ws} staff={adminMode||staff} onWorkspaceChange={update}/>'),'the staff controls card shows the switch read-only, and a change on Calendar updates the console\'s workspace for Leads');}
// 15/12/2026 QA, item 2: "Moving bookings" in that reason is a link to the switch, for an owner or admin only.
{const OFF='Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under Moving bookings.';
 const future=new Date(Date.now()+5*86400000).toISOString();
 const detailData={lead:{id:'L1',name:'Amelia Rose',appointment_request:true,appointment_id:'R1',callback_state:'confirmed'},answers:[],messages:[],activity:[],booking:{id:'R1',start:future,end:future,timezone:'Europe/London',status:'Scheduled',reservation:'reserved',provider:'internal',kind:'appointment',name:'Amelia Rose',movedFrom:''}};
 const leadGlobals={...components,ArrowLeft:'ArrowLeft',BadgeCheck:'BadgeCheck',StickyNote:'StickyNote',LeadAnswers:'LeadAnswers',Select:'Select',SelectContent:'SelectContent',SelectItem:'SelectItem',SelectTrigger:'SelectTrigger',SelectValue:'SelectValue',HandoverPanel:'HandoverPanel',useToast:()=>({toast(){}}),base44:{functions:{invoke:async()=>({data:structuredClone(detailData)})}}};
 const link=tree=>nodes(tree).find(n=>n.type==='MoveSwitchLink');
 const offLead=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);const op={workspace:{...workspace,booking_move_enabled:false},leadId:'L1',onClose(){}};let ol=offLead.render(op);await flush();ol=offLead.render(op);
 check(link(ol)?.props.canChange===true&&!link(ol).props.onCalendar&&words(link(ol))==='Moving bookings'&&words(ol).includes(OFF),'an owner or admin sees "Moving bookings" in the reason on a lead as a link to the switch');
 // Auditor N1: a lead opened while the switch was on still offers Move booking after it goes off elsewhere. The move
 // window's refusal hides Move booking on the lead at once and updates the console's workspace.
 const changes=[];const onLead=mount('src/components/leads/LeadDetail.jsx','LeadDetail',leadGlobals);const np={workspace:{...workspace,booking_move_enabled:true},leadId:'L1',onClose(){},onWorkspaceChange:next=>changes.push(next)};let nl=onLead.render(np);await flush();nl=onLead.render(np);
 nodes(nl).find(n=>n.type==='Button'&&words(n)==='Move booking').props.onClick();nl=onLead.render(np);
 nodes(nl).find(n=>n.type==='MoveBookingDialog').props.onSwitchedOff();nl=onLead.render(np);
 check(!nodes(nl).some(n=>n.type==='Button'&&words(n)==='Move booking')&&words(nl).includes(OFF)&&nodes(nl).some(n=>n.type==='MoveBookingDialog')&&changes.at(-1)?.booking_move_enabled===false,'N1: the refusal hides Move booking on the lead at once, keeps the window open with the reason, and updates the console');
 const request={id:'CR1',name:'Jo Visitor',email:'jo@example.invalid',phone:'+447700900333',status:'Scheduled',reservation_state:'reserved',start:future,end:future,timezone:'Europe/London',appointment_kind:'appointment',answers:{}};
 const crmGlobals={...components,HandoverPanel:'HandoverPanel',base44:{functions:{invoke:async()=>({data:{request,history:[],messages:[],activity:[]}})}}};
 const offCrm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',crmGlobals);const ocp={workspace:{...workspace,booking_move_enabled:false},embedded:true,requestId:'CR1',onClose(){}};let ot=offCrm.render(ocp);await flush();ot=offCrm.render(ocp);
 check(link(ot)?.props.canChange===true&&words(ot).includes(OFF),'a callback lead links "Moving bookings" to the switch too');
 const crmChanges=[];const onCrm=mount('src/components/leads/CallbackCrm.jsx','WorkspaceCallbackCrm',crmGlobals);const cp={workspace:{...workspace,booking_move_enabled:true},embedded:true,requestId:'CR1',onClose(){},onWorkspaceChange:next=>crmChanges.push(next)};let ct=onCrm.render(cp);await flush();ct=onCrm.render(cp);
 nodes(ct).find(n=>n.type==='Button'&&words(n)==='Move booking').props.onClick();ct=onCrm.render(cp);nodes(ct).find(n=>n.type==='MoveBookingDialog').props.onSwitchedOff();ct=onCrm.render(cp);
 check(!nodes(ct).some(n=>n.type==='Button'&&words(n)==='Move booking')&&words(ct).includes(OFF)&&crmChanges.at(-1)?.booking_move_enabled===false,'N1: on a callback lead too, the refusal hides Move booking at once and updates the console');
 // The link itself: plain text for anyone who cannot change the switch; on Calendar a same-page link that hands over
 // to the page (onGo); from Leads a link to Calendar that keeps the workspace and lands on the card's anchor.
 const linkView=uiMount.mount('src/components/calendar/MoveSwitchLink.jsx','MoveSwitchLink',{Link:'Link',URLSearchParams,window:{location:{pathname:'/portal',search:'?workspace=w1&section=leads&lead=lead:L1'}},document:undefined});
 const plain=linkView.render({canChange:false,children:'Moving bookings'});
 check(!uiMount.nodes(plain).some(n=>n.type==='Link'||n.type==='a')&&uiMount.words(plain)==='Moving bookings','team members and staff see "Moving bookings" as plain text');
 const toLeads=linkView.render({canChange:true,children:'Moving bookings'});const to=uiMount.nodes(toLeads).find(n=>n.type==='Link')?.props.to;
 check(to?.pathname==='/portal'&&to.search==='?workspace=w1&section=calendar'&&to.hash==='#calendar-moving-bookings','from Leads the link opens Calendar for the same workspace at the Moving bookings card');
 let went=0,prevented=0;const same=linkView.render({canChange:true,onCalendar:true,onGo:()=>went++,children:'Moving bookings'});const anchor=uiMount.nodes(same).find(n=>n.type==='a');
 anchor.props.onClick({preventDefault:()=>prevented++});
 check(anchor.props.href==='#calendar-moving-bookings'&&went===1&&prevented===1,'on Calendar the link stays on the page and hands over to it to scroll to the switch and focus it');
 // The move window opened from a page that still offered Move booking: its first request is refused, so it opens
 // straight onto the reason, with no day, no times and no Move button, and tells the page once.
 let told=0;const offWindow=uiMount.mount('src/components/calendar/MoveBookingDialog.jsx','MoveBookingDialog',{...components,base44:{functions:{invoke:async()=>{throw Object.assign(new Error('Request failed'),{status:403,response:{status:403,data:{error:OFF}}});}}}});
 const wp={workspace,booking:{id:'R1',start:future,timezone:'Europe/London',name:'Amelia Rose'},onClose(){},onMoved(){},onSwitchedOff:()=>told++};
 let wt=offWindow.render(wp);await flush();wt=offWindow.render(wp);await flush();wt=offWindow.render(wp);
 const all=uiMount.nodes(wt);
 check(all.some(n=>n.props?.role==='alert'&&uiMount.words(n)===OFF)&&!all.some(n=>n.type==='input')&&!all.some(n=>n.type==='Button'&&/^Move/.test(uiMount.words(n)))&&!uiMount.words(wt).includes('Checking')&&all.some(n=>n.type==='Button'&&uiMount.words(n)==='Keep current time')&&told===1,'N1: the move window opens straight onto the switched-off reason, with nothing to choose, and tells the page once');}
// 15/12/2026 QA, item 4: a native date field shows US order (12/17/2026) when the browser is set to English (United
// States). Every date and datetime field in the consoles shows its value in words in UK form beside it.
{check(dateWords('2026-12-17')==='Thursday 17 December 2026'&&dateWords('2026-12-17',{short:true})==='Thu 17 Dec 2026'&&dateWords('2027-01-01')==='Friday 1 January 2027','a date is worded in UK form: weekday, day, month, year');
 check(dateTimeWords('2026-12-17T14:30','Europe/London')==='Thu 17 Dec 2026, 14:30 UK time'&&dateTimeWords('2026-12-17T09:05','America/New_York')==='Thu 17 Dec 2026, 09:05 America/New York time'&&dateTimeWords('2026-12-17T14:30')==='Thu 17 Dec 2026, 14:30','a date and time is worded with the 24-hour time and the zone the form states');
 check(dateTimeWords('2026-03-29T01:30','Europe/London')==='Sun 29 Mar 2026, 01:30 UK time'&&dateWords('2026-10-25')==='Sunday 25 October 2026','the wall-clock value is worded as it stands, never converted, including on the days the clocks change');
 check(dateWords('')===''&&dateWords('2026-02-30')===''&&dateWords('17/12/2026')===''&&dateTimeWords('2026-12-17')===''&&dateTimeWords('2026-12-17T25:00')==='','an empty, impossible or incomplete value shows no words');
 const wordsView=uiMount.mount('src/components/ui/date-words.jsx','DateWords',{dateWords,dateTimeWords,useId:()=>':d1:',cloneElement:(element,props)=>({...element,props:{...element.props,...props}})});
 const field=(props)=>({type:'input',props,children:[]});
 const shown=tree=>uiMount.nodes(tree).find(n=>n.props?.['data-date-words']!==undefined);
 let dw=wordsView.render({children:field({type:'date',value:'2026-12-17','aria-label':'From date'})});
 const wrapped=uiMount.nodes(dw).find(n=>n.type==='input');
 check(uiMount.words(shown(dw))==='Thursday 17 December 2026'&&wrapped.props['aria-describedby']===':d1:'&&shown(dw).props.id===':d1:'&&wrapped.props['aria-label']==='From date','the field keeps its name and is described by its date in words');
 dw=wordsView.render({zone:'Europe/London',children:field({type:'datetime-local',value:'2026-12-17T14:30','aria-describedby':'hint'})});
 check(uiMount.words(shown(dw))==='Thu 17 Dec 2026, 14:30 UK time'&&uiMount.nodes(dw).find(n=>n.type==='input').props['aria-describedby']==='hint :d1:','a date and time field shows the time in the business\'s zone and keeps its own description');
 dw=wordsView.render({inline:true,children:field({type:'date',value:''})});
 check(uiMount.words(shown(dw))===''&&/inline-flex/.test(dw.props.className),'an empty field shows no words, and an inline field stays in its line');
 // Every native date and datetime field in the customer and staff consoles is wrapped (the visitor chat is not a console).
 const consoleFiles=[];const walk=dir=>{for(const entry of fs.readdirSync(dir,{withFileTypes:true})){const file=dir+'/'+entry.name;if(entry.isDirectory()){if(file!=='src/components/widget')walk(file);}else if(file.endsWith('.jsx'))consoleFiles.push(file);}};walk('src');
 const bare=consoleFiles.flatMap(file=>{const source=fs.readFileSync(file,'utf8');return [...source.matchAll(/<(?:input|Input)\b[^>]*?type="(?:date|datetime-local)"/g)].filter(m=>!source.slice(0,m.index).endsWith('>')||!/<DateWords[^>]*>$/.test(source.slice(Math.max(0,m.index-60),m.index))).map(()=>file);});
 check(bare.length===0&&consoleFiles.filter(file=>/type="(?:date|datetime-local)"/.test(fs.readFileSync(file,'utf8'))).length>=14,'every native date and datetime field in the consoles shows its value in words',bare.join(', '));
 check(fs.readFileSync('src/components/calendar/CalendarPanel.jsx','utf8').includes('<DateWords zone={form.timezone}><input required type="datetime-local"'),'Add booking words its date and time in the zone the booking is made in');}
const mic=mount('src/components/agent/VoiceNoteButton.jsx','VoiceNoteButton',{...components,Mic:'Mic',Square:'Square',X:'X',document:{addEventListener(){},removeEventListener(){}},createVoiceCapture(){}});tree=mic.render({workspaceId:workspace.id,onText(){}});check(nodes(tree).some(n=>n.type==='Mic')&&nodes(tree).some(n=>n.props['aria-label']==='Record voice note')&&!words(tree).includes('Voice note'),'dictation uses an accessible microphone icon');

const release=mount('src/components/ReleaseVersion.jsx','ReleaseVersion',{fetch:async()=>({ok:true,json:async()=>({version:'2026.11.18v0.3'})})});tree=release.render();await flush();tree=release.render();check(words(tree).includes('2026.11.18v0.3'),'the sidebar shows the published release version');
// Several knowledge files at once: uploaded one by one with progress; spreadsheets, CSV and zip files go to the
// server; a refused file (example conversations) is reported without stopping the others.
// How appointment requests are handled: the customer's choice, with a plain explanation of each option. The diary option
// is unavailable, with the reason, until a diary is published; choosing calls the server, which does the test read.
{const {mount:mountUi,nodes:all,words:text,flush:settle}=uiMount;const calls=[];let reply={chosen:'',effective:'enquiry',provider:'',diary:'',changed_at:'',changed_by:'',unavailable:null,diaryReason:'Connect your Outlook diary in the calendar settings below and publish them first.'};
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='setHandling'){reply={...reply,chosen:body.value,effective:body.value,changed_at:'2026-12-07T21:05:00Z',changed_by:'owner@example.invalid'};}return {data:{handling:reply}};};
 const view=mountUi('src/components/calendar/AppointmentHandling.jsx','AppointmentHandling',{base44:{functions:{invoke}}});const props={workspace:{id:'w1'}};
 view.render(props);await settle();let tree=view.render(props);
 const radio=value=>all(tree).find(n=>n.type==='input'&&n.props.value===value);
 check(calls[0]?.name==='manageCallbacks'&&calls[0].body.action==='handling','the choice is read from the server');
 check(text(tree).includes('Book into our Outlook diary')&&text(tree).includes('Enquiry form only')&&text(tree).includes('No times are ever offered'),'both options are shown with a plain explanation');
 check(radio('diary').props.disabled===true&&text(tree).includes('Not available yet: Connect your Outlook diary'),'the diary option explains why it is unavailable');
 reply={...reply,provider:'outlook',diary:'Outlook',diaryReason:''};const ready=mountUi('src/components/calendar/AppointmentHandling.jsx','AppointmentHandling',{base44:{functions:{invoke}}});
 ready.render(props);await settle();tree=ready.render(props);check(radio('diary').props.disabled===false,'a connected diary can be chosen');
 await radio('diary').props.onChange();await settle();tree=ready.render(props);
 check(calls.at(-1).body.action==='setHandling'&&calls.at(-1).body.value==='diary','choosing the diary asks the server, which reads the diary first');
 check(text(tree).includes('Last changed 07/12/2026 21:05 by owner@example.invalid'),'who changed it and when, as DD/MM/YYYY');
 reply={...reply,unavailable:{at:'2026-12-07T22:00:00Z',message:'Your Microsoft 365 Outlook diary needs reconnecting.'},effective:'enquiry'};const fallen=mountUi('src/components/calendar/AppointmentHandling.jsx','AppointmentHandling',{base44:{functions:{invoke}}});
 fallen.render(props);await settle();tree=fallen.render(props);check(all(tree).some(n=>n.props?.role==='alert'&&/needed reconnecting since 07\/12\/2026 22:00, so visitors are getting the enquiry form/.test(text(n))),'a diary that needs reconnecting is shown with when it started, and that visitors get the enquiry form');
 const staffView=mountUi('src/components/calendar/AppointmentHandling.jsx','AppointmentHandling',{base44:{functions:{invoke}}});
 staffView.render({...props,readOnly:true});await settle();tree=staffView.render({...props,readOnly:true});
 check(['diary','enquiry'].every(v=>radio(v).props.disabled===true),'the Detent staff console shows the choice read-only');
 check(!/\u2014/.test(fs.readFileSync('src/components/calendar/AppointmentHandling.jsx','utf8')),'no em dashes in the wording');
}
{const uploads=[];let pending=null,saved=0;
 const multi=mount('src/components/knowledge/AddKnowledgeDialog.jsx','AddKnowledgeDialog',{...components,FormData,useToast:()=>({toast(){}}),base44:{functions:{invoke:async(name,body)=>{
  uploads.push({name,file:body instanceof FormData?body.get('file').name:body.fileName,title:body instanceof FormData?body.get('title'):body.title});
  if(pending)await pending;
  if(body instanceof FormData&&body.get('file').name==='Chat.xlsx')throw Object.assign(Error('refused'),{response:{data:{error:'This looks like example conversations. Upload it on the Conversation Web page, with Upload example conversations, so it shapes how the assistant talks instead of being treated as facts.'}}});
  if(body instanceof FormData&&body.get('file').name==='Shop.zip')return {data:{sources:[{id:'a'},{id:'b'}],refused:[],skipped:[{file:'inner.zip',reason:'Zip files inside a zip are not opened.'}]}};
  return {data:{source:{id:'x'},sources:[{id:'x'}]}};
 }}}});
 const mp={workspace:{id:'tenant-a'},sources:[],open:true,onOpenChange(){},onSaved(){saved++;}};
 let view=multi.render(mp);nodes(view).find(n=>n.type==='Tabs').props.onValueChange('file');view=multi.render(mp);
 const input=nodes(view).find(n=>n.props.id==='source-file');
 check(input.props.multiple===true&&['.xlsx','.csv','.zip','.pdf','.docx'].every(ext=>input.props.accept.split(',').includes(ext)),'the file picker accepts several files, including spreadsheets, CSV and zip files');
 check(words(view).includes('the Conversation Web page, under Upload example conversations'),'the help text says where example conversations belong');
 const files=[new File(['a'],'Prices.csv'),new File(['b'],'Chat.xlsx'),new File(['c'],'Shop.zip'),new File(['Opening hours are Tuesday to Saturday.'],'Notes.txt')];
 input.props.onChange({target:{files}});view=multi.render(mp);
 check(words(view).includes('Import 4 files for review')&&nodes(view).find(n=>n.props.id==='source-file-title').props.disabled===true,'with several files each keeps its own name');
 let release;pending=new Promise(resolve=>{release=resolve;});
 const done=nodes(view).find(n=>n.type==='form'&&nodes(n).some(i=>i.props.id==='source-file')).props.onSubmit({preventDefault(){}});
 await flush();view=multi.render(mp);
 check(words(view).includes('Uploading 1 of 4: Prices.csv')&&uploads.length===1,'files are uploaded one at a time with progress');
 pending=null;release();await done;view=multi.render(mp);
 check(uploads.map(u=>u.name+':'+u.file).join()==='ingestDocument:Prices.csv,ingestDocument:Chat.xlsx,ingestDocument:Shop.zip,ingestText:Notes.txt','CSV, spreadsheet and zip files are read on the server, plain text in the browser');
 check(uploads.every(u=>u.title===u.file),'each file is titled with its own name');
 const results=nodes(view).find(n=>n.props['aria-label']==='Upload results');
 check(results&&words(results).includes('Chat.xlsx: This looks like example conversations')&&words(results).includes('inner.zip: Zip files inside a zip are not opened.'),'refused and skipped files are listed while the dialog stays open');
 check(saved===1,'the knowledge list refreshes for the files that were added');}

// Learning suggestions: wording can be changed before adopting, and adopted guidance can be edited later.
{const learningCalls=[];
 const learningState={insights:[{id:'i1',status:'suggested',title:'Ask about dates',guidance:'Ask for the wedding date early.',knowledge_titles:['Alterations guide']}],guidance:[{id:'g1',status:'adopted',origin:'client_learning',title:'Old',guidance:'Old wording.'},{id:'g2',status:'adopted',origin:'sector_learning',title:'Shared',guidance:'Shared wording.'}],sectorInsights:[],participation:false};
 const learningPanel=mount('src/components/conversations/LearningPanel.jsx','LearningPanel',{...components,SectorInsights:'SectorInsights',base44:{functions:{invoke:async(name,body)=>{learningCalls.push(body);return {data:body.action==='list'?learningState:{ok:true}};}}}});
 const lp={workspace:{id:'tenant-a'}};
 let view=learningPanel.render(lp);await flush();view=learningPanel.render(lp);
 check(nodes(view).find(n=>n.props['aria-label']==='Suggestion guidance').props.value==='Ask for the wedding date early.','each suggestion shows its guidance in an editable box');
 check(words(view).includes('Points your assistant to: Alterations guide'),'a suggestion shows the approved knowledge it points to');
 nodes(view).find(n=>n.props['aria-label']==='Suggestion title').props.onChange({target:{value:'Wedding date first'}});
 nodes(view).find(n=>n.props['aria-label']==='Suggestion guidance').props.onChange({target:{value:'Ask for the wedding date before suggesting gowns.'}});
 view=learningPanel.render(lp);
 await nodes(view).find(n=>n.type==='Button'&&words(n)==='Adopt').props.onClick();
 const adoptCall=learningCalls.find(c=>c.action==='adopt');
 check(adoptCall.insightId==='i1'&&adoptCall.title==='Wedding date first'&&adoptCall.guidance==='Ask for the wedding date before suggesting gowns.','Adopt sends the edited wording');
 view=learningPanel.render(lp);
 const edits=nodes(view).filter(n=>n.type==='Button'&&words(n).endsWith('Edit'));
 check(edits.length===1,'only the business’s own adopted guidance can be edited');
 edits[0].props.onClick();view=learningPanel.render(lp);
 nodes(view).find(n=>n.props['aria-label']==='Guidance wording').props.onChange({target:{value:'New wording for the assistant.'}});view=learningPanel.render(lp);
 await nodes(view).find(n=>n.type==='Button'&&words(n)==='Save').props.onClick();view=learningPanel.render(lp);
 const editCall=learningCalls.find(c=>c.action==='edit_guidance');
 check(editCall.guidanceId==='g1'&&editCall.guidance==='New wording for the assistant.'&&editCall.title==='Old','Save sends the edited adopted guidance');
 check(!nodes(view).some(n=>n.props['aria-label']==='Guidance wording'),'the editor closes after saving');}
// v0.7 guide: plain wording for shop staff. List rows say how often a record was used in answers (not "hits"), and
// a saved request shows its consent time in UK format, with no raw conversation ID or ISO timestamp.
{
 const hitsLine=uiMount.mount('src/components/portal/ListParts.jsx','HitsLine',{});
 check(uiMount.words(hitsLine.render({count:1}))==='Used in 1 answer this month'&&uiMount.words(hitsLine.render({count:3}))==='Used in 3 answers this month','list rows say Used in N answers this month');
 const requests=mount('src/components/conversations/LeadRequests.jsx','WorkspaceRequests',{base44:{functions:{invoke:async()=>({data:{items:[
  {id:'r1',name:'Emily Carter',email:'emily@example.com',phone:'',details:'Saturday appointment',request_type:'booking',status:'new',conversation_id:'5fb0185214a5fa542a3f01f6',consent_at:'2026-07-01T09:05:00.000Z',delivery_status:'Appointment request saved for the team.'},
  {id:'r2',name:'Priya Shah',email:'priya@example.com',phone:'',details:'Alterations',request_type:'callback',status:'new'}]}})}}});
 const ws={id:'w',display_timezone:'Europe/London'};requests.render({workspace:ws});await flush();await flush();const text=words(requests.render({workspace:ws}));
 check(text.includes('Emily Carter · Booking request')&&text.includes('Priya Shah · Callback request')&&text.includes('Consent given 01/07/2026, 10:05 · Appointment request saved for the team.'),'saved requests name callbacks and show consent in UK time with the delivery note');
 check(!text.includes('5fb0185214a5fa542a3f01f6')&&!text.includes('2026-07-01T')&&!text.includes('synced CRM'),'saved requests show no raw IDs, ISO dates or CRM jargon');
}

// Instant replies: the common questions, what the assistant says, and the business's control over each.
{const instantCalls=[];let live=true;
 const items=[
  {question:'What are your opening hours?',status:'automatic',kept:true,kept_answer:'We are open Tuesday to Saturday.',business_answer:'',confirmed_answer:'',needs_check:[]},
  {question:'How much does it cost?',status:'edited',kept:false,kept_answer:'',business_answer:'Gowns start at £1,450.',confirmed_answer:'',needs_check:['£1450'],aliases:['What are your prices?','How much is a gown?'],updated_at:'2026-12-10T09:00:00.000Z'},
  {question:'Where are you based?',status:'removed',kept:false,kept_answer:'',business_answer:'',confirmed_answer:'',needs_check:[]},
 ];
 const instant=mount('src/components/InstantRepliesPanel.jsx','InstantRepliesPanel',{...components,base44:{functions:{invoke:async(name,body)=>{instantCalls.push({name,body});
  if(body.action==='list')return {data:{items,live,message:live?'':'Instant replies are prepared once your assistant is live on your website.'}};
  if(body.action==='refresh')return {data:{ok:true,message:'Your assistant is preparing its instant replies again.'}};
  return {data:{ok:true,items}};
 }}}});
 const ip={workspace:{id:'tenant-a'}};
 let view=instant.render(ip);await flush();view=instant.render(ip);
 const list=nodes(view).find(n=>n.props['aria-label']==='Instant replies');
 check(words(list).includes('What are your opening hours?')&&words(list).includes('We are open Tuesday to Saturday.')&&words(list).includes('Automatic · live'),'each question shows its current reply and status');
 check(words(list).includes('Reviewed')&&words(list).includes('Disabled'),'edited and removed questions are labelled');
 check(words(list).includes('is no longer in your approved knowledge'),'a reply whose figure has left approved knowledge is flagged');
 const row=q=>nodes(view).find(n=>n.type==='li'&&words(n).startsWith(q));
 nodes(row('What are your opening hours?')).find(n=>n.type==='Button'&&words(n).endsWith('Review')).props.onClick();view=instant.render(ip);
 check(words(row('What are your opening hours?')).includes('Prepared by your assistant from your approved knowledge'),'Review shows the full reply and where it comes from');
 await nodes(row('What are your opening hours?')).find(n=>n.type==='Button'&&words(n)==='Mark as reviewed').props.onClick();
 check(instantCalls.at(-1).body.action==='confirm'&&instantCalls.at(-1).body.question==='What are your opening hours?','Mark as reviewed marks the question as confirmed');
 view=instant.render(ip);
 nodes(row('What are your opening hours?')).find(n=>n.type==='Button'&&words(n).endsWith('Edit')).props.onClick();view=instant.render(ip);
 const editor=nodes(view).find(n=>n.props['aria-label']==='Your reply to What are your opening hours?');
 check(editor.props.value==='We are open Tuesday to Saturday.','Edit starts from the current reply');
 editor.props.onChange({target:{value:'Open Tuesday to Saturday, ten until five.'}});view=instant.render(ip);
 await nodes(view).find(n=>n.type==='Button'&&words(n)==='Save').props.onClick();
 check(instantCalls.at(-1).body.action==='edit'&&instantCalls.at(-1).body.answer==='Open Tuesday to Saturday, ten until five.','Save sends the business’s own reply');
// 6.1.1 (product owner, 16/12/2026): Edit shows every field Add instant reply has, filled in with the reply as it is now,
// and Save sends all of them with the version the page showed.
 view=instant.render(ip);
 nodes(row('How much does it cost?')).find(n=>n.type==='Button'&&words(n).endsWith('Edit')).props.onClick();view=instant.render(ip);
 const editRegion=nodes(view).find(n=>n.props['aria-label']==='Edit instant reply How much does it cost?');
 const fieldOf=label=>nodes(editRegion).find(n=>n.props['aria-label']===label);
 check(words(editRegion).includes('Question')&&words(editRegion).includes('Answer')&&words(editRegion).includes('Other ways visitors ask this (optional, one per line)'),'Edit shows the question, the answer and the other ways visitors ask it, as Add does');
 check(fieldOf('Question for How much does it cost?').type==='Input'&&fieldOf('Question for How much does it cost?').props.value==='How much does it cost?','Edit fills in the current question');
 check(fieldOf('Your reply to How much does it cost?').props.value==='Gowns start at £1,450.','Edit fills in the current answer');
 check(fieldOf('Other ways visitors ask How much does it cost?').props.value==='What are your prices?\nHow much is a gown?','Edit fills in the other wordings, one per line');
 check(words(editRegion).includes('used exactly as you write it'),'Edit says the business\u2019s own answer is used as written (6.1.1 decision)');
 fieldOf('Question for How much does it cost?').props.onChange({target:{value:'How much is a wedding dress?'}});view=instant.render(ip);
 nodes(view).find(n=>n.props['aria-label']==='Other ways visitors ask How much does it cost?').props.onChange({target:{value:'What are your prices?\n\n  How much are your gowns?  '}});view=instant.render(ip);
 await nodes(nodes(view).find(n=>n.props['aria-label']==='Edit instant reply How much does it cost?')).find(n=>n.type==='Button'&&words(n)==='Save').props.onClick();
 {const sent=instantCalls.at(-1).body;
  check(sent.action==='edit'&&sent.question==='How much does it cost?'&&sent.newQuestion==='How much is a wedding dress?'&&sent.answer==='Gowns start at £1,450.'&&JSON.stringify(sent.aliases)==='["What are your prices?","How much are your gowns?"]','Save sends the new question, the answer and the other wordings for the same reply');
  check(sent.expectedUpdatedAt==='2026-12-10T09:00:00.000Z','Save still sends the version the page showed, so a colleague’s edit is never overwritten');}
 view=instant.render(ip);
 check(words(view).includes('Your reply is saved under the new question.')&&!nodes(view).some(n=>n.props['aria-label']==='Edit instant reply How much does it cost?'),'a saved change closes Edit and says the reply is under the new question');
 nodes(row('How much does it cost?')).find(n=>n.type==='Button'&&words(n).endsWith('Edit')).props.onClick();view=instant.render(ip);
 {const region=nodes(view).find(n=>n.props['aria-label']==='Edit instant reply How much does it cost?');const q=nodes(region).find(n=>n.props['aria-label']==='Question for How much does it cost?');
  q.props.onChange({target:{value:'Hi'}});view=instant.render(ip);
  check(nodes(nodes(view).find(n=>n.props['aria-label']==='Edit instant reply How much does it cost?')).find(n=>n.type==='Button'&&words(n)==='Save').props.disabled===true,'Save waits for a question of at least three characters, as Add does');
  nodes(nodes(view).find(n=>n.props['aria-label']==='Edit instant reply How much does it cost?')).find(n=>n.type==='Button'&&words(n)==='Cancel').props.onClick();}
 view=instant.render(ip);
 await nodes(row('Where are you based?')).find(n=>n.type==='Button'&&words(n).endsWith('Restore')).props.onClick();
 check(instantCalls.at(-1).body.action==='restore','a removed question can be restored');
 view=instant.render(ip);
 await nodes(row('How much does it cost?')).find(n=>n.type==='Button'&&words(n).endsWith('Disable')).props.onClick();
 check(instantCalls.at(-1).body.action==='remove'&&instantCalls.at(-1).body.question==='How much does it cost?','Disable stops a question being answered instantly');
 view=instant.render(ip);
 await nodes(view).find(n=>n.type==='Button'&&words(n).endsWith('Regenerate replies')).props.onClick();
 check(instantCalls.some(c=>c.body.action==='refresh'),'Regenerate replies asks the server to pre-answer again');
 live=false;const offline=mount('src/components/InstantRepliesPanel.jsx','InstantRepliesPanel',{...components,base44:{functions:{invoke:async(name,body)=>({data:{items:[],live:false,message:'Instant replies are prepared once your assistant is live on your website.'}})}}});
 view=offline.render(ip);await flush();view=offline.render(ip);
 check(nodes(view).find(n=>n.type==='Button'&&words(n).endsWith('Regenerate replies')).props.disabled===true&&words(view).includes('live on your website'),'Regenerate replies waits until the assistant is live');}
// Engage 6.1.1 (v0.131): the Closing message card on Instant replies. It saves the business's own wording for this
// workspace, enforces the 400 character limit and the no web address rule before saving, and blank switches it off.
{const calls=[];let stored='';
 const card=mount('src/components/ClosingMessageCard.jsx','ClosingMessageCard',{...components,MessageSquareHeart:'MessageSquareHeart',CLOSING_EXAMPLE,CLOSING_LIMIT,closingProblem,
  base44:{functions:{invoke:async(name,body)=>{calls.push({name,body});
   if(body.action==='closing_save'){stored=String(body.text||'').trim();return {data:{ok:true,message:stored?'Closing message saved.':'Closing message switched off.',closing:{text:stored}}};}
   return {data:{closing:{text:stored},limit:400}};}}}});
 const cp={workspace:{id:'tenant-a'}};
 let view=card.render(cp);await flush();view=card.render(cp);
 const button=label=>nodes(view).find(n=>n.type==='Button'&&words(n).endsWith(label));
 const box=()=>nodes(view).find(n=>n.type==='textarea');
 check(calls[0]?.name==='manageInstantReplies'&&calls[0].body.action==='closing_get'&&calls[0].body.workspaceId==='tenant-a','the card reads this workspace\'s closing message');
 check(words(view).includes('Off. Nothing extra is said')&&button('Add a closing message'),'with none saved it is off and offers Add a closing message');
 button('Add a closing message').props.onClick();view=card.render(cp);
 check(box()?.props.maxLength===400&&button('Save closing message').props.disabled===true,'the box is limited to 400 characters and Save waits for a change');
 box().props.onChange({target:{value:'x'.repeat(401)}});view=card.render(cp);
 check(nodes(view).some(n=>n.props?.role==='alert'&&words(n)==='Keep the closing message to 400 characters or fewer.')&&button('Save closing message').props.disabled===true,'over the limit is refused before saving');
 box().props.onChange({target:{value:'Visit www.example.invalid'}});view=card.render(cp);
 check(nodes(view).some(n=>n.props?.role==='alert'&&/web address/.test(words(n)))&&button('Save closing message').props.disabled===true,'a web address is refused before saving');
 box().props.onChange({target:{value:CLOSING_EXAMPLE}});view=card.render(cp);
 // uiMount.words: this file's words() skips numbers, and the count is a number.
 check(uiMount.words(view).includes(CLOSING_EXAMPLE.length+' of 400 characters'),'the character count is shown');
 await button('Save closing message').props.onClick();view=card.render(cp);
 check(calls.at(-1).body.action==='closing_save'&&calls.at(-1).body.text===CLOSING_EXAMPLE&&calls.at(-1).body.workspaceId==='tenant-a','Save sends the wording as written for this workspace');
 check(nodes(view).some(n=>n.props?.role==='status'&&words(n)==='Closing message saved.')&&button('Switch off'),'saving confirms it, and it can be switched off');
 await button('Switch off').props.onClick();view=card.render(cp);
 check(calls.at(-1).body.action==='closing_save'&&calls.at(-1).body.text===''&&stored==='','Switch off saves it blank');
 check(words(view).includes('Off. Nothing extra is said')&&words(view).includes('Closing message switched off.')&&button('Add a closing message'),'blank switches it off and says so');}
// v0.7 guide: plain wording for shop staff. List rows say how often a record was used in answers (not "hits"), and
// a saved request shows its consent time in UK format, with no raw conversation ID or ISO timestamp.
{
 const hitsLine=uiMount.mount('src/components/portal/ListParts.jsx','HitsLine',{});
 check(uiMount.words(hitsLine.render({count:1}))==='Used in 1 answer this month'&&uiMount.words(hitsLine.render({count:3}))==='Used in 3 answers this month','list rows say Used in N answers this month');
 const requests=mount('src/components/conversations/LeadRequests.jsx','WorkspaceRequests',{base44:{functions:{invoke:async()=>({data:{items:[
  {id:'r1',name:'Emily Carter',email:'emily@example.com',phone:'',details:'Saturday appointment',request_type:'booking',status:'new',conversation_id:'5fb0185214a5fa542a3f01f6',consent_at:'2026-07-01T09:05:00.000Z',delivery_status:'Appointment request saved for the team.'},
  {id:'r2',name:'Priya Shah',email:'priya@example.com',phone:'',details:'Alterations',request_type:'callback',status:'new'}]}})}}});
 const ws={id:'w',display_timezone:'Europe/London'};requests.render({workspace:ws});await flush();await flush();const text=words(requests.render({workspace:ws}));
 check(text.includes('Emily Carter · Booking request')&&text.includes('Priya Shah · Callback request')&&text.includes('Consent given 01/07/2026, 10:05 · Appointment request saved for the team.'),'saved requests name callbacks and show consent in UK time with the delivery note');
 check(!text.includes('5fb0185214a5fa542a3f01f6')&&!text.includes('2026-07-01T')&&!text.includes('synced CRM'),'saved requests show no raw IDs, ISO dates or CRM jargon');
}
// v0.7 polish D7: calendar bookings and callback requests are listed with the form requests, and the empty state
// speaks of requests or bookings.
{
 const booked={items:[{id:'callback:b1',source:'callback',type:'Appointment',status:'Scheduled',name:'Grace Lee',email:'grace@example.invalid',phone:'',summary:'',appointmentType:'Bridal try-on',start:'2026-12-12T10:00:00.000Z',preferredTime:''},{id:'callback:c1',source:'callback',type:'Callback',status:'Pending',name:'Tom Reid',email:'tom@example.invalid',phone:'',summary:'Alterations',start:'',preferredTime:'Friday morning'},{id:'enquiry:e1',source:'enquiry',type:'Enquiry',status:'New',name:'Form only'}]};
 const withBookings=mount('src/components/conversations/LeadRequests.jsx','WorkspaceRequests',{base44:{functions:{invoke:async name=>name==='manageLeads'?{data:booked}:{data:{items:[]}}}}});
 const ws={id:'w',display_timezone:'Europe/London'};withBookings.render({workspace:ws});await flush();await flush();const bt=words(withBookings.render({workspace:ws}));
 check(bt.includes('Grace Lee · Appointment booked · Bridal try-on')&&bt.includes('12/12/2026 10:00 GMT · Scheduled')&&bt.includes('Tom Reid · Callback request')&&bt.includes('Preferred: Friday morning'),'bookings and callback requests made with the assistant are listed with their time');
 check(!bt.includes('Form only')&&!bt.includes('No requests or bookings yet'),'form requests are not listed twice, and the empty line is not shown');
 const none=mount('src/components/conversations/LeadRequests.jsx','WorkspaceRequests',{base44:{functions:{invoke:async()=>({data:{items:[]}})}}});none.render({workspace:ws});await flush();await flush();
 check(words(none.render({workspace:ws})).includes('No requests or bookings yet'),'with nothing saved the empty line covers requests and bookings');
}
// 09/12/2026 (product owner: "Conversations has no search or delete, and shows at most 50"): Load more, Search and
// Delete on the Conversations page. The server side is tests/server/conversation-search-delete.test.ts.
{
 const row=(i,extra={})=>({id:'c'+i,preview:'Question '+i,updated_date:'2026-12-08T10:00:00.000Z',message_count:2,...extra});
 const convoCalls=[];let releaseSlow=null;
 const convoInvoke=async(name,body)=>{convoCalls.push({name,body});
  if(name==='manageConversations')return {data:{deleted:true,conversationId:body.conversationId,notice:'Conversation deleted. The lead or booking made from it is still in Leads, without the transcript.'}};
  if(body.action==='messages')return {data:{items:[{id:'m1',role:'visitor',content:'Hello',created_date:'2026-12-08T10:00:00.000Z'},
   {id:'m2',role:'agent',content:'Callback request saved.',grounded:false,callback_request_id:'cb1',created_date:'2026-12-08T10:01:00.000Z'},
   {id:'m3',role:'agent',content:'I do not have that information.',grounded:false,created_date:'2026-12-08T10:02:00.000Z'}]}};
  if(body.query==='slow')return new Promise(resolve=>{releaseSlow=()=>resolve({data:{items:[],total:0,nextCursor:null,limited:true,query:'slow'}});});
  if(body.query==='aurora')return {data:{items:[row(7,{preview:'Aurora gown',matched:['Message text']})],total:1,nextCursor:null,limited:false,query:'aurora'}};
  if(body.query)return {data:{items:[],total:0,nextCursor:null,limited:false,query:body.query}};
  if(body.cursor==='next-1')return {data:{items:[row(50),row(51)],nextCursor:null}};
  return {data:{items:Array.from({length:50},(_,i)=>row(i)),nextCursor:'next-1'}};};
 const panel=mount('src/components/conversations/ConversationsPanel.jsx','ConversationsPanel',{...components,cn:(...names)=>names.filter(Boolean).join(' '),base44:{functions:{invoke:convoInvoke}}});
 const cws={id:'tenant-c'};const rerender=async(props={workspace:cws})=>{await flush();await flush();return panel.render(props);};
 panel.render({workspace:cws});let view=await rerender();
 const items=tree=>nodes(nodes(tree).find(n=>n.type==='ul'&&n.props['aria-label']==='Visitor conversations')).filter(n=>n.type==='li');
 // Delivery audit 09/12/2026: the count line says "the latest" while more can be loaded (the earlier wording here was replaced on request).
 check(items(view).length===50&&words(view).includes('Showing the latest 50 conversations from the last 30 days.'),'Conversations shows the latest 50 with a count line');
 check(nodes(view).some(n=>n.type==='p'&&n.props['aria-live']==='polite'&&words(n).includes('Showing the latest 50')),'the count line is announced politely when it changes');
 view=await rerender();const transcript=words(view);
 check(transcript.includes('Callback request saved.')&&transcript.includes('I do not have that information.')&&transcript.split('not covered by knowledge').length===2,'a callback status line is not labelled not covered by knowledge; an unanswered reply still is');
 const more=nodes(view).find(n=>n.type==='Button'&&words(n)==='Load more');
 check(!!more,'Load more is offered when there are more conversations');
 more.props.onClick();view=await rerender();
 check(convoCalls.some(c=>c.body.action==='conversations'&&c.body.cursor==='next-1'),'Load more asks the server for the next page with its cursor');
 check(items(view).length===52&&!nodes(view).some(n=>n.type==='Button'&&words(n)==='Load more'),'Load more adds the next page and disappears at the end of the list');
 check(words(view).includes('Showing 52 conversations from the last 30 days.')&&!words(view).includes('the latest 52'),'with nothing more to load the count line drops "the latest"');
 const box=nodes(view).find(n=>n.type==='Input'&&n.props['aria-label']==='Search conversations');
 check(!!box&&nodes(view).some(n=>n.type==='form'&&n.props.role==='search'),'Conversations has a search box');
 box.props.onChange({target:{value:'aurora'}});view=panel.render({workspace:cws});
 nodes(view).find(n=>n.type==='form'&&n.props.role==='search').props.onSubmit({preventDefault(){}});view=await rerender();
 check(convoCalls.some(c=>c.body.action==='conversations'&&c.body.query==='aurora'&&c.body.workspaceId==='tenant-c'),'search is sent to the server for this workspace');
 check(items(view).length===1&&words(view).includes('1 conversation matches “aurora”.')&&words(view).includes('Found in: Message text')&&words(view).includes('Clear search'),'search results say how many matched and where');
 nodes(view).find(n=>n.type==='Input'&&n.props['aria-label']==='Search conversations').props.onChange({target:{value:'wedding cake'}});view=panel.render({workspace:cws});
 nodes(view).find(n=>n.type==='form'&&n.props.role==='search').props.onSubmit({preventDefault(){}});view=await rerender();
 check(words(view).includes('No conversations match “wedding cake”. Try a name, an email address, a phone number or a word the visitor used.'),'a search with no results says so in plain English');
 nodes(view).find(n=>n.type==='button'&&words(n)==='Clear search').props.onClick();view=await rerender();
 check(items(view).length===50,'Clear search returns to the full list');
 const writes=()=>convoCalls.filter(c=>c.name==='manageConversations').length;
 const open=nodes(view).find(n=>n.type==='Button'&&words(n).trim()==='Delete conversation'&&n.props.variant==='outline');
 check(!!open,'the transcript has a Delete conversation button');
 open.props.onClick();view=panel.render({workspace:cws});
 const dialog=nodes(view).find(n=>n.type==='Dialog');
 check(dialog.props.open===true&&words(dialog).includes('Delete this conversation?')&&words(dialog).includes('This cannot be undone.')&&words(dialog).includes('the lead and any booking stay in Leads, but without the transcript'),'Delete asks for confirmation and says the lead is kept without the transcript');
 check(writes()===0,'opening the confirmation deletes nothing');
 // Code audit 09/12/2026: two fast clicks on the confirm button send exactly one delete.
 const confirmButton=nodes(dialog).find(n=>n.type==='Button'&&n.props.variant==='destructive');
 await Promise.all([confirmButton.props.onClick(),confirmButton.props.onClick()]);view=await rerender();
 check(writes()===1,'two fast clicks on Delete conversation send exactly one request');
 const sent=convoCalls.find(c=>c.name==='manageConversations');
 check(sent.body.action==='delete'&&sent.body.confirm===true&&sent.body.conversationId==='c0'&&sent.body.workspaceId==='tenant-c','confirming deletes exactly the conversation being read');
 check(items(view).length===49&&!items(view).some(li=>words(li).includes('Question 0'))&&words(view).includes('still in Leads, without the transcript'),'the deleted conversation leaves the list and the notice says the lead is kept');
 check(nodes(view).find(n=>n.type==='Dialog').props.open===false,'the confirmation closes after deleting');
 const staffPanel=mount('src/components/conversations/ConversationsPanel.jsx','ConversationsPanel',{...components,cn:()=>'',base44:{functions:{invoke:convoInvoke}}});
 staffPanel.render({workspace:cws,staff:true});await flush();await flush();const staffView=staffPanel.render({workspace:cws,staff:true});
 check(!nodes(staffView).some(n=>n.type==='Button'&&words(n).includes('Delete conversation')&&n.props.variant==='outline'),'Detent staff do not see Delete (they use the subject request)');
// Delivery audit 09/12/2026: a search shows Searching… and its button is disabled while it runs; a broad search gives
 // advice that helps find older conversations.
 nodes(view).find(n=>n.type==='Input'&&n.props['aria-label']==='Search conversations').props.onChange({target:{value:'slow'}});view=panel.render({workspace:cws});
 nodes(view).find(n=>n.type==='form'&&n.props.role==='search').props.onSubmit({preventDefault(){}});view=panel.render({workspace:cws});
 check(nodes(view).some(n=>n.props.role==='status'&&words(n)==='Searching…')&&nodes(view).find(n=>n.type==='Button'&&n.props.type==='submit').props.disabled===true,'while a search runs it says Searching… and the search button is disabled');
 releaseSlow();view=await rerender();
 check(!nodes(view).some(n=>n.props.role==='status'&&words(n)==='Searching…')&&nodes(view).find(n=>n.type==='Button'&&n.props.type==='submit').props.disabled===false,'Searching… goes and the button comes back when the search finishes');
 // Re-audit 09/12/2026: the earlier text suggested an email or phone search would reach older conversations, which a
 // capped search does not do; the test expected that wrong promise.
 check(words(view).includes('Only your most recent conversations were searched.')&&!/email address or phone number to find older/.test(words(view)),'a broad search says only the most recent conversations were searched, and promises nothing more');
 // Delivery audit 09/12/2026: deleting every loaded conversation while more exist loads the next page, never No conversations yet.
 const pageCalls=[];
 const paged=mount('src/components/conversations/ConversationsPanel.jsx','ConversationsPanel',{...components,cn:()=>'',base44:{functions:{invoke:async(name,body)=>{pageCalls.push({name,body});
  if(name==='manageConversations')return {data:{deleted:true,notice:'Conversation deleted.'}};
  if(body.action==='messages')return {data:{items:[]}};
  if(body.cursor==='n2')return {data:{items:[row(80),row(81)],nextCursor:null}};
  return {data:{items:[row(1)],nextCursor:'n2'}};}}}});
 paged.render({workspace:cws});await flush();await flush();let pv=paged.render({workspace:cws});await flush();await flush();pv=paged.render({workspace:cws});
 nodes(pv).find(n=>n.type==='Button'&&words(n).trim()==='Delete conversation'&&n.props.variant==='outline').props.onClick();pv=paged.render({workspace:cws});
 await nodes(pv).find(n=>n.type==='Dialog').children.flatMap(nodes).find(n=>n.type==='Button'&&n.props.variant==='destructive').props.onClick();
 await flush();await flush();await flush();pv=paged.render({workspace:cws});
 check(pageCalls.some(c=>c.body.cursor==='n2'),'deleting the last loaded conversation loads the next page');
 check(!words(pv).includes('No conversations yet')&&words(pv).includes('Question 80')&&words(pv).includes('Question 81'),'the next page is shown instead of No conversations yet');
}
// Build 6.1 (2026.12.16, defect: Conversations no longer showed where each reply came from): under each assistant reply
// the portal shows its source area, the record and the date and time in UK form; a reply stored before 6.1 with nothing
// to go on says "Source not recorded"; a visitor message has no source line.
{
 const sourceInvoke=async(name,body)=>body.action==='messages'?{data:{items:[
  {id:'s1',role:'visitor',content:'Will my dress fit if I lose weight?',created_date:'2026-12-16T10:00:00.000Z'},
  {id:'s2',role:'agent',content:'Yes, alterations are included.',created_date:'2026-12-16T10:00:02.000Z',reply_source:{area:'instant',record:'What happens if I lose or gain weight before my wedding?',at:'2026-12-16T10:00:02.000Z'}},
  {id:'s3',role:'agent',content:'Dresses run from £900.',created_date:'2026-12-16T10:01:00.000Z',sources:['Price guide'],reply_source:{area:'knowledge',record:'Price guide',at:'2026-12-16T10:01:00.000Z'}},
  {id:'s4',role:'agent',content:'They start at £1,200. When is the wedding?',created_date:'2026-06-02T15:30:00.000Z',reply_source:{area:'web',record:'Pricing: Answer price questions',at:'2026-06-02T15:30:00.000Z'}},
  {id:'s5',role:'agent',content:'Congratulations!',created_date:'2026-12-16T10:03:00.000Z',reply_source:{area:'general',record:'',at:'2026-12-16T10:03:00.000Z'}},
  {id:'s6',role:'agent',content:'An older reply.',created_date:'2026-12-14T09:00:00.000Z'}]}}:{data:{items:[{id:'cs',preview:'Will my dress fit',updated_date:'2026-12-16T10:00:00.000Z',message_count:6}],nextCursor:null}};
 const panel=mount('src/components/conversations/ConversationsPanel.jsx','ConversationsPanel',{...components,cn:()=>'',base44:{functions:{invoke:sourceInvoke}}});
 const sws={id:'tenant-s'};panel.render({workspace:sws});await flush();await flush();panel.render({workspace:sws});await flush();await flush();
 const view=panel.render({workspace:sws});
 const lines=nodes(view).filter(n=>n.type==='p'&&'data-reply-source' in n.props).map(words);
 check(lines.length===5,'every assistant reply has a source line and the visitor message has none');
 check(lines[0]==='Source: Instant Replies · What happens if I lose or gain weight before my wedding? · 16/12/2026 10:00','an Instant Reply shows its area, its question and the UK date and time');
 check(lines[1]==='Source: Knowledge · Price guide · 16/12/2026 10:01','a knowledge reply shows the document');
 check(lines[2]==='Source: Conversation Web · Pricing: Answer price questions · 02/06/2026 16:30','a Conversation Web reply shows the route and step, in UK summer time');
 check(lines[3]==='Source: General answer · General answer, no single record · 16/12/2026 10:03','a reply with no single record says so plainly');
 check(lines[4]==='Source not recorded · 14/12/2026 09:00','an older reply without source data says Source not recorded, with nothing broken');
 const area=nodes(view).find(n=>n.props&&'data-reply-source-area' in n.props),time=nodes(view).find(n=>n.type==='time'&&'data-reply-source-time' in n.props);
 check(words(area)==='Instant Replies'&&time.props.dateTime==='2026-12-16T10:00:02.000Z','the area and the machine-readable time are marked up for the source line');
}
// v0.7 polish: a background upload still being read is never shown as Awaiting approval (scope audit gap 15).
{const readingPanel=mount('src/components/knowledge/KnowledgePanel.jsx','KnowledgePanel',{...components,base44:{functions:{invoke:async name=>name==='getWorkspaceData'?{data:{items:[{id:'up',title:'Price list',status:'processing',approved:false}]}}:{data:{ok:true}}}}});
 readingPanel.render(props());await flush();const rows=nodes(readingPanel.render(props())).find(node=>node.props['aria-label']==='Knowledge sources');
 check(words(rows).includes('Uploaded, processing')&&!words(rows).includes('Awaiting approval'),'an upload still being read is labelled Uploaded, processing (the honest-upload label), not Awaiting approval');}
// v0.7 knowledge stream: Instant replies opens Add instant reply and Import replies; Knowledge opens Find suggestions.
{
 const page=mount('src/components/InstantRepliesPanel.jsx','InstantRepliesPanel',{...components,base44:{functions:{invoke:async()=>({data:{items:[],live:true}})}}});
 const ip={workspace:{id:'tenant-a'}};let view=page.render(ip);await flush();view=page.render(ip);
 check(words(view).includes('Press Add instant reply to write one'),'an empty list explains how to add replies');
 nodes(view).find(n=>n.type==='Button'&&words(n).endsWith('Add instant reply')).props.onClick();view=page.render(ip);
 const form=nodes(view).find(n=>n.type==='InstantReplyForm');
 check(form&&typeof form.props.call==='function','Add instant reply opens the form');
 await form.props.onSaved({message:'Your instant reply is live.',items:[{question:'Do you do alterations?',status:'edited',source:'manual',business_answer:'Yes.',kept:false,needs_check:[]}]});view=page.render(ip);
 check(!nodes(view).some(n=>n.type==='InstantReplyForm')&&words(view).includes('Your instant reply is live.')&&words(nodes(view).find(n=>n.props['aria-label']==='Instant replies')).includes('Do you do alterations?'),'a saved reply is listed at once and the form closes');
 nodes(view).find(n=>n.type==='Button'&&words(n).endsWith('Import replies')).props.onClick();view=page.render(ip);
 check(nodes(view).some(n=>n.type==='InstantReplyImport'),'Import replies opens the CSV import');
 const row=nodes(view).find(n=>n.type==='li'&&words(n).startsWith('Do you do alterations?'));
 nodes(row).find(n=>n.type==='Button'&&words(n).endsWith('Review')).props.onClick();view=page.render(ip);
 check(words(view).includes('Added by you with Add instant reply'),'Review says a reply was added by hand');
 const kcalls=[];
 const panel=mount('src/components/knowledge/KnowledgePanel.jsx','KnowledgePanel',{...components,base44:{functions:{invoke:async(name,body)=>{kcalls.push({name,body});return {data:name==='getWorkspaceData'?{items:[]}:{items:[]}};}}}});
 const kp={workspace:{id:'tenant-a'}};let kt=panel.render(kp);await flush();kt=panel.render(kp);
 const drawer=()=>nodes(kt).find(n=>n.type==='SuggestionsDrawer');
 check(drawer()?.props.kind==='knowledge'&&drawer().props.open===false,'Knowledge has a Find suggestions panel, closed at first');
 nodes(kt).find(n=>n.type==='Button'&&words(n).endsWith('Find suggestions')).props.onClick();kt=panel.render(kp);
 check(drawer().props.open===true&&kt.props.className.includes('ep-has-panel'),'Find suggestions docks the panel beside the list');
 await drawer().props.call('proposals',{status:'needs_answer'});
 check(kcalls.at(-1).name==='manageInstantReplies'&&kcalls.at(-1).body.workspaceId==='tenant-a'&&kcalls.at(-1).body.action==='proposals','the panel reads the shared analysis for this workspace');
}
// v0.7 uploads: a source the server is still reading is never shown as awaiting approval or in use, and a save is
// reported as in use only when the server says the saved source is approved and ready.
{const rowsPanel=mount('src/components/knowledge/KnowledgePanel.jsx','KnowledgePanel',{...components,base44:{functions:{invoke:async(name)=>name==='getWorkspaceData'?{data:{items:[
  {id:'p',title:'Brochure',status:'processing',approved:false},{id:'r',title:'Prices',status:'ready',approved:true},{id:'w',title:'Hours',status:'ready',approved:false}]}}:{data:{}}}}});
 rowsPanel.render(props());await flush();const view=rowsPanel.render(props());
 const badge=title=>words(nodes(view).find(n=>n.type==='li'&&words(n).includes(title)).children.find(c=>c?.props?.className==='ep-row-actions')||'');
 check(badge('Brochure').includes('Uploaded, processing')&&!badge('Brochure').includes('Awaiting approval')&&!badge('Brochure').includes('In use'),'a source still being read says Uploaded, processing');
 check(badge('Prices').includes('In use')&&badge('Hours').includes('Awaiting approval'),'In use only for approved, ready knowledge');
 for(const [source,expected] of [[{id:'t',status:'ready',approved:false},'Text saved. Review and approve it to put it in use.'],[{id:'t',status:'ready',approved:true},'Text saved and in use by your assistant.']]){
  const toasts=[];const textDialog=mount('src/components/knowledge/AddKnowledgeDialog.jsx','AddKnowledgeDialog',{...components,FormData,useToast:()=>({toast:t=>toasts.push(t.title)}),base44:{functions:{invoke:async(name,body)=>{toasts.push('request:'+name+':'+(body.requestId?'id':''));return {data:{source}};}}}});
  const tp={workspace:{id:'tenant-a'},sources:[],open:true,onOpenChange(){},onSaved(){}};
  let tv=textDialog.render(tp);nodes(tv).find(n=>n.type==='Tabs').props.onValueChange('text');tv=textDialog.render(tp);
  const form=nodes(tv).find(n=>n.type==='form'&&nodes(n).some(i=>i.type==='Textarea'));
  await form.props.onSubmit({preventDefault(){}});
  check(toasts[0]==='request:ingestText:id'&&toasts.at(-1)===expected,'a text save carries a request id and reports what the server says: '+expected);}
}
// 2026.12.16 gaps (build 6.1): each suggestion says what the gap is, how often it happened, an example visitor question
// and the recommended fix; Create opens the right editor already filled in (Supply answer for new knowledge, the Add
// instant reply form, or the Conversation Web's Add a conversation form with trigger and preferred response); Snooze
// hides a suggestion for a week.
{
 const base={type:'quick_reply',aliases:[],sample_count:6,excerpts:[],missing_facts:[],knowledge_refs:[],date_range:{}};
 const items=[
  {...base,id:'g1',status:'needs_answer',title:'Do you sell bridal veils?',canonical_intent:'Do you sell bridal veils?',distinct_count:1,asked_count:1,gap_count:1,gap_kind:'no_match',example_question:'Do you sell bridal veils?',recommended_fix:'knowledge',proposed_answer:'',revision:2},
  {...base,id:'g2',status:'ready',title:'Is there parking?',canonical_intent:'Is there parking?',distinct_count:2,asked_count:2,gap_count:2,gap_kind:'fallback',example_question:'Is there parking near you?',recommended_fix:'instant_reply',proposed_answer:'Parking is available behind the shop on Bridge Street.',knowledge_refs:[{source_id:'s1',title:'Visiting us'}],revision:1},
  {...base,id:'g3',status:'needs_answer',title:'Can I book a fitting?',canonical_intent:'Can I book a fitting?',distinct_count:3,asked_count:3,gap_count:0,gap_kind:'repeated',example_question:'Can I book a fitting on Saturday?',recommended_fix:'flow',proposed_answer:'',revision:4},
 ];
 const calls=[];const assigned=[];let created=null;
 const call=async(action,body)=>{calls.push({action,body});
  if(action==='proposals')return {items,matching:3,page:1,pages:1,pageSize:20,counts:{total:3,open:3,ready:1,needs_answer:2,snoozed:0},job:null,lastRun:null};
  if(action==='snooze_proposal')return {ok:true,message:'Snoozed until 23 December 2026.'};
  throw new Error('unexpected '+action);};
 const location={href:'https://engage.example/portal?workspace=w1&section=instant',assign:href=>assigned.push(href)};
 const drawer=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',{...components,formatDate:v=>String(v),window:{addEventListener(){},removeEventListener(){}},location,URL});
 const props={kind:'quick_reply',open:true,call,listAction:'proposals',onClose(){},onCreate:item=>{created=item;}};
 drawer.render(props);await flush();let tree=drawer.render(props);
 const row=title=>nodes(tree).find(n=>n.type==='li'&&words(n).includes(title));
 const button=(title,text)=>nodes(row(title)).find(n=>n.type==='Button'&&words(n).includes(text));
 const veils=words(row('Do you sell bridal veils?'));
 check(veils.includes('Gap: No good match.')&&veils.includes('Asked 1 time, not properly answered 1 time.')&&veils.includes('Example visitor question: “Do you sell bridal veils?”')&&veils.includes('Recommended fix: New knowledge'),'a suggestion says what the gap is, how often, an example visitor question and the recommended fix');
 check(words(row('Is there parking?')).includes('Gap: Fell back to a general answer.')&&words(row('Can I book a fitting?')).includes('Recommended fix: New conversation flow'),'each gap and fix is named in plain words');
 check(!/—/.test(words(tree)),'no em dashes in the panel');
 button('Do you sell bridal veils?','Create knowledge').props.onClick();tree=drawer.render(props);
 check(nodes(tree).some(n=>n.type==='Textarea'&&n.props['aria-label']==='Your answer to Do you sell bridal veils?'),'Create knowledge opens Supply answer for that question');
 button('Is there parking?','Create instant reply').props.onClick();
 check(created?.id==='g2'&&created.proposed_answer.startsWith('Parking is available'),'Create instant reply hands the question and its answer to the Add instant reply form');
 button('Can I book a fitting?','Create conversation flow').props.onClick();
 const target=new URL(assigned[0]||'/','https://engage.example');
 check(target.searchParams.get('section')==='flows'&&target.searchParams.get('workspace')==='w1'&&target.searchParams.get('gap_fix')==='flow'&&target.searchParams.get('gap_q')==='Can I book a fitting on Saturday?'&&target.searchParams.get('gap_id')==='g3','Create conversation flow opens the Conversation Web for this workspace with the visitor question as the trigger');
 await button('Is there parking?','Snooze for a week').props.onClick();await flush();
 const snooze=calls.find(c=>c.action==='snooze_proposal');
 check(snooze&&snooze.body.id==='g2'&&snooze.body.days===7&&snooze.body.expectedRevision===1,'Snooze for a week is sent for that suggestion at the revision seen');
 // The editors that Create opens start filled in.
 const replyForm=mount('src/components/InstantReplyTools.jsx','InstantReplyForm',{...components});
 const rf=replyForm.render({call:async()=>({}),initial:{question:'Is there parking?',answer:'Parking is available behind the shop on Bridge Street.'}});
 check(nodes(rf).find(n=>n.props['aria-label']==='Question').props.value==='Is there parking?'&&nodes(rf).find(n=>n.props['aria-label']==='Answer').props.value.startsWith('Parking is available'),'Add instant reply opens with the question and answer filled in');
 check(words(rf).includes('Filled in from a suggestion. Check the wording before saving.')&&!words(replyForm.render({call:async()=>({})})).includes('Filled in from a suggestion'),'a reply form filled in from a suggestion says so; a blank one does not');
 // Saving it there sends the suggestion's id, so the server accepts that suggestion and it does not stay open.
 let sentAdd=null;const rf2=replyForm.render({call:async(action,body)=>{sentAdd={action,body};return {};},initial:{question:'Is there parking?',answer:'Parking is available behind the shop on Bridge Street.',proposalId:'g2'}});
 await nodes(rf2).find(n=>n.type==='Button'&&/Save|Add/.test(words(n))).props.onClick();
 check(sentAdd?.action==='add'&&sentAdd.body.proposalId==='g2'&&sentAdd.body.question==='Is there parking?','saving an instant reply created from a suggestion names that suggestion, so it is marked accepted');
 let createdFlow=null;
 const addForm=mount('src/components/bd/ConversationWebList.jsx','AddConversationForm',{...components,AMBER_BUTTON:'',checkConversationName:()=>''});
 const ap={rows:[],busy:false,error:'',onCancel(){},onCreate:async(...args)=>{createdFlow=args;return true;},initial:{name:'Can I book a fitting?',trigger:'Can I book a fitting on Saturday?',response:'We hold fittings on Saturdays.'}};
 let at=addForm.render(ap);
 check(nodes(at).find(n=>n.props.name==='conversation-name').props.value==='Can I book a fitting?'&&nodes(at).find(n=>n.props.name==='conversation-phrase').props.value==='Can I book a fitting on Saturday?'&&words(at).includes('We hold fittings on Saturdays.'),'Add a conversation opens with the trigger and preferred response filled in');
 check(words(at).includes('Filled in from a suggestion. Check the wording before saving.')&&!words(addForm.render({...ap,initial:null})).includes('Filled in from a suggestion'),'Add a conversation filled in from a suggestion says so; a blank one does not');
 await nodes(at).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 check(createdFlow&&createdFlow[1]==='Can I book a fitting on Saturday?'&&createdFlow[2]==='We hold fittings on Saturdays.','creating it passes the trigger and the preferred response to the editor');
}
console.log(checks+' customer knowledge and conversation UI checks passed');

// Published help is readable without exposing authoring controls in the customer view.
const helpArticle={key:'calendar-hours',published:{title:'Set callback hours',category:'Calendar',body:'Open Calendar, choose Callback availability, and save weekly hours.'}};
const helpCalls=[];const help=mount('src/components/help/AskDetentPanel.jsx','AskDetentPanel',{...components,VoiceNoteButton:'VoiceNoteButton',base44:{functions:{invoke:async(name,body)=>{helpCalls.push(body);return {data:body.action==='ask'?{answer:'Open Calendar and choose Callback availability.',sources:[{key:helpArticle.key,title:helpArticle.published.title}]}:{articles:[helpArticle]}};}}}});
let helpTree=help.render({workspaceId:'tenant-a'});await flush();helpTree=help.render({workspaceId:'tenant-a'});check(words(helpTree).includes('Set callback hours'),'customer help loads published guides');check(!nodes(helpTree).some(n=>n.type==='Button'&&['Publish','Save draft','Unpublish'].includes(words(n))),'customer help has no knowledge administration controls');
nodes(helpTree).find(n=>n.props.id==='ask-detent-question').props.onChange({target:{value:'How do I set hours?'}});helpTree=help.render({workspaceId:'tenant-a'});await nodes(helpTree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();helpTree=help.render({workspaceId:'tenant-a'});check(helpCalls.at(-1).workspaceId==='tenant-a'&&helpCalls.at(-1).action==='ask','help question carries the selected tenant for authorization');check(words(helpTree).includes('Read guide: Set callback hours'),'help answers expose their published source');
nodes(helpTree).find(n=>n.type==='button'&&words(n).includes('Read guide:')).props.onClick();helpTree=help.render({workspaceId:'tenant-a'});check(nodes(helpTree).find(n=>n.type==='Dialog').props.open,'source button opens the full guide');
console.log('5 Ask Detent customer help checks passed.');
// In-console help (09/12/2026): the Ask Detent button on every customer console screen, screen-aware answers with
// "Go to <screen>", "Did this help?", and Talk to a person raising one support request with the conversation.
{
 let inConsole=0;const hCheck=(value,label)=>{assert.ok(value,label);inConsole++;};
 const SECTION_COPY={calendar:['Calendar',''],leads:['Leads',''],support:['Support','']};
 const DialogPrimitive={Root:'Root',Trigger:'Trigger',Portal:'Portal',Overlay:'Overlay',Content:'Content',Title:'Title',Description:'Description',Close:'Close'};
 const launcher=mount('src/components/help/HelpLauncher.jsx','HelpLauncher',{...components,DialogPrimitive,SECTION_COPY});
 let lt=launcher.render({workspaceId:'tenant-a',section:'calendar'});
 const trigger=nodes(lt).find(n=>n.type==='Trigger').children[0];
 hCheck(trigger.type==='button'&&words(trigger)==='Ask Detent'&&trigger.props['aria-haspopup']==='dialog','the header button is a visible, named Ask Detent button that opens a dialog');
 hCheck(nodes(lt).find(n=>n.type==='Root').props.open===false,'the help panel starts closed');
 nodes(lt).find(n=>n.type==='Root').props.onOpenChange(true);lt=launcher.render({workspaceId:'tenant-a',section:'calendar'});
 const panelNode=nodes(lt).find(n=>n.type==='AskDetentPanel');
 hCheck(nodes(lt).find(n=>n.type==='Root').props.open===true&&panelNode.props.section==='calendar'&&panelNode.props.compact===true&&panelNode.props.workspaceId==='tenant-a','opening the panel shows Ask Detent for the screen the customer is on');
 hCheck(words(nodes(lt).find(n=>n.type==='Title'))==='Ask Detent help'&&words(nodes(lt).find(n=>n.type==='Description')).includes('You are on Calendar')&&nodes(lt).find(n=>n.type==='Close').props['aria-label']==='Close help','the panel has a title, a description naming the screen and a labelled close button');
 panelNode.props.conversation.setMessages([{role:'visitor',content:'Kept'}]);lt=launcher.render({workspaceId:'tenant-a',section:'calendar'});
 hCheck(nodes(lt).find(n=>n.type==='AskDetentPanel').props.conversation.messages.length===1,'the conversation is kept by the launcher while the panel closes and reopens');
 nodes(lt).find(n=>n.type==='AskDetentPanel').props.onNavigate();lt=launcher.render({workspaceId:'tenant-a',section:'calendar'});
 hCheck(nodes(lt).find(n=>n.type==='Root').props.open===false,'following a Go to link closes the panel');
 // The panel: section sent with the question, Go to <screen>, Did this help? and No offering a person.
 const asks=[];let reply={answer:'Open Calendar and choose Callback availability.',grounded:true,sources:[{key:'leads-overview',title:'Use the combined Leads list',section:'leads'}]};
 const panel=mount('src/components/help/AskDetentPanel.jsx','AskDetentPanel',{...components,VoiceNoteButton:'VoiceNoteButton',SECTION_COPY,base44:{functions:{invoke:async(name,body)=>{asks.push(body);return {data:body.action==='ask'?reply:{articles:[{key:'calendar-hours',section:'calendar',published:{title:'Set callback hours',category:'Calendar',body:'Open Calendar.'}},{key:'leads-overview',section:'leads',published:{title:'Use the combined Leads list',category:'Leads',body:'Open Leads.'}}]}};}}}});
 const pprops={workspaceId:'tenant-a',section:'calendar',compact:true,showHeading:false};
 let pt=panel.render(pprops);await flush();pt=panel.render(pprops);
 hCheck(nodes(pt).some(n=>n.type==='Button'&&words(n)==='Talk to a person'),'Talk to a person is always visible in the help panel');
 hCheck(words(pt).indexOf('Set callback hours')<words(pt).indexOf('Use the combined Leads list')&&words(pt).includes('this screen'),'guides for the open screen are listed first');
 nodes(pt).find(n=>n.props.id==='ask-detent-drawer-question').props.onChange({target:{value:'How do I see new leads?'}});pt=panel.render(pprops);
 await nodes(pt).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();pt=panel.render(pprops);
 hCheck(asks.at(-1).action==='ask'&&asks.at(-1).section==='calendar','the question carries the screen the customer is on');
 const goLink=nodes(pt).find(n=>n.type==='Link'&&words(n)==='Go to Leads');
 hCheck(goLink&&goLink.props.to.search.includes('section=leads'),'a cited guide for another screen offers Go to <screen>');
 hCheck(nodes(pt).some(n=>n.props['aria-label']==='Did this help?'),'a verified answer asks Did this help?');
 hCheck(!nodes(pt).some(n=>n.type==='HelpHandoff'),'the hand-off form is not open until asked for');
 nodes(nodes(pt).find(n=>n.props['aria-label']==='Did this help?')).find(n=>n.type==='Button'&&words(n)==='No').props.onClick();pt=panel.render(pprops);
 hCheck(words(pt).includes('Sorry that did not help.'),'No offers a person');
 // Audit 09/12/2026: focus moves on when a control disappears, the toggle names what it opens, the live region stays.
 let focusedOn='';const fake=name=>({focus(){focusedOn=name;}});
 nodes(pt).find(n=>n.type==='p'&&n.props.tabIndex===-1&&words(n).startsWith('Sorry that did not help.')).props.ref(fake('offer'));
 hCheck(focusedOn==='offer','after No, focus moves to the offer of a person, since the Yes and No buttons are gone');
 hCheck(nodes(pt).some(n=>n.type==='div'&&n.props.id==='ask-detent-drawer-handoff')&&nodes(pt).filter(n=>n.type==='Button'&&words(n)==='Talk to a person').every(n=>n.props['aria-controls']==='ask-detent-drawer-handoff'),'every Talk to a person button names the hand-off area it opens, which is always on the page');
 const helpLog=nodes(pt).find(n=>n.props.role==='log'),helpLive=nodes(pt).find(n=>n.props.role==='status');
 hCheck(helpLive&&!nodes(helpLog).includes(helpLive),'the status live region is on the page while idle, outside the conversation log');
 nodes(pt).filter(n=>n.type==='Button'&&words(n)==='Talk to a person').at(0).props.onClick();pt=panel.render(pprops);
 const handNode=nodes(pt).find(n=>n.type==='HelpHandoff');
 hCheck(handNode&&handNode.props.section==='calendar'&&handNode.props.messages.length===2&&handNode.props.workspaceId==='tenant-a','No, then Talk to a person, opens the hand-off with the conversation and the screen');
 focusedOn='';handNode.props.onClose();pt=panel.render(pprops);
 const toggles=nodes(pt).filter(n=>n.type==='Button'&&words(n)==='Talk to a person');toggles.forEach((n,i)=>n.props.ref(fake('person-'+i)));
 hCheck(!nodes(pt).some(n=>n.type==='HelpHandoff')&&focusedOn==='person-'+(toggles.length-1),'Cancel closes the form and returns focus to the Talk to a person button');
 reply={answer:'I could not find a verified answer.',grounded:false,handoff:true,sources:[]};
 nodes(pt).find(n=>n.props.id==='ask-detent-drawer-question').props.onChange({target:{value:'Can Engage make coffee?'}});pt=panel.render(pprops);
 await nodes(pt).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();pt=panel.render(pprops);
 hCheck(words(pt).includes('I could not answer that from the help guides.')&&!nodes(pt).some(n=>n.type==='HelpHandoff'),'an answer that could not be verified offers a person straight away (asking again closes an open form)');
 reply={answer:'Open Calendar and choose Callback availability.',grounded:true,sources:[]};
 nodes(pt).find(n=>n.props.id==='ask-detent-drawer-question').props.onChange({target:{value:'How do I set hours?'}});pt=panel.render(pprops);
 const asking=nodes(pt).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});pt=panel.render(pprops);
 const busyLive=nodes(pt).find(n=>n.props.role==='status');
 hCheck(words(busyLive)==='Checking the Engage help guides…'&&!nodes(nodes(pt).find(n=>n.props.role==='log')).includes(busyLive),'while checking, the same live region outside the log says so');
 await asking;await flush();pt=panel.render(pprops);
 nodes(nodes(pt).filter(n=>n.props['aria-label']==='Did this help?').at(-1)).find(n=>n.type==='Button'&&words(n)==='Yes').props.onClick();pt=panel.render(pprops);
 focusedOn='';nodes(pt).find(n=>n.type==='p'&&words(n)==='Thanks for letting us know.').props.ref(fake('thanks'));
 hCheck(focusedOn==='thanks','after Yes, focus moves to the thanks, since the Yes and No buttons are gone');
 nodes(pt).find(n=>n.type==='Button'&&words(n)==='New conversation').props.onClick();pt=panel.render(pprops);
 focusedOn='';nodes(pt).find(n=>n.props.id==='ask-detent-drawer-question').props.ref(fake('question'));
 hCheck(focusedOn==='question'&&!words(pt).includes('Thanks for letting us know.'),'New conversation clears the messages and moves focus to the question box');
 // The hand-off form: one request, the conversation and the screen, the reference and the first reply time.
 const raised=[];let release;const gate=new Promise(resolve=>{release=resolve;});
 const handoff=mount('src/components/help/HelpHandoff.jsx','HelpHandoff',{...components,SECTION_COPY,FileReader:class{},formatDateTime:value=>value?'10/12/2026 11:00':'',crypto:{randomUUID:()=>'11111111-2222-4333-8444-555555555555'},base44:{functions:{invoke:async(name,body)=>{raised.push({name,body});await gate;return {data:{request:{reference:'SR-261209-ABC123',first_response_due_at:'2026-12-10T11:00:00.000Z'},sla:{severity:'P3',first_response_hours:8,clock:'business',first_response_due_at:'2026-12-10T11:00:00.000Z'}}};}}}});
 const hprops={workspaceId:'tenant-a',section:'calendar',messages:[{role:'visitor',content:'How do I block a day off?'},{role:'assistant',content:'Open Calendar.'}]};
 let ht=handoff.render(hprops);let hFocus='';
 nodes(ht).find(n=>n.type==='h3').props.ref({focus(){hFocus='form';}});
 hCheck(hFocus==='form'&&nodes(ht).find(n=>n.type==='h3').props.tabIndex===-1&&nodes(ht).some(n=>n.props.role==='status'),'opening the form moves focus to its heading, and a live region is ready for the result');
 hCheck(nodes(ht).find(n=>n.type==='input'&&n.props.maxLength===160).props.value==='How do I block a day off?'&&words(ht).includes('(Calendar)')&&words(ht).includes('The conversation that will be sent (2 messages)'),'the form is prefilled from the question and shows the screen and the conversation');
 const form=nodes(ht).find(n=>n.type==='form');const first=form.props.onSubmit({preventDefault(){}}),second=form.props.onSubmit({preventDefault(){}});ht=handoff.render(hprops);const sendingLive=words(nodes(ht).find(n=>n.props.role==='status'));release();await first;await second;await flush();ht=handoff.render(hprops);
 hCheck(raised.length===1&&raised[0].name==='manageSupportRequests'&&raised[0].body.action==='raise'&&raised[0].body.source==='ask_detent'&&raised[0].body.screen==='calendar'&&raised[0].body.transcript.length===2&&raised[0].body.handoffKey==='11111111-2222-4333-8444-555555555555'&&raised[0].body.category==='leads','a double press raises one support request with the conversation, the screen and one hand-off id');
 hCheck(words(ht).includes('SR-261209-ABC123')&&words(ht).includes('within 8 business hours')&&words(ht).includes('10/12/2026 11:00'),'success shows the reference and the expected first reply from the SLA');
 nodes(ht).find(n=>n.type==='h3').props.ref({focus(){hFocus='done';}});
 hCheck(sendingLive==='Sending your request to Detent support…'&&hFocus==='done'&&words(nodes(ht).find(n=>n.props.role==='status')).includes('Your reference is SR-261209-ABC123'),'the live region announces sending and then the reference, and focus moves to the confirmation heading');
 const follow=nodes(ht).find(n=>n.type==='Link'&&words(n)==='Follow replies in Support');
 hCheck(follow&&follow.props.to.search.includes('section=support'),'success links to Support to follow replies');
 const refused=mount('src/components/help/HelpHandoff.jsx','HelpHandoff',{...components,SECTION_COPY,FileReader:class{},formatDateTime:()=>'',crypto:{randomUUID:()=>'11111111-2222-4333-8444-555555555555'},base44:{functions:{invoke:async()=>{throw Error('not called');}}}});
 const rt=refused.render({...hprops,canHandOff:false});
 hCheck(words(rt).includes('Only the account owner or a customer administrator')&&!nodes(rt).some(n=>n.type==='form'),'a user who cannot raise requests is told who can');
 console.log(inConsole+' in-console help checks passed.');
}
const smallTalkCalls=[];let smallTalkSaved=null,smallTalkEnvironment=false;
const smallTalkStaff=mount('src/components/admin/SmallTalkStaffSettings.jsx','SmallTalkStaffSettings',{base44:{functions:{invoke:async(name,body)=>{smallTalkCalls.push({name,body});if(body.action==='get')return {data:{smallTalk:{environment:smallTalkEnvironment}}};return {data:{workspace:{id:'tenant-a',small_talk_mode:body.settings.small_talk_mode}}};}}}});
const staffProps={workspace:{id:'tenant-a'},onChange:next=>{smallTalkSaved=next;}};
let smallTalkTree=smallTalkStaff.render(staffProps);
check(words(smallTalkTree).includes('Environment small_talk_v1: checking'),'the environment status shows while it is read');
await flush();smallTalkTree=smallTalkStaff.render(staffProps);
const ruleSelect=()=>nodes(smallTalkTree).find(n=>n.type==='select'&&n.props['aria-label']==='Small talk rule');
check(smallTalkCalls[0].name==='updateAgentSettings'&&smallTalkCalls[0].body.action==='get'&&smallTalkCalls[0].body.workspaceId==='tenant-a','the panel reads the environment status from the server');
check(ruleSelect().props.value==='wider','the small talk rule shows wider by default');
check(words(smallTalkTree).includes('Environment small_talk_v1: off, so small talk cannot run in this environment')&&words(smallTalkTree).includes('Workspace small_talk_v1: off')&&words(smallTalkTree).includes('Owner setting: off'),'staff see environment, workspace and owner status');
await ruleSelect().props.onChange({target:{value:'strict'}});
check(smallTalkCalls.at(-1).name==='updateAgentSettings'&&JSON.stringify(smallTalkCalls.at(-1).body.settings)==='{"small_talk_mode":"strict"}','the small talk rule saves only its own field');
check(smallTalkSaved?.small_talk_mode==='strict','the saved rule is passed back to the console');
smallTalkEnvironment=true;
const strictProps={workspace:{id:'tenant-b',small_talk_mode:'strict',small_talk:true,capabilities:['small_talk_v1']},onChange(){}};
smallTalkTree=smallTalkStaff.render(strictProps);await flush();smallTalkTree=smallTalkStaff.render(strictProps);
check(ruleSelect().props.value==='strict'&&words(smallTalkTree).includes('Environment small_talk_v1: on.')&&words(smallTalkTree).includes('Workspace small_talk_v1: on')&&words(smallTalkTree).includes('Owner setting: on'),'a fully enabled strict workspace shows its rule and status');
const failing=mount('src/components/admin/SmallTalkStaffSettings.jsx','SmallTalkStaffSettings',{base44:{functions:{invoke:async()=>{throw new Error('offline');}}}});
let failingTree=failing.render(staffProps);await flush();failingTree=failing.render(staffProps);
check(words(failingTree).includes('Environment small_talk_v1: could not be checked'),'an unreadable environment status is shown as unknown, not off');
console.log('9 small talk staff rule checks passed.');
// Spec v3.2 C1: the kill switch in the console and in the visitor chat.
{
 let switchChecks=0;const ok=(value,label)=>{assert.ok(value,label);switchChecks++;};
 const {mount:mountUi,nodes:all,words:text,flush:settle}=uiMount;
 const ui=Object.fromEntries(['Button','Textarea'].map(n=>[n,n]));
 const state=(patch={})=>({on:true,reason:null,customer:{on:true,changed_at:'',changed_by:'',reason:''},detent:{on:true,available:true},platform:{on:true},switchedOffByDetent:false,account:'',contact:'Contact your Detent account manager to switch it back on.',...patch});
 let calls=[],reply=state();
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='get')return {data:{switches:reply}};if(body.action==='setCustomer'||body.action==='setDetent'){reply=state(body.on?{}:{on:false,reason:body.action==='setDetent'?'detent':'customer',customer:{on:body.action==='setDetent'||body.on,changed_at:'',changed_by:'',reason:''}});return {data:{switches:reply,workspace:{id:'w1'}}};}throw Error('unexpected '+body.action);};
 const panel=mountUi('src/components/AssistantSwitch.jsx','AssistantSwitch',{...ui,base44:{functions:{invoke}},formatDateTime});
 let changed=null;const props={workspace:{id:'w1',status:'active'},onChange:value=>{changed=value;}};
 panel.render(props);await settle();let tree=panel.render(props);
 ok(calls[0].name==='manageAssistantSwitch'&&calls[0].body.action==='get'&&calls[0].body.workspaceId==='w1','the switch reads every switch from the server');
 ok(text(tree).includes('Assistant on website: On'),'the customer sees Assistant on website: On');
 ok(!text(tree).includes('Detent switch for this customer'),'customers do not see the Detent switch');
 uiMount.byText(tree,'Turn off').props.onClick();tree=panel.render(props);
 const confirmBox=()=>all(tree).find(n=>n.type?.name==='ConfirmSwitchOff');
 ok(confirmBox()?.props.title==='Switch the assistant off on your website?'&&/Leads, bookings, history and settings are kept/.test(confirmBox().props.detail)&&calls.length===1,'turning off asks once before anything changes');
 await confirmBox().props.onConfirm('Closed today');tree=panel.render(props);
 const off=calls.at(-1).body;ok(off.action==='setCustomer'&&off.on===false&&off.confirm===true&&off.reason==='Closed today','confirming switches off with the optional reason');
 ok(text(tree).includes('Assistant on website: Off')&&changed?.id==='w1','the page shows Off and passes the change on');
 calls=[];await uiMount.byText(tree,'Turn on').props.onClick();tree=panel.render(props);
 ok(calls.length===1&&calls[0].body.on===true&&!confirmBox(),'turning on is immediate, with no confirmation');
 // Switched off by Detent: the customer sees why, who to contact, and cannot turn it on.
 reply=state({on:false,reason:'detent',detent:{on:false,available:true},switchedOffByDetent:true,customer:{on:false,changed_at:'',changed_by:'',reason:''}});
 const blocked=mountUi('src/components/AssistantSwitch.jsx','AssistantSwitch',{...ui,base44:{functions:{invoke}},formatDateTime});
 blocked.render(props);await settle();tree=blocked.render(props);
 ok(text(tree).includes('Switched off by Detent.')&&text(tree).includes('Contact your Detent account manager'),'the customer sees "Switched off by Detent" and a contact line');
 ok(uiMount.byText(tree,'Turn on').props.disabled===true,'the customer cannot turn on an assistant Detent has switched off');
 const staffProps={...props,adminMode:true};const staff=mountUi('src/components/AssistantSwitch.jsx','AssistantSwitch',{...ui,base44:{functions:{invoke}},formatDateTime});
 staff.render(staffProps);await settle();tree=staff.render(staffProps);
 ok(uiMount.byText(tree,'Turn on').props.disabled===false&&text(tree).includes('Detent switch for this customer: Off')&&!!uiMount.byText(tree,'Switch on for this customer'),'Detent sees and can override both switches');
 // v0.7 polish D11: Detent off while the customer's own switch is on shows Off with no Turn off button; staff read the
 // customer's own switch-off in the third person.
 reply=state({on:false,reason:'detent',detent:{on:false,available:true},switchedOffByDetent:true});
 const detentOnly=mountUi('src/components/AssistantSwitch.jsx','AssistantSwitch',{...ui,base44:{functions:{invoke}},formatDateTime});
 detentOnly.render(props);await settle();tree=detentOnly.render(props);
 ok(text(tree).includes('Assistant on website: Off')&&!uiMount.byText(tree,'Turn off')&&uiMount.byText(tree,'Turn on')?.props.disabled===true,'with Detent\'s switch off the customer sees Off and no Turn off button');
 detentOnly.render(staffProps);await settle();tree=detentOnly.render(staffProps);
 ok(!uiMount.byText(tree,'Turn off')&&!!uiMount.byText(tree,'Switch on for this customer'),'staff use the Detent switch instead');
 reply=state({on:false,reason:'customer',customer:{on:false,changed_at:'',changed_by:'',reason:''}});
 const ownOff=mountUi('src/components/AssistantSwitch.jsx','AssistantSwitch',{...ui,base44:{functions:{invoke}},formatDateTime});
 ownOff.render(staffProps);await settle();tree=ownOff.render(staffProps);
 ok(text(tree).includes('The customer has switched the assistant off')&&!text(tree).includes('You have switched'),'staff are told the customer switched it off, not "you"');
 // The visitor chat: a refused turn ends the conversation with one line and accepts nothing more.
 const win2={location:{origin:'https://engage-dev.example'}};win2.self=win2.top=win2;let stops=0;
 const refused=Object.assign(new Error('refused'),{response:{status:403,data:{error:'Sorry, this chat has been switched off.',switchedOff:true}}});
 const widget=mountUi('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:win2,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win2.location.origin,cn:()=>'',notifyOff(){},useVoiceConversation:()=>({phase:'idle',start(){},stop(){stops++;}}),useLiveVoiceConversation:()=>({phase:'idle',start(){},stop(){stops++;}}),base44:{functions:{invoke:async()=>{throw refused;}}}});
 const wprops={config:{greeting:'Hello',voiceEnabled:true,voiceReady:true},workspaceKey:'demo-key'};
 tree=widget.render(wprops);all(tree).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Are you open?'}});tree=widget.render(wprops);
 await all(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}}).catch(()=>{});tree=widget.render(wprops);
 ok(text(tree).split('Sorry, this chat has been switched off.').length===2,'the visitor sees the switched-off line once');
 ok(all(tree).find(n=>n.props['aria-label']==='Your question').props.disabled===true&&!all(tree).some(n=>n.type==='button'&&text(n)==='Start voice conversation'),'the chat and voice controls accept nothing more');
 ok(!all(tree).some(n=>n.props.role==='alert'),'no error box is shown');
 const confirmView=mountUi('src/components/AssistantSwitch.jsx','ConfirmSwitchOff',{...ui});let confirmed=null;const cprops={title:'Switch off?',detail:'Detail',busy:false,onConfirm:value=>{confirmed=value;},onCancel(){}};
 tree=confirmView.render(cprops);ok(all(tree)[0].props.role==='dialog'&&all(tree).some(n=>n.type==='Textarea'&&n.props['aria-label']==='Reason (optional)'),'the confirmation is a dialog with an optional reason');
 all(tree).find(n=>n.type==='Textarea').props.onChange({target:{value:'Closed today'}});tree=confirmView.render(cprops);uiMount.byText(tree,'Switch off').props.onClick();ok(confirmed==='Closed today','the reason typed is sent with the confirmation');
 console.log(switchChecks+' kill switch console and chat checks passed.');
}
// Spec v3.2 E1: Outlook-style calendar. Grid placement maths (including both BST changes), closed-hours shading, the mounted
// hours grid and the Calendar page's views, navigation and click-to-add, with seeded hours (Saturday shorter, Sunday closed),
// two bookings and one block.
{
 const z='Europe/London',hours=['1:09:00-17:00','2:09:00-17:00','3:09:00-17:00','4:09:00-17:00','5:09:00-17:00','6:10:00-16:00'];
 let e1=0;const ok=(value,label)=>{check(value,label);e1++;};
 const at=(start,end,key)=>{const p=calendarGrid.placement(start,end,key,z);return p&&[p.top,p.height].join('/');};
 ok(at('2026-12-08T10:00:00Z','2026-12-08T11:30:00Z','2026-12-08')==='600/90','a winter booking sits at its local time and length');
 ok(at('2026-03-28T09:00:00Z','2026-03-28T10:00:00Z','2026-03-28')==='540/60'&&at('2026-03-29T09:00:00Z','2026-03-29T10:00:00Z','2026-03-29')==='600/60','09:00 UTC moves from 09:00 to 10:00 on the grid when BST starts');
 ok(at('2026-10-24T09:00:00Z','2026-10-24T10:00:00Z','2026-10-24')==='600/60'&&at('2026-10-25T10:00:00Z','2026-10-25T11:00:00Z','2026-10-25')==='600/60','10:00 local is the same grid row either side of BST ending');
 ok(at('2026-03-29T00:30:00Z','2026-03-29T01:30:00Z','2026-03-29')==='30/120','a booking across the skipped hour runs from 00:30 GMT to 02:30 BST on the wall clock');
 ok(at('2026-10-25T00:30:00Z','2026-10-25T01:30:00Z','2026-10-25')==='90/60','a booking in the repeated hour keeps its real length');
 ok((calendarGrid.dayEnd('2026-03-29',z)-calendarGrid.dayStart('2026-03-29',z))/3600000===23&&(calendarGrid.dayEnd('2026-10-25',z)-calendarGrid.dayStart('2026-10-25',z))/3600000===25,'BST change days are 23 and 25 hours long');
 ok(new Date(calendarGrid.zonedToUtc('2026-03-29',600,z)).toISOString()==='2026-03-29T09:00:00.000Z'&&new Date(calendarGrid.zonedToUtc('2026-03-28',600,z)).toISOString()==='2026-03-28T10:00:00.000Z','a clicked 10:00 slot is saved as the right UTC time on both sides of BST starting');
 ok(new Date(calendarGrid.zonedToUtc('2026-10-25',90,z)).toISOString()==='2026-10-25T00:30:00.000Z','a repeated local time resolves to its first occurrence');
 ok(at('2026-12-07T23:00:00Z','2026-12-08T01:00:00Z','2026-12-07')==='1380/60'&&at('2026-12-07T23:00:00Z','2026-12-08T01:00:00Z','2026-12-08')==='0/60'&&at('2026-12-09T10:00:00Z','2026-12-09T11:00:00Z','2026-12-08')===null,'items crossing midnight are split across days and other days are untouched');
 const closed=key=>calendarGrid.closedRanges(calendarGrid.openRanges(key,hours,z,z)).map(r=>r.map(calendarGrid.clock).join('-')).join(',');
 ok(closed('2026-12-07')==='00:00-09:00,17:00-24:00'&&closed('2026-12-12')==='00:00-10:00,16:00-24:00'&&closed('2026-12-13')==='00:00-24:00','closed hours come from working hours, and a day with no hours is closed all day');
 ok(closed('2026-03-29')==='00:00-24:00'&&calendarGrid.openRanges('2026-03-30',hours,z,z)[0].join('-')==='540-1020','working hours stay 09:00 to 17:00 local after BST starts');
 ok(calendarGrid.openRanges('2026-12-07',hours,z,'America/New_York')[0].join('-')==='240-720','hours set in one timezone are shaded at the right time in another display timezone');
 ok(calendarGrid.viewDays('workweek','2026-12-10').join()==='2026-12-07,2026-12-08,2026-12-09,2026-12-10,2026-12-11'&&calendarGrid.viewDays('week','2026-12-13').length===7&&calendarGrid.viewDays('week','2026-12-13')[0]==='2026-12-07'&&calendarGrid.viewDays('day','2026-12-13').join()==='2026-12-13','Day, Work week and Week views show Monday-first days');
 ok(calendarGrid.monthMatrix('2026-12-15')[0][0]==='2026-11-30'&&calendarGrid.monthMatrix('2026-12-15').flat().length===42&&calendarGrid.addMonths('2027-01-31',1)==='2027-02-01','the month mini-calendar covers whole Monday-first weeks');
 ok(calendarGrid.statusTone({status:'Scheduled',reservation:'reserved'})==='confirmed'&&calendarGrid.statusTone({status:'New',reservation:'unknown'})==='awaiting'&&calendarGrid.statusTone({status:'Cancelled'})==='cancelled','bookings are coloured confirmed, awaiting confirmation or cancelled');
 ok(calendarGrid.nowMinutes('2026-12-07',z,Date.parse('2026-12-07T14:20:00Z'))===860&&calendarGrid.nowMinutes('2026-12-08',z,Date.parse('2026-12-07T14:20:00Z'))===null&&calendarGrid.nowMinutes('2026-07-01',z,Date.parse('2026-07-01T14:20:00Z'))===920,'the Today line uses local time, including BST');
 const cols=calendarGrid.layoutColumns([{top:600,height:60},{top:630,height:60},{top:700,height:10}]);
 ok(cols[0].columns===2&&cols[1].column===1&&cols[2].columns===1,'overlapping items sit side by side');
 const data={hours,timezone:z,displayTimezone:z,
  items:[{id:'b1',start:'2026-12-08T10:00:00.000Z',end:'2026-12-08T11:30:00.000Z',name:'Sarah Jones',service:'Initial consultation',status:'Scheduled',reservation:'reserved',provider:'internal'},{id:'b2',start:'2026-12-10T14:30:00.000Z',end:'2026-12-10T15:15:00.000Z',name:'Amira Khan',service:'Dress fitting',status:'New',reservation:'unknown',provider:'internal'},{id:'b3',start:'2026-12-11T11:00:00.000Z',end:'2026-12-11T12:00:00.000Z',name:'Old booking',service:'Callback',status:'Cancelled',provider:'internal'}],
  blocks:[{id:'k1',start:'2026-12-09T12:00:00.000Z',end:'2026-12-09T14:00:00.000Z',note:'Staff training',allDay:false}],
  pending:[{id:'l1',name:'Iris Bell',email:'iris@example.invalid',phone:'+447700900222',type:'Fitting',requested:'Saturday morning'}],
  availability:{slots:[{start:'2026-12-08T09:00:00.000Z',label:'Tuesday 8 December at 9am'}],busy:[{start:'2026-12-08T10:00:00.000Z',end:'2026-12-08T11:40:00.000Z'},{start:'2026-12-11T15:00:00.000Z',end:'2026-12-11T16:00:00.000Z'},{start:'2026-12-11T15:00:00.000Z',end:'2026-12-11T16:00:00.000Z'}]}};
 const opened=[],blocked=[],slots=[];
 const grid=calMount('src/components/calendar/CalendarGrid.jsx','CalendarGrid',{...calendarGrid});
 const days=calendarGrid.viewDays('week','2026-12-07');
 const gridTree=grid.render({days,data,zone:z,hoursZone:z,today:'2026-12-07',onSlot:slot=>slots.push(slot),onOpenBooking:item=>opened.push(item),onOpenBlock:block=>blocked.push(block)});
 const dayNode=key=>calNodes(gridTree).find(n=>n.props['data-day']===key),inDay=(key,kind)=>calNodes(dayNode(key)).filter(n=>n.props['data-kind']===kind);
 const sarah=inDay('2026-12-08','booking')[0],amira=inDay('2026-12-10','booking')[0],block=inDay('2026-12-09','block')[0];
 ok(sarah.props['data-top']===600&&sarah.props['data-height']===90&&sarah.props.style.top==='480px'&&sarah.props.style.height==='72px'&&sarah.props['data-tone']==='confirmed'&&calWords(sarah).includes('Sarah Jones')&&calWords(sarah).includes('Initial consultation'),'the confirmed booking is drawn on Tuesday 10:00 to 11:30 with name and service');
 ok(amira.props['data-top']===870&&amira.props['data-height']===45&&amira.props['data-tone']==='awaiting'&&calWords(amira).includes('Dress fitting'),'the awaiting booking is drawn on Thursday 14:30 to 15:15');
 ok(block.props['data-top']===720&&block.props['data-height']===120&&block.props.className.includes('ep-cal-blocked')&&calWords(block).includes('Staff training'),'blocked time is a hatched block on Wednesday 12:00 to 14:00');
 const cancelled=inDay('2026-12-11','booking')[0],busy=inDay('2026-12-11','busy');
 ok(cancelled.props['data-tone']==='cancelled'&&cancelled.props.className.includes('ep-cal-cancelled'),'a cancelled booking is still drawn, faded');
 ok(busy.length===1&&busy[0].props['data-top']===900&&calWords(busy[0])==='Busy'&&!inDay('2026-12-08','busy').length,'connected-calendar busy time is grey with no details, and a booking\'s own hold is not drawn twice');
 const closedNodes=key=>calNodes(dayNode(key)).filter(n=>n.props['data-closed']).map(n=>n.props['data-closed']).join(',');
 ok(closedNodes('2026-12-13')==='00:00-24:00'&&closedNodes('2026-12-12')==='00:00-10:00,16:00-24:00'&&closedNodes('2026-12-07')==='00:00-09:00,17:00-24:00','closed hours are shaded from working hours, with Sunday closed all day');
 ok(calWords(calNodes(gridTree).find(n=>n.props.role==='columnheader'&&calWords(n).includes('13/12'))).includes('Closed'),'a closed day is labelled in its header');
 sarah.props.onClick();block.props.onClick();
 ok(opened[0]?.id==='b1'&&blocked[0]?.id==='k1','clicking a booking opens it and clicking blocked time opens the block');
 calNodes(dayNode('2026-12-07')).find(n=>n.props.className==='ep-cal-hit').props.onClick({clientY:100+11*48+20,currentTarget:{getBoundingClientRect:()=>({top:100})}});
 ok(slots[0]?.key==='2026-12-07'&&slots[0].minutes===660&&slots[0].displayLocal==='2026-12-07T11:00'&&slots[0].hoursLocal==='2026-12-07T11:00'&&slots[0].hoursEndLocal==='2026-12-07T12:00','clicking an empty slot offers that half hour');
 const panelCalls=[];const panelView=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async(name,body)=>{panelCalls.push(body);return {data};}}}});
 const ws={id:'tenant-cal',display_timezone:z};let panel=panelView.render({workspace:ws});await flush();panel=panelView.render({workspace:ws});
 const gridProps=()=>calNodes(panel).find(n=>n.type==='CalendarGrid').props,press=label=>{calNodes(panel).find(n=>(n.type==='Button'||n.type==='button')&&calWords(n)===label).props.onClick();panel=panelView.render({workspace:ws});};
 const first=gridProps().days;
 ok(first.length===7&&calendarGrid.weekdayOf(first[0])===1&&gridProps().zone===z&&gridProps().hoursZone===z&&calNodes(panel).some(n=>n.type==='MiniMonth')&&calNodes(panel).some(n=>n.type==='CalendarLegend'),'the Calendar page opens on the Week view with the month mini-calendar and key');
 // Release candidate 2: the first free time is called that, and a request awaiting confirmation shows its type, the
 // requested time and links to contact the visitor.
 ok(calWords(panel).includes('Next free time visitors can book: Tuesday 8 December at 9am')&&!calWords(panel).includes('Next callback'),'the Calendar shows the next free time, not "Next callback"');
 const pendingRow=calNodes(panel).find(n=>n.props?.['aria-label']==='Awaiting confirmation: Iris Bell');
 ok(pendingRow&&calWords(pendingRow).includes('Fitting · Requested: Saturday morning')&&calNodes(pendingRow).some(n=>n.type==='a'&&n.props.href==='mailto:iris@example.invalid')&&calNodes(pendingRow).some(n=>n.type==='a'&&n.props.href==='tel:+447700900222'),'a pending request shows its name, type, requested time and contact links');
 const from=Date.parse(panelCalls[0].from),to=Date.parse(panelCalls[0].to);
 ok(panelCalls[0].action==='list'&&from<=calendarGrid.dayStart(first[0],z)&&to>=calendarGrid.dayEnd(first[6],z)&&to-from<=31*86400000,'the page loads every shown day within the 31-day list limit');
 // v0.7 guide: the green line is the next free time a visitor can book, not the next booked callback.
 {const freeView=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:{...data,availability:{slots:[{label:'Tuesday 8 December at 10.45am'}]}}})}}});
  freeView.render({workspace:ws});await flush();const text=calWords(freeView.render({workspace:ws}));
  ok(text.includes('Next free time visitors can book: Tuesday 8 December at 10.45am')&&!text.includes('Next callback'),'the calendar names the next free time, not a booked callback');}
 press('Work week');ok(gridProps().days.length===5&&gridProps().days[0]===first[0],'Work week shows Monday to Friday');
 press('Day');const day=gridProps().days[0];press('Next');ok(gridProps().days.length===1&&gridProps().days[0]===calendarGrid.addDays(day,1),'Day view and Next move one day');
 press('Previous');press('Previous');ok(gridProps().days[0]===calendarGrid.addDays(day,-1),'Previous moves back');
 calNodes(panel).find(n=>n.type==='MiniMonth').props.onPick('2027-01-15');panel=panelView.render({workspace:ws});ok(gridProps().days[0]==='2027-01-15','the mini-calendar jumps to a date');
 press('Today');ok(gridProps().days[0]===calendarGrid.dayKeyOf(Date.now(),z),'Today returns to the current day');
 gridProps().onSlot(slots[0]);panel=panelView.render({workspace:ws});ok(calWords(panel).includes('07/12/2026 at 11:00'),'an empty-slot click asks whether to add a booking or block time');
 press('New booking');const bookingNode=calNodes(panel).find(n=>n.type?.name==='BookingDialog');ok(bookingNode?.props.lead.localStart==='2026-12-07T11:00'&&bookingNode.props.timezone===z,'New booking opens the booking form at the clicked time');
 // Release candidate 2: a confirmation the connected calendar did not take is shown to staff, not reported as booked.
 ok(bookingNode.props.provider==='internal','the booking form is told which calendar it books into');
 await bookingNode.props.onSaved({id:'x'},'Outlook shows that time as busy, so nothing was booked. The request is still awaiting confirmation. Choose another time.');await flush();panel=panelView.render({workspace:ws});
 ok(calWords(panel).includes('Outlook shows that time as busy, so nothing was booked.')&&!calWords(panel).includes('Booking confirmed.'),'staff see why the calendar did not take the booking');
 gridProps().onSlot(slots[0]);panel=panelView.render({workspace:ws});press('New booking');
 calNodes(panel).find(n=>n.type?.name==='BookingDialog').props.onClose();panel=panelView.render({workspace:ws});gridProps().onSlot(slots[0]);panel=panelView.render({workspace:ws});press('Block time');
 const blockNode=calNodes(panel).find(n=>n.type?.name==='UnavailableDialog');ok(blockNode?.props.initial.date==='2026-12-07'&&blockNode.props.initial.start==='11:00'&&blockNode.props.initial.end==='12:00','Block time opens the unavailable-time form for that hour');
 blockNode.props.onClose();panel=panelView.render({workspace:ws});gridProps().onOpenBooking(data.items[2]);panel=panelView.render({workspace:ws});
 ok(calWords(panel).includes('Cancelled')&&!calNodes(panel).some(n=>n.type==='Button'&&calWords(n)==='Cancel booking'),'a cancelled booking opens without a second cancel action');
 gridProps().onOpenBooking(data.items[0]);panel=panelView.render({workspace:ws});press('Cancel booking');press('Confirm cancellation');await flush();
 ok(panelCalls.some(body=>body.action==='cancel'&&body.bookingId==='b1'),'the existing cancel action still works from a booking opened on the grid');
 gridProps().onOpenBlock(data.blocks[0]);panel=panelView.render({workspace:ws});press('Remove block');await flush();
 ok(panelCalls.some(body=>body.action==='unblock'&&body.blockId==='k1'),'the existing remove-block action still works from blocked time on the grid');
 // 09/12 move a booking: a confirmed future booking opened on the grid offers Move booking, which opens the move window
 // for it; a past or cancelled booking does not. The window itself loads only free times and sends one request key.
 {const soon=new Date(Date.now()+3*86400000).toISOString(),moveData={...data,items:[...data.items,{id:'b4',start:soon,end:new Date(Date.parse(soon)+1800000).toISOString(),name:'Nadia Patel',service:'Fitting',status:'Scheduled',reservation:'reserved',provider:'outlook',timezone:z,movedFrom:'2026-12-01T10:00:00.000Z'}]};
  const moveView=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:moveData})}}});
  let mv=moveView.render({workspace:ws});await flush();mv=moveView.render({workspace:ws});
  const moveGrid=()=>calNodes(mv).find(n=>n.type==='CalendarGrid').props,hasMove=()=>calNodes(mv).some(n=>n.type==='Button'&&calWords(n)==='Move booking');
  moveGrid().onOpenBooking(moveData.items[0]);mv=moveView.render({workspace:ws});ok(!hasMove(),'a booking whose time has passed offers no Move booking');
  moveGrid().onOpenBooking(moveData.items[2]);mv=moveView.render({workspace:ws});ok(!hasMove(),'a cancelled booking offers no Move booking');
  moveGrid().onOpenBooking(moveData.items[3]);mv=moveView.render({workspace:ws});
  ok(hasMove()&&calWords(mv).includes('Moved from 01/12/2026 10:00'),'a confirmed future booking offers Move booking and says where it was moved from');
  calNodes(mv).find(n=>n.type==='Button'&&calWords(n)==='Move booking').props.onClick();mv=moveView.render({workspace:ws});
  const moveNode=calNodes(mv).find(n=>n.type==='MoveBookingDialog');
  ok(typeof moveNode?.props.returnFocus==='function','Calendar gives the move window a way back to the booking for focus');
  ok(moveNode?.props.booking.id==='b4'&&moveNode.props.booking.start===soon&&moveNode.props.booking.timezone===z,'Move booking opens the move window for that booking');
  await moveNode.props.onMoved({id:'b4'},'Booking moved to Friday 11 December at 14:00. Outlook has been updated.');await flush();mv=moveView.render({workspace:ws});
  ok(calWords(mv).includes('Booking moved to Friday 11 December at 14:00. Outlook has been updated.')&&!calNodes(mv).some(n=>n.type==='MoveBookingDialog'),'after a move the Calendar says what happened and closes the window');
  // Booking move delivery audit: the booking window of a moved booking gives the move email's status, not the old
  // confirmation; Detent staff see no Move booking; Contacted still holding its time can move; no reservation cannot.
  const auditData={...data,items:[{...moveData.items[3],id:'b5',moveEmail:'sent',emailState:'sent'},{...moveData.items[3],id:'b6',movedFrom:'',status:'Contacted'},{...moveData.items[3],id:'b7',movedFrom:'',reservation:''},{...moveData.items[3],id:'b8',moveEmail:'failed',emailState:'sent'}]};
  const auditView=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:auditData})}}});
  const openIn=async(props,item)=>{let t=auditView.render(props);await flush();t=auditView.render(props);calNodes(t).find(n=>n.type==='CalendarGrid').props.onOpenBooking(item);return auditView.render(props);};
  const moveIn=t=>calNodes(t).some(n=>n.type==='Button'&&calWords(n)==='Move booking');
  let at=await openIn({workspace:ws},auditData.items[0]);
  ok(calWords(at).includes('New time emailed to the visitor')&&!calWords(at).includes('Confirmation email sent')&&!calNodes(at).some(n=>n.type==='Button'&&calWords(n)==='Send confirmation'),'a moved booking shows the move email status, not the old confirmation');
  at=await openIn({workspace:ws},auditData.items[3]);ok(calWords(at).includes('The email of the new time failed, so let the visitor know'),'a failed move email is shown on the booking');
  at=await openIn({workspace:ws},auditData.items[1]);ok(moveIn(at),'a Contacted booking still holding its time offers Move booking');
  at=await openIn({workspace:ws},auditData.items[2]);ok(!moveIn(at),'a booking with no reservation offers no Move booking');
  at=await openIn({workspace:ws,staff:true},auditData.items[1]);ok(!moveIn(at),'Detent staff do not see Move booking on Calendar');
  // Build six, the Move booking switch: switched off, Calendar hides Move booking and says why instead of showing a
  // disabled button; the Moving bookings card shows the switch (read-only for Detent staff); saving it applies at once.
  {const OFF='Move booking is switched off for this workspace. An owner or admin can switch it on in Calendar, under Moving bookings.';
   const offData={...auditData,moveEnabled:false,moveChanged:{at:'2026-12-15T10:00:00.000Z',by:'owner@example.invalid'}};
   const offView=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:offData})}}});
   const changes=[];const offProps={workspace:ws,onWorkspaceChange:next=>changes.push(next)};
   let off=offView.render(offProps);await flush();off=offView.render(offProps);calNodes(off).find(n=>n.type==='CalendarGrid').props.onOpenBooking(offData.items[1]);off=offView.render(offProps);
   ok(!moveIn(off)&&!calNodes(off).some(n=>n.type==='Button'&&n.props.disabled&&/Move/.test(calWords(n)))&&calWords(off).includes(OFF),'switched off: a movable booking on Calendar offers no Move booking, not even a disabled one, and says why');
   const card=calNodes(off).find(n=>n.type==='BookingMoveSwitch');
   ok(card?.props.enabled===false&&card.props.readOnly===false&&card.props.changed?.by==='owner@example.invalid','Calendar shows the Moving bookings switch, off, for the business to change, with who changed it');
   await card.props.onSaved(true,{at:'2026-12-15T11:00:00.000Z',by:'owner@example.invalid'});off=offView.render(offProps);
   ok(moveIn(off)&&!calWords(off).includes(OFF)&&calNodes(off).find(n=>n.type==='BookingMoveSwitch')?.props.enabled===true,'switching it back on offers Move booking again at once');
   ok(changes.at(-1)?.booking_move_enabled===true&&changes.at(-1)?.id===ws.id,'the console\'s copy of the workspace is updated, so Leads follows the switch');
   // 15/12/2026 QA, item 2, and auditor N1 on Calendar: the reason's link closes the booking window to go to the switch;
   // a move window refused because the switch went off elsewhere hides Move booking here and updates the console.
   await card.props.onSaved(false,{at:'2026-12-15T11:30:00.000Z',by:'owner@example.invalid'});off=offView.render(offProps);calNodes(off).find(n=>n.type==='CalendarGrid').props.onOpenBooking(offData.items[1]);off=offView.render(offProps);
   const reasonLink=calNodes(off).find(n=>n.type==='MoveSwitchLink');
   ok(reasonLink?.props.canChange===true&&reasonLink.props.onCalendar===true&&calWords(reasonLink)==='Moving bookings','on Calendar "Moving bookings" in the reason is a same-page link to the switch');
   reasonLink.props.onGo();off=offView.render(offProps);
   ok(calNodes(off).find(n=>n.type==='Dialog'&&n.props.open===false&&calNodes(n).some(c=>typeof c.props?.onCloseAutoFocus==='function'))!==undefined&&!calWords(off).includes(OFF),'the link closes the booking window, which then hands focus to the switch rather than the booking');
   await card.props.onSaved(true,{at:'2026-12-15T11:40:00.000Z',by:'owner@example.invalid'});off=offView.render(offProps);calNodes(off).find(n=>n.type==='CalendarGrid').props.onOpenBooking(offData.items[1]);off=offView.render(offProps);
   calNodes(off).find(n=>n.type==='Button'&&calWords(n)==='Move booking').props.onClick();off=offView.render(offProps);
   calNodes(off).find(n=>n.type==='MoveBookingDialog').props.onSwitchedOff();off=offView.render(offProps);
   ok(calNodes(off).find(n=>n.type==='BookingMoveSwitch')?.props.enabled===false&&changes.at(-1)?.booking_move_enabled===false,'N1: a move window refused because the switch went off elsewhere switches Calendar and the console off at once');
   const staffOff=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:offData})}}});
   let so=staffOff.render({workspace:ws,staff:true});await flush();so=staffOff.render({workspace:ws,staff:true});
   ok(calNodes(so).find(n=>n.type==='BookingMoveSwitch')?.props.readOnly===true,'Detent staff see the switch on Calendar read-only');
   // Before the list answer says, the workspace record decides: an explicit false is off, a missing setting is on.
   const early=mount('src/components/calendar/CalendarPanel.jsx','InternalCalendar',{...components,CallbackSettings:'CallbackSettings',base44:{functions:{invoke:async()=>({data:auditData})}}});
   let ea=early.render({workspace:{...ws,booking_move_enabled:false}});await flush();ea=early.render({workspace:{...ws,booking_move_enabled:false}});calNodes(ea).find(n=>n.type==='CalendarGrid').props.onOpenBooking(auditData.items[1]);ea=early.render({workspace:{...ws,booking_move_enabled:false}});
   ok(!moveIn(ea)&&calWords(ea).includes(OFF)&&calNodes(ea).find(n=>n.type==='BookingMoveSwitch')?.props.enabled===false,'a workspace saved with the switch off hides Move booking');}
  // The switch itself: labelled, explained in one line, saved through the calendar, refused changes shown as an alert.
  {const sent=[];const savedWith=[];let refuse='';
   const switchView=mount('src/components/calendar/BookingMoveSwitch.jsx','BookingMoveSwitch',{Switch:'Switch',base44:{functions:{invoke:async(name,body)=>{sent.push({name,...body});if(refuse)throw Object.assign(new Error('Request failed'),{response:{data:{error:refuse}}});return {data:{enabled:body.on,changed:{at:'2026-12-15T12:00:00.000Z',by:'owner@example.invalid'}}};}}}});
   const sp={workspace:ws,enabled:true,changed:{at:'2026-12-14T09:30:00.000Z',by:'admin@example.invalid'},onSaved:(enabled,changed)=>savedWith.push({enabled,changed})};
   // Changed (15/12/2026 QA, item 3): the switch was a 16px checkbox given role="switch", and this test asserted exactly
   // that (an input of type checkbox), so it was wrong once the console's own Switch component (src/components/ui/
   // switch.jsx, a Radix switch) is used. It now checks the Switch, its name and the 44px clickable label.
   let st=switchView.render(sp);const input=()=>calNodes(st).find(n=>n.type==='Switch');
   const nameNode=()=>calNodes(st).find(n=>n.props?.id===input()?.props['aria-labelledby']);
   const label=()=>calNodes(st).find(n=>n.type==='label'&&n.props.htmlFor===input()?.props.id);
   ok(input()?.props.checked===true&&!input().props.disabled&&!calNodes(st).some(n=>n.type==='input')&&calWords(nameNode())==='Let your team move bookings'&&calWords(st).includes('Moving bookings'),'the switch is the console\'s Switch component, named "Let your team move bookings", on by default');
   ok(/\bmin-h-11\b/.test(label()?.props.className||'')&&/cursor-pointer/.test(label().props.className)&&calNodes(label()).includes(input()),'the whole label is clickable (it holds the switch) and at least 44px tall');
   ok(calWords(st).includes('Owners and admins can move a confirmed booking to another free time, and the visitor is emailed the new time.')&&calWords(st).includes('Last changed 14/12/2026 09:30 by admin@example.invalid.'),'the switch explains itself in one line and says who changed it last, in UK dates');
   ok(input().props['aria-describedby']&&calNodes(st).some(n=>n.props?.id===input().props['aria-describedby']),'the explanation is linked to the switch for screen readers');
   await input().props.onCheckedChange(false);st=switchView.render(sp);
   ok(sent.at(-1)?.name==='manageInternalCalendar'&&sent.at(-1).action==='setMoveSwitch'&&sent.at(-1).on===false&&sent.at(-1).workspaceId===ws.id,'switching it off is saved through the calendar');
   // Changed (15/12/2026 QA, item 1): the confirmation was "Saved." plus the same sentence as the Off line directly above
   // it, so the card said it twice. The test asserted that duplicated wording, so it was wrong; the confirmation is
   // now just "Saved." and the effect is said once, by the On or Off line.
   const notice=()=>calNodes(st).find(n=>n.props?.role==='status');
   st=switchView.render({...sp,enabled:false});
   ok(savedWith.at(-1)?.enabled===false&&calWords(notice())==='Saved.'&&calWords(st).split('Move booking is hidden on Calendar and Leads, and no booking can be moved.').length===2,'the change is passed on and confirmed with just "Saved.", and the effect is said once');
   refuse='Only the business\'s owner or an admin can switch moving bookings on or off.';
   await input().props.onCheckedChange(false);st=switchView.render(sp);
   ok(calNodes(st).some(n=>n.props?.role==='alert'&&calWords(n)===refuse)&&savedWith.length===1,'a refused change is shown as an alert and nothing is passed on');
   refuse='';
   await input().props.onCheckedChange(true);st=switchView.render({...sp,enabled:true});
   ok(savedWith.at(-1)?.enabled===true&&calWords(notice())==='Saved.'&&calWords(st).split('Move booking is offered on Calendar and Leads').length===2,'switching it back on is confirmed with just "Saved." too');
   const ro=mount('src/components/calendar/BookingMoveSwitch.jsx','BookingMoveSwitch',{Switch:'Switch',base44:{functions:{invoke:async()=>assert.fail('read-only never saves')}}});
   const rt=ro.render({workspace:ws,enabled:false,readOnly:true});const roInput=calNodes(rt).find(n=>n.type==='Switch');
   ok(roInput?.props.disabled===true&&roInput.props.checked===false&&calWords(rt).includes('This is the customer\'s choice. Only the business\'s owner or an admin can change it.')&&calWords(rt).includes('Off: Move booking is hidden on Calendar and Leads'),'read-only (Detent staff): the switch shows the customer\'s setting, cannot be changed and says why');}
  const calls=[];let movedMessage='';
  const times={timezone:z,zone:'UK time',date:'2030-01-07',current:{label:'Monday 7 January at 11:00'},times:[{start:'2030-01-08T14:00:00.000Z',label:'Tuesday 8 January at 14:00'},{start:'2030-01-08T15:00:00.000Z',label:'Tuesday 8 January at 15:00'}]};
  const windowView=mount('src/components/calendar/MoveBookingDialog.jsx','MoveBookingDialog',{...components,base44:{functions:{invoke:async(name,body)=>{calls.push({name,...body});return {data:body.action==='move'?{booking:{id:'b4'},message:'Booking moved.'}:times};}}}});
  const wp={workspace:ws,booking:{id:'b4',start:'2030-01-07T11:00:00.000Z',timezone:z,name:'Nadia Patel'},onClose(){},onMoved:(_b,message)=>{movedMessage=message;}};
  let wt=windowView.render(wp);
  // Changed (booking move code audit, item 1): the first request leaves the day to the server, which picks the
  // booking's own day in the calendar's time zone; the window then shows that day.
  ok(calWords(wt).includes('Checking the current time…')&&!calWords(wt).includes('Now booked for its current time'),'while loading, the window says it is checking the current time');
  await flush();wt=windowView.render(wp);await flush();wt=windowView.render(wp);
  ok(calls[0]?.name==='manageInternalCalendar'&&calls[0].action==='moveTimes'&&calls[0].bookingId==='b4'&&calls[0].date===''&&calNodes(wt).find(n=>n.type==='input'&&n.props.type==='date')?.props.value==='2030-01-07'&&calWords(wt).includes('Now booked for Monday 7 January at 11:00 UK time.'),'the move window loads the free times for the booking\'s own day in the calendar\'s zone');
  // Follow-up (coordinator): the first answer sets the day the server chose, which must not ask for that day again.
  await flush();wt=windowView.render(wp);await flush();
  ok(calls.filter(c=>c.action==='moveTimes').length===1,'opening the move window asks for the free times exactly once');
  ok(calWords(wt).includes('The visitor is emailed the new time straight away. Agree it with them first if you can. A booking in a connected Outlook or Google diary is moved there too.'),'the window says the visitor is emailed straight away');
  // Changed (browser QA, item 7): the free times are a radio group (role radio, aria-checked) with one Tab stop and
  // arrow keys, instead of a toggle button (aria-pressed) per time.
  const picks=calNodes(wt).filter(n=>n.type==='button'&&n.props.role==='radio'),go=()=>calNodes(wt).find(n=>n.type==='Button'&&n.props.variant!=='outline');
  ok(picks.map(calWords).join()==='14:00,15:00'&&go().props.disabled&&calWords(go())==='Move booking','only the free times are offered, and nothing moves until one is chosen');
  ok(calNodes(wt).some(n=>n.props?.role==='radiogroup')&&picks.map(n=>n.props.tabIndex).join()==='0,-1'&&picks.every(n=>n.props['aria-checked']===false),'the free times are one radio group with a single Tab stop');
  picks[0].props.onKeyDown({key:'ArrowRight',preventDefault(){}});wt=windowView.render(wp);
  let radios=calNodes(wt).filter(n=>n.type==='button'&&n.props.role==='radio');
  ok(radios[1].props['aria-checked']===true&&radios.map(n=>n.props.tabIndex).join()==='-1,0','an arrow key chooses the next free time and moves the Tab stop to it');
  radios[1].props.onKeyDown({key:'ArrowRight',preventDefault(){}});wt=windowView.render(wp);radios=calNodes(wt).filter(n=>n.type==='button'&&n.props.role==='radio');
  ok(radios[0].props['aria-checked']===true,'the arrow keys wrap round');
  picks[0].props.onClick();wt=windowView.render(wp);
  ok(calWords(go())==='Move to Tue 8 Jan, 14:00','once a time is chosen the button names it');
  const button=go();button.props.onClick();button.props.onClick();await flush();
  const sent=calls.filter(c=>c.action==='move');
  // Changed (booking move code audit, item 4): the click handler no longer reads a stale busy flag, so a double click
  // sends exactly one request (it used to allow two with the same key).
  ok(sent.length===1&&sent[0].start==='2030-01-08T14:00:00.000Z'&&sent[0].date==='2030-01-07'&&/^[0-9a-f-]{36}$/.test(sent[0].idempotencyKey)&&movedMessage==='Booking moved.','a double click sends exactly one request');
  // Browser QA item 3: closing the window (Escape, Keep current time or a move) hands focus back to the opener.
  {let back=0,prevented=false;const fv=windowView.render({...wp,returnFocus:()=>{back++;}});
   calNodes(fv).find(n=>n.type==='DialogContent').props.onCloseAutoFocus({preventDefault(){prevented=true;}});
   ok(back===1&&prevented,'closing the move window returns focus to its opener');}
  // An earlier day's answer arriving after a later day's is ignored.
  const pending=[];const raceView=mount('src/components/calendar/MoveBookingDialog.jsx','MoveBookingDialog',{...components,base44:{functions:{invoke:(name,body)=>new Promise(resolve=>pending.push({body,resolve}))}}});
  let rt=raceView.render(wp);await flush();
  pending.shift().resolve({data:times});await flush();rt=raceView.render(wp);await flush();
  calNodes(rt).find(n=>n.type==='input'&&n.props.type==='date').props.onChange({target:{value:'2030-01-09'}});rt=raceView.render(wp);await flush();
  calNodes(rt).find(n=>n.type==='input'&&n.props.type==='date').props.onChange({target:{value:'2030-01-10'}});rt=raceView.render(wp);await flush();
  const byDay=day=>pending.find(p=>p.body.date===day);
  byDay('2030-01-10').resolve({data:{...times,date:'2030-01-10',times:[{start:'2030-01-10T09:00:00.000Z',label:'Thursday 10 January at 09:00'}]}});await flush();
  byDay('2030-01-09').resolve({data:{...times,date:'2030-01-09',times:[{start:'2030-01-09T16:00:00.000Z',label:'Wednesday 9 January at 16:00'}]}});await flush();rt=raceView.render(wp);
  ok(calNodes(rt).filter(n=>n.type==='button'&&n.props.role==='radio').map(calWords).join()==='09:00','a late answer for an earlier day does not replace the chosen day\'s times');
  // 1e0e2d3 follow-up: day X shown, Y chosen, then X again before Y's times arrive: X is asked for again and Y's late
  // answer is dropped, so Y's times never show under X.
  {const queue=[];const backView=mount('src/components/calendar/MoveBookingDialog.jsx','MoveBookingDialog',{...components,base44:{functions:{invoke:(name,body)=>new Promise(resolve=>queue.push({body,resolve}))}}});
   let bt=backView.render(wp);await flush();queue.shift().resolve({data:times});await flush();bt=backView.render(wp);await flush();bt=backView.render(wp);
   const dayInput=()=>calNodes(bt).find(n=>n.type==='input'&&n.props.type==='date');
   dayInput().props.onChange({target:{value:'2030-01-09'}});bt=backView.render(wp);await flush();
   dayInput().props.onChange({target:{value:'2030-01-07'}});bt=backView.render(wp);await flush();
   const again=queue.find(p=>p.body.date==='2030-01-07'),late=queue.find(p=>p.body.date==='2030-01-09');
   late?.resolve({data:{...times,date:'2030-01-09',times:[{start:'2030-01-09T16:00:00.000Z',label:'Wednesday 9 January at 16:00'}]}});await flush();bt=backView.render(wp);
   const shownLate=calNodes(bt).filter(n=>n.type==='button'&&n.props.role==='radio').map(calWords).join();
   again?.resolve({data:times});await flush();bt=backView.render(wp);await flush();bt=backView.render(wp);
   ok(!!again&&!!late&&shownLate!=='16:00'&&dayInput().props.value==='2030-01-07'&&calNodes(bt).filter(n=>n.type==='button'&&n.props.role==='radio').map(calWords).join()==='14:00,15:00','choosing a day, then the shown day again before the answer, never shows the other day\'s times');}
  // A failed load shows the error, not "No free times on this day".
  const failView=mount('src/components/calendar/MoveBookingDialog.jsx','MoveBookingDialog',{...components,base44:{functions:{invoke:async()=>{throw Object.assign(Error('x'),{response:{data:{error:'Outlook could not be checked, so nothing has changed. Try again in a few minutes.'}}});}}}});
  let ft=failView.render(wp);await flush();ft=failView.render(wp);
  ok(calWords(ft).includes('Outlook could not be checked')&&!calWords(ft).includes('No free times on this day'),'a failed load shows its error and not "No free times"');}
 console.log(e1+' Outlook-style calendar checks passed.');
}
// v0.7 Proactive messages page (Growth group): list with results per A/B version, templates, editor, on/off and the
// preview on the business's own website. Mounted with the shared helper; every action goes to manageProactiveMessages.
{
 const ui=await import('./helpers/ui-mount.mjs');
 let proactiveChecks=0;const pcheck=(value,label)=>{assert.ok(value,label);proactiveChecks++;};
 const conditions={url:{label:'Page URL',ops:['equals','contains','starts_with','pattern'],value:'text',group:'Page'},time_on_page:{label:'Time on page (seconds)',ops:['gte'],value:'number',max:3600,group:'Behaviour'},device:{label:'Device',ops:['is'],value:['mobile','tablet','desktop'],group:'Visitor'}};
 const saved={id:'m1',name:'Pricing page help',enabled:true,priority:1,revision:2,text_a:'Questions about {{page_title}}?',text_b:'Hello from {{business_name}}',ab_test:true,quick_replies:['Which option suits me?'],voice_invite:true,journey_label:'Book a fitting',match:'all',
  conditions:[{type:'url',op:'contains',value:'pricing'},{type:'time_on_page',op:'gte',value:20}],once_per_visitor:false,once_per_session:true,cooldown_days:3,
  stats:{a:{impressions:10,opens:4,replies:2,leads:1},b:{impressions:8,opens:2,replies:1,leads:0}}};
 const listed={messages:[saved],templates:[{key:'pricing-help',name:'Pricing page help'},{key:'exit-intent',name:'Exit intent: before you go'}],conditions,operators:{contains:'contains',gte:'at least',is:'is',equals:'is',starts_with:'starts with',pattern:'matches pattern (* means anything)'},values:{mobile:'Mobile'},tokens:['{{page_title}}','{{business_name}}','{{first_name|there}}'],
  limits:{messages:20,quickReplies:4,conditions:12,cooldownDays:365,priority:999},routes:[{id:'r1',label:'Book a fitting'}],websiteUrl:'https://acme.example',businessName:'Acme Bridal',configBytes:812,configBudget:5120};
 const calls=[];
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='template')return {data:{draft:{name:'Exit intent: before you go',text_a:'Before you go?',conditions:[{type:'time_on_page',op:'gte',value:5}],enabled:false}}};return {data:{...listed,message:body.action==='toggle'?'Message turned off.':''}};};
 const icons=Object.fromEntries(['Eye','Info','Loader2','Pencil','Plus','Power','Trash2'].map(name=>[name,name]));
 const panel=ui.mount('src/components/proactive/ProactiveMessagesPanel.jsx','ProactiveMessagesPanel',{...icons,Button:'Button',Textarea:'Textarea',base44:{functions:{invoke}},window:{confirm:()=>true,addEventListener(){},removeEventListener(){}}});
 const props={workspace:{id:'tenant-a'}};
 let tree=panel.render(props);
 pcheck(ui.words(tree).includes('Loading proactive messages'),'the page shows it is loading');
 await ui.flush();tree=panel.render(props);
 pcheck(calls[0].name==='manageProactiveMessages'&&calls[0].body.action==='list'&&calls[0].body.workspaceId==='tenant-a','the list is read for this workspace only');
 const text=ui.words(tree);
 pcheck(text.includes('Pricing page help')&&text.includes('B: Hello from {{business_name}}'),'each message shows its name and both A/B versions');
 pcheck(text.includes('All of: ')&&text.includes('Page URL contains "pricing"')&&text.includes('Time on page (seconds) at least 20'),'conditions read as plain sentences');
 pcheck(text.includes('Starts journey: Book a fitting')&&text.includes('Voice invitation')&&text.includes('Once per visit')&&text.includes('Waits 3 days'),'journey, voice invitation and frequency caps are listed');
 const stats=ui.nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='Stats');
 const statsText=ui.words(stats.type(stats.props));
 pcheck(statsText.includes('10')&&statsText.includes('4 (40%)')&&statsText.includes('8')&&statsText.includes('2 (25%)'),'impressions, opens, replies and leads per version');
 pcheck(text.includes('Settings sent to your website: 0.79 KB.'),'the configuration size is shown');
 pcheck(text.includes('copy the code from Add to website again'),'businesses with older website code are told to update it');
 await ui.byText(tree,'Turn off').props.onClick();tree=panel.render(props);
 pcheck(calls.at(-1).body.action==='toggle'&&calls.at(-1).body.enabled===false&&calls.at(-1).body.expectedRevision===2,'turning off sends the revision it was based on');
 pcheck(ui.words(tree).includes('Message turned off.'),'the result is confirmed');
 ui.byText(tree,'Preview').props.onClick();tree=panel.render(props);
 const preview=ui.nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='Preview');
 const previewTree=preview.type(preview.props);
 const frame=ui.nodes(previewTree).find(n=>n.type==='iframe');
 pcheck(frame.props.src==='https://acme.example'&&frame.props.sandbox==='','the preview shows the business website in a sandboxed frame');
 pcheck(ui.words(previewTree).includes('Questions about Your page title?')&&ui.words(previewTree).includes('Talk by voice'),'tokens are filled with sample values in the preview');
 const select=ui.nodes(tree).find(n=>n.type==='select'&&n.props['aria-label']==='Start from a template');
 select.props.onChange({target:{value:'exit-intent'}});tree=panel.render(props);
 await ui.byText(tree,'Use template').props.onClick();tree=panel.render(props);
 const editor=ui.nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='Editor');
 pcheck(editor&&editor.props.draft.name==='Exit intent: before you go'&&editor.props.draft.enabled===false,'a template opens in the editor, switched off until saved');
 const editorTree=editor.type(editor.props);
 pcheck(ui.words(editorTree).includes('All of these are true (AND)')&&ui.words(editorTree).includes('Any of these is true (OR)'),'conditions combine with AND or OR');
 pcheck(ui.words(editorTree).includes('the microphone only starts when they press the voice button'),'the voice invitation never starts the microphone');
 pcheck(ui.nodes(editorTree).some(n=>n.type==='option'&&ui.words(n)==='Book a fitting'),'a published Conversation Web journey can be chosen');
 await editor.props.onSave();
 pcheck(calls.at(-1).body.action==='save'&&calls.at(-1).body.message.text_a==='Before you go?'&&Array.isArray(calls.at(-1).body.message.quick_replies),'saving sends the message settings');
 const exported=ui.mount('src/components/proactive/ProactiveMessagesPanel.jsx','previewText',{...icons,Button:'Button',Textarea:'Textarea',base44:{}});
 pcheck(exported.render('Welcome back, {{first_name|there}}, from {{business_name}}')==='Welcome back, Sam, from ','preview fills a sample first name');
 console.log(proactiveChecks+' proactive messages page checks passed.');
}
// v0.7: the chat shows the proactive message the visitor opened, sends its quick reply as the first turn with the linked
// journey, counts the reply once and a saved request as a lead, and a voice invitation never starts the microphone.
{
 let handlers=null;const recorded=[],sent=[];let starts=0;
 const proactiveChat=mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'',clearMemoryToken(){},window:win,localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>win.location.origin,cn:()=>'',
  useVoiceConversation:()=>({phase:'idle',start(){starts++;}}),useLiveVoiceConversation:()=>({phase:'idle',start(){starts++;}}),
  listenProactive:options=>{handlers=options;return ()=>{};},recordProactive:(_key,_origin,event,info)=>recorded.push(event+':'+info.id+':'+info.variant),leadSaved:bd=>bd?.state==='requested',
  base44:{functions:{invoke:async(name,body)=>{sent.push(body);return {data:{answer:'Our prices start at £1,450.00.',conversationId:'c-p',sessionToken:'s-p',bd:sent.length>1?{state:'requested'}:null}};}}}});
 const props={config:{greeting:'Hello',voiceEnabled:true,voiceReady:true,liveVoiceEnabled:true},workspaceKey:'demo-key'};
 let view=proactiveChat.render(props);
 check(!!handlers,'the chat listens for proactive messages from the page');
 handlers.onOpen({id:'m1',variant:'b',text:'Comparing options? I can help.',reply:'Which option suits me?',route:'route-pricing',voice:true});
 await flush();view=proactiveChat.render(props);await flush();view=proactiveChat.render(props);
 check(words(view).includes('Comparing options? I can help.'),'the opened message appears in the chat');
 check(sent[0]?.message==='Which option suits me?'&&sent[0]?.proactive?.route==='route-pricing'&&sent[0]?.proactive?.id==='m1','the quick reply is the first turn and carries the linked journey');
 check(words(view).includes('Would you rather talk?')&&starts===0,'the voice invitation points to the voice button without starting the microphone');
 nodes(view).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'And a second question'}});view=proactiveChat.render(props);
 await nodes(view).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});view=proactiveChat.render(props);
 check(!sent[1]?.proactive,'only the first turn carries the proactive message');
 check(JSON.stringify(recorded)===JSON.stringify(['reply:m1:b','lead:m1:b']),'one reply and one lead are counted against version B');
 handlers.onEvent('impression',{id:'m1',variant:'a'});
 check(recorded.at(-1)==='impression:m1:a','impressions from the page are recorded');
 console.log('7 chat proactive message checks passed.');
}
// v0.7 commerce: the shop inside the chat window (ShopPanel). Product cards with live price and stock, an editable
// basket, explicit consent for the exact total, the secure payment hand-off and the confirmation. No card fields.
{
 const shopUi=await import('./helpers/ui-mount.mjs');
 let shopChecks=0;const shopCheck=(value,label)=>{assert.ok(value,label);shopChecks++;};
 const calls=[],opened=[];let reply={result:{ok:true},commerce:null};
 const icons=Object.fromEntries(['Loader2','Minus','Plus','ShoppingBasket','Trash2'].map(name=>[name,name]));
 const shopWindow={addEventListener(){},removeEventListener(){},setInterval:()=>1,clearInterval(){},open:(url,target)=>opened.push([url,target]),location:{origin:'https://engage.example'}};
 const panel=shopUi.mount('src/components/widget/ShopPanel.jsx','ShopPanel',{...icons,lazy:()=>'StripePayment',Suspense:'Suspense',window:shopWindow,base44:{functions:{invoke:async(name,body)=>{calls.push([name,body]);return {data:reply};}}}});
 const products=[{product_id:'test-mug',title:'Stoneware mug',description:'Hand-glazed.',image_url:'',variants:[
  {variant_id:'test-mug-blue',variant_title:'Blue',price:'£12.50',available:12,purchasable:true,checked_at:'2026-12-07T12:00:00Z'},
  {variant_id:'test-mug-green',variant_title:'Green',price:'£12.50',available:0,purchasable:false,checked_at:'2026-12-07T12:00:00Z'}]}];
 const base={workspaceKey:'k',hostOrigin:'https://shop.example',session:()=>({conversationId:'c1',sessionToken:'t1'}),onChange(){},onMessage(){}};
 const buttons=tree=>shopUi.nodes(tree).filter(n=>n.type==='button');
 const button=(tree,text)=>buttons(tree).find(n=>shopUi.words(n).includes(text)||String(n.props['aria-label']||'').includes(text));
 let tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,products,basket:null}});
 shopCheck(shopUi.words(tree).includes('£12.50')&&shopUi.words(tree).includes('In stock')&&shopUi.words(tree).includes('Out of stock'),'product cards show the live price and stock');
 shopCheck(button(tree,'Add Stoneware mug Green').props.disabled===true&&button(tree,'Add Stoneware mug Blue').props.disabled===false,'an out of stock option cannot be added');
 await button(tree,'Add Stoneware mug Blue').props.onClick();
 shopCheck(calls.at(-1)[0]==='shopWithAgent'&&calls.at(-1)[1].tool==='basket_add'&&calls.at(-1)[1].args.variant_id==='test-mug-blue'&&calls.at(-1)[1].sessionToken==='t1'&&!('price' in calls.at(-1)[1].args),'Add sends only the item and the session, never a price');
 const basket={id:'b1',version:3,status:'open',item_count:2,lines:[{line_id:'l1',variant_id:'test-mug-blue',title:'Stoneware mug',variant_title:'Blue',quantity:2,unit_price:'£12.50',line_total:'£25.00'}],offers:[{variant_id:'test-coasters-natural',title:'Cork coasters (set of 4)',variant_title:'Natural',price:'£9.00',reason:'Often bought with stoneware mug'}],price_changes:[],unavailable:[],delivery_problem:'',quote:null,customer:null};
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,products:[],basket}});
 shopCheck(shopUi.words(tree).includes('Your basket (2 items)')&&shopUi.words(tree).includes('Cork coasters (set of 4) at £9.00'),'the basket and a transparent suggestion with its price are shown');
 await button(tree,'One more Stoneware mug').props.onClick();
 shopCheck(calls.at(-1)[1].tool==='basket_update'&&calls.at(-1)[1].args.quantity===3&&calls.at(-1)[1].args.expected_version===3,'quantity changes carry the basket version');
 await button(tree,'No thanks').props.onClick();shopCheck(calls.at(-1)[1].tool==='decline_offer','declining the suggestion is one tap');
 const quote={hash:'a'.repeat(32),subtotal:'£25.00',delivery:'£3.95',delivery_label:'Standard delivery (2 to 4 working days)',tax:'£4.83',tax_included:true,total:'£28.95',currency:'GBP',valid_until:'2026-12-07T12:10:00Z',terms_url:'https://shop.example/terms',returns_url:'',needs_details:false};
 const quoted={...basket,offers:[],quote,customer:{name:'Sam Patel',email:'sam@example.com',address1:'1 High Street',city:'York',postcode:'YO1 7HH'}};
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:quoted}});
 const place=button(tree,'Place order for £28.95');
 shopCheck(place&&place.props.disabled===true,'Place order stays disabled until the visitor ticks the exact total');
 shopCheck(shopUi.words(tree).includes('I want to buy these items for £28.95')&&shopUi.words(tree).includes('including VAT of £4.83')&&shopUi.words(tree).includes('Card details are never asked for in this chat'),'the summary states the total, VAT and that no card details are taken here');
 shopUi.nodes(tree).find(n=>n.type==='input'&&n.props.type==='checkbox').props.onChange({target:{checked:true}});
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:quoted}});
 await button(tree,'Place order for £28.95').props.onClick();
 shopCheck(calls.at(-1)[1].tool==='give_consent'&&calls.at(-1)[1].args.quote_hash===quote.hash&&calls.at(-1)[1].args.confirm===true,'consent is sent for this exact summary');
 shopCheck(!shopUi.nodes(tree).some(n=>n.type==='input'&&/card|cvc|cvv|expiry/i.test(JSON.stringify(n.props))),'there is no card field in the chat');
 // Delivery estimates (2026-12-09): with more than one delivery option the visitor chooses one in the summary; the
 // estimate shown is the server's, worded as an estimate. With no estimate nothing is said about a date.
 const choice={...quoted,quote:{...quote,delivery_option:'Standard delivery',delivery_options:[{title:'Standard delivery',price:'£3.95'},{title:'Express delivery',price:'£7.95'}],delivery_estimate:{earliest:'2026-12-15',latest:'2026-12-17'},delivery_estimate_text:'Estimated delivery: between Tue 15 and Thu 17 Dec'}};
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:choice}});
 const radios=shopUi.nodes(tree).filter(n=>n.type==='input'&&n.props.type==='radio');
 shopCheck(radios.length===2&&radios[0].props.checked===true&&radios[1].props.checked===false&&shopUi.words(tree).includes('Express delivery: £7.95'),'the delivery options are listed with their prices and the chosen one is selected');
 shopCheck(shopUi.words(tree).includes('Estimated delivery: between Tue 15 and Thu 17 Dec.')&&!/guarantee/i.test(shopUi.words(tree)),'the summary shows the estimated delivery for the chosen option, as an estimate');
 await radios[1].props.onChange();
 shopCheck(calls.at(-1)[1].tool==='choose_delivery'&&calls.at(-1)[1].args.option==='Express delivery'&&calls.at(-1)[1].args.expected_version===3,'choosing another delivery option asks the server for a new summary');
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:{...quoted,quote:{...quote,delivery_option:'Standard delivery',delivery_options:[{title:'Standard delivery',price:'£3.95'}],delivery_estimate:null,delivery_estimate_text:''}}}});
 shopCheck(!/Estimated delivery/.test(shopUi.words(tree))&&shopUi.words(tree).includes('Standard delivery (2 to 4 working days): £3.95'),'with no estimate (no transit days set) nothing is said about a date');
 const order={id:'o1',state:'reserved',state_label:'Reserved',total:'£28.95',pending_number:'D1001',order_number:'',lines:[{title:'Stoneware mug',variant_title:'Blue',quantity:2,unit_price:'£12.50'}]};
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:{...quoted,status:'checkout'},order,next:{type:'redirect',provider:'stripe',url:'https://checkout.stripe.com/c/pay/cs_test',message:'Your items are held until 07/12/2026 12:15. Pay on the secure payment page, which opens in a new tab. Come back to this chat afterwards.'}}});
 button(tree,'Pay £28.95 securely').props.onClick();
 shopCheck(opened[0]?.[0]==='https://checkout.stripe.com/c/pay/cs_test'&&shopUi.words(tree).includes('held until 07/12/2026 12:15'),'payment opens Stripe’s page in a new tab and the hold time is shown as DD/MM/YYYY');
 shopCheck(!!button(tree,'Cancel order'),'the visitor can cancel while the payment page is open');
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:{...quoted,lines:[]},order:{...order,state:'paid',state_label:'Paid'},next:{type:'pending_confirmation',message:'Payment received. Your order is waiting for confirmation from the store.'}}});
 shopCheck(shopUi.words(tree).includes('waiting for the shop to confirm')&&!shopUi.words(tree).includes('#1001'),'paid but unconfirmed shows pending, never a made-up order number');
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:{...quoted,lines:[]},order:{...order,state:'complete',state_label:'Complete',order_number:'#1001'},next:{type:'confirmed',message:'Your order is confirmed. Order number #1001.'}}});
 shopCheck(shopUi.words(tree).includes('Your order #1001')&&shopUi.words(tree).includes('The shop will email your confirmation'),'the confirmed order shows the store’s own number');
 const told=[];const confirmedPanel=shopUi.mount('src/components/widget/ShopPanel.jsx','ShopPanel',{...icons,lazy:()=>'StripePayment',Suspense:'Suspense',window:shopWindow,base44:{functions:{invoke:async()=>({data:reply})}}});
 tree=confirmedPanel.render({...base,onMessage:text=>told.push(text),commerce:{enabled:true,purchases_enabled:true,basket:{...quoted,lines:[]},order:{...order,state:'complete',state_label:'Complete',order_number:'#1001',delivery_estimate:{earliest:'2026-12-15',latest:'2026-12-15',window:'Tue 15 Dec',text:'Estimated delivery: Tue 15 Dec'}},next:{type:'confirmed',delivery_estimate:'Estimated delivery: Tue 15 Dec',message:'Your order is confirmed. Order number #1001. Estimated delivery: Tue 15 Dec. The store will send your confirmation email.'}}});
 shopCheck(shopUi.words(tree).includes('Order number #1001. Estimated delivery: Tue 15 Dec.')&&told.length===1&&/#1001\. Estimated delivery: Tue 15 Dec\./.test(told[0]),'the confirmation in the chat gives the order number and the estimated delivery date');
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:true,basket:quoted,order:{...order,state:'payment_failed',state_label:'Payment failed'},next:{type:'payment_failed',can_retry:true,message:'The payment did not go through.'}}});
 await button(tree,'Try again').props.onClick();shopCheck(calls.at(-1)[1].tool==='retry_payment'&&calls.at(-1)[1].args.order_id==='o1','a failed payment can be retried');
 tree=panel.render({...base,commerce:{enabled:true,purchases_enabled:false,products,basket:null}});
 shopCheck(shopUi.words(tree).includes('switched off')&&button(tree,'Add Stoneware mug Blue').props.disabled===true,'with purchases off the products still show but cannot be added');
 shopCheck(panel.render({...base,commerce:{enabled:false}})===null,'nothing is shown when the shop is not enabled');
 const poll=shopUi.mount('src/components/widget/ShopPanel.jsx','shouldPoll',{...icons,lazy:()=>'StripePayment',window:shopWindow,base44:{}});
 shopCheck(poll.render({next:{type:'redirect'}})&&!poll.render({next:{type:'confirmed'}}),'the chat polls only while an order is moving');
 console.log(shopChecks+' chat shop checks passed.');
}
// Product and page cards (2026-12-09): the card row under an assistant reply. Keyboard reachable, labelled, images with
// the title as alt text, links that open safely, Add to basket through the shop endpoint, and an upsell with No thanks.
{
 let cardChecks=0;const cardCheck=(value,label)=>{assert.ok(value,label);cardChecks++;};
 const {mount:cMount,nodes:cNodes,words:cWords,flush:cFlush}=uiMount;
 const productCard={type:'product',id:'test-mug',title:'Stoneware mug',description:'Hand-glazed.',image_url:'https://www.shop.example/mug.jpg',price:'From £12.50',facts:[{label:'Stock',value:'In stock'}],url:'https://www.shop.example/mug',action:'add',
  variants:[{variant_id:'test-mug-blue',label:'Blue',price:'£12.50',available:12,purchasable:true},{variant_id:'test-mug-red',label:'Red',price:'£14.00',available:3,purchasable:true},{variant_id:'test-mug-green',label:'Green',price:'£12.50',available:0,purchasable:false}]};
 const pageCard={type:'page',id:'p1',title:'Delivery',description:'How we deliver.',image_url:'http://www.shop.example/van.jpg',price:'',facts:[],url:'https://www.shop.example/delivery',action:'open'};
 const row=cMount('src/components/widget/ChatCards.jsx','ChatCards',{URL});
 const list=row.render({cards:[productCard,pageCard,{type:'page',title:''}],onTool(){}});
 cardCheck(list.type==='ul'&&list.props.tabIndex===0&&/scroll sideways/.test(list.props['aria-label'])&&/overflow-x-auto/.test(list.props.className)&&/snap-x/.test(list.props.className),'a labelled row the visitor can reach with the keyboard and scroll sideways');
 cardCheck(list.children.flat().length===2,'a card without a title is not shown');
 cardCheck(row.render({cards:Array.from({length:9},(_,i)=>({...pageCard,id:'p'+i}))}).children.flat().length===6,'at most six cards');
 cardCheck(row.render({cards:[]})===null,'nothing at all without cards');
 const toolCalls=[];
 const one=cMount('src/components/widget/ChatCards.jsx','Card',{URL});
 let card=one.render({card:productCard,onTool:async(name,args)=>{toolCalls.push([name,args]);return {ok:true};}});
 const image=cNodes(card).find(n=>n.type==='img');
 cardCheck(image.props.alt==='Stoneware mug'&&image.props.src==='https://www.shop.example/mug.jpg'&&image.props.loading==='lazy','the image has the title as its alt text');
 cardCheck(cWords(card).includes('From £12.50')&&cWords(card).includes('In stock'),'price and key facts are shown');
 const select=cNodes(card).find(n=>n.type==='select');
 cardCheck(select&&select.children.flat().length===2&&/Option for Stoneware mug/.test(select.props['aria-label']),'options to choose from, out of stock ones left out');
 const link=cNodes(card).find(n=>n.type==='a');
 cardCheck(link.props.rel==='noopener noreferrer'&&link.props.target==='_blank'&&cWords(link).includes('opens in a new tab'),'links open in a new tab, safely, and say so');
 cardCheck(cWords(link).includes('View product')&&link.props.href==='https://www.shop.example/mug'&&cNodes(card).some(n=>n.type==='button'&&/Add to basket/.test(String(n.props['aria-label']))),'a product card links to the product page with View product, next to Add to basket');
 cardCheck(!cNodes(cMount('src/components/widget/ChatCards.jsx','Card',{URL}).render({card:{...productCard,url:''}})).some(n=>n.type==='a'),'no product address, no link: the card is kept without one');
 const add=cNodes(card).find(n=>n.type==='button'&&/Add to basket/.test(String(n.props['aria-label'])));
 await add.props.onClick();
 cardCheck(toolCalls[0][0]==='basket_add'&&toolCalls[0][1].variant_id==='test-mug-blue'&&toolCalls[0][1].quantity===1&&!('price' in toolCalls[0][1]),'Add to basket sends only the item, never a price');
 card=one.render({card:productCard,onTool(){}});
 cardCheck(cWords(card).includes('Added'),'the card says it was added');
 const page=cMount('src/components/widget/ChatCards.jsx','Card',{URL}).render({card:pageCard});
 cardCheck(!cNodes(page).some(n=>n.type==='img')&&cWords(page).includes('Open page'),'an http image is not loaded; the page card opens the page');
 const viewOnly=cMount('src/components/widget/ChatCards.jsx','Card',{URL}).render({card:{...productCard,action:'view'}});
 cardCheck(!cNodes(viewOnly).some(n=>n.type==='button'),'commerce off: a product card is view only');
 const upsellCalls=[];
 const upsell=cMount('src/components/widget/ChatCards.jsx','Card',{URL}).render({card:{...productCard,variants:[productCard.variants[0]],upsell:true},onTool:async(name,args)=>{upsellCalls.push([name,args]);return {ok:true};}});
 cardCheck(cWords(upsell).includes('You might also like'),'a suggestion is labelled as one');
 await cNodes(upsell).find(n=>n.type==='button'&&cWords(n).includes('No thanks')).props.onClick();
 cardCheck(upsellCalls[0][0]==='decline_offer','No thanks declines the suggestion');
 // In the widget: cards come back with a resumed conversation, and a card's Add to basket uses the shop endpoint and
 // opens the shop panel with the same basket.
 const calls=[];const basket={id:'b1',version:1,status:'open',item_count:1,lines:[],offers:[]};
 const invoke=async(name,body)=>{calls.push([name,body]);
  if(name==='resumeConversation')return {data:{messages:[{id:'m1',role:'agent',content:'Here are two mugs.',sources:[],cards:[productCard]}]}};
  if(name==='shopWithAgent')return {data:{result:{ok:true,tool:'basket_add'},commerce:{enabled:true,purchases_enabled:true,basket}}};
  return {data:{}};};
 const names=['Loader2','ArrowUp','X','Mic','Square','Volume2','EnquiryForm','BdPrompt','BdCallbackForm','BdAvailability','BdBookingReview','BdBookingStatus','ConversationForm','BookingLinkButton','ShopPanel','ChatCards'];
 const win={location:{origin:'https://app.example.com'},parent:{postMessage(){}},top:{},addEventListener(){},removeEventListener(){},setTimeout,clearTimeout};win.self=win;
 const chat=cMount('src/components/widget/WidgetChat.jsx','WidgetChat',{ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS,...Object.fromEntries(names.map(n=>[n,n])),listenProactive:()=>()=>{},recordProactive(){},leadSaved:()=>false,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'',clearMemoryToken(){},notifyOff(){},
  window:win,document:{addEventListener(){},removeEventListener(){}},localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return JSON.stringify({id:'c1',token:'t1'});},setItem(){},removeItem(){}},widgetHostOrigin:()=>'https://shop.example',cn:()=>'',
  useVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),base44:{functions:{invoke}}});
 const props={config:{greeting:'Hello'},workspaceKey:'demo-key'};
 chat.render(props);await cFlush();await cFlush();
 let view=chat.render(props);
 const mounted=cNodes(view).find(n=>n.type==='ChatCards');
 cardCheck(mounted&&mounted.props.cards[0].id==='test-mug'&&typeof mounted.props.onTool==='function','resumed messages show their cards under the reply');
 const result=await mounted.props.onTool('basket_add',{variant_id:'test-mug-blue',quantity:1});
 const shopCall=calls.find(([name])=>name==='shopWithAgent');
 cardCheck(result.ok&&shopCall[1].action==='tool'&&shopCall[1].tool==='basket_add'&&shopCall[1].conversationId==='c1'&&shopCall[1].sessionToken==='t1'&&shopCall[1].key==='demo-key','Add to basket goes to the shop endpoint with the session proof');
 view=chat.render(props);
 cardCheck(cNodes(view).some(n=>n.type==='ShopPanel'&&n.props.commerce?.basket?.id==='b1'),'the shop panel opens with the same basket');
 console.log(cardChecks+' chat card checks passed.');
}
// v0.7 Your best seller page: upload with the seller's name, the audio note, traits to edit or remove, Before and After
// samples, scores and publish against the reviewed revision. Every action goes to manageSellerProfile.
{
 const ui=await import('./helpers/ui-mount.mjs');
 let sellerChecks=0;const scheck=(value,label)=>{assert.ok(value,label);sellerChecks++;};
 const evaluation={engine:'simulated',at:'2026-12-07T10:00:00Z',cases:20,before:{style:66,facts:100,repeats:65},after:{style:100,facts:100,repeats:100},seller:{style:91},instructions_overhead:{chars:1209}};
 const profile={id:'p1',status:'draft',revision:3,seller_name:'Bridal Consultant',source_counts:{conversations:80,emails:2},unpublished_changes:false,eval_cases:20,evaluation,
  compiled:{chars:1177,budget:1200,included:['questions'],left_out:['humour']},
  traits:[{key:'tone',label:'Tone and register',summary:'Warm and informal.',examples:['Oh, how exciting!'],enabled:true,edited:false},{key:'humour',label:'Humour',summary:'Rarely jokes.',examples:[],enabled:false}]};
 const view={profile,published:null,job:null,live_available:false,audio_supported:false,audio_message:'Audio recordings are not supported yet. Upload a transcript of the call instead (text, Word or a spreadsheet).',formats:['txt','xlsx'],budget:1200};
 const calls=[];
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='compare')return {data:{engine:'simulated',samples:[{visitor:'Do you have lace?',before:'Yes. What is your date? What is your budget?',after:'Oh, lovely! Yes, we do. What style do you love?',seller:'Oh, how exciting! Yes, we have lace.'}]}};
  if(body.action==='publish')return {data:{...view,published:{revision:3,published_at:'2026-12-07T10:00:00Z',published_by:'owner@example.com',chars:1177},notice:'Published. Your assistant now uses your best seller\'s style on the website.'}};return {data:view};};
 const icons=Object.fromEntries(['Loader2','Pencil','Power','Trash2','Upload'].map(name=>[name,name]));
 const panel=ui.mount('src/components/seller/BestSellerPanel.jsx','BestSellerPanel',{...icons,Button:'Button',Textarea:'Textarea',base44:{functions:{invoke}},fileToBase64:async()=>'AAAA',waitForJob:async()=>({status:'completed'})});
 const props={workspace:{id:'tenant-a'}};
 let tree=panel.render(props);
 scheck(ui.words(tree).includes('Loading your best seller'),'the page shows it is loading');
 await ui.flush();tree=panel.render(props);
 scheck(calls[0].name==='manageSellerProfile'&&calls[0].body.action==='get'&&calls[0].body.workspaceId==='tenant-a','the profile is read for this workspace only');
 const text=ui.words(tree);
 scheck(text.includes('It learns style only')&&text.includes('your files are deleted once they have been read'),'the page says it learns style only and deletes the files');
 scheck(text.includes('Audio recordings are not supported yet'),'audio is not supported, and the page says so');
 scheck(ui.nodes(tree).some(n=>n.type==='input'&&n.props['aria-label']==='Seller name'),'the seller\'s name can be given');
 scheck(text.includes('Tone and register')&&text.includes('Warm and informal.')&&text.includes('Not used: Rarely jokes.'),'traits show their summary, and removed ones say so');
 scheck(text.includes('Learned from 80 conversations and 2 written messages by Bridal Consultant')&&text.includes('Not on your website yet'),'where the profile came from, and that it is not live');
 scheck(text.includes('How close your assistant is to your best seller')&&text.includes('66%')&&text.includes('100%')&&text.includes('simulated style check, not ChatGPT Live'),'Before and After scores, and that they are simulated');
 scheck(text.includes('1177 of 1200 characters'),'the size of what the assistant is given');
 await ui.byText(tree,'Remove').props.onClick();
 scheck(calls.at(-1).body.action==='updateTrait'&&calls.at(-1).body.key==='tone'&&calls.at(-1).body.enabled===false,'a trait can be removed');
 tree=panel.render(props);
 const remove=ui.nodes(tree).find(n=>n.props?.['aria-label']==='Remove example 1 from Tone and register');
 await remove.props.onClick();scheck(calls.at(-1).body.action==='updateTrait'&&calls.at(-1).body.removeExample===0,'an example can be deleted');
 tree=panel.render(props);
 await ui.byText(tree,'Show Before and After').props.onClick();tree=panel.render(props);
 const compared=ui.words(tree);
 scheck(compared.includes('Before: Yes. What is your date?')&&compared.includes('After: Oh, lovely!')&&compared.includes('Your best seller said: Oh, how exciting!'),'Before and After samples sit next to the seller\'s own reply');
 await ui.byText(tree,'Publish to my website').props.onClick();tree=panel.render(props);
 scheck(calls.at(-1).body.action==='publish'&&calls.at(-1).body.expectedRevision===3,'publishing sends the revision that was reviewed');
 scheck(ui.words(tree).includes('Published on 07/12/2026')&&ui.words(tree).includes('Stop using this style'),'the published date is DD/MM/YYYY and it can be switched off');
 console.log(sellerChecks+' best seller page checks passed.');
}
// Listings catalogue page: loads this workspace's items with a count, searches them, offers the CSV template, previews
// an upload with each skipped row and its reason before importing, adds and hides items, and saves a feed with its
// schedule. Every action goes to manageCatalogue. ItemEditor and CsvPreview live in the same file and are rendered
// by calling them with the props the page passes.
{
 const ui=await import('./helpers/ui-mount.mjs');
 let catChecks=0;const ccheck=(value,label)=>{assert.ok(value,label);catChecks++;};
 const items=[{id:'i1',title:'Two bedroom flat',url:'https://agent.example.invalid/i1',image_url:'',price:245000,currency:'GBP',summary:'Near the station.',attributes:{bedrooms:'2',location:'Leeds'},status:'active',source:'csv'},
  {id:'i2',title:'Family house',url:'https://agent.example.invalid/i2',image_url:'',price:null,currency:'GBP',summary:'',attributes:{bedrooms:'3',location:'York'},status:'hidden',source:'manual'}];
 const view={items,counts:{total:2,active:1,hidden:1},feed:null,limits:{items:1000,csvBytes:1000000,feedBytes:1000000,intervals:[6,12,24,168],defaultInterval:24},template:'source_key,title,url\r\n'};
 const preview={rows:[{line:2,action:'add',title:'River flat',url:'https://agent.example.invalid/r',price:200000,currency:'GBP',attributes:{},errors:[],warnings:[]},{line:3,errors:['The title is missing.'],warnings:[]}],counts:{valid:1,errors:1,add:1,update:0,room:998},full:false};
 const calls=[];
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='previewCsv')return {data:preview};
  if(body.action==='importCsv')return {data:{...view,message:'Import finished: 1 item added, 0 items updated, 1 row skipped.',result:{created:1,updated:0,errors:[{line:3,errors:['The title is missing.']}]}}};
  if(body.action==='refreshFeed')return {data:{...view,feed:{url:'https://feeds.example.invalid/list.csv',interval_hours:168,last_run_at:'2026-12-09T10:00:00Z',next_run_at:'2026-12-16T10:00:00Z',last_status:'partial',
   last_error:'This read would have removed 11 items of the 20 items that came from your feed, more than half, so they were kept in case the feed is broken or cut short.',last_counts:{created:0,updated:9,removed:0,skipped:0,held:11}},message:'Feed read.'}};
  if(body.action==='saveFeed')return {data:{...view,feed:{url:body.url,interval_hours:body.interval,last_run_at:'',next_run_at:'2026-12-09T10:00:00Z',last_status:'',last_error:'',last_counts:null},message:'Feed saved.'}};
  return {data:view};};
 const icons=Object.fromEntries(['Download','EyeOff','Eye','Loader2','Pencil','Plus','RefreshCw','Trash2','Upload'].map(name=>[name,name]));
 const panel=ui.mount('src/components/catalogue/CatalogueManager.jsx','CatalogueManager',{...icons,Button:'Button',Textarea:'Textarea',base44:{functions:{invoke}},useRegionalFormat:()=>({formatDateTime:value=>formatDateTime(value)}),TextDecoder,window:{confirm:()=>true,addEventListener(){},removeEventListener(){}}});
 const props={workspace:{id:'tenant-a'}};
 let tree=panel.render(props);
 ccheck(ui.words(tree).includes('Loading your catalogue'),'the page shows it is loading');
 await ui.flush();tree=panel.render(props);
 ccheck(calls[0].name==='manageCatalogue'&&calls[0].body.action==='list'&&calls[0].body.workspaceId==='tenant-a','the catalogue is read for this workspace only');
 let text=ui.words(tree);
 ccheck(text.includes('2 items (1 shown to visitors, 1 hidden)'),'the count shows shown and hidden items');
 ccheck(text.includes('Two bedroom flat')&&text.includes('£245,000')&&text.includes('bedrooms: 2')&&text.includes('No price'),'items show their price and details');
 ccheck(text.includes('Hidden: the assistant does not show it.'),'a hidden item says so');
 const template=ui.nodes(tree).find(n=>n.type==='a'&&n.props.download==='catalogue-template.csv');
 ccheck(template&&decodeURIComponent(template.props.href).endsWith('source_key,title,url\r\n'),'the CSV template can be downloaded');
 ui.nodes(tree).find(n=>n.props?.['aria-label']==='Search your catalogue').props.onChange({target:{value:'york'}});tree=panel.render(props);text=ui.words(tree);
 ccheck(text.includes('1 item found of 2')&&text.includes('Family house')&&!text.includes('Two bedroom flat'),'the search box filters by title and details');
 ui.nodes(tree).find(n=>n.props?.['aria-label']==='Search your catalogue').props.onChange({target:{value:''}});tree=panel.render(props);
 await ui.nodes(tree).find(n=>n.props?.['aria-label']==='Hide Two bedroom flat').props.onClick();
 ccheck(calls.at(-1).body.action==='setStatus'&&calls.at(-1).body.id==='i1'&&calls.at(-1).body.status==='hidden','an item can be hidden');
 tree=panel.render(props);
 await ui.nodes(tree).find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[{size:120,text:async()=>'title,url\r\nRiver flat,https://agent.example.invalid/r\r\n,https://agent.example.invalid/x'}]}});
 ccheck(calls.at(-1).body.action==='previewCsv'&&calls.at(-1).body.csv.startsWith('title,url'),'choosing a file asks for a preview first');
 // Excel's UK "CSV (Comma delimited)" export is Windows-1252: its pound sign (byte A3) must reach the server as a pound sign.
 const excel=Buffer.concat([Buffer.from('title,url,price\r\nRiver flat,https://agent.example.invalid/r,'),Buffer.from([0xa3]),Buffer.from('245000')]);
 await ui.nodes(panel.render(props)).find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[{size:excel.length,arrayBuffer:async()=>excel.buffer.slice(excel.byteOffset,excel.byteOffset+excel.length),text:async()=>excel.toString('utf8')}]}});
 ccheck(calls.at(-1).body.action==='previewCsv'&&calls.at(-1).body.csv.endsWith(',£245000'),'a Windows-1252 file is read with its pound sign intact');
 tree=panel.render(props);
 const previewNode=ui.nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='CsvPreview');
 const previewTree=previewNode.type(previewNode.props),previewText=ui.words(previewTree);
 ccheck(previewText.includes('1 new item to add')&&previewText.includes('Row 3: The title is missing.')&&previewText.includes('River flat'),'the preview lists what is added and each skipped row with its reason');
 await ui.byText(previewTree,'Import 1 item').props.onClick();
 ccheck(calls.at(-1).body.action==='importCsv'&&calls.at(-1).body.csv.startsWith('title,url'),'Import sends the same file');
 tree=panel.render(props);text=ui.words(tree);
 ccheck(text.includes('Import finished: 1 item added')&&ui.nodes(tree).some(n=>n.props?.['aria-label']==='Rows that were skipped')&&text.includes('Row 3: The title is missing.'),'after the import the skipped rows are listed');
 await ui.nodes(tree).find(n=>n.type==='input'&&n.props.type==='file').props.onChange({target:{files:[{size:2000000,text:async()=>''}]}});
 tree=panel.render(props);ccheck(ui.words(tree).includes('larger than 1 MB'),'a file over 1 MB is refused before upload');
 ui.byText(tree,'Add item').props.onClick();tree=panel.render(props);
 const editorNode=ui.nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='ItemEditor');
 ccheck(editorNode&&editorNode.props.draft.currency==='GBP','Add item opens an empty form with GBP');
 editorNode.props.setDraft({...editorNode.props.draft,title:'Studio',url:'https://agent.example.invalid/s',price:'150000',attributes:'Bedrooms: 1\nLocation: Leeds'});
 tree=panel.render(props);const editor=ui.nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='ItemEditor');
 await editor.props.onSave();
 ccheck(calls.at(-1).body.action==='save'&&calls.at(-1).body.item.title==='Studio'&&calls.at(-1).body.item.attributes.Bedrooms==='1'&&calls.at(-1).body.item.attributes.Location==='Leeds','the form sends the item with its details');
 tree=panel.render(props);
 const feedInput=ui.nodes(tree).find(n=>n.type==='label'&&ui.words(n).startsWith('Feed address')).children.find(c=>c&&c.type==='input');
 feedInput.props.onChange({target:{value:'https://feeds.example.invalid/list.csv'}});tree=panel.render(props);
 const how=ui.nodes(tree).find(n=>n.type==='label'&&ui.words(n).startsWith('How often')).children.find(c=>c&&c.type==='select');
 ccheck(ui.words(how).includes('Every 6 hours')&&ui.words(how).includes('Once a week')&&ui.words(how).includes('Only when I select Refresh now'),'the schedule choices are in plain words');
 how.props.onChange({target:{value:'168'}});tree=panel.render(props);
 await ui.byText(tree,'Save feed').props.onClick();
 ccheck(calls.at(-1).body.action==='saveFeed'&&calls.at(-1).body.url==='https://feeds.example.invalid/list.csv'&&calls.at(-1).body.interval===168,'the feed is saved with its schedule');
 tree=panel.render(props);
 ccheck(ui.words(tree).includes('Not read yet.')&&!!ui.byText(tree,'Refresh now')&&!!ui.byText(tree,'Remove feed'),'a saved feed can be read now or removed');
 await ui.byText(tree,'Refresh now').props.onClick();tree=panel.render(props);
 ccheck(ui.words(tree).includes('more than half, so they were kept'),'a read that held items back says why');
 await ui.byText(tree,'Read the feed and remove the missing items').props.onClick();
 ccheck(calls.at(-1).body.action==='refreshFeed'&&calls.at(-1).body.confirmRemoval===true,'the owner can confirm the removal');
 console.log(catChecks+' catalogue page checks passed.');
}
// v0.7 widget e2e (real browser run, iPhone 14, iPad, desktop): the visitor chat at /widget made two console sign-in
// requests (/api/settings, then /api/auth/me) before it could ask for its configuration, adding round trips on a phone
// connection and printing a 401 error in every visitor's browser console. The chat never uses a console sign-in.
{
 let authChecks=0;const check=(value,label)=>{assert.ok(value,label);authChecks++;};
 const authFor=pathname=>{const calls=[];const provider=uiMount.mount('src/lib/AuthContext.jsx','AuthProvider',{createContext:()=>({Provider:'Provider'}),useContext:()=>null,window:{location:{pathname,search:'',href:'http://engage.test'+pathname}},sessionStorage:{getItem:()=>null,removeItem(){}},console:{error(){}},
  base44:{app:{getPublicSettings:async()=>{calls.push('settings');return {};}},auth:{me:async()=>{calls.push('me');throw Object.assign(Error('Sign in to continue.'),{status:401});}},functions:{invoke:async()=>({data:{}})}}});return {provider,calls};};
 const widget=authFor('/widget');widget.provider.render({children:'chat'});await uiMount.flush();await uiMount.flush();
 const value=uiMount.nodes(widget.provider.render({children:'chat'})).find(n=>n.type==='Provider').props.value;
 check(widget.calls.length===0,'the visitor chat makes no sign-in requests');
 check(value.isLoadingAuth===false&&value.isLoadingPublicSettings===false&&!value.authError,'the visitor chat renders at once, with no sign-in error');
 const portal=authFor('/portal');portal.provider.render({children:'console'});await uiMount.flush();await uiMount.flush();
 check(portal.calls.join(',')==='settings,me','the console still checks the sign-in');
 console.log(authChecks+' widget sign-in checks passed.');
}
// v0.7 widget e2e: on iPhone and iPad every text box in the chat was 12px or 14px, so iOS Safari zoomed the customer's
// page whenever a visitor tapped the question box or a form field. Touch screens now get 16px boxes inside the chat.
{
 let zoomChecks=0;const check=(value,label)=>{assert.ok(value,label);zoomChecks++;};
 const css=fs.readFileSync('src/index.css','utf8');
 const coarse=/@media\s*\(pointer:\s*coarse\)\s*\{([^{}]*)\{([^{}]*)\}/.exec(css);
 check(coarse&&/\.kb-widget textarea/.test(coarse[1])&&/\.kb-widget input/.test(coarse[1])&&/\.kb-widget select/.test(coarse[1])&&/font-size:\s*16px/.test(coarse[2]),'touch screens get 16px text boxes in the chat');
 check(/className="kb-widget[^"]*"[^]*?<WidgetChat/.test(fs.readFileSync('src/pages/Widget.jsx','utf8')),'the visitor chat page carries the kb-widget scope');
 console.log(zoomChecks+' widget touch text size checks passed.');
}
// v0.7 widget e2e: with booking off, the appointment (enquiry) form showed only "Check the highlighted details." when the
// server refused a detail (for example a phone number that is too short) and nothing was highlighted. Each message now
// appears under its own box, and a detail with no box (the time zone) is added to the message at the bottom.
{
 let formChecks=0;const check=(value,label)=>{assert.ok(value,label);formChecks++;};
 const refused=Object.assign(Error('Request failed.'),{response:{status:400,data:{error:'Check the highlighted details.',fields:{phone:'Check the callback number.',timezone:'Choose a valid time zone, for example Europe/London.'}}}});
 let calls=0;
 const form=uiMount.mount('src/components/widget/EnquiryForm.jsx','EnquiryForm',{FormData:class{constructor(target){this.values=target.values;}get(key){return this.values[key]??null;}},base44:{functions:{invoke:async(name)=>{if(name!=='manageLeadRequest')return {data:{}};calls++;if(calls===1)throw refused;return {data:{message:'Your appointment request has been saved.'}};}}}});// RC2: the form now reads the shop's questions on open (booking-mode D14); the first submit is the refused one
 const props={autoOpen:true,requestType:'booking',session:()=>({}),workspaceKey:'k',hostOrigin:'h'};
 let tree=form.render(props);
 const submit=()=>uiMount.nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){},currentTarget:{values:{name:'Beth Green',email:'beth@example.invalid',phone:'12',details:'June wedding',consent:'on'}}});
 await submit();tree=form.render(props);
 const phone=uiMount.nodes(tree).find(n=>n.type==='input'&&n.props.name==='phone');
 const phoneError=uiMount.nodes(tree).find(n=>n.props.id==='eq-error-phone');
 check(phone.props['aria-invalid']===true&&phone.props['aria-describedby']==='eq-error-phone','the phone box is marked invalid and points to its message');
 check(phoneError&&uiMount.words(phoneError)==='Check the callback number.'&&phoneError.props.role==='alert','the phone message is shown under the phone box');
 check(uiMount.nodes(tree).find(n=>n.type==='input'&&n.props.name==='email').props['aria-invalid']===false,'boxes the server accepted are not marked');
 const bottom=uiMount.nodes(tree).filter(n=>n.props.role==='alert'&&!n.props.id).map(uiMount.words).join(' ');
 check(/Check the highlighted details\./.test(bottom)&&/time zone/.test(bottom),'a detail with no box is named in the message at the bottom');
 await submit();tree=form.render(props);
 check(!uiMount.nodes(tree).some(n=>n.props.id==='eq-error-phone'),'the messages clear when the request is sent again');
 console.log(formChecks+' enquiry form field error checks passed.');
}
// v0.7 widget e2e (network): with the server unreachable the chat showed the browser's own "Failed to fetch" (on iPhone
// "Load failed"), and when the configuration request stalled the chat showed a spinner for ever. A failed connection is
// now one plain line, and a configuration that has not arrived after 20 seconds offers Try again.
{
 let netChecks=0;const check=(value,label)=>{assert.ok(value,label);netChecks++;};
 const savedFetch=globalThis.fetch,savedSession=globalThis.sessionStorage;
 globalThis.sessionStorage={getItem:()=>null};globalThis.fetch=async()=>{throw new TypeError('Failed to fetch');};
 const client=await import('../src/api/base44Client.js');
 const failure=await client.base44.functions.invoke('chatWithAgent',{}).catch(error=>error);
 check(failure.message===client.NETWORK_ERROR&&failure.network===true&&!/fetch/i.test(failure.message),'an unreachable server is one plain line, not the browser\'s words');
 globalThis.fetch=async()=>{throw Object.assign(new Error('The operation was aborted.'),{name:'AbortError'});};
 check((await client.base44.functions.invoke('manageLiveVoice',{}).catch(error=>error)).name==='AbortError','a request the page cancelled is still reported as cancelled');
 globalThis.fetch=savedFetch;globalThis.sessionStorage=savedSession;
 const timers=[];let answer=null;
 const widgetGlobals=reply=>({URLSearchParams,window:{location:{search:'?key=ek_test_0001'}},setTimeout:(fn,ms)=>{timers.push({fn,ms});return timers.length;},clearTimeout:id=>{if(timers[id-1])timers[id-1].cleared=true;},
  Loader2:'Loader2',WidgetChat:'WidgetChat',widgetHostOrigin:()=>'https://shop.example',readMemoryToken:()=>'',announceProactive(){},notifyOff(){},base44:{functions:{invoke:()=>reply()}}});
 const page=uiMount.mount('src/pages/Widget.jsx','Widget',widgetGlobals(()=>new Promise(resolve=>{answer=resolve;})));
 let tree=page.render({});
 check(uiMount.nodes(tree).some(n=>n.type==='Loader2'),'the chat shows a spinner while its configuration loads');
 const wait=timers.find(t=>!t.cleared);
 check(wait&&wait.ms===20_000,'a 20 second limit is set on the configuration');
 wait.fn();tree=page.render({});
 check(/taking longer than usual/.test(uiMount.words(tree))&&!uiMount.nodes(tree).some(n=>n.type==='Loader2'),'a stalled configuration ends in a plain line, not an endless spinner');
 const retry=uiMount.nodes(tree).find(n=>n.type==='button'&&uiMount.words(n)==='Try again');
 check(!!retry,'Try again is offered');
 answer({data:{status:'on',config:{agentName:'Ivy'}}});await uiMount.flush();tree=page.render({});
 check(uiMount.nodes(tree).some(n=>n.type==='WidgetChat'),'a late answer still opens the chat');
 const refused=uiMount.mount('src/pages/Widget.jsx','Widget',widgetGlobals(async()=>{throw Object.assign(new Error(client.NETWORK_ERROR),{network:true});}));
 refused.render({});await uiMount.flush();tree=refused.render({});
 check(uiMount.words(tree).includes(client.NETWORK_ERROR)&&uiMount.nodes(tree).some(n=>n.type==='button'&&uiMount.words(n)==='Try again'),'an unreachable server offers Try again');
 console.log(netChecks+' widget network checks passed.');
}
// v0.7 widget e2e (kill switch): a visitor with the chat open when the switch went off saw nothing until they typed
// again; only then was the switched-off line shown. The embed script now tells the open chat, the chat confirms with a
// fresh check and shows the line straight away. A page cannot switch a working chat off: the chat believes only the check.
{
 let offChecks=0;const check=(value,label)=>{assert.ok(value,label);offChecks++;};
 const {buildSnippet}=await import('../src/components/embed/buildSnippet.js');
 const made=[],events={};let mounted=null,state='on';const posted=[];
 const document={body:{appendChild:e=>{mounted=e;},removeChild:e=>{if(mounted===e)mounted=null;}},createElement:tag=>{const e={tag,style:{},children:[],attrs:{},appendChild(c){this.children.push(c);},setAttribute(k,v){this.attrs[k]=v;},focus(){}};if(tag==='iframe')e.contentWindow={postMessage:(m,origin)=>posted.push({m,origin})};made.push(e);return e;},getElementById:()=>null,addEventListener:(n,f)=>{events[n]=f;}};
 const timers=[];const html=buildSnippet('https://app.example.com','public-demo-key');
 vm.runInNewContext(html.slice('<script>'.length,-'</script>'.length),{document,window:{addEventListener(){}},encodeURIComponent,fetch:async()=>({ok:true,json:async()=>({status:state})}),setInterval:f=>{timers.push(f);return 1;}});
 const settle=()=>new Promise(resolve=>setTimeout(resolve,0));await settle();
 made.find(n=>n.tag==='button').onclick();await settle();
 state='off';timers[0]();await settle();
 check(posted.some(p=>p.m==='detent:off'&&p.origin==='https://app.example.com'),'the embed script tells the open chat that the switch is off');
 check(mounted!==null,'the open chat stays until the visitor closes it');
 // The chat: told by its page, it checks the switch itself before showing the line.
 const listeners={};const parent={postMessage(){}};const win={location:{origin:'https://app.example.com'},parent,top:{},addEventListener:(n,f)=>{(listeners[n]||=[]).push(f);},removeEventListener(){},setTimeout,clearTimeout};win.self=win;
 let configState='on';const asked=[];
 const chatComponents=['QualificationCriteria','RowMenu','Search','Info','Sparkles','Badge','Plus','Button','Loader2','ArrowUp','X','Mic','Square','Volume2','EnquiryForm','BdPrompt','BdCallbackForm','BdAvailability','BdBookingReview','BdBookingStatus','ConversationForm','BookingLinkButton','ShopPanel','ChatCards'];
 const chat=uiMount.mount('src/components/widget/WidgetChat.jsx','WidgetChat',{ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS,...Object.fromEntries(chatComponents.map(n=>[n,n])),listenProactive:()=>()=>{},recordProactive(){},leadSaved:()=>false,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'',clearMemoryToken(){},notifyOff(){},
  window:win,document:{addEventListener(){},removeEventListener(){}},localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>'https://shop.example',cn:()=>'',
  fetch:async url=>{asked.push(url);return {ok:true,json:async()=>({status:configState})};},useVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),base44:{functions:{invoke:async()=>({data:{}})}}});
 const props={config:{greeting:'Hello'},workspaceKey:'demo-key'};let tree=chat.render(props);
 const tell=async(origin,source)=>{for(const f of listeners.message||[])f({source,origin,data:'detent:off'});await uiMount.flush();await uiMount.flush();tree=chat.render(props);};
 const line='Sorry, this chat has been switched off.';
 await tell('https://evil.example',parent);
 check(asked.length===0&&!uiMount.words(tree).includes(line),'a message from another page is ignored');
 await tell('https://shop.example',parent);
 check(asked.length===1&&/\/api\/widget-config\?fresh=1&key=demo-key/.test(asked[0])&&!uiMount.words(tree).includes(line),'the chat checks the switch itself and stays on when it is on');
 configState='off';await tell('https://shop.example',parent);
 check(uiMount.words(tree).split(line).length===2,'with the switch off the line is shown once, without the visitor typing');
 check(uiMount.nodes(tree).find(n=>n.props['aria-label']==='Your question').props.disabled===true,'and the chat accepts nothing more');
 console.log(offChecks+' kill switch open chat checks passed.');
}
// v0.7 widget e2e (accessibility, keyboard and screen reader): new answers were not announced (no live region on the
// conversation), the close button was a 16 x 16 px target, Escape did nothing while focus was inside the chat (it only
// worked on the page), and the chat scrolled smoothly to new messages even when the device asked for reduced motion.
{
 let a11yChecks=0;const check=(value,label)=>{assert.ok(value,label);a11yChecks++;};
 const docListeners={};const posted=[];const parent={postMessage:(m,origin)=>posted.push({m,origin})};
 const win={location:{origin:'https://app.example.com'},parent,top:{},addEventListener(){},removeEventListener(){},setTimeout,clearTimeout};win.self=win;
 let reduce=true;const names=['Loader2','ArrowUp','X','Mic','Square','Volume2','EnquiryForm','BdPrompt','BdCallbackForm','BdAvailability','BdBookingReview','BdBookingStatus','ConversationForm','BookingLinkButton','ShopPanel','ChatCards'];
 const chat=uiMount.mount('src/components/widget/WidgetChat.jsx','WidgetChat',{ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS,...Object.fromEntries(names.map(n=>[n,n])),listenProactive:()=>()=>{},recordProactive(){},leadSaved:()=>false,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'',clearMemoryToken(){},notifyOff(){},
  window:win,document:{addEventListener:(n,f)=>{(docListeners[n]||=[]).push(f);},removeEventListener(){}},matchMedia:query=>({matches:reduce&&/prefers-reduced-motion: reduce/.test(query)}),localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>'https://shop.example',cn:()=>'',
  useVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),base44:{functions:{invoke:async()=>({data:{answer:'We are open until 4pm.',conversationId:'c1',sessionToken:'t1'}})}}});
 const props={config:{greeting:'Hello'},workspaceKey:'demo-key'};let tree=chat.render(props);
 const history=uiMount.nodes(tree).find(n=>n.props.role==='log');
 check(history&&history.props['aria-live']==='polite'&&history.props['aria-label']==='Conversation','the conversation is a polite live log, so new answers are read out');
 const close=uiMount.nodes(tree).find(n=>n.props['aria-label']==='Close chat');
 check(/\bh-8\b/.test(close.props.className)&&/\bw-8\b/.test(close.props.className),'the close button is a 32 px target');
 // 9 Dec 2026: the chat scrolls its conversation box itself (scrollTo), no longer an end marker with scrollIntoView,
 // which on iPad and iPhone also scrolled the shop page's chat panel. The check below is unchanged in what it asks.
 const scrolls=[];history.props.ref.current={scrollHeight:900,clientHeight:300,scrollTo:o=>scrolls.push(o.behavior)};
 uiMount.nodes(tree).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'When do you close?'}});tree=chat.render(props);
 await uiMount.nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await uiMount.flush();tree=chat.render(props);
 check(scrolls.length>0&&scrolls.every(b=>b==='auto'),'with reduced motion the chat jumps to the newest message without animating');
 for(const f of docListeners.keydown||[])f({key:'Escape',defaultPrevented:false});
 check(posted.some(p=>p.m==='detent:close'&&p.origin==='https://shop.example'),'Escape inside the chat closes it');
 console.log(a11yChecks+' chat accessibility checks passed.');
}
// v0.7 widget e2e (logo): when the business's logo could not be loaded (moved, deleted or blocked), the launcher fell
// back to the Detent mark but the chat header showed a broken image. The header now falls back to the default avatar.
{
 let logoChecks=0;const check=(value,label)=>{assert.ok(value,label);logoChecks++;};
 const widgetChat=(extra={})=>{const names=['Loader2','ArrowUp','X','Mic','Square','Volume2','EnquiryForm','BdPrompt','BdCallbackForm','BdAvailability','BdBookingReview','BdBookingStatus','ConversationForm','BookingLinkButton','ShopPanel','ChatCards'];
  const win={location:{origin:'https://app.example.com'},parent:{postMessage(){}},top:{},addEventListener(){},removeEventListener(){},setTimeout,clearTimeout};win.self=win;
  return uiMount.mount('src/components/widget/WidgetChat.jsx','WidgetChat',{ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS,...Object.fromEntries(names.map(n=>[n,n])),listenProactive:()=>()=>{},recordProactive(){},leadSaved:()=>false,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'',clearMemoryToken(){},notifyOff(){},
   window:win,document:{addEventListener(){},removeEventListener(){}},localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>'https://shop.example',cn:()=>'',
   useVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),base44:{functions:{invoke:async()=>({data:{answer:'Yes.',conversationId:'c1',sessionToken:'t1'}})}},...extra});};
 const props={config:{greeting:'Hello',logoUrl:'https://logo.example/missing.png'},workspaceKey:'demo-key'};
 const tree=widgetChat().render(props);
 const avatar=uiMount.nodes(tree).find(n=>n.type==='img'&&n.props.src==='https://logo.example/missing.png');
 check(typeof avatar?.props.onError==='function','the header logo has a fallback');
 const image={src:'https://logo.example/missing.png'};avatar.props.onError({currentTarget:image});
 check(image.src==='/brand/assistant-avatar-default.svg','a logo that fails to load is replaced by the default avatar');
 image.src='https://app.example.com/brand/assistant-avatar-default.svg';avatar.props.onError({currentTarget:image});
 check(image.src==='https://app.example.com/brand/assistant-avatar-default.svg','the fallback is not retried in a loop');
 // v0.7 polish D9 (390x844 phone, measured in Chromium: history 32px before, 160px after): forms scroll inside a capped
 // area and the history keeps a minimum height, so "Back to latest" never sits over the header.
 const layout=uiMount.nodes(widgetChat().render(props));const formsArea=layout.find(n=>n.props?.['data-testid']==='chat-forms');
 const historyBox=layout.find(n=>n.type==='div'&&n.children?.some?.(c=>c?.props?.role==='log'));
 check(/max-h-\[45vh\]/.test(formsArea?.props.className||'')&&/overflow-y-auto/.test(formsArea.props.className)&&/min-h-0/.test(formsArea.props.className),'request and booking forms scroll inside at most 45% of the screen');
 check(/min-h-\[max\(96px,min\(160px,22vh\)\)\]/.test(historyBox?.props.className||''),'the chat history keeps a minimum height when a form is open');
 console.log(logoChecks+' chat logo fallback checks passed.');
}

// v0.7 handover: the handover address card (Settings, Connections), a lead's Handover panel and the Customer care warning.
{
 let hChecks=0;const hCheck=(value,label)=>{assert.ok(value,label);hChecks++;};
 const {mount:hMount,nodes:hNodes,words:hWords,flush:hFlush}=uiMount;
 const hButton=(tree,text)=>hNodes(tree).find(n=>n.type==='Button'&&hWords(n.children).includes(text));
 const hCalls=[];
 const pending={recipients:[{email:'bookings@ivorylane.invalid',state:'pending',requested_at:'2026-12-07T10:00:00Z',confirmed_at:'',expired:false}],receivingNow:[],noticeTo:'owner@ivorylane.invalid',fallback:true,staff:false};// RC2: nothing is emailed in full until confirmed; the owner only gets a notice (was receivingNow owner)
 const settingsUi=hMount('src/components/handover/HandoverEmailSettings.jsx','HandoverEmailSettings',{Button:'Button',Badge:'Badge',Input:'Input',
  base44:{functions:{invoke:async(name,body)=>{hCalls.push({name,body});return {data:body.action==='add'?{...pending,recipients:[...pending.recipients,{email:'team@ivorylane.invalid',state:'pending'}],notice:'Saved. We have emailed a confirmation link.'}:pending};}}}});
 const props={workspace:{id:'tenant-h'}};
 settingsUi.render(props);await hFlush();let tree=settingsUi.render(props);
 hCheck(hCalls[0].name==='manageHandover'&&hCalls[0].body.action==='settings'&&hCalls[0].body.workspaceId==='tenant-h','the card loads the handover addresses for this workspace');
 hCheck(hWords(tree).includes('Pending confirmation')&&hWords(tree).includes('No confirmed handover address')&&hWords(tree).includes('owner@ivorylane.invalid'),'pending state and the owner notice address are shown');
 hCheck(!/[—–]/.test(hWords(tree)),'no em dashes in the card');
 await hButton(tree,'Resend confirmation').props.onClick();
 hCheck(hCalls.at(-1).body.action==='resendConfirmation'&&hCalls.at(-1).body.email==='bookings@ivorylane.invalid','Resend confirmation sends a new link to that address');
 const input=hNodes(tree).find(n=>n.type==='Input');input.props.onChange({target:{value:'team@ivorylane.invalid'}});tree=settingsUi.render(props);
 await hNodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await hFlush();await hFlush();tree=settingsUi.render(props);
 hCheck(hCalls.at(-1).body.action==='add'&&hCalls.at(-1).body.emails==='team@ivorylane.invalid'&&hWords(tree).includes('emailed a confirmation link'),'adding an address sends its confirmation');
 const record={source:'enquiry',id:'lead-1',kind:'appointment',label:'New appointment request',safeguarding:'',brief:{text:'Sarah is getting married in June 2027 and wants an ivory lace gown.',source:'ai',version:1},versions:1,
  details:[{label:'Name',value:'Sarah Example'},{label:'Phone',value:'07700 900000'}],transcript:[{when:'07/12/2026 10:00',speaker:'Visitor',role:'visitor',text:'Hello, I would like a fitting'}],
  email:{state:'failed',recipients:[{email:'bookings@ivorylane.invalid',state:'failed',at:'2026-12-07T10:05:00Z'}],attempts:[],sent_at:'',next_attempt_at:'',fallback:false},would_send_to:['bookings@ivorylane.invalid']};
 const copied=[];const panelCalls=[];
 const panel=hMount('src/components/handover/HandoverPanel.jsx','HandoverPanel',{Button:'Button',Badge:'Badge',navigator:{clipboard:{writeText:async text=>{copied.push(text);}}},
  base44:{functions:{invoke:async(name,body)=>{panelCalls.push(body);return {data:body.action==='resend'?{handover:{...record,email:{...record.email,state:'sending'}},notice:'Handover queued to send again.'}:{handover:record}};}}}});
 const panelProps={workspace:{id:'tenant-h'},source:'enquiry',id:'lead-1'};
 panel.render(panelProps);await hFlush();tree=panel.render(panelProps);
 hCheck(hWords(tree).includes('Sarah is getting married in June 2027')&&hWords(tree).includes('07700 900000')&&hWords(tree).includes('Hello, I would like a fitting'),'the brief, the prospect’s details and the conversation are shown');
 hCheck(hWords(tree).includes('Failed')&&hNodes(tree).some(n=>n.props?.['data-handover-state']==='failed'),'a failed email is shown as failed');
 await hButton(tree,'Copy brief').props.onClick();
 hCheck(copied[0]===record.brief.text,'Copy brief copies the brief');
 await hButton(tree,'Resend').props.onClick();tree=panel.render(panelProps);
 hCheck(panelCalls.at(-1).action==='resend'&&panelCalls.at(-1).source==='enquiry'&&panelCalls.at(-1).id==='lead-1'&&hWords(tree).includes('Handover queued to send again'),'Resend queues the handover again');
 // RC2.1 (review M5): earlier requests with the same email are links and refs only, shown even in the compact view.
 const label='Earlier requests with this email (unverified match)';
 const returning={...record,details:[...record.details,{label,value:'04/12/2026 enquiry, ref 0000EAR1'}],earlier:[{date:'04/12/2026',type:'enquiry',ref:'0000EAR1',text:'04/12/2026 enquiry, ref 0000EAR1',lead:'enquiry:lead-0'}]};
 const earlierPanel=hMount('src/components/handover/HandoverPanel.jsx','HandoverPanel',{Button:'Button',Badge:'Badge',base44:{functions:{invoke:async()=>({data:{handover:returning}})}}});
 earlierPanel.render({...panelProps,compact:true});await hFlush();tree=earlierPanel.render({...panelProps,compact:true});
 const earlierLink=hNodes(tree).find(n=>n.type==='a'&&hWords(n).includes('ref 0000EAR1'));
 hCheck(hWords(tree).includes(label)&&hWords(tree).includes('nobody has checked')&&earlierLink?.props.href==='/portal?workspace=tenant-h&section=leads&lead=enquiry%3Alead-0','a returning visitor’s earlier requests are listed as links to Leads, marked as an unverified match');
 earlierPanel.render(panelProps);tree=earlierPanel.render(panelProps);
 hCheck(hNodes(tree).filter(n=>n.type==='dt'&&hWords(n)===label).length===0&&hNodes(tree).filter(n=>n.type==='a'&&hWords(n).includes('ref 0000EAR1')).length===1,'the earlier requests are shown once, not repeated in Prospect details');
 const warning=hMount('src/components/care/CustomerCarePanel.jsx','HandoverAddressWarning',{base44:{functions:{invoke:async()=>({data:pending})}}});
 warning.render(props);await hFlush();tree=warning.render(props);
 hCheck(hWords(tree).includes('No confirmed handover address'),'Customer care warns when no handover address is confirmed');
 const okWarning=hMount('src/components/care/CustomerCarePanel.jsx','HandoverAddressWarning',{base44:{functions:{invoke:async()=>({data:{...pending,recipients:[{email:'a@b.invalid',state:'confirmed'}]}})}}});
 okWarning.render(props);await hFlush();
 hCheck(okWarning.render(props)===null,'no warning once an address is confirmed');
 // v0.7 booking reliability: the booking banner for the customer (Command Centre) and for Detent staff (customer care).
 const broken={calendar:{state:'reconnect_needed',provider:'outlook',since:'2026-12-08T09:00:00.000Z'},unconfirmed:2,handover_failed:1};
 const banner=hMount('src/components/calendar/BookingHealthBanner.jsx','BookingHealthBanner',{Button:'Button',base44:{functions:{invoke:async()=>({data:broken})}}});
 banner.render(props);await hFlush();tree=banner.render(props);
 hCheck(hWords(tree).includes('Your Microsoft 365 Outlook diary needs reconnecting.')&&hWords(tree).includes('enquiry form')&&hNodes(tree).some(n=>n.type==='Button'&&hWords(n).includes('Reconnect diary')),'the Command Centre says the diary needs reconnecting, with a Reconnect button');
 hCheck(hWords(tree).includes('2 bookings are not yet confirmed by the diary.')&&hWords(tree).includes('1 handover email could not be sent.'),'unconfirmed bookings and failed handover emails are shown');
 hCheck(!/—/.test(hWords(tree)),'no em dashes in the booking banner');
 tree=banner.render({...props,staff:true});
 hCheck(hWords(tree).includes('The customer’s Microsoft 365 Outlook diary needs reconnecting.')&&!hNodes(tree).some(n=>n.type==='Button'),'staff see the same state without a Reconnect button');
 const fine=hMount('src/components/calendar/BookingHealthBanner.jsx','BookingHealthBanner',{Button:'Button',base44:{functions:{invoke:async()=>({data:{calendar:{state:'ok'},unconfirmed:0,handover_failed:0}})}}});
 fine.render(props);await hFlush();
 hCheck(fine.render(props)===null,'no banner when all is well');
 console.log(hChecks+' handover UI checks passed.');
}
// v0.7 widget e2e (storage): the chat frame loads hidden with every page of the business's website and wrote a
// permanent visitor id (kb_visitor_id) to the visitor's device on every page view, before they had opened the chat.
// Nothing is written now until the visitor opens the chat, asks something or starts voice.
{
 let storeChecks=0;const check=(value,label)=>{assert.ok(value,label);storeChecks++;};
 const widgetChat=(extra={})=>{const names=['Loader2','ArrowUp','X','Mic','Square','Volume2','EnquiryForm','BdPrompt','BdCallbackForm','BdAvailability','BdBookingReview','BdBookingStatus','ConversationForm','BookingLinkButton','ShopPanel','ChatCards'];
  const win={location:{origin:'https://app.example.com'},parent:{postMessage(){}},top:{},addEventListener(){},removeEventListener(){},setTimeout,clearTimeout};win.self=win;
  return uiMount.mount('src/components/widget/WidgetChat.jsx','WidgetChat',{ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS,...Object.fromEntries(names.map(n=>[n,n])),listenProactive:()=>()=>{},recordProactive(){},leadSaved:()=>false,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'',clearMemoryToken(){},notifyOff(){},
   window:win,document:{addEventListener(){},removeEventListener(){}},localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem(){return null;},setItem(){},removeItem(){}},widgetHostOrigin:()=>'https://shop.example',cn:()=>'',
   useVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),useLiveVoiceConversation:()=>({phase:'idle',start(){},stop(){}}),base44:{functions:{invoke:async()=>({data:{answer:'Yes.',conversationId:'c1',sessionToken:'t1'}})}},...extra});};
 const saved=new Map();const local={getItem:k=>saved.has(k)?saved.get(k):null,setItem:(k,v)=>saved.set(k,String(v))};const sent=[];
 const chat=widgetChat({localStorage:local,crypto:{randomUUID:()=>'visitor-0001'},base44:{functions:{invoke:async(name,body)=>{sent.push({name,body});return {data:{answer:'Yes.',conversationId:'c1',sessionToken:'t1'}};}}}});
 const props={config:{greeting:'Hello'},workspaceKey:'demo-key'};let tree=chat.render(props);await uiMount.flush();tree=chat.render(props);
 check(!saved.has('kb_visitor_id'),'nothing is written to the device while the chat is closed');
 uiMount.nodes(tree).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'Do you do fittings?'}});tree=chat.render(props);
 await uiMount.nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 const turn=sent.find(s=>/WithAgent$/.test(s.name));
 check(saved.get('kb_visitor_id')==='visitor-0001'&&turn?.body.visitorId==='visitor-0001','the id is created when the visitor first asks something, and sent with the question');
 saved.set('kb_visitor_id','returning-0002');sent.length=0;
 const again=widgetChat({localStorage:local,crypto:{randomUUID:()=>'visitor-0003'},base44:{functions:{invoke:async(name,body)=>{sent.push({name,body});return {data:{answer:'Yes.',conversationId:'c2',sessionToken:'t2'}};}}}});
 tree=again.render(props);uiMount.nodes(tree).find(n=>n.props['aria-label']==='Your question').props.onChange({target:{value:'And alterations?'}});tree=again.render(props);
 await uiMount.nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 check(sent.find(s=>/WithAgent$/.test(s.name))?.body.visitorId==='returning-0002','a returning visitor keeps their saved id');
 console.log(storeChecks+' chat device storage checks passed.');
}
// v0.7 accessibility review (docs/reviews/REVIEW-A11Y.md): the visitor chat's focus, focus ring, short-screen layout,
// target sizes and text sizes, and the Calendar month arrows.
{
 let a11yChecks=0;const check=(value,label)=>{assert.ok(value,label);a11yChecks++;};
 const {buildSnippet}=await import('../src/components/embed/buildSnippet.js');
 const snippet=buildSnippet('https://app.example.invalid','synthetic-embed-key');
 check(snippet.includes("'Chat with the AI assistant'")&&snippet.includes("'Close chat'")&&!snippet.includes('Open AI assistant'),'M1: the launcher\'s spoken name starts with its visible word, Chat');
 check(snippet.indexOf('root.appendChild(button); root.appendChild(panel);')>0,'H1: the launcher comes before the chat, so Tab from the launcher goes into the open chat');
 check(/button\.onfocus = function \(\) \{ var keyboard = true; try \{ keyboard = button\.matches\(':focus-visible'\); \}/.test(snippet)&&snippet.includes("button.style.outline = '3px solid transparent'")&&snippet.includes("'0 0 0 3px #FFFFFF,0 0 0 6px #0E1B2A,'")&&/button\.onblur = function \(\) \{ button\.style\.outline = ''; button\.style\.boxShadow = SHADOW; \}/.test(snippet)&&!/<style|\.textContent = '[^']*\{/.test(snippet),'RC2.1: the launcher has its own white and navy keyboard focus ring, set on the button so no host page style or policy can block it');
 // 9 Dec 2026: the frame is focused with {preventScroll:true}, so opening never scrolls the panel; focus still moves in.
 check(/if\(value&&!was\)\{try\{frame\.focus\(\{preventScroll:true\}\);\}catch\(e\)\{\}post\('detent:focus'\);\}/.test(snippet),'H1: opening the chat moves focus into it');
 check(snippet.includes('window.innerHeight<500')&&snippet.includes("vv.addEventListener('resize',layout)")&&/v\?v\.height:window\.innerHeight/.test(snippet),'H4: under 500px tall the chat is a sheet sized to the visible area, kept in step with the on-screen keyboard');
 const chatSource=fs.readFileSync('src/components/widget/WidgetChat.jsx','utf8');
 check(/readOnly=\{busy \|\| voiceActive\}/.test(chatSource)&&/disabled=\{switchedOff\}/.test(chatSource),'H2: the question box is read-only, not disabled, while a reply is on its way, so focus stays in it');
 check(/event\.data==='detent:focus'/.test(chatSource)&&/querySelector\('\[data-step-heading\]'\)\|\|questionRef\.current/.test(chatSource),'H1: the chat focuses the open form\'s heading or the question box when the page opens it');
 check(!/text-\[1[01]px\]/.test(chatSource),'M3: no 10 or 11px text in the chat (consent, privacy and AI disclosure scale with the visitor\'s text size)');
 check(/kb-send[^"]*h-8 w-8/.test(chatSource)&&/min-h-\[max\(96px,min\(160px,22vh\)\)\] flex-1/.test(chatSource)&&/kb-short-only/.test(chatSource),'M2 and H4: Send is 32px (44px on touch), the conversation keeps 96px, and short screens get the More menu');
 const css=fs.readFileSync('src/index.css','utf8');
 check(/:focus-visible\{outline:2px solid #0E1B2A!important;outline-offset:2px\}/.test(css)&&!/outline-ring\/50/.test(css),'H3: a 2px navy focus outline replaces the faint half-strength amber one');
 check(/\.ep-sidebar :focus-visible[^{]*\{outline-color:#FFFFFF!important\}/.test(css),'H3: the outline is white on the dark navy surfaces');
 check(/@media \(max-height:480px\)\{[^]*\.kb-short-hide\{display:none!important\}/.test(css)&&/@media \(pointer:coarse\)\{\.kb-widget \.kb-send,\.kb-widget \.kb-close\{width:44px;height:44px\}\}/.test(css),'H4 and M2: short-screen layout and 44px touch targets');
 check(/\.ep-cal-mini-head button\{min-width:32px;min-height:32px/.test(fs.readFileSync('src/styles/engage-portal.css','utf8')),'M4: the Calendar month arrows are at least 32px');
 // H2 and M5: the booking form's steps have headings that take focus.
 const focused=[];const form=mount('src/components/widget/BdCallbackForm.jsx','BdCallbackForm',{base44:{functions:{invoke:async()=>({data:{config:{fields:[],privacy_text:'Privacy',duration:15,timezone:'Europe/London'},slots:[]}})}},crypto:{randomUUID:()=>'key'}});
 const fprops={workspaceKey:'k',hostOrigin:'https://h.example.invalid',session:()=>({}),onDone(){},appointment:true};
 let ft=form.render(fprops);await flush();ft=form.render(fprops);
 const heading=nodes(ft).find(n=>n.type==='h2');
 check(heading&&words(heading)==='Book an appointment'&&heading.props.tabIndex===-1&&heading.props['data-step-heading']!==undefined,'M5: the form title is a heading that can take focus');
 heading.props.ref.current={focus:()=>focused.push('form')};
 const boxes=nodes(ft).filter(n=>n.type==='input'&&n.props.type==='checkbox');
 check(boxes.length===2&&boxes.every(n=>/h-5 w-5/.test(n.props.className)),'M2: the consent and updates checkboxes are 20px');
 check(nodes(ft).some(n=>n.type==='span'&&words(n)==='Name (required)'),'L1: Name says it is required, like Email and Phone');
 await nodes(ft).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();ft=form.render(fprops);
 const step=nodes(ft).find(n=>n.type==='h3');
 check(step&&words(step)==='Next available appointment times'&&step.props.tabIndex===-1,'H2: the times step has its own heading for focus to land on');
 check(/<main className="min-h-screen/.test(fs.readFileSync('src/components/AuthLayout.jsx','utf8')),'L5: the sign-in pages have a main landmark');
 check(['src/components/widget/WidgetChat.jsx','src/components/widget/BdAvailability.jsx'].every(f=>!/[" ]animate-spin/.test(fs.readFileSync(f,'utf8'))),'L4: the chat\'s spinners stop when the visitor asks for reduced motion');
 // L2: the phone section menu marks the edge with more sections beyond it, and brings the current section into view.
 const {markScrollCue,showCurrentSection}=await import('../src/lib/navScrollCue.js');
 const navAt=(scrollLeft,clientWidth,scrollWidth)=>({scrollLeft,clientWidth,scrollWidth,dataset:{}});
 const cues=[navAt(0,372,1227),navAt(400,372,1227),navAt(855,372,1227),navAt(0,240,240)].map(nav=>{markScrollCue(nav);return nav.dataset.more;});
 check(cues.join(',')==='right,both,left,','L2: the menu fades on the side that has more sections, and not at all when everything fits');
 const strip={scrollLeft:0,clientWidth:372,scrollWidth:1227,querySelector:()=>({getBoundingClientRect:()=>({left:900,right:980})}),getBoundingClientRect:()=>({left:0,right:372})};
 showCurrentSection(strip);
 check(strip.scrollLeft===884,'L2: a current section past the edge is scrolled into view');
 const portalCss=fs.readFileSync('src/styles/engage-portal.css','utf8');
 check(/\.ep-nav\[data-more=right\]\{-webkit-mask-image:linear-gradient\(to right/.test(portalCss)&&/data-more=both/.test(portalCss),'L2: the fade is drawn on phones');
 // Delivery audit 09/12/2026: at 1360x900 with Settings open the desktop column had links below the fold and no cue.
 const column=(scrollTop,clientHeight,scrollHeight)=>({scrollLeft:0,clientWidth:196,scrollWidth:196,scrollTop,clientHeight,scrollHeight,dataset:{}});
 const downCues=[column(0,520,760),column(120,520,760),column(240,520,760),column(0,700,700)].map(nav=>{markScrollCue(nav);return nav.dataset.more;});
 check(downCues.join(',')==='down,up-down,up,','Sidebar: the desktop column fades at the edge with more links, and not when everything fits');
 const tall={...column(0,520,760),querySelector:()=>({getBoundingClientRect:()=>({top:600,bottom:636,height:36,left:13,right:209})}),getBoundingClientRect:()=>({top:100,bottom:620,left:13,right:209})};
 check(showCurrentSection(tall)===true&&tall.scrollTop===64,'Sidebar: a current link below the fold (Conversations under Settings) is scrolled into view');
 check(showCurrentSection({...column(0,520,760),querySelector:()=>null})===false&&showCurrentSection({...column(0,520,760),querySelector:()=>({getBoundingClientRect:()=>({top:0,bottom:0,height:0})})})===false,'Sidebar: with no current link yet, or one in a closed group, the menu is left alone and tried again on the next render');
 check(/@media \(min-width:601px\)\{\r?\n \.ep-nav\[data-more=down\]\{-webkit-mask-image:linear-gradient\(to bottom/.test(portalCss)&&/data-more=up-down/.test(portalCss),'Sidebar: the column fade is drawn on desktops');
 check(/shownFor\.current!==page&&navs\.length&&navs\.every\(showCurrentSection\)/.test(fs.readFileSync('src/components/ConsoleLayout.jsx','utf8')),'Sidebar: the current link is brought into view once per page, not on every render');
 // L7: Instant replies (and Knowledge) row checkboxes and the info panel's dismiss button are bigger targets.
 check(/@media \(pointer:coarse\)\{\.ep-check\{width:20px;height:20px\}\}/.test(portalCss)&&/\.ep-info \.ep-dismiss\{min-width:24px;min-height:24px/.test(portalCss),'L7: 20px row checkboxes on touch screens and a 24px dismiss button');
 // L8: the conversation log is the only live region for what appears in it, so a holding line or reply is read once.
 const logPart=chatSource.slice(chatSource.indexOf('role="log"'),chatSource.indexOf('{scrolledUp && <button'));
 check(logPart.length>200&&!/role="(?:status|alert)"|aria-live=/.test(logPart.slice(logPart.indexOf('className="kb-scroll'))),'L8: no live region is nested inside the conversation log');
 // L3: each console page has exactly one heading with its title: the page h1 from ConsoleLayout. No panel repeats the
 // title as its own heading, except where the panel also appears without that h1 (guarded, so it is hidden under it).
 const nav=await import('../src/lib/workspaceNavigation.js');
 const titles=new Set([...Object.values(nav.SECTION_COPY),...Object.values(nav.STAFF_SECTION_COPY)].map(copy=>copy[0]));
 check(/<h1>\{copy\[0\]\}<\/h1>/.test(fs.readFileSync('src/components/ConsoleLayout.jsx','utf8')),'L3: the page title is the page h1');
 const standalone=new Set(['src/pages/AdminAskDetent.jsx','src/pages/AdminSupport.jsx']);
 const sources=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?sources(dir+'/'+e.name):e.name.endsWith('.jsx')?[dir+'/'+e.name]:[]);
 const repeats=sources('src').filter(f=>!standalone.has(f)).flatMap(f=>{const text=fs.readFileSync(f,'utf8');return [...text.matchAll(/<h([1-6])[^>]*>([^<{]+)<\/h\1>/g)]
  .filter(m=>titles.has(m[2].trim())&&!/(?:!page|platform|showHeading)&&(?:<div>)?$/.test(text.slice(Math.max(0,m.index-20),m.index))).map(m=>f+': '+m[2].trim());});
 check(repeats.length===0,'L3: no panel repeats its page title as a heading ('+repeats.join('; ')+')');
 check(['src/pages/AskDetent.jsx','src/pages/AdminAskDetent.jsx'].every(f=>/<AskDetentPanel[^>]*showHeading=\{false\}/.test(fs.readFileSync(f,'utf8'))),'L3: Ask Detent pages show one Ask Detent h1');
 console.log(a11yChecks+' accessibility checks passed.');
}
// v0.7 polish D6: the Leads list says Time (not Callback time), shows the appointment type, and gives times in the
// workspace's time zone with GMT or BST, 24-hour by default.
{
 let leadChecks=0;const lCheck=(value,label)=>{assert.ok(value,label);leadChecks++;};
 const data={items:[{id:'callback:1',requestId:'1',source:'callback',type:'Appointment',status:'Qualified',name:'Jane Example',email:'jane@example.invalid',phone:'',summary:'',appointmentType:'Bridal try-on',start:'2026-07-08T14:30:00.000Z',createdAt:'2026-12-08T14:30:00.000Z',teamHandover:null,handover:null}],counts:{shown:1,callbacks:0,enquiries:0,appointments:1,followUp:1},statuses:['New','Qualified'],limited:false};
 const list=uiMount.mount('src/components/leads/LeadsInbox.jsx','LeadList',{base44:{functions:{invoke:async()=>({data})}},Button:'Button',Badge:'Badge',Input:'Input',Link:'Link',QuickActions:'QuickActions',Plus:'Plus',X:'X',Search:'Search',Download:'Download',RefreshCw:'RefreshCw',LeadDetail:'LeadDetail',CallbackCrm:'CallbackCrm',HandoverPanel:'HandoverPanel',BookingHealthBanner:'BookingHealthBanner',AddLeadDialog:'AddLeadDialog',URLSearchParams,useRegionalFormat:()=>({formatZonedDateTime:value=>formatZonedDateTime(value,{display_timezone:'Europe/London'})})});
 const lprops={workspace:{id:'w-leads'}};list.render(lprops);await uiMount.flush();await uiMount.flush();const lt=uiMount.words(list.render(lprops));
 lCheck(lt.includes('Time')&&!lt.includes('Callback time'),'the time column is headed Time');
 lCheck(lt.includes('Bridal try-on'),'the appointment type is shown in the Enquiry column');
 lCheck(lt.includes('08/07/2026 15:30 BST')&&lt.includes('08/12/2026 14:30 GMT'),'times are UK time, 24-hour, with GMT or BST');
 lCheck(lt.includes('Times are shown in UK time (GMT or BST)')&&!lt.includes('Dates use UTC'),'the footer names the time zone');
 // Leads, Add lead: the button opens the Add lead window on this page (not the Calendar's Add booking window). The
 // window sends a callback request or an enquiry to manageCallbacks createLead, with the date as typed (DD/MM/YYYY) and
 // one request id for the life of the window, so a retry is not a second lead. A requested time is shown as Requested.
 {const addButton=uiMount.nodes(list.render(lprops)).find(n=>n.type==='button'&&uiMount.words(n).includes('Add lead'));
  lCheck(addButton&&!uiMount.nodes(list.render(lprops)).some(n=>n.type==='Link'),'Add lead is a button on the Leads page, not a link to the Calendar');
  addButton.props.onClick();const dialog=uiMount.nodes(list.render(lprops)).find(n=>n.type==='AddLeadDialog');lCheck(!!dialog,'Add lead opens the Add lead window');
  const sent=[];const form=uiMount.mount('src/components/leads/AddLeadDialog.jsx','AddLeadDialog',{base44:{functions:{invoke:async(name,body)=>{sent.push({name,body});return {data:{lead:{id:'callback:9',name:body.name}}};}}},Button:'Button',Dialog:'Dialog',DialogContent:'DialogContent',DialogHeader:'DialogHeader',DialogTitle:'DialogTitle',DialogDescription:'DialogDescription',crypto:{randomUUID:()=>'11111111-2222-4333-8444-555555555555'}});
  let saved=null;const fprops={workspace:{id:'w-leads'},onClose(){},onSaved:lead=>{saved=lead;}};let ft=form.render(fprops);
  const input=label=>uiMount.nodes(ft).find(n=>n.type==='label'&&uiMount.words(n).startsWith(label)).children.find(c=>c&&(c.type==='input'||c.type==='textarea'));
  lCheck(uiMount.words(ft).includes('Callback request')&&uiMount.words(ft).includes('Enquiry form')&&uiMount.words(ft).includes('As soon as possible')&&uiMount.words(ft).includes('At a time'),'the window offers both lead types and both call times');
  input('Name').props.onChange({target:{value:'Alex'}});ft=form.render(fprops);input('What they want').props.onChange({target:{value:'A fitting'}});ft=form.render(fprops);
  await uiMount.nodes(ft).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});ft=form.render(fprops);
  lCheck(!sent.length&&/email address or a phone number/.test(uiMount.words(ft)),'an email address or a phone number is required');
  input('Phone').props.onChange({target:{value:'07700 900123'}});ft=form.render(fprops);
  uiMount.nodes(ft).find(n=>n.type==='input'&&n.props.name==='when'&&n.props.value==='time').props.onChange();ft=form.render(fprops);
  input('Date (DD/MM/YYYY)').props.onChange({target:{value:'10/01/2027'}});ft=form.render(fprops);input('Time (24-hour)').props.onChange({target:{value:'14:30'}});ft=form.render(fprops);
  await uiMount.nodes(ft).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
  lCheck(sent.length===1&&sent[0].name==='manageCallbacks'&&sent[0].body.action==='createLead'&&sent[0].body.date==='10/01/2027'&&sent[0].body.time==='14:30'&&sent[0].body.when==='time'&&sent[0].body.leadType==='callback'&&/^[a-zA-Z0-9-]{16,80}$/.test(sent[0].body.clientRequestId)&&saved?.name==='Alex','Add lead sends a scheduled callback with the UK date and a request id');
  dialog.props.onSaved({name:'Alex'});
 }
 {const timed={...data,items:[{...data.items[0],id:'callback:5',type:'Callback',appointmentType:'',start:'',requestedTime:'2027-01-10T14:30:00.000Z',preferredTime:'10/01/2027 at 14:30 UK time',addedBy:'owner@example.invalid'},{...data.items[0],id:'callback:6',type:'Callback',appointmentType:'',start:'',preferredTime:'As soon as possible',status:'New'}]};
  const timedList=uiMount.mount('src/components/leads/LeadsInbox.jsx','LeadList',{base44:{functions:{invoke:async()=>({data:timed})}},Button:'Button',Badge:'Badge',QuickActions:'QuickActions',Plus:'Plus',X:'X',Search:'Search',Download:'Download',RefreshCw:'RefreshCw',LeadDetail:'LeadDetail',CallbackCrm:'CallbackCrm',HandoverPanel:'HandoverPanel',BookingHealthBanner:'BookingHealthBanner',AddLeadDialog:'AddLeadDialog',URLSearchParams,useRegionalFormat:()=>({formatZonedDateTime:value=>formatZonedDateTime(value,{display_timezone:'Europe/London'})})});
  timedList.render(lprops);await uiMount.flush();await uiMount.flush();const tt=uiMount.words(timedList.render(lprops));
  lCheck(tt.includes('Requested: 10/01/2027 14:30 GMT')&&tt.includes('As soon as possible')&&tt.includes('Added by owner@example.invalid'),'a requested time shows in the Time column, a simple callback says As soon as possible, and a lead added by hand says who added it');
 }
 console.log(leadChecks+' leads list checks passed.');
}
// Build 6.1 (2026.12.16v0.16): Conversation behaviour for live voice (src/components/VoiceConversationSettings.jsx) and
// the visitor's microphone prompt (WidgetChat.jsx, widget/micPrompt.js).
{
 let rtChecks=0;const rCheck=(value,label)=>{assert.ok(value,label);rtChecks++;};
 const base={settings:{mode:'recommended',threshold:0.6,prefix_padding_ms:300,silence_duration_ms:650,eagerness:'high',idle_timeout_ms:null,functions_off:[]},customised:false,
  recommended:{},limits:{threshold:{min:0.3,max:0.9,step:0.05},prefix_padding_ms:{min:100,max:1000,step:50},silence_duration_ms:{min:300,max:1500,step:50},idle_timeout_ms:{min:5000,max:30000,step:1000}},
  modes:['recommended','server_vad','semantic_vad'],eagerness:['low','medium','high','auto'],moveBookings:true,
  functions:[{key:'search_knowledge',label:'Look up your approved knowledge',help:'Always on.',locked:true,on:true},{key:'booking_options',label:'Booking and callback options',help:'Shows options.',locked:false,on:true,booking:true,warning:'If you switch this off, a visitor who asks to book in a voice call is told booking is not available by voice.'}],
  mcp:{allowed:false,available:false,message:'Not available yet. Connecting your own MCP servers is coming soon.',servers:[]}};
 const mountAs=(payload,sent)=>{const view=uiMount.mount('src/components/VoiceConversationSettings.jsx','VoiceConversationSettings',{Button:'Button',Switch:'Switch',
  base44:{functions:{invoke:async(name,body)=>{sent.push({name,body});return {data:body.action==='get'?payload:{...payload,...(body.action==='reset'?{customised:false}:{customised:true})}};}}}});
  return view;};
 // Read-only for an agent user: every field disabled, no Save or Reset.
 {const sent=[];const view=mountAs({...base,canEdit:false,staff:false},sent);view.render({workspace:{id:'W1'}});await uiMount.flush();const t=view.render({workspace:{id:'W1'}});
  rCheck(sent[0]?.name==='manageVoiceConversation'&&sent[0].body.action==='get','the section loads from manageVoiceConversation');
  rCheck(uiMount.words(t).includes('Only the account owner or an admin can change these settings.'),'other users are told the settings are read-only');
  rCheck(uiMount.nodes(t).filter(n=>n.type==='input'||n.type==='select').every(n=>n.props.disabled===true),'other users cannot edit any field');
  rCheck(!uiMount.byText(t,'Save conversation behaviour')&&!uiMount.byText(t,'Reset to recommended'),'other users have no Save or Reset');
  rCheck(uiMount.words(t).includes('Not available yet. Connecting your own MCP servers is coming soon.')&&!uiMount.nodes(t).some(n=>n.props?.['data-mcp-gate']!==undefined),'MCP says Not available yet and there is no staff switch for customers');}
 // The owner: plain labels with ranges, the knowledge lookup locked on, save sends the form, Reset to recommended.
 {const sent=[];const view=mountAs({...base,canEdit:true,staff:false,customised:true},sent);view.render({workspace:{id:'W1'}});await uiMount.flush();let t=view.render({workspace:{id:'W1'}});
  const w=uiMount.words(t);
  rCheck(['Automatic turn detection','Turn detection type','Threshold','Prefix padding (ms)','Silence duration (ms)','Idle timeout (seconds)','Eagerness','Tools and functions','MCP servers'].every(x=>w.includes(x)),'every setting on the list has a plain label');
  rCheck(w.includes('Between 300 and 1500 ms.')&&w.includes('Between 5 and 30 seconds.'),'each number shows its allowed range');
  rCheck(!/—/.test(w),'no em dashes in the section');
  const sw=uiMount.nodes(t).filter(n=>n.type==='Switch');
  rCheck(sw.find(n=>n.props['aria-label']==='Look up your approved knowledge')?.props.disabled===true&&sw.find(n=>n.props['aria-label']==='Booking and callback options')?.props.disabled===false,'knowledge lookup is locked on; other functions can be switched');
  rCheck(w.includes('Let your team move bookings is on'),'the booking function shows the move-booking switch');
  rCheck(uiMount.nodes(t).some(n=>n.props?.['data-function-warning']==='booking_options'&&uiMount.words(n).startsWith('Warning: If you switch this off'))&&!uiMount.nodes(t).some(n=>n.props?.['data-function-warning']==='search_knowledge'),'v0.16.1: a function with a side effect shows its warning beside the switch');
  rCheck(w.includes('Off by default.')&&w.includes('pacing and holding lines are tuned without it'),'v0.16.1: idle timeout says it is off by default and why');
  uiMount.nodes(t).find(n=>n.type==='input'&&n.props.name==='silence_duration_ms').props.onChange({target:{value:'900'}});t=view.render({workspace:{id:'W1'}});
  sw.find(n=>n.props['aria-label']==='Booking and callback options').props.onCheckedChange(false);t=view.render({workspace:{id:'W1'}});
  await uiMount.nodes(t).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await uiMount.flush();
  const save=sent.find(s=>s.body.action==='save');
  rCheck(save&&save.body.settings.silence_duration_ms===900&&save.body.settings.idle_timeout_ms===null&&save.body.settings.functions_off.includes('booking_options'),'Save sends the values as numbers, idle timeout off, and the switched-off function');
  t=view.render({workspace:{id:'W1'}});await uiMount.byText(t,'Reset to recommended').props.onClick();await uiMount.flush();
  rCheck(sent.some(s=>s.body.action==='reset')&&uiMount.words(view.render({workspace:{id:'W1'}})).includes('Recommended settings restored'),'Reset to recommended restores the tuned settings');}
 // Detent staff: the MCP servers allowed switch.
 {const sent=[];const view=mountAs({...base,canEdit:true,staff:true},sent);view.render({workspace:{id:'W1'}});await uiMount.flush();const t=view.render({workspace:{id:'W1'}});
  const gate=uiMount.nodes(t).find(n=>n.type==='Switch'&&n.props['aria-label']==='MCP servers allowed');
  rCheck(gate&&gate.props.checked===false,'staff see MCP servers allowed, off by default');
  await gate.props.onCheckedChange(true);rCheck(sent.some(s=>s.body.action==='set_mcp_gate'&&s.body.allowed===true),'the staff switch saves through set_mcp_gate');}
 // The visitor's microphone prompt.
 {const lib=fs.readFileSync('src/components/widget/micPrompt.js','utf8'),widget=fs.readFileSync('src/components/widget/WidgetChat.jsx','utf8');
  const phrase="'To get started, enable microphone access.'";
  rCheck(lib.includes('export const MIC_PROMPT='+phrase)&&widget.includes('const MIC_PROMPT = '+phrase),'the widget and the voice hooks use the same microphone prompt');
  rCheck(['src/components/widget/useLiveVoiceConversation.js','src/components/widget/useVoiceConversation.js'].every(f=>/NotAllowedError'\?MIC_BLOCKED:/.test(fs.readFileSync(f,'utf8'))),'a blocked microphone gives the prompt with steps in both voice modes');
  const micWin={location:{origin:'https://engage-dev.example'}};micWin.self=micWin.top=micWin;let starts=0,liveOpts=null;
  const micChat=uiMount.mount('src/components/widget/WidgetChat.jsx','WidgetChat',{...components,unlockAudio(){},emailDisplay,emailCaption,readMemoryToken:()=>'',createMemoryToken:()=>'f'.repeat(64),clearMemoryToken(){},window:micWin,
   navigator:{permissions:{query:async({name})=>({state:name==='microphone'?'prompt':'granted'})}},
   localStorage:{getItem(){return null;},setItem(){}},sessionStorage:{getItem:key=>String(key).startsWith('detent_voice_notice_')?'1':null,setItem(){},removeItem(){}},widgetHostOrigin:()=>micWin.location.origin,cn:()=>'',
   useVoiceConversation:()=>({phase:'idle',start(){}}),useLiveVoiceConversation:opts=>{liveOpts=opts;return {phase:'idle',start(){starts++;}};},base44:{functions:{invoke:async()=>({data:{}})}}});
  const props={config:{greeting:'Hello',voiceEnabled:true,voiceReady:true,liveVoiceEnabled:true,guidedHandoffEnabled:true},workspaceKey:'mic-key'};
  let t=micChat.render(props);
  await uiMount.nodes(t).find(n=>n.type==='button'&&uiMount.words(n)==='Start voice conversation').props.onClick();await uiMount.flush();t=micChat.render(props);
  rCheck(starts===1,'the microphone is still requested straight away (the permission check is not awaited)');
  rCheck(uiMount.words(t).includes('To get started, enable microphone access. When your browser asks, choose Allow.'),'not yet granted: the chat shows To get started, enable microphone access.');
  const blocked=lib.match(/MIC_BLOCKED=MIC_PROMPT\+'([^']+)'/)[1];
  liveOpts.onError('To get started, enable microphone access.'+blocked);t=micChat.render(props);
  rCheck(uiMount.words(t).includes('Your browser has blocked the microphone for this site.')&&!uiMount.nodes(t).some(n=>n.props?.role==='alert'&&uiMount.words(n).includes('microphone')),'blocked: the steps appear as a chat message (text mode and full screen), not an error');}
 console.log(rtChecks+' conversation behaviour and microphone prompt checks passed.');
}
// Build 6.1 (Paul's feedback 16/12/2026: "extremely complex", "too many steps", features that duplicate each other): the
// Conversation Web editor reads each flow as Trigger, then Preferred response, then optional follow-on steps, and
// Build with AI drafts a flow from a short description for the business to check, edit and save. Synthetic data only.
{
 const uiMount=await import('./helpers/ui-mount.mjs');
 const sf=await import('../src/lib/simpleFlow.js');
 let flowChecks=0;const fcheck=(value,label)=>{assert.ok(value,label);flowChecks++;};
 // Engage 6.1.1 (v0.131): the editor renders the closing message field after each next step (ClosingMessageField);
 // stubbed like every other child (the field itself is checked in tests/spec31-ui.mjs).
 const icons=Object.fromEntries(['Button','Loader2','Sparkles','ArrowUp','ArrowDown','Trash2','Plus','LinesTextarea','ClosingMessageField'].map(n=>[n,n]));
 const libs={NEXT_ACTIONS:sf.NEXT_ACTIONS,SIMPLE_LIMITS:sf.SIMPLE_LIMITS,figureNote:sf.figureNote,flowProblems:sf.flowProblems};
 const editor=uiMount.mount('src/components/bd/SimpleFlowEditor.jsx','SimpleFlowEditor',{...icons,...libs});
 // An existing flow, saved before this build, with two follow-on steps.
 const graph={routes:[{id:'r1',label:'Bringing guests',entry:'a'}],nodes:[{id:'a',purpose:'Start',phrases:['Can I bring my mum?','How many guests?'],variants:[{id:'v1',text:'Of course, guests are welcome.',evidence:[]}]},
  {id:'b',purpose:'When is your wedding?',variants:[{id:'v1',text:'When is your wedding?',evidence:[]}]},{id:'c',purpose:'Offer',variants:[{id:'v1',text:'Shall I find you a time?',evidence:[]}],outcome:'calendar'}],
  edges:[{id:'e1',from:'a',to:'b',priority:0,on:'visitor_input'},{id:'e2',from:'b',to:'c',priority:0,on:'visitor_input'}]};
 let changed=null;const props=()=>({flow:sf.readFlow(graph,'a'),onChange:next=>{changed=next;},sources:[{id:'s1',title:'Prices'}]});
 let tree=editor.render(props());
 const sections=uiMount.nodes(tree).filter(n=>n.type==='section').map(n=>n.props['aria-label']);
 fcheck(sections.join()==='Trigger,Preferred response,Follow-on steps','the editor reads in conversation order: Trigger, then Preferred response, then Follow-on steps');
 fcheck(uiMount.nodes(tree).find(n=>n.type==='LinesTextarea').props.list.join('|')==='Can I bring my mum?|How many guests?','the trigger shows what a visitor might say, one per line');
 fcheck(uiMount.nodes(tree).find(n=>n.type==='textarea'&&n.props['aria-label']==='Preferred response').props.value==='Of course, guests are welcome.','the preferred response shows the saved wording');
 const stepBoxes=uiMount.nodes(tree).filter(n=>n.type==='textarea'&&/^Follow-on step/.test(n.props['aria-label']||''));
 fcheck(stepBoxes.map(n=>n.props.value).join('|')==='When is your wedding?|Shall I find you a time?','the follow-on steps follow, in order');
 fcheck(uiMount.nodes(tree).find(n=>n.type?.name==='NextStepSelect'&&n.props.label==='Next step after step 2').props.value==='calendar','each step shows its next step (Offer an appointment)');
 fcheck(!/Step name|Skip this step once we know|The assistant asks for|Evidence source|Exact quote/.test(uiMount.words(tree)),'the simple editor holds no flowchart-only controls (they are under More options)');
 uiMount.nodes(tree).find(n=>n.type==='textarea'&&n.props['aria-label']==='Preferred response').props.onChange({target:{value:'Of course! You can bring up to four guests.'}});
 fcheck(changed.response.text==='Of course! You can bring up to four guests.'&&changed.steps.length===2,'editing the preferred response changes only that');
 const after=sf.writeFlow(graph,changed);
 fcheck(after.nodes.find(n=>n.id==='a').variants[0].text==='Of course! You can bring up to four guests.'&&JSON.stringify(after.edges)===JSON.stringify(graph.edges),'and is written back into the same saved graph');
 uiMount.byText(tree,'Add a follow-on step').props.onClick();
 fcheck(changed.steps.length===3&&changed.steps[2].text==='','Add a follow-on step adds an empty step at the end');
 uiMount.byText(tree,'Remove step 1').props.onClick();
 fcheck(changed.steps.map(s=>s.nodeId).join()==='c','Remove takes that step out');
 uiMount.nodes(tree).find(n=>n.props['aria-label']==='Move step 2 up').props.onClick();
 fcheck(changed.steps.map(s=>s.nodeId).join()==='c,b','steps can be reordered');
 // Changed for 2026.12.16v0.84 (Paul: the owner's word is approved; asking for a knowledge source to save is overkill).
 // The old check asserted the removed requirement (a figure asked for the exact sentence from approved knowledge). Now a
 // figure only brings a gentle note to check it, with no source or sentence fields, and nothing blocks saving.
 tree=editor.render({...props(),flow:{...sf.readFlow(graph,'a'),response:{text:'Appointments cost £25.',evidence:[]}}});
 const figure=uiMount.nodes(tree).find(n=>n.type?.name==='FigureSource'&&n.props.label==='the preferred response');
 const source=uiMount.mount('src/components/bd/SimpleFlowEditor.jsx','FigureSource',{...icons,...libs}).render(figure.props);
 // Changed for 2026.12.16v0.86 (answer-order audit): the note now also says that drafted wording left unchanged is used
 // only while approved knowledge backs the figure, since such wording is no longer the business's own.
 fcheck(/This mentions £25\. Wording you write or change is said exactly as written, prices included, so check it is right\. Wording drafted for you and left unchanged is used only while your approved knowledge backs that figure\./.test(uiMount.words(source))&&source.props.role==='note'&&!uiMount.nodes(source).some(n=>['select','textarea'].includes(n.type)),'a figure brings a gentle note to check it, and asks for no source or exact sentence');
 fcheck(!sf.flowProblems({...sf.readFlow(graph,'a'),response:{text:'Appointments cost £25.',evidence:[]}},{isNew:true}).length,'a figure with no source never stops saving');
 fcheck(uiMount.mount('src/components/bd/SimpleFlowEditor.jsx','FigureSource',{...icons,...libs}).render({...figure.props,text:'Guests are welcome.'})===null,'wording with no figure asks for no source');
 // A flow with branches (built in the flowchart or imported) still opens: its later steps are left to the flowchart.
 const branched={...graph,edges:[...graph.edges,{id:'e3',from:'a',to:'c',priority:10,on:'visitor_input',when:[{fact:'memory.visitor_asked',op:'eq',value:'pricing'}]}]};
 let advanced=0;tree=editor.render({flow:sf.readFlow(branched,'a'),onChange(){},onAdvanced:()=>advanced++});
 fcheck(/This flow has branches, with 2 later steps/.test(uiMount.words(tree))&&!uiMount.nodes(tree).some(n=>/^Follow-on step \d/.test(n.props?.['aria-label']||'')),'a branched flow loads, with its later steps left to the flowchart');
 uiMount.nodes(tree).find(n=>n.type==='button'&&uiMount.words(n)==='Open the flowchart').props.onClick();fcheck(advanced===1,'Open the flowchart goes to More options');
 // Build with AI: describe, review and edit, save. Nothing is saved before Save to my draft.
 const wizard=uiMount.mount('src/components/bd/SimpleFlowEditor.jsx','FlowWizard',{...icons,...libs,WIZARD_GOAL_OPTIONS:[{value:'answer',label:'Just get a helpful answer'},{value:'appointment',label:'Book an appointment'}]});
 const drafts=[],saves=[],publishes=[];let refuse=true;
 const drafted={name:'Bringing guests',triggers:['Can I bring my mum?'],response:{text:'Of course, guests are welcome.',evidence:[]},action:'',steps:[{text:'Shall I find you a time?',action:'calendar',evidence:[]}]};
 const wprops={sources:[],onCancel(){},onDraft:async answers=>{drafts.push(answers);if(refuse){const e=new Error('502');e.response={data:{error:'The flow could not be drafted just now. Nothing was saved. Try again in a minute, or build the flow yourself with Add a conversation.'}};throw e;}return {flow:drafted,warnings:['Step 1 mentions £500, which could not be matched to your approved knowledge.']};},onSave:async(flow,options)=>{saves.push(flow);publishes.push(options?.publish===true);return true;}};
 let w=wizard.render(wprops);
 const form=()=>uiMount.nodes(w).find(n=>n.type==='form');
 fcheck(/Step 1 of 2/.test(uiMount.words(w))&&['What do visitors ask or say?','What would you like the visitor to do next?','Tone','Anything to avoid?'].every(label=>uiMount.nodes(w).some(n=>n.props['aria-label']===label)),'step 1 asks what visitors say, what they should do next, the tone and anything to avoid');
 await form().props.onSubmit({preventDefault(){}});w=wizard.render(wprops);
 fcheck(!drafts.length&&uiMount.nodes(w).some(n=>n.props.role==='alert'&&/Describe what visitors ask/.test(uiMount.words(n))),'an empty description is explained and nothing is sent');
 uiMount.nodes(w).find(n=>n.props['aria-label']==='What do visitors ask or say?').props.onChange({target:{value:'Brides ask whether they can bring family to the appointment.'}});w=wizard.render(wprops);
 await form().props.onSubmit({preventDefault(){}});w=wizard.render(wprops);
 fcheck(drafts.length===1&&drafts[0].goal==='appointment'&&uiMount.nodes(w).some(n=>n.props.role==='alert'&&/could not be drafted just now\. Nothing was saved/.test(uiMount.words(n)))&&form(),'a failed draft gives a clear reason and stays on step 1 with the answers kept');
 refuse=false;await form().props.onSubmit({preventDefault(){}});w=wizard.render(wprops);
 const review=uiMount.nodes(w).find(n=>n.type?.name==='SimpleFlowEditor');
 fcheck(/Step 2 of 2/.test(uiMount.words(w))&&review?.props.flow===drafted&&review.props.isNew&&/Step 1 mentions £500/.test(uiMount.words(w))&&!saves.length,'the draft opens for review and inline editing with its warnings; nothing is saved yet');
 review.props.onChange({...drafted,response:{text:'',evidence:[]}});w=wizard.render(wprops);
 await uiMount.byText(w,'Save to my draft').props.onClick();w=wizard.render(wprops);
 fcheck(!saves.length&&/Finish the items above/.test(uiMount.words(w)),'a flow without a preferred response is not saved');
 uiMount.nodes(w).find(n=>n.type?.name==='SimpleFlowEditor').props.onChange({...drafted,response:{text:'Of course! Bring whoever you like.',evidence:[]}});w=wizard.render(wprops);
 await uiMount.byText(w,'Save to my draft').props.onClick();
 fcheck(saves.length===1&&saves[0].response.text==='Of course! Bring whoever you like.'&&publishes[0]===false,'Save to my draft saves the edited flow, only when pressed, and does not publish');
 // Changed for 2026.12.16v0.84 (Paul: publish from the same screen). The old check asserted the wizard never offers
 // Publish; it now offers Save and publish beside Save to my draft, which saves and asks the page to publish.
 w=wizard.render(wprops);
 await uiMount.byText(w,'Save and publish').props.onClick();
 fcheck(saves.length===2&&publishes[1]===true&&/Save and publish puts it live now; Save to my draft keeps it as Not published/.test(uiMount.words(w)),'Save and publish saves the flow and asks for it to be published, from the same screen');
 console.log(flowChecks+' simple flow editor and Build with AI checks passed.');
}
