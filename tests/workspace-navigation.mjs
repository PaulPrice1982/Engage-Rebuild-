import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {ADMIN_WORKSPACE_GROUPS,PORTAL_GROUPS,SECTION_COPY,STAFF_PORTAL_GROUP,STAFF_SECTION_COPY,WORKSPACE_SECTIONS,currentWorkspaceSection,workspaceSections,sectionEntitled,ENTITLED_SECTIONS} from '../src/lib/workspaceNavigation.js';

// Exercise the actual JSX and hook lifecycle without calling any customer APIs.
const words=tree=>Array.isArray(tree)?tree.map(words).join(''):tree&&typeof tree==='object'?words(tree.children):typeof tree==='string'?tree:'';
const nodes=tree=>!tree||typeof tree!=='object'?[]:Array.isArray(tree)?tree.flatMap(nodes):[tree,...tree.children.flatMap(nodes)];
function mount(file,name,globals){
 const slots=[];let cursor=0,effects=[];
 const changed=(old,deps)=>!old||deps.some((value,i)=>value!==old[i]);
 const hooks={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
  useMemo(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps))slots[i]={deps,value:fn()};return slots[i].value;},
  useCallback(fn,deps){return hooks.useMemo(()=>fn,deps);},
  // Build two: ConsoleLayout uses useRef since build one (the sidebar scroll cue), which this harness did not provide.
  useRef(initial){const i=cursor++;if(!(i in slots))slots[i]={current:initial};return slots[i];},
  useEffect(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=fn();});}},
 };
 // Build six: ConsoleLayout imports the ICO registration line (src/lib/icoRegistration.js, no imports of its own);
 // the import is stripped below, so its constants are inlined first, as tests/helpers/ui-mount.mjs does.
 const raw=fs.readFileSync(file,'utf8');
 const ico=/from '@\/lib\/icoRegistration';/.test(raw)?fs.readFileSync('src/lib/icoRegistration.js','utf8').replaceAll('export ','')+'\n':'';
 const source=ico+raw.replaceAll('import.meta.env.VITE_DEPLOYMENT_ENV', 'deploymentEnv').replace(/^import .*;\r?\n/gm,'').replaceAll('export default ','').replaceAll('export ','');
 const context=vm.createContext({...hooks,...globals,URLSearchParams,React:{createElement:(type,props,...children)=>({type,props:props||{},children})}});
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText+'\nthis.Component='+name,context);
 return {render(props){cursor=0;effects=[];const tree=context.Component(props);effects.forEach(fn=>fn());return tree;},unmount(){slots.forEach(slot=>slot?.cleanup?.());}};
}
let checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
// Counts changed by design: the Instant replies page is a new customer-visible section, so customers have thirteen
// (v0.13 had twelve) and staff sixteen (v0.13 had fifteen).
// Counts changed by design: v0.7 staff2 adds Support for customers and Customer care for staff; v0.7 actions adds
// Detent Actions and v0.7 triggers adds Proactive messages for both; v0.7 staff adds Company, Notes & timeline and
// Audit. v0.7 billing adds Charges for both and the Detent-only Plan and billing for staff. v0.7 handoff adds Live conversations, Team calendars and Content for both. v0.7 commerce adds Shop and payments for both and the staff-only Orders. Customers have twenty-one sections and staff thirty (v0.6 had thirteen and sixteen). v0.7 seller adds Your best seller for both, so twenty-two and thirty-one.
// Counts changed by design (listings catalogue, 09/12/2026): Catalogue joins the Workspace group for both, so twenty-three and
// thirty-two; eighteen and nineteen links without plan features become nineteen and twenty, and staff without them twenty-eight.
// build5 users (11/12/2026): counts raised by one for the customer Users page (people); the old counts were a snapshot of the menu.
check(workspaceSections(false).length===24&&workspaceSections(false).some(item=>item.id==='people')&&!workspaceSections(true).some(item=>item.id==='people')&&workspaceSections(false).some(item=>item.id==='catalogue')&&workspaceSections(false).some(item=>item.id==='seller')&&workspaceSections(false).some(item=>item.id==='shop')&&!workspaceSections(false).some(item=>item.id==='orders')&&workspaceSections(false).some(item=>item.id==='charges')&&['live','team','content'].every(id=>workspaceSections(false).some(item=>item.id===id))&&workspaceSections(false).some(item=>item.id==='support')&&workspaceSections(false).some(item=>item.id==='actions')&&workspaceSections(false).some(item=>item.id==='proactive')&&workspaceSections(false).some(item=>item.id==='flows')&&workspaceSections(false).some(item=>item.id==='instant'),'customers have dashboard, connections, voice/region, conversation flows and instant replies sections');
check(workspaceSections(true).length===32&&workspaceSections(true).some(item=>item.id==='orders'&&item.staff)&&workspaceSections(true).some(item=>item.id==='billing'&&item.staff)&&workspaceSections(true).some(item=>item.id==='care'),'staff also have team access, AI and usage/data sections');
check(PORTAL_GROUPS.find(group=>group.id==='settings').sections.includes('charges')&&STAFF_PORTAL_GROUP.sections.includes('billing')&&SECTION_COPY.charges&&STAFF_SECTION_COPY.billing[0]==='Plan and billing','Charges sits under customer Settings; Plan and billing sits in the Staff group');
check(ADMIN_WORKSPACE_GROUPS.find(group=>group.id==='assistant').sections.includes('instant'),'Instant replies sits in the Assistant group for staff');
for(const role of [false,true])for(const value of [null,'unknown','memory','__proto__','ai','users','preview']){
 const selected=currentWorkspaceSection(value,role);
 check(workspaceSections(role).some(item=>item.id===selected),'selection always resolves to an allowed section');
}
const groupedIds=ADMIN_WORKSPACE_GROUPS.flatMap(group=>group.sections);
check(groupedIds.length===new Set(groupedIds).size,'staff section groups have no duplicate links');
check(workspaceSections(true).every(item=>groupedIds.includes(item.id)),'all staff sections remain reachable in groups');
let location={pathname:'/portal',search:'?section=preview&keep=1'},user={role:'customer_admin',email:'synthetic@example.invalid'};
// v0.7 staff2: Activity, LifeBuoy and SlidersHorizontal are the new Command Centre customer care icons.; NotebookPen and ScrollText are the staff console icons; Receipt is the billing icon; ShoppingBasket is the commerce icon; Award is the Your best seller icon (v0.7 seller); LayoutGrid is the Catalogue icon (listings catalogue).
const iconNames=['LayoutGrid','Award','Activity','LifeBuoy','SlidersHorizontal','ArrowLeft','CircleHelp','AudioLines','BookOpen','Bot','Building2','CalendarDays','ChevronDown','Code2','GitBranch','History','LayoutDashboard','Lightbulb','ListChecks','LogOut','Mail','Menu','MessageSquare','MessagesSquare','NotebookPen','Phone','Receipt','ScrollText','ShieldCheck','ShoppingBasket','UserRoundCog','Users','Zap'];
// In-console help (09/12/2026): ConsoleLayout renders the Ask Detent help button (HelpLauncher) in the customer header; stubbed like every other child (tested in customer-ui.mjs).
const layout=mount('src/components/ConsoleLayout.jsx','ConsoleLayout',{
 deploymentEnv:'Dev',...Object.fromEntries(iconNames.map(name=>[name,name])),Link:'Link',NavLink:'NavLink',Outlet:'Outlet',HelpLauncher:'HelpLauncher',BrandMark:'BrandMark',ReleaseVersion:'ReleaseVersion',
 useAuth:()=>({user,logout(){}}),useLocation:()=>location,ConsoleNavigationContext:{Provider:'Provider'},PORTAL_GROUPS,SECTION_COPY,STAFF_PORTAL_GROUP,STAFF_SECTION_COPY,currentWorkspaceSection,workspaceSections,sectionEntitled,loadBackendCapabilities:async()=>new Set(),
});
let tree=layout.render();
const register=nodes(tree).find(n=>n.type==='Provider').props.value.register;
// v0.7 day-one gating: Proactive messages, Live conversations, Detent Actions and Shop and payments show only for a customer
// Detent staff have given them (server/shared/entitlements.ts). Off by default: eighteen links (seventeen plus Your best seller, v0.7 seller); with all four, twenty-two.
const ALL_PLAN=['commerce_v1','proactive_v1','live_handover_v1','detent_actions_v1'],PLAN_LABELS=['Proactive messages','Live conversations','Detent Actions','Shop and payments'];
{const off=register({id:'z',name:'Customer Z',adminMode:false});const plain=nodes(layout.render()).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
 check(plain.length===20&&!plain.some(n=>PLAN_LABELS.includes(n.props['aria-label'])),'day-one gating: a customer without plan features sees twenty links and none of the four');
 const one=register({id:'y',name:'Customer Y',adminMode:false,entitlements:['live_handover_v1']});const some=nodes(layout.render()).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
 check(some.length===21&&some.some(n=>n.props['aria-label']==='Live conversations')&&!some.some(n=>n.props['aria-label']==='Proactive messages'),'day-one gating: only the features switched on for the customer appear');one();off();}
