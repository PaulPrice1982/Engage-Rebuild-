// Spec v3.1 console checks: background upload progress (UP-02, UP-03, SYNC-03, SYNC-T1), and the Suggested quick replies
// and Suggested flows drawers (QQ-01 to QQ-05, FLOW-01 to FLOW-04).
import assert from 'node:assert/strict';
import {mount,nodes,words,flush,byText} from './helpers/ui-mount.mjs';
import {routeRows,filterRows,hasNoConversations} from '../src/lib/conversationWebList.js';
import * as flowLib from '../src/lib/conversationFlow.js';
import * as webView from '../src/lib/conversationWebView.js';
let checks=0;const check=(value,label)=>{assert.ok(value,label);checks++;};
const components=Object.fromEntries(['Button','Loader2','Input','Label','Tabs','TabsContent','TabsList','TabsTrigger','Textarea','Dialog','DialogContent','DialogHeader','DialogTitle','DialogDescription','WebsiteManager'].map(n=>[n,n]));
const job=(patch={})=>({id:'j1',type:'knowledge_upload',status:'processing',files:[{index:0,name:'Prices.csv',size:10,stage:'indexing',error:'',sources:[{id:'s1',title:'Prices.csv',chunk_count:300,live:false}],refused:[],skipped:[],chunks_done:100,chunks_total:300}],
 progress:{done:0,total:2,percent:40},can_cancel:true,can_retry:false,updated_date:new Date().toISOString(),finished_at:'',request_id:'r1',...patch});

