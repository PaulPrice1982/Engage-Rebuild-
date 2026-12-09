// v0.7 commerce: background work for Shop and payments, run by one process at a time (shared lease).
//  - every minute: release expired reservations and resume or cancel orders a crash left half way (orders.ts sweep);
//  - once a day per workspace: reconcile provider transactions with store orders and flag mismatches to staff.
// Starts only where the commerce_v1 capability is enabled for the environment. The same expiry is also applied when a
// visitor's chat reads its order, so a stopped schedule never leaves a visitor with a false "held" message.
import {entities,atomic} from './store.ts';
import {onlyOne} from './coordination.ts';
import {capabilityEnabled} from '../shared/capabilities.ts';
import {commerceEnv} from '../shared/commerce/env.ts';
import {sweepWorkspace} from '../shared/commerce/orders.ts';
import {reconcileWorkspace} from '../shared/commerce/reconcile.ts';
import {commerceAvailable} from '../shared/commerce/settings.ts';
const DAY=86_400_000;
export async function commerceTick({service={entities:entities('commerce-schedule')},now=Date.now(),reconcile=true}:{service?:any;now?:number;reconcile?:boolean}={}){
 const out={workspaces:0,expired:0,resumed:0,reconciled:0,flagged:0,errors:0};
 const tickStarted=Date.now();
 for(const settings of await service.entities.CommerceSettings.list('-created_date',1000)){
  const workspace=await service.entities.Workspace.get(settings.workspace_id).catch(()=>null);
  if(!workspace||!commerceAvailable(workspace))continue;
  out.workspaces++;
  try{
   // The clock moves on during the tick: a slow sweep must not time a payment attempt from when the tick started.
   const env=await commerceEnv(service,workspace.id,{lock:atomic,now:()=>now+(Date.now()-tickStarted)});
   const swept=await sweepWorkspace(env,workspace.id);out.expired+=swept.expired;out.resumed+=swept.resumed;out.errors+=swept.errors;
   if(reconcile&&(!settings.last_reconciled_at||now-Date.parse(settings.last_reconciled_at)>=DAY)){const result=await reconcileWorkspace(env);out.reconciled++;out.flagged+=result.flagged;}
  }catch{out.errors++;}
 }
 return out;
}
export function startCommerceSchedule(){
 if(!capabilityEnabled('commerce_v1'))return ()=>{};
 const run=()=>onlyOne('commerce:schedule',5*60_000,()=>commerceTick()).then(({ran,result})=>{if(ran&&result&&(result.expired||result.reconciled||result.flagged||result.errors))console.log(JSON.stringify({event:'commerce_schedule',...result}));}).catch(()=>console.error(JSON.stringify({event:'commerce_schedule_failed'})));
 const timer=setInterval(run,60_000),first=setTimeout(run,20_000);timer.unref?.();first.unref?.();
 return ()=>{clearInterval(timer);clearTimeout(first);};
}
