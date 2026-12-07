// v0.7 "Your best seller": the console's actions. The customer (owner or administrator) and Detent staff use the same
// page; every staff change is recorded with recordStaffAudit. Nothing changes on the website until 'publish'.
//   get         the draft profile, what is published, the latest job and the latest scores
//   upload      { files:[{fileName,contentBase64}], sellerName? }   checks type and size, queues a background job (202)
//   updateTrait { key, summary?, enabled?, items?, removeExample? }  edits the DRAFT (no figures, prices or promises)
//   compare     Before and After sample replies for held-out visitor messages (ChatGPT Live when a key is set,
//               otherwise the simulated style preview, and the answer says which)
//   publish     { expectedRevision }  compiles the block once (under 1,200 characters) and caches it on the workspace
//   unpublish   removes the cached block: the assistant stops using the seller's style on the next reply
//   evaluate    queues a measurement of the draft against held-out seller replies (Live when a key is set)
import {createHash} from 'node:crypto';
import {createClientFromRequest} from '../../runtime/client.ts';
import {atomic} from '../../runtime/store.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {enqueueUpload,enqueueJob,publicJob} from '../../shared/jobs.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {publicProfile,editTrait,compileSellerBlock,TRAIT_KEYS} from '../../shared/seller-profile.ts';
import {checkSellerFiles,measure,liveAvailable,AUDIO_MESSAGE,SELLER_FORMATS} from '../../shared/seller-import.ts';
import {SELLER_BLOCK_BUDGET} from '../../shared/seller-style.ts';

