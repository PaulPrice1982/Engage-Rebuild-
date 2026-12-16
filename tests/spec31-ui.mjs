// Spec v3.1 console checks: background upload progress (UP-02, UP-03, SYNC-03, SYNC-T1), and the Suggested quick replies
// and Suggested flows drawers (QQ-01 to QQ-05, FLOW-01 to FLOW-04).
import assert from 'node:assert/strict';
import {mount,nodes,words,flush,byText} from './helpers/ui-mount.mjs';
import {routeRows,filterRows,hasNoConversations,checkConversationName,routeForAdded} from '../src/lib/conversationWebList.js';
import * as flowLib from '../src/lib/conversationFlow.js';
import * as webView from '../src/lib/conversationWebView.js';
// v0.7 uploads: UploadJobs now reads through the shared per-page jobs feed; the harness strips imports, so it is passed in.
import * as jobsLib from '../src/lib/workspaceJobs.js';
let checks=0;const check=(value,label)=>{assert.ok(value,label);checks++;};
const components=Object.fromEntries(['Button','Loader2','Input','Label','Tabs','TabsContent','TabsList','TabsTrigger','Textarea','Dialog','DialogContent','DialogHeader','DialogTitle','DialogDescription','WebsiteManager','Download'].map(n=>[n,n]));
const job=(patch={})=>({id:'j1',type:'knowledge_upload',status:'processing',files:[{index:0,name:'Prices.csv',size:10,stage:'indexing',error:'',sources:[{id:'s1',title:'Prices.csv',chunk_count:300,live:false}],refused:[],skipped:[],chunks_done:100,chunks_total:300}],
 progress:{done:0,total:2,percent:40},can_cancel:true,can_retry:false,updated_date:new Date().toISOString(),finished_at:'',request_id:'r1',...patch});

