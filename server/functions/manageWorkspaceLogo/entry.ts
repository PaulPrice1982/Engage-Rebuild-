// Spec v3.2 E2: upload or remove the workspace's own logo (Assistant, Identity and appearance).
// The workspace comes only from the signed-in user's authorised workspace, so one workspace can never write, replace
// or remove another's logo. The file itself is checked and stored by server/shared/workspace-logo.ts.
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {prepareLogo,storeLogo,removeLogos,LogoError,LOGO_MESSAGES,LOGO_MAX_BYTES,effectiveLogoUrl} from '../../shared/workspace-logo.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';

const summary=(asset:any)=>asset?.hash?{hash:asset.hash,type:asset.type,bytes:asset.bytes,width:asset.width,height:asset.height}:null;

export default async function manageWorkspaceLogo(req:Request,deps:any={}){
 const store=deps.store||{storeLogo,removeLogos};
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in to change the logo.'},{status:401});
  const body=await req.json().catch(()=>({}));
  const auth=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const service=base44.asServiceRole,workspace=auth.workspace,before=summary(workspace.logo_asset);
  if(body.action==='upload'){
   const data=String(body.data||'');
   // Base64 of 1 MB is about 1.37 MB; anything longer is refused before it is decoded.
   if(data.length>Math.ceil(LOGO_MAX_BYTES/3)*4+8)return Response.json({error:LOGO_MESSAGES.size},{status:413});
   if(!/^[A-Za-z0-9+/]*={0,2}$/.test(data))return Response.json({error:LOGO_MESSAGES.type},{status:400});
   let prepared;
   try{prepared=prepareLogo({contentType:body.contentType,bytes:Buffer.from(data,'base64')});}
   catch(error){if(error instanceof LogoError)return Response.json({error:error.message},{status:error.message===LOGO_MESSAGES.size?413:400});throw error;}
   await store.storeLogo(workspace.id,prepared);
   const logo_asset={...prepared.asset,uploaded_at:new Date().toISOString()};
   const updated=await service.entities.Workspace.update(workspace.id,{logo_asset});
   await store.removeLogos(workspace.id,{hash:logo_asset.hash,ext:logo_asset.ext}).catch(()=>{});
   await recordStaffAudit(service,{workspaceId:workspace.id,actor:String(user.email||user.id||''),action:'logo.upload',before,after:summary(logo_asset)}).catch(()=>{});
   const next={...workspace,...(updated||{}),logo_asset};
   return Response.json({logo:{...summary(logo_asset),url:effectiveLogoUrl(next,process.env.PUBLIC_ORIGIN||'')},workspace:next});
  }
  if(body.action==='remove'){
   const updated=await service.entities.Workspace.update(workspace.id,{logo_asset:null});
   await store.removeLogos(workspace.id,null).catch(()=>{});
   if(before)await recordStaffAudit(service,{workspaceId:workspace.id,actor:String(user.email||user.id||''),action:'logo.remove',before,after:null}).catch(()=>{});
   const next={...workspace,...(updated||{}),logo_asset:null};
   return Response.json({logo:null,url:effectiveLogoUrl(next,process.env.PUBLIC_ORIGIN||''),workspace:next});
  }
  return Response.json({error:'Choose upload or remove.'},{status:400});
 }catch{return Response.json({error:'The logo could not be saved. Please try again.'},{status:500});}
}
