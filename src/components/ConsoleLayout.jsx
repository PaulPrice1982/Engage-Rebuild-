import ReleaseVersion from './ReleaseVersion';
import {useCallback,useEffect,useMemo,useState} from 'react';
import {loadBackendCapabilities} from '@/lib/backendCapabilities';
import {Link,NavLink,Outlet,useLocation} from 'react-router-dom';
import {CircleHelp,AudioLines,BookOpen,Bot,Building2,CalendarDays,ChevronDown,Code2,GitBranch,History,LayoutDashboard,Lightbulb,ListChecks,LogOut,Mail,Menu,MessageSquare,MessagesSquare,Phone,ShieldCheck,UserRoundCog,Users,Zap} from 'lucide-react';
import {useAuth} from '@/lib/AuthContext';
import {ConsoleNavigationContext} from '@/lib/ConsoleNavigationContext';
import {ADMIN_WORKSPACE_GROUPS,PORTAL_GROUPS,SECTION_COPY,currentWorkspaceSection,workspaceSections} from '@/lib/workspaceNavigation';
import '@/styles/engage-portal.css';
import BrandMark from './BrandMark';
const icons={LayoutDashboard,AudioLines,BookOpen,Bot,CalendarDays,Code2,GitBranch,History,ListChecks,MessagesSquare,Phone,UserRoundCog,Users,Zap};
const itemClass=active=>'flex items-center justify-center gap-3 rounded-md border-l-2 px-2 py-2.5 text-sm transition-colors md:justify-start md:px-4 '+(active?'border-[#F4A23B] bg-[#16283B] text-white':'border-transparent text-[#A4B6C7] hover:bg-[#16283B] hover:text-white');
export default function ConsoleLayout(){
 const {user,logout}=useAuth(),location=useLocation();
 const platformMode=location.pathname.startsWith('/admin')&&user?.role==='admin';
 const [workspace,setWorkspace]=useState(null);
 const [menuOpen,setMenuOpen]=useState(false);
 // Staff links follow what the running server reports, not the build label, so a feature the server has switched on
 // is never hidden from the menu.
 const [backend,setBackend]=useState(null);
 useEffect(()=>{if(!platformMode)return;let current=true;loadBackendCapabilities().then(next=>{if(current)setBackend(next);});return()=>{current=false;};},[platformMode]);
 // The customer sidebar keeps the last workspace it was shown, so Ask Detent (which has no workspace page) still shows
 // the workspace name and its sections.
 const [lastWorkspace,setLastWorkspace]=useState(null);
 const [settingsChoice,setSettingsChoice]=useState(null);
 const [leaving,setLeaving]=useState(false);
 const [logoutError,setLogoutError]=useState('');
 const register=useCallback(value=>{
  const entry={...value,path:location.pathname};setWorkspace(entry);setLastWorkspace(entry);
  return ()=>setWorkspace(current=>current===entry?null:current);
 },[location.pathname]);
 const context=useMemo(()=>({register}),[register]);
 const visibleWorkspace=workspace?.path===location.pathname&&(!workspace.adminMode||platformMode)?workspace:null;
 const selected=currentWorkspaceSection(new URLSearchParams(location.search).get('section'),visibleWorkspace?.adminMode);
 const items=[{to:'/admin/connections',label:'Connections',Icon:Code2},{to:'/admin',label:'Overview',Icon:LayoutDashboard,end:true},{to:'/admin/customers',label:'Customers',Icon:Building2},{to:'/admin/sector-learning',label:'Insights',Icon:Lightbulb}];
 const platformItems=[{to:'/admin/ask-detent',label:'Ask Detent',Icon:CircleHelp},{to:'/admin/integrations',label:'OpenAI',Icon:MessageSquare,end:true},{to:'/admin/integrations/anthropic',label:'Claude',Icon:MessageSquare},{to:'/admin/integrations/elevenlabs',label:'ElevenLabs',Icon:MessageSquare},{to:'/admin/email',label:'Email',Icon:Mail},{to:'/admin/access',label:'Admin access',Icon:UserRoundCog}];
 if(import.meta.env.VITE_DEPLOYMENT_ENV==='Dev'||backend?.has('platform-guardrails-v1'))platformItems.unshift({to:'/admin/guardrails',label:'Guardrails',Icon:ShieldCheck});
 const platformSelected=platformItems.some(item=>item.end?location.pathname===item.to:location.pathname.startsWith(item.to));
 const labelClass=menuOpen?'inline':'hidden md:inline';
 const renderPlatformLink=({to,label,Icon,end})=><NavLink key={to} to={to} end={end} onClick={()=>setMenuOpen(false)} aria-label={label} title={label} className={({isActive})=>itemClass(isActive)}><Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75}/><span className={labelClass}>{label}</span></NavLink>;
 const renderWorkspaceLink=item=>{const Icon=icons[item.icon],label=platformMode?({agent:'Appearance',bd:'Setup',users:'Team',preview:'Test',embed:'Install'}[item.id]||item.label):item.label;const params=new URLSearchParams(location.search);params.set('section',item.id);return <Link key={item.id} onClick={()=>setMenuOpen(false)} to={{pathname:location.pathname,search:'?'+params.toString()}} aria-current={selected===item.id?'page':undefined} aria-label={label} title={label} className={itemClass(selected===item.id)}><Icon className="h-[18px] w-[18px] shrink-0" strokeWidth={1.75}/><span className={labelClass}>{label}</span></Link>;};
 const groupClass='group rounded-md';
 const summaryClass='flex cursor-pointer list-none items-center justify-center gap-3 rounded-md px-2 py-2.5 text-sm text-[#A4B6C7] hover:bg-[#16283B] hover:text-white md:justify-start md:px-4 [&::-webkit-details-marker]:hidden';
 const arrow=<ChevronDown aria-hidden="true" className={'ml-auto h-3.5 w-3.5 shrink-0 transition-transform group-open:rotate-180 '+labelClass}/>;

 if(!platformMode){
  // Customer portal (Engage v1.3 design). The Command Centre below keeps its own layout.
  const onHelp=location.pathname==='/ask-detent';
  const shown=visibleWorkspace||(onHelp&&lastWorkspace&&!lastWorkspace.adminMode?lastWorkspace:null);
  const sections=workspaceSections(false);
  const inSettings=onHelp||PORTAL_GROUPS.find(group=>group.expandable).sections.includes(selected);
  const settingsOpen=settingsChoice===null?inSettings:settingsChoice;
  const copy=onHelp?SECTION_COPY.help:visibleWorkspace?SECTION_COPY[selected]:null;
  const pill=shown?(shown.customerState==='deleted'?'Deleted':shown.customerState==='suspended'?'Suspended':shown.status==='active'?'Live':'Assistant paused'):'';
  const signOut=async()=>{if(leaving)return;setLeaving(true);setLogoutError('');try{await logout();}catch{setLeaving(false);setLogoutError('You are still signed in. Check your connection and press Log out again.');}};
  const portalLink=item=>{const Icon=icons[item.icon];const params=new URLSearchParams(location.pathname==='/portal'?location.search:'');params.set('section',item.id);const current=!onHelp&&selected===item.id;return <Link key={item.id} to={{pathname:'/portal',search:'?'+params.toString()}} aria-current={current?'page':undefined} aria-label={item.label} title={item.label} className="ep-nav-link"><Icon aria-hidden="true" strokeWidth={1.75}/><span>{item.label}</span></Link>;};
  return <ConsoleNavigationContext.Provider value={context}><div className="engage-portal">
   <aside className="ep-sidebar">
    <Link to="/portal" className="ep-brand" aria-label="Detent Engage dashboard"><img src="/brand/engage/engage-lockup.png" alt="Detent Engage" width="185" height="38"/></Link>
    {shown&&<p className="ep-workspace" title={shown.name}>{shown.name}</p>}
    <nav aria-label="Workspace sections" className="ep-nav">
     {shown?PORTAL_GROUPS.map(group=>{const links=group.sections.map(id=>sections.find(item=>item.id===id)).filter(Boolean).map(portalLink);const help=group.expandable&&<NavLink key="help" to="/ask-detent" aria-label="Ask Detent" title="Ask Detent" className="ep-nav-link"><CircleHelp aria-hidden="true" strokeWidth={1.75}/><span>Ask Detent</span></NavLink>;
      return group.expandable?<div key={group.id} className="ep-nav-group"><button type="button" className="ep-settings-toggle" aria-expanded={settingsOpen} aria-controls="ep-settings-links" onClick={()=>setSettingsChoice(!settingsOpen)}>{group.label}<span aria-hidden="true">{settingsOpen?'\u2212':'+'}</span></button><div id="ep-settings-links" hidden={!settingsOpen}>{links}{help}</div></div>
      :<div key={group.id} className="ep-nav-group"><p className="ep-nav-label">{group.label}</p>{links}</div>;})
     :<div className="ep-nav-group"><NavLink to="/portal" aria-label="My workspace" title="My workspace" className="ep-nav-link"><MessageSquare aria-hidden="true" strokeWidth={1.75}/><span>My workspace</span></NavLink><NavLink to="/ask-detent" aria-label="Ask Detent" title="Ask Detent" className="ep-nav-link"><CircleHelp aria-hidden="true" strokeWidth={1.75}/><span>Ask Detent</span></NavLink></div>}
    </nav>
    <div className="ep-sidebar-foot"><ReleaseVersion/><p title={user?.email}>{user?.email}</p></div>
    <div className="ep-sidebar-art" aria-hidden="true"/>
   </aside>
   <main id="console-main" className="ep-main">
    <header className="ep-header">
     <div>{copy&&<><h1>{copy[0]}</h1><p>{copy[1]}</p></>}</div>
     <div className="ep-status">{shown&&<strong>{shown.name}</strong>}{pill&&<span className={'ep-pill'+(pill==='Live'?' ep-pill-live':'')}>{pill}</span>}<button type="button" className="ep-logout" onClick={signOut} disabled={leaving}>{leaving?'Logging out\u2026':'Log out'}</button></div>
    </header>
    {logoutError&&<p role="alert" className="ep-alert">{logoutError}</p>}
    <Outlet/>
   </main>
  </div></ConsoleNavigationContext.Provider>;
 }
 return <ConsoleNavigationContext.Provider value={context}><div className="min-h-screen bg-background"><div className="mx-auto flex min-h-screen w-full max-w-[1600px]">
 {menuOpen&&<div aria-hidden="true" className="w-[72px] shrink-0 md:hidden"/>}
 <aside className={"detent-rail top-0 flex h-dvh shrink-0 flex-col overflow-y-auto bg-[#0E1B2A] px-2 py-5 text-white md:sticky md:w-60 md:px-4 "+(menuOpen?"fixed left-0 z-40 w-60 md:z-auto":"sticky w-[72px]")}>
  <button type="button" className="mb-4 flex items-center justify-center gap-2 rounded border border-[#243A52] p-2 text-sm md:hidden" aria-label="Toggle menu" aria-expanded={menuOpen} onClick={()=>setMenuOpen(value=>!value)}><Menu className="h-5 w-5"/>{menuOpen&&<span>Menu</span>}</button>
  <Link to={platformMode?'/admin':'/portal'} aria-label={platformMode?'Command centre home':'My workspace'} className="mb-6 block px-1"><span className="hidden md:block"><BrandMark size="sm" inverted/></span><span aria-hidden="true" className="block text-center text-2xl font-semibold md:hidden">D</span></Link>
  <p className="mb-3 hidden px-4 text-[10px] uppercase tracking-[.18em] text-[#A4B6C7] md:block">{platformMode?'Command centre':'Your workspace'}</p>
  {platformMode&&<nav aria-label="Command centre" className="flex flex-col gap-1">{items.map(renderPlatformLink)}
   <details key={'platform-'+platformSelected} open={platformSelected} className={groupClass}><summary aria-label="Platform settings" title="Platform settings" className={summaryClass}><UserRoundCog className="h-[18px] w-[18px] shrink-0"/><span className={labelClass}>Platform</span>{arrow}</summary><div className="ml-1 space-y-1 border-l border-[#243A52] py-1 md:ml-6">{platformItems.map(renderPlatformLink)}</div></details>
  </nav>}
  {visibleWorkspace&&<nav aria-label="Workspace sections" className={'flex flex-col gap-1 '+(platformMode?'mt-5 border-t border-[#243A52] pt-4':'')}><p className="mb-2 hidden truncate px-4 text-xs text-[#A4B6C7] md:block" title={visibleWorkspace.name}>{visibleWorkspace.name}</p>
   {platformMode?ADMIN_WORKSPACE_GROUPS.map(group=>{const Icon=icons[group.icon],active=group.sections.includes(selected);return <details key={group.id+'-'+selected} open={active} className={groupClass}><summary aria-label={group.label+' sections'} title={group.label} className={summaryClass}><Icon className="h-[18px] w-[18px] shrink-0"/><span className={labelClass}>{group.label}</span>{arrow}</summary><div className="ml-1 space-y-1 border-l border-[#243A52] py-1 md:ml-6">{group.sections.map(id=>workspaceSections(visibleWorkspace.adminMode).find(item=>item.id===id)).filter(Boolean).map(renderWorkspaceLink)}</div></details>;}):workspaceSections(visibleWorkspace.adminMode).map(renderWorkspaceLink)}
  </nav>}
  {!platformMode&&!visibleWorkspace&&<NavLink to="/portal" aria-label="My workspace" title="My workspace" className={({isActive})=>itemClass(isActive)}><MessageSquare className="h-[18px] w-[18px] shrink-0"/><span className={menuOpen?"inline":"hidden md:inline"}>My workspace</span></NavLink>}
  {!platformMode&&<NavLink to="/ask-detent" aria-label="Ask Detent" title="Ask Detent" onClick={()=>setMenuOpen(false)} className={({isActive})=>itemClass(isActive)+' mt-4'}><CircleHelp className="h-[18px] w-[18px] shrink-0"/><span className={labelClass}>Ask Detent</span></NavLink>}
  <div className="mt-auto border-t border-[#243A52] px-2 pt-5 md:px-3"><ReleaseVersion/><p className="mt-5 hidden truncate text-xs text-[#A4B6C7] md:block" title={user?.email}>{user?.email}</p><button type="button" aria-label="Sign out" title="Sign out" className="mt-4 flex w-full items-center justify-center gap-2 text-xs text-[#A4B6C7] hover:text-white md:justify-start" onClick={()=>logout()}><LogOut className="h-4 w-4 shrink-0"/><span className={menuOpen?"inline":"hidden md:inline"}>Sign out</span></button></div>
 </aside><main id="console-main" className="min-w-0 flex-1 px-4 py-7 md:px-8 lg:px-10 lg:py-10"><Outlet/></main></div></div></ConsoleNavigationContext.Provider>;
}
