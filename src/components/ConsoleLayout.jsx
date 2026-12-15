import ReleaseVersion from './ReleaseVersion';
// Build six: Detent's ICO registration in the console footer (customer portal and staff command centre).
import {ICO_NUMBER} from '@/lib/icoRegistration';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {loadBackendCapabilities} from '@/lib/backendCapabilities';
import {Link,NavLink,Outlet,useLocation} from 'react-router-dom';
import {ArrowLeft,CircleHelp,AudioLines,BookOpen,Bot,Building2,CalendarDays,Code2,GitBranch,History,LayoutDashboard,Lightbulb,ListChecks,Mail,MessageSquare,MessagesSquare,NotebookPen,Phone,Receipt,ScrollText,ShieldCheck,ShoppingBasket,UserRoundCog,Users,Zap} from 'lucide-react';
// v0.7 staff2: Command Centre customer care icons
import {Activity,LifeBuoy,SlidersHorizontal} from 'lucide-react';
// v0.7 seller: Your best seller
import {Award} from 'lucide-react';
// Listings catalogue
import {LayoutGrid} from 'lucide-react';
import {useAuth} from '@/lib/AuthContext';
import {ConsoleNavigationContext} from '@/lib/ConsoleNavigationContext';
import {PORTAL_GROUPS,SECTION_COPY,STAFF_PORTAL_GROUP,STAFF_SECTION_COPY,currentWorkspaceSection,workspaceSections,sectionEntitled} from '@/lib/workspaceNavigation';
import '@/styles/engage-portal.css';
import {markScrollCue,showCurrentSection} from '@/lib/navScrollCue';
// In-console help (09/12/2026): the Ask Detent button and side panel on every customer console screen.
import HelpLauncher from '@/components/help/HelpLauncher';
const icons={LayoutDashboard,AudioLines,BookOpen,Bot,Building2,CalendarDays,Code2,GitBranch,History,ListChecks,MessagesSquare,NotebookPen,Phone,Receipt,ShieldCheck,ShoppingBasket,UserRoundCog,Users,MessageSquare,Zap,CircleHelp};// v0.7 staff2: CircleHelp (Support); staff: Building2, NotebookPen; triggers: MessageSquare (Proactive messages); billing: Receipt; commerce: ShoppingBasket
icons.Award=Award;// v0.7 seller
icons.LayoutGrid=LayoutGrid;// listings catalogue
const statusPill=shown=>shown?(shown.customerState==='deleted'?'Deleted':shown.customerState==='suspended'?'Suspended':shown.status!=='active'?'Switched off by Detent':shown.assistantOn===false?'Switched off':'Live'):'';
export default function ConsoleLayout(){
 const {user,logout}=useAuth(),location=useLocation();
 const platformMode=location.pathname.startsWith('/admin')&&user?.role==='admin';
 const [workspace,setWorkspace]=useState(null);
 // Staff links follow what the running server reports, not the build label, so a feature the server has switched on
 // is never hidden from the menu.
 const [backend,setBackend]=useState(null);
 // L2: keep each section menu's edge fade in step with scrolling and the window size, after every navigation.
 // The current section is brought into view once per page, so a re-render never undoes someone's own scrolling.
 const shownFor=useRef('');
 useEffect(()=>{
  if(typeof document==='undefined')return undefined;
  const navs=[...document.querySelectorAll('nav.ep-nav')];
  const update=()=>navs.forEach(markScrollCue);
  const page=location.pathname+location.search;
  if(shownFor.current!==page&&navs.length&&navs.every(showCurrentSection))shownFor.current=page;
  navs.forEach(nav=>nav.addEventListener('scroll',update,{passive:true}));
  window.addEventListener('resize',update);update();
  return ()=>{navs.forEach(nav=>nav.removeEventListener('scroll',update));window.removeEventListener('resize',update);};
 });
 useEffect(()=>{if(!platformMode)return;let current=true;loadBackendCapabilities().then(next=>{if(current)setBackend(next);});return()=>{current=false;};},[platformMode]);
 // The customer sidebar keeps the last workspace it was shown, so Ask Detent (which has no workspace page) still shows
 // the workspace name and its sections.
 const [lastWorkspace,setLastWorkspace]=useState(null);
 const [settingsChoice,setSettingsChoice]=useState(null);
 const [platformChoice,setPlatformChoice]=useState(null);
 const [governanceChoice,setGovernanceChoice]=useState(null);
 const [leaving,setLeaving]=useState(false);
 const [logoutError,setLogoutError]=useState('');
 const register=useCallback(value=>{
  const entry={...value,path:location.pathname};setWorkspace(entry);setLastWorkspace(entry);
  return ()=>setWorkspace(current=>current===entry?null:current);
 },[location.pathname]);
 const context=useMemo(()=>({register}),[register]);
 const visibleWorkspace=workspace?.path===location.pathname&&(!workspace.adminMode||platformMode)?workspace:null;
 const selected=currentWorkspaceSection(new URLSearchParams(location.search).get('section'),visibleWorkspace?.adminMode);
 const signOut=async()=>{if(leaving)return;setLeaving(true);setLogoutError('');try{await logout();}catch{setLeaving(false);setLogoutError('You are still signed in. Check your connection and press '+(platformMode?'Sign out':'Log out')+' again.');}};

 if(!platformMode){
  // Customer portal (Engage v1.3 design).
  const onHelp=location.pathname==='/ask-detent';
  const shown=visibleWorkspace||(onHelp&&lastWorkspace&&!lastWorkspace.adminMode?lastWorkspace:null);
  const sections=workspaceSections(false);
  const inSettings=!onHelp&&PORTAL_GROUPS.find(group=>group.expandable).sections.includes(selected);
  const settingsOpen=settingsChoice===null?inSettings:settingsChoice;
  const copy=onHelp?SECTION_COPY.help:visibleWorkspace?SECTION_COPY[selected]:null;
  const pill=statusPill(shown);
  const portalLink=item=>{const Icon=icons[item.icon];const params=new URLSearchParams(location.pathname==='/portal'?location.search:'');params.set('section',item.id);const current=!onHelp&&selected===item.id;return <Link key={item.id} to={{pathname:'/portal',search:'?'+params.toString()}} aria-current={current?'page':undefined} aria-label={item.label} title={item.label} className="ep-nav-link"><Icon aria-hidden="true" strokeWidth={1.75}/><span>{item.label}</span></Link>;};
  return <ConsoleNavigationContext.Provider value={context}><div className="engage-portal">
   <aside className="ep-sidebar">
    <Link to="/portal" className="ep-brand" aria-label="Detent Engage dashboard"><img src="/brand/engage/engage-lockup.png" alt="Detent Engage" width="185" height="38"/></Link>
    {shown&&<p className="ep-workspace" title={shown.name}>{shown.name}</p>}
    <nav aria-label="Workspace sections" className="ep-nav">
     {/* In-console help (09/12/2026): Ask Detent is its own Help group, always visible, not inside the collapsed Settings group. */}
     {shown?[...PORTAL_GROUPS.map(group=>{const links=group.sections.map(id=>sections.find(item=>item.id===id)).filter(Boolean).filter(item=>sectionEntitled(shown.entitlements,item.id)).map(portalLink);
      return group.expandable?<div key={group.id} className="ep-nav-group"><button type="button" className="ep-settings-toggle" aria-expanded={settingsOpen} aria-controls="ep-settings-links" onClick={()=>setSettingsChoice(!settingsOpen)}>{group.label}<span aria-hidden="true">{settingsOpen?'−':'+'}</span></button><div id="ep-settings-links" hidden={!settingsOpen}>{links}</div></div>
      :<div key={group.id} className="ep-nav-group"><p className="ep-nav-label">{group.label}</p>{links}</div>;}),<div key="help" className="ep-nav-group"><p className="ep-nav-label">Help</p><NavLink to="/ask-detent" aria-label="Ask Detent" title="Ask Detent" className="ep-nav-link"><CircleHelp aria-hidden="true" strokeWidth={1.75}/><span>Ask Detent</span></NavLink></div>]
     :<div className="ep-nav-group"><NavLink to="/portal" aria-label="My workspace" title="My workspace" className="ep-nav-link"><MessageSquare aria-hidden="true" strokeWidth={1.75}/><span>My workspace</span></NavLink><NavLink to="/ask-detent" aria-label="Ask Detent" title="Ask Detent" className="ep-nav-link"><CircleHelp aria-hidden="true" strokeWidth={1.75}/><span>Ask Detent</span></NavLink></div>}
    </nav>
    <div className="ep-sidebar-foot"><ReleaseVersion/><p title={user?.email}>{user?.email}</p><p className="ep-ico mt-2 text-[10px] leading-relaxed text-[#A4B6C7]" data-testid="ico-registration">ICO registration {ICO_NUMBER}</p></div>
    <div className="ep-sidebar-art" aria-hidden="true"/>
   </aside>
   <main id="console-main" className="ep-main">
    <header className="ep-header">
     <div>{copy&&<><h1>{copy[0]}</h1><p>{copy[1]}</p></>}</div>
     <div className="ep-status">{shown&&!onHelp&&<HelpLauncher key={shown.id} workspaceId={shown.id} section={selected}/>}{shown&&<strong>{shown.name}</strong>}{pill&&<span className={'ep-pill'+(pill==='Live'?' ep-pill-live':'')}>{pill}</span>}<button type="button" className="ep-logout" onClick={signOut} disabled={leaving}>{leaving?'Logging out…':'Log out'}</button></div>
    </header>
    {logoutError&&<p role="alert" className="ep-alert">{logoutError}</p>}
    <Outlet/>
   </main>
  </div></ConsoleNavigationContext.Provider>;
 }

 // Command Centre: the same Engage shell as the customer portal. Inside a customer workspace staff get the customer's
 // own groups plus a Staff group; everywhere else they get the Command Centre links.
 const items=[{to:'/admin/connections',label:'Connections',Icon:Code2},{to:'/admin',label:'Overview',Icon:LayoutDashboard,end:true},{to:'/admin/customers',label:'Customers',Icon:Building2},{to:'/admin/sector-learning',label:'Insights',Icon:Lightbulb}];
 const platformItems=[{to:'/admin/ask-detent',label:'Ask Detent',Icon:CircleHelp},{to:'/admin/integrations',label:'OpenAI',Icon:MessageSquare,end:true},{to:'/admin/email',label:'Email',Icon:Mail},{to:'/admin/plans',label:'Plans and prices',Icon:Receipt},{to:'/admin/access',label:'Admin access',Icon:UserRoundCog},{to:'/admin/provider-rates',label:'Provider rates',Icon:ListChecks},{to:'/admin/provider-costs',label:'Provider costs',Icon:History}];
 if(import.meta.env.VITE_DEPLOYMENT_ENV==='Dev'||backend?.has('platform-guardrails-v1'))platformItems.unshift({to:'/admin/guardrails',label:'Guardrails',Icon:ShieldCheck});
 // RC2 F1: Claude only while the server's answer catalogue offers it (readiness anthropic-v1); OpenAI-only in v0.7.
 if(backend?.has('anthropic-v1'))platformItems.splice(platformItems.findIndex(item=>item.to==='/admin/integrations')+1,0,{to:'/admin/integrations/anthropic',label:'Claude',Icon:MessageSquare});
 // ElevenLabs is Dev only on the server; elsewhere its page could only show errors, so the link follows the server too.
 if(import.meta.env.VITE_DEPLOYMENT_ENV==='Dev'||backend?.has('elevenlabs-v1'))platformItems.splice(platformItems.findIndex(item=>item.to==='/admin/integrations')+(backend?.has('anthropic-v1')?2:1),0,{to:'/admin/integrations/elevenlabs',label:'ElevenLabs',Icon:MessageSquare});
 // v0.7 staff2 (support queue, operations, communications log, health and alert settings) START
 const careItems=[{to:'/admin/support',label:'Support',Icon:LifeBuoy},{to:'/admin/operations',label:'Operations',Icon:Activity},{to:'/admin/communications',label:'Communications',Icon:Mail}];
 platformItems.push({to:'/admin/care-settings',label:'Health and alerts',Icon:SlidersHorizontal});
 // v0.7 staff2 END
 const matches=item=>item.end?location.pathname===item.to:location.pathname===item.to||location.pathname.startsWith(item.to+'/');
 // v0.7 staff console: Governance holds the platform-wide staff audit log.
 const governanceItems=[{to:'/admin/audit',label:'Audit log',Icon:ScrollText}];
 const governanceOpen=governanceChoice===null?governanceItems.some(matches):governanceChoice;
 const platformSelected=platformItems.some(matches);
 const platformOpen=platformChoice===null?platformSelected:platformChoice;
 const page=[...platformItems,...governanceItems,...items,...careItems].find(matches);// v0.7 staff: governanceItems; staff2: careItems
 const ccLink=({to,label,Icon,end})=><NavLink key={to} to={to} end={end} aria-label={label} title={label} className="ep-nav-link"><Icon aria-hidden="true" strokeWidth={1.75}/><span>{label}</span></NavLink>;
 const shown=visibleWorkspace;
 const staffSections=workspaceSections(true);
 const staffLink=item=>{const Icon=icons[item.icon];const params=new URLSearchParams(location.search);params.set('section',item.id);return <Link key={item.id} to={{pathname:location.pathname,search:'?'+params.toString()}} aria-current={selected===item.id?'page':undefined} aria-label={item.label} title={item.label} className="ep-nav-link"><Icon aria-hidden="true" strokeWidth={1.75}/><span>{item.label}</span></Link>;};
 const settingsOpen=settingsChoice===null?PORTAL_GROUPS.find(group=>group.expandable).sections.includes(selected):settingsChoice;
 const copy=shown?(SECTION_COPY[selected]||STAFF_SECTION_COPY[selected]):null;
 const pill=statusPill(shown);
 return <ConsoleNavigationContext.Provider value={context}><div className="engage-portal ep-cc">
  <aside className="ep-sidebar">
   <Link to="/admin" className="ep-brand" aria-label="Command centre home"><img src="/brand/engage/engage-lockup.png" alt="Detent Engage" width="185" height="38"/></Link>
   <p className="ep-cc-label">Command centre</p>
   {shown?<>
    <nav aria-label="Command centre" className="ep-cc-back"><Link to="/admin/customers" className="ep-nav-link"><ArrowLeft aria-hidden="true" strokeWidth={1.75}/><span>Back to Command Centre</span></Link></nav>
    <p className="ep-workspace" title={shown.name}>{shown.name}</p>
    <nav aria-label="Workspace sections" className="ep-nav">
     {[...PORTAL_GROUPS,STAFF_PORTAL_GROUP].map(group=>{const links=group.sections.map(id=>staffSections.find(item=>item.id===id)).filter(Boolean).filter(item=>sectionEntitled(shown.entitlements,item.id)).map(staffLink);
      return group.expandable?<div key={group.id} className="ep-nav-group"><button type="button" className="ep-settings-toggle" aria-expanded={settingsOpen} aria-controls="ep-settings-links" onClick={()=>setSettingsChoice(!settingsOpen)}>{group.label}<span aria-hidden="true">{settingsOpen?'−':'+'}</span></button><div id="ep-settings-links" hidden={!settingsOpen}>{links}</div></div>
      :<div key={group.id} className={'ep-nav-group'+(group.id==='staff'?' ep-staff-group':'')}><p className="ep-nav-label">{group.label}</p>{links}</div>;})}
    </nav>
   </>:<nav aria-label="Command centre" className="ep-nav">
    <div className="ep-nav-group">{items.map(ccLink)}</div>
    {/* v0.7 staff2 START */}<div className="ep-nav-group"><p className="ep-nav-label">Customer care</p>{careItems.map(ccLink)}</div>{/* v0.7 staff2 END */}
    <div className="ep-nav-group"><button type="button" className="ep-settings-toggle" aria-expanded={platformOpen} aria-controls="ep-platform-links" onClick={()=>setPlatformChoice(!platformOpen)}>Platform settings<span aria-hidden="true">{platformOpen?'−':'+'}</span></button><div id="ep-platform-links" hidden={!platformOpen}>{platformItems.map(ccLink)}</div></div>
    <div className="ep-nav-group"><button type="button" className="ep-settings-toggle" aria-expanded={governanceOpen} aria-controls="ep-governance-links" onClick={()=>setGovernanceChoice(!governanceOpen)}>Governance<span aria-hidden="true">{governanceOpen?'−':'+'}</span></button><div id="ep-governance-links" hidden={!governanceOpen}>{governanceItems.map(ccLink)}</div></div>
   </nav>}
   <div className="ep-sidebar-foot"><ReleaseVersion/><p title={user?.email}>{user?.email}</p><p className="ep-ico mt-2 text-[10px] leading-relaxed text-[#A4B6C7]" data-testid="ico-registration">ICO registration {ICO_NUMBER}</p></div>
   <div className="ep-sidebar-art" aria-hidden="true"/>
  </aside>
  <main id="console-main" className="ep-main">
   <header className={'ep-header'+(shown?'':' ep-cc-header')}>
    {shown?<div><p className="ep-cc-eyebrow">Command centre · Staff view</p>{copy&&<><h1>{copy[0]}</h1><p>{copy[1]}</p></>}</div>
    :<p className="ep-cc-eyebrow">Command centre{page&&<span> · {page.label}</span>}</p>}
    <div className="ep-status">{shown&&<strong>{shown.name}</strong>}{pill&&<span className={'ep-pill'+(pill==='Live'?' ep-pill-live':'')}>{pill}</span>}<button type="button" className="ep-logout" onClick={signOut} disabled={leaving}>{leaving?'Signing out…':'Sign out'}</button></div>
   </header>
   {logoutError&&<p role="alert" className="ep-alert">{logoutError}</p>}
   <Outlet/>
  </main>
 </div></ConsoleNavigationContext.Provider>;
}
