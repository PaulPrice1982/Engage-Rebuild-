// Spec v3.2 C1: changing the kill switches. Each change is checked, written and recorded in the staff audit log
// (who, when, which switch, before and after, optional reason). Reading the switches is in kill-switch.ts.
import {recordStaffAudit} from './staff-audit.ts';
import {readPlatformSwitch,resetPlatformSwitchCache,platformRow,customerSwitchOn,detentSwitchOn,accountBlocked,cleanReason,DETENT_CONTACT,PLATFORM_SWITCH} from './kill-switch.ts';
export class SwitchError extends Error{status:number;constructor(message:string,status=400){super(message);this.status=status;}}

type Change={actor:string;on:boolean;reason?:string;confirm?:boolean;staff?:boolean};
const needsConfirm=(change:Change,label:string)=>{if(change.on===false&&change.confirm!==true)throw new SwitchError('Confirm that you want to switch the '+label+' off.');};
const checkOn=(value:any)=>{if(typeof value!=='boolean')throw new SwitchError('Choose on or off.');};

// The customer's own switch. Owners and customer admins may turn it off at any time. They cannot turn the assistant
// back on while Detent has it switched off (per customer or for the whole platform); staff can change it regardless.
export async function setCustomerSwitch(service:any,ws:any,change:Change){
 checkOn(change.on);needsConfirm(change,'assistant');
 const before={on:customerSwitchOn(ws)};
 if(before.on===change.on)return ws;
 if(change.on&&!change.staff){
  const platform=await readPlatformSwitch(service,{fresh:true});
  if(!platform.on||(!accountBlocked(ws)&&!detentSwitchOn(ws)))throw new SwitchError('Switched off by Detent. '+DETENT_CONTACT,409);
 }
 const updated=await service.entities.Workspace.update(ws.id,{assistant_on_website:change.on,assistant_switch_changed_at:new Date().toISOString(),assistant_switch_changed_by:change.actor,assistant_switch_reason:cleanReason(change.reason)});
 await recordStaffAudit(service,{workspaceId:ws.id,actor:change.actor,action:'kill_switch.customer.'+(change.on?'on':'off'),before,after:{on:change.on},reason:cleanReason(change.reason)});
 return updated;
}

// Detent's per-customer switch (the former "Pause assistant"). Staff only. A suspended, archived or onboarding customer
// is changed through the customer actions, so the switch is unavailable for them.
export async function setDetentSwitch(service:any,ws:any,change:Change){
 checkOn(change.on);needsConfirm(change,'assistant for this customer');
 if(ws.customer_state&&ws.customer_state!=='active')throw new SwitchError('Reactivate or restore the customer first.',409);
 if(ws.onboarding?.status==='draft')throw new SwitchError('Finish onboarding before switching the assistant on or off.',409);
 const before={on:detentSwitchOn(ws)};
 if(before.on===change.on)return ws;
 const updated=await service.entities.Workspace.update(ws.id,{status:change.on?'active':'paused',detent_switch_changed_at:new Date().toISOString(),detent_switch_changed_by:change.actor,detent_switch_reason:cleanReason(change.reason)});
 await recordStaffAudit(service,{workspaceId:ws.id,actor:change.actor,action:'kill_switch.detent.'+(change.on?'on':'off'),before,after:{on:change.on},reason:cleanReason(change.reason)});
 return updated;
}

// The whole-platform switch. Super admins only (checked by the caller).
export async function setPlatformSwitch(service:any,change:Change){
 checkOn(change.on);needsConfirm(change,'assistant for every customer');
 const row=await platformRow(service);
 const before={on:row?.enabled!==false};
 if(before.on!==change.on){
  const values={name:PLATFORM_SWITCH,enabled:change.on,changed_at:new Date().toISOString(),changed_by:change.actor,reason:cleanReason(change.reason)};
  if(row)await service.entities.PilotSettings.update(row.id,values);else await service.entities.PilotSettings.create(values);
  await recordStaffAudit(service,{actor:change.actor,action:'kill_switch.platform.'+(change.on?'on':'off'),before,after:{on:change.on},reason:cleanReason(change.reason)});
 }
 resetPlatformSwitchCache();
 return readPlatformSwitch(service,{fresh:true});
}
