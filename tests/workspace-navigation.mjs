import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {ADMIN_WORKSPACE_GROUPS,PORTAL_GROUPS,SECTION_COPY,currentWorkspaceSection,workspaceSections} from '../src/lib/workspaceNavigation.js';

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
  useEffect(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=fn();});}},
 };
 const source=fs.readFileSync(file,'utf8').replaceAll('import.meta.env.VITE_DEPLOYMENT_ENV', 'deploymentEnv').replace(/^import .*;\r?\n/gm,'').replaceAll('export default ','').replaceAll('export ','');
 const context=vm.createContext({...hooks,...globals,URLSearchParams,React:{createElement:(type,props,...children)=>({type,props:props||{},children})}});
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText+'\nthis.Component='+name,context);
 return {render(props){cursor=0;effects=[];const tree=context.Component(props);effects.forEach(fn=>fn());return tree;},unmount(){slots.forEach(slot=>slot?.cleanup?.());}};
}
let checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
// Counts changed by design: the Instant replies page is a new customer-visible section, so customers have thirteen
// (v0.13 had twelve) and staff sixteen (v0.13 had fifteen).
check(workspaceSections(false).length===13&&workspaceSections(false).some(item=>item.id==='flows')&&workspaceSections(false).some(item=>item.id==='instant'),'customers have dashboard, connections, voice/region, conversation flows and instant replies sections');
check(workspaceSections(true).length===16,'staff also have team access, AI and usage/data sections');
check(ADMIN_WORKSPACE_GROUPS.find(group=>group.id==='assistant').sections.includes('instant'),'Instant replies sits in the Assistant group for staff');
for(const role of [false,true])for(const value of [null,'unknown','memory','__proto__','ai','users','preview']){
 const selected=currentWorkspaceSection(value,role);
 check(workspaceSections(role).some(item=>item.id===selected),'selection always resolves to an allowed section');
}
const groupedIds=ADMIN_WORKSPACE_GROUPS.flatMap(group=>group.sections);
check(groupedIds.length===new Set(groupedIds).size,'staff section groups have no duplicate links');
check(workspaceSections(true).every(item=>groupedIds.includes(item.id)),'all staff sections remain reachable in groups');
let location={pathname:'/portal',search:'?section=preview&keep=1'},user={role:'customer_admin',email:'synthetic@example.invalid'};
const iconNames=['CircleHelp','AudioLines','BookOpen','Bot','Building2','CalendarDays','ChevronDown','Code2','GitBranch','History','LayoutDashboard','Lightbulb','ListChecks','LogOut','Mail','Menu','MessageSquare','MessagesSquare','Phone','ShieldCheck','UserRoundCog','Users','Zap'];
const layout=mount('src/components/ConsoleLayout.jsx','ConsoleLayout',{
 deploymentEnv:'Dev',...Object.fromEntries(iconNames.map(name=>[name,name])),Link:'Link',NavLink:'NavLink',Outlet:'Outlet',BrandMark:'BrandMark',ReleaseVersion:'ReleaseVersion',
 useAuth:()=>({user,logout(){}}),useLocation:()=>location,ConsoleNavigationContext:{Provider:'Provider'},ADMIN_WORKSPACE_GROUPS,PORTAL_GROUPS,SECTION_COPY,currentWorkspaceSection,workspaceSections,loadBackendCapabilities:async()=>new Set(),
});
let tree=layout.render();
const register=nodes(tree).find(n=>n.type==='Provider').props.value.register;
const oldCleanup=register({id:'a',name:'Customer A',adminMode:false});
tree=layout.render();
let links=nodes(tree).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
check(links.length===13,'registered customer sections render in sidebar (thirteen with Instant replies; v0.13 had twelve)');check(nodes(tree).some(n=>n.type==='ReleaseVersion'),'customer portal shows the release version');
check(links.every(n=>n.props.to.pathname==='/portal'&&n.props.to.search.includes('keep=1')),'links stay in customer route and preserve query');
check(links.filter(n=>n.props['aria-current']==='page').length===1,'only one section is active');
check(links.find(n=>n.props['aria-current']==='page').props['aria-label']==='Try assistant','bookmarked preview selected');
check(!nodes(tree).some(n=>n.props['aria-label']==='Command centre'),'customer has no staff navigation');
// Changed by design (Engage v1.3): customer navigation is grouped Workspace, Growth and Settings, and Settings expands
// with a button rather than a staff-style details group. The checks below cover the new layout.
check(!nodes(tree).some(n=>n.type==='details'),'customer navigation has no staff-style collapsible groups');
check(PORTAL_GROUPS.flatMap(group=>group.sections).length===13&&new Set(PORTAL_GROUPS.flatMap(group=>group.sections)).size===13,'every customer section sits in exactly one portal group');
const settingsToggle=nodes(tree).find(n=>n.type==='button'&&n.props['aria-controls']==='ep-settings-links');
check(settingsToggle?.props['aria-expanded']===true,'a Settings bookmark (Try assistant) opens Settings');
check(nodes(tree).some(n=>n.type==='h1'&&words(n)==='Try assistant'),'the header shows the current page title');
check(nodes(tree).some(n=>n.type==='button'&&words(n)==='Log out'),'the header has a visible Log out button');
const nextCleanup=register({id:'b',name:'Customer B',adminMode:false});oldCleanup();tree=layout.render();
check(nodes(tree).some(n=>n.props.title==='Customer B'),'old workspace cleanup cannot clear new workspace');
location={pathname:'/admin/customers/b',search:'?section=ai'};user={role:'admin'};tree=layout.render();
check(!nodes(tree).some(n=>n.props['aria-label']==='Workspace sections'),'stale workspace menu hidden on route change');
nodes(tree).find(n=>n.type==='Provider').props.value.register({id:'b',name:'Customer B',adminMode:true});tree=layout.render();
links=nodes(tree).filter(n=>n.type==='Link'&&typeof n.props.to==='object'&&n.props.to?.search);
check(links.length===16,'staff workspace includes all sections (sixteen with Instant replies; v0.13 had fifteen)');
check(links.find(n=>n.props['aria-current']==='page').props['aria-label']==='AI & voice','staff AI bookmark works');
const staffNav=nodes(tree).find(n=>n.props['aria-label']==='Command centre');
check(nodes(tree).some(n=>n.type==='ReleaseVersion'),'command centre shows the release version');
check(nodes(staffNav).some(n=>n.props.to==='/admin/guardrails'),'Dev staff can open Guardrails');
check(staffNav.children[0].length===4,'four primary platform links stay visible');
const groups=nodes(tree).filter(n=>n.type==='details');
check(groups.length===5,'platform and customer tools are grouped');
check(groups.filter(n=>n.props.open).length===1,'only the current customer group opens by default');
check(nodes(groups.find(n=>n.props.open)).some(n=>n.type==='summary'&&n.props['aria-label']==='Settings sections'),'AI bookmark opens customer Settings');
location={pathname:'/admin/email',search:''};tree=layout.render();
check(nodes(tree).filter(n=>n.type==='details'&&n.props.open).length===1,'email bookmark opens Platform');
check(!nodes(tree).some(n=>n.props['aria-label']==='Workspace sections'),'customer menu clears on a platform page');
location={pathname:'/portal',search:'?section=users'};tree=layout.render();
check(!nodes(tree).some(n=>n.props['aria-label']==='Command centre'),'staff visiting customer portal gets customer layout');
nextCleanup();

