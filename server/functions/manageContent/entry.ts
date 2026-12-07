// v0.7 handoff stream: Content page. Approved items the assistant may email to a visitor who asks for them.
import {createClientFromRequest} from '../../runtime/client.ts';
import {entity} from '../../runtime/store.ts';
import {HttpError,fail} from '../../runtime/errors.ts';
import {teamContext,audit} from '../../shared/team-access.ts';
import {normaliseItem,storePdf,forgetContentCache} from '../../shared/content-send.ts';
const view=(r:any)=>({id:r.id,title:r.title,description:r.description||'',url:r.url||'',file_name:r.file_name||'',file_size:r.file_size||0,tags:r.tags||[],active:r.active!==false,updated_date:r.updated_date});
export default async function(req:Request){try{
 const body:any=await req.json().catch(()=>({})),client=createClientFromRequest(req);
 const {user,workspace}=await teamContext(client,req,body.workspaceId);
 const action=String(body.action||'list');
 if(action==='save'){
  const values:any={...normaliseItem(body.item||{}),workspace_id:workspace.id,updated_by:String(user.email||'')};
  if(body.file?.base64){const bytes=Buffer.from(String(body.file.base64),'base64');Object.assign(values,await storePdf(String(body.file.name||'document.pdf'),bytes));}
  let before=null,after;
  if(body.item?.id){before=await entity('ContentItem').get(String(body.item.id)).catch(()=>null);if(!before||before.workspace_id!==workspace.id)fail(404,'Content not found.');if(body.removeFile){values.file_uri='';values.file_name='';values.file_size=0;}if(!values.url&&!(values.file_uri??before.file_uri))fail(400,'Add a web address or upload a PDF.');after=await entity('ContentItem').update(before.id,values);}
  else{if(!values.url&&!values.file_uri)fail(400,'Add a web address or upload a PDF.');if(await entity('ContentItem').count({workspace_id:workspace.id})>=200)fail(400,'A workspace can have up to 200 content items.');after=await entity('ContentItem').create(values);}
  await audit(user,workspace.id,'content.saved',before&&view(before),view(after));
 }else if(action==='remove'){
  const before=await entity('ContentItem').get(String(body.id||'')).catch(()=>null);if(!before||before.workspace_id!==workspace.id)fail(404,'Content not found.');
  await entity('ContentItem').delete(before.id);await audit(user,workspace.id,'content.removed',view(before),null);
 }else if(action==='sends'){
  const rows=await entity('ContentSend').filter({workspace_id:workspace.id},'-created_date',50);
  return Response.json({sends:rows.map((r:any)=>({id:r.id,title:r.title,kind:r.kind,status:r.status,recipient:r.recipient,sent_at:r.sent_at,conversation_id:r.conversation_id}))});
 }else if(action!=='list')fail(400,'Unknown action.');
 forgetContentCache(workspace.id);
 return Response.json({items:(await entity('ContentItem').filter({workspace_id:workspace.id},'title',200)).map(view)});
}catch(error){const status=error instanceof HttpError?error.status:500;return Response.json({error:status<500?(error as Error).message:'Content could not be saved. Please retry.'},{status});}}