const oldCleanup=register({id:'a',name:'Customer A',adminMode:false,entitlements:ALL_PLAN});
tree=layout.render();
let links=nodes(tree).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
check(links.length===24,'registered customer sections render in sidebar (twenty-four with Users, build5; twenty-three with Catalogue; twenty-two with Your best seller, v0.7 seller; twenty-one with Support, Detent Actions, Proactive messages, Charges, Live conversations, Team calendars, Content and Shop and payments, v0.7; thirteen with Instant replies; v0.13 had twelve)');check(nodes(tree).some(n=>n.type==='ReleaseVersion'),'customer portal shows the release version');
check(links.every(n=>n.props.to.pathname==='/portal'&&n.props.to.search.includes('keep=1')),'links stay in customer route and preserve query');
check(links.filter(n=>n.props['aria-current']==='page').length===1,'only one section is active');
check(links.find(n=>n.props['aria-current']==='page').props['aria-label']==='Try assistant','bookmarked preview selected');
check(!nodes(tree).some(n=>n.props['aria-label']==='Command centre'),'customer has no staff navigation');
// Changed by design (Engage v1.3): customer navigation is grouped Workspace, Growth and Settings, and Settings expands
// with a button rather than a staff-style details group. The checks below cover the new layout.
check(!nodes(tree).some(n=>n.type==='details'),'customer navigation has no staff-style collapsible groups');
// Count changed by design (v0.7): Support (staff2), Detent Actions (actions) and Proactive messages (triggers) Charges (billing) and Live conversations, Team calendars and Content (handoff) and Shop and payments (commerce) join the customer groups, so twenty-one; Your best seller (seller) makes twenty-two.
check(PORTAL_GROUPS.flatMap(group=>group.sections).length===24&&new Set(PORTAL_GROUPS.flatMap(group=>group.sections)).size===24,'every customer section sits in exactly one portal group');
const settingsToggle=nodes(tree).find(n=>n.type==='button'&&n.props['aria-controls']==='ep-settings-links');
check(settingsToggle?.props['aria-expanded']===true,'a Settings bookmark (Try assistant) opens Settings');
check(nodes(tree).some(n=>n.type==='h1'&&words(n)==='Try assistant'),'the header shows the current page title');
check(nodes(tree).some(n=>n.type==='button'&&words(n)==='Log out'),'the header has a visible Log out button');
// In-console help (09/12/2026): every customer console screen has the Ask Detent button in its header, told which
// screen is open, and Ask Detent has its own Help group in the menu instead of sitting inside the collapsed Settings group.
{const launcher=nodes(tree).find(n=>n.type==='HelpLauncher');check(launcher&&launcher.props.workspaceId==='a'&&launcher.props.section==='preview','the customer header has the Ask Detent help button for the open screen');
 const menu=nodes(tree).find(n=>n.props['aria-label']==='Workspace sections'),helpGroup=nodes(menu).find(n=>n.type==='div'&&n.children.some(c=>c?.type==='p'&&words(c)==='Help'));
 check(helpGroup&&nodes(helpGroup).some(n=>n.type==='NavLink'&&n.props.to==='/ask-detent'),'Ask Detent has its own Help group in the customer menu');
 check(!nodes(nodes(tree).find(n=>n.props.id==='ep-settings-links')).some(n=>n.props.to==='/ask-detent'),'Ask Detent is no longer hidden inside Settings');
 const saved=location;location={pathname:'/ask-detent',search:''};const helpPage=layout.render();check(!nodes(helpPage).some(n=>n.type==='HelpLauncher'),'the Ask Detent page itself has no second help button');location=saved;tree=layout.render();}
