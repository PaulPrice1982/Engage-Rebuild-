// v0.7 staff console (item 15): support requests with SLA timers.
//
// Customer actions (the customer's own workspace, owner and customer admins):
//  list        the workspace's requests and replies
//  raise       a new request: subject, description, category, optional screenshot (PNG, JPEG or WebP, up to 3 MB);
//              from Ask Detent (source 'ask_detent'): subject, category, extra detail, transcript, screen, handoffKey
//  reply       add to the conversation; Detent is asked to respond again
//  reopen      reopen a closed request within 30 days
//  screenshot  the request's screenshot, for the customer's own request
// Detent staff actions (admin role); each change is written to the staff audit log:
//  queue       every customer's requests with SLA timers and the 90-day performance summary (status filter)
//  list, screenshot  as above for any customer
//  reply       reply to the customer (shown in the portal and emailed, recorded in the communications log)
//  assign      assign to a staff member (or clear)
//  severity    change P1 to P4; both deadlines are recalculated from when the request was raised
//  close / reopen
//  staff       the staff members a request can be assigned to
import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {readCareSettings,SEVERITY_IDS,SEVERITY_LABELS} from '../../shared/customer-care-settings.ts';
import {SUPPORT_CATEGORIES,classifySeverity,customerView,deadlines,helpHandoff,newMessage,readScreenshot,referenceFor,requestInput,saveScreenshot,staffView,supportPerformance} from '../../shared/support-requests.ts';
import {screenLabel} from '../../shared/help-sections.ts';
import {atomic} from '../../runtime/store.ts';
import {staffNotifier} from '../../runtime/customer-care.ts';
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
const fail=(error:string,status=400)=>Response.json({error},{status});
const portalLink=()=>(process.env.PUBLIC_ORIGIN||'')+'/portal?section=support';
export default async function(req:Request){
 try{
  const base44=createClientFromRequest(req),user=await requestUser(base44,req);
  if(!user)return fail('Sign in.',401);
  const body:any=await req.json().catch(()=>({})),service=base44.asServiceRole,action=String(body.action||'list'),staff=user.role==='admin';
  const settings=await readCareSettings(service),now=new Date();
  const meta={categories:Object.entries(SUPPORT_CATEGORIES).map(([value,label])=>({value,label})),severities:SEVERITY_IDS.map(id=>({id,...SEVERITY_LABELS[id],...settings.support.severities[id]}))};
  if(action==='queue'||action==='staff'||action==='performance'){
   if(!staff)return fail('Detent staff access required.',403);
   if(action==='staff')return Response.json({staff:list(await service.entities.User.filter({role:'admin'},undefined,200)).map((u:any)=>({email:u.email,name:u.full_name||u.email}))});
   const rows:any[]=[];for(let skip=0;skip<20000;skip+=1000){const batch=list(await service.entities.SupportRequest.filter({},'-created_date',1000,skip));rows.push(...batch);if(batch.length<1000)break;}
   const performance=supportPerformance(rows,settings,now);
   if(action==='performance')return Response.json({performance});
   const names=Object.fromEntries(list(await service.entities.Workspace.filter({id:{$in:[...new Set(rows.map(r=>r.workspace_id))].slice(0,500)}},'id',500)).map((w:any)=>[w.id,w.business_name]));
   const status=String(body.status||'active');
   const shown=rows.filter(r=>status==='all'||(status==='active'?r.status!=='closed':r.status===status)).slice(0,300).map(r=>staffView(r,settings,now,names));
   return Response.json({requests:shown,performance,meta});
  }
  const access=await authorizeWorkspace(base44,user,body.workspaceId);
  if(access.error){
   // A workspace member who may use Ask Detent but not raise requests is told who can (in-console help, 09/12/2026).
   // A suspended or deleted customer's member gets the suspended message from authorizeWorkspace instead, as everyone does.
   if(access.status===403&&body.source==='ask_detent'){const ws=await service.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null),email=String(user.email||'').toLowerCase();
    if(ws&&(!ws.customer_state||ws.customer_state==='active')&&(!user.pilot_workspace_id||user.pilot_workspace_id===ws.id)&&(ws.member_emails||[]).some((v:any)=>String(v).toLowerCase()===email))return fail('Only the account owner or a customer administrator can raise a support request with Detent. Ask one of them to raise it from Support, and share what Ask Detent told you.',403);}
   return fail(access.error,access.status);
  }
  const workspace=access.workspace,view=(row:any)=>staff?staffView(row,settings,now,{[workspace.id]:workspace.business_name}):customerView(row,settings,now);
  const load=async()=>{const row=await service.entities.SupportRequest.get(String(body.requestId||'')).catch(()=>null);return row&&row.workspace_id===workspace.id?row:null;};
  const audit=(name:string,before:any,after:any,reason='')=>recordStaffAudit(service,{workspaceId:workspace.id,actor:user.email,action:'support.'+name,before,after,reason});
  if(action==='list'){
   const rows=list(await service.entities.SupportRequest.filter({workspace_id:workspace.id},'-created_date',200));
   return Response.json({requests:rows.map(view),meta});
  }
  if(action==='raise'){
   // In-console help (09/12/2026): Ask Detent's "Talk to a person" raises through here with source 'ask_detent', the
   // help conversation and the screen (shared/support-requests.ts helpHandoff). One request per hand-off attempt.
   const fromHelp=body.source==='ask_detent';
   // Ask Detent's hand-off is the customer's own conversation. Detent staff raise a normal request for a customer instead.
   if(fromHelp&&staff)return fail('Detent staff raise requests for a customer from Support without Ask Detent. A hand-off from Ask Detent comes only from the customer.',403);
   const help:any=fromHelp?helpHandoff(body,screenLabel):null;if(help?.error)return fail(help.error);
   const input:any=requestInput(fromHelp?{subject:body.subject,category:body.category||'question',description:help.description}:body);if(input.error)return fail(input.error);
   const email=String(user.email||'').toLowerCase();
   const create=async()=>{
    // The repeat is found by its hand-off id in the query itself (a JSON field the store filters on), so it is found
    // however many other requests the workspace has raised since. It must be this workspace's and this person's.
    if(fromHelp){const earlier=list(await service.entities.SupportRequest.filter({workspace_id:workspace.id,handoff_key:help.key},'-created_date',20)).find((r:any)=>r.raised_by===email);if(earlier)return {row:earlier,repeat:true};}
    let screenshot_key='';
    if(body.screenshot){const saved:any=await saveScreenshot(workspace.id,body.screenshot);if(saved.error)return {error:saved.error};screenshot_key=saved.key;}
    const severity=staff&&(SEVERITY_IDS as readonly string[]).includes(body.severity)?body.severity:classifySeverity(input.subject+' '+(fromHelp?help.customerWords:input.description),input.category);
    const row=await service.entities.SupportRequest.create({workspace_id:workspace.id,reference:referenceFor(now),...input,severity,status:'open',raised_by:email,assigned_to:'',screenshot_key,
     messages:[],...deadlines(now,severity,settings),first_response_at:'',resolved_at:'',closed_at:'',reopened_at:'',reopen_count:0,last_activity_at:now.toISOString(),awaiting:'detent',
     ...(fromHelp?{source:'ask_detent',handoff_key:help.key,help_screen:help.screen,help_transcript:help.transcript}:{})});
    return {row,repeat:false};
   };
   const made:any=fromHelp?await atomic('support-handoff:'+workspace.id+':'+help.key,create):await create();
   if(made.error)return fail(made.error);
   const row=made.row,severity=row.severity as 'P1',target=settings.support.severities[severity]||settings.support.severities.P3;
   const sla={severity,first_response_hours:target.first_response_hours,clock:target.clock,first_response_due_at:row.first_response_due_at};
   if(made.repeat)return Response.json({request:view(row),sla,repeat:true,notice:'Request '+row.reference+' was already sent. Detent support will reply on the Support page and by email.'});
   if(staff)await audit('raised',null,{request:row.reference,severity});
   // staffNotifier catches each email's own failure (runtime/customer-care.ts), so a failed staff alert never fails or
   // repeats the customer's request. The request is in the staff queue with its SLA timer either way.
   await staffNotifier(service,settings)((severity==='P1'?'P1 CRITICAL: ':'')+'Support request '+row.reference+' ('+severity+' '+SEVERITY_LABELS[severity].name+') from '+workspace.business_name+(fromHelp?' via Ask Detent':''),
    ['A customer support request is waiting: '+input.subject,...(fromHelp?['The customer asked for a person from Ask Detent'+(help.screen?' on the '+screenLabel(help.screen)+' screen':'')+'. The help conversation is in the request.']:[]),'First response is due by '+new Date(row.first_response_due_at).toLocaleString('en-GB',{timeZone:'Europe/London',dateStyle:'short',timeStyle:'short'})+' UK time.','Open Support in the Command Centre to read it and reply.'],row.id);
   return Response.json({request:view(row),sla,notice:'Request '+row.reference+' sent. Detent support will reply here and by email.'});
  }
  if(action==='screenshot'){const row=await load();if(!row?.screenshot_key)return fail('No screenshot is attached.',404);const image=await readScreenshot(workspace.id,row.screenshot_key);return image?Response.json({image}):fail('The screenshot is no longer available.',404);}
  const row=await load();if(!row)return fail('Support request not found.',404);
  if(action==='reply'){
   const text=String(body.message||'').trim();if(text.length<2)return fail('Write a reply first.');if(text.length>5000)return fail('Keep the reply under 5,000 characters.');
   if(row.status==='closed')return fail('Reopen the request before replying.',409);
   const message=newMessage(user.email,staff?'staff':'customer',text),stamp=now.toISOString();
   const patch:any={messages:[...(row.messages||[]),message],last_activity_at:stamp,awaiting:staff?'customer':'detent'};
   if(staff){patch.status='answered';if(!row.first_response_at)patch.first_response_at=stamp;}else if(row.status==='answered')patch.status='open';
   const updated=await service.entities.SupportRequest.update(row.id,patch);
   if(staff){
    await audit('replied',{status:row.status},{status:'answered',request:row.reference,first_response:!row.first_response_at});
    const recipients=[...new Set([row.raised_by,workspace.owner_email].map(v=>String(v||'').toLowerCase()).filter(v=>v&&!v.endsWith('.invalid')))];
    let delivered=0;
    for(const to of recipients)await base44.integrations.Core.SendEmail({to,subject:'Detent support replied: '+row.reference,body:'Detent support has replied to your request "'+row.subject+'".\n\n'+text+'\n\nRead the conversation and reply in your Engage portal: '+portalLink(),log:{workspace_id:workspace.id,template:'support_reply',category:'support',related_id:row.id}}).then(()=>delivered++,()=>{});
    return Response.json({request:view(updated),notice:delivered===recipients.length?'Reply sent and the customer emailed.':'Reply saved and shown in the portal, but the email could not be delivered. See Communications.'});
   }
   return Response.json({request:view(updated),notice:'Reply sent to Detent support.'});
  }
  if(action==='reopen'){
   if(row.status!=='closed')return fail('This request is already open.',409);
   if(!staff&&now.getTime()-Date.parse(row.closed_at||row.updated_date)>30*86400000)return fail('This request was closed more than 30 days ago. Raise a new request instead.',409);
   const updated=await service.entities.SupportRequest.update(row.id,{status:'open',closed_at:'',resolved_at:'',resolution_breached_at:'',reopened_at:now.toISOString(),reopen_count:(Number(row.reopen_count)||0)+1,awaiting:'detent',last_activity_at:now.toISOString()});
   if(staff)await audit('reopened',{status:'closed'},{status:'open',request:row.reference},String(body.reason||''));
   return Response.json({request:view(updated),notice:'Request reopened.'});
  }
  if(!staff)return fail('Detent staff access required.',403);
  if(action==='assign'){
   const to=String(body.assignee||'').trim().toLowerCase();
   if(to&&!list(await service.entities.User.filter({email:to,role:'admin'},undefined,1)).length)return fail('Choose a Detent staff member.');
   const updated=await service.entities.SupportRequest.update(row.id,{assigned_to:to});
   await audit('assigned',{assigned_to:row.assigned_to||''},{assigned_to:to,request:row.reference});
   return Response.json({request:view(updated),notice:to?'Assigned to '+to+'.':'Assignment cleared.'});
  }
  if(action==='severity'){
   if(!(SEVERITY_IDS as readonly string[]).includes(body.severity))return fail('Choose P1, P2, P3 or P4.');
   if(body.severity===row.severity)return Response.json({request:view(row)});
   const due=deadlines(new Date(row.created_date),body.severity,settings);
   const updated=await service.entities.SupportRequest.update(row.id,{severity:body.severity,...due,first_response_warned_at:'',first_response_breached_at:'',resolution_breached_at:''});
   await audit('severity_changed',{severity:row.severity},{severity:body.severity,request:row.reference},String(body.reason||''));
   return Response.json({request:view(updated),notice:'Severity changed; deadlines recalculated from when the request was raised.'});
  }
  if(action==='close'){
   if(row.status==='closed')return fail('This request is already closed.',409);
   const stamp=now.toISOString(),updated=await service.entities.SupportRequest.update(row.id,{status:'closed',closed_at:stamp,resolved_at:row.resolved_at||stamp,awaiting:'',last_activity_at:stamp});
   await audit('closed',{status:row.status},{status:'closed',request:row.reference},String(body.reason||''));
   return Response.json({request:view(updated),notice:'Request closed.'});
  }
  return fail('Unknown support action.');
 }catch{return Response.json({error:'Support requests could not be loaded. Please retry.'},{status:500});}
}
