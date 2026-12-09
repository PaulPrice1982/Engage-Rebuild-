// Listings catalogue (Command Centre: Workspace > Catalogue). The signed-in business owner or one of the customer's
// administrators, or Detent staff, manage the items the assistant can show to visitors as cards: properties, vehicles,
// courses, rooms or holidays (shared/catalogue.ts). Only the calling workspace's items are read or changed. Every change
// is written to the staff audit log (shared/staff-audit.ts) with counts and titles only; a feed address is recorded by
// its host, never in full, in case it carries a key.
//   list                          items (up to 1,000), counts, feed settings and limits
//   previewCsv { csv }            checks a CSV upload and says what would be added or updated; saves nothing
//   importCsv  { csv }            adds or updates the valid rows; reports each row it skipped and why
//   save       { item, id? }      adds an item by hand, or edits one
//   setStatus  { id, status }     'hidden' keeps the item but stops the assistant showing it; 'active' shows it again
//   delete     { id }
//   saveFeed   { url, interval }  saves a feed address and how often to refresh it (hours: 6, 12, 24, 168, or 0 for never)
//   refreshFeed { confirmRemoval? } reads the feed now (at most once a minute per workspace); confirmRemoval lets a
//                                 read remove more than half of the feed's items (shared/catalogue.ts applyImport)
//   removeFeed                    forgets the feed address (its items stay until deleted)
// The function is unlocked (runtime/lock-policy.ts): reading a feed is a network call, so every write takes its own
// short 'catalogue:<workspace>' lock instead of holding a transaction while the feed loads, and the audit event of a
// CSV upload is written inside that lock. The worker's feed reads take the same lock (shared/catalogue.ts refreshFeed).
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {CATALOGUE_MAX_ITEMS,CATALOGUE_TEMPLATE,FEED_INTERVALS,DEFAULT_FEED_INTERVAL,FEED_MAX_BYTES,CSV_MAX_BYTES,
 normaliseItem,parseCatalogueCsv,previewImport,applyImport,workspaceItems,checkFeedUrl,feedInterval,refreshFeed,feedHost,REFRESH_COOLDOWN_MS} from '../../shared/catalogue.ts';

const fail=(error:string,status:number,extra:any={})=>Response.json({error,...extra},{status});
const plural=(n:number,word:string)=>n.toLocaleString('en-GB')+' '+word+(n===1?'':'s');
const feedView=(feed:any)=>feed?.url?{url:String(feed.url),interval_hours:feedInterval(feed.interval_hours),next_run_at:feed.next_run_at||'',last_run_at:feed.last_run_at||'',
 last_status:feed.last_status||'',last_error:feed.last_error||'',last_counts:feed.last_counts||null}:null;
