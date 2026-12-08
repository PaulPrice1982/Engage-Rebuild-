// Spec v3.2 C1: the kill switches, for the console.
//  get          {workspaceId}                      every switch for one customer (owner, customer admins, staff)
//  setCustomer  {workspaceId,on,confirm?,reason?}  "Assistant on website" (owner, customer admins, staff)
//  setDetent    {workspaceId,on,confirm?,reason?}  Detent's per-customer switch, the former "Pause assistant" (staff)
//  platform     {}                                 the whole-platform switch (any Detent staff can see it)
//  setPlatform  {on,confirm?,reason?}              switch every customer's assistant off or back on (platform owners only)
// Turning a switch off needs confirm:true; turning it on is immediate. Every change is audited (shared/kill-switch.ts).
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {readPlatformSwitch,switchState} from '../../shared/kill-switch.ts';
import {setCustomerSwitch,setDetentSwitch,setPlatformSwitch,SwitchError} from '../../shared/kill-switch-admin.ts';
import {sweepSwitchedOffVoice} from '../../runtime/live-voice.ts';
import {staffRole} from '../../shared/staff-governance.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';

// Calls in progress on this process end at once; other processes end theirs on their next sweep.
const endCalls=()=>{void Promise.resolve().then(()=>sweepSwitchedOffVoice()).catch(()=>{});};

export default async function(req:Request){
 try{
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in.'},{status:401});
  const body:any=await req.json().catch(()=>({})),service=client.asServiceRole,staff=user.role==='admin',actor=String(user.email||user.id||'unknown');
  const change={actor,on:body.on,confirm:body.confirm===true,reason:body.reason,staff};
  if(body.action==='platform'||body.action==='setPlatform'){
   if(!staff)return Response.json({error:'Only Detent super admins can use the platform switch.'},{status:403});
   // v0.7 fix-staff (decision 08/12/2026): switching every customer's assistant off, or back on, is for platform owners
   // only (an explicit owner or ENGAGE_PLATFORM_OWNERS). Administrators keep each customer's own Detent switch for a
   // single-customer emergency. A refused attempt is audited.
   const owner=staffRole(user)==='owner';
   if(body.action==='setPlatform'&&!owner){
    const current=await readPlatformSwitch(service,{fresh:true});
    await recordStaffAudit(service,{actor,action:'kill_switch.platform.refused',before:{on:current.on},after:{requested:body.on===true?'on':'off'},reason:'Refused: only a platform owner can change the platform switch.'+(body.reason?' Reason given: '+String(body.reason).slice(0,500):'')});
    return Response.json({error:'Only a platform owner can switch every customer\'s assistant off or back on. To stop one customer\'s assistant, use that customer\'s Detent switch, or ask a platform owner.'},{status:403});
   }
   const platform=body.action==='setPlatform'?await setPlatformSwitch(service,change):await readPlatformSwitch(service,{fresh:true});
   if(body.action==='setPlatform')endCalls();
   return Response.json({platform:{...platform,canChange:owner}});
  }
  if(!['get','setCustomer','setDetent'].includes(body.action))return Response.json({error:'Unknown action.'},{status:400});
  const auth=await authorizeWorkspace(client,user,body.workspaceId);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  let workspace=auth.workspace;
  if(body.action==='setDetent'){
   if(!staff)return Response.json({error:'Only Detent can use this switch.'},{status:403});
   workspace=await setDetentSwitch(service,workspace,change);endCalls();
  }
  if(body.action==='setCustomer'){workspace=await setCustomerSwitch(service,workspace,change);endCalls();}
  return Response.json({workspace,switches:switchState(workspace,await readPlatformSwitch(service,{fresh:true}),{staff})});
 }catch(error){
  if(error instanceof SwitchError)return Response.json({error:error.message},{status:error.status});
  return Response.json({error:'The assistant switch could not be changed. Please try again.'},{status:500});
 }
}
