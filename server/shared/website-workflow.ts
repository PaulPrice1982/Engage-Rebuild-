import {websiteUrl} from './website.ts';
import {stripHtml,readableChunks} from './knowledge.ts';
export const list = value => Array.isArray(value)?value:value?.items||[];
export function discoveredPages(html, base) {
 const root=websiteUrl(base), text=stripHtml(html,base).text, found=new Map();
 const add=(raw,title='')=>{
  try {const url=websiteUrl(new URL(raw.replaceAll('&amp;','&'),root).href);
   if(url.origin!==root.origin||/\.(png|jpg|jpeg|gif|svg|webp|css|js|pdf|zip|mp4)$/i.test(url.pathname))return;
   found.set(url.href,{url:url.href,title:String(title||url.pathname||url.hostname).slice(0,160),sitemap:/\.xml$/i.test(url.pathname)});
  }catch{}
 };
 add(root.href,stripHtml(html,base).title);
 for(const match of text.matchAll(/\[([^\]]*)\]\((https?:\/\/[^\s)]+|\/[^\s)]+)\)/g)) add(match[2],match[1]);
 for(const match of text.matchAll(/<loc>\s*([^<]+)\s*<\/loc>/gi))add(match[1]);
 for(const match of html.matchAll(/href=["']([^"']+)["']/gi))add(match[1]);
 for(const match of text.matchAll(/https?:\/\/[^\s<>"\])]+/g))add(match[0]);
 return [...found.values()].slice(0,200);
}
export function sourceContent(chunks) {
 const parts=readableChunks(chunks).sort((a,b)=>(a.position||0)-(b.position||0)).map(c=>String(c.content||''));
 let text='';
 for(const part of parts) {
  let overlap=0;
  for(let n=Math.min(162,text.length,part.length);n>=10;n--)if(text.endsWith(part.slice(0,n))){overlap=n;break;}
  text+=(text&&!overlap?'\n\n':'')+part.slice(overlap);
 }
 return text;
}
export async function contentHash(text) {
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(String(text).replace(/\s+/g,' ').trim()));
 return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
export function activeSources(records) {
 const approved=records.filter(s=>s.approved===true&&!s.archived&&s.status==='ready');
 const superseded=new Set(approved.map(s=>s.replaces_source_id).filter(Boolean));
 return approved.filter(s=>!superseded.has(s.id));
}
export async function approveSource(service, source, email) {
 if(source.status!=='ready'||source.archived)throw Error('Only readable, unarchived sources can be approved.');
 if(source.replaces_source_id){
  const previous=await service.entities.KnowledgeSource.get(source.replaces_source_id);
  if(previous.workspace_id!==source.workspace_id)throw Error('Invalid replacement source.');
 }
 const changes={approved:true,approved_by:email,approved_at:new Date().toISOString()};
 await service.entities.KnowledgeSource.update(source.id,changes);
 // Retrieval also excludes superseded records, so cleanup failure cannot serve duplicate versions.
 if(source.replaces_source_id)await service.entities.KnowledgeSource.update(source.replaces_source_id,{archived:true,approved:false}).catch(()=>{});
 return {...source,...changes};
}

// Build five website imports: one page, one source. Two addresses are the same page when they differ only by a
// fragment, a trailing slash, an index file name, "www.", http or https, the order of query values, or tracking
// parameters (utm_ and the usual click identifiers). cleanPageUrl gives the address that is stored; pageKey the identity.
const TRACKING=/^(utm_[a-z0-9_]*|gclid|gbraid|wbraid|dclid|fbclid|msclkid|yclid|igshid|mc_cid|mc_eid|_ga|_gl|_hsenc|_hsmi|mkt_tok|ref_src|srsltid|trk|cmpid)$/i;
export function cleanPageUrl(raw){
 const url=websiteUrl(String(raw||'').trim());
 url.hostname=url.hostname.toLowerCase();
 const kept=[...url.searchParams.entries()].filter(([name])=>!TRACKING.test(name)).sort(([a,x],[b,y])=>a<b?-1:a>b?1:x<y?-1:x>y?1:0);
 url.search=kept.length?'?'+new URLSearchParams(kept).toString():'';
 let path=url.pathname.replace(/\/{2,}/g,'/').replace(/\/(index|default)\.(html?|php|aspx?)$/i,'/');
 if(path.length>1)path=path.replace(/\/+$/,'');
 url.pathname=path||'/';
 return url;
}
export const siteHost=host=>String(host||'').toLowerCase().replace(/^www\./,'');
export function pageKey(raw){
 try{const url=cleanPageUrl(raw);return siteHost(url.hostname)+url.pathname+url.search;}catch{return '';}
}
export function sameSite(a,b){
 try{return siteHost(new URL(String(a)).hostname)===siteHost(new URL(String(b)).hostname);}catch{return false;}
}
// The stored website source for a page, matched by its own address or the canonical address it declared.
export function sourceForPage(records,key){
 if(!key)return null;
 const matches=records.filter(s=>!s.archived&&s.type==='website'&&(pageKey(s.source_url)===key||(s.page_meta?.canonical_url&&pageKey(s.page_meta.canonical_url)===key)));
 // The current version, not a replacement still waiting for approval.
 return matches.find(s=>!s.replaces_source_id||s.approved===true)||matches[0]||null;
}
