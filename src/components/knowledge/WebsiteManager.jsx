import {useEffect,useState} from 'react';
import {readPublicPageInBrowser} from '@/lib/read-public-page';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {useRangeSelection} from '@/hooks/useRangeSelection';
export default function WebsiteManager({workspace,sources,onSaved,onBusyChange=undefined}){
 const [url,setUrl]=useState(''),[pages,setPages]=useState([]),[selected,setSelected]=useState([]),[busy,setBusy]=useState(false),[log,setLog]=useState([]),[error,setError]=useState('');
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
 const run=async(action,items)=>{
  setBusy(true);setError('');setLog([]);
  try{for(let i=0;i<items.length;i++){
   const item=items[i];setLog(prev=>[...prev,{url:item.url||item.source_url,status:'Reading…',key:i}]);
   try{const result=await call(action==='refresh'?{action,sourceId:item.id}:{action,url:item.url});
    setLog(prev=>prev.map(row=>row.key===i?{...row,status:result.status}:row));
    if(action==='refresh'&&result.pages){const known=new Set(sources.filter(s=>!s.archived).map(s=>s.source_url));const discovered=result.pages.filter(p=>!known.has(p.url));setPages(old=>[...new Map([...old,...discovered].map(p=>[p.url,p])).values()].slice(0,200));}
   }catch(e){setLog(prev=>prev.map(row=>row.key===i?{...row,status:e?.response?.data?.error||'Failed. Retry this page.'}:row));}
  }}finally{setBusy(false);await onSaved();setSelected([]);}
 };
 const live=sources.filter(s=>s.type==='website'&&!s.archived&&!s.replaces_source_id);
 const current=sources.filter(s=>s.type==='website'&&!s.archived&&s.approved);
 const refresh=[...new Map([...live,...current].map(s=>[s.source_url,s])).values()];
 return <section className="space-y-4 rounded-lg border bg-card p-4">
  <div className="flex flex-wrap justify-between gap-3"><div><h3 className="font-semibold">Website pages</h3><p className="mt-1 text-sm text-muted-foreground">Imported pages are checked daily. Add pages or check now.</p></div><Button variant="outline" disabled={busy||!refresh.length} onClick={()=>run('refresh',refresh)}>Check for updates ({refresh.length})</Button></div>
  <div className="flex flex-wrap gap-2"><Input className="min-w-0 flex-1 basis-48" aria-label="Website or sitemap address" autoComplete="off" value={url} onChange={e=>setUrl(e.target.value)} placeholder="https://yourbusiness.com/sitemap.xml" disabled={busy}/><Button disabled={busy||!url.trim()} onClick={()=>discover()}>Discover pages</Button></div>
  <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">How website imports work</summary><p className="mt-2">Import up to 200 links at a time. Pages are read through Jina Reader; availability and rate limits apply. Imported pages are checked automatically every 24 hours while the Dev service is running. Missed checks are picked up after restart. Check for updates runs a manual check and finds new links. Expand sitemaps to find more pages. {workspace.auto_approve_sources?'Automatic approval is on.':'Changes need approval; your current approved version stays available.'}</p></details>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!!pages.length&&<><div className="flex flex-wrap items-center gap-3 text-sm"><label className="flex gap-2"><input type="checkbox" disabled={busy} checked={selected.length>0&&selected.length===pages.filter(p=>!p.sitemap).length} onChange={e=>setSelected(e.target.checked?pages.filter(p=>!p.sitemap).map(p=>p.url):[])}/>Select all pages</label><span>{selected.length} selected</span><span className="sr-only" aria-live="polite" data-range-announcer="">{range.announcement}</span><Button disabled={busy||!selected.length} onClick={()=>run('import',pages.filter(p=>selected.includes(p.url)))}>Import selected</Button></div>
   <ul className="max-h-64 divide-y overflow-auto rounded border px-3">{pages.map(p=><li key={p.url} className="flex items-center gap-3 py-3 text-sm">{!p.sitemap&&<input type="checkbox" aria-label={'Select '+p.title} disabled={busy} checked={selected.includes(p.url)} {...range.input(p.url,pageIds)}/>}<div className="min-w-0 flex-1"><p>{p.title}</p><p className="break-all text-xs text-muted-foreground">{p.url}</p></div>{p.sitemap&&<Button variant="outline" size="sm" disabled={busy} onClick={()=>discover(p.url,true)}>Expand sitemap</Button>}</li>)}</ul></>}
  {busy&&<p role="status" className="text-sm">Working… Keep this panel open until the selected pages finish.</p>}
  {!!log.length&&<ul aria-live="polite" className="max-h-56 space-y-2 overflow-auto text-xs">{log.map(row=><li key={row.key} className="break-all">{row.url}: {row.status}</li>)}</ul>}
 </section>;
}
