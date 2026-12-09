// Detent Actions page (customer console, Settings) and the staff view of a customer's Detent Actions (v0.7).
// See server/shared/detent-actions.ts for what an action is and how a run is checked.
//
// Secrets (header secret, bearer token, MCP auth header) are accepted only on save, sealed at once and never returned:
// responses carry has_secret only. Every change Detent staff make to a customer's actions or plan limit is written to
// the staff audit log (recordStaffAudit). Nothing about requests, responses or secrets is logged.
import {randomBytes} from 'node:crypto';
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {featureEntitled,notEntitledResponse} from '../../shared/entitlements.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {atomic} from '../../runtime/store.ts';
import {ActionNetworkError,checkedUrl,mcpCall} from '../../shared/detent-actions-net.ts';
import {ActionConfigError,BUILTINS,HARD_MAX_ACTIONS,TOOL_PREFIX,inputsFromSchema,invalidateDetentActions,normaliseAction,openSecret,publicAction,publicServer,
 readPolicy,runDetentAction,sealSecret,slug} from '../../shared/detent-actions.ts';

const MESSAGES:Record<string,string>={
 https_only:'The address must use https://.',host_not_allowed:'The request tried to reach a different host from the one saved on the action, so it was stopped.',
 blocked_address:'That host points to a private or internal network address, so Engage will not call it.',dns_failed:'The host name could not be found.',
 redirect_blocked:'The endpoint redirected to another host or an unsafe address, so the request was stopped.',too_many_redirects:'The endpoint redirected too many times.',
 timeout:'The endpoint did not answer in time.',response_too_large:'The response was larger than the size limit.',connection_failed:'Engage could not connect to the endpoint.',
 tls_failed:'The endpoint’s security certificate could not be verified.',secret_unavailable:'The saved secret could not be used. Enter it again.',
 mcp_invalid_reply:'The MCP server did not reply in the expected format.',mcp_error:'The MCP server returned an error.',server_unavailable:'The MCP server for this action is no longer connected.',
 invalid_url:'The address is not valid.',
 no_lead:'Add a tag needs a lead; it works in a real conversation.',
};
const explain=(code:string)=>MESSAGES[code]||(/^mcp_http_\d+$/.test(code)?'The MCP server answered with HTTP status '+code.slice(9)+'.':/^http_\d+$/.test(code)?'The endpoint answered with HTTP status '+code.slice(5)+'.':code?'The action did not complete.':'');
const json=(body:any,status=200)=>Response.json(body,{status});
const clean=(value:any,max=200)=>String(value??'').replace(/[\u0000-\u001f\u007f]+/g,' ').trim().slice(0,max);

