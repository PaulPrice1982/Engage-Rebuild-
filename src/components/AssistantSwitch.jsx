import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {formatDateTime} from '@/lib/format';

// Spec v3.2 C1: the kill switches in the console. Turning a switch off asks once (with an optional reason); turning it
// back on is immediate. The server records every change in the staff audit log.
const invoke=async(body)=>{const response=await base44.functions.invoke('manageAssistantSwitch',body);return response?.data??response;};
const failure=(err,fallback)=>err?.response?.data?.error||err?.message||fallback;
const changed=(item)=>item?.changed_at?' Changed '+formatDateTime(item.changed_at)+(item.changed_by?' by '+item.changed_by:'')+(item.reason?'. Reason: '+item.reason:'')+'.':'';

// One confirmation for switching off, with an optional reason.
export function ConfirmSwitchOff({title,detail,busy,onConfirm,onCancel}){
 const [reason,setReason]=useState('');
 return <div role="dialog" aria-label={title} className="mt-3 space-y-3 rounded-sm border bg-background p-4">
  <p className="text-sm font-medium">{title}</p>
  <p className="text-xs text-muted-foreground">{detail}</p>
  <label className="block space-y-1 text-xs"><span>Reason (optional)</span><Textarea aria-label="Reason (optional)" rows={2} maxLength={500} value={reason} onChange={event=>setReason(event.target.value)}/></label>
  <div className="flex flex-wrap gap-2"><Button size="sm" variant="destructive" disabled={busy} onClick={()=>onConfirm(reason)}>{busy?'Switching off…':'Switch off'}</Button><Button size="sm" variant="outline" disabled={busy} onClick={onCancel}>Cancel</Button></div>
 </div>;
}

const OFF_DETAIL='Visitors stop seeing the chat button within a minute, new chats, voice calls and forms are refused, and calls in progress end. Leads, bookings, history and settings are kept.';

