import {stripHtml,indexKnowledge} from './knowledge.ts';
import {pageMeta} from './cards.ts';
import {list,discoveredPages,sourceContent,contentHash,approveSource} from './website-workflow.ts';

export async function storeWebsitePage(base44,ws,original,page,now=new Date().toISOString()){
 const service=base44.asServiceRole;
  const readable=stripHtml(page.html,page.url),text=readable.text.trim();
  if(text.length<40||text.length>400000){if(original)await service.entities.KnowledgeSource.update(original.id,{last_checked_at:now,refresh_error:'The page did not contain usable readable content. Existing knowledge is retained.'});return Response.json({error:'Use a page containing 40 to 400,000 readable characters.'},{status:422});}
  const hash=await contentHash(text);
  // Page cards (2026-12-09): the page's title, description, image and canonical address, kept on the source. A page
  // stored before this gets them on its next refresh when its text has not changed. When the text has changed, the new
  // metadata goes on the replacement awaiting approval; the approved source keeps what was approved.
  const page_meta=pageMeta(page.html,page.url);
  const records=[];for(let offset=0;;offset+=500){const batch=list(await service.entities.KnowledgeSource.filter({workspace_id:ws.id,type:'website'},'-created_date',500,offset));records.push(...batch);if(batch.length<500)break;}
  if(!original){
   const duplicate=records.find(s=>s.source_url===page.url&&!s.archived);
   if(duplicate)return Response.json({status:'existing',source:duplicate});
  }
  if(original){
   const oldHash=original.content_hash||await contentHash(sourceContent(list(await service.entities.KnowledgeChunk.filter({workspace_id:ws.id,source_id:original.id},'position',400))));
   await service.entities.KnowledgeSource.update(original.id,{last_checked_at:now,last_refreshed_at:now,refresh_error:'',...(oldHash===hash?{page_meta}:{})});
   if(oldHash===hash)return Response.json({status:'unchanged',source:{...original,page_meta},pages:discoveredPages(page.html,page.url)});
   const pending=records.find(s=>s.replaces_source_id===original.id&&!s.archived&&!s.approved&&s.content_hash===hash);
   if(pending){await service.entities.KnowledgeSource.update(pending.id,{page_meta});pending.page_meta=page_meta;const result=ws.auto_approve_sources===true?await approveSource(service,pending,'Automatic approval (workspace setting)'):pending;return Response.json({status:result.approved?'changed':'awaiting_approval',source:result,pages:discoveredPages(page.html,page.url)});}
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
  return Response.json({status:original?'changed':'imported',source:result,pages:discoveredPages(page.html,page.url)});
}
