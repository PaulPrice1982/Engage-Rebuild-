import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser,randomSecret} from '../../shared/pilot.ts';
import {setDetentSwitch,SwitchError} from '../../shared/kill-switch-admin.ts';
import {auditStaff} from '../../shared/staff-governance.ts';
export default async function(req){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  if(user.role!=='admin')return Response.json({error:'Administrator access required.'},{status:403});
  const body=await req.json(),service=base44.asServiceRole;
  if(!['Workspace','KnowledgeSource','Conversation','Message'].includes(body.entity))return Response.json({error:'Unsupported entity.'},{status:400});
  const entity=service.entities[body.entity],args=Array.isArray(body.args)?body.args:[];
  if(['count','get','list','filter'].includes(body.operation)){
   let result;
   if(body.operation==='get')result=await entity.get(String(args[0]||''));
   else if(body.operation==='count')result=await entity.count(args[0]||{});
   else{
    const query=body.operation==='filter'?args[0]||{}:{},value=body.operation==='filter'?args[1]:args[0];
    const sort=typeof value==='string'?value:value?.sort||'-created_date',limit=Math.min(Number(value?.limit||args[2]||100),500);
    result=await entity.filter(query,sort,limit);
   }
   return Response.json({result});
  }
  if(body.entity==='Workspace'&&body.operation==='update'){
   const values=args[1]||{},ws=await entity.get(String(args[0]||''));
   if(!['active','paused'].includes(values.status)||Object.keys(values).some(key=>key!=='status'))return Response.json({error:'Use the dedicated settings or customer management actions.'},{status:400});
   // Spec v3.2 C1: the status is Detent's per-customer kill switch; changing it here goes through the same audited path.
   try{return Response.json({result:await setDetentSwitch(service,ws,{actor:String(user.email||user.id||'unknown'),on:values.status==='active',confirm:true,reason:typeof body.reason==='string'?body.reason:'',staff:true})});}
   catch(error){if(error instanceof SwitchError)return Response.json({error:error.message},{status:error.status});throw error;}
  }
  if(body.entity==='Workspace'&&body.operation==='create'){
   const raw=args[0]||{},email=String(raw.owner_email||'').trim().toLowerCase(),name=String(raw.business_name||'').trim().slice(0,160);
   if(!name||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return Response.json({error:'Provide the business name and owner email.'},{status:400});
   const values={business_name:name,owner_email:email,contact_email:email,embed_key:'kb_'+randomSecret().slice(0,32),status:'active',customer_state:'active',tone:'friendly',accent_colour:'#0E1B2A',allowed_origins:[]};
   for(const key of ['website_url','agent_name','greeting','placeholder','fallback_message'])if(typeof raw[key]==='string')values[key]=raw[key].trim().slice(0,500);
   if(values.website_url){try{const url=new URL(/^https?:\/\//i.test(values.website_url)?values.website_url:'https://'+values.website_url);if(['https:','http:'].includes(url.protocol))values.allowed_origins=[url.origin];}catch{}}
   // REVIEW-STAFF 10: a customer created here starts with the Detent switch on, so the creation is in the staff audit log.
   const created=await entity.create(values);
   await auditStaff(service,user,{workspaceId:created.id,action:'customer.created',after:{business_name:name,owner_email:email,assistant:'active',route:'console'}});
   return Response.json({result:created});
  }
  return Response.json({error:'Unsupported operation.'},{status:400});
 }catch{return Response.json({error:'Admin operation could not be completed.'},{status:500});}
}
