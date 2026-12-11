import {stripHtml,indexKnowledge} from './knowledge.ts';
import {pageMeta} from './cards.ts';
import {list,discoveredPages,sourceContent,contentHash,approveSource,pageKey,sourceForPage} from './website-workflow.ts';

// Build five website imports: saveWebsitePage is the one save for a read page (single-page import, Check for updates,
// the daily check and the background site import). It returns {status,source,pages} or {status:'unreadable',error}
// and never a Response; storeWebsitePage wraps it for the request handlers. matchExisting:true (the site import) treats
// a page that is already stored (same page address, see pageKey) as a check of that source, so its id is kept and a
// change waits for approval exactly as on refresh; without it a stored page answers 'existing', as before.
export async function storeWebsitePage(base44,ws,original,page,now=new Date().toISOString()){
 const result=await saveWebsitePage(base44,ws,original,page,now);
 if(result.status==='unreadable')return Response.json({error:result.error},{status:422});
 return Response.json(result);
}
export async function saveWebsitePage(base44,ws,original,page,now=new Date().toISOString(),{matchExisting=false}={}){
 const service=base44.asServiceRole;
  const readable=stripHtml(page.html,page.url),text=readable.text.trim();
  if(text.length<40||text.length>400000){if(original)await service.entities.KnowledgeSource.update(original.id,{last_checked_at:now,refresh_error:'The page did not contain usable readable content. Existing knowledge is retained.'});return {status:'unreadable',error:'Use a page containing 40 to 400,000 readable characters.'};}
  const hash=await contentHash(text);
  // Page cards (2026-12-09): the page's title, description, image and canonical address, kept on the source. A page
  // stored before this gets them on its next refresh when its text has not changed. When the text has changed, the new
  // metadata goes on the replacement awaiting approval; the approved source keeps what was approved.
  const page_meta=pageMeta(page.html,page.url);
  const records=[];for(let offset=0;;offset+=500){const batch=list(await service.entities.KnowledgeSource.filter({workspace_id:ws.id,type:'website'},'-created_date',500,offset));records.push(...batch);if(batch.length<500)break;}
  if(!original){
   // The same page under another address form (trailing slash, fragment, tracking parameters, its canonical address).
   const duplicate=records.find(s=>s.source_url===page.url&&!s.archived)||sourceForPage(records,pageKey(page.url));
   if(duplicate&&!matchExisting)return {status:'existing',source:duplicate};
   if(duplicate)original=duplicate;
  }
  if(original){
   const oldHash=original.content_hash||await contentHash(sourceContent(list(await service.entities.KnowledgeChunk.filter({workspace_id:ws.id,source_id:original.id},'position',400))));
   await service.entities.KnowledgeSource.update(original.id,{last_checked_at:now,last_refreshed_at:now,refresh_error:'',...(oldHash===hash?{page_meta}:{})});
   if(oldHash===hash)return {status:'unchanged',source:{...original,page_meta},pages:discoveredPages(page.html,page.url)};
   const pending=records.find(s=>s.replaces_source_id===original.id&&!s.archived&&!s.approved&&s.content_hash===hash);
   if(pending){await service.entities.KnowledgeSource.update(pending.id,{page_meta});pending.page_meta=page_meta;const result=ws.auto_approve_sources===true?await approveSource(service,pending,'Automatic approval (workspace setting)'):pending;return {status:result.approved?'changed':'awaiting_approval',source:result,pages:discoveredPages(page.html,page.url)};}
  }
  const source=await indexKnowledge(base44,{...ws,auto_approve_sources:false},{
   title:readable.title||original?.title||new URL(page.url).hostname,type:'website',text,sourceUrl:page.url,pageUrls:[page.url]});
  const fields={content_hash:hash,last_checked_at:now,last_refreshed_at:now,replaces_source_id:original?.id||'',refresh_error:'',page_meta};
  await service.entities.KnowledgeSource.update(source.id,fields);
  let result={...source,...fields};
  if(ws.auto_approve_sources===true)result=await approveSource(service,result,'Automatic approval (workspace setting)');
  if(original){
   for(const other of records.filter(s=>s.replaces_source_id===original.id&&!s.approved&&!s.archived&&s.id!==source.id))
    await service.entities.KnowledgeSource.update(other.id,{archived:true,approved:false});
  }
  return {status:original?'changed':'imported',source:result,pages:discoveredPages(page.html,page.url)};
}
