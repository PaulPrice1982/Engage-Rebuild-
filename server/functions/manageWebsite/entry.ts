import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {fetchWebsite,websiteUrl} from '../../shared/website.ts';
import {discoveredPages} from '../../shared/website-workflow.ts';
import {storeWebsitePage} from '../../shared/website-refresh.ts';
// Build five website imports: 'crawl' (a whole site from one address), 'import_pages' (the selected pages) and
// 'refresh_all' (Check for updates) only check the request and queue a background job; the pages are read by the worker
// (shared/website-import.ts). Progress, cancel and retry use manageJobs like every other background job. One website
// job runs per workspace at a time: asking again while one is waiting or running returns that job. The job modules are
// loaded only for these actions, so discovery and single-page actions load exactly what they did before.
export default async function(req,{enqueue=null}:{enqueue?:any}={}){
 try {
  const base44=createClientFromRequest(req), user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  const body=await req.json(), auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const ws=auth.workspace,service=base44.asServiceRole,now=new Date().toISOString();
  const raw=String(body.url||'').trim(), url=raw&&!/^https?:\/\//i.test(raw)?'https://'+raw:raw;
  const supplied=String(body.content||'').trim();
  if(supplied.length>400000)return Response.json({error:'Use a smaller page (maximum 400,000 characters).'},{status:400});
  const readPage=async address=>{
   if(!supplied)return fetchWebsite(address);
   const escape=value=>String(value||'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
   return {url:websiteUrl(address).href,html:'<title>'+escape(body.title||new URL(address).hostname)+'</title><main>'+escape(supplied)+'</main>'};
  };
  if(['crawl','import_pages','refresh_all'].includes(body.action)){
   const [{enqueueJob},{importRequest,WEBSITE_IMPORT},{recordStaffAudit}]=await Promise.all([import('../../shared/jobs.ts'),import('../../shared/website-import.ts'),import('../../shared/staff-audit.ts')]);
   const checked=importRequest(body);
   if(checked.error)return Response.json({error:checked.error},{status:400});
   const {job,duplicate}=await (enqueue||enqueueJob)({workspace:ws,user,type:WEBSITE_IMPORT,requestId:String(body.requestId||'').slice(0,80),payload:checked.payload,total:checked.total});
   if(user?.role==='admin'&&!duplicate)await recordStaffAudit(service,{workspaceId:ws.id,actor:String(user.email||''),action:'knowledge.import_website',after:{job:job.id,mode:checked.payload.mode,url:checked.payload.start_url||'',pages:checked.payload.urls?.length||0},reason:'Website import started on the customer\'s behalf'}).catch(()=>{});
   return Response.json({job,duplicate},{status:duplicate?200:202});
  }
  if(body.action==='discover'){
   const page=await readPage(websiteUrl(url).href);
   return Response.json({pages:discoveredPages(page.html,page.url),limit:200,
    note:'Discovery reads this page or sitemap only. Expand a discovered sitemap to find more pages. Only selected pages are imported.'});
  }
  let original=null;
  if(body.action==='refresh'){
   original=await service.entities.KnowledgeSource.get(String(body.sourceId||'')).catch(()=>null);
   if(!original||original.workspace_id!==ws.id||original.type!=='website'||original.archived)return Response.json({error:'Website source not found.'},{status:404});
  }else if(body.action!=='import')return Response.json({error:'Unknown website action.'},{status:400});
  let page;
  try {page=await readPage(websiteUrl(original?.source_url||url).href);}
  catch {
   if(original)await service.entities.KnowledgeSource.update(original.id,{last_checked_at:now,refresh_error:'Could not extract this public page. Retry shortly; the existing knowledge is retained.'});
   return Response.json({error:'Could not extract this public page. It may block extraction or the service may be rate limited. Retry shortly or use single-page pasted content.'},{status:422});
  }
  // Build five: the same workspace lock as the website import job and the daily check (one source per page).
  const pagesLock=service.exclusive||service.atomic,lock=typeof pagesLock==='function'?pagesLock:(_key,run)=>run();
  return lock('website-pages:'+ws.id,()=>storeWebsitePage(base44,ws,original,page,now));
 }catch{return Response.json({error:'Website operation failed. Your existing knowledge has been retained.'},{status:500});}
}