const nextCleanup=register({id:'b',name:'Customer B',adminMode:false});oldCleanup();tree=layout.render();
check(nodes(tree).some(n=>n.props.title==='Customer B'),'old workspace cleanup cannot clear new workspace');
location={pathname:'/admin/customers/b',search:'?section=ai'};user={role:'admin',staff_role:'owner'};tree=layout.render();
check(!nodes(tree).some(n=>n.props['aria-label']==='Workspace sections'),'stale workspace menu hidden on route change');
{const off=nodes(tree).find(n=>n.type==='Provider').props.value.register({id:'b',name:'Customer B',adminMode:true});const staffPlain=nodes(layout.render()).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
 check(staffPlain.length===28&&!staffPlain.some(n=>PLAN_LABELS.includes(n.props['aria-label'])),'day-one gating: staff do not see plan features the customer does not have (28 with Catalogue; 27 with Your best seller, v0.7 seller)');off();}
nodes(tree).find(n=>n.type==='Provider').props.value.register({id:'b',name:'Customer B',adminMode:true,entitlements:ALL_PLAN});tree=layout.render();
links=nodes(tree).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
// Count changed by design (v0.7): Support and Customer care (staff2), Detent Actions, Proactive messages, Company, Notes & timeline and Audit (staff), Charges and Plan and billing (billing), Live conversations, Team calendars and Content (handoff), Shop and payments and Orders (commerce), Your best seller (seller).
check(links.length===32,'staff workspace includes all sections (thirty-two with Catalogue; thirty-one in v0.7; v0.6 had sixteen)');
check(PORTAL_GROUPS.find(group=>group.id==='growth').sections.includes('proactive')&&links.some(n=>n.props['aria-label']==='Proactive messages'),'v0.7: Proactive messages sits in the Growth group');
check(links.find(n=>n.props['aria-current']==='page').props['aria-label']==='AI & voice','staff AI bookmark works');
// Changed by design (staff layout in the Engage shell): staff inside a customer workspace no longer get the old rail
// with collapsible details groups and the full Command Centre menu. They get the customer's own portal groups, a Staff
// group and a Back to Command Centre link; the full Command Centre menu (including Guardrails) is checked on a platform
// page below. The intent is unchanged: every staff section is reachable, links stay on the staff route, one is active.
check(nodes(tree).some(n=>n.type==='ReleaseVersion'),'command centre shows the release version');
check(!nodes(tree).some(n=>n.type==='details'),'staff workspace navigation uses the Engage groups, not the old rail');
const staffWorkspaceNav=nodes(tree).find(n=>n.props['aria-label']==='Workspace sections');
const groupLabels=nodes(staffWorkspaceNav).filter(n=>(n.type==='p'&&n.props.className==='ep-nav-label')||(n.type==='button'&&n.props['aria-controls']==='ep-settings-links')).map(n=>words(n).replace(/[+\u2212]$/,''));
check(JSON.stringify(groupLabels)===JSON.stringify(['Workspace','Growth','Settings','Staff']),'staff see the customer groups in the same order, then Staff');
check(JSON.stringify(STAFF_PORTAL_GROUP.sections)===JSON.stringify(WORKSPACE_SECTIONS.filter(item=>item.staff).map(item=>item.id)),'the Staff group lists exactly the staff-only sections');
check(links.every(n=>n.props.to.pathname==='/admin/customers/b'),'staff workspace links stay on the Command Centre route');
check(links.filter(n=>n.props['aria-current']==='page').length===1,'only one staff section is active');
const back=nodes(tree).find(n=>n.type==='Link'&&n.props.to==='/admin/customers');
check(back&&words(back)==='Back to Command Centre','staff can go back to the Command Centre from a workspace');
check(nodes(tree).some(n=>n.type==='button'&&n.props['aria-controls']==='ep-settings-links'&&n.props['aria-expanded']===false),'an AI & voice bookmark leaves customer Settings closed');
check(nodes(tree).some(n=>n.type==='h1'&&words(n)===STAFF_SECTION_COPY.ai[0]),'the header shows the staff section title');
check(nodes(tree).some(n=>n.type==='strong'&&words(n)==='Customer B'),'the header shows the workspace name');
check(nodes(tree).some(n=>n.type==='button'&&words(n)==='Sign out'),'staff header has a visible Sign out button');
check(!nodes(tree).some(n=>n.type==='HelpLauncher'),'in-console help: staff in a customer workspace get no customer help button');
check(words(tree).includes('Command centre'),'staff can see they are in the Command centre');
{location={pathname:'/admin/customers/b',search:'?section=instant'};tree=layout.render();
 check(nodes(tree).filter(n=>n.type==='Link'&&n.props['aria-current']==='page').map(n=>n.props['aria-label']).join()==='Instant replies'&&nodes(tree).some(n=>n.type==='h1'&&words(n)==='Instant replies'),'staff see the customer page title for a customer section');}
