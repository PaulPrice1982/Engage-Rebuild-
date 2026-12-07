// Spec v3.1 console checks: background upload progress (UP-02, UP-03, SYNC-03, SYNC-T1), and the Suggested quick replies
// and Suggested flows drawers (QQ-01 to QQ-05, FLOW-01 to FLOW-04).
import assert from 'node:assert/strict';
import {mount,nodes,words,flush,byText} from './helpers/ui-mount.mjs';
import {routeRows,filterRows,hasNoConversations} from '../src/lib/conversationWebList.js';
import * as flowLib from '../src/lib/conversationFlow.js';
import * as webView from '../src/lib/conversationWebView.js';
// v0.7 uploads: UploadJobs now reads through the shared per-page jobs feed; the harness strips imports, so it is passed in.
import * as jobsLib from '../src/lib/workspaceJobs.js';
let checks=0;const check=(value,label)=>{assert.ok(value,label);checks++;};
const components=Object.fromEntries(['Button','Loader2','Input','Label','Tabs','TabsContent','TabsList','TabsTrigger','Textarea','Dialog','DialogContent','DialogHeader','DialogTitle','DialogDescription','WebsiteManager'].map(n=>[n,n]));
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
  'Info','Search','GitBranch','FolderOpen','Sparkles','RowMenu','UsageFilters','HitsLine','QuickActions','UploadJobs'].map(n=>[n,n]));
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
 const icons=Object.fromEntries(['AlertTriangle','ArrowDown','ArrowUp','CalendarClock','ExternalLink','MessageSquare','PhoneCall','Plus','Trash2','GitBranch','X','Button'].map(n=>[n,n]));
 const designer=mount('src/components/bd/ConversationFlowDesigner.jsx','ConversationFlowDesigner',{...icons,...flowLib});
 const tree=designer.render({graph,selected:'',onSelect(){},onChange(){}});
 const boxes=nodes(tree).filter(n=>n.type==='g'&&String(n.props['aria-label']||'').startsWith('Step: '));
 const x=label=>Number(/translate\((\d+)/.exec(boxes.find(b=>b.props['aria-label']==='Step: '+label).props.transform)[1]);
 check(boxes.length===4&&x('Opens an enquiry about dress appointments')<x('Says when they need it')&&x('Says when they need it')<x('Says what they want to spend'),'journey steps are drawn left to right in conversation order');
 check(words(tree).includes('If the visitor asks about prices'),'the branch shows its condition from what visitors said');
 check(words(tree).includes('Needs a fact')&&nodes(tree).some(n=>n.type==='AlertTriangle'),'a step that needs a fact from approved knowledge is marked');
 check(words(tree).includes('Dress appointments'),'the journey is its own band, named after the conversation type');
 const summary=webView.journeySummary({status:'completed',result:{counts:{conversations:30},journeys:[{steps:7},{steps:5}],skipped:[]}});
 check(summary==='30 conversations read. 2 journeys with 12 steps added to your draft as Not published. Review each one on the Flow tab, then publish.','the finished upload says what was added and that it is not published');
 let polls=0;const done=await webView.waitForJob(async()=>({data:{job:{id:'j',status:++polls<3?'processing':'completed',progress:{percent:50}}}}),'w1','j',{sleep:async()=>{}});
 check(done.status==='completed'&&polls===3,'the screen follows the background job until it finishes');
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
console.log(checks+' spec v3.1 console checks passed.');