// 1. Progress comes from the server record; cancel shows the server's answer; completion reloads the knowledge list.
{
 let server=[job()],calls=[],finished=0;
 const invoke=async(name,body)=>{calls.push({name,body});if(body.action==='list')return {data:{jobs:server}};if(body.action==='cancel'){server=[job({status:'cancel_requested',can_cancel:false})];return {data:{job:server[0]}};}throw new Error('unexpected');};
 const panel=mount('src/components/knowledge/UploadJobs.jsx','UploadJobs',{...components,base44:{functions:{invoke}}});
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
}
// 2. Retry of a partly failed upload, and a refused retry, show the server's answer and error.
{
 let server=[job({status:'partially_failed',can_cancel:false,can_retry:true,files:[{index:0,name:'Bad.zip',size:3,stage:'failed',error:'The zip could not be read.',sources:[],refused:[],skipped:[],chunks_done:0,chunks_total:0}],finished_at:new Date().toISOString()})];
 let refuse=true;
 const invoke=async(name,body)=>{if(body.action==='list')return {data:{jobs:server}};if(body.action==='retry'){if(refuse){const e=new Error('409');e.response={data:{error:'Only a failed job can be retried.',job:server[0]}};throw e;}server=[job({status:'queued',can_retry:false,progress:{done:0,total:2,percent:0}})];return {data:{job:server[0]}};}};
 const panel=mount('src/components/knowledge/UploadJobs.jsx','UploadJobs',{...components,base44:{functions:{invoke}}});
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
// 7. Conversation Web list page (UI prototype 07/12/2026): a list of conversations with a real status, Open goes to the
// existing editor with a way back, Add a conversation saves a real draft route, and the setup steps open by themselves
// only when there are no conversations at all.
{
 const node=(id,extra={})=>({id,purpose:'Step '+id,phrases:[],follow_up_concepts:[],variants:[],...extra});
 const live={routes:[{id:'r1',label:'Fittings',entry:'a'},{id:'r2',label:'Prices',entry:'c'}],nodes:[node('a',{phrases:['Can I book a fitting?']}),node('b'),node('c')],edges:[{id:'e1',from:'a',to:'b',priority:10}]};
 const draft={...live,routes:[...live.routes,{id:'r3',label:'Alterations',entry:'d'}],nodes:[node('a',{phrases:['Can I book a fitting?'],layout:{x:400,y:9}}),node('b'),node('c',{purpose:'Changed wording'}),node('d')]};
 const rows=routeRows(draft,live);
 check(rows.map(r=>r.status).join()==='Live,Draft,Not published','each conversation shows Live, Draft (changed since publishing) or Not published from the real graphs; moving a box is not a change');
 check(rows[0].description==='Starts when a visitor says "Can I book a fitting?" · 2 steps'&&rows[0].phrase==='Can I book a fitting?','a row describes how the conversation starts and how many steps it has');
 check(filterRows(rows,'changed','all').map(r=>r.id).join()==='r2'&&filterRows(rows,'','Not published').map(r=>r.id).join()==='r3','search reads step wording and the status filter uses the row status');
 check(hasNoConversations({graph:null,live:null})&&!hasNoConversations({graph:draft,live:null})&&!hasNoConversations({graph:null,live}),'the workspace counts as having no conversations only when the draft and the live version are both empty');

 const stub=Object.fromEntries(['Button','Loader2','Save','Upload','PlayCircle','CheckCircle2','Rocket','RotateCcw','Lightbulb','ArrowLeft','ConversationFlowDesigner','ConceptPicker','SuggestionsDrawer','UploadAndGoPanel','ConversationWebList',
  'Info','Search','GitBranch','FolderOpen','Sparkles','RowMenu','UsageFilters','HitsLine','QuickActions'].map(n=>[n,n]));
 const list=mount('src/components/bd/ConversationWebList.jsx','ConversationWebList',{...stub,AMBER_BUTTON:'amber',currentMonth:()=>'2026-12',byActivity:(items)=>items,useUsageHits:()=>({hits:new Map([['r1',4]])}),ROUTE_STATUSES:['Live','Draft','Not published'],filterRows});
 const opened=[];
 const lprops={workspace:{id:'w1'},rows,revision:7,liveVersion:3,busy:false,dirty:false,suggestOpen:false,onSuggest(){},onAdd(){},onOpen:r=>opened.push(['open',r.id]),onSimulate:r=>opened.push(['simulate',r.id]),onSteps(){},onTranscripts(){},onHistory(){},onSetup(){},onTest(){}};
 let tree=list.render(lprops);
 check(words(tree).includes('Draft revision 7, live version 3')&&words(tree).includes('Suggested flows')&&words(tree).includes('Add a conversation'),'the toolbar has Suggested flows and Add a conversation, and the info card states the draft revision and live version');
 check(nodes(tree).filter(n=>n.type==='li').length===3&&nodes(tree).some(n=>n.type==='HitsLine'&&n.props.count===4),'every conversation is a row with its hits this month');
 byText(tree,'Open').props.onClick();byText(tree,'Simulate').props.onClick();
 check(opened.join()==='open,r1,simulate,r1','Open and Simulate act on that conversation');
 check(nodes(tree).find(n=>n.type==='QuickActions').props.items.some(i=>i.label==='Set up from your knowledge and conversations'),'the setup steps are reached from Quick actions');
 nodes(tree).find(n=>n.type==='input'&&n.props.type==='search').props.onChange({target:{value:'nothing like this'}});tree=list.render(lprops);
 check(words(tree).includes('No records match these filters.'),'an empty search shows the empty state');

 let server={graph:draft,revision:7,live,history:[{version:3,status:'published'}],blockers:[],imports:[],sources:[],separation:false};const sent=[];
 const invoke=async(name,body)=>{sent.push(body);if(body.action==='get')return {data:server};if(body.action==='save'){server={...server,graph:body.graph,revision:8};return {data:{saved:true,revision:8}};}throw new Error('unexpected '+body.action);};
 const globals={...stub,base44:{functions:{invoke}},useToast:()=>({toast(){}}),OUTCOME_LABELS:{},testedPath:flowLib.testedPath,addRoute:flowLib.addRoute,routeRows,hasNoConversations,...webView,AMBER_BUTTON:'amber',
  globalThis:{prompt:()=>'Wedding dresses'}};
 const panel=mount('src/components/bd/ConversationWebPanel.jsx','ConversationWebPanel',globals);
 const props={workspace:{id:'w1'},page:true};
 panel.render(props);await flush();await flush();tree=panel.render(props);
 let shown=nodes(tree).find(n=>n.type==='ConversationWebList');
 check(shown&&shown.props.rows.length===3&&!nodes(tree).some(n=>n.type==='UploadAndGoPanel'),'with conversations the page opens on the list, not the setup steps');
 shown.props.onOpen(shown.props.rows[1]);tree=panel.render(props);
 check(nodes(tree).some(n=>n.type==='ConversationFlowDesigner'&&n.props.selected==='c')&&words(tree).includes('Back to Conversation Web')&&words(tree).includes('Editing: Prices')&&byText(tree,'Publish'),'Open shows that conversation in the editor, with Save draft and Publish, and a way back');
 nodes(tree).find(n=>n.type==='button'&&words(n).includes('Back to Conversation Web')).props.onClick();tree=panel.render(props);
 shown=nodes(tree).find(n=>n.type==='ConversationWebList');
 await shown.props.onAdd();await flush();await flush();tree=panel.render(props);
 const save=sent.find(b=>b.action==='save');
 check(save&&save.expectedRevision===7&&save.graph.routes.some(r=>r.label==='Wedding dresses')&&nodes(tree).some(n=>n.type==='ConversationFlowDesigner'),'Add a conversation saves a real draft route at the revision seen and opens it in the editor');
 const enquiry=mount('src/components/bd/ConversationWebPanel.jsx','ConversationWebPanel',globals);
 enquiry.render({workspace:{id:'w1'}});await flush();tree=enquiry.render({workspace:{id:'w1'}});
 check(!nodes(tree).some(n=>n.type==='ConversationWebList')&&nodes(tree).some(n=>n.type==='ConversationFlowDesigner'),'Enquiry setup still shows the editor directly');

 server={graph:null,revision:0,live:null,history:[],blockers:[],imports:[],sources:[],separation:false};
 const fresh=mount('src/components/bd/ConversationWebPanel.jsx','ConversationWebPanel',globals);
 fresh.render(props);await flush();await flush();tree=fresh.render(props);
 check(nodes(tree).some(n=>n.type==='UploadAndGoPanel')&&words(tree).includes('Back to Conversation Web'),'with no conversations at all the setup steps open by themselves, with a way to the list');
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
console.log(checks+' spec v3.1 console checks passed.');