// 1. Progress comes from the server record; cancel shows the server's answer; completion reloads the knowledge list.
{
 let server=[job()],calls=[],finished=0;
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='list')return {data:{jobs:server}};if(body.action==='cancel'){server=[job({status:'cancel_requested',can_cancel:false})];return {data:{job:server[0]}};}throw new Error('unexpected');};
 const panel=mount('src/components/knowledge/UploadJobs.jsx','UploadJobs',{...components,...jobsLib,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'},onFinished:()=>finished++};
 panel.render(props);await flush();let tree=panel.render(props);
 check(calls[0].name==='manageJobs'&&calls[0].body.action==='list'&&calls[0].body.workspaceId==='w1','the panel reads its jobs from the server, so a reload or second tab sees the same uploads');
 const bar=nodes(tree).find(n=>n.type==='progress');
 check(bar&&bar.props.value===40,'progress is the server-reported percentage');
 check(words(tree).includes('100 of 300 passages')&&words(tree).includes('Reading'),'per-file stage and counts are shown');
 check(!words(tree).includes('Added'),'nothing is reported as added while the job is running');
 byText(tree,'Cancel').props.onClick();await flush();tree=panel.render(props);
 check(calls.some(c=>c.body.action==='cancel'&&c.body.jobId==='j1'),'cancel is sent to the server');
 check(words(tree).includes('Cancelling…')&&!byText(tree,'Cancel'),'the panel shows the server’s cancel state, not an assumed result');
 server=[job({status:'completed',can_cancel:false,progress:{done:2,total:2,percent:100},finished_at:new Date().toISOString(),files:[{...job().files[0],stage:'indexed',sources:[{id:'s1',title:'Prices.csv',chunk_count:300,live:true}]}]})];
 panel.render({...props,refreshKey:1});await flush();tree=panel.render({...props,refreshKey:1});
 check(words(tree).includes('Added')&&finished===1,'once the server reports the job finished, the knowledge list reloads');
 check(!nodes(tree).some(n=>n.type==='progress'),'a finished job shows no progress bar');
 // v0.7 polish: the review line reflects the Knowledge list now, not the live flag saved when the job finished.
 // RC2: rc2-local's server-reported upload status replaces approvedIds; a finished, not-yet-approved upload still asks for approval.
 check(words(panel.render({...props,refreshKey:1})).includes('Approve it to put it in use'),'a finished upload whose source is not approved asks for review');
 check(!words(panel.render({...props,refreshKey:1,approvedIds:new Set(['s1'])})).includes('Review and approve the new knowledge'),'once its source is approved, the upload no longer asks for review');
}
// 2. Retry of a partly failed upload, and a refused retry, show the server's answer and error.
{
 let server=[job({status:'partially_failed',can_cancel:false,can_retry:true,files:[{index:0,name:'Bad.zip',size:3,stage:'failed',error:'The zip could not be read.',sources:[],refused:[],skipped:[],chunks_done:0,chunks_total:0}],finished_at:new Date().toISOString()})];
 let refuse=true;
 const invoke=async(name,body)=>{if(body.action==='list')return {data:{jobs:server}};if(body.action==='retry'){if(refuse){const e=new Error('409');e.response={data:{error:'Only a failed job can be retried.',job:server[0]}};throw e;}server=[job({status:'queued',can_retry:false,progress:{done:0,total:2,percent:0}})];return {data:{job:server[0]}};}};
 const panel=mount('src/components/knowledge/UploadJobs.jsx','UploadJobs',{...components,...jobsLib,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'}};panel.render(props);await flush();let tree=panel.render(props);
 check(words(tree).includes('The zip could not be read.')&&words(tree).includes('Partly added'),'a partly failed upload shows which file failed and why');
 byText(tree,'Retry failed files').props.onClick();await flush();tree=panel.render(props);
 check(nodes(tree).some(n=>n.props?.role==='alert'&&words(n).includes('Only a failed job can be retried.')),'a refused retry shows the server’s reason');
 refuse=false;byText(tree,'Retry failed files').props.onClick();await flush();tree=panel.render(props);
 check(words(tree).includes('Waiting to start'),'a retry shows the job queued again');
}
// 3. Upload dialog: a queued upload is confirmed by the server; a dropped connection is reconciled by request id.
{
 const sent=[];let mode='queued';
 const invoke=async(name,body)=>{
  if(name==='ingestDocument'){sent.push(body.get('requestId'));if(mode==='dropped')throw new Error('Network Error');return {data:{job:{id:'j9',status:'queued'},queued:true},status:202};}
  if(name==='manageJobs')return {data:{jobs:mode==='dropped'?[{id:'j9',request_id:sent.at(-1),status:'queued'}]:[]}};
 };
 const toasts=[];let saved=0,openState=true;
 const dialog=mount('src/components/knowledge/AddKnowledgeDialog.jsx','AddKnowledgeDialog',{...components,FormData,File,useToast:()=>({toast:t=>toasts.push(t.title)}),readPublicPageInBrowser:async()=>({}),base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'},open:true,onOpenChange:v=>{openState=v;},onSaved:()=>saved++};
 const submit=async()=>{let view=dialog.render(props);nodes(view).find(n=>n.type==='Tabs').props.onValueChange('file');view=dialog.render(props);
  nodes(view).find(n=>n.props.id==='source-file').props.onChange({target:{files:[new File(['a,b\n1,2'],'Prices.csv')]}});view=dialog.render(props);
  await nodes(view).find(n=>n.type==='form'&&nodes(n).some(i=>i.props.id==='source-file')).props.onSubmit({preventDefault(){}});await flush();};
 await submit();
 check(sent.length===1&&/^[0-9a-f]{20,}$/i.test(sent[0]),'each upload carries a request id, so a resent request returns the same job');
 check(toasts.at(-1)?.includes('Upload received')&&saved===1&&openState===false,'a queued upload is reported as received and being read, not as imported');
 mode='dropped';openState=true;await submit();
 check(toasts.at(-1)?.includes('Upload received')&&toasts.length===2,'a dropped connection is checked against the server (by request id) before anything is reported');
}
// 4. Suggested quick replies: server-side list, per-item results, failures stay selected, one idempotency key per attempt.
{
 const drawerGlobals={...components,Search:'Search',X:'X',Sparkles:'Sparkles',Pencil:'Pencil',formatDate:v=>String(v).slice(0,10)};
 const item=(id,status,extra={})=>({id,type:'quick_reply',status,title:'Question '+id,canonical_intent:'Question '+id,aliases:['Other '+id],distinct_count:6,sample_count:10,unanswered_count:2,date_range:{from:'2026-11-01',to:'2026-12-01'},
  proposed_answer:status==='ready'?'Answer '+id:'',knowledge_refs:status==='ready'?[{source_id:'s',title:'Visiting us'}]:[],missing_facts:status==='needs_answer'?[{question:'Question '+id,reason:'Your approved knowledge does not answer this yet.'}]:[],excerpts:['said '+id],revision:2,...extra});
 let accepted=new Set(),calls=[],acceptResponse=null;
 const list=()=>({items:[item('a',accepted.has('a')?'accepted':'ready'),item('b','ready'),item('c','needs_answer')],matching:3,page:1,pages:2,pageSize:20,counts:{total:3,open:3,ready:2,needs_answer:1,accepted:0,dismissed:0},job:null,lastRun:{finished_at:'2026-12-07T10:00:00Z',result:{conversations:10}}});
 const call=async(action,body)=>{calls.push({action,body});
  if(action==='proposals')return list();
  if(action==='accept'){if(acceptResponse)return acceptResponse;accepted.add('a');return {results:[{id:'a',outcome:'accepted',message:'Accepted.'},{id:'b',outcome:'unsupported',message:'This answer says "free", which your approved knowledge does not.'}],accepted:1};}
  if(action==='supply')return {ok:true,message:'Added to your knowledge as a draft.'};
  throw new Error('unexpected '+action);};
 const drawer=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',drawerGlobals);
 const props={kind:'quick_reply',open:true,call,listAction:'proposals',onClose(){}};
 drawer.render(props);await flush();let tree=drawer.render(props);
 check(calls[0].action==='proposals'&&calls[0].body.status==='open'&&calls[0].body.page===1&&calls[0].body.pageSize===20,'the drawer asks the server for one page of open suggestions');
 check(words(tree).includes('Asked in 6 of 10 conversations')&&words(tree).includes('Page 1 of 2 · 3 suggestions'),'sample size, date range and accurate paging come from the server');
 const box=id=>nodes(tree).find(n=>n.props?.['aria-label']==='Select Question '+id);
 check(box('c').props.disabled===true,'a suggestion that needs an answer cannot be accepted');
 box('a').props.onChange();tree=drawer.render(props);box('b').props.onChange();tree=drawer.render(props);
 check(words(tree).includes('2 selected'),'items can be selected');
 await byText(tree,'Add selected').props.onClick();await flush();tree=drawer.render(props);
 const acceptCall=calls.find(c=>c.action==='accept');
 check(acceptCall.body.ids.join(',')==='a,b'&&acceptCall.body.revisions.a===2&&acceptCall.body.idempotencyKey,'accept sends the ids, the revisions seen and an idempotency key');
 check(words(tree).includes('1 accepted. 1 could not be used')&&words(tree).includes('1 selected'),'the result is per item and the failure stays selected');
 check(words(tree).includes('your approved knowledge does not'),'the reason for the failure is shown against the item');
 check(nodes(tree).find(n=>n.props?.['data-status']&&words(n).includes('Question a')).props['data-status']==='accepted','accepted is shown only after the server reports it');
 byText(tree,'Supply answer').props.onClick();tree=drawer.render(props);
 nodes(tree).find(n=>n.props?.['aria-label']==='Your answer to Question c').props.onChange({target:{value:'We charge £45.'}});tree=drawer.render(props);
 await byText(tree,'Add to knowledge').props.onClick();await flush();tree=drawer.render(props);
 check(calls.some(c=>c.action==='supply'&&c.body.id==='c'&&c.body.answer==='We charge £45.'&&c.body.expectedRevision===2),'a missing fact is supplied with the revision seen');
 check(words(tree).includes('Added to your knowledge as a draft.'),'the drawer says the answer waits for approval as knowledge');
 const errorCall=async(action)=>{if(action==='accept'){const e=new Error('500');e.response={data:{error:'Instant replies could not be updated. Please try again.'}};throw e;}return list();};
 const failing=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',drawerGlobals);
 const fprops={...props,call:errorCall};failing.render(fprops);await flush();tree=failing.render(fprops);
 nodes(tree).find(n=>n.props?.['aria-label']==='Select Question b').props.onChange();tree=failing.render(fprops);
 await byText(tree,'Add selected').props.onClick();await flush();tree=failing.render(fprops);
 check(nodes(tree).some(n=>n.props?.role==='alert')&&words(tree).includes('1 selected')&&!words(tree).includes('accepted.'),'a failed request shows the error and keeps the selection; nothing is shown as accepted');
}
// 5. Suggested flows: preview opens in the editor without saving; approval goes into the draft at the revision seen.
{
 const flowItem={id:'f1',type:'flow',status:'ready',title:'Visitors who ask about fittings',canonical_intent:'fitting',aliases:[],distinct_count:5,sample_count:10,unanswered_count:1,date_range:{},
  graph_patch:{entry:'s-a',items:[{id:'i1',label:'How much is a fitting?'},{id:'i2',label:'Can I book one?'}],edges:[]},missing_facts:[],ambiguities:['After "fitting", visitors went two ways about equally often.'],excerpts:[],revision:1};
 let calls=[],drafted=null,previewed=null;
 const call=async(action,body)=>{calls.push({action,body});
  if(action==='flow_proposals')return {items:[flowItem],matching:1,page:1,pages:1,pageSize:20,counts:{total:1,open:1,ready:1},job:{status:'processing',stage:'reading conversations',progress:{percent:40}},lastRun:null};
  if(action==='preview_proposal')return {valid:true,errors:[],added:{nodes:['s-a','s-b'],edges:['e']},graph:{nodes:[1,2]}};
  if(action==='simulate')return {reached:2,expected:2,writes:false};
  if(action==='apply_proposals')return {results:[{id:'f1',outcome:'drafted',message:'Added to your draft.'}],drafted:1,revision:8};
  throw new Error('unexpected '+action);};
 const drawer=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',{...components,Search:'Search',X:'X',Sparkles:'Sparkles',Pencil:'Pencil',formatDate:v=>String(v)});
 const props={kind:'flow',open:true,call,listAction:'flow_proposals',draftRevision:7,onClose(){},onDrafted:out=>{drafted=out;},onPreview:(graph,id)=>{previewed={graph,id};}};
 drawer.render(props);await flush();let tree=drawer.render(props);
 check(words(tree).includes('Reading conversations · 40%')&&byText(tree,'Analysing…').props.disabled===true,'analysis progress is the server’s, and a second run cannot be started while one runs');
 check(words(tree).includes('How much is a fitting?')&&words(tree).includes('two ways about equally often'),'the steps and any ambiguity are shown');
 await byText(tree,'Simulate').props.onClick();await flush();tree=drawer.render(props);
 check(words(tree).includes('reached 2 of 2 steps. Nothing was saved.'),'simulation reports the path and writes nothing');
 await byText(tree,'Open in editor').props.onClick();await flush();
 check(previewed?.id==='f1'&&previewed.graph.nodes.length===2&&!calls.some(c=>c.action==='apply_proposals'),'open in editor loads the preview without saving');
 tree=drawer.render(props);nodes(tree).find(n=>n.props?.['aria-label']==='Select Visitors who ask about fittings').props.onChange();tree=drawer.render(props);
 await byText(tree,'Approve into draft').props.onClick();await flush();tree=drawer.render(props);
 check(calls.find(c=>c.action==='apply_proposals').body.expectedRevision===7&&drafted?.revision===8,'approval goes into the draft at the revision the editor saw');
 check(words(tree).includes('1 added to your draft.'),'the drawer reports what was added; publishing stays a separate step');
}
// 6. UI prototype: the panel docks beside the list, its answer can be edited in place, and Escape closes it.
{
 const item={id:'q1',type:'quick_reply',status:'ready',title:'Can I bring a guest?',canonical_intent:'guest',aliases:[],distinct_count:3,sample_count:9,unanswered_count:0,date_range:{from:'2026-11-01',to:'2026-12-01'},
  proposed_answer:'Ask the bridal team.',knowledge_refs:[{source_id:'s',title:'Visiting'}],missing_facts:[{question:'Is there a fee?',reason:'Your knowledge does not say.'}],excerpts:['can my mum come'],revision:4};
 let calls=[],closed=0,keyHandler=null;
 const call=async(action,body)=>{calls.push({action,body});if(action==='proposals')return {items:[item],matching:1,page:1,pages:1,pageSize:20,counts:{total:1,open:1,ready:1},job:null,lastRun:null};return {ok:true};};
 const win={addEventListener:(type,fn)=>{if(type==='keydown')keyHandler=fn;},removeEventListener(){}};
 const drawer=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',{...components,Search:'Search',X:'X',Sparkles:'Sparkles',Pencil:'Pencil',formatDate:v=>String(v),window:win});
 const props={kind:'quick_reply',open:true,call,listAction:'proposals',onClose(){closed++;}};
 drawer.render(props);await flush();let tree=drawer.render(props);
 check(tree.type==='aside'&&tree.props.className.includes('ep-side-panel')&&tree.props['aria-label']==='Suggested quick replies','by default the panel is a docked side panel, not a dimmed overlay');
 check(words(tree).includes('Review the proposed items before adding them.')&&words(tree).includes('Source: 3 recent conversations'),'the panel has the intro and a Source expander');
 check(words(tree).includes('Missing: Is there a fee? Your knowledge'),'a missing fact that ends in a question mark gains no extra full stop');
 check(byText(tree,'Add selected (0)').props.disabled===true,'Add selected is disabled until something is selected');
 nodes(tree).find(n=>n.props?.['aria-label']==='Edit the proposed answer to Can I bring a guest?').props.onClick();tree=drawer.render(props);
 nodes(tree).find(n=>n.props?.['aria-label']==='Proposed answer to Can I bring a guest?').props.onChange({target:{value:'Ask the bridal team about guests.'}});tree=drawer.render(props);
 await byText(tree,'Save answer').props.onClick();await flush();
 check(calls.some(c=>c.action==='proposal_edit'&&c.body.id==='q1'&&c.body.answer==='Ask the bridal team about guests.'&&c.body.expectedRevision===4),'the pencil edits the proposed answer on the server, with the revision seen');
 keyHandler({key:'Escape',defaultPrevented:false});
 check(closed===1,'Escape closes the panel');
 const overlay=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',{...components,Search:'Search',X:'X',Sparkles:'Sparkles',Pencil:'Pencil',formatDate:v=>String(v)});
 overlay.render({...props,docked:false});await flush();tree=overlay.render({...props,docked:false});
 check(tree.type==='div'&&nodes(tree).some(n=>n.type==='aside'&&n.props['aria-modal']==='true'),'docked={false} keeps the overlay drawer for callers that want it');
}
// 7. Conversation Web page (UI prototype 07/12/2026; first-look review 08/12/2026): one place. The list of conversations
// stays on screen and the add form, the editor and the upload steps open inside it with a Close button. Suggested flows
// is first, and opens by itself when there are no conversations at all. Add a conversation is an inline form (a browser
// prompt() is blocked in embedded and preview browsers) that saves a real draft route, rereading the draft once on a
// revision conflict. A suggested flow opens in the editor and is saved as a draft with its proposal id.
// Changed 08/12/2026 because the behaviour under test changed at the customer's request: the earlier checks expected a
// separate editor screen ("Back to Conversation Web"), a prompt() and the setup steps opening by themselves.
{
 const node=(id,extra={})=>({id,purpose:'Step '+id,phrases:[],follow_up_concepts:[],variants:[],...extra});
 const live={routes:[{id:'r1',label:'Fittings',entry:'a'},{id:'r2',label:'Prices',entry:'c'}],nodes:[node('a',{phrases:['Can I book a fitting?']}),node('b'),node('c')],edges:[{id:'e1',from:'a',to:'b',priority:10}]};
 const draft={...live,routes:[...live.routes,{id:'r3',label:'Alterations',entry:'d'}],nodes:[node('a',{phrases:['Can I book a fitting?'],layout:{x:400,y:9}}),node('b'),node('c',{purpose:'Changed wording'}),node('d')]};
 const rows=routeRows(draft,live);
 check(rows.map(r=>r.status).join()==='Live,Draft,Not published','each conversation shows Live, Draft (changed since publishing) or Not published from the real graphs; moving a box is not a change');
 check(rows[0].description==='Starts when a visitor says "Can I book a fitting?" · 2 steps'&&rows[0].phrase==='Can I book a fitting?','a row describes how the conversation starts and how many steps it has');
 check(filterRows(rows,'changed','all').map(r=>r.id).join()==='r2'&&filterRows(rows,'','Not published').map(r=>r.id).join()==='r3','search reads step wording and the status filter uses the row status');
 check(hasNoConversations({graph:null,live:null})&&!hasNoConversations({graph:draft,live:null})&&!hasNoConversations({graph:null,live}),'the workspace counts as having no conversations only when the draft and the live version are both empty');
 check(checkConversationName('',rows)&&checkConversationName('x'.repeat(81),rows)&&/already have a conversation called "fittings"/.test(checkConversationName(' fittings ',rows))&&checkConversationName('Wedding dresses',rows)==='','the add form needs a name of up to 80 characters that no other conversation has');
 check(routeForAdded(draft,['zz','d'])?.id==='r3'&&routeForAdded(draft,['b'])===null,'a flow approved into the draft is found by the first step the server added');

 // Engage 6.1.1 (v0.131): ConversationWebPanel now renders the step's closing message field (ClosingMessageField);
 // stubbed like every other child, and the field itself is checked at the end of this file.
 const stub=Object.fromEntries(['Button','Loader2','Save','Upload','PlayCircle','CheckCircle2','Rocket','RotateCcw','Lightbulb','X','BookOpen','ConversationFlowDesigner','ConceptPicker','SuggestionsDrawer','UploadAndGoPanel','ConversationWebList','AddConversationForm',
  'Info','Search','GitBranch','FolderOpen','Sparkles','RowMenu','UsageFilters','HitsLine','QuickActions','UploadJobs','SimpleFlowEditor','FlowWizard','ChevronDown','ChevronRight','ClosingMessageField'].map(n=>[n,n]));
 const simpleFlowLib=await import('../src/lib/simpleFlow.js');
 const list=mount('src/components/bd/ConversationWebList.jsx','ConversationWebList',{...stub,AMBER_BUTTON:'amber',currentMonth:()=>'2026-12',byActivity:(items)=>items,useUsageHits:()=>({hits:new Map([['r1',4]])}),ROUTE_STATUSES:['Live','Draft','Not published'],filterRows});
 const opened=[];
 const lprops={workspace:{id:'w1'},rows,revision:7,liveVersion:3,busy:false,dirty:false,suggestOpen:false,onSuggest(){},onAdd(){},onOpen:r=>opened.push(['open',r.id]),onSimulate:r=>opened.push(['simulate',r.id]),onSteps(){},onTranscripts(){},onHistory(){},onUpload(){},onTest(){},knowledgeHref:'/portal?section=knowledge'};
 let tree=list.render(lprops);
 check(words(tree).includes('Draft revision 7, live version 3')&&words(nodes(tree).find(n=>n.type==='Button'))==='Suggested flows'&&words(tree).includes('Add a conversation'),'Suggested flows is the first button of the header actions row, then Add a conversation; the info card states the draft revision and live version');
 check(nodes(tree).some(n=>n.type==='a'&&n.props.href==='/portal?section=knowledge'),'the info card links to the Knowledge page');
 check(nodes(tree).filter(n=>n.type==='li').length===3&&nodes(tree).some(n=>n.type==='HitsLine'&&n.props.count===4),'every conversation is a row with its hits this month');
 byText(tree,'Open').props.onClick();byText(tree,'Simulate').props.onClick();
 check(opened.join()==='open,r1,simulate,r1','Open and Simulate act on that conversation');
 const quick=nodes(tree).find(n=>n.type==='QuickActions').props.items.map(i=>i.label);
 // Changed 16/12/2026 (build 6.1) because the behaviour under test changed at the customer's request (Paul: remove
 // features that duplicate each other): Quick actions no longer repeat Suggested flows and Add a conversation, which
 // head the page as its first buttons.
 check(quick[0]==='Upload example conversations'&&!quick.includes('Suggested flows')&&!quick.includes('Add a conversation')&&!quick.some(l=>/knowledge and conversations/.test(l)),'Quick actions do not repeat the header buttons; the setup without the knowledge steps is Upload example conversations');
 check(!byText(tree,'Build with AI'),'Build with AI is offered only where the page can open it');
 {let built=0;const withBuild=list.render({...lprops,onBuild:()=>built++});const buttons=nodes(withBuild).filter(n=>n.type==='Button').map(n=>words(n));
  check(buttons[0]==='Suggested flows'&&buttons[1]==='Build with AI'&&buttons[2]==='Add a conversation','the header row reads Suggested flows, Build with AI, Add a conversation');
  byText(withBuild,'Build with AI').props.onClick();check(built===1,'Build with AI opens the wizard');}
 tree=list.render({...lprops,panel:{type:'Editor',props:{},children:[]},openEntry:'c'});
 check(nodes(tree).some(n=>n.type==='Editor')&&nodes(tree).findIndex(n=>n.type==='Editor')<nodes(tree).findIndex(n=>n.type==='ul')&&words(tree).includes('In the editor'),'what is open shows inside the page above the list, and the open conversation is marked');
 nodes(tree).find(n=>n.type==='input'&&n.props.type==='search').props.onChange({target:{value:'nothing like this'}});tree=list.render(lprops);
 check(words(tree).includes('No records match these filters.'),'an empty search shows the empty state');

 // The inline form: client checks first, and the typed values stay until the server has saved.
 const form=mount('src/components/bd/ConversationWebList.jsx','AddConversationForm',{...stub,AMBER_BUTTON:'amber',checkConversationName});
 let created=[],answer=false;const fprops={rows,busy:false,error:'',onCreate:async(...args)=>{created.push(args);return answer;},onCancel(){}};
 let ftree=form.render(fprops);
 await nodes(ftree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});ftree=form.render(fprops);
 check(!created.length&&nodes(ftree).some(n=>n.props?.role==='alert'&&/Type a name/.test(words(n))),'an empty name is explained and nothing is sent');
 const [nameBox,phraseBox]=nodes(ftree).filter(n=>n.type==='input');
 nameBox.props.onChange({target:{value:'Wedding dresses'}});phraseBox.props.onChange({target:{value:'Can I try on dresses?'}});ftree=form.render(fprops);
 await nodes(ftree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});ftree=form.render(fprops);
 check(JSON.stringify(created)==='[["Wedding dresses","Can I try on dresses?"]]'&&nodes(ftree).find(n=>n.type==='input').props.value==='Wedding dresses','a valid name is sent, and kept on screen while the save has not succeeded');

 let server={graph:draft,revision:7,live,history:[{version:3,status:'published'}],blockers:[],imports:[],sources:[],separation:false};const sent=[];let conflict=false;
 const invoke=async(name,body)=>{sent.push(body);if(body.action==='get')return {data:server};
  if(body.action==='save'){if(conflict){conflict=false;server={...server,revision:server.revision+1};const e=new Error('409');e.response={status:409,data:{error:'Someone else changed this draft. Reload it and try again.'}};throw e;}
   if(body.expectedRevision!==server.revision)throw new Error('stale save');server={...server,graph:body.graph,revision:server.revision+1};return {data:{saved:true,revision:server.revision}};}
  throw new Error('unexpected '+body.action);};
 const globals={...stub,base44:{functions:{invoke}},useToast:()=>({toast(){}}),OUTCOME_LABELS:{},testedPath:flowLib.testedPath,addRoute:flowLib.addRoute,routeRows,hasNoConversations,routeForAdded,...webView,AMBER_BUTTON:'amber',StepTypeChanger:'StepTypeChanger',
  readFlow:simpleFlowLib.readFlow,writeFlow:simpleFlowLib.writeFlow,addFlow:simpleFlowLib.addFlow,
  URL,globalThis:{location:{href:'https://engage.example/portal?workspace=w1&section=flows'}}};
 const panel=mount('src/components/bd/ConversationWebPanel.jsx','ConversationWebPanel',globals);
 const props={workspace:{id:'w1'},page:true};
 const inPanel=t=>nodes(nodes(t).find(n=>n.type==='ConversationWebList')?.props.panel);
 panel.render(props);await flush();await flush();tree=panel.render(props);
 let shown=nodes(tree).find(n=>n.type==='ConversationWebList');
 check(shown&&shown.props.rows.length===3&&!inPanel(tree).length&&!nodes(tree).find(n=>n.type==='SuggestionsDrawer').props.open,'with conversations the page opens on the list with nothing else open');
 check(shown.props.knowledgeHref==='/portal?workspace=w1&section=knowledge','the Knowledge link keeps the workspace');
 shown.props.onOpen(shown.props.rows[1]);tree=panel.render(props);
 // Changed 16/12/2026 (build 6.1) because the behaviour under test changed at the customer's request (Paul: too many
 // steps): Open now shows the simple editor (trigger, preferred response, follow-on steps) first, with the flowchart
 // behind More options, instead of the flowchart straight away.
 check(inPanel(tree).some(n=>n.type==='SimpleFlowEditor'&&n.props.flow?.entry==='c'&&n.props.flow?.name==='Prices')&&!inPanel(tree).some(n=>n.type==='ConversationFlowDesigner')&&words(inPanel(tree)).includes('Editing: Prices')&&byText(inPanel(tree),'Publish')&&nodes(tree).find(n=>n.type==='ConversationWebList').props.openEntry==='c','Open shows that conversation in the simple editor inside the page, beside the list, with Save draft and Publish');
 nodes(inPanel(tree)).find(n=>n.type==='button'&&words(n).includes('More options')).props.onClick();tree=panel.render(props);
 check(inPanel(tree).some(n=>n.type==='ConversationFlowDesigner'&&n.props.selected==='c')&&!nodes(inPanel(tree)).some(n=>n.props?.role==='tab'&&words(n)==='All steps'),'More options shows the flowchart at that conversation; the duplicate All steps tab is gone');
 check(!byText(inPanel(tree),'Suggested flows'),'the editor does not repeat the Suggested flows button that heads the page');
 nodes(inPanel(tree)).find(n=>n.type==='button'&&words(n).includes('Close editor')).props.onClick();tree=panel.render(props);
 check(!inPanel(tree).length,'Close editor returns to the list alone');

 shown=nodes(tree).find(n=>n.type==='ConversationWebList');shown.props.onAdd();tree=panel.render(props);
 let addForm=inPanel(tree).find(n=>n.type==='AddConversationForm');
 check(addForm&&addForm.props.rows.length===3,'Add a conversation opens the inline form in the page');
 conflict=true;
 const ok=await addForm.props.onCreate('Wedding dresses','Can I try on dresses?');await flush();tree=panel.render(props);
 const saves=sent.filter(b=>b.action==='save'),save=saves.at(-1);
 const route=save?.graph.routes.find(r=>r.label==='Wedding dresses');
 check(ok===true&&saves.length===2&&saves[0].expectedRevision===7&&save.expectedRevision===8&&route&&save.graph.nodes.find(n=>n.id===route.entry).phrases[0]==='Can I try on dresses?','a revision conflict rereads the draft and saves the new conversation once more at the latest revision, with its first phrase');
 check(server.graph.routes.length===4&&inPanel(tree).some(n=>n.type==='SimpleFlowEditor'&&n.props.flow?.entry===route.entry)&&words(inPanel(tree)).includes('Editing: Wedding dresses'),'the saved conversation opens in the editor');
 shown=nodes(tree).find(n=>n.type==='ConversationWebList');shown.props.onAdd();tree=panel.render(props);
 const refusing=async(name,body)=>{if(body.action==='save'){const e=new Error('400');e.response={status:400,data:{error:'The Conversation Web is too large or not readable.'}};throw e;}return invoke(name,body);};
 globals.base44.functions.invoke=refusing;
 const refused=await inPanel(tree).find(n=>n.type==='AddConversationForm').props.onCreate('Veils','');tree=panel.render(props);
 check(refused===false&&inPanel(tree).find(n=>n.type==='AddConversationForm').props.error==='The Conversation Web is too large or not readable.','a refused save keeps the form open with the server’s reason');
 globals.base44.functions.invoke=invoke;

 // From a conversation-derived suggestion: Open in editor shows the suggested graph; Save draft sends the proposal id.
 const suggested={...server.graph,routes:[...server.graph.routes,{id:'s-route',label:'Alterations questions',entry:'s-abc'}],nodes:[...server.graph.nodes,node('s-abc',{phrases:['Do you do alterations?']})]};
 nodes(tree).find(n=>n.type==='SuggestionsDrawer').props.onPreview(suggested,'proposal-1',{entry:'s-abc',valid:true});tree=panel.render(props);
 check(inPanel(tree).some(n=>n.type==='SimpleFlowEditor'&&n.props.flow?.entry==='s-abc'&&n.props.flow?.triggers?.[0]==='Do you do alterations?')&&words(inPanel(tree)).includes('Editing: Alterations questions')&&words(inPanel(tree)).includes('Showing 1 suggested flow'),'a suggestion opens in the editor as a draft, at its first step');
 await byText(inPanel(tree),'Save draft').props.onClick();await flush();await flush();tree=panel.render(props);
 const fromSuggestion=sent.filter(b=>b.action==='save').at(-1);
 check(fromSuggestion.fromProposalIds.join()==='proposal-1'&&fromSuggestion.graph.routes.some(r=>r.entry==='s-abc')&&server.graph.routes.some(r=>r.entry==='s-abc'),'Save draft keeps the suggested flow in the draft and marks the suggestion as drafted');

 // Build 6.1: the simple editor writes into the draft that Save draft sends, and Build with AI drafts (nothing saved),
 // then saves the reviewed flow as a new conversation and opens it in the simple editor.
 {
  nodes(tree).find(n=>n.type==='ConversationWebList').props.onOpen(nodes(tree).find(n=>n.type==='ConversationWebList').props.rows.find(r=>r.entry==='c'));tree=panel.render(props);
  const simple=inPanel(tree).find(n=>n.type==='SimpleFlowEditor');
  simple.props.onChange({...simple.props.flow,triggers:['How much are your dresses?'],response:{text:'Our team will talk you through prices at your appointment.',evidence:[]}});tree=panel.render(props);
  check(inPanel(tree).find(n=>n.type==='SimpleFlowEditor').props.flow.response.text==='Our team will talk you through prices at your appointment.','an edit in the simple editor shows straight away');
  await byText(inPanel(tree),'Save draft').props.onClick();await flush();await flush();tree=panel.render(props);
  const savedPrices=sent.filter(b=>b.action==='save').at(-1).graph.nodes.find(n=>n.id==='c');
  check(savedPrices.phrases.join()==='How much are your dresses?'&&savedPrices.variants[0].text==='Our team will talk you through prices at your appointment.'&&savedPrices.purpose==='Changed wording','Save draft saves the trigger and preferred response on the conversation’s first step, keeping its other fields');
  // 2026.12.16v0.86 (release audit): Publish puts the whole draft live, so the bar under the flow names the other
  // conversations whose changes are not live yet.
  const also=inPanel(tree).find(n=>n.props?.['aria-label']==='Also published');
  check(also&&/^Publishing also puts live your changes to these conversations: .*Wedding dresses/.test(words(also))&&!/Prices/.test(words(also)),'the publish bar names the other conversations that publishing also puts live: '+(also?words(also):'none'));
  const drafted={name:'Bringing guests',triggers:['Can I bring my mum?'],response:{text:'Of course, guests are welcome.',evidence:[]},action:'',steps:[{text:'Shall I find you a time?',action:'calendar',evidence:[]}]};
  globals.base44.functions.invoke=async(name,body)=>{if(body.action==='draft_flow'){sent.push(body);return {data:{flow:drafted,warnings:[],saved:false}};}return invoke(name,body);};
  nodes(tree).find(n=>n.type==='ConversationWebList').props.onBuild();tree=panel.render(props);
  const wizard=inPanel(tree).find(n=>n.type==='FlowWizard');
  check(!!wizard&&!inPanel(tree).some(n=>n.type==='SimpleFlowEditor'),'Build with AI opens the wizard inside the page');
  const revisionBefore=server.revision;
  const out=await wizard.props.onDraft({situation:'Brides ask about bringing guests.',goal:'appointment',tone:'',avoid:''});
  check(out.flow===drafted&&sent.at(-1).action==='draft_flow'&&sent.at(-1).situation==='Brides ask about bringing guests.'&&server.revision===revisionBefore,'drafting asks the server for a draft and saves nothing');
  const ok=await wizard.props.onSave(drafted);await flush();tree=panel.render(props);
  const wizardSave=sent.filter(b=>b.action==='save').at(-1),newRoute=wizardSave.graph.routes.find(r=>r.label==='Bringing guests');
  check(ok===true&&wizardSave.expectedRevision===revisionBefore&&newRoute&&wizardSave.graph.nodes.find(n=>n.id===newRoute.entry).phrases[0]==='Can I bring my mum?','Save to my draft adds the reviewed flow to the draft as a new conversation');
  check(inPanel(tree).some(n=>n.type==='SimpleFlowEditor'&&n.props.flow?.entry===newRoute.entry&&n.props.flow.steps[0]?.action==='calendar')&&words(inPanel(tree)).includes('Editing: Bringing guests'),'the saved flow opens in the simple editor, with its follow-on step offering an appointment');
  check(!sent.some(b=>b.action==='publish'),'nothing is published by the wizard');
  globals.base44.functions.invoke=invoke;
 }
 const enquiry=mount('src/components/bd/ConversationWebPanel.jsx','ConversationWebPanel',globals);
 enquiry.render({workspace:{id:'w1'}});await flush();tree=enquiry.render({workspace:{id:'w1'}});
 check(!nodes(tree).some(n=>n.type==='ConversationWebList')&&nodes(tree).some(n=>n.type==='ConversationFlowDesigner')&&byText(tree,'Suggested flows'),'Enquiry setup still shows the editor directly, with its own Suggested flows button');

 server={graph:null,revision:0,live:null,history:[],blockers:[],imports:[],sources:[],separation:false};
 const fresh=mount('src/components/bd/ConversationWebPanel.jsx','ConversationWebPanel',globals);
 fresh.render(props);await flush();await flush();tree=fresh.render(props);
 check(nodes(tree).find(n=>n.type==='SuggestionsDrawer').props.open===true&&!inPanel(tree).some(n=>n.type==='UploadAndGoPanel'),'with no conversations at all Suggested flows opens first; the upload steps wait for their Quick action');
 nodes(tree).find(n=>n.type==='ConversationWebList').props.onUpload();tree=fresh.render(props);
 check(inPanel(tree).some(n=>n.type==='UploadAndGoPanel')&&words(inPanel(tree)).includes('Upload example conversations'),'Upload example conversations opens the upload steps inside the page');
}
// 8. Regression (07/12/2026): spaces and new lines can be typed in a step's "What visitors say" box.
{
 const view=await import('../src/lib/conversationWebView.js');
 const box=mount('src/components/bd/ConversationWebPanel.jsx','LinesTextarea',{...view});
 let list=['hello'];const onList=next=>{list=next;};
 let tree=box.render({list,onList});
 for(const typed of ['hello\ncan','hello\ncan ','hello\ncan I','hello\ncan I book','hello\ncan I book\n']){tree.props.onChange({target:{value:typed}});tree=box.render({list,onList});check(tree.props.value===typed,'the box keeps exactly what was typed: '+JSON.stringify(typed));}
 check(JSON.stringify(list)==='["hello","can I book"]','the step still receives the tidied list');
 list=['other step'];box.render({list,onList});tree=box.render({list,onList});
 check(tree.props.value==='other step','switching to another step shows that step\'s phrases');
}
// v0.7 cost: Provider rates and Provider costs pages (Command Centre, Platform settings).
{
 const rates=[{id:'r1',provider:'openai',model:'gpt-4.1-mini',unit:'input_token',rate_usd:0.4,valid_from:'2025-01-01',min_input_tokens:0,source:'Engage v0.6 code rates',note:''},
  {id:'r2',provider:'openai',model:'gpt-realtime-2',unit:'minute',rate_usd:null,valid_from:'2025-01-01',min_input_tokens:0,source:'Engage v0.6 code rates',note:'Needs a rate'}];
 const units={input_token:{label:'Input tokens',perLabel:'per 1M tokens'},minute:{label:'Per minute',perLabel:'per minute'}};
 const calls=[];
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='rates')return {data:{rates,units,needsRate:1}};if(body.action==='saveRate')return {data:{rate:{...body.rate,id:'r3'}}};if(body.action==='deleteRate')return {data:{deleted:body.id}};throw new Error('unexpected');};
 const page=mount('src/pages/AdminProviderRates.jsx','AdminProviderRates',{Button:'Button',base44:{functions:{invoke}}});
 page.render({});await flush();let tree=page.render({});
 check(calls[0].name==='manageProviderCosts'&&calls[0].body.action==='rates','the rates page reads the rate table from the server');
 check(words(tree).includes('Needs a rate')&&words(tree).includes('$0.40')&&words(tree).includes('01/01/2025'),'rates show in US dollars with two decimals, start dates as DD/MM/YYYY, and missing rates are flagged');
 check(words(tree).includes('1 rate needs a figure'),'the page says how many rates are missing');
 check(!/—/.test(words(tree)),'no em dashes on the rates page');
 const row=nodes(tree).filter(n=>n.type==='Button'&&words(n.children)==='Edit')[1];row.props.onClick();tree=page.render({});
 const field=label=>nodes(tree).find(n=>n.type==='label'&&words(n.children).startsWith(label)).children.find(c=>c&&(c.type==='input'||c.type==='select'));
 field('Rate in US dollars').props.onChange({target:{value:'0.1'}});tree=page.render({});
 nodes(tree).find(n=>n.type==='input'&&n.props.maxLength===1000).props.onChange({target:{value:'Published price'}});tree=page.render({});
 await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();tree=page.render({});
 const saved=calls.find(c=>c.body.action==='saveRate');
 check(saved&&saved.body.rate.id==='r2'&&saved.body.rate.rate_usd===0.1&&saved.body.rate.unit==='minute'&&saved.body.reason==='Published price','editing a rate sends the row, the new rate and the audit reason');
 check(words(tree).includes('Rate updated.'),'the save is confirmed');
}
{
 const report=(patch={})=>({month:'2026-12',currency:'GBP',currencyAvailable:true,rateDate:'2026-12-04',exchangeRate:0.8,
  days:[{date:'2026-12-01',estimatedUsd:0.5,estimated:0.4,actualUsd:2.4845,actual:1.9876,imported:true,gapPercent:-79.875,unpriced:0},{date:'2026-12-02',estimatedUsd:0.12,estimated:0.096,actualUsd:0,actual:null,imported:false,gapPercent:null,unpriced:0}],
  totals:{estimatedUsd:1.12,estimated:0.896,importedDays:4,comparedEstimated:0.896,actual:6.5876,gapPercent:-86.4,unpriced:1,unattributedActual:0.32},
  unpricedByModel:[{provider:'openai',model:'gpt-realtime-2',operation:'live_voice_session',count:1}],
  customers:[{id:'w1',name:'Alpha Bridal',openaiProjectId:'',total:0.976,voice:0.576,text:0.4,unpricedCount:1,actual:null}],
  importStatus:{keyConfigured:false,last:null,lastSuccessAt:''},...patch});
 let current=report();const calls=[];
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='costs')return {data:current};if(body.action==='saveProject')return {data:{workspaceId:body.workspaceId,openaiProjectId:body.openaiProjectId}};throw new Error('unexpected');};
 const page=mount('src/pages/AdminProviderCosts.jsx','AdminProviderCosts',{Button:'Button',base44:{functions:{invoke}}});
 page.render({});await flush();let tree=page.render({});const text=words(tree);
 check(calls[0].body.action==='costs'&&calls[0].body.currency==='GBP','the costs page asks for the month in GBP by default');
 check(text.includes('Live check pending')&&text.includes('OPENAI_ADMIN_KEY')&&!byText(tree,'Import now'),'without the admin key the page says the live check is pending and offers no import');
 check(text.includes('£1.99')&&text.includes('£0.40')&&text.includes('-79.9%')&&text.includes('-86.4%'),'actual, estimate and the gap percentage are shown per day and for the month, in pounds with two decimals');
 check(text.includes('Not imported')&&text.includes('01/12/2026'),'a day without imported cost says so; dates are DD/MM/YYYY');
 check(text.includes('ECB reference rate dated 04/12/2026'),'the ECB rate date is shown');
 check(text.includes('gpt-realtime-2 (1)')&&text.includes('Estimate only'),'unpriced usage is listed by model, and a customer without its own project shows its estimate only');
 check(!/—/.test(text),'no em dashes on the costs page');
 const input=nodes(tree).find(n=>n.type==='input'&&n.props.id==='project-w1');input.props.onChange({target:{value:'proj_alpha01'}});tree=page.render({});
 current=report({customers:[{...report().customers[0],openaiProjectId:'proj_alpha01',actual:2.9876}],importStatus:{keyConfigured:true,last:{status:'failed',error:'The OpenAI Costs API returned HTTP 401.'},lastSuccessAt:''}});
 await nodes(tree).filter(n=>n.type==='Button'&&words(n.children)==='Save').at(-1).props.onClick();await flush();tree=page.render({});
 check(calls.some(c=>c.body.action==='saveProject'&&c.body.workspaceId==='w1'&&c.body.openaiProjectId==='proj_alpha01'),'staff set a customer\'s own OpenAI project');
 check(words(tree).includes('£2.99')&&byText(tree,'Import now')&&words(tree).includes('HTTP 401'),'with the key set, Import now appears and a failed import says why');
}
// 9. Spec v3.2 D2: a journey built from uploaded conversations renders in the visual flow designer: steps left to right in
// conversation order, the branch condition in plain English, and a step that needs a fact marked.
{
 const graph={routes:[{id:'dresses',label:'Dress appointments',entry:'dresses-opening'}],
  nodes:[{id:'dresses-opening',purpose:'Opens an enquiry about dress appointments',intents:['other'],phrases:['Hi, I need a wedding dress.'],follow_up_concepts:['purchase.timeframe'],journey:{type:'Dress appointments',key:'opening',conversations:10,of:10,variations:0}},
   {id:'dresses-timeframe',purpose:'Says when they need it',phrases:['12 June 2027.'],follow_up_concepts:['purchase.budget']},
   {id:'dresses-budget',purpose:'Says what they want to spend',phrases:['Around £1,200.'],follow_up_concepts:[]},
   {id:'dresses-ask-pricing',purpose:'Asks about prices',phrases:['How much are your dresses?'],needs_facts:['A price or figure that is not in your approved knowledge']}],
  edges:[{id:'e1',from:'dresses-opening',to:'dresses-timeframe',priority:0,on:'visitor_input'},{id:'e2',from:'dresses-opening',to:'dresses-ask-pricing',priority:99,on:'visitor_input',when:[{fact:'memory.visitor_asked',op:'eq',value:'pricing'}]},
   {id:'e3',from:'dresses-timeframe',to:'dresses-budget',priority:0,on:'visitor_input'}]};
 const icons=Object.fromEntries(['AlertTriangle','ArrowDown','ArrowUp','CalendarClock','CircleStop','ClipboardList','ExternalLink','FileText','HelpCircle','MessageSquare','PhoneCall','Plus','StickyNote','Trash2','GitBranch','X','Button'].map(n=>[n,n]));
 const designer=mount('src/components/bd/ConversationFlowDesigner.jsx','ConversationFlowDesigner',{...icons,...flowLib});
 const tree=designer.render({graph,selected:'',onSelect(){},onChange(){}});
 const boxes=nodes(tree).filter(n=>n.type==='g'&&String(n.props['aria-label']||'').startsWith('Step: '));
 // v0.7 Visio view: the flowchart now runs top to bottom by default (Paul's brief), so conversation order is read
 // down the page; this check was left to right before. Left to right is still one click away (tested below).
 const y=label=>Number(/translate\(\d+,(\d+)/.exec(boxes.find(b=>b.props['aria-label']==='Step: '+label).props.transform)[1]);
 check(boxes.length===4&&y('Opens an enquiry about dress appointments')<y('Says when they need it')&&y('Says when they need it')<y('Says what they want to spend'),'journey steps are drawn top to bottom in conversation order');
 check(words(tree).includes('If the visitor asks about prices'),'the branch shows its condition from what visitors said');
 check(words(tree).includes('Needs a fact')&&nodes(tree).some(n=>n.type==='AlertTriangle'),'a step that needs a fact from approved knowledge is marked');
 check(words(tree).includes('Dress appointments'),'the journey is its own band, named after the conversation type');
 const summary=webView.journeySummary({status:'completed',result:{counts:{conversations:30},journeys:[{steps:7},{steps:5}],skipped:[]}});
 // Changed 16/12/2026 (build 6.1): the Flow tab is now the Flowchart under More options, so the summary no longer names it.
 check(summary==='30 conversations read. 2 journeys with 12 steps added to your draft as Not published. Open each one in the Conversation Web list to check it, then publish.','the finished upload says what was added and that it is not published');
 let polls=0;const done=await webView.waitForJob(async()=>({data:{job:{id:'j',status:++polls<3?'processing':'completed',progress:{percent:50}}}}),'w1','j',{sleep:async()=>{}});
 check(done.status==='completed'&&polls===3,'the screen follows the background job until it finishes');
}
// 9b. v0.7 Visio view: Start and End pills, "Assistant:" rectangles, a decision diamond only where a step has two or more
// ways out (captioned with the step's question), plain-English answers on each branch with Otherwise last, top to bottom
// with the most common path straight down the middle, orthogonal connectors, loops dashed round the outside, instant
// replies as notes, export, and edits that change only what they mean to.
{
 const L=flowLib;
 const graph={routes:[{id:'r',label:'Dress appointments',entry:'a'}],
  nodes:[{id:'a',purpose:'Opens an enquiry',follow_up_concepts:['purchase.budget'],linked_reply_ids:['p1','gone']},{id:'b',purpose:'Says when they need it',variants:[{id:'v1',text:'Lovely, when is the wedding?',evidence:[]}]},
   {id:'c',purpose:'Gives a budget',follow_up_concepts:['contact.email']},{id:'d',purpose:'Ready to book',outcome:'calendar'},{id:'e',purpose:'Asks about prices',aliases:['Do you sell veils?']}],
  edges:[{id:'ab',from:'a',to:'b',priority:0,on:'visitor_input',journey:{conversations:8,of:10}},{id:'ac',from:'a',to:'c',priority:20,on:'visitor_input',when:[{fact:'purchase.budget',op:'exists'}],journey:{conversations:1,of:10}},
   {id:'ae',from:'a',to:'e',priority:10,on:'visitor_input',when:[{fact:'memory.visitor_asked',op:'eq',value:'pricing'}],journey:{conversations:1,of:10}},
   {id:'bd',from:'b',to:'d',priority:0,on:'visitor_input'},{id:'ca',from:'c',to:'a',priority:0,on:'visitor_input'}]};
 const replies=[{question:'Do you do alterations?',answer:'Yes, in house.',status:'confirmed',proposal_id:'p1'},{question:'Do you sell veils?',answer:'Yes, from our own range.',status:'edited'},
  {question:'Where do I park?',answer:'Behind the shop.',status:'confirmed'},{question:'Old question',answer:'Gone',status:'removed',proposal_id:'gone'}];
 const layout=L.visioLayout(graph,{replies}),kinds=kind=>layout.shapes.filter(s=>s.kind===kind),at=id=>layout.shapes.find(s=>s.kind==='step'&&s.id===id);
 check(kinds('start').length===1&&kinds('start')[0].label==='Start: Dress appointments'&&kinds('step').length===5,'a Start pill per kind of enquiry and a rectangle per step');
 check(kinds('decision').length===1&&kinds('decision')[0].id==='a','a diamond only where a step has two or more ways out');
 check(kinds('end').map(s=>s.label).sort().join()==='Book appointment,Ends','End pills show the outcome (Book appointment) or Ends; a step that loops back has no End');
 check(at('b').lines.some(l=>l.text.startsWith('Assistant: Says “Lovely'))&&at('a').lines.some(l=>l.text==='Assistant: Asks for budget')&&at('c').lines.some(l=>l.text==='Collects: Email address'),'each rectangle reads Assistant: what it says or asks, with the details it collects');
 const decision=kinds('decision')[0].decision;
 check(decision.question==='Budget given?'&&decision.branches.map(b=>b.label).join('|')==='Gives budget|Asks about prices|Otherwise','the diamond is captioned with the step\'s question and its branches read in plain English, Otherwise last');
 check(L.decisionFor({...graph,edges:graph.edges.filter(e=>e.id!=='ae')},'a').branches.map(b=>b.label).join()==='Yes,No'&&L.decisionFor({...graph,edges:graph.edges.filter(e=>e.id!=='ae')},'a').question==='Budget given?','a single "is it known" check reads as Yes and No');
 const dia=kinds('decision')[0],start=kinds('start')[0];
 check(start.cy<at('a').cy&&at('a').cy<dia.cy&&dia.cy<at('b').cy&&at('b').cy<kinds('end').find(s=>s.label==='Book appointment').cy,'top to bottom: Start, step, diamond, next step, End');
 check(at('b').cx===at('a').cx&&dia.cx===at('a').cx&&at('c').cx!==at('a').cx&&at('e').cx!==at('a').cx,'the most common path runs straight down the middle; other branches go to the sides');
 const orthogonal=layout.connectors.every(c=>c.points.every((p,i)=>!i||p[0]===c.points[i-1][0]||p[1]===c.points[i-1][1]));
 check(orthogonal&&layout.connectors.filter(c=>c.kind==='edge').length===graph.edges.length,'every connection is drawn with right-angled connectors');
 check(layout.connectors.find(c=>c.key==='ca').loop===true&&layout.connectors.filter(c=>c.loop).length===1,'a branch back to an earlier step is marked as a loop (drawn dashed, round the outside)');
 const exits=layout.connectors.filter(c=>c.from==='a'&&c.kind==='edge'&&!c.main).map(c=>c.points[0].join());
 check(new Set(exits).size===exits.length,'each side branch leaves the diamond at its own point');
 const overlap=(p,q)=>p.x<q.x+q.w&&q.x<p.x+p.w&&p.y<q.y+q.h&&q.y<p.y+p.h;
 check(layout.shapes.every((p,i)=>layout.shapes.every((q,j)=>j<=i||!overlap(p,q))),'no two shapes overlap');
 const right=L.visioLayout(graph,{direction:'right'}),rAt=id=>right.shapes.find(s=>s.kind==='step'&&s.id===id);
 check(right.direction==='right'&&rAt('a').cx<rAt('b').cx&&rAt('a').cy===rAt('b').cy,'left to right puts the main path across the page');
 check(L.wrapText('one two three four five',9,2).join('|')==='one two|three…','text wraps inside shapes with an ellipsis');
 // Instant replies: notes beside linked steps (by suggestion or by alias), the inactive link flagged, the rest any point.
 const notes=kinds('note');
 check(notes.map(n=>n.id).sort().join()==='a,e'&&notes.find(n=>n.id==='a').cy===at('a').cy,'a step linked to an instant reply has a note level with it');
 check(notes.find(n=>n.id==='a').lines.some(l=>l.text==='Visitor asks: “Do you do alterations?”')&&notes.find(n=>n.id==='a').lines.some(l=>l.text==='→ Instant reply no longer active'),'the note reads Visitor asks: question → Instant reply, and flags a reply that is no longer active');
 check(layout.anytime.map(r=>r.question).join()==='Where do I park?','an active reply linked to no step can be asked at any point');
 const svg=L.flowchartSvg(layout,{title:'Dress appointments'});
 check(svg.startsWith('<svg')&&(svg.match(/<polygon/g)||[]).length===1&&svg.includes('Can be asked at any point')&&svg.includes('Where do I park?')&&!svg.includes('Behind the shop.')&&svg.includes('stroke-dasharray="6 4"')&&svg.includes(L.LEGEND.loop),'the export is a standalone SVG with the diamond, the key, the any-point questions (not answers) and dashed loops');
 check(!L.flowchartSvg(layout,{anytime:false}).includes('Where do I park?'),'print leaves the any-point list off the flowchart page');
 // Edits in flowchart terms change only what they mean to.
 const sig=L.routingSignature(graph);
 check(L.routingSignature(L.movePath(L.movePath(graph,'ae',-1),'ae',1))===sig&&L.routingSignature(L.setPathOrder(graph,'a',['ac','ae','ab']))===sig,'reordering a branch and back, or restating the order, leaves the routing unchanged');
 const shadow={...graph,edges:graph.edges.map(e=>e.id==='ab'?{...e,priority:30}:e)};
 check(L.decisionFor(shadow,'a').branches[0].label==='Always'&&L.decisionFor(shadow,'a').branches[0].shadows,'a branch with no condition before others is flagged: the ones after it are never used');
 const fixed=L.makeLastPath(shadow,'ab');
 check(L.decisionFor(fixed,'a').branches.map(b=>b.label).join('|')==='Gives budget|Asks about prices|Otherwise'&&L.routingSignature(fixed)===sig,'Make it the Otherwise branch moves it last, exactly as the original');
 const branched=L.addBranch(graph,'a');
 const order=L.pathsFrom(branched.graph,'a');
 check(order[0].to===branched.id&&order[0].when[0].fact==='purchase.budget'&&order.at(-1).id==='ab','Add a branch makes a new step checked first, with a condition, and Otherwise stays last');
 const linked=L.connectSteps(graph,'b','e');
 check(L.pathsFrom(linked.graph,'b').some(e=>e.id===linked.id&&e.when?.length===1)&&L.connectSteps(graph,'d','e').graph.edges.find(e=>e.from==='d').when===undefined,'connecting by dragging adds a condition only when the step already has a way out');
 const first=L.insertStepAtStart(graph,'r');
 check(first.graph.routes[0].entry===first.id&&first.graph.edges.some(e=>e.from===first.id&&e.to==='a'),'a step added after Start becomes the first step and leads to the old one');
 const withReply=L.linkReply(graph,'b',replies[2]),noId=withReply.nodes.find(n=>n.id==='b');
 check(noId.aliases.join()==='Where do I park?'&&JSON.stringify(L.unlinkReply(withReply,'b',L.replyLinks(withReply,replies).byNode.get('b')[0]))===JSON.stringify(graph),'linking and unlinking an instant reply round-trips to the same graph');
 check(L.linkReply(graph,'b',replies[0]).nodes.find(n=>n.id==='b').linked_reply_ids.join()==='p1','a reply from a Suggested quick reply is linked by its suggestion');

 // The component: shapes, labels, toggle, zoom, diamond editing.
 const icons=Object.fromEntries(['AlertTriangle','ArrowDown','ArrowUp','CalendarClock','CircleStop','ClipboardList','ExternalLink','FileText','HelpCircle','MessageSquare','PhoneCall','Plus','StickyNote','Trash2','GitBranch','X','Button'].map(n=>[n,n]));
 let current=graph;const designer=mount('src/components/bd/ConversationFlowDesigner.jsx','ConversationFlowDesigner',{...icons,...L});
 const props={graph,selected:'',onSelect(){},onChange:next=>{current=next;},replies};
 let tree=designer.render(props);
 const shapes=kind=>nodes(tree).filter(n=>n.type==='g'&&n.props['data-shape']===kind);
 check(shapes('start').length===1&&shapes('step').length===5&&shapes('decision').length===1&&shapes('end').length===2&&shapes('note').length===2,'the flowchart shows Start, step, decision, End and note shapes');
 check(nodes(tree).find(n=>n.type==='svg'&&n.props.role==='group').props['data-direction']==='down','the flowchart runs top to bottom by default');
 const answers=nodes(tree).filter(n=>n.props['data-label']==='answer').map(words);
 check(['Gives budget','Asks about prices','Otherwise'].every(text=>answers.includes(text)),'connectors are labelled with the visitor\'s answer');
 check(words(tree).includes(L.LEGEND.needs)&&words(tree).includes('Can be asked at any point (1 instant reply)')===false,'the key explains Needs a fact; the any-point list is its own closed panel');
 byText(tree,'Left to right').props.onClick();tree=designer.render(props);
 check(nodes(tree).find(n=>n.type==='svg'&&n.props.role==='group').props['data-direction']==='right'&&byText(tree,'Top to bottom'),'Left to right switches the layout and offers Top to bottom');
 byText(tree,'Zoom in').props.onClick();tree=designer.render(props);
 check(words(tree).includes('125%'),'zoom in steps up the scale');
 shapes('decision')[0].props.onClick({stopPropagation(){}});tree=designer.render(props);
 check(nodes(tree).some(n=>typeof n.type==='function'&&n.type.name==='DecisionEditor'&&n.props.nodeId==='a'),'clicking a diamond opens its branch editor');
 shapes('decision')[0].props.onKeyDown({key:'Enter',preventDefault(){}});tree=designer.render(props);
 check(nodes(tree).some(n=>typeof n.type==='function'&&n.type.name==='DecisionEditor'),'the diamond opens from the keyboard too');
 // The diamond editor: answers in order, reorder and back leaves the graph's routing unchanged, Add a branch.
 const editor=mount('src/components/bd/ConversationFlowDesigner.jsx','DecisionEditor',{...icons,...L});
 const changes=[];const eprops={graph,nodeId:'a',disabled:false,onChange:next=>changes.push(next),onEditPath(){},onClose(){}};
 tree=editor.render(eprops);
 check(nodes(tree).filter(n=>n.props['data-branch']).map(n=>n.props['data-branch']).join('|')==='Gives budget|Asks about prices|Otherwise','the diamond editor lists the answers in the order they are checked, Otherwise last');
 nodes(tree).find(n=>n.props['aria-label']==='Check “Asks about prices” later').props.onClick();
 const moved=changes.at(-1);tree=editor.render({...eprops,graph:moved});
 nodes(tree).find(n=>n.props['aria-label']==='Check “Asks about prices” earlier').props.onClick();
 check(L.routingSignature(moved)!==sig&&L.routingSignature(changes.at(-1))===sig,'moving a branch later then earlier returns exactly the original routing');
 byText(editor.render(eprops),'Add a branch').props.onClick();
 check(L.pathsFrom(changes.at(-1),'a').length===4&&L.pathsFrom(changes.at(-1),'a').at(-1).id==='ab','Add a branch from the diamond keeps Otherwise last');
 // Step editor: instant replies linked to a step, the inactive link explained, unlink and link.
 const stepReplies=mount('src/components/bd/ConversationWebPanel.jsx','StepReplies',{...icons,...L});
 const linkedChanges=[];tree=stepReplies.render({graph,node:graph.nodes[0],replies,disabled:false,onChange:next=>linkedChanges.push(next)});
 check(words(tree).includes('Visitor asks: Do you do alterations?')&&words(tree).includes('no longer active, so the flow cannot be published'),'the step editor lists linked replies and explains an inactive one in plain English');
 byText(tree,'Unlink').props.onClick();
 check(linkedChanges.at(-1).nodes[0].linked_reply_ids.join()==='gone','Unlink removes that reply from the step');
 nodes(tree).find(n=>n.props['aria-label']==='Link an instant reply').props.onChange({target:{value:'0'}});
 check(linkedChanges.at(-1).nodes[0].aliases?.join()==='Where do I park?','Link an instant reply adds it to the step');
 // Any point list: closed with a count, search, ten at a time.
 const many=Array.from({length:23},(_,i)=>({question:'Question '+(i+1),answer:'Answer '+(i+1),status:'confirmed'}));
 const anytime=mount('src/components/bd/ConversationFlowDesigner.jsx','AnytimeReplies',{...icons,...L});
 tree=anytime.render({replies:many});
 check(words(tree).includes('Can be asked at any point (23 instant replies)')&&!words(tree).includes('Question 1'),'the any-point list is closed by default and shows the count');
 nodes(tree).find(n=>n.props['aria-expanded']===false).props.onClick();tree=anytime.render({replies:many});
 check(nodes(tree).filter(n=>n.type==='li').length===10&&words(tree).includes('returns to the step the visitor was on'),'opened, it shows ten at a time and explains what happens after one');
 byText(tree,'Show more').props.onClick();tree=anytime.render({replies:many});
 check(nodes(tree).filter(n=>n.type==='li').length===20,'Show more adds ten more');
 nodes(tree).find(n=>n.props['aria-label']==='Search instant replies').props.onChange({target:{value:'question 2'}});tree=anytime.render({replies:many});
 check(nodes(tree).filter(n=>n.type==='li').length===5,'search narrows the list');
}
// 9c. v0.7 Visio step types (Paul: "where they add a step, there isn't a step type"). Each type is a template over the
// existing step fields: every one creates a step the real validation accepts and reads back as its own type; Decision
// adds branches to the step before rather than a step of its own; imported journeys get their types from their fields;
// adding after a step that ends the conversation warns first. The palette is a keyboard menu.
{
 const L=flowLib,{validateGraph}=await import('../server/shared/conversation-web.ts');
 const icons=Object.fromEntries(['AlertTriangle','ArrowDown','ArrowUp','CalendarClock','CircleStop','ClipboardList','ExternalLink','FileText','HelpCircle','MessageSquare','PhoneCall','Plus','StickyNote','Trash2','GitBranch','X','Button'].map(n=>[n,n]));
 // A bridal journey of the kind an import produces (our own wording, not a customer's).
 const bridal={routes:[{id:'gowns',label:'Wedding dress appointments',entry:'open'},{id:'veil-questions',label:'Veils',entry:'veils'}],
  nodes:[{id:'open',purpose:'Opens an enquiry about wedding dresses',follow_up_concepts:['purchase.timeframe']},
   {id:'prices',purpose:'Asks about prices',variants:[{id:'v1',text:'Our gowns are priced individually, and we will go through options that suit your budget at your appointment.',evidence:[]}]},
   {id:'fitting',purpose:'Ready to book a fitting',outcome:'calendar'},{id:'callme',purpose:'Would like a call',outcome:'callback_request'},
   {id:'form',purpose:'Leaves their details',outcome:'callback_request',required_concepts:['contact.name','contact.email','contact.phone']},
   {id:'online',purpose:'Books online',outcome:'booking_link'},{id:'veils',purpose:'Asks about veils',linked_reply_ids:['p-veils']},{id:'bye',purpose:'Says thank you'}],
  edges:[{id:'o1',from:'open',to:'prices',priority:20,on:'visitor_input',when:[{fact:'memory.visitor_asked',op:'eq',value:'pricing'}]},{id:'o2',from:'open',to:'fitting',priority:0,on:'visitor_input'},
   {id:'p1',from:'prices',to:'callme',priority:10,on:'visitor_input',when:[{fact:'contact.phone',op:'exists'}]},{id:'p2',from:'prices',to:'form',priority:0,on:'visitor_input'},
   {id:'f1',from:'fitting',to:'online',priority:0,on:'visitor_input'},{id:'v1',from:'veils',to:'bye',priority:0,on:'visitor_input'}]};
 const replies=[{question:'Do you sell veils?',answer:'Yes, from our own range.',status:'confirmed',proposal_id:'p-veils'},{question:'Do you do alterations?',answer:'Yes, in house.',status:'confirmed',proposal_id:'p-alt'}];
 check(validateGraph(bridal).valid,'the bridal sample journey is valid to start with');
 const typeOf=id=>L.inferStepType(bridal.nodes.find(n=>n.id===id),bridal);
 check(['open','prices','fitting','callme','form','online','veils','bye'].map(typeOf).join()==='question,information,appointment,callback,details,booking_link,reply,end','each imported bridal step reads as its type from its fields');
 const layout=L.visioLayout(bridal,{replies}),label=id=>layout.shapes.find(s=>s.kind==='step'&&s.id===id).lines.find(l=>l.role==='type').text;
 check(['open','prices','fitting','callme','form','online','veils','bye'].map(label).join()==='Question,Information,Appointment,Callback,Details form,Booking link,Instant reply,End','each rectangle carries its type label');
 check(L.shapeText(layout.shapes.find(s=>s.id==='open'&&s.kind==='step'))[0].text==='QUESTION'&&L.flowchartSvg(layout).includes('>APPOINTMENT<'),'the type label sits at the top of the shape, on screen and in the export');
 check(L.shapeOutline(layout.shapes.find(s=>s.id==='prices'&&s.kind==='step')).d.includes('V12')&&L.shapeOutline(layout.shapes.find(s=>s.id==='form'&&s.kind==='step')).d.includes('M0,19')&&L.shapeOutline(layout.shapes.find(s=>s.id==='fitting'&&s.kind==='step')).rx===16,
  'Information is drawn as a page with a turned corner, Take their details as a form, and steps that end the conversation with rounder corners');
 // Every type, added after a step, makes a step that passes the real validation and reads back as that type.
 const options={concept:'custom.wedding_date',question:'When is the wedding?',text:'Appointments last about an hour and you are welcome to bring guests.',reply:replies[1]};
 for(const type of L.STEP_TYPES.filter(t=>t.key!=='decision')){
  const made=L.addTypedStep(bridal,{kind:'step',id:'open'},type.key,options),node=made.graph.nodes.find(n=>n.id===made.id);
  const result=validateGraph(made.graph);
  check(!made.error&&node&&result.valid&&L.inferStepType(node,made.graph)===type.key&&made.graph.nodes.length===bridal.nodes.length+1,type.name+' creates one step that passes validation and reads as '+type.label+(result.valid?'':': '+result.errors.join('; ')));
 }
 const asked=L.addTypedStep(bridal,{kind:'step',id:'bye'},'question',options),askNode=asked.graph.nodes.find(n=>n.id===asked.id);
 check(askNode.follow_up_concepts.join()==='custom.wedding_date'&&askNode.exit[0].fact==='custom.wedding_date'&&askNode.variants[0].text==='When is the wedding?'&&askNode.purpose==='Ask for wedding date','Ask a question records the answer as the chosen detail, skips when it is already known and keeps the wording');
 check(L.addTypedStep(bridal,{kind:'step',id:'bye'},'details').graph.nodes.at(-1).required_concepts.join()==='contact.name,contact.email,contact.phone'&&L.DETAILS_FORM_HELP.includes('form on screen collects'),'Take their details is the callback form route, and says the form collects name, email and phone');
 check(L.addTypedStep(bridal,{kind:'step',id:'bye'},'question',{concept:'nonsense'}).error==='Choose what the answer is recorded as.'&&L.addTypedStep(bridal,{kind:'step',id:'bye'},'information',{}).error==='Add what the assistant explains.'&&L.addTypedStep(bridal,{kind:'step',id:'bye'},'reply',{}).error==='Choose the instant reply to link.','a type that needs a detail says which, and changes nothing');
 check(L.addTypedStep(bridal,{kind:'step',id:'bye'},'information',{text:'Gowns start at £900.'}).graph===bridal||!validateGraph(L.addTypedStep(bridal,{kind:'step',id:'bye'},'information',{text:'Gowns start at £900.'}).graph).valid,'a figure without approved evidence is still refused by the existing validation');
 // Decision: branches on the step before, never a step of its own.
 const decided=L.addTypedStep(bridal,{kind:'step',id:'bye'},'decision');
 const added=decided.graph.nodes.filter(n=>!bridal.nodes.some(o=>o.id===n.id));
 check(decided.decision==='bye'&&!decided.id&&L.decisionFor(decided.graph,'bye').branches.map(b=>b.label).join('|')==='Choose what to ask|Otherwise'&&L.decisionFor(decided.graph,'bye').question==='Choose what to ask?'&&JSON.stringify(decided.graph.nodes.find(n=>n.id==='bye'))===JSON.stringify(bridal.nodes.find(n=>n.id==='bye')),
  'Decision on a step with no way out adds an answer to fill in and an Otherwise branch (a step that asks nothing starts the answer on the Choose what to ask placeholder); the step itself is unchanged');
 check(added.length===2&&added.every(n=>!('decision' in n)&&L.pathsFrom(decided.graph,'bye').some(e=>e.to===n.id))&&validateGraph(decided.graph).valid,'the only new steps are where the branches go: no decision step is stored');
 const more=L.addTypedStep(bridal,{kind:'step',id:'prices'},'decision');
 check(L.describeConditions(L.pathsFrom(decided.graph,'bye')[0].when).startsWith('Choose what to ask')&&L.addTypedStep(bridal,{kind:'step',id:'open'},'decision').graph.edges.filter(e=>e.from==='open'&&e.when?.[0]?.op==='exists').every(e=>e.when[0].fact==='purchase.timeframe'),
  'the placeholder says it is not taken until a detail is chosen; a step that asks something starts the answer on what it asks');
 {const de=mount('src/components/bd/ConversationFlowDesigner.jsx','DecisionEditor',{...icons,...L});const t=de.render({graph:decided.graph,nodeId:'bye',disabled:false,onChange(){},onEditPath(){},onAddStep(){},onClose(){}});
  check(words(t).includes('Choose what to ask: click Edit answer and pick the detail this branch depends on.'),'the decision editor asks the business to choose what the new branch depends on');}
 check(L.pathsFrom(more.graph,'prices').length===3&&L.pathsFrom(more.graph,'prices').at(-1).id==='p2'&&more.graph.nodes.length===bridal.nodes.length+1,'Decision on a step that already branches adds one more answer, checked first, and Otherwise stays last');
 check(L.addTypedStep(bridal,{kind:'edge',id:'f1'},'decision').decision==='fitting','Decision on a path adds branches at the step the path leaves');
 check(L.addTypedStep(bridal,{kind:'start',id:'gowns'},'decision').error!=='','Decision is not offered straight after Start');
 // Add a step on a path: it goes between the two steps.
 const between=L.addTypedStep(bridal,{kind:'edge',id:'f1'},'information',options);
 check(between.graph.edges.find(e=>e.id==='f1').to===between.id&&L.pathsFrom(between.graph,between.id)[0].to==='online'&&validateGraph(between.graph).valid,'a step added on a path sits between the two steps it joined');
 // End types warn before another step follows; other types do not.
 for(const id of ['fitting','callme','form','online','bye'])check(L.followWarning(bridal,id).includes('ends the conversation'),'adding after “'+bridal.nodes.find(n=>n.id===id).purpose+'” ('+typeOf(id)+') warns that it ends the conversation');
 check(L.followWarning(bridal,'open')===''&&L.followWarning(bridal,'prices')==='','no warning after a question or information step');
 // Changing type keeps the wording where it fits.
 const toBooking=L.setStepType(bridal,'prices','appointment').graph.nodes.find(n=>n.id==='prices');
 check(toBooking.outcome==='calendar'&&toBooking.variants[0].text.startsWith('Our gowns')&&toBooking.purpose==='Asks about prices','changing Information to Offer an appointment keeps the name and the wording');
 const fromQuestion=L.setStepType(L.setStepType(bridal,'bye','question',{concept:'purchase.budget'}).graph,'bye','callback').graph.nodes.find(n=>n.id==='bye');
 check(!fromQuestion.exit&&!fromQuestion.follow_up_concepts.length&&fromQuestion.outcome==='callback_request','changing a question to another type drops its skip-if-known condition, so the new step is not skipped');
 const ended=L.setStepType(bridal,'prices','end');
 check(L.pathsFrom(ended.graph,'prices').length===0&&L.inferStepType(ended.graph.nodes.find(n=>n.id==='prices'),ended.graph)==='end'&&validateGraph(ended.graph).errors.join('|')==='Node callme cannot be reached from any route.|Node form cannot be reached from any route.',
  'End conversation is a step with no way out and no outcome (the model already supports it); steps only it led to are reported by the existing validation');
 check(L.setStepType(bridal,'form','callback').graph.nodes.find(n=>n.id==='form').required_concepts===undefined,'Take their details to Arrange a callback removes only the form markers');
 // The palette: a menu with arrow keys, the warning, and the two kinds of choice.
 const palette=mount('src/components/bd/ConversationFlowDesigner.jsx','StepPalette',{...icons,...L});
 const picks=[];let closed=0;const pprops={graph:bridal,target:{kind:'step',id:'fitting'},replies,onAdd:(key,opts)=>{picks.push([key,opts]);return {error:''};},onClose:()=>closed++};
 let tree=palette.render(pprops);
 const menu=nodes(tree).find(n=>n.props.role==='menu'),items=()=>nodes(tree).filter(n=>n.props.role==='menuitem');
 check(menu&&items().length===9&&items().map(n=>n.props['data-step-type']).join()==='question,information,decision,appointment,callback,booking_link,details,reply,end','Add a step opens a menu of the nine step types');
 check(['Ask a question','Give information','Decision','Offer an appointment','Arrange a callback','Send booking link','Take their details','Instant reply','End conversation'].every(name=>words(tree).includes(name))&&words(tree).includes('Offers real times from your calendar.'),'each type has its name and a one-line explanation');
 check(nodes(tree).some(n=>n.props.role==='alert'&&words(n).includes('“Ready to book a fitting” ends the conversation (Offer an appointment).')),'adding after an appointment step shows the warning first');
 check(items()[0].props.tabIndex===0&&items()[1].props.tabIndex===-1,'one menu item is in the tab order at a time');
 menu.props.onKeyDown({key:'ArrowDown',preventDefault(){}});tree=palette.render(pprops);
 check(items()[1].props.tabIndex===0,'the down arrow moves to the next type');
 for(let i=0;i<2;i++){nodes(tree).find(n=>n.props.role==='menu').props.onKeyDown({key:'ArrowUp',preventDefault(){}});tree=palette.render(pprops);}
 check(items()[8].props.tabIndex===0,'the up arrow wraps round to the last type');
 nodes(tree).find(n=>n.props.role==='menu').props.onKeyDown({key:'Escape',preventDefault(){}});
 check(closed===1,'Escape closes the palette');
 items().find(n=>n.props['data-step-type']==='appointment').props.onClick();
 check(picks.at(-1)[0]==='appointment','choosing Offer an appointment adds it straight away');
 items().find(n=>n.props['data-step-type']==='question').props.onClick();tree=palette.render(pprops);
 const fields=nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='StepTypeFields');
 check(fields&&fields.props.typeKey==='question'&&!nodes(tree).some(n=>n.props.role==='menu'),'choosing Ask a question asks what to record before adding');
 check(!nodes(palette.render({...pprops,target:{kind:'step',id:'open'}})).some(n=>n.props.role==='alert'),'no warning after a question step');
 const fieldsView=mount('src/components/bd/ConversationFlowDesigner.jsx','StepTypeFields',{...icons,...L});
 const sent=[];tree=fieldsView.render({graph:bridal,typeKey:'question',replies,submitLabel:'Add this step',onSubmit:o=>sent.push(o)});
 nodes(tree).find(n=>n.props['aria-label']==='What the answer is recorded as').props.onChange({target:{value:'purchase.budget'}});
 nodes(tree).find(n=>n.props['aria-label']==='What the assistant asks').props.onChange({target:{value:'Do you have a budget in mind?'}});
 tree=fieldsView.render({graph:bridal,typeKey:'question',replies,submitLabel:'Add this step',onSubmit:o=>sent.push(o)});
 nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 check(sent[0].concept==='purchase.budget'&&sent[0].question==='Do you have a budget in mind?','the question form sends the detail chosen from the existing list and the wording');
 tree=mount('src/components/bd/ConversationFlowDesigner.jsx','StepTypeFields',{...icons,...L}).render({graph:bridal,typeKey:'reply',replies,submitLabel:'Add',onSubmit(){}});
 check(nodes(tree).find(n=>n.props['aria-label']==='Instant reply to link').children.flat().filter(n=>n.type==='option').map(words).join('|')==='Choose an instant reply|Do you do alterations?','Instant reply offers only active replies not already linked to a step');
 // The designer opens the palette from Add a step after this one; Decision from the palette opens the branch editor.
 let current=bridal;const designer=mount('src/components/bd/ConversationFlowDesigner.jsx','ConversationFlowDesigner',{...icons,...L});
 let selected='prices';const dprops=()=>({graph:current,selected,onSelect:id=>{selected=id;},onChange:next=>{current=next;},replies});
 tree=designer.render(dprops());
 const addButton=()=>nodes(tree).find(n=>n.type==='Button'&&n.props['aria-haspopup']==='menu');
 check(nodes(tree).filter(n=>n.type==='g'&&n.props['data-shape']).every(n=>!n.props.onPointerDown)&&nodes(tree).filter(n=>n.props.onPointerDown).every(n=>n.type==='circle'||n.type==='svg'),
  'shapes cannot be dragged to a position (the layout is automatic, saved positions are not used): only the connect handle and panning take a drag');

 // v0.7 accessibility (H5, H6, M6): keyboard focus is drawn on steps and paths, and "Connect this step to..." joins two
 // existing steps without dragging. A fresh designer, so the checks below start from the same graph.
 {let joined=bridal,picked='prices';const kd=mount('src/components/bd/ConversationFlowDesigner.jsx','ConversationFlowDesigner',{...icons,...L});
  const kp=()=>({graph:joined,selected:picked,onSelect:id=>{picked=id;},onChange:next=>{joined=next;},replies});
  let kt=kd.render(kp());
  const connectButton=()=>nodes(kt).find(n=>n.type==='Button'&&words(n)==='Connect this step to...');
  check(connectButton()&&connectButton().props.disabled===false,'Connect this step to... is offered for the chosen step');
  check(nodes(kt).filter(n=>n.type==='circle'&&n.props['data-connect-handle']!==undefined).every(n=>n.props['aria-hidden']==='true'&&!n.props.role&&n.props.tabIndex===undefined),'the drag handle is hidden from screen readers; the toolbar does the same job');
  connectButton().props.onClick();kt=kd.render(kp());
  const chooser=nodes(kt).find(n=>n.type==='select'&&n.props['aria-label']==='Connect this step to');
  const options=nodes(chooser).filter(n=>n.type==='option'&&n.props.value);
  check(options.length===bridal.nodes.length-1&&!options.some(o=>o.props.value==='prices'),'the list offers every other step');
  const before=L.pathsFrom(joined,'prices').length,to=options.find(o=>!L.pathsFrom(joined,'prices').some(e=>e.to===o.props.value))?.props.value;
  chooser.props.onChange({target:{value:to}});kt=kd.render(kp());
  check(L.pathsFrom(joined,'prices').length===before+1&&L.pathsFrom(joined,'prices').some(e=>e.to===to),'choosing a step joins the two, as the drag does');
  check(!nodes(kt).some(n=>n.props?.['data-focus-ring']!==undefined),'no focus outline before anything has focus');
  nodes(kt).find(n=>n.type==='g'&&n.props['data-shape']==='step').props.onFocus();kt=kd.render(kp());
  check(nodes(kt).filter(n=>n.type==='rect'&&n.props['data-focus-ring']!==undefined&&n.props.stroke==='#0E1B2A').length===1,'a focused step is drawn with a navy outline');
  nodes(kt).find(n=>n.type==='path'&&n.props.role==='button').props.onFocus();kt=kd.render(kp());
  check(nodes(kt).some(n=>n.type==='path'&&n.props['data-focus-ring']!==undefined&&n.props.stroke==='#0E1B2A'),'a focused path is drawn as a visible navy line');
  check(nodes(kt).find(n=>n.type==='svg'&&String(n.props['aria-label']||'').startsWith('Conversation flowchart')).props.role==='group','the chart is a group of buttons, not an application');
 // RC2.1 M6 follow-up: under the chart, the same journey as a plain list that works by keyboard and screen reader: each
 // step's type, its text and where each answer leads, in conversation order. A step's name opens it, as a click does.
 {const groups=L.stepList(bridal);
  check(groups.map(g=>g.label).join('|')==='Wedding dress appointments|Veils'&&groups[0].steps.map(s=>s.id).join()==='open,prices,fitting,callme,form,online'&&groups[1].steps.map(s=>s.id).join()==='veils,bye','M6: the step list follows each conversation in order, every step once');
  const open=groups[0].steps[0],price=groups[0].steps[1],bye=groups[1].steps[1];
  check(open.type==='Question'&&open.title==='Opens an enquiry about wedding dresses'&&open.says==='Asks for when they need it'&&price.type==='Information'&&/^Says “Our gowns/.test(price.says),'M6: each step gives its type and its text');
  check(open.question&&open.leads.map(l=>l.label+'>'+l.toTitle).join('|')===L.decisionFor(bridal,'open').branches.map(b=>b.label+'>'+bridal.nodes.find(n=>n.id===b.edge.to).purpose).join('|')&&open.leads.some(l=>l.toTitle==='Asks about prices')&&bye.ends&&!bye.leads.length,'M6: each answer says which step it leads to, and a last step says the conversation ends');
  const sl=mount('src/components/bd/ConversationFlowDesigner.jsx','StepList',{...icons,...L});let pickedFromList='';const slp={groups,selected:'prices',onPick:id=>{pickedFromList=id;}};
  let st=sl.render(slp);const toggle=nodes(st).find(n=>n.type==='button'&&n.props['aria-expanded']!==undefined);
  check(nodes(st).find(n=>n.type==='section').props['aria-label']==='Steps in words'&&toggle&&toggle.props['aria-expanded']===false&&words(toggle).includes('Steps in words (8 steps)'),'M6: the step list is a named section with a button that says how many steps it holds');
  toggle.props.onClick();st=sl.render(slp);
  const lists=nodes(st).filter(n=>n.type==='ol'),names=nodes(st).filter(n=>n.type==='button'&&n.props['aria-pressed']!==undefined);
  check(lists.length===2&&nodes(st).filter(n=>n.type==='h3').map(words).join('|')==='Wedding dress appointments|Veils'&&names.length===8&&names.every(n=>n.props.type==='button')&&names.find(n=>words(n)==='Asks about prices').props['aria-pressed']===true,'M6: one ordered list per conversation under its own heading, each step name a real button');
  check(nodes(st).some(n=>n.type==='ul'&&n.props['aria-label']==='Where Opens an enquiry about wedding dresses leads'&&words(n).includes('goes to Asks about prices'))&&words(st).includes('The conversation ends here.'),'M6: where each answer leads is read out as a list');
  names.find(n=>words(n)==='Says thank you').props.onClick();
  check(pickedFromList==='bye','M6: choosing a step name in the list opens that step');
  check(nodes(kt).some(n=>typeof n.type==='function'&&n.type.name==='StepList'&&n.props.groups.length===2),'M6: the designer shows the step list under the flowchart');}
 }
 check(words(addButton())==='Add a step after this one'&&addButton().props['aria-expanded']===false,'the add button says it opens a menu');
 addButton().props.onClick();tree=designer.render(dprops());
 const shown=nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='StepPalette');
 check(shown&&shown.props.target.id==='prices'&&addButton().props['aria-expanded']===true,'Add a step after this one opens the palette for the chosen step');
 shown.props.onAdd('decision',{});tree=designer.render(dprops());
 check(nodes(tree).some(n=>typeof n.type==='function'&&n.type.name==='DecisionEditor'&&n.props.nodeId==='prices')&&L.pathsFrom(current,'prices').length===3,'choosing Decision adds a branch and opens the branch editor on the step before');
 const editor=nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='DecisionEditor');
 editor.props.onAddStep('p2');tree=designer.render(dprops());
 check(nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='StepPalette').props.target.kind==='edge','Add a step on a branch opens the palette for that branch');
 const before=current.nodes.length;nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='StepPalette').props.onAdd('details',{});
 check(current.nodes.length===before+1&&L.pathsFrom(current,'prices').some(e=>e.id==='p2'&&e.to===selected)&&L.inferStepType(current.nodes.find(n=>n.id===selected),current)==='details','the new step goes on that branch and is selected for editing');
 // The decision editor reads "If the visitor says" and can send a branch to a new step.
 const de=mount('src/components/bd/ConversationFlowDesigner.jsx','DecisionEditor',{...icons,...L}),dchanges=[];
 tree=de.render({graph:bridal,nodeId:'prices',disabled:false,onChange:g=>dchanges.push(g),onEditPath(){},onAddStep(){},onClose(){}});
 check(words(tree).includes('If the visitor says')&&words(tree).includes('If none of the answers above applies'),'the branch editor reads If the visitor says, then Otherwise');
 nodes(tree).find(n=>n.props['aria-label']==='Where “Yes” goes').props.onChange({target:{value:'+new'}});
 check(dchanges[0].nodes.length===bridal.nodes.length+1&&dchanges[0].edges.find(e=>e.id==='p1').to===dchanges[0].nodes.at(-1).id,'a branch can go to a new step as well as an existing one');
 // The step editor shows the type and changes it.
 const changer=mount('src/components/bd/ConversationFlowDesigner.jsx','StepTypeChanger',{...icons,...L}),cchanges=[];
 const cprops={graph:bridal,node:bridal.nodes.find(n=>n.id==='form'),replies,disabled:false,onChange:g=>cchanges.push(g)};
 tree=changer.render(cprops);
 check(words(tree).includes('Step type: Take their details')&&words(tree).includes('form on screen collects the visitor’s name, email and phone, so the assistant will not ask for them'),'the step editor shows the type and, for Take their details, that the form collects the details');
 nodes(tree).find(n=>n.props['aria-label']==='Change the step type').props.onChange({target:{value:'booking_link'}});tree=changer.render(cprops);
 nodes(tree).find(n=>typeof n.type==='function'&&n.type.name==='StepTypeFields').props.onSubmit({});
 check(cchanges[0].nodes.find(n=>n.id==='form').outcome==='booking_link'&&validateGraph(cchanges[0]).valid,'changing the type in the step editor goes through the same template and validation');
 tree=changer.render({...cprops,node:bridal.nodes.find(n=>n.id==='fitting')});
 check(words(tree).includes('This step ends the conversation, but it still has 1 path after it'),'a step that ends the conversation but has a step after it is flagged in the step editor');
}
// 9d. Crowded journeys: a label another branch's line runs through moves to a clearer spot on its own connector.
// (Before this, a 14-step journey with three ways out of every step had 5 such labels top to bottom, 6 left to right.)
{
 const L=flowLib,facts=['purchase.budget','purchase.timeframe','service.need','booking.preferred_time','contact.email','custom.size'],nodes=[],edges=[];let k=0;
 for(let i=0;i<14;i++)nodes.push({id:'n'+i,purpose:'Step '+i,follow_up_concepts:[facts[i%6]]});
 for(let i=0;i<14;i++){const outs=[(i*3+1)%14,(i*5+2)%14,(i+1)%14].filter((v,j,a)=>v!==i&&a.indexOf(v)===j);outs.forEach((t,j)=>edges.push({id:'e'+(k++),from:'n'+i,to:'n'+t,priority:(outs.length-j)*10,on:'visitor_input',...(j<outs.length-1?{when:[{fact:facts[(i+j)%6],op:'exists'}]}:{})}));}
 const area=l=>{const w=Math.max(...l.lines.map(t=>t.length))*5.8,h=12*l.lines.length;if(l.rotate)return l.anchor==='end'?{x0:l.x-11,x1:l.x+2,y0:l.y,y1:l.y+w}:{x0:l.x-11,x1:l.x+2,y0:l.y-w,y1:l.y};const x0=l.anchor==='end'?l.x-w:l.anchor==='middle'?l.x-w/2:l.x;return {x0,x1:x0+w,y0:l.y-10,y1:l.y-10+h};};
 const through=(b,[x1,y1],[x2,y2])=>x1===x2?x1>b.x0&&x1<b.x1&&Math.max(y1,y2)>b.y0&&Math.min(y1,y2)<b.y1:y1>b.y0&&y1<b.y1&&Math.max(x1,x2)>b.x0&&Math.min(x1,x2)<b.x1;
 const gapTo=(b,[x1,y1],[x2,y2])=>{const sx=Math.max(Math.min(x1,x2),Math.min(Math.max(x1,x2),(b.x0+b.x1)/2)),sy=Math.max(Math.min(y1,y2),Math.min(Math.max(y1,y2),(b.y0+b.y1)/2));return Math.hypot(Math.max(b.x0-sx,0,sx-b.x1),Math.max(b.y0-sy,0,sy-b.y1));};
 for(const direction of ['down','right']){
  const layout=L.visioLayout({routes:[{id:'r',label:'Crowded',entry:'n0'}],nodes,edges},{direction}),labelled=layout.connectors.filter(c=>c.label);
  const crossed=labelled.filter(c=>{const b=area(c.label);return layout.connectors.some(o=>o!==c&&o.points.some((p,i)=>i&&through(b,o.points[i-1],p)));}).length;
  check(labelled.length===38&&crossed<=1,direction+': in a crowded journey at most one label has another branch running through it ('+crossed+')');
  check(labelled.every(c=>Math.min(...c.points.slice(1).map((p,i)=>gapTo(area(c.label),c.points[i],p)))<=20),direction+': every label still sits beside its own line');
 }
}
// 10. v0.7 staff2: customer care. Customers list health and onboarding columns with the At risk filter and sorting,
// the support panel for customers and staff (SLA breach highlighting, staff-only controls), and the Customer care
// section's health suggestion and overdue onboarding steps.
{
 const care=await import('../src/lib/customerCare.js');
 const rows=[{workspace_id:'a',health:{rating:'green',score:88,reasons:[]},onboarding:{done:10,total:10,live:true,days_to_go_live:12,overdue:0,blocked:0,percent:100}},
  {workspace_id:'b',health:{rating:'red',score:30,reasons:['Usage trend: Conversations are down 60%.'],at_risk_suggested:true},onboarding:{done:3,total:10,overdue:2,blocked:1,percent:30,target_overdue:true},support:{open:2,breached:1}}];
 check(care.sortCustomers([{id:'a'},{id:'c'},{id:'b'}],rows,'health').map(w=>w.id).join()==='b,a,c','health sort puts the worst first and unscored customers last');
 check(care.atRisk(rows[1])&&!care.atRisk(rows[0]),'At risk means red health or an open suggestion');
 check(care.onboardingLabel(rows[1].onboarding)==='Onboarding 3/10 · 2 overdue · 1 blocked'&&care.onboardingLabel(rows[0].onboarding)==='Live in 12 days','onboarding progress reads plainly');
 check(/^First response overdue since \d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(care.slaLine({breached:true,due_at:'2026-12-07T10:00:00Z'},'First response')),'a missed deadline shows DD/MM/YYYY and the time');
 const columns=mount('src/components/care/CareColumns.jsx','CareColumns',{...care});
 let tree=columns.render({care:rows[1]});
 check(words(tree).includes('At risk · 30')&&words(tree).includes('Suggested: mark as At risk')&&nodes(tree).some(n=>n.props['data-onboarding-overdue']==='true')&&words(tree).includes('1 past SLA'),'the columns show red health, the suggestion, overdue onboarding and breached support');
 check(words(columns.render({care:undefined})).includes('not scored'),'a customer without figures says so');
 // Customers list: the At risk filter and the health sort use the background figures.
 const workspaces=[{id:'a',business_name:'Alpha',owner_email:'a@example.invalid',status:'active',created_date:'2026-12-01T10:00:00Z'},{id:'b',business_name:'Bravo',owner_email:'b@example.invalid',status:'active',created_date:'2026-12-02T10:00:00Z'}];
 const list=mount('src/pages/AdminCustomers.jsx','AdminCustomers',{...components,...care,useSearchParams:()=>[new URLSearchParams(''),()=>{}],consoleEntities:{Workspace:{list:async()=>workspaces}},base44:{functions:{invoke:async()=>({data:{customers:rows}})}},
  Link:'Link',Plus:'Plus',CreateCustomerDialog:'CreateCustomerDialog',CustomerActions:'CustomerActions',DetentSwitchButton:'DetentSwitchButton',CareColumns:'CareColumns',formatDate:value=>String(value).slice(0,10)});
 list.render();await flush();await flush();tree=list.render();
 check(nodes(tree).filter(n=>n.type==='CareColumns').length===2,'every customer row carries the care columns');
 byText(tree,'At risk').props.onClick();tree=list.render();
 check(nodes(tree).filter(n=>n.type==='CareColumns').length===1&&nodes(tree).find(n=>n.type==='CareColumns').props.care.workspace_id==='b','At risk shows only the red customer');
 // Support: customers see their request and a breach notice but no staff controls; staff see severity and assignment.
 const request={id:'r1',workspace_id:'b',reference:'SR-1',subject:'Launcher missing',description:'Not on the pricing page.',status:'open',severity:'P2',created_date:'2026-12-07T09:00:00Z',raised_by:'b@example.invalid',has_screenshot:true,response_breached:true,messages:[{id:'m1',role:'staff',author:'Detent support',body:'Looking now.',at:'2026-12-07T10:00:00Z'}],
  sla:{first_response:{breached:true,due_at:'2026-12-07T10:00:00Z',target_hours:4},resolution:{breached:false,due_at:'2026-12-08T10:00:00Z',remaining_hours:20,target_hours:24}}};
 const calls=[];const invoke=async(name,body)=>{calls.push(body.action);return {data:body.action==='list'?{requests:[request],meta:{categories:[{value:'fault',label:'Something is not working'}],severities:[]}}:body.action==='staff'?{staff:[{email:'s@example.invalid',name:'Sam'}]}:{}}};
 const support=mount('src/components/care/SupportPanel.jsx','SupportPanel',{...components,...care,base44:{functions:{invoke}},FileReader:class{}});
 support.render({workspace:{id:'b'},adminMode:false});await flush();await flush();tree=support.render({workspace:{id:'b'},adminMode:false});
 const cardNode=nodes(tree).find(n=>typeof n.type==='function'&&n.props.request?.reference==='SR-1');
 check(cardNode&&cardNode.props.adminMode===false&&!calls.includes('staff'),'the customer sees their request and the staff list is never loaded for them');
 check(nodes(tree).some(n=>n.type==='form'&&n.props['aria-label']==='Raise a support request')&&nodes(tree).some(n=>n.type==='input'&&n.props.type==='file'),'the customer can raise a request with a screenshot');
 const cardFor=adminMode=>{const m=mount('src/components/care/SupportPanel.jsx','RequestCard',{...components,...care,base44:{functions:{invoke}},FileReader:class{}});return m.render({request,workspaceId:'b',adminMode,staff:[{email:'s@example.invalid',name:'Sam'}]});};
 tree=cardFor(false);
 check(words(tree).includes('Launcher missing')&&words(tree).includes('later than promised')&&!nodes(tree).some(n=>n.type==='select')&&!byText(tree,'Close request'),'the customer card shows the breach notice and no staff controls');
 tree=cardFor(true);
 const card=nodes(tree).find(n=>n.props['data-request']==='SR-1');
 check(card&&card.props['data-breached']==='true'&&words(card).includes('First response overdue since'),'staff see the breach highlighted with the deadline');
 check(nodes(tree).some(n=>n.type==='select'&&n.props['aria-label']==='Severity for SR-1')&&nodes(tree).some(n=>n.type==='select'&&n.props['aria-label']==='Assign SR-1')&&byText(tree,'Close request'),'staff can change severity, assign and close');
 // Customer care: the At risk suggestion is shown with a dismiss that needs a reason; overdue steps are highlighted.
 const health={score:30,rating:'red',reasons:['Usage trend: down 60%.'],signals:[{key:'usage_trend',label:'Usage trend',score:20,weight:20,detail:'down'}],history:[],at_risk_suggested:true,computed_at:'2026-12-07T06:00:00Z'};
 const careCalls=[];const careInvoke=async(name,body)=>{careCalls.push(body);return {data:body.action==='health'?{health}:body.action==='onboarding'?{checklist:{owner:'',target_go_live:'',went_live_at:'',days_in_onboarding:9,target_overdue:false,progress:{done:2,total:10,percent:20,overdue:1,blocked:0},items:[{key:'knowledge',label:'Knowledge added and approved',status:'todo',owner:'',due_date:'2026-12-01',overdue:true}]},staff:[]}:{}}};
 const healthTab=mount('src/components/care/CustomerCarePanel.jsx','HealthTab',{...components,...care,base44:{functions:{invoke:careInvoke}}});
 healthTab.render({workspace:{id:'b'}});await flush();tree=healthTab.render({workspace:{id:'b'}});
 check(words(tree).includes('Suggestion: mark this customer as At risk')&&words(tree).includes('not changed automatically')&&byText(tree,'Dismiss suggestion').props.disabled===true,'the suggestion is shown, never applied, and dismissing needs a reason');
 const onboardingTab=mount('src/components/care/CustomerCarePanel.jsx','OnboardingTab',{...components,...care,base44:{functions:{invoke:careInvoke}}});
 onboardingTab.render({workspace:{id:'b'}});await flush();tree=onboardingTab.render({workspace:{id:'b'}});
 check(nodes(tree).some(n=>n.props['data-step']==='knowledge'&&n.props['data-overdue']==='true')&&words(tree).includes('Overdue'),'an overdue onboarding step is highlighted');
}
// v0.7 staff console: suspend reason and owner-only archive, the Customers list filters, the company record, notes,
// the audit log with Verify chain, staff roles on Admin access, customer users and the owner-only data export.
{
 const staffUi={...components,formatDateTime:value=>value?'DT('+value+')':'',formatDate:value=>value||'',crypto:{randomUUID:()=>'req-1'},sessionStorage:{getItem:()=>null}};
 const calls=[];const invoke=answers=>async(name,body)=>{calls.push({name,body});const answer=answers[name+':'+body.action]??answers[name];if(answer instanceof Error)throw answer;return {data:typeof answer==='function'?answer(body):answer||{}};};
 const submitForm=tree=>nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});
 // Suspend needs a reason; only a platform owner sees Archive.
 const actionsFor=role=>mount('src/components/admin/CustomerActions.jsx','CustomerActions',{...staffUi,useAuth:()=>({user:{role:'admin',staff_role:role}}),useToast:()=>({toast(){}}),base44:{functions:{invoke:invoke({manageCustomer:{workspace:{id:'w1'},notice:'Suspended.'}})}}});
 const props={workspace:{id:'w1',business_name:'Synthetic Bakery',customer_state:'active'},onChange(){}};
 const admin=actionsFor('administrator');let tree=admin.render(props);
 check(!byText(tree,'Archive customer')&&byText(tree,'Suspend customer'),'an administrator can suspend but not archive a customer');
 const owner=actionsFor('owner');tree=owner.render(props);check(byText(tree,'Archive customer'),'a platform owner can archive a customer');
 byText(tree,'Suspend customer').props.onClick();tree=owner.render(props);
 const submitButton=()=>nodes(tree).filter(n=>n.type==='Button').find(n=>words(n).includes('Suspend customer')&&n.props.variant==='default');
 check(words(tree).includes('Reason (required, recorded in the audit log)')&&submitButton().props.disabled===true,'suspending cannot be confirmed without a reason');
 nodes(tree).find(n=>n.props['aria-label']==='Reason').props.onChange({target:{value:'Unpaid invoice 0042'}});tree=owner.render(props);
 check(submitButton().props.disabled===false,'a reason of five or more characters enables Suspend');
 calls.length=0;await submitForm(tree);check(calls[0]?.name==='manageCustomer'&&calls[0].body.action==='suspend'&&calls[0].body.reason==='Unpaid invoice 0042','the reason is sent with the suspension');

 // Customers list: lifecycle, account manager, tag and region filters, and search across the company record.
 const match=mount('src/pages/AdminCustomers.jsx','(p=>matchesRecord(p.ws,p.record,p.filters))',{...staffUi});
 const ws={business_name:'Synthetic Bakery',owner_email:'owner@bakery.invalid'},record={lifecycle_stage:'at_risk',account_manager:'am@detent.invalid',tags:['Priority','bakery'],region:'UK',trading_name:'Bakes & Co'};
 const m=filters=>match.render({ws,record,filters});
 check(m({stage:'at_risk'})&&!m({stage:'live'}),'the lifecycle filter matches the stage');
 check(m({manager:'am@detent.invalid'})&&!m({manager:'none'})&&match.render({ws,record:{},filters:{manager:'none'}}),'the account manager filter includes Not assigned');
 check(m({tag:'priority'})&&!m({tag:'florist'}),'the tag filter ignores case');
 check(m({region:'UK'})&&!m({region:'EU'}),'the region filter matches the region');
 check(m({search:'bakes & co'})&&m({search:'am@detent'})&&m({search:'priority'})&&!m({search:'florist'}),'search covers trading name, account manager and tags');

 // Company record: prefilled until saved; saving sends the revision.
 const profile={legal_name:'Synthetic Bakery Ltd',trading_name:'Synthetic Bakery',lifecycle_stage:'onboarding',tags:['priority'],saved:false,revision:0,registered_address:{line1:'1 High Street'},billing_contact:{email:'billing@bakery.invalid'},lifecycle_history:[]};
 calls.length=0;
 const company=mount('src/components/admin/CustomerCompany.jsx','CustomerCompany',{...staffUi,base44:{functions:{invoke:invoke({'manageCustomerRecord:get':{profile,staff:[{email:'am@detent.invalid',name:'Account Manager'}],options:{sizes:['1-9'],regions:[{value:'UK',label:'UK'}],lifecycle:[{value:'onboarding',label:'Onboarding'},{value:'at_risk',label:'At risk'}]}},'manageCustomerRecord:save':body=>({profile:{...body.values,tags:['priority'],saved:true,revision:1,updated_date:'2026-12-07T10:00:00Z',updated_by:'am@detent.invalid'},notice:'Company details saved.'})})}}});
 tree=company.render({workspace:{id:'w1'}});await flush();tree=company.render({workspace:{id:'w1'}});
 check(words(tree).includes('Not saved yet. These details are filled in from the workspace')&&nodes(tree).some(n=>n.type==='input'&&n.props.value==='Synthetic Bakery Ltd')&&nodes(tree).some(n=>n.props['aria-label']==='Registered address Address line 1'&&n.props.value==='1 High Street'),'the company record shows prefilled workspace details until saved');
 check(nodes(tree).some(n=>n.type==='option'&&n.props.value==='am@detent.invalid'),'the account manager is chosen from Detent staff');
 await submitForm(tree);tree=company.render({workspace:{id:'w1'}});
 const saved=calls.find(c=>c.body.action==='save');check(saved&&saved.body.revision===0&&saved.body.values.legal_name==='Synthetic Bakery Ltd'&&words(tree).includes('Company details saved.'),'saving sends the revision it was based on and confirms');

 // Notes: only the author can edit; anyone can pin. The timeline merges kinds and filters them.
 const notes=[{id:'n1',author:'me@detent.invalid',body:'Mine',pinned:true,created_date:'2026-12-01T09:00:00Z'},{id:'n2',author:'other@detent.invalid',body:'Theirs',pinned:false,created_date:'2026-12-02T09:00:00Z'}];
 const timeline=mount('src/components/admin/CustomerTimeline.jsx','CustomerTimeline',{...staffUi,base44:{functions:{invoke:invoke({'manageCustomerRecord:notes':{notes,me:'me@detent.invalid'},'manageCustomerRecord:timeline':{items:[{id:'t1',kind:'audit',title:'Customer suspended',at:'2026-12-03T09:00:00Z',actor:'me@detent.invalid'},{id:'t2',kind:'lifecycle',title:'Customer created',at:'2026-11-01T09:00:00Z'}]}})}}});
 tree=timeline.render({workspace:{id:'w1'}});await flush();tree=timeline.render({workspace:{id:'w1'}});
 const allNotes=nodes(tree).find(n=>n.props['aria-label']==='Staff notes');
 check(nodes(allNotes).filter(n=>n.type==='Button'&&words(n)==='Edit').length===1&&nodes(allNotes).filter(n=>n.type==='Button'&&['Pin','Unpin'].includes(words(n))).length===2,'staff edit only their own notes but can pin any');
 check(nodes(tree).some(n=>n.props['aria-label']==='Pinned notes'&&words(n).includes('Mine')),'pinned notes are shown at the top');
 nodes(tree).find(n=>n.props['aria-label']==='Timeline filter').props.onChange({target:{value:'lifecycle'}});tree=timeline.render({workspace:{id:'w1'}});
 const shownTimeline=words(nodes(tree).find(n=>n.props['aria-label']==='Timeline'));
 check(shownTimeline.includes('Customer created')&&!shownTimeline.includes('Customer suspended'),'the timeline filters by kind');

 // Audit log: platform view has Verify chain and a customer filter; a customer's Audit tab has neither.
 const event={id:'e1',at:'2026-12-07T10:00:00Z',actor:'me@detent.invalid',label:'Customer suspended',reason:'Unpaid invoice',customer:'Synthetic Bakery',workspace_id:'w1',detail:{before:{customer_state:'active'},after:{customer_state:'suspended'}}};
 let verifyResult={ok:true,checked:3,verified_at:'2026-12-07T10:05:00Z'};
 const auditUi=()=>mount('src/components/admin/StaffAuditLog.jsx','StaffAuditLog',{...staffUi,base44:{functions:{invoke:invoke({'manageStaffAudit:list':{items:[event],actions:[{value:'customer.suspended',label:'Customer suspended'}],more:false},'manageStaffAudit:verify':()=>verifyResult})}}});
 const platform=auditUi();tree=platform.render({customers:[{id:'w1',business_name:'Synthetic Bakery'}]});await flush();tree=platform.render({customers:[{id:'w1',business_name:'Synthetic Bakery'}]});
 check(words(tree).includes('Customer suspended')&&words(tree).includes('Unpaid invoice')&&words(tree).includes('customer state: suspended')&&nodes(tree).some(n=>n.props['aria-label']==='Customer'),'the audit log shows who, what, why and the change, with a customer filter');
 calls.length=0;nodes(tree).find(n=>n.props['aria-label']==='Actor').props.onChange({target:{value:'me@'}});nodes(tree).find(n=>n.props['aria-label']==='From date').props.onChange({target:{value:'2026-12-01'}});
 tree=platform.render({customers:[]});nodes(tree).find(n=>n.props['aria-label']==='Audit log filters').props.onSubmit({preventDefault(){}});tree=platform.render({customers:[]});await flush();
 check(calls.some(c=>c.body.action==='list'&&c.body.actor==='me@'&&c.body.from==='2026-12-01'),'applying filters sends actor and dates');
 await byText(tree,'Verify chain').props.onClick();tree=platform.render({customers:[]});
 check(words(tree).includes('Chain intact: 3 events checked'),'Verify chain reports an intact chain');
 // e2e-staff: dates inside a change read as DD/MM/YYYY, never as raw ISO text.
 {const dated={...event,id:'e2',detail:{after:{expires_at:'2027-01-06T22:48:00.000Z',renewal_date:'2027-01-06'}}};const ui=mount('src/components/admin/StaffAuditLog.jsx','StaffAuditLog',{...staffUi,base44:{functions:{invoke:invoke({'manageStaffAudit:list':{items:[dated],actions:[],more:false}})}}});let t=ui.render({customers:[]});await flush();t=ui.render({customers:[]});
  check(words(t).includes('renewal date: 06/01/2027')&&words(t).includes('expires at: DT(2027-01-06T22:48:00.000Z)'),'audit detail dates are DD/MM/YYYY');}
 verifyResult={ok:false,checked:1,brokenEvent:{action:'customer.suspended',at:'2026-12-07T10:00:00Z'}};await byText(tree,'Verify chain').props.onClick();tree=platform.render({customers:[]});
 check(words(tree).includes('Chain broken at event 2'),'Verify chain reports where the chain breaks');
 const tab=auditUi();tree=tab.render({workspaceId:'w1'});await flush();tree=tab.render({workspaceId:'w1'});
 check(!byText(tree,'Verify chain')&&!nodes(tree).some(n=>n.props['aria-label']==='Customer')&&calls.some(c=>c.body.workspaceId==='w1'),'the customer Audit tab lists only that customer');

 // Admin access: roles shown; only an owner can add staff or change roles.
 const staffList={items:[{email:'admin2@detent.invalid',full_name:'Second',staff_role:'administrator',expires_at:'2027-01-01T00:00:00Z',last_login_at:'2026-12-06T09:00:00Z'}]};
 const accessFor=role=>mount('src/components/admin/SuperAdminsPanel.jsx','SuperAdminsPanel',{...staffUi,useAuth:()=>({user:{role:'admin',email:'me@detent.invalid',staff_role:role}}),SuperAdminCredentials:'SuperAdminCredentials',base44:{functions:{invoke:invoke({manageAdminAccess:staffList})}}});
 const asAdmin=accessFor('administrator');tree=asAdmin.render({});await flush();tree=asAdmin.render({});
 check(words(tree).includes('Your role: Administrator')&&words(tree).includes('admin2@detent.invalid · Administrator')&&!words(tree).includes('Add a super admin')&&!byText(tree,'Make platform owner'),'an administrator sees roles but cannot change access');
 const asOwner=accessFor('owner');tree=asOwner.render({});await flush();tree=asOwner.render({});
 check(words(tree).includes('Your role: Platform owner')&&words(tree).includes('Add a super admin')&&byText(tree,'Make platform owner')&&nodes(tree).some(n=>n.props.id==='super-admin-role'),'a platform owner can add staff with a role and change roles');

 // Customer users: last sign-in, deactivate, reactivate and resend invitation.
 const users=[{email:'a@bakery.invalid',role:'customer_admin',account_status:'Registered',last_login_at:'2026-12-05T08:00:00Z'},{email:'b@bakery.invalid',role:'agent_user',account_status:'Invited'},{email:'c@bakery.invalid',role:'agent_user',account_status:'Deactivated',deactivated:true}];
 calls.length=0;
 const usersUi=mount('src/components/admin/WorkspaceUsers.jsx','WorkspaceUsers',{...staffUi,PilotAccessPanel:'PilotAccessPanel',base44:{functions:{invoke:invoke({'manageWorkspaceUsers:list':{users},'manageWorkspaceUsers:deactivate':{notice:'User deactivated.'}})}}});
 const usersProps={workspace:{id:'w1',owner_email:'owner@bakery.invalid'},onWorkspaceChange(){}};
 tree=usersUi.render(usersProps);await flush();tree=usersUi.render(usersProps);
 const row=email=>nodes(tree).find(n=>n.type==='tr'&&words(n).includes(email));
 check(words(row('a@bakery.invalid')).includes('DT(2026-12-05T08:00:00Z)')&&words(row('b@bakery.invalid')).includes('Never'),'last sign-in is shown, or Never');
 check(byText(row('a@bakery.invalid'),'Deactivate')&&byText(row('c@bakery.invalid'),'Reactivate')&&!byText(row('c@bakery.invalid'),'Deactivate')&&byText(row('b@bakery.invalid'),'Resend invitation'),'deactivate, reactivate and resend invitation are offered where they apply');
 byText(row('a@bakery.invalid'),'Deactivate').props.onClick();tree=usersUi.render(usersProps);
 check(words(tree).includes('Deactivate this user?')&&words(tree).includes('cannot sign in until reactivated'),'deactivation is confirmed and explained');
 await byText(tree,'Confirm deactivation').props.onClick();
 check(calls.some(c=>c.body.action==='deactivate'&&c.body.email==='a@bakery.invalid'),'confirming deactivates the user');

 // Data export: platform owners only.
 const exportFor=role=>mount('src/components/admin/CustomerExportPanel.jsx','CustomerExportPanel',{...staffUi,useAuth:()=>({user:{role:'admin',staff_role:role}}),base44:{functions:{invoke:invoke({'manageCustomerExport:list':{items:[{id:'j1',status:'completed',queued_at:'2026-12-07T09:00:00Z',requested_by:'me@detent.invalid',size:2048,expires_at:'2026-12-08T09:00:00Z',downloadable:true}],hours:24}})}}});
 tree=exportFor('administrator').render({workspace:{id:'w1'}});check(words(tree).includes('Only a platform owner can export customer data.')&&!byText(tree,'Start export'),'an administrator cannot export customer data');
 const exporter=exportFor('owner');tree=exporter.render({workspace:{id:'w1'}});await flush();tree=exporter.render({workspace:{id:'w1'}});
 check(byText(tree,'Start export').props.disabled===true&&byText(tree,'Download')&&words(tree).includes('2.00 KB')&&words(tree).includes('link expires DT(2026-12-08T09:00:00Z)'),'an owner needs a reason to start an export and can download a ready one before it expires');
 // RC2.1 (#44): one person's data, platform owners only. Find, check the counts and conversations, export, then erase after a confirm.
 const subjectFor=(role,answers)=>mount('src/components/admin/SubjectRequestPanel.jsx','SubjectRequestPanel',{...staffUi,useAuth:()=>({user:{role:'admin',staff_role:role}}),base44:{functions:{invoke:invoke(answers)}}});
 tree=subjectFor('administrator',{}).render({workspace:{id:'w1'}});check(words(tree).includes('Only a platform owner can export or erase one person’s data.')&&!byText(tree,'Find records'),'an administrator cannot search for, export or erase one person’s data');
 const subjectPreview={total:3,tables:[{entity:'LeadRequest',label:'Leads',action:'delete',count:1},{entity:'Message',label:'Conversation messages',action:'delete',count:2},{entity:'Contact',label:'Contacts',action:'delete',count:0}],
  conversations:[{id:'c1',created_date:'2026-11-01T10:00:00Z',found_by:['lead'],selected:true},{id:'c9',created_date:'2026-11-02T10:00:00Z',found_by:['mention'],selected:false}],kept:['Detent’s staff audit log.'],manual:['Cancel any future diary appointment first.']};
 const downloads=[],subjectUi=subjectFor('owner',{'manageSubjectRequest:preview':subjectPreview,'manageSubjectRequest:erase':{notice:'Erased 3 records and recorded the erasure in the subject ledger and the audit log.'}}),subjectProps={workspace:{id:'w1'},download:async body=>{downloads.push(body);}};
 tree=subjectUi.render(subjectProps);check(byText(tree,'Find records').props.disabled===true,'Find records needs an email or phone');
 nodes(tree).find(n=>n.type==='input'&&n.props.type==='email').props.onChange({target:{value:'jo@example.invalid'}});tree=subjectUi.render(subjectProps);
 await nodes(tree).find(n=>n.type==='form').props.onSubmit({preventDefault(){}});await flush();tree=subjectUi.render(subjectProps);
 check(calls.at(-1).body.action==='preview'&&calls.at(-1).body.email==='jo@example.invalid'&&words(tree).includes('Found 3 records')&&words(tree).includes('Leads')&&!words(tree).includes('Contacts'),'the owner sees the records found by table, without empty tables');
 check(words(tree).includes('Conversation c1 started DT(2026-11-01T10:00:00Z)')&&words(tree).includes('Found by mentions their details')&&nodes(tree).find(n=>n.props?.['aria-label']==='Include conversation c9').props.checked===false,'conversations show how they were found, and a mention-only one starts unticked');
 check(byText(tree,'Download export (JSON)').props.disabled===true&&byText(tree,'Erase 3 records').props.disabled===true,'export and erase need a reason; erase also needs the date and the second person');
 nodes(tree).find(n=>n.type==='input'&&n.props.placeholder==='Subject access request, reference 1234').props.onChange({target:{value:'Erasure request SAR-0043'}});
 nodes(tree).find(n=>n.type==='input'&&n.props.placeholder==='DD/MM/YYYY').props.onChange({target:{value:'01/12/2026'}});tree=subjectUi.render(subjectProps);
 nodes(tree).find(n=>n.type==='label'&&words(n).startsWith('Checked by')).children.find(c=>c?.type==='input').props.onChange({target:{value:'second@detent.invalid'}});tree=subjectUi.render(subjectProps);
 await byText(tree,'Download export (JSON)').props.onClick();await flush();tree=subjectUi.render(subjectProps);check(downloads.length===1&&downloads[0].reason==='Erasure request SAR-0043'&&words(tree).includes('Export downloaded'),'the export downloads with the reason');
 byText(tree,'Erase 3 records').props.onClick();tree=subjectUi.render(subjectProps);check(words(tree).includes('Erase this person’s records? This cannot be undone.')&&!calls.some(c=>c.body.action==='erase'),'erasure is confirmed before anything is sent');
 await byText(tree,'Confirm erasure').props.onClick();await flush();tree=subjectUi.render(subjectProps);
 const erase=calls.find(c=>c.body.action==='erase');check(erase&&erase.body.confirm===true&&erase.body.expectedTotal===3&&erase.body.requestReceived==='01/12/2026'&&erase.body.checkedBy==='second@detent.invalid'&&words(tree).includes('Erased 3 records'),'confirming erases with the previewed total, the request date and the second person');
}
// Master Requirements v1.0 (v0.7 masterreq): LEAD-01/02 qualification criteria, REG-01/REG-06 sector policy and audit
// export, TECH-03 latency budgets.
{
 const sent=[];const criteria={version:1,dimensions:{service:{enabled:true,needed_for_ready:true,keys:['need']},urgency:{enabled:true,needed_for_ready:false,keys:['urgency']},location:{enabled:false,needed_for_ready:false,keys:['postcode'],service_area:[]},scope:{enabled:false,needed_for_ready:false,keys:['scope']},timing:{enabled:true,needed_for_ready:true,keys:['timeframe']},budget:{enabled:false,needed_for_ready:false,keys:['budget_range']}}};
 const dims=['service','urgency','location','scope','timing','budget'].map(key=>({key,label:key[0].toUpperCase()+key.slice(1)}));
 const routes=[{key:'urgent',label:'Urgent',teamAction:'Contact first.',visitorStep:'Marked as urgent.'},{key:'research',label:'Researching',teamAction:'No pressure.',visitorStep:'No obligation.'}];
 const invoke=async(name,body)=>{sent.push({name,body});return {data:{criteria:body.criteria||criteria,dimensions:dims,routes}};};
 const panel=mount('src/components/bd/QualificationCriteria.jsx','QualificationCriteria',{Button:'Button',base44:{functions:{invoke}},structuredClone});
 const props={workspace:{id:'w1'}};panel.render(props);await flush();let tree=panel.render(props);
 check(sent[0].name==='manageCompliance'&&sent[0].body.action==='get','LEAD-01: the criteria panel loads the customer’s saved criteria');
 check(['Service','Urgency','Location','Scope','Timing','Budget'].every(label=>nodes(tree).some(n=>n.type==='fieldset'&&n.props['aria-label']===label)),'LEAD-01: service, urgency, location, scope, timing and budget can each be configured');
 check(words(tree).includes('a visitor who prefers not to say is never refused'),'LEAD-02: the panel states that declining never refuses an enquiry');
 nodes(tree).find(n=>n.props['aria-label']==='Use Budget').props.onChange({target:{checked:true}});tree=panel.render(props);
 nodes(tree).find(n=>n.props['aria-label']==='Budget needed for ready').props.onChange({target:{checked:true}});tree=panel.render(props);
 await byText(tree,'Save qualification criteria').props.onClick();await flush();tree=panel.render(props);
 const save=sent.find(c=>c.body.action==='saveCriteria');
 check(save&&save.body.criteria.dimensions.budget.enabled&&save.body.criteria.dimensions.budget.needed_for_ready,'LEAD-02: the customer’s choice is saved to the server');
 check(words(tree).includes('Qualification criteria saved.'),'LEAD-02: a confirmed save is shown');
}
{
 const sent=[];let packs=[{id:'general',version:'1.0',key:'general-1.0',label:'General',status:'approved',summary:'Baseline',approvalRequired:false,approved:true,active:true,refuses:[{label:'Card details'}]},
  {id:'legal-sra',version:'0.1',key:'legal-sra-0.1',label:'Legal services, SRA (DRAFT template)',status:'draft',summary:'Draft',approvalRequired:true,approved:false,active:false,refuses:[{label:'Legal advice'}]}];
 const invoke=async(name,body)=>{sent.push(body);if(body.action==='exportAudit')return {data:{record:{conversation:{id:'c1'},timeline:[1,2],events:[1]}}};return {data:{packs,activePack:{id:'general',version:'1.0'},approval:null}};};
 const panel=mount('src/components/admin/CompliancePanel.jsx','CompliancePanel',{Button:'Button',base44:{functions:{invoke}},Blob:class{},URL:{createObjectURL:()=>'blob:x',revokeObjectURL(){}},document:{createElement:()=>({click(){}})},JSON});
 const props={workspace:{id:'w1'}};panel.render(props);await flush();let tree=panel.render(props);
 const draft=nodes(tree).find(n=>n.type==='li'&&n.props['data-pack']==='legal-sra');
 check(draft&&words(draft).includes('needs the customer’s compliance approver')&&byText(draft,'Switch on').props.disabled===true,'REG-01: a draft legal pack cannot be switched on until the approver is recorded');
 nodes(tree).find(n=>n.props['aria-label']==='Conversation ID').props.onChange({target:{value:'c1'}});tree=panel.render(props);
 nodes(tree).find(n=>n.props['aria-label']==='Complaint reference').props.onChange({target:{value:'Complaint 12'}});tree=panel.render(props);
 await byText(tree,'Export audit record').props.onClick();await flush();tree=panel.render(props);
 check(sent.some(b=>b.action==='exportAudit'&&b.conversationId==='c1'&&b.reason==='Complaint 12'),'REG-06: the audit export sends the conversation and the complaint reference');
 check(words(tree).includes('Audit record exported: 2 messages and 1 recorded decisions.'),'REG-06: the export result is confirmed');
}
{
 const panel=mount('src/components/ResponsivenessPanel.jsx','LatencyBudgets',{});
 const tree=panel.render({budgets:{minimum:20,rows:[{key:'voice_grounded',label:'Voice: grounded answer, first substantive audio',detail:'d',budget_ms:3000,samples:25,p95_ms:3600,misses:25,status:'missed',breakdown:{network_p95_ms:700,server_p95_ms:2900}},{key:'text_simple',label:'Typed: simple answer on screen',detail:'d',budget_ms:1500,samples:0,p95_ms:null,misses:0,status:'not_enough_data',breakdown:{}}],missed:[{key:'voice_grounded',label:'Voice: grounded answer, first substantive audio',p95_ms:3600,budget_ms:3000,misses:25,samples:25}]}});
 check(nodes(tree).some(n=>n.props['data-status']==='missed')&&words(tree).includes('Not enough data'),'TECH-03: each budget shows its p95 or that there is not enough data');
 check(words(tree).includes('25 of 25'),'TECH-03: misses are counted against the samples');
 check(words(tree).includes('Budgets missed in this period'),'TECH-03: missed budgets are listed');
}
// 11. v0.7 Detent Actions page (customer console, Settings) and its staff view.
{
 let calls=[];
 const action={id:'a1',name:'Order status',kind:'https',enabled:false,confirm_required:true,has_secret:true,when_to_use:'When a visitor asks where their order is',
  inputs:[{key:'order_number',label:'Order number',type:'text',required:true,personal:false,options:[]}],config:{method:'POST',url:'https://shop.example.invalid/orders/{{order_number}}',auth_type:'bearer',headers:[],response_mapping:[]},
  say_success:'Your order is {{status}}.',say_failure:'Sorry.',say_waiting:'Let me check.',last_run_at:'2026-12-07T10:15:00Z',last_status:'succeeded'};
 const invoke=async(name,body)=>{calls.push({name,body});
  if(body.action==='list')return {data:{actions:[action],servers:[],limit:3,count:1,staff:false,builtins:[{key:'create_lead',label:'Create a lead'}],runs:[{id:'r1',action_name:'Order status',status:'failed',error:'The endpoint did not answer in time.',test:false,args:{email:'[personal data]'},started_at:'2026-12-07T10:15:00Z'}]}};
  if(body.action==='staff_overview')return {data:{policy:{max_actions:3,per_visitor_per_hour:5,per_workspace_per_hour:100},actions:[{id:'a1',name:'Order status',enabled:false,runs:4,failed:1,failure_rate:25,last_run_at:'2026-12-07T10:15:00Z'}],runs:[]}};
  if(body.action==='test')return {data:{result:{status:'succeeded',say:'Your order is Shipped.',data:{status:'Shipped'},missing:[],errors:[],problem:'',duration_ms:120,
   request:{method:'POST',url:'https://shop.example.invalid/orders/A1',headers:{authorization:'Bearer ••••••••'},body:'{"order":"A1"}'},response:{status:200,body:'{"status":"Shipped"}'}}}};
  return {data:{ok:true}};};
 const globals={...components,Plus:'Plus',base44:{functions:{invoke}}};
 const panel=mount('src/components/DetentActionsPanel.jsx','DetentActionsPanel',globals);
 const props={workspace:{id:'w1'}};
 panel.render(props);await flush();await flush();let tree=panel.render(props);
 check(calls[0].name==='manageDetentActions'&&calls[0].body.action==='list','the Detent Actions page reads its actions from manageDetentActions');
 check(words(tree).includes('Using 1 of 3 Detent Actions on your plan.'),'the plan limit is shown to the customer');
 check(words(tree).includes('Order status')&&words(tree).includes('Confirmation needed')&&words(tree).includes('07/12/2026'),'each action shows its name, confirmation rule and last run date as DD/MM/YYYY');
 check(words(tree).includes('[personal data]')&&!calls.some(c=>c.body.action==='staff_overview')&&!words(tree).includes('Staff: plan limit'),'runs show redacted personal data; customers never get the staff view');
 check(!/smart actions/i.test(words(tree)),'the feature is called Detent Actions, never Smart Actions');
 byText(tree,'Edit').props.onClick();tree=panel.render(props);
 const secret=nodes(tree).find(n=>n.type==='Input'&&n.props.type==='password');
 check(secret&&secret.props.value===''&&nodes(tree).some(n=>/never shown again/.test(String(n.props?.hint||''))),'a saved secret is never filled in or shown; the field only replaces it');
 byText(tree,'Save').props.onClick();await flush();await flush();
 const saved=calls.find(c=>c.body.action==='save');
 check(saved&&saved.body.id==='a1'&&!('secret' in saved.body)&&Array.isArray(saved.body.detentAction.inputs[0].options),'saving without typing a secret keeps the saved one and sends no secret');
 tree=panel.render(props);
 byText(tree,'Test').props.onClick();tree=panel.render(props);
 nodes(tree).find(n=>n.type==='Input'&&!n.props['aria-label']&&n.props.type!=='password').props.onChange({target:{value:'A1'}});tree=panel.render(props);
 byText(tree,'Run test').props.onClick();await flush();await flush();tree=panel.render(props);
 const sent=calls.find(c=>c.body.action==='test');
 check(sent&&sent.body.inputs.order_number==='A1','the test panel runs the action with the sample details');
 check(words(tree).includes('Bearer ••••••••')&&words(tree).includes('Your order is Shipped.')&&words(tree).includes('Status 200'),'the test panel shows the exact request with the secret masked, the response and what the assistant would say');
 calls=[];
 const staffPanel=mount('src/components/DetentActionsPanel.jsx','DetentActionsPanel',globals);
 staffPanel.render({...props,adminMode:true});await flush();await flush();tree=staffPanel.render({...props,adminMode:true});
 check(calls.some(c=>c.body.action==='staff_overview')&&words(tree).includes('25%')&&nodes(tree).some(n=>n.props?.['data-testid']==='staff-action-row'),'staff see each action with its runs and failure rate');
 byText(tree,'Save limit').props.onClick();await flush();
 check(calls.some(c=>c.body.action==='set_policy'&&c.body.max_actions===3),'staff can change the plan limit from the same page');
}
// v0.7 billing (spec v3.2 A1, A2, A3, B1): the customer dashboard tiles, allowance, overage and expected usage; the
// customer Charges page; the staff Plan and billing page and Command Centre Plans and prices. Synthetic data only.
{
 const fmt=await import('../src/lib/billingFormat.js');const {formatDate}=await import('../src/lib/format.js');
 const billingGlobals={...components,...fmt,Link:'Link'};
 const overview={month:'2026-12',timeZone:'Europe/London',today:'2026-12-10',currency:'GBP',plan:{tier_name:'Tier 1',currency:'GBP'},
  allowance:{minutes:{used:21.1,included:21,percent:100.2},replies:{used:209.3,included:210,percent:99.7}},
  overage:{minutes:0.1,replies:0,minutes_charge:0.09,replies_charge:0,total:0.09},cap:{amount:3,capped_conversations:42,absorbed_value:88.5},charges:{plan_fee:100,raw_replies:400,used_replies:209.3,raw_minutes:30,used_minutes:21.1},
  forecast:[{key:'yesterday',label:'Based on yesterday',enough:true,average_minutes:3,average_replies:25,projected_minutes:93,projected_replies:775,projected_overage_minutes:72,projected_overage_replies:565,projected_overage_charge:366.07},{key:'21',label:'Based on the last 21 days',enough:false}]};
 const expected=mount('src/components/billing/UsageAllowance.jsx','ExpectedUsage',billingGlobals);let tree=expected.render({overview});
 check(words(tree).includes('Not enough history yet')&&words(tree).includes('£466.07')&&words(tree).includes('£366.07'),'expected usage rows show the projected charge (plan fee plus overage) and say when history is short');
 check(/estimate[^.]*not a bill/.test(words(tree)),'the expected usage table says it is an estimate, not a bill');
 const overage=mount('src/components/billing/UsageAllowance.jsx','OverageCard',billingGlobals);
 check(words(overage.render({overview:{...overview,overage:{...overview.overage,total:0},cap:{amount:3,capped_conversations:0}}})).includes('No overage this month'),'no overage says so');
 tree=overage.render({overview});check(words(tree).includes('£0.09')&&words(tree).includes('Conversations capped at £3.00: 42')&&words(tree).includes('Allowance protected by the conversation cap: £88.50 (190.7 replies and 8.9 voice minutes)'),'overage card shows the charge and the conversation cap figures, in money, replies and minutes');
 const bar=mount('src/components/billing/UsageAllowance.jsx','AllowanceBar',billingGlobals);tree=bar.render({label:'Replies',unit:'replies',item:{used:209.3,included:210,percent:99.7},places:2});
 check(words(tree).includes('209.3 of 210 replies')&&nodes(tree).some(n=>n.props.role==='progressbar'&&n.props['aria-valuenow']===100),'allowance bars show fractional use after the cap and a progress bar');
 // Customer dashboard: new tiles; tokens, models and provider cost never shown. Staff keep the technical view.
 const summary={voiceConversations:10,textConversations:30,voiceMinutes:50,replies:300,leads:4,bookings:2,conversations:40,interactions:90,engagementRate:50,voiceCalls:12,totalTokens:999,inputTokens:1,outputTokens:1};
 const telemetry={period:{from:'2026-11-10',to:'2026-12-10',timeZone:'Europe/London',days:30},current:{summary,byDay:[],byWeek:[],quality:null,topics:[],stages:[],models:[{name:'synthetic-model',tokens:5,calls:1}],usageByChannel:null},changes:{},coverage:{retention:'Retention note.',engagement:'',tokens:'Token note.'},baseline:null,responsiveness:null};
 const dash=staff=>{const view=mount('src/components/TelemetryDashboard.jsx','TelemetryDashboard',{...components,lazy:()=>'TelemetryChart',Suspense:'Suspense',formatDate,Link:'Link',ResponsivenessPanel:'ResponsivenessPanel',DetentMemoryPanel:'DetentMemoryPanel',UsageAllowance:'UsageAllowance',
  base44:{functions:{invoke:async name=>name==='getAgentTelemetry'?{data:telemetry}:{data:{requests:[]}}}},URL,Blob,document:{}});return view;};
 for(const staff of [false,true]){const view=dash(staff);view.render({workspace:{id:'w'},staff});await flush();tree=view.render({workspace:{id:'w'},staff});const text=words(tree);
  check(['Voice conversations','Text conversations','Voice minutes','Replies','Leads','Confirmed bookings'].every(label=>text.includes(label))&&nodes(tree).some(n=>n.type==='UsageAllowance'),'dashboard tiles and the allowance section: '+(staff?'staff':'customer'));
  check(nodes(tree).some(n=>n.type==='summary'&&words(n)==='Engagement'),'Engagement sits in Dashboard details');
  if(staff)check(text.includes('Measured tokens')&&text.includes('Token usage and estimated cost'),'staff keep the technical view');
  else check(!/token|synthetic-model|Consumption|Estimated cost/i.test(text),'customers never see tokens, model names, consumption or provider cost');}
 // Customer Charges page: this month and earlier months, the cap figures, a mid-month plan change and alert settings.
 const month=(m,extra={})=>({month:m,currency:'GBP',current:false,has_plan:true,plan_fee:100,used_minutes:21.1,included_minutes:21,used_replies:209.3,included_replies:210,overage_charge:0.09,overage_minutes:0.1,overage_minutes_charge:0.09,overage_replies:0,overage_replies_charge:0,total:100.09,cap_amount:3,capped_conversations:42,absorbed_value:88.5,raw_replies:400,raw_minutes:30,notes:[],...extra});
 const calls=[];const charges=mount('src/components/billing/ChargesPage.jsx','ChargesPage',{...billingGlobals,base44:{functions:{invoke:async(name,body)=>{calls.push(body);return {data:{timeZone:'Europe/London',today:'2026-12-10',plan:{tier_name:'Tier 1',billing_cycle:'monthly',currency:'GBP',monthly_fee:100,discount_pct:0,included_voice_minutes:21,included_replies:210,overage_per_voice_minute:1.71,overage_per_reply:0.43,renewal_date:'2027-01-01'},months:[month('2026-12',{current:true})],alerts:{enabled:true,overage_spend_amount:0}}};}}}});
 charges.render({workspace:{id:'w'}});await flush();tree=charges.render({workspace:{id:'w'}});
 check(calls[0].action==='charges'&&words(tree).includes('not an invoice')&&words(tree).includes('The conversation cap protects your allowance: no single conversation uses more than £3.00 of it')&&!/Detent covers|never pay more/.test(words(tree))&&nodes(tree).some(n=>n.type?.name==='StatementTable')&&nodes(tree).some(n=>n.type?.name==='AlertSettings'),'Charges is a statement with the cap explained and alert settings');
 const statement=mount('src/components/billing/ChargesPage.jsx','StatementTable',billingGlobals);
 tree=statement.render({months:[month('2026-12',{current:true}),month('2026-11',{notes:['Plan changed to Tier 2 from 16/11/2026. The new plan applies from that date, with its fee and allowance shared by days.']})]});
 check(words(tree).includes('December 2026 (so far)')&&words(tree).includes('£100.09')&&words(tree).includes('Conversations capped at £3.00: 42')&&words(tree).includes('Allowance protected by the conversation cap: £88.50 (190.7 replies and 8.9 voice minutes)')&&!words(tree).includes('Value covered by Detent'),'statement months show totals and the cap figures, in money, replies and minutes');
 check(nodes(tree).some(n=>n.props.role==='note'&&words(n).includes('Plan changed to Tier 2 from 16/11/2026')),'a mid-month plan change is noted');
 const saved=[];const alerts=mount('src/components/billing/ChargesPage.jsx','AlertSettings',{...billingGlobals,base44:{functions:{invoke:async(name,body)=>{saved.push(body);return {data:{alerts:{enabled:true,overage_spend_amount:25}}};}}}});
 tree=alerts.render({workspace:{id:'w'},alerts:{enabled:true,overage_spend_amount:0},currency:'GBP'});check(words(tree).includes('80%, 95% and 100%'),'alerts at 80, 95 and 100% are explained');
 nodes(tree).find(n=>n.props['aria-label']==='Overage alert amount').props.onChange({target:{value:'25'}});tree=alerts.render({workspace:{id:'w'},alerts:{enabled:true,overage_spend_amount:0},currency:'GBP'});
 await byText(tree,'Save alerts').props.onClick();check(saved[0].action==='saveAlerts'&&saved[0].overage_spend_amount===25,'customers set an overage spend alert');
 // Staff Plan and billing: a save needs a reason for the audit trail; staff notes are shown to staff only.
 const staffCalls=[];const panel=mount('src/components/billing/PlanBillingPanel.jsx','PlanBillingPanel',{...billingGlobals,StatementTable:'StatementTable',
  base44:{functions:{invoke:async(name,body)=>{staffCalls.push(body);return body.action==='subscription'?{data:{subscription:null,tiers:[{key:'tier-1',name:'Tier 1',kind:'tier',currency:'GBP',monthly_fee:100}],statement:{months:[]},today:'2026-12-10',timeZone:'Europe/London'}}:{data:{subscription:{}}};}}}});
 panel.render({workspace:{id:'w'}});await flush();tree=panel.render({workspace:{id:'w'}});
 check(words(tree).includes('No plan assigned yet')&&words(tree).includes('charges are never converted'),'staff see the plan editor');
 await byText(tree,'Save plan').props.onClick();tree=panel.render({workspace:{id:'w'}});check(words(tree).includes('Give a reason for the audit trail.')&&!staffCalls.some(c=>c.action==='saveSubscription'),'a plan change needs a reason');
 // Command Centre > Plans and prices: the catalogue, the quoted add-on and the conversation cap.
 const plans=mount('src/pages/AdminPlans.jsx','AdminPlans',{...billingGlobals,base44:{functions:{invoke:async()=>({data:{tiers:[{id:'t1',key:'tier-1',name:'Tier 1',kind:'tier',currency:'GBP',monthly_fee:100,annual_upfront_fee:1140,included_voice_minutes:21,included_replies:210,overage_per_voice_minute:1.71,overage_per_reply:0.43},{id:'a1',key:'signature-voice',name:'Signature Voice',kind:'add_on',price_note:'Price quoted per customer'}],cap:{cap_amounts:{GBP:3,EUR:3.5,USD:4,AUD:6},resume_gap_minutes:30,from:'2026-12-07'}}})}}});
 plans.render({});await flush();tree=plans.render({});
 check(words(tree).includes('£1,140.00')&&words(tree).includes('Price quoted per customer')&&nodes(tree).some(n=>n.type?.name==='CapEditor'&&n.props.cap.cap_amounts.EUR===3.5),'Plans and prices lists the catalogue, the quoted add-on and the cap');
 const capCalls=[];const cap=mount('src/pages/AdminPlans.jsx','CapEditor',{...billingGlobals,base44:{functions:{invoke:async(name,body)=>{capCalls.push(body);return {data:{cap:{...body.cap,from:'2026-12-07'}}};}}}});
 const capProps={cap:{cap_amounts:{GBP:3,EUR:3.5,USD:4,AUD:6},resume_gap_minutes:30}};tree=cap.render(capProps);
 check(nodes(tree).find(n=>n.props['aria-label']==='Cap in AUD').props.value==='6'&&nodes(tree).find(n=>n.props['aria-label']==='Resume gap in minutes').props.value==='30','cap amounts per currency and the resume gap are editable');
 nodes(tree).find(n=>n.props['aria-label']==='Reason').props.onChange({target:{value:'Review'}});tree=cap.render(capProps);await byText(tree,'Save cap').props.onClick();tree=cap.render(capProps);
 check(capCalls[0].action==='saveCap'&&capCalls[0].cap.cap_amounts.GBP===3&&words(tree).includes('applies from 07/12/2026'),'saving the cap sends every currency and says when it applies');
}
// v0.7 handoff stream: Live conversations, Team calendars, Pipeline and Content pages.
{
 let calls=[],inbox={member:true,me:'amy@example.invalid',settings:{enabled:true,sound:false},roster:[{email:'amy@example.invalid',name:'Amy',status:'away',available:false}],
  waiting:[{id:'h1',status:'waiting',channel:'text',requestedAt:'2026-12-07T10:00:00.000Z'}],live:[],recent:[]};
 const invoke=async(name,body)=>{calls.push({name,...body});if(body.action==='inbox')return {data:inbox};if(body.action==='detail')return {data:{handover:{id:'h1',status:'live',acceptedBy:'amy@example.invalid',personName:'Amy'},page:'https://example.invalid/pricing',lead:{name:'Sam'},transcript:[{id:'m1',role:'visitor',content:'Can I speak to someone?',created_date:'2026-12-07T10:00:00.000Z'}]}};return {data:{ok:true}};};
 const view=mount('src/components/handoff/LiveConversations.jsx','LiveConversations',{...components,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'}};
 view.render(props);await flush();let tree=view.render(props);
 check(words(tree).includes('Waiting (1)')&&byText(tree,'Accept'),'a waiting visitor is listed with an Accept button');
 check(byText(tree,'Available')&&byText(tree,'Away'),'team members get an Available and Away toggle');
 byText(tree,'Available').props.onClick();await flush();
 check(calls.some(c=>c.action==='availability'&&c.status==='available'&&c.workspaceId==='w1'),'Available is saved for this workspace');
 byText(view.render(props),'Accept').props.onClick();await flush();await flush();view.render(props);await flush();tree=view.render(props);
 check(calls.some(c=>c.action==='accept'&&c.handoverId==='h1'),'Accept takes the conversation');
 check(words(tree).includes('Can I speak to someone?')&&byText(tree,'Hand back to assistant')&&nodes(tree).some(n=>n.type==='form'),'the person who accepted sees the transcript, a reply box and Hand back');
 check(words(tree).includes('https://example.invalid/pricing')&&words(tree).includes('Sam'),'the page and lead details are shown with the transcript');
 inbox={...inbox,member:false};const staff=mount('src/components/handoff/LiveConversations.jsx','LiveConversations',{...components,base44:{functions:{invoke}}});
 staff.render(props);await flush();tree=staff.render(props);
 check(words(tree).includes('Staff view')&&!byText(tree,'Accept')&&!byText(tree,'Available'),'Detent staff see live conversations read only');
 check(!JSON.stringify(tree).includes('hooks.slack.com'),'no webhook URL is rendered');
}
{
 let calls=[];const state={people:[{id:'p1',name:'Amy',active:true,services:['Audit'],hours:['1:09:00-17:00'],calendar:'own',calendar_connected:true}],routing:{enabled:false,rules:[],fallback:'round_robin'}};
 const invoke=async(name,body)=>{calls.push({name,...body});if(body.action==='saveRouting')return {data:{...state,routing:body.routing}};return {data:state};};
 const view=mount('src/components/handoff/TeamCalendars.jsx','TeamCalendars',{...components,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'}};view.render(props);await flush();let tree=view.render(props);
 check(words(tree).includes('Amy')&&words(tree).includes('Mon 09:00-17:00')&&words(tree).includes('Own calendar connected'),'people are listed with their hours, services and calendar');
 byText(tree,'Add rule').props.onClick();tree=view.render(props);
 check(nodes(tree).some(n=>n.props['aria-label']==='Service'),'a routing rule can be added');
 byText(tree,'Save routing').props.onClick();await flush();
 check(calls.some(c=>c.name==='manageTeamCalendars'&&c.action==='saveRouting'&&c.routing.rules.length===1),'routing is saved through manageTeamCalendars');
}
{
 let calls=[];const steps=[['opened','Opened the assistant',100,null],['conversations','Conversations',40,40],['qualified','Qualified leads',10,25],['booked','Meetings booked',5,50],['held','Meetings held',4,80],['won','Won',1,25]].map(([key,label,count,conversion])=>({key,label,count,conversion}));
 const result={total:{steps,no_show:1,pipeline_value:2000,won_value:500,overall:1},groups:[],currency:'GBP',averageDealValue:400,computedAt:'2026-12-07T09:00:00.000Z',meetings:[{id:'c1',name:'Sam',start:'2026-12-01T10:00:00.000Z',person:'Amy',meeting_outcome:'',pipeline_outcome:'',deal_value:0}]};
 const invoke=async(name,body)=>{calls.push({name,...body});return {data:body.action==='report'?result:{saved:true}};};
 const view=mount('src/components/handoff/PipelineSection.jsx','PipelineSection',{...components,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'}};view.render(props);await flush();let tree=view.render(props);
 check(['Opened the assistant','Conversations','Qualified leads','Meetings booked','Meetings held','Won'].every(t=>words(tree).includes(t)),'the funnel shows every step');
 check(words(tree).includes('40.0% of previous step')&&words(tree).includes('£2,000.00')&&words(tree).includes('01/12/2026'),'conversion rates, money and dates use the UK formats');
 nodes(tree).find(n=>n.props['aria-label']==='Meeting outcome for Sam').props.onChange({target:{value:'held'}});await flush();
 check(calls.some(c=>c.action==='outcome'&&c.id==='c1'&&c.meetingOutcome==='held'),'a meeting can be marked held');
 nodes(tree).find(n=>n.type==='select'&&words(n).includes('By month')).props.onChange({target:{value:'month'}});view.render(props);await flush();
 check(calls.some(c=>c.action==='report'&&c.period==='month'),'the report can be viewed by month');
 check(byText(tree,'Download CSV'),'the report can be downloaded as CSV');
}
{
 let calls=[],items=[{id:'i1',title:'Price guide',description:'',url:'https://example.invalid/prices',file_name:'',tags:['pricing'],active:true}];
 const invoke=async(name,body)=>{calls.push({name,...body});if(body.action==='sends')return {data:{sends:[]}};return {data:{items}};};
 const view=mount('src/components/handoff/ContentLibrary.jsx','ContentLibrary',{...components,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'}};view.render(props);await flush();let tree=view.render(props);
 check(words(tree).includes('Price guide')&&words(tree).includes('pricing'),'approved content is listed with its tags');
 check(words(tree).includes('always asks first')&&words(tree).includes('never treats a send as marketing permission'),'the page says consent is asked and no marketing permission is implied');
 byText(tree,'Add content').props.onClick();tree=view.render(props);
 const form=nodes(tree).find(n=>n.type==='form');check(form,'a content item can be added');
 await form.props.onSubmit({preventDefault(){}});
 check(calls.some(c=>c.name==='manageContent'&&c.action==='save'),'content is saved through manageContent');
}
// v0.7 commerce: Settings > Shop and payments, and the staff Orders page. Credentials are never shown back (only
// whether set and their last four characters); purchases cannot be switched on until the settings can take an order;
// switching purchases off keeps the assistant answering.
{
 const settings={purchases_enabled:false,store_provider:'test',payment_mode:'stripe_checkout',reservation_minutes:15,payment_timeout_minutes:30,upsell_enabled:true,terms_url:'',returns_url:'',shopify_shop_domain:null,stripe_publishable_key:null,stripe_live_mode:null,
  stripe_secret_set:false,stripe_secret_hint:'',stripe_webhook_secret_set:false,stripe_webhook_secret_hint:'',shopify_token_set:false,shopify_token_hint:'',shopify_webhook_secret_set:false,shopify_webhook_secret_hint:'',test_webhook_secret_set:true,test_webhook_secret_hint:'••••abcd'};
 const view=(patch={},ready={ready:false,problems:['Connect Stripe.','Add the Stripe webhook signing secret.']})=>({settings:{...settings,...patch},readiness:ready,manifests:{},paymentModes:[{id:'stripe_checkout',label:'Stripe hosted Checkout (retailer’s Stripe account)'},{id:'test_payment',label:'Test payments (no money moves)'}],limits:{reservation_minutes:[5,120,15],payment_timeout_minutes:[5,120,30]},webhooks:{stripe:'https://engage.example/api/commerce/webhooks/stripe/w1',shopify:'https://engage.example/api/commerce/webhooks/shopify/w1'},staff:false});
 let current=view(),calls=[];
 const invoke=async(name,body)=>{calls.push(body);if(body.action==='get')return {data:current};if(body.action==='orders')return {data:{orders:[{id:'o1',created_date:'2026-12-07T12:00:00Z',order_number:'',pending_number:'D1001',state:'paid',state_label:'Paid',total:'£28.95'}]}};
  if(body.action==='connectStripe'){current=view({stripe_secret_set:true,stripe_secret_hint:'••••7890',stripe_webhook_secret_set:true},{ready:true,problems:[]});return {data:current};}
  if(body.action==='save'){current=view({...current.settings,...body.settings},current.readiness);return {data:current};}throw new Error('unexpected '+body.action);};
 const page=mount('src/components/commerce/ShopPaymentsSettings.jsx','ShopPaymentsSettings',{...components,base44:{functions:{invoke}}});
 const props={workspace:{id:'w1'}};
 let tree=page.render(props);await flush();await flush();tree=page.render(props);
 check(words(tree).includes('Purchases are off')&&words(tree).includes('Connect Stripe.'),'Shop and payments shows why purchases cannot be switched on yet');
 check(byText(tree,'Switch purchases on').props.disabled===true,'purchases cannot be switched on until the settings can take an order');
 check(words(tree).includes('still answers questions about products, stock and orders'),'the page says switching purchases off keeps the assistant answering');
 check(words(tree).includes('https://engage.example/api/commerce/webhooks/stripe/w1'),'the Stripe webhook address to add is shown');
 check(words(tree).includes('D1001')&&words(tree).includes('waiting for the store')&&!words(tree).includes('#1001'),'a paid order shows its pending number until the store confirms');
 const secretInput=nodes(tree).find(n=>n.type==='input'&&String(n.props.placeholder||'').startsWith('rk_live_'));
 check(secretInput.props.type==='password'&&secretInput.props.autoComplete==='off','the Stripe key field hides what is typed');
 secretInput.props.onChange({target:{value:'sk_test_1234567890'}});tree=page.render(props);
 const form=nodes(tree).find(n=>n.type==='form'&&words(n).includes('Check and connect Stripe'));
 await form.props.onSubmit({preventDefault(){}});await flush();tree=page.render(props);
 check(calls.some(c=>c.action==='connectStripe'&&c.secretKey==='sk_test_1234567890'),'the key is sent once to be checked and stored');
 check(words(tree).includes('Stripe connected.')&&words(tree).includes('••••7890')&&!words(tree).includes('sk_test_1234567890'),'only the last four characters are shown back');
 check(nodes(tree).filter(n=>n.type==='input'&&n.props.type==='password').every(n=>n.props.value===''),'the key fields are cleared after connecting');
 check(byText(tree,'Switch purchases on').props.disabled===false,'once ready, purchases can be switched on');
 await byText(tree,'Switch purchases on').props.onClick();await flush();tree=page.render(props);
 check(calls.at(-1).action==='save'&&calls.at(-1).settings.purchases_enabled===true&&words(tree).includes('Purchases are on'),'switching purchases on is saved on its own');
 const off=mount('src/components/commerce/ShopPaymentsSettings.jsx','ShopPaymentsSettings',{...components,base44:{functions:{invoke:async()=>{throw Object.assign(new Error('off'),{response:{data:{error:'off',featureOff:true}}});}}}});
 let offTree=off.render(props);await flush();await flush();offTree=off.render(props);
 check(words(offTree).includes('not switched on for this workspace'),'without the feature flag the page says so and offers nothing to change');
 // e2e-portal: the server now answers the first read with 200 {featureOff:true} (no failed request in the console).
 const offCalls=[];const off200=mount('src/components/commerce/ShopPaymentsSettings.jsx','ShopPaymentsSettings',{...components,base44:{functions:{invoke:async(_name,body)=>{offCalls.push(body.action);return {data:{error:'off',featureOff:true}};}}}});
 let off200Tree=off200.render(props);await flush();await flush();off200Tree=off200.render(props);
 check(words(off200Tree).includes('not switched on for this workspace')&&offCalls.join()==='get','a 200 feature-off answer shows the same page and asks for nothing more');
 const staffInvoke=async(name,body)=>{calls.push(body);if(body.action==='orders')return {data:{orders:[{id:'o1',created_date:'2026-12-07T12:00:00Z',order_number:'#1001',pending_number:'D1001',state:'complete',state_label:'Complete',total:'£28.95',payment_mode:'stripe_checkout',cancel_reason:'',store_status:'confirmed'}]}};
  if(body.action==='exceptions')return {data:{exceptions:[{id:'x1',kind:'paid_not_confirmed',order_id:'o2',provider_ref:'pi_1',store_ref:'',detail:'Paid, but the store has not confirmed the order.',amount:'£12.50',status:'open',detected_at:'2026-12-07T12:00:00Z'}]}};
  if(body.action==='order')return {data:{order:{id:'o1',order_number:'#1001',pending_number:'D1001',store_order_id:'s1',transaction_id:'pi_1',payment_sessions:[{id:'cs_1',attempt:1,status:'paid'}]},events:[{at:'2026-12-07T12:00:00Z',from:'',to:'draft',event:'consent_given',source:'visitor',detail:'{}'}],trailIntact:true}};
  if(body.action==='resolveException')return {data:{exception:{id:'x1',status:'resolved'}}};throw new Error('unexpected '+body.action);};
 const staff=mount('src/components/commerce/CommerceOrdersPanel.jsx','CommerceOrdersPanel',{...components,base44:{functions:{invoke:staffInvoke}}});
 let staffTree=staff.render(props);await flush();await flush();await flush();staffTree=staff.render(props);
 check(words(staffTree).includes('Paid, store has not confirmed, £12.50')&&words(staffTree).includes('#1001'),'staff see orders and reconciliation exceptions');
 check(byText(staffTree,'Mark resolved').props.disabled===true,'an exception cannot be resolved without saying what was done');
 await byText(staffTree,'Trail').props.onClick();staffTree=staff.render(props);
 check(words(staffTree).includes('Audit trail intact.')&&words(staffTree).includes('start to draft (consent given), by visitor'),'staff can read an order’s audit trail');
 // e2e-staff: with commerce off the staff Orders page says so plainly, makes one call and shows no error.
 const offOrderCalls=[];const offOrders=mount('src/components/commerce/CommerceOrdersPanel.jsx','CommerceOrdersPanel',{...components,base44:{functions:{invoke:async(name,body)=>{offOrderCalls.push(body.action);throw Object.assign(new Error('off'),{response:{data:{error:'Shop and payments is not switched on for this workspace.',featureOff:true}}});}}}});
 let offOrdersTree=offOrders.render(props);await flush();await flush();offOrdersTree=offOrders.render(props);
 check(words(offOrdersTree).includes('not switched on for this customer, so there are no orders')&&!nodes(offOrdersTree).some(n=>n.props?.role==='alert')&&offOrderCalls.length===1,'with commerce off, staff Orders shows a plain notice, not an error');
 // Delivery estimates (2026-12-09): dispatch days (Monday to Friday by default), the cut-off, processing days, transit
 // days for each delivery option the store offers and close-downs are saved together; the staff order list and an
 // order's trail show the estimate stored on the order.
 const saved=[];const deliveryData={settings:{store_provider:'test',delivery:{dispatch_days:[1,2,3,4,5],cutoff:'14:00',processing_days:0,options:[{title:'Express delivery',min_days:1,max_days:1}],closures:[]}},
  delivery:{option_names:['Standard delivery','Express delivery'],limits:{processing_days:[0,30],transit_days:[0,30]},time_zone:'Europe/London',bank_holidays:'England and Wales, 2026 to 2028'}};
 const estimates=mount('src/components/commerce/ShopPaymentsSettings.jsx','DeliveryEstimates',{...components});
 const dprops={data:deliveryData,busy:false,onSave:value=>saved.push(value)};
 let dTree=estimates.render(dprops);dTree=estimates.render(dprops);
 const boxes=nodes(dTree).filter(n=>n.type==='input'&&n.props.type==='checkbox');
 check(boxes.length===7&&boxes.slice(0,5).every(b=>b.props.checked)&&!boxes[5].props.checked&&!boxes[6].props.checked,'dispatch days are Monday to Sunday tick boxes, Monday to Friday ticked');
 check(nodes(dTree).find(n=>n.type==='input'&&n.props.type==='time').props.value==='14:00'&&words(dTree).includes('England and Wales, 2026 to 2028')&&words(dTree).includes('never guesses'),'the cut-off, the bank holidays used and the no-guessing rule are shown');
 const field=label=>nodes(dTree).find(n=>n.type==='input'&&n.props['aria-label']===label);
 check(words(dTree).includes('Express delivery')&&words(dTree).includes('Standard delivery')&&field('Minimum transit days for Express delivery').props.value===1&&field('Minimum transit days for Standard delivery').props.value==='','every delivery option the store offers is listed, set or not');
 boxes[5].props.onChange();dTree=estimates.render(dprops);
 field('Minimum transit days for Standard delivery').props.onChange({target:{value:'2'}});field('Maximum transit days for Standard delivery').props.onChange({target:{value:'4'}});
 byText(dTree,'Add close-down').props.onClick();dTree=estimates.render(dprops);
 field('Close-down from').props.onChange({target:{value:'2026-12-24'}});dTree=estimates.render(dprops);
 byText(dTree,'Save delivery estimates').props.onClick();
 check(JSON.stringify(saved.at(-1))===JSON.stringify({dispatch_days:[1,2,3,4,5,6],cutoff:'14:00',processing_days:0,options:[{title:'Express delivery',min_days:1,max_days:1},{title:'Standard delivery',min_days:2,max_days:4}],closures:[{from:'2026-12-24',to:'2026-12-24'}]}),'delivery estimate rules are saved together, with a single close-down day');
 const estimateOrders=mount('src/components/commerce/CommerceOrdersPanel.jsx','CommerceOrdersPanel',{...components,base44:{functions:{invoke:async(name,body)=>{if(body.action==='orders')return {data:{orders:[{id:'o1',created_date:'2026-12-07T12:00:00Z',order_number:'#1001',pending_number:'D1001',state:'complete',state_label:'Complete',total:'£32.95',payment_mode:'test_payment',cancel_reason:'',store_status:'confirmed',delivery_option:'Express delivery',delivery_estimate:{earliest:'2026-12-08',latest:'2026-12-08',window:'Tue 8 Dec',text:'Estimated delivery: Tue 8 Dec'}}]}};
  if(body.action==='exceptions')return {data:{exceptions:[]}};if(body.action==='order')return {data:{order:{id:'o1',order_number:'#1001',delivery_option:'Express delivery',delivery_estimate:{earliest:'2026-12-08',latest:'2026-12-08',window:'Tue 8 Dec',text:'Estimated delivery: Tue 8 Dec'},payment_sessions:[]},events:[],trailIntact:true}};throw new Error('unexpected '+body.action);}}}});
 let eTree=estimateOrders.render(props);await flush();await flush();await flush();eTree=estimateOrders.render(props);
 check(words(eTree).includes('Estimated delivery')&&words(eTree).includes('Tue 8 Dec'),'the staff order list shows each order’s estimated delivery');
 await byText(eTree,'Trail').props.onClick();eTree=estimateOrders.render(props);
 check(words(eTree).includes('Delivery: Express delivery. Estimated delivery: Tue 8 Dec (worked out from the delivery estimate settings when the order was paid).'),'an order’s trail shows the stored estimate and where it came from');
}
// v0.7 knowledge stream: Add instant reply, Import replies (CSV preview before saving) and the Knowledge page's Find
// suggestions panel (questions knowledge does not answer yet, from conversations and uploads).
{
 const calls=[];
 const call=async(action,body)=>{calls.push({action,body});if(action==='add'&&body.question==='Is delivery free?'){const e=new Error('400');e.response={data:{error:'This reply says "free of charge", which is not in your approved knowledge.'}};throw e;}return {ok:true,message:'Your instant reply is live.',items:[]};};
 let saved=null,cancelled=0;
 const form=mount('src/components/InstantReplyTools.jsx','InstantReplyForm',{...components});
 const props={call,onSaved:d=>{saved=d;},onCancel:()=>cancelled++};
 let tree=form.render(props);
 check(byText(tree,'Save reply').props.disabled===true,'Save reply waits for a question and an answer');
 nodes(tree).find(n=>n.props['aria-label']==='Question').props.onChange({target:{value:'Do you do alterations?'}});
 nodes(tree).find(n=>n.props['aria-label']==='Answer').props.onChange({target:{value:'Yes, in our own workroom.'}});
 nodes(tree).find(n=>n.props['aria-label']==='Other ways visitors ask this').props.onChange({target:{value:'Can you alter my dress?\n\n'}});
 tree=form.render(props);
 await byText(tree,'Save reply').props.onClick();
 check(calls[0].action==='add'&&calls[0].body.question==='Do you do alterations?'&&calls[0].body.answer==='Yes, in our own workroom.'&&JSON.stringify(calls[0].body.aliases)==='["Can you alter my dress?"]','Add instant reply sends the question, answer and other wordings');
 check(saved?.message==='Your instant reply is live.','the page is told once the server has saved it');
 nodes(tree).find(n=>n.props['aria-label']==='Question').props.onChange({target:{value:'Is delivery free?'}});tree=form.render(props);
 await byText(tree,'Save reply').props.onClick();tree=form.render(props);
 check(words(tree).includes('not in your approved knowledge'),'the evidence rule message from the server is shown');
 byText(tree,'Cancel').props.onClick();check(cancelled===1,'Cancel closes the form');

 // Import: the file goes to the server, the job is polled, and the preview is shown before anything is saved.
 const icalls=[];let status={id:'imp',status:'processing'};const intervals=[];
 const preview={file_name:'replies.csv',counts:{rows:3,new:1,update:1,merged:1,unchanged:0,needs_knowledge:0,invalid:0,over_limit:0},rows:[
  {line:2,question:'Do you do alterations?',answer:'Yes.',aliases:['Can you alter my dress?'],status:'new',message:''},
  {line:3,question:'How long is a fitting?',answer:'About an hour.',aliases:[],status:'update',message:'Replaces your current reply to this question.'},
  {line:4,question:'Do you do alterations?',answer:'Yes.',aliases:[],status:'merged',message:'Same question as row 2.'}]};
 const icall=async(action,body)=>{icalls.push({action,body});if(action==='import')return {job:{id:'imp',status:'queued'}};if(action==='import_status')return {job:status};if(action==='import_save')return {ok:true,saved:1,message:'1 instant reply saved.'};throw new Error('unexpected');};
 let done=null;
 const imp=mount('src/components/InstantReplyTools.jsx','InstantReplyImport',{...components,btoa:v=>Buffer.from(v,'binary').toString('base64'),setInterval:(fn)=>{intervals.push(fn);return intervals.length;},clearInterval(){}});
 const iprops={call:icall,onSaved:d=>{done=d;},onCancel(){}};
 tree=imp.render(iprops);
 const input=nodes(tree).find(n=>n.type==='input'&&n.props.type==='file');
 check(input.props.accept.includes('.csv'),'only CSV files are offered');
 await input.props.onChange({target:{files:[{name:'replies.xlsx',size:10,arrayBuffer:async()=>new ArrayBuffer(1)}],value:''}});tree=imp.render(iprops);
 check(words(tree).includes('Choose a CSV file')&&!icalls.length,'a file that is not CSV is refused before upload');
 await input.props.onChange({target:{files:[{name:'replies.csv',size:20,arrayBuffer:async()=>new TextEncoder().encode('Question,Answer\nA?,B.').buffer}],value:''}});await flush();tree=imp.render(iprops);
 check(icalls[0].action==='import'&&Buffer.from(icalls[0].body.contentBase64,'base64').toString()==='Question,Answer\nA?,B.'&&icalls[0].body.requestId,'the CSV is sent once, with a request id');
 check(words(tree).includes('Reading and checking your file'),'progress is shown while the background job reads the file');
 check(!byText(tree,'Save 1 reply')&&!byText(tree,'Save 2 replies'),'there is nothing to save until the preview is ready');
 status={id:'imp',status:'completed',result:preview};
 await intervals.at(-1)();await flush();tree=imp.render(iprops);
 const list=nodes(tree).find(n=>n.props['aria-label']==='Import preview');
 check(words(list).includes('Duplicate merged')&&words(list).includes('Updates your reply')&&words(list).includes('Also asked as: Can you alter my dress?'),'the preview shows each row with what saving it would do');
 check(words(tree).includes('1 new, 1 updating a reply you have, 1 duplicates merged'),'a summary counts the rows');
 nodes(tree).find(n=>n.props['aria-label']==='Save row 3').props.onChange();tree=imp.render(iprops);
 await byText(tree,'Save 1 reply').props.onClick();
 check(icalls.at(-1).action==='import_save'&&JSON.stringify(icalls.at(-1).body.skipLines)==='[3]'&&done?.saved===1,'Save applies the preview, leaving out rows the business unticked');

 // Find suggestions on Knowledge: the drawer lists questions knowledge does not answer, with nothing to accept.
 const kcalls=[];
 const kcall=async(action,body)=>{kcalls.push({action,body});return {items:[{id:'p1',type:'quick_reply',status:'needs_answer',title:'Do you sell shoes?',distinct_count:2,imported_count:2,sample_count:2,unanswered_count:0,missing_facts:[{question:'Do you sell shoes?',reason:'Your approved knowledge does not answer this yet.'}],aliases:[],excerpts:[],knowledge_refs:[],revision:1}],counts:{total:1,needs_answer:1},page:1,pages:1,matching:1};};
 const kd=mount('src/components/SuggestionsDrawer.jsx','SuggestionsDrawer',{...components,Search:'Search',X:'X',Sparkles:'Sparkles',Pencil:'Pencil',formatDate:v=>String(v)});
 const kprops={kind:'knowledge',open:true,call:kcall,listAction:'proposals',onClose(){}};
 kd.render(kprops);await flush();tree=kd.render(kprops);
 check(kcalls[0].action==='proposals'&&kcalls[0].body.status==='needs_answer','Find suggestions lists the questions that need an answer');
 check(words(tree).includes('Knowledge suggestions')&&words(tree).includes('uploaded transcripts and spreadsheets')&&words(tree).includes('(2 uploaded)'),'the panel says where the questions came from, including uploads');
 check(byText(tree,'Supply answer')&&!byText(tree,'Add selected')&&nodes(tree).find(n=>n.props['aria-label']==='Select Do you sell shoes?').props.disabled===true,'knowledge suggestions are answered with Supply answer; there is nothing to accept');
}
// 12. v0.7 uploads: the page never says ready, added or in use before the server does, one request serves every panel
// on a page, polling backs off and stops when nothing is active, and a stopped job can be removed.
{
 const base={type:'knowledge_upload',can_cancel:false,can_retry:false,can_remove:false,progress:{done:0,total:2,percent:0},files:[{index:0,name:'Menu.csv',size:5,stage:'queued',error:'',sources:[],refused:[],skipped:[],chunks_done:0,chunks_total:0}]};
 let server=[{...base,id:'k1',status:'queued',state:'queued',can_cancel:true}],calls=[];
 const functions={invoke:async(name,body)=>{calls.push(body);if(body.action==='list')return {data:{jobs:server,poll_after_ms:server.some(j=>['queued','processing'].includes(j.status))?2000:null}};
  if(body.action==='remove'){server=[];return {data:{job:{id:body.jobId,dismissed:true,status:'failed'}}};}throw new Error('unexpected');}};
 const globals={...components,...jobsLib,base44:{functions}};
 const first=mount('src/components/knowledge/UploadJobs.jsx','UploadJobs',globals),second=mount('src/components/knowledge/UploadJobs.jsx','UploadJobs',globals);
 const props={workspace:{id:'w-up'}},journeys={workspace:{id:'w-up'},types:['journey_import']};
 first.render(props);second.render(journeys);await flush();
 check(calls.filter(c=>c.action==='list').length===1&&calls[0].recent===true,'two panels on one page make one request for all of the workspace’s jobs');
 const show=async(jobs,p=props,panel=first)=>{server=jobs;await panel.render({...p,refreshKey:Math.random()});await flush();return panel.render(p);};
 const forbidden=tree=>['In use','Added','Saved','Ready'].filter(word=>words(tree).includes(word));
 let tree=await show(server);
 check(words(tree).includes('Uploaded. Waiting to start')&&!forbidden(tree).length,'queued: uploaded and waiting, nothing called added or in use');
 tree=await show([{...base,id:'k1',status:'processing',state:'processing',stage:'reading Menu.csv',progress:{done:1,total:3,percent:33},files:[base.files[0],{...base.files[0],index:1,name:'Prices.csv',stage:'indexed',sources:[{id:'s1',title:'Prices.csv',live:false}]}]}]);
 check(words(tree).includes('Uploaded, processing')&&words(tree).includes('Step: Reading Menu.csv')&&words(tree).includes('33%')&&!forbidden(tree).length,'processing: percent and step, and a file already read is not called added before the whole upload is');
 tree=await show([{...base,id:'k1',status:'processing',state:'processing',stalled:true,deadline_at:'2026-12-07T10:30:00',progress:{done:1,total:2,percent:50}}]);
 check(words(tree).includes('stopped as failed')&&words(tree).includes('10:30'),'a job no server is working on shows its deadline instead of spinning silently');
 const done={...base,id:'k1',status:'completed',state:'ready',can_remove:true,progress:{done:2,total:2,percent:100},files:[{...base.files[0],stage:'indexed',sources:[{id:'s1',title:'Menu.csv',live:true,in_use:false}]}]};
 tree=await show([{...done,ready_detail:'awaiting_approval'}]);
 check(words(tree).includes('Approve it to put it in use')&&!words(tree).includes('In use by your assistant'),'finished but not approved: it says so and does not claim to be in use');
 tree=await show([{...done,ready_detail:'in_use',files:[{...done.files[0],sources:[{id:'s1',title:'Menu.csv',live:true,in_use:true}]}]}]);
 check(words(tree).includes('In use by your assistant'),'in use only when the server reports the assistant uses it');
 const journey={type:'journey_import',id:'j1',files:[{index:0,name:'Chats.xlsx',stage:'queued',sources:[]}],can_remove:false};
 let jtree=await show([{...journey,status:'processing',state:'processing',stage:'grouping',progress:{percent:40}}],journeys,second);
 check(words(jtree).includes('Uploaded, processing')&&!words(jtree).includes('Added to your draft'),'journeys being built are not reported as added');
 jtree=await show([{...journey,status:'completed',state:'ready',ready_detail:'draft_unpublished',result:{counts:{conversations:4},journeys:[{steps:3}],skipped:[]}}],journeys,second);
 check(words(jtree).includes('Added to your draft. Not published yet')&&words(jtree).includes('4 conversations read.'),'a finished journey upload says it is in the draft and not published');
 tree=await show([{...base,id:'k2',status:'failed',state:'failed',can_retry:true,can_remove:true,error:'This stopped responding and was stopped after 10 minutes without progress. Retry it, or remove it.'}]);
 check(words(tree).includes('Not added')&&words(tree).includes('stopped responding')&&byText(tree,'Retry failed files')&&byText(tree,'Remove'),'a stopped upload says why, with Retry and Remove');
 await byText(tree,'Remove').props.onClick();await flush();tree=first.render(props);
 check(calls.some(c=>c.action==='remove'&&c.jobId==='k2')&&!words(tree).includes('Not added'),'Remove is sent to the server and the job leaves the list');
 // Polling: backoff while nothing changes, the server's hint while it does, stop when nothing is active.
 check(jobsLib.nextPollDelay({previous:2000,changed:false})===3000&&jobsLib.nextPollDelay({previous:12000,changed:false})===15000&&jobsLib.nextPollDelay({previous:9000,changed:true,hint:5000})===5000&&jobsLib.nextPollDelay({previous:4000,failed:true})===8000,'polling backs off to at most 15 seconds and follows the server’s hint');
 const timers=[];let list=[{id:'p',status:'processing',state:'processing',type:'knowledge_upload',files:[]}];
 const feed=jobsLib.jobsFeed({invoke:async()=>({data:{jobs:list}})},'w-poll',{schedule:(fn,ms)=>{timers.push({fn,ms});return timers.length;},cancel(){}});
 feed.subscribe(()=>{});await feed.refresh();
 check(timers.length===1&&timers[0].ms===2000,'while a job is active the feed asks again');
 await timers[0].fn();await flush();
 check(timers.length===2&&timers[1].ms===3000,'nothing changed: it waits longer');
 list=[{...list[0],status:'completed',state:'ready'}];await timers[1].fn();await flush();
 check(timers.length===2,'nothing active: it stops asking');
}
// e2e-portal: Add to website makes installation code for the local copy (http://localhost), not only for https.
{const embed=origin=>mount('src/components/embed/EmbedPanel.jsx','EmbedPanel',{...components,sectionEntitled:()=>false,FloatingWidgetPreview:'FloatingWidgetPreview',buildSnippet:(o,k)=>'SNIPPET '+o+' '+k,effectiveLogoUrl:()=>'',base44:{functions:{invoke:async()=>({data:{}})}},window:{location:{origin}},URL});
 const ws={id:'tenant-e',embed_key:'kb_e2e',allowed_origins:[]};
 check(words(embed('http://localhost:8080').render({workspace:ws})).includes('SNIPPET http://localhost:8080 kb_e2e'),'the local copy at http://localhost gets installation code');
 check(words(embed('https://engage.example.invalid').render({workspace:ws})).includes('SNIPPET https://engage.example.invalid kb_e2e'),'an https app address gets installation code');
 check(words(embed('http://engage.example.invalid').render({workspace:ws})).includes('Enter the published app URL'),'any other plain-http address still gets no code');}
// e2e-portal: the visitor chat (/widget) asks for no public settings and no signed-in user (no 401 in the visitor's console).
{const asked=[];const fake={app:{getPublicSettings:async()=>{asked.push('settings');return {};}},auth:{me:async()=>{asked.push('me');throw Object.assign(new Error('401'),{status:401});}},functions:{invoke:async()=>{asked.push('invoke');return {data:{}};}}};
 const provider=where=>mount('src/lib/AuthContext.jsx','AuthProvider',{createContext:()=>({Provider:'Provider'}),useContext:()=>({}),base44:fake,sessionStorage:{getItem:()=>null,removeItem(){}},console:{error(){}},window:{location:{pathname:where,href:'http://localhost'+where}}});
 const w=provider('/widget');w.render({children:null});await flush();await flush();
 check(asked.length===0,'the widget route makes no sign-in or settings request');
 const portal=provider('/portal');portal.render({children:null});await flush();await flush();
 check(asked.includes('settings')&&asked.includes('me'),'other pages still check who is signed in');}
// v0.7 scale: the Customers list is searched, filtered, sorted and paged on the server (listCustomers), so every
// customer can be found however many there are; the care figures are asked for the page's customers only.
{
 const care=await import('../src/lib/customerCare.js');
 const page=n=>({items:[{id:'p'+n,business_name:'Paged customer '+n,owner_email:'p'+n+'@example.invalid',status:'active',created_date:'2026-12-0'+n+'T10:00:00Z'}],
  records:[{workspace_id:'p'+n,lifecycle_stage:'live',account_manager:'',tags:['far-away-tag'],region:'UK'}],total:120,page:n,pages:3,pageSize:50,tags:['far-away-tag','priority'],staff:[]});
 const sent=[];const invoke=async(name,body)=>{sent.push({name,body});return {data:name==='listCustomers'?page(Math.min(3,body.page)):{customers:[]}};};
 const list=mount('src/pages/AdminCustomers.jsx','AdminCustomers',{...components,...care,useSearchParams:()=>[new URLSearchParams(''),()=>{}],consoleEntities:{Workspace:{list:async()=>{throw new Error('the earlier list is not used');}}},base44:{functions:{invoke}},
  Link:'Link',Plus:'Plus',CreateCustomerDialog:'CreateCustomerDialog',CustomerActions:'CustomerActions',DetentSwitchButton:'DetentSwitchButton',CareColumns:'CareColumns',formatDate:value=>String(value).slice(0,10)});
 const settle=async()=>{list.render();await flush();await flush();return list.render();};
 let tree=await settle();
 const listed=()=>sent.filter(c=>c.name==='listCustomers').map(c=>c.body);
 check(listed()[0]?.page===1&&listed()[0].pageSize===50&&listed()[0].state==='current'&&listed()[0].sort==='newest'&&listed()[0].search==='','the list asks the server for the first page of 50 current customers, newest first');
 let nav=nodes(tree).find(n=>n.props?.['aria-label']==='Customer pages');
 check(nav&&words(nav).includes('120 customers, page 1 of 3'),'the total and the page count come from the server');
 check(byText(nav,'Previous').props.disabled===true&&byText(nav,'Next').props.disabled===false,'Previous is off on the first page');
 check(words(tree).includes('Paged customer 1')&&nodes(tree).some(n=>n.type==='option'&&words(n)==='far-away-tag'),'the page shows the server’s customers and the tag filter offers every customer’s tags');
 check(sent.some(c=>c.name==='manageCustomerCare'&&c.body.action==='customers'&&JSON.stringify(c.body.workspaceIds)==='["p1"]'),'care figures are asked for the page’s customers only');
 byText(nav,'Next').props.onClick();tree=await settle();
 nav=nodes(tree).find(n=>n.props?.['aria-label']==='Customer pages');
 check(listed().at(-1).page===2&&words(tree).includes('Paged customer 2')&&words(nav).includes('page 2 of 3'),'Next loads the next page from the server');
 nodes(tree).find(n=>n.props?.['aria-label']==='Region').props.onChange({target:{value:'EU'}});tree=await settle();tree=await settle();
 check(listed().at(-1).region==='EU'&&listed().at(-1).page===1,'a new filter is applied on the server and starts again at page 1');
 nodes(tree).find(n=>n.props?.['aria-label']==='Sort customers').props.onChange({target:{value:'health'}});tree=await settle();tree=await settle();
 check(listed().at(-1).sort==='health','the health sort is done on the server, across every customer');
}
// RC2 F4: a filter change while an earlier list request is still running must not let the older answer land last.
{
 const care=await import('../src/lib/customerCare.js');
 const pending=[];const invoke=(name,body)=>name==='listCustomers'?new Promise(resolve=>pending.push({body,resolve})):Promise.resolve({data:{customers:[]}});
 const answer=(name,stage)=>({data:{items:[{id:name,business_name:name,owner_email:name+'@example.invalid',status:'active',created_date:'2026-12-01T10:00:00Z'}],records:[{workspace_id:name,lifecycle_stage:stage,tags:[]}],total:1,page:1,pages:1,pageSize:50,tags:[],staff:[]}});
 const list=mount('src/pages/AdminCustomers.jsx','AdminCustomers',{...components,...care,useSearchParams:()=>[new URLSearchParams(''),()=>{}],consoleEntities:{Workspace:{list:async()=>[]}},base44:{functions:{invoke}},
  Link:'Link',Plus:'Plus',CreateCustomerDialog:'CreateCustomerDialog',CustomerActions:'CustomerActions',DetentSwitchButton:'DetentSwitchButton',CareColumns:'CareColumns',formatDate:value=>String(value).slice(0,10)});
 let tree=list.render();await flush();tree=list.render();
 pending[0].resolve(answer('Everyone customer',''));await flush();await flush();tree=list.render();
 nodes(tree).find(n=>n.props?.['aria-label']==='Lifecycle stage').props.onChange({target:{value:'churned'}});tree=list.render();await flush();tree=list.render();
 nodes(tree).find(n=>n.props?.['aria-label']==='Lifecycle stage').props.onChange({target:{value:''}});tree=list.render();await flush();tree=list.render();
 const [,churned,all]=pending;check(churned?.body.stage==='churned'&&all?.body.stage==='','each stage change asks the server again');
 all.resolve(answer('Everyone again',''));await flush();await flush();tree=list.render();
 churned.resolve(answer('Churned only','churned'));await flush();await flush();tree=list.render();
 check(words(tree).includes('Everyone again')&&!words(tree).includes('Churned only'),'an older list answer arriving last does not replace the newer one');
}
// Engage 6.1.1: the closing message field on a Conversation Web step. Shown only for a step that ends in a booking
// (calendar) or a callback request; the same 400 character and no web address rules as the server.
{const closingLib=await import('../src/lib/closingMessage.js');
 const field=mount('src/components/bd/ClosingMessageField.jsx','ClosingMessageField',{CLOSING_EXAMPLE:closingLib.CLOSING_EXAMPLE,CLOSING_LIMIT:closingLib.CLOSING_LIMIT,CLOSING_OUTCOMES:closingLib.CLOSING_OUTCOMES,closingProblem:closingLib.closingProblem});
 const box=tree=>nodes(tree).find(n=>n.type==='textarea');
 for(const outcome of ['','booking_link',undefined])check(field.render({outcome,value:'',onChange(){}})===null,'no closing field for a step with outcome '+JSON.stringify(outcome??null));
 const changed=[];
 for(const outcome of ['calendar','callback_request']){
  const tree=field.render({outcome,value:'',label:'step s1',onChange:value=>changed.push(value)});
  check(box(tree)?.props['aria-label']==='After they finish, say, for step s1'&&box(tree).props.maxLength===closingLib.CLOSING_LIMIT,'a '+outcome+' step shows the closing field, limited to '+closingLib.CLOSING_LIMIT+' characters');
  box(tree).props.onChange({target:{value:'We look forward to meeting you.'}});
 }
 check(changed.join('|')==='We look forward to meeting you.|We look forward to meeting you.','typing goes to the step');
 const linked=field.render({outcome:'calendar',value:'See www.example.invalid',onChange(){}});
 check(/web address/.test(words(nodes(linked).find(n=>n.props?.role==='alert')))&&box(linked).props['aria-invalid']===true,'a web address is refused before saving');
 check(!nodes(field.render({outcome:'calendar',value:'Thank you.',onChange(){}})).some(n=>n.props?.role==='alert'),'plain wording has no problem');}
console.log(checks+' spec v3.1 console checks passed.');