location={pathname:'/admin/email',search:''};tree=layout.render();
const staffNav=nodes(tree).find(n=>n.props['aria-label']==='Command centre');
check(nodes(staffNav).some(n=>n.props.to==='/admin/guardrails'),'Dev staff can open Guardrails');
// Regression (07/12/2026): the menu offers Guardrails whenever the server allows it, so its page must be routed in every build, not only Dev, or staff get Page Not Found.
{const app=fs.readFileSync('src/App.jsx','utf8');const route=app.split(/\r?\n/).find(line=>line.includes('path="/admin/guardrails"'));check(route&&!route.includes('VITE_DEPLOYMENT_ENV'),'the Guardrails page is routed in every build, matching the menu');}
check(staffNav.children[0].children[0].length===4,'four primary platform links stay visible');
check(['/admin/connections','/admin','/admin/customers','/admin/sector-learning','/admin/ask-detent','/admin/integrations','/admin/integrations/elevenlabs','/admin/email','/admin/plans','/admin/access'].every(to=>nodes(staffNav).some(n=>n.type==='NavLink'&&n.props.to===to)),'every Command Centre link is kept');
// RC2 F1 (changed by design): the answer catalogue is OpenAI-only, so the Claude page is offered only when the server's readiness list says anthropic-v1.
check(!nodes(staffNav).some(n=>n.type==='NavLink'&&n.props.to==='/admin/integrations/anthropic'),'no Claude link while the server does not offer Claude');
check(nodes(tree).some(n=>n.type==='button'&&n.props['aria-controls']==='ep-platform-links'&&n.props['aria-expanded']===true),'email bookmark opens Platform settings');
check(nodes(tree).some(n=>n.type==='button'&&n.props['aria-controls']==='ep-governance-links'&&n.props['aria-expanded']===false)&&nodes(staffNav).some(n=>n.type==='NavLink'&&n.props.to==='/admin/audit'),'Governance holds the Audit log link and stays closed elsewhere');
{const saved=location;location={pathname:'/admin/audit',search:''};const auditTree=layout.render();check(nodes(auditTree).some(n=>n.type==='button'&&n.props['aria-controls']==='ep-governance-links'&&n.props['aria-expanded']===true),'an Audit log bookmark opens Governance');location=saved;tree=layout.render();}
{const app=fs.readFileSync('src/App.jsx','utf8');check(app.split(/\r?\n/).some(line=>line.includes('path="/admin/audit"')),'the Audit log page is routed');}
check(!nodes(tree).some(n=>n.props['aria-label']==='Workspace sections'),'customer menu clears on a platform page');
check(nodes(tree).some(n=>n.type==='button'&&words(n)==='Sign out'),'Command Centre pages have a visible Sign out button');
check(!nodes(tree).some(n=>n.type==='HelpLauncher'),'in-console help: Command Centre platform pages have no customer help button');
location={pathname:'/admin/customers',search:''};tree=layout.render();
check(nodes(tree).some(n=>n.type==='button'&&n.props['aria-controls']==='ep-platform-links'&&n.props['aria-expanded']===false),'Platform settings stays closed on Customers');
location={pathname:'/portal',search:'?section=users'};tree=layout.render();
check(!nodes(tree).some(n=>n.props['aria-label']==='Command centre'),'staff visiting customer portal gets customer layout');
nextCleanup();

