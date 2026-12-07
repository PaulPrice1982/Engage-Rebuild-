// Spec v3.2 C1: the kill switches, for the console.
//  get          {workspaceId}                      every switch for one customer (owner, customer admins, staff)
//  setCustomer  {workspaceId,on,confirm?,reason?}  "Assistant on website" (owner, customer admins, staff)
//  setDetent    {workspaceId,on,confirm?,reason?}  Detent's per-customer switch, the former "Pause assistant" (staff)
//  platform     {}                                 the whole-platform switch (super admins)
//  setPlatform  {on,confirm?,reason?}              switch every customer's assistant off or back on (super admins)
// Turning a switch off needs confirm:true; turning it on is immediate. Every change is audited (shared/kill-switch.ts).
import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {readPlatformSwitch,switchState} from '../../shared/kill-switch.ts';
import {setCustomerSwitch,setDetentSwitch,setPlatformSwitch,SwitchError} from '../../shared/kill-switch-admin.ts';
import {sweepSwitchedOffVoice} from '../../runtime/live-voice.ts';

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
   const platform=body.action==='setPlatform'?await setPlatformSwitch(service,change):await readPlatformSwitch(service,{fresh:true});
   if(body.action==='setPlatform')endCalls();
   return Response.json({platform});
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
