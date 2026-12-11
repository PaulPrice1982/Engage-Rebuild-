import {useCallback,useEffect,useRef,useState} from 'react';
import {readPublicPageInBrowser} from '@/lib/read-public-page';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {useRangeSelection} from '@/hooks/useRangeSelection';
// Build five website imports: a whole site, the selected pages and Check for updates run as one background job on the
// server (manageWebsite crawl, import_pages, refresh_all). This panel only starts the job and shows its progress, read
// from manageJobs, so it can be closed and reopened, and staff in the Command Centre see the same job.
const newRequestId=()=>(globalThis.crypto?.randomUUID?.()||String(Date.now())+Math.random().toString(16).slice(2)).replace(/-/g,'');
const STATE={queued:'Waiting to start',processing:'Reading pages',cancelling:'Stopping after the current page',ready:'Finished',partly_failed:'Finished with problems',failed:'Stopped',cancelled:'Cancelled'};
const MODE={site:'Website import',pages:'Selected pages',refresh:'Check for updates'};
const OUTCOME={imported:'added, awaiting approval',updated:'updated and in use',awaiting_approval:'changed, waiting for approval (the approved version stays in use)',unchanged:'no change',skipped:'skipped',refused:'refused',failed:'could not be read (Retry reads it again)',duplicate:'same page as another address',sitemap:'sitemap read for links'};
const REASON={robots:'the site\'s robots.txt asks us not to read it',robots_unreadable:'robots.txt could not be read, so only the start page was read',other_site:'it leads to another website',removed:'the source was removed'};
// QA-3: what each number means, so a change waiting for approval never reads as live.
const plural=(n,one,many)=>n+' '+(n===1?one:many);
function importSummary(counts={}){
 const parts=[plural(counts.imported||0,'page added','pages added'),plural(counts.updated||0,'page updated and in use','pages updated and in use'),plural(counts.unchanged||0,'page with no change','pages with no change')];
 if(counts.duplicates)parts.push(plural(counts.duplicates,'duplicate address','duplicate addresses'));
 if(counts.skipped)parts.push(plural(counts.skipped,'page skipped','pages skipped'));
 if(counts.refused)parts.push(plural(counts.refused,'address refused (not a public website)','addresses refused (not a public website)'));
 if(counts.failed)parts.push(plural(counts.failed,'page could not be read','pages could not be read'));
 let text=plural(counts.pages_read||0,'page read','pages read')+': '+parts.join(', ')+'.';
 if(counts.awaiting_approval)text+=' '+plural(counts.awaiting_approval,'changed page is','changed pages are')+' waiting for approval; the approved version stays in use until you approve.';
 return text;
}
const PAGE_CHOICES=[25,50,100,200];
const later=(fn,ms)=>globalThis.setTimeout?.(fn,ms),stop=id=>{if(id)globalThis.clearTimeout?.(id);};
export default function WebsiteManager({workspace,sources,onSaved,onBusyChange=undefined}){
 const [url,setUrl]=useState(''),[pages,setPages]=useState([]),[selected,setSelected]=useState([]),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [site,setSite]=useState(''),[maxPages,setMaxPages]=useState(50),[job,setJob]=useState(null),[notice,setNotice]=useState('');
 const timer=useRef(null),finished=useRef(new Set()),saved=useRef(onSaved);
 saved.current=onSaved;
 const running=!!job&&['queued','processing','cancelling'].includes(job.state);
 useEffect(()=>{onBusyChange?.(busy);return ()=>onBusyChange?.(false);},[busy,onBusyChange]);
 const pageIds=pages.filter(p=>!p.sitemap).map(p=>p.url),range=useRangeSelection({selected,setSelected,resetKey:pageIds.length});
 const call=async body=>{
  const address=body.url||sources.find(s=>s.id===body.sourceId)?.source_url;
  let extracted={};
  if(address){try{const page=await readPublicPageInBrowser(address);extracted={content:page.text,title:page.title};}catch{/* Server extraction can use the configured dedicated Reader key. */}}
  return (await base44.functions.invoke('manageWebsite',{workspaceId:workspace.id,...body,...extracted})).data;
 };
 const discover=async(address=url,expand=false)=>{
  setBusy(true);setError('');
  try{const data=await call({action:'discover',url:address});setPages(old=>expand?[...new Map([...old,...data.pages].map(p=>[p.url,p])).values()].slice(0,200):data.pages);setSelected([]);}
  catch(e){setError(e?.response?.data?.error||'Discovery failed. Try a sitemap address or use single-page import.');}
  finally{setBusy(false);}
 };
 const poll=useCallback(async()=>{
  stop(timer.current);
  try{
   const data=(await base44.functions.invoke('manageJobs',{workspaceId:workspace.id,action:'list',recent:true,types:['website_import']})).data;
   const latest=(data.jobs||[])[0]||null;setJob(latest);
   if(latest&&['ready','partly_failed','failed','cancelled'].includes(latest.state)&&!finished.current.has(latest.id)){finished.current.add(latest.id);await saved.current?.();}
   if(data.poll_after_ms)timer.current=later(poll,data.poll_after_ms);
  }catch{timer.current=later(poll,10000);}
 },[workspace.id]);
 useEffect(()=>{poll();return ()=>stop(timer.current);},[poll]);
 const start=async body=>{
  setBusy(true);setError('');setNotice('');
  try{
   const data=(await base44.functions.invoke('manageWebsite',{workspaceId:workspace.id,requestId:newRequestId(),...body})).data;
   finished.current.delete(data.job?.id);
   setNotice(data.duplicate?'A website job is already running for this workspace. Its progress is shown below.':'Started. You can close this window; the import carries on and its progress is shown here.');
   setSelected([]);await poll();
  }catch(e){setError(e?.response?.data?.error||'The import could not be started. Check the address and try again.');}
  finally{setBusy(false);}
 };
 const act=async action=>{
  if(!job)return;setError('');
  try{await base44.functions.invoke('manageJobs',{workspaceId:workspace.id,action,jobId:job.id});await poll();}
  catch(e){setError(e?.response?.data?.error||'That did not work. Try again.');}
 };
 const live=sources.filter(s=>s.type==='website'&&!s.archived&&!s.replaces_source_id);
 const current=sources.filter(s=>s.type==='website'&&!s.archived&&s.approved);
 const refresh=[...new Map([...live,...current].map(s=>[s.source_url,s])).values()];
 const result=job?.result,counts=result?.counts||{},retrieval=result?.retrieval;
 const missed=(retrieval?.pages||[]).filter(p=>!p.found);
 // Between two pages a site import waits in the queue (it gives its job lane back); it is still reading.
 const stateLabel=job&&job.state==='queued'&&job.progress.done>0?'Reading pages':STATE[job?.state]||job?.state;
 return <section className="space-y-4 rounded-lg border bg-card p-4">
  <div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">Website pages</h3><p className="mt-1 text-sm text-muted-foreground">Imported pages are checked daily. Add pages or check now.</p></div><Button variant="outline" disabled={busy||running||!refresh.length} onClick={()=>start({action:'refresh_all'})}>Check for updates ({refresh.length})</Button></div>
  <div className="space-y-2"><p className="text-sm font-medium">Import a whole website</p>
   <div className="flex flex-wrap gap-2"><Input className="min-w-0 flex-1 basis-48" aria-label="Website address to import" autoComplete="off" value={site} onChange={e=>setSite(e.target.value)} placeholder="https://yourbusiness.com" disabled={busy||running}/>
    <label className="flex items-center gap-2 text-sm">Up to<select aria-label="Most pages to read" className="rounded-sm border bg-background p-2" value={maxPages} disabled={busy||running} onChange={e=>setMaxPages(Number(e.target.value))}>{PAGE_CHOICES.map(n=><option key={n} value={n}>{n} pages</option>)}</select></label>
    <Button disabled={busy||running||!site.trim()} onClick={()=>start({action:'crawl',url:site,maxPages})}>Import website</Button></div>
   <p className="text-xs text-muted-foreground">Engage follows links on this website only, reads one page every 2 seconds (longer if the site asks), and skips anything the site&apos;s robots.txt asks us not to read. The same page is never added twice.</p>
  </div>
  {notice&&<p role="status" className="text-sm">{notice}</p>}
  {job&&<div aria-label="Website import progress" className="space-y-2 rounded border p-3 text-sm">
   <div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{MODE[result?.mode]||'Website import'}: {stateLabel}{job.waiting_long?' (taking longer than usual)':''}</p>
    <div className="flex gap-2">{job.can_cancel&&<Button size="sm" variant="outline" onClick={()=>act('cancel')}>Cancel</Button>}{job.can_retry&&<Button size="sm" variant="outline" onClick={()=>act('retry')}>Retry</Button>}{job.can_remove&&<Button size="sm" variant="ghost" onClick={()=>act('remove')}>Remove</Button>}</div></div>
   <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={job.progress.percent} className="h-2 overflow-hidden rounded bg-muted"><div className="h-full bg-primary" style={{width:job.progress.percent+'%'}}/></div>
   {running?<p className="break-all text-xs text-muted-foreground">{job.progress.done} of {job.progress.total} pages read{job.stage&&job.stage!=='starting'?' · '+job.stage:''}</p>
    :result&&<p className="text-xs text-muted-foreground">{importSummary(counts)}{result.cap_reached?' The page limit was reached; '+result.not_read+' more pages were found but not read.':''}{result.robots==='robots_unreadable'?' The site\'s robots.txt could not be read, so only the start page was read.':''}</p>}
   {job.error&&<p className="text-xs text-destructive">{job.error}</p>}
   {retrieval?.checked>0&&<div aria-label="Findability check"><p className="text-xs">Findability check: {retrieval.found} of {retrieval.checked} new or changed pages are found when the assistant is asked the page&apos;s own title or heading{retrieval.found<retrieval.checked?'.':', so each can be used once approved.'}</p>
    {missed.length>0&&<ul className="mt-1 list-disc pl-5 text-xs text-muted-foreground">{missed.slice(0,20).map(p=><li key={p.source_id} className="break-all">{p.title||p.url}: not found for “{p.query||p.title}”. Check the page has readable text about its title.</li>)}</ul>}</div>}
   {result?.pages?.length>0&&<details><summary className="cursor-pointer text-xs">Page by page ({result.pages.length})</summary><ul className="mt-2 max-h-56 space-y-1 overflow-auto text-xs">{result.pages.map((p,i)=><li key={p.url+i} className="break-all">{p.url}: {p.outcome==='imported'&&p.approved?'added and in use':OUTCOME[p.outcome]||p.outcome}{p.reason?' ('+(REASON[p.reason]||p.reason)+')':''}</li>)}</ul></details>}
  </div>}
  <div className="flex flex-wrap gap-2"><Input className="min-w-0 flex-1 basis-48" aria-label="Website or sitemap address" autoComplete="off" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://yourbusiness.com/sitemap.xml" disabled={busy}/><Button disabled={busy||!url.trim()} onClick={()=>discover()}>Discover pages</Button></div>
  <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">How website imports work</summary><p className="mt-2">Imports run in the background, up to 200 pages at a time, one website job at a time. Pages are read through Jina Reader; availability and rate limits apply. Only public website addresses are read, and redirects to private addresses are refused. Imported pages are checked automatically every 24 hours while the Dev service is running. Check for updates checks up to 1,000 imported pages now. Whole-site imports are much quicker when Detent has set the reader service key. {workspace.auto_approve_sources?'Automatic approval is on.':'New and changed pages need approval; your current approved version stays in use until then.'}</p></details>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!!pages.length&&<><div className="flex flex-wrap items-center gap-3 text-sm"><label className="flex gap-2"><input type="checkbox" disabled={busy} checked={selected.length>0&&selected.length===pages.filter(p=>!p.sitemap).length} onChange={e=>setSelected(e.target.checked?pages.filter(p=>!p.sitemap).map(p=>p.url):[])}/>Select all pages</label><span role="status" data-selected-count="">{selected.length} selected</span><Button disabled={busy||running||!selected.length} onClick={()=>start({action:'import_pages',urls:selected})}>Import selected</Button></div>
   <ul className="max-h-64 divide-y overflow-auto rounded border px-3">{pages.map(p=><li key={p.url} className="flex items-center gap-3 py-3 text-sm">{!p.sitemap&&<input type="checkbox" aria-label={'Select '+p.title} disabled={busy} checked={selected.includes(p.url)} {...range.input(p.url,pageIds)}/>}<div className="min-w-0 flex-1"><p>{p.title}</p><p className="break-all text-xs text-muted-foreground">{p.url}</p></div>{p.sitemap&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>discover(p.url,true)}>Expand sitemap</Button>}</li>)}</ul></>}
 </section>;
}