const fail=(error:string,status:number)=>Response.json({error},{status});
const hash=(text:string)=>createHash('sha256').update(text).digest('hex');

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),service=client.asServiceRole,body:any=await req.json().catch(()=>({}));
  const user=await requestUser(client,req),auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return fail(auth.error,auth.status);
  const workspace=auth.workspace,email=String(user?.email||''),staff=user?.role==='admin';
  const audit=(action:string,after:any,before:any=null,reason='')=>staff?recordStaffAudit(service,{workspaceId:workspace.id,actor:email,action,before,after,reason}).catch(()=>{}):Promise.resolve();
  const row=async()=>(await service.entities.SellerProfile.filter({workspace_id:workspace.id},'-created_date',1))[0]||null;
  const lastJob=async()=>publicJob((await service.entities.BackgroundJob.filter({workspace_id:workspace.id,type:'seller_profile'},'-created_date',1))[0]||null);
  const view=async(extra:any={})=>{const current=await row();return Response.json({profile:publicProfile(current),published:workspace.seller_style?.block?{revision:workspace.seller_style.revision,published_at:workspace.seller_style.published_at,published_by:workspace.seller_style.published_by,chars:workspace.seller_style.block.length}:null,
   job:await lastJob(),live_available:liveAvailable(),audio_supported:false,audio_message:AUDIO_MESSAGE,formats:SELLER_FORMATS,budget:SELLER_BLOCK_BUDGET,...extra});};

  if(body.action==='get')return view();
  if(body.action==='upload'){
   const files=checkSellerFiles(body.files);if('error' in files)return fail(String(files.error),Number(files.status));
   const sellerName=String(body.sellerName||'').replace(/[:\s]+$/,'').trim().slice(0,60);
   const {job,duplicate}=await enqueueUpload({workspace,user,type:'seller_profile',requestId:String(body.requestId||'').slice(0,80),
    files:files.decoded.map(file=>({name:file.name,format:file.format,bytes:file.bytes})),payload:{mode:'build',seller_name:sellerName}});
   if(!duplicate)await audit('seller_profile_upload',{job:job.id,files:files.decoded.length},null,'Best seller examples uploaded');
   return Response.json({job,duplicate},{status:202});
  }
  if(body.action==='evaluate'){
   const current=await row();if(!current?.traits?.length)return fail('Upload examples of your best seller first.',400);
   const {job,duplicate}=await enqueueJob({workspace,user,type:'seller_profile',payload:{mode:'evaluate'},total:2});
   return Response.json({job,duplicate,engine:liveAvailable()?'live':'simulated'},{status:202});
  }
  if(body.action==='compare'){
   const current=await row();if(!current?.traits?.length)return fail('Upload examples of your best seller first.',400);
   const sample={...current,eval_cases:(current.eval_cases||[]).slice(0,3)};
   if(!sample.eval_cases.length)return fail('There are no held-back conversations to compare with. Upload at least two conversations.',400);
   const result=await measure(service,workspace,sample,{engine:'live'});
   return Response.json({engine:result.engine,samples:result.samples});
  }
  if(!['updateTrait','publish','unpublish'].includes(body.action))return fail('Unknown action.',400);
  return await atomic('seller-profile:'+workspace.id,async()=>{
   const current=await row();
   if(body.action==='unpublish'){
    if(!workspace.seller_style?.block)return fail('Your best seller is not published.',409);
    await service.entities.Workspace.update(workspace.id,{seller_style:null});
    if(current)await service.entities.SellerProfile.update(current.id,{status:'draft',published_revision:0});
    await audit('seller_profile_unpublish',{published:false},{revision:workspace.seller_style.revision},String(body.reason||'').slice(0,500));
    workspace.seller_style=null;
    return view({notice:'Your assistant no longer uses your best seller\'s style.'});
   }
   if(!current)return fail('Upload examples of your best seller first.',400);
   if(body.action==='updateTrait'){
    if(!TRAIT_KEYS.includes(String(body.key)))return fail('That trait is not in this profile.',400);
    const before=(current.traits||[]).find((t:any)=>t.key===body.key);
    const edited=editTrait(current.traits||[],String(body.key),{summary:body.summary,enabled:body.enabled,items:body.items,removeExample:Number.isInteger(body.removeExample)?body.removeExample:undefined});
    if('error' in edited)return fail(String(edited.error),400);
    const revision=(Number(current.revision)||0)+1;
    await service.entities.SellerProfile.update(current.id,{traits:edited.traits,revision,status:'draft',updated_by:email});
    const after=edited.traits!.find((t:any)=>t.key===body.key);
    await audit('seller_profile_edit',{key:body.key,summary:after?.summary,enabled:after?.enabled,examples:after?.examples?.length},{summary:before?.summary,enabled:before?.enabled,examples:before?.examples?.length});
    return view();
   }
   // publish
   if(Number.isInteger(body.expectedRevision)&&body.expectedRevision!==Number(current.revision))return fail('Your best seller changed since you reviewed it. Reload and check it again.',409);
   const compiled=compileSellerBlock(current.traits||[]);
   if(!compiled.block)return fail('Switch on at least one trait before publishing.',400);
   const at=new Date().toISOString();
   const style={block:compiled.block,revision:current.revision,published_at:at,published_by:email,enabled:true};
   await service.entities.Workspace.update(workspace.id,{seller_style:style});
   await service.entities.SellerProfile.update(current.id,{status:'published',published_revision:current.revision,published_at:at,published_by:email,published_block:compiled.block,published_traits:current.traits,compiled_hash:hash(compiled.block)});
   // Scores for what is now live, measured with the simulator if the draft was not measured yet (no model call).
   if(current.eval_cases?.length&&current.evaluation?.revision!==current.revision){
    const evaluation=await measure(service,{...workspace,seller_style:style},current,{engine:'simulated'}).catch(()=>null);
    if(evaluation)await service.entities.SellerProfile.update(current.id,{evaluation:{...evaluation,revision:current.revision}});
   }
   await audit('seller_profile_publish',{revision:current.revision,chars:compiled.chars,included:compiled.included},workspace.seller_style?.block?{revision:workspace.seller_style.revision}:null,String(body.reason||'').slice(0,500));
   workspace.seller_style=style;
   return view({notice:'Published. Your assistant now uses your best seller\'s style on the website.'});
  });
 }catch{return fail('Your best seller could not be updated. Nothing was published; try again.',500);}
}