export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req);
  const user:any=await requestUser(base44,req);
  if(!user)return json({error:'Sign in to manage Detent Actions.'},401);
  const body:any=await req.json().catch(()=>({}));
  const auth:any=await authorizeWorkspace(base44,user,body.workspaceId);
  if(auth.error)return json({error:auth.error},auth.status);
  // v0.7 day-one gating: only for customers Detent staff have given Detent Actions (shared/entitlements.ts). Staff can
  // still read the overview and set the limits, so a customer can be prepared before the feature is switched on.
  if(!featureEntitled(auth.workspace,'detent_actions_v1')&&!(user.role==='admin'&&['staff_overview','set_policy'].includes(String(body.action))))return notEntitledResponse('detent_actions_v1');
  const service=base44.asServiceRole,workspace=auth.workspace,staff=user.role==='admin',actor=String(user.email||'');
  const Actions=service.entities.DetentAction,Servers=service.entities.DetentActionServer,Runs=service.entities.DetentActionRun;
  const audit=(action:string,before:any,after:any)=>staff?recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'detent_actions.'+action,before,after,reason:clean(body.reason,500)}):Promise.resolve();
  const own=async(entity:any,id:any)=>{const row=await entity.get(String(id||'')).catch(()=>null);return row&&row.workspace_id===workspace.id?row:null;};
  const listActions=async()=>((await Actions.filter({workspace_id:workspace.id},'created_date',HARD_MAX_ACTIONS))||[]).filter((a:any)=>a.workspace_id===workspace.id);
  const done=async()=>{invalidateDetentActions(workspace.id);};

  if(body.action==='list'){
   const [actions,servers,policy,runs]=await Promise.all([listActions(),Servers.filter({workspace_id:workspace.id},'created_date',20),readPolicy(service,workspace.id),
    Runs.filter({workspace_id:workspace.id},'-created_date',25)]);
   return json({actions:actions.map(publicAction),servers:(servers||[]).map(publicServer),limit:policy.max_actions,count:actions.length,staff,
    builtins:Object.entries(BUILTINS).map(([key,b])=>({key,...b})),runs:(runs||[]).map(publicRun)});
  }

  if(body.action==='save'){
   const existing=body.id?await own(Actions,body.id):null;
   if(body.id&&!existing)return json({error:'That action was not found.'},404);
   const values=normaliseAction(body.detentAction||{},{existing});
   const secret=typeof body.secret==='string'?body.secret.trim():'';
   if(secret.length>2000)return json({error:'The secret is too long.'},400);
   if(values.kind==='https'&&values.config.auth_type!=='none'&&!secret&&!existing?.secret_ciphertext)return json({error:'Enter the secret or token this endpoint needs.'},400);
   if(existing?.secret_ciphertext&&existing.config?.host&&values.config.host&&existing.config.host!==values.config.host&&!secret&&values.config.auth_type!=='none')
    return json({error:'The host has changed. Enter the secret again so it is only ever sent to the new host.'},400);
   const saved=await atomic('detent-actions:'+workspace.id,async()=>{
    if(!existing){const policy=await readPolicy(service,workspace.id);if((await listActions()).length>=policy.max_actions)return {limit:policy.max_actions};}
    const row=existing?await Actions.update(existing.id,{...values,revision:(Number(existing.revision)||0)+1,updated_by:actor,
      ...(values.kind!=='https'||values.config.auth_type==='none'?{secret_ciphertext:'',has_secret:false}:{})})
     :await Actions.create({workspace_id:workspace.id,...values,tool_name:TOOL_PREFIX+slug(values.name)+'_'+randomBytes(3).toString('hex'),revision:1,updated_by:actor,has_secret:false});
    if(secret&&values.kind==='https'&&values.config.auth_type!=='none')return {row:await Actions.update(row.id,{secret_ciphertext:sealSecret(workspace.id,row.id,secret),has_secret:true})};
    return {row};
   });
   if(saved.limit)return json({error:'Your plan includes '+saved.limit+' Detent Actions. Remove one, or ask Detent to raise your limit.'},409);
   await done();
   await audit(existing?'update':'create',existing?publicAction(existing):null,{...publicAction(saved.row),secret_replaced:!!secret});
   return json({ok:true,detentAction:publicAction(saved.row)});
  }

  if(body.action==='toggle'){
   const existing=await own(Actions,body.id);if(!existing)return json({error:'That action was not found.'},404);
   const row=await Actions.update(existing.id,{enabled:body.enabled===true,updated_by:actor});await done();
   await audit(body.enabled===true?'enable':'disable',{enabled:existing.enabled===true,id:existing.id,name:existing.name},{enabled:row.enabled===true,id:row.id,name:row.name});
   return json({ok:true,detentAction:publicAction(row)});
  }

  if(body.action==='delete'){
   const existing=await own(Actions,body.id);if(!existing)return json({error:'That action was not found.'},404);
   await Actions.delete(existing.id);await done();await audit('delete',publicAction(existing),null);
   return json({ok:true});
  }

  if(body.action==='test'){
   const existing=await own(Actions,body.id);if(!existing)return json({error:'Save the action before testing it.'},404);
   const result:any=await runDetentAction(service,workspace,existing.id,body.inputs||{},{test:true,actor,channel:'test'});
   return json({result:{status:result.status,say:result.say,data:result.data||{},missing:result.missing||[],errors:result.errors||[],problem:explain(result.code||''),
    request:result.trace?.request||null,response:result.trace?.response||null,duration_ms:result.trace?.duration_ms??null}});
  }

  if(body.action==='server_save'){
   const existing=body.id?await own(Servers,body.id):null;
   if(body.id&&!existing)return json({error:'That server was not found.'},404);
   const raw=body.server||{};const name=clean(raw.name,80)||'MCP server';
   let url:URL;
   try{const parsed=new URL(String(raw.url||'').trim());url=checkedUrl(parsed.href,parsed.hostname.toLowerCase());}catch(error){return json({error:error instanceof ActionNetworkError&&error.code==='https_only'?'The MCP server address must start with https://':'Enter the MCP server address, for example https://mcp.example.com/mcp.'},400);}
   const header=clean(raw.auth_header_name||'Authorization',60);
   if(!/^[A-Za-z0-9-]+$/.test(header))return json({error:'Choose a valid header name.'},400);
   const secret=typeof body.secret==='string'?body.secret.trim():'';
   if(secret.length>2000)return json({error:'The secret is too long.'},400);
   if(existing?.secret_ciphertext&&existing.host!==url!.hostname.toLowerCase()&&!secret)return json({error:'The host has changed. Enter the secret again.'},400);
   const fields={name,url:url!.href,host:url!.hostname.toLowerCase(),auth_header_name:header,updated_by:actor,...(existing&&existing.host!==url!.hostname.toLowerCase()?{tools:[],status:'not_listed'}:{})};
   let row=existing?await Servers.update(existing.id,fields):await Servers.create({workspace_id:workspace.id,...fields,tools:[],status:'not_listed',has_secret:false});
   if(secret)row=await Servers.update(row.id,{secret_ciphertext:sealSecret(workspace.id,row.id,secret),has_secret:true});
   await audit(existing?'server_update':'server_create',existing?publicServer(existing):null,{...publicServer(row),secret_replaced:!!secret});
   return json({ok:true,server:publicServer(row)});
  }

  if(body.action==='server_tools'){
   const server=await own(Servers,body.id);if(!server)return json({error:'That server was not found.'},404);
   try{
    const secret=server.secret_ciphertext?openSecret(workspace.id,server.id,server.secret_ciphertext):'';
    const result:any=await mcpCall({url:server.url,host:server.host,authHeader:server.auth_header_name,secret,method:'tools/list',params:{}});
    const tools=(Array.isArray(result?.tools)?result.tools:[]).slice(0,50).map((t:any)=>({name:clean(t?.name,120),description:clean(t?.description,500),
     input_schema:t?.inputSchema&&typeof t.inputSchema==='object'?JSON.parse(JSON.stringify(t.inputSchema).slice(0,20000)):{type:'object',properties:{}}})).filter((t:any)=>t.name);
    const row=await Servers.update(server.id,{tools,listed_at:new Date().toISOString(),status:'connected',last_error:''});
    return json({ok:true,server:publicServer(row)});
   }catch(error){
    const code=error instanceof ActionNetworkError?error.code:'failed';
    await Servers.update(server.id,{status:'error',last_error:explain(code)}).catch(()=>{});
    return json({error:'Engage could not list this server’s tools. '+explain(code)},502);
   }
  }

  if(body.action==='server_delete'){
   const server=await own(Servers,body.id);if(!server)return json({error:'That server was not found.'},404);
   const linked=(await listActions()).filter((a:any)=>a.kind==='mcp'&&a.config?.server_id===server.id);
   if(linked.length)return json({error:'Remove the Detent Actions that use this server first.'},409);
   await Servers.delete(server.id);await audit('server_delete',publicServer(server),null);
   return json({ok:true});
  }

  if(body.action==='enable_mcp_tool'){
   const server=await own(Servers,body.serverId);if(!server)return json({error:'That server was not found.'},404);
   const tool=(server.tools||[]).find((t:any)=>t.name===body.tool);if(!tool)return json({error:'List the server’s tools again and choose one.'},404);
   const values=normaliseAction({name:body.name||tool.name,when_to_use:body.when_to_use||tool.description,what_it_does:tool.description,kind:'mcp',
    inputs:inputsFromSchema(tool.input_schema),config:{server_id:server.id,mcp_tool:tool.name,input_schema:tool.input_schema},say_success:body.say_success,
    say_failure:body.say_failure,say_waiting:body.say_waiting,confirm_required:body.confirm_required===true,enabled:false});
   const saved=await atomic('detent-actions:'+workspace.id,async()=>{
    const policy=await readPolicy(service,workspace.id);if((await listActions()).length>=policy.max_actions)return {limit:policy.max_actions};
    return {row:await Actions.create({workspace_id:workspace.id,...values,tool_name:TOOL_PREFIX+slug(values.name)+'_'+randomBytes(3).toString('hex'),revision:1,updated_by:actor,has_secret:false})};
   });
   if(saved.limit)return json({error:'Your plan includes '+saved.limit+' Detent Actions. Remove one, or ask Detent to raise your limit.'},409);
   await done();await audit('create',null,publicAction(saved.row));
   return json({ok:true,detentAction:publicAction(saved.row)});
  }

  if(body.action==='staff_overview'){
   if(!staff)return json({error:'Detent staff only.'},403);
   const [actions,policy,runs]=await Promise.all([listActions(),readPolicy(service,workspace.id),Runs.filter({workspace_id:workspace.id},'-created_date',1000)]);
   const since=Date.now()-30*86400000;
   const recent=(runs||[]).filter((r:any)=>!r.test&&Date.parse(r.created_date)>=since);
   const stats=actions.map((a:any)=>{const mine=recent.filter((r:any)=>r.action_id===a.id);const ok=mine.filter((r:any)=>r.status==='succeeded').length,failed=mine.filter((r:any)=>r.status==='failed').length;
    return {id:a.id,name:a.name,kind:a.kind,enabled:a.enabled===true,runs:ok+failed,succeeded:ok,failed,refused:mine.filter((r:any)=>r.status==='refused').length,
     failure_rate:ok+failed?Math.round(failed/(ok+failed)*1000)/10:0,last_run_at:a.last_run_at||'',last_status:a.last_status||''};});
   return json({policy,count:actions.length,actions:stats,runs:(runs||[]).slice(0,50).map(publicRun)});
  }

  if(body.action==='set_policy'){
   if(!staff)return json({error:'Detent staff only.'},403);
   const before=await readPolicy(service,workspace.id);
   const bound=(value:any,min:number,max:number,fallback:number)=>{const n=Math.round(Number(value));return Number.isFinite(n)&&n>=min&&n<=max?n:fallback;};
   const next={max_actions:bound(body.max_actions,0,HARD_MAX_ACTIONS,before.max_actions),per_visitor_per_hour:bound(body.per_visitor_per_hour,1,100,before.per_visitor_per_hour),
    per_workspace_per_hour:bound(body.per_workspace_per_hour,1,10000,before.per_workspace_per_hour),updated_by:actor,updated_at:new Date().toISOString()};
   if(before.id)await service.entities.DetentActionPolicy.update(before.id,next);else await service.entities.DetentActionPolicy.create({workspace_id:workspace.id,...next});
   const {id:_b,...beforeView}=before;
   await recordStaffAudit(service,{workspaceId:workspace.id,actor,action:'detent_actions.set_policy',before:beforeView,after:next,reason:clean(body.reason,500)});
   return json({ok:true,policy:await readPolicy(service,workspace.id)});
  }

  return json({error:'Unknown action.'},400);
 }catch(error){
  if(error instanceof ActionConfigError)return json({error:error.message},400);
  return json({error:'Detent Actions could not be updated. Please try again.'},500);
 }
}

function publicRun(r:any){
 return {id:r.id,action_id:r.action_id,action_name:r.action_name,conversation_id:r.conversation_id,status:r.status,test:r.test===true,channel:r.channel||'',
  error:explain(r.error_code||''),error_code:r.error_code||'',http_status:r.http_status||0,duration_ms:r.duration_ms||0,args:r.args_redacted||{},
  data:r.response_summary?.data||{},started_at:r.started_at||r.created_date,finished_at:r.finished_at||''};
}
