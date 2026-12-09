// placeholder, replaced by the catalogue branch.
// The listings catalogue (homes, cars, courses, rooms) is built in its own branch, which delivers this file with the same
// interface. Until then this minimal version reads CatalogueItem rows for one workspace, active only, with a
// case-insensitive match on the title, the summary or an attribute value, and the price and attribute filters applied.
export type CatalogueCard={type:'listing';id:string;title:string;url:string;image_url:string;price:number|null;currency:string;summary:string;facts:{label:string;value:string}[]};

const label=(key:string)=>{const t=String(key).replace(/_/g,' ').trim();return t.charAt(0).toUpperCase()+t.slice(1);};
const words=(text:string)=>String(text||'').toLowerCase().replace(/[^a-z0-9 ]+/g,' ').split(/\s+/).filter(w=>w.length>1);

async function activeRows(service:any,workspaceId:string){
 try{const rows=await service.entities.CatalogueItem.filter({workspace_id:workspaceId,status:'active'},'-created_date',500);return (rows||[]).filter((r:any)=>r?.workspace_id===workspaceId&&r.status==='active');}
 catch{return [];}
}

export async function searchCatalogue(service:any,workspaceId:string,query:string,filters?:{price_min?:number;price_max?:number;attributes?:Record<string,string>},limit?:number):Promise<CatalogueCard[]>{
 if(!workspaceId)return [];
 const terms=words(query);
 const out:CatalogueCard[]=[];
 for(const row of await activeRows(service,workspaceId)){
  const attrs=row.attributes&&typeof row.attributes==='object'?row.attributes:{};
  const text=[row.title,row.summary,...Object.values(attrs)].join(' ').toLowerCase();
  if(terms.length&&!terms.some(t=>text.includes(t)))continue;
  const price=typeof row.price==='number'&&Number.isFinite(row.price)?row.price:null;
  if(filters?.price_min!==undefined&&(price===null||price<filters.price_min))continue;
  if(filters?.price_max!==undefined&&(price===null||price>filters.price_max))continue;
  if(filters?.attributes&&!Object.entries(filters.attributes).every(([k,v])=>String(attrs[k]??'').toLowerCase()===String(v).toLowerCase()))continue;
  out.push({type:'listing',id:String(row.id),title:String(row.title||''),url:String(row.url||''),image_url:String(row.image_url||''),price,currency:String(row.currency||'GBP'),summary:String(row.summary||''),
   facts:Object.entries(attrs).slice(0,4).map(([k,v])=>({label:label(k),value:String(v)}))});
  if(out.length>=Math.max(1,Math.min(6,limit||3)))break;
 }
 return out;
}

export async function catalogueAvailable(service:any,workspaceId:string):Promise<boolean>{
 try{const rows=await service.entities.CatalogueItem.filter({workspace_id:workspaceId,status:'active'},'-created_date',1);return (rows||[]).some((r:any)=>r?.workspace_id===workspaceId);}
 catch{return false;}
}