// "Assistant on website" for the customer (Dashboard and Settings > Add to website). Staff see Detent's switch too.
export default function AssistantSwitch({workspace,adminMode=false,onChange=undefined,variant='settings'}){
 const [switches,setSwitches]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState('');
 useEffect(()=>{let current=true;setError('');
  invoke({action:'get',workspaceId:workspace.id}).then(data=>{if(current)setSwitches(data.switches);}).catch(err=>{if(current)setError(failure(err,'The assistant switch could not be loaded.'));});
  return ()=>{current=false;};},[workspace.id,workspace.status,workspace.assistant_on_website]);
 const change=async(action,on,reason='')=>{
  setBusy(true);setError('');
  try{const data=await invoke({action,workspaceId:workspace.id,on,confirm:!on,reason});setSwitches(data.switches);setConfirm('');onChange?.(data.workspace);}
  catch(err){setError(failure(err,'The assistant switch could not be changed.'));}
  finally{setBusy(false);}
 };
 if(!switches)return error?<p role="alert" className="text-sm text-destructive">{error}</p>:<p className="text-sm text-muted-foreground">Loading the assistant switch…</p>;
 const {customer,detent,platform}=switches,byDetent=switches.switchedOffByDetent;
 const headline=switches.on?'On':'Off';
 return <section aria-label="Assistant on website" data-variant={variant} className={'rounded-lg border bg-card p-5'+(switches.on?'':' border-amber-400')}>
  <div className="flex flex-wrap items-start justify-between gap-3">
   <div>
    <h3 className="font-semibold">Assistant on website: <span className={switches.on?'text-emerald-700':'text-amber-700'}>{headline}</span></h3>
    <p className="mt-1 text-sm text-muted-foreground">{switches.on?'Visitors can chat, call and send forms from your website.':byDetent?'Switched off by Detent.':switches.account==='onboarding'?'Not live yet: Detent is finishing the set-up.':switches.account?'The customer account is '+switches.account+'.':adminMode?'The customer has switched the assistant off. Visitors see nothing on their website.':'You have switched the assistant off. Visitors see nothing on your website.'}</p>
    {byDetent&&<p className="mt-1 text-sm">{switches.contact}</p>}
    {!byDetent&&!switches.account&&!customer.on&&<p className="mt-1 text-xs text-muted-foreground">{changed(customer)}</p>}
   </div>
   {/* While Detent's switch is off the headline is Off even if the customer's own switch is on, so the customer is
       never offered Turn off next to Off: they see a disabled Turn on, and staff use the Detent controls below. */}
   {!switches.account&&byDetent&&customer.on&&!adminMode&&<Button disabled>Turn on</Button>}
   {!switches.account&&!(byDetent&&customer.on)&&(customer.on
    ?<Button variant="outline" disabled={busy||confirm==='customer'} onClick={()=>setConfirm('customer')}>Turn off</Button>
    :<Button disabled={busy||(byDetent&&!adminMode)} onClick={()=>change('setCustomer',true)}>{busy?'Turning on…':'Turn on'}</Button>)}
  </div>
  {confirm==='customer'&&<ConfirmSwitchOff title="Switch the assistant off on your website?" detail={OFF_DETAIL} busy={busy} onConfirm={reason=>change('setCustomer',false,reason)} onCancel={()=>setConfirm('')}/>}
  {adminMode&&<div className="mt-4 space-y-2 border-t pt-3 text-sm">
   <p><strong>Customer switch:</strong> {customer.on?'On':'Off'}.{changed(customer)}</p>
   <div className="flex flex-wrap items-center gap-3"><p><strong>Detent switch for this customer:</strong> {detent.on?'On':'Off'}.{changed(detent)}</p>
    {detent.available&&<Button size="sm" variant="outline" disabled={busy||confirm==='detent'} onClick={()=>detent.on?setConfirm('detent'):change('setDetent',true)}>{detent.on?'Switch off for this customer':'Switch on for this customer'}</Button>}</div>
   {confirm==='detent'&&<ConfirmSwitchOff title="Switch this customer's assistant off?" detail={OFF_DETAIL+' The customer sees "Switched off by Detent" and cannot switch it back on.'} busy={busy} onConfirm={reason=>change('setDetent',false,reason)} onCancel={()=>setConfirm('')}/>}
   <p><strong>Platform switch:</strong> {platform.on?'On':'Off for every customer'}. Change it in Command Centre, Platform settings.</p>
  </div>}
  {error&&<p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
 </section>;
}

// Detent's per-customer switch on its own (Staff controls and the Customers list). Staff only.
export function DetentSwitchButton({workspace,onChange=undefined}){
 const [busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState('');
 const on=workspace.status==='active',blocked=(workspace.customer_state&&workspace.customer_state!=='active')||workspace.onboarding?.status==='draft';
 const change=async(next,reason='')=>{setBusy(true);setError('');try{const data=await invoke({action:'setDetent',workspaceId:workspace.id,on:next,confirm:!next,reason});setConfirm(false);onChange?.(data.workspace);}catch(err){setError(failure(err,'The Detent switch could not be changed.'));}finally{setBusy(false);}};
 return <div className="space-y-2">
  <Button size="sm" variant="outline" disabled={busy||blocked||confirm} onClick={()=>on?setConfirm(true):change(true)}>{on?'Detent switch: On · Switch off':'Detent switch: Off · Switch on'}</Button>
  {confirm&&<ConfirmSwitchOff title={'Switch off the assistant for '+(workspace.business_name||'this customer')+'?'} detail={OFF_DETAIL+' The customer sees "Switched off by Detent" and cannot switch it back on.'} busy={busy} onConfirm={reason=>change(false,reason)} onCancel={()=>setConfirm(false)}/>}
  {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
 </div>;
}

// The whole-platform switch (Command Centre, Platform settings). Every Detent staff member sees it; only a platform
// owner can change it (the server refuses anyone else and records the attempt).
export function PlatformSwitchCard(){
 const [platform,setPlatform]=useState(null),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let current=true;invoke({action:'platform'}).then(data=>{if(current)setPlatform(data.platform);}).catch(err=>{if(current)setError(failure(err,'The platform switch could not be loaded.'));});return ()=>{current=false;};},[]);
 const change=async(next,reason='')=>{setBusy(true);setError('');try{const data=await invoke({action:'setPlatform',on:next,confirm:!next,reason});setPlatform(data.platform);setConfirm(false);}catch(err){setError(failure(err,'The platform switch could not be changed.'));}finally{setBusy(false);}};
 return <article aria-label="Assistant on every website" className={'rounded-lg border p-5 lg:col-span-2'+(platform&&!platform.on?' border-amber-400':'')}>
  <div className="flex flex-wrap items-start justify-between gap-3"><div>
   <h3 className="font-semibold">Assistants on every customer website: {platform?(platform.on?'On':'Off'):'…'}</h3>
   <p className="mt-1 text-xs text-muted-foreground">Switches every customer's assistant off at once, whatever their own switches say. Customers see "Switched off by Detent".{changed(platform)}</p>
  </div>
  {platform&&<Button variant={platform.on?'outline':'default'} disabled={busy||confirm||platform.canChange===false} onClick={()=>platform.on?setConfirm(true):change(true)}>{platform.on?'Switch off for every customer':'Switch back on'}</Button>}</div>
  {platform?.canChange===false&&<p role="note" className="mt-2 text-sm text-muted-foreground">Only a platform owner can switch every customer's assistant off or back on. To stop one customer's assistant, use the Detent switch on that customer's page.</p>}
  {confirm&&<ConfirmSwitchOff title="Switch off the assistant for every customer?" detail={OFF_DETAIL+' This applies to every customer on this platform.'} busy={busy} onConfirm={reason=>change(false,reason)} onCancel={()=>setConfirm(false)}/>}
  {error&&<p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
 </article>;
}
