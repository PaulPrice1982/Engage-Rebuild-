import {createHash} from 'node:crypto';
import {HELP_ARTICLES} from '../content/help-library.ts';
export async function refreshSuppliedHelp(service,actor,lock){return lock('ask-detent-knowledge',async()=>{
 const rows=await service.entities.KnowledgeSource.filter({workspace_id:'__detent_help_engage__'},'-updated_date',200);let updated=0;
 for(const article of HELP_ARTICLES){const row=rows.find(item=>item.help_key===article.key);if(!row)continue;
  const published={title:article.title,category:article.category,body:article.body},hash=createHash('sha256').update(JSON.stringify(published)).digest('hex');
  if(row.help_supplied_hash===hash)continue;
  const history=[...(row.help_history||[]),...(row.help_published?[{version:row.help_version||0,published:row.help_published,replaced_at:new Date().toISOString()}]:[])].slice(-10);
  await service.entities.KnowledgeSource.update(row.id,{help_published:published,help_supplied_hash:hash,help_history:history,help_version:(row.help_version||0)+1,help_updated_by:actor});updated++;
 }
 return {guides:HELP_ARTICLES.length,updated,preservedPrivateDrafts:true};
});}