// v0.7: SupportPanel and CustomerCarePanel (staff2), DetentActionsPanel (actions) and the staff console panels.; ProactiveMessagesPanel (triggers); ChargesPage and PlanBillingPanel (billing); LiveConversations, TeamCalendars, ContentLibrary and PipelineSection (handoff); ShopPaymentsSettings and CommerceOrdersPanel (commerce).
// v0.7 handover: Connections now also renders the Handover email addresses card; stubbed like every other child (tested in customer-ui.mjs).
// Listings catalogue: the Catalogue page renders CatalogueManager; stubbed like every other child (tested in customer-ui.mjs).
// Build six: the Staff controls card renders the customer's Move booking switch, read-only; stubbed like every other child (tested in customer-ui.mjs).
const panels=['VoiceConversationSettings','BookingMoveSwitch','CatalogueManager','BestSellerPanel','HandoverEmailSettings','AppointmentHandling','CompliancePanel','SupportPanel','CustomerCarePanel','CustomerCompany','CustomerTimeline','StaffAuditLog','CustomerExportPanel','SubjectRequestPanel','TelemetryDashboard','TenantPreferences','ConnectionsMarketplace','CustomerDataSettings','CustomerLearningSettings','SmallTalkStaffSettings','StaffControlsPanel','LeadsInbox','Button','StatusPill','CustomerActions','WorkspaceUsers','TenantAISettings','KnowledgePanel','AgentPlayground','AgentPanel','EmbedPanel','ConversationsPanel','LearningPanel','AgentInstructionsPanel','BdSetupPanel','ConversationFlowsPage','LeadsPanel','CalendarPanel','InstantRepliesPanel','AssistantSwitch','DetentSwitchButton','DetentActionsPanel','ProactiveMessagesPanel','ChargesPage','PlanBillingPanel','LiveConversations','TeamCalendars','ContentLibrary','PipelineSection','ShopPaymentsSettings','CommerceOrdersPanel'];
let query='?section=ai';
// Spec v3.1 MIG-01: what the running backend reports. Retired by default in v3.1.
let backendReadiness=new Set(['behaviour-updates-retired-v1']);
const consoleView=mount('src/components/WorkspaceConsole.jsx','WorkspaceConsole',{
 ...Object.fromEntries(panels.map(name=>[name,name])),RegionalContext:{Provider:'RegionalProvider'},useToast:()=>({toast(){}}),useWorkspaceSidebar(){},useSearchParams:()=>[new URLSearchParams(query)],currentWorkspaceSection,sectionEntitled,ENTITLED_SECTIONS,NotInPlan:'NotInPlan',
 loadBackendCapabilities:async()=>backendReadiness,readinessUnreachable:()=>false,
});
// v0.7 day-one gating: this workspace has every plan feature, so every panel renders; the off case is checked below.
const workspace={id:'synthetic',business_name:'Test workspace',status:'active',entitlements:ALL_PLAN};
for(const [section,panel] of [['proactive','ProactiveMessagesPanel'],['live','LiveConversations'],['actions','DetentActionsPanel'],['shop','ShopPaymentsSettings']])for(const adminMode of [false,true]){
 query='?section='+section;const off=consoleView.render({workspace:{id:'plain',business_name:'Plain',status:'active'},adminMode});
 const page=nodes(off).find(n=>n.type==='NotInPlan');
 check(page&&page.props.feature===ENTITLED_SECTIONS[section]&&page.props.adminMode===adminMode&&!nodes(off).some(n=>n.type===panel),'day-one gating: opening '+section+' without the feature shows the not-in-plan page, never the panel');
}
for(const section of workspaceSections(true)){
 query='?section='+section.id;
 tree=consoleView.render({workspace,adminMode:false});
 check(!nodes(tree).some(n=>['WorkspaceUsers','TenantAISettings','CustomerActions','SmallTalkStaffSettings','StaffControlsPanel','CompliancePanel','CustomerCompany','CustomerTimeline','StaffAuditLog','CustomerExportPanel','SubjectRequestPanel','PlanBillingPanel','CommerceOrdersPanel'].includes(n.type)),'customer cannot render staff panels via query: '+section.id);
 check(nodes(tree).some(n=>n.type===(section.staff?'TelemetryDashboard':{dashboard:'TelemetryDashboard',preferences:'TenantPreferences',connections:'ConnectionsMarketplace',knowledge:'KnowledgePanel',agent:'AgentPanel',bd:'BdSetupPanel',flows:'ConversationFlowsPage',instant:'InstantRepliesPanel',proactive:'ProactiveMessagesPanel',seller:'BestSellerPanel',catalogue:'CatalogueManager',crm:'CallbackCrm',support:'SupportPanel',leads:'LeadsInbox',calendar:'CalendarPanel',live:'LiveConversations',team:'TeamCalendars',content:'ContentLibrary',preview:'AgentPlayground',embed:'EmbedPanel',conversations:'ConversationsPanel',shop:'ShopPaymentsSettings',actions:'DetentActionsPanel',charges:'ChargesPage'}[section.id])),'query renders expected customer panel: '+section.id);
 if(section.id==='connections')check(nodes(tree).some(n=>n.type==='HandoverEmailSettings'),'Connections shows the Handover email addresses card');
}
// v0.7 handoff: the Pipeline section sits below the dashboard tiles and appears on no other page.
query='?section=dashboard';tree=consoleView.render({workspace,adminMode:false});check(nodes(tree).some(n=>n.type==='TelemetryDashboard')&&nodes(tree).some(n=>n.type==='PipelineSection'),'the dashboard shows the Pipeline section below the tiles');
query='?section=leads';tree=consoleView.render({workspace,adminMode:false});check(!nodes(tree).some(n=>n.type==='PipelineSection'),'Pipeline appears only on the dashboard');
for(const [section,panel]of [['users','WorkspaceUsers'],['ai','TenantAISettings'],['company','CustomerCompany'],['timeline','CustomerTimeline'],['audit','StaffAuditLog'],['data','CustomerExportPanel'],['data','SubjectRequestPanel'],['ai','CompliancePanel'],['billing','PlanBillingPanel'],['orders','CommerceOrdersPanel']]){
 query='?section='+section;tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type===panel),'staff can render '+section);
}
query='?section=dashboard';tree=consoleView.render({workspace,adminMode:false});check(nodes(tree).find(n=>n.type==='TelemetryDashboard').props.staff===false,'customers get the dashboard without the technical (token) view');
tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).find(n=>n.type==='TelemetryDashboard').props.staff===true,'staff keep the technical view of a customer dashboard');
tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type==='SmallTalkStaffSettings'),'staff see the small talk rule');
// How appointment requests are handled: the customer's choice is shown to Detent staff, read-only.
check(nodes(tree).some(n=>n.type==='AppointmentHandling'&&n.props.readOnly===true),'staff see the customer\'s appointment handling choice, read-only');
// Build six: and the customer's Move booking switch, read-only (absent means on), as the customer sees it on Calendar.
check(nodes(tree).some(n=>n.type==='BookingMoveSwitch'&&n.props.readOnly===true&&n.props.enabled===true),'staff see the customer\'s Move booking switch, read-only');
// Staff layout in the Engage shell: the controls that sat in the old staff banner now sit in one collapsible Staff
// controls card, and customers never receive it.
const staffCard=nodes(tree).find(n=>n.type==='section'&&n.props['aria-label']==='Staff controls');
check(staffCard&&nodes(staffCard).some(n=>n.type==='details')&&['CustomerActions','CustomerLearningSettings','SmallTalkStaffSettings','StatusPill'].every(type=>nodes(staffCard).some(n=>n.type===type))&&nodes(staffCard).some(n=>n.type==='DetentSwitchButton'),'staff controls keep customer actions, sharing, small talk and the Detent switch (formerly pause) in one collapsible card');
// Spec v3.2 C1: the customer's "Assistant on website" switch is on the Dashboard and on Add to website; Detent's
// per-customer switch is only in the staff card.
for(const section of ['dashboard','embed']){query='?section='+section;tree=consoleView.render({workspace,adminMode:false});const sw=nodes(tree).find(n=>n.type==='AssistantSwitch');check(sw&&sw.props.adminMode===false&&sw.props.workspace.id===workspace.id&&typeof sw.props.onChange==='function','customer sees the assistant switch on '+section);check(!nodes(tree).some(n=>n.type==='DetentSwitchButton'),'customer never receives the Detent switch on '+section);}
query='?section=dashboard';tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).find(n=>n.type==='AssistantSwitch')?.props.adminMode===true,'staff see every switch on the customer dashboard');
query='?section=knowledge';tree=consoleView.render({workspace,adminMode:false});check(!nodes(tree).some(n=>n.type==='AssistantSwitch'),'the switch is not repeated on other pages');
for(const section of workspaceSections(true)){query='?section='+section.id;tree=consoleView.render({workspace:{...workspace,onboarding:{status:'draft'}},adminMode:false});check(!words(tree).includes('Staff controls')&&!words(tree).includes('Resume onboarding')&&!nodes(tree).some(n=>n.type==='CustomerLearningSettings'),'customers never receive staff controls: '+section.id);}
query='?section=dashboard';tree=consoleView.render({workspace:{...workspace,onboarding:{status:'draft'}},adminMode:true});check(words(tree).includes('Resume onboarding'),'staff still see the onboarding notice');
query='?section=ai';tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type==='StaffControlsPanel'),'staff see the feature switches under AI & voice');
// Changed for spec v3.1 MIG-01 (the old check expected the panel unconditionally; the feature is now retired): the
// behaviour-updates panel shows only when the backend confirms the feature is on, which is the 'off' rollback stage.
query='?section=knowledge';tree=consoleView.render({workspace,adminMode:false});await Promise.resolve();tree=consoleView.render({workspace,adminMode:false});
check(!nodes(tree).some(n=>n.type==='LearningPanel')&&nodes(tree).find(n=>n.type==='KnowledgePanel').props.onSuggestions===undefined,'retired: no behaviour updates on Knowledge');
backendReadiness=new Set(['shared-coordination-v1']);const rollbackView=mount('src/components/WorkspaceConsole.jsx','WorkspaceConsole',{
 ...Object.fromEntries(panels.map(name=>[name,name])),RegionalContext:{Provider:'RegionalProvider'},useToast:()=>({toast(){}}),useWorkspaceSidebar(){},useSearchParams:()=>[new URLSearchParams(query)],currentWorkspaceSection,sectionEntitled,ENTITLED_SECTIONS,NotInPlan:'NotInPlan',
 loadBackendCapabilities:async()=>backendReadiness,readinessUnreachable:()=>false});