const panels=['TelemetryDashboard','TenantPreferences','ConnectionsMarketplace','CustomerDataSettings','CustomerLearningSettings','SmallTalkStaffSettings','StaffControlsPanel','LeadsInbox','Button','StatusPill','CustomerActions','WorkspaceUsers','TenantAISettings','KnowledgePanel','AgentPlayground','AgentPanel','EmbedPanel','ConversationsPanel','LearningPanel','AgentInstructionsPanel','BdSetupPanel','ConversationFlowsPage','LeadsPanel','CalendarPanel','InstantRepliesPanel'];
let query='?section=ai';
// Spec v3.1 MIG-01: what the running backend reports. Retired by default in v3.1.
let backendReadiness=new Set(['behaviour-updates-retired-v1']);
const consoleView=mount('src/components/WorkspaceConsole.jsx','WorkspaceConsole',{
 ...Object.fromEntries(panels.map(name=>[name,name])),RegionalContext:{Provider:'RegionalProvider'},useToast:()=>({toast(){}}),useWorkspaceSidebar(){},useSearchParams:()=>[new URLSearchParams(query)],currentWorkspaceSection,
 loadBackendCapabilities:async()=>backendReadiness,readinessUnreachable:()=>false,
});
const workspace={id:'synthetic',business_name:'Test workspace',status:'active'};
for(const section of workspaceSections(true)){
 query='?section='+section.id;
 tree=consoleView.render({workspace,adminMode:false});
 check(!nodes(tree).some(n=>['WorkspaceUsers','TenantAISettings','CustomerActions','SmallTalkStaffSettings','StaffControlsPanel'].includes(n.type)),'customer cannot render staff panels via query: '+section.id);
 check(nodes(tree).some(n=>n.type===(section.staff?'TelemetryDashboard':{dashboard:'TelemetryDashboard',preferences:'TenantPreferences',connections:'ConnectionsMarketplace',knowledge:'KnowledgePanel',agent:'AgentPanel',bd:'BdSetupPanel',flows:'ConversationFlowsPage',instant:'InstantRepliesPanel',crm:'CallbackCrm',leads:'LeadsInbox',calendar:'CalendarPanel',preview:'AgentPlayground',embed:'EmbedPanel',conversations:'ConversationsPanel'}[section.id])),'query renders expected customer panel: '+section.id);
}
for(const [section,panel]of [['users','WorkspaceUsers'],['ai','TenantAISettings']]){
 query='?section='+section;tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type===panel),'staff can render '+section);
}
tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type==='SmallTalkStaffSettings'),'staff see the small talk rule');
query='?section=ai';tree=consoleView.render({workspace,adminMode:true});check(nodes(tree).some(n=>n.type==='StaffControlsPanel'),'staff see the feature switches under AI & voice');
// Changed for spec v3.1 MIG-01 (the old check expected the panel unconditionally; the feature is now retired): the
// behaviour-updates panel shows only when the backend confirms the feature is on, which is the 'off' rollback stage.
query='?section=knowledge';tree=consoleView.render({workspace,adminMode:false});await Promise.resolve();tree=consoleView.render({workspace,adminMode:false});
check(!nodes(tree).some(n=>n.type==='LearningPanel')&&nodes(tree).find(n=>n.type==='KnowledgePanel').props.onSuggestions===undefined,'retired: no behaviour updates on Knowledge');
backendReadiness=new Set(['shared-coordination-v1']);const rollbackView=mount('src/components/WorkspaceConsole.jsx','WorkspaceConsole',{
 ...Object.fromEntries(panels.map(name=>[name,name])),RegionalContext:{Provider:'RegionalProvider'},useToast:()=>({toast(){}}),useWorkspaceSidebar(){},useSearchParams:()=>[new URLSearchParams(query)],currentWorkspaceSection,
 loadBackendCapabilities:async()=>backendReadiness,readinessUnreachable:()=>false});
rollbackView.render({workspace,adminMode:false});await new Promise(resolve=>setTimeout(resolve,0));tree=rollbackView.render({workspace,adminMode:false});
check(nodes(tree).some(n=>n.type==='LearningPanel'),'rollback stage: suggested improvements are on Knowledge again');
query='?section=conversations';tree=consoleView.render({workspace,adminMode:false});check(!nodes(tree).some(n=>n.type==='LearningPanel'),'Conversations no longer contains improvement controls');
check(currentWorkspaceSection('crm',false)==='leads','old callback bookmarks resolve to combined Leads area');
console.log(checks+' workspace navigation checks passed');