const publicItem=(row:any)=>({id:row.id,title:row.title,url:row.url,image_url:row.image_url||'',price:typeof row.price==='number'?row.price:null,currency:row.currency||'GBP',summary:row.summary||'',
 attributes:row.attributes||{},status:row.status==='hidden'?'hidden':'active',source:row.source||'manual',source_key:row.source_key||'',updated_date:row.updated_date||''});

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return fail('Sign in to manage your catalogue.',401);
  const body:any=await req.json().catch(()=>({}));
  const auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return fail(auth.error,auth.status);
  const service=client.asServiceRole,workspace=auth.workspace,actor=String(user.email||''),now=new Date();
  const audit=(action:string,after:any,before:any=null)=>recordStaffAudit(service,{workspaceId:workspace.id,actor,action,before,after}).catch(()=>{});
  const lock=<T>(work:()=>Promise<T>)=>atomic('catalogue:'+workspace.id,work);
  const state=async(extra:any={})=>{
   const rows=(await workspaceItems(service,workspace.id)).sort((a:any,b:any)=>String(b.updated_date||'').localeCompare(String(a.updated_date||'')));
   const current=await service.entities.Workspace.get(workspace.id).catch(()=>workspace);
   const active=rows.filter((row:any)=>row.status!=='hidden').length;
   return Response.json({items:rows.slice(0,CATALOGUE_MAX_ITEMS).map(publicItem),counts:{total:rows.length,active,hidden:rows.length-active},feed:feedView(current.catalogue_feed),
    limits:{items:CATALOGUE_MAX_ITEMS,csvBytes:CSV_MAX_BYTES,feedBytes:FEED_MAX_BYTES,intervals:FEED_INTERVALS,defaultInterval:DEFAULT_FEED_INTERVAL},template:CATALOGUE_TEMPLATE,...extra});
  };

  if(body.action==='list')return state();
  if(body.action==='previewCsv'||body.action==='importCsv'){
   const parsed=parseCatalogueCsv(String(body.csv||''));
   if(parsed.error)return fail(parsed.error,400);
   if(body.action==='previewCsv')return Response.json(await previewImport(service,workspace.id,parsed.rows));
   const result=await lock(async()=>{
    const done=await applyImport(service,workspace.id,parsed.rows,{source:'csv',actor});
    await audit('catalogue.import',{source:'csv',created:done.created,updated:done.updated,skipped:done.errors.length});
    return done;
   });
   const message='Import finished: '+plural(result.created,'item')+' added, '+plural(result.updated,'item')+' updated'+(result.errors.length?', '+plural(result.errors.length,'row')+' skipped.':'.');
   return state({message,result});
  }
  if(body.action==='save'){
   const given=body.item&&typeof body.item==='object'?body.item:{};
   const checked=normaliseItem(Object.fromEntries(['title','url','image_url','price','currency','summary','attributes'].filter(key=>key in given).map(key=>[key,given[key]])),{imageRequiredValid:true});
   if(!checked.item)return fail(checked.errors.join(' '),400,{errors:checked.errors});
   const fields={title:checked.item.title,url:checked.item.url,image_url:checked.item.image_url,price:checked.item.price,currency:checked.item.currency,summary:checked.item.summary,
    attributes:checked.item.attributes,updated_by:actor};
   return await lock(async()=>{
    if(body.id){
     const existing=await service.entities.CatalogueItem.get(String(body.id)).catch(()=>null);
     if(!existing||existing.workspace_id!==workspace.id)return fail('That item no longer exists. Refresh the page.',404);
     await service.entities.CatalogueItem.update(existing.id,fields);
     await audit('catalogue.item_update',{id:existing.id,title:fields.title},{title:existing.title});
     return state({message:'Item saved.',warnings:checked.warnings});
    }
    const count=(await workspaceItems(service,workspace.id)).length;
    if(count>=CATALOGUE_MAX_ITEMS)return fail('Your catalogue is full ('+CATALOGUE_MAX_ITEMS.toLocaleString('en-GB')+' items). Delete items you no longer need first.',400);
    const saved=await service.entities.CatalogueItem.create({workspace_id:workspace.id,status:'active',source:'manual',source_key:'',...fields});
    await audit('catalogue.item_create',{id:saved.id,title:fields.title});
    return state({message:'Item added. The assistant can show it to visitors straight away.',warnings:checked.warnings});
   });
  }
  if(body.action==='setStatus'||body.action==='delete'){
   return await lock(async()=>{
    const existing=body.id?await service.entities.CatalogueItem.get(String(body.id)).catch(()=>null):null;
    if(!existing||existing.workspace_id!==workspace.id)return fail('That item no longer exists. Refresh the page.',404);
    if(body.action==='delete'){
     await service.entities.CatalogueItem.delete(existing.id);
     await audit('catalogue.item_delete',null,{id:existing.id,title:existing.title});
     return state({message:'Item deleted.'});
    }
    const status=body.status==='hidden'?'hidden':'active';
    await service.entities.CatalogueItem.update(existing.id,{status,updated_by:actor});
    await audit(status==='hidden'?'catalogue.item_hide':'catalogue.item_show',{id:existing.id,title:existing.title,status},{status:existing.status||'active'});
    return state({message:status==='hidden'?'Item hidden. The assistant no longer shows it.':'Item shown. The assistant can show it to visitors again.'});
   });
  }
  if(body.action==='saveFeed'){
   const checked=checkFeedUrl(body.url);
   if('error' in checked)return fail(String(checked.error),400);
   const interval=feedInterval(body.interval);
   await lock(async()=>{
    const current=await service.entities.Workspace.get(workspace.id);
    const before=feedView(current.catalogue_feed);
    const feed={...(current.catalogue_feed||{}),url:checked.url,interval_hours:interval,next_run_at:interval?now.toISOString():''};
    if(before?.url!==checked.url)Object.assign(feed,{last_status:'',last_error:'',last_counts:null,last_run_at:''});
    await service.entities.Workspace.update(workspace.id,{catalogue_feed:feed});
    await audit('catalogue.feed_saved',{host:feedHost(checked.url),interval_hours:interval},before?{host:feedHost(before.url),interval_hours:before.interval_hours}:null);
   });
   return state({message:interval?'Feed saved. It is read within the next 15 minutes, then '+(interval===168?'once a week':interval===24?'once a day':'every '+interval+' hours')+'. Use Refresh now to read it straight away.':'Feed saved. It is only read when you select Refresh now.'});
  }
  if(body.action==='refreshFeed'){
   // The claim is made inside the catalogue lock before the feed is fetched: a second Refresh now within a minute, or
   // while a read is under way, is refused even when both arrive at once. "Read the feed and remove the missing items"
   // (confirmRemoval) may follow a read straight away, but not overlap one.
   const confirm=body.confirmRemoval===true;
   const claim:any=await lock(async()=>{
    const current=await service.entities.Workspace.get(workspace.id);
    const feed=current.catalogue_feed;
    if(!feed?.url)return {error:'Save a feed address first.',status:400};
    const recent=(value:unknown)=>{const at=Date.parse(String(value||''));return Number.isFinite(at)&&now.getTime()>=at&&now.getTime()-at<REFRESH_COOLDOWN_MS;};
    if(recent(feed.refresh_started_at))return {error:'The feed is being read now. Wait a minute, then select Refresh now again.',status:429};
    if(!confirm&&recent(feed.last_run_at))return {error:'The feed was read less than a minute ago. Wait a minute, then select Refresh now again.',status:429};
    const claimed={...feed,refresh_started_at:now.toISOString()};
    await service.entities.Workspace.update(workspace.id,{catalogue_feed:claimed});
    return {workspace:{...current,catalogue_feed:claimed}};
   });
   if(claim.error)return fail(claim.error,claim.status);
   const result=await refreshFeed(service,claim.workspace,{lock:(key,work)=>atomic(key,work),actor,now,allowMassRemoval:confirm});
   if(result.last_status==='replaced')return state({message:'The feed address changed while it was being read. Select Refresh now to read the new address.'});
   return state({message:result.last_status==='failed'?'The feed could not be imported: '+result.last_error:'Feed read: '+plural(result.last_counts?.created||0,'item')+' added, '+plural(result.last_counts?.updated||0,'item')+' updated, '+plural(result.last_counts?.removed||0,'item')+' removed.'+(result.last_counts?.held?' '+result.last_error:''),
    feedFailed:result.last_status==='failed'});
  }
  if(body.action==='removeFeed'){
   const removed=await lock(async()=>{
    const current=await service.entities.Workspace.get(workspace.id);
    const before=feedView(current.catalogue_feed);
    if(!before)return false;
    await service.entities.Workspace.update(workspace.id,{catalogue_feed:{}});
    await audit('catalogue.feed_removed',null,{host:feedHost(before.url)});
    return true;
   });
   if(!removed)return state({message:'No feed is saved.'});
   return state({message:'Feed removed. Items it added stay in your catalogue until you delete them.'});
  }
  return fail('Unknown action.',400);
 }catch{
  return fail('The catalogue could not be updated. Please try again.',500);
 }
}