rollbackView.render({workspace,adminMode:false});await new Promise(resolve=>setTimeout(resolve,0));tree=rollbackView.render({workspace,adminMode:false});
check(nodes(tree).some(n=>n.type==='LearningPanel'),'rollback stage: suggested improvements are on Knowledge again');
query='?section=conversations';tree=consoleView.render({workspace,adminMode:false});check(!nodes(tree).some(n=>n.type==='LearningPanel'),'Conversations no longer contains improvement controls');
check(currentWorkspaceSection('crm',false)==='leads','old callback bookmarks resolve to combined Leads area');
// v0.7 commerce: Shop and payments sits in the customer's Settings group; Orders is staff only.
check(PORTAL_GROUPS.find(group=>group.id==='settings').sections.includes('shop'),'Shop and payments is under Settings');
check(SECTION_COPY.shop?.[0]==='Shop and payments'&&STAFF_SECTION_COPY.orders?.[0]==='Orders','commerce sections have header copy');
query='?section=shop';tree=consoleView.render({workspace,adminMode:false});check(nodes(tree).some(n=>n.type==='ShopPaymentsSettings'),'customers open Shop and payments');
query='?section=orders';tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type==='CommerceOrdersPanel'),'staff open the customer orders and exceptions');
console.log(checks+' workspace navigation checks passed');
