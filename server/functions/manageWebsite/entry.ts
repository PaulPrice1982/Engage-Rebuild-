import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {fetchWebsite,websiteUrl} from '../../shared/website.ts';
import {discoveredPages} from '../../shared/website-workflow.ts';
import {storeWebsitePage} from '../../shared/website-refresh.ts';
export default async function(req){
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
  return storeWebsitePage(base44,ws,original,page,now);
 }catch{return Response.json({error:'Website operation failed. Your existing knowledge has been retained.'},{status:500});}
}
