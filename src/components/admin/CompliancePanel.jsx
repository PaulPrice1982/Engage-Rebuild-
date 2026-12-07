import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// REG-01 and REG-06 (Master Requirements v1.0), Detent staff. Sector policy packs: which pack this customer runs on.
// A DRAFT pack (legal SRA, financial services FCA) cannot be switched on until the customer's compliance approver is
// recorded for that exact version. Conversation audit export: the redacted record of one conversation for a complaint.
export default function CompliancePanel({workspace}){
 const [view,setView]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const [approval,setApproval]=useState({pack_id:'',name:'',role:'',email:'',statement:'',confirmed:false}),[reason,setReason]=useState(''),[conversationId,setConversationId]=useState(''),[exportReason,setExportReason]=useState('');
 const call=async(payload,done)=>{setBusy(true);setError('');setMessage('');try{const {data}=await base44.functions.invoke('manageCompliance',{workspaceId:workspace.id,...payload});if(data.packs)setView(data);done?.(data);}catch(err){setError(err?.response?.data?.error||'That could not be completed. Please try again.');}finally{setBusy(false);}};
 useEffect(()=>{void call({action:'get'});},[workspace.id]);
 if(!view)return <section aria-label="Sector policy and audit"><p role={error?'alert':'status'} className="text-sm text-muted-foreground">{error||'Loading sector policy…'}</p></section>;
 const download=record=>{try{const blob=new Blob([JSON.stringify(record,null,2)],{type:'application/json'});const link=document.createElement('a');link.href=URL.createObjectURL(blob);link.download='conversation-audit-'+record.conversation.id+'.json';link.click();URL.revokeObjectURL(link.href);}catch{/* the record is still shown as saved */}};
 const drafts=view.packs.filter(pack=>pack.approvalRequired);
 return <section className="max-w-2xl space-y-5 rounded-lg border p-4" aria-label="Sector policy and audit">
  <div><h3 className="text-lg font-semibold">Sector policy</h3><p className="mt-1 text-sm text-muted-foreground">The server refuses anything the active pack does not allow. Visitors and the AI model cannot change it.</p></div>
  <ul className="space-y-2">{view.packs.map(pack=><li key={pack.key} className="rounded-md border p-3 text-sm" data-pack={pack.id}>
   <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{pack.label} · version {pack.version}</span>
    <span className="text-xs">{pack.active?'Active':pack.status==='draft'?(pack.approved?'Draft, approver recorded':'Draft, needs the customer’s compliance approver'):'Approved'}</span></div>
   <p className="mt-1 text-xs text-muted-foreground">{pack.summary}</p>
   <p className="mt-1 text-xs">Refuses: {pack.refuses.map(item=>item.label).join('; ')}</p>
   {!pack.active&&<Button size="sm" className="mt-2" disabled={busy||(pack.approvalRequired&&!pack.approved)} onClick={()=>call({action:'activatePack',packId:pack.id,reason},()=>setMessage(pack.label+' is now active.'))}>Switch on</Button>}
  </li>)}</ul>
  <label className="grid gap-1 text-sm">Reason for a change<input aria-label="Reason for a policy change" className="rounded-md border bg-background px-3 py-2" value={reason} onChange={e=>setReason(e.target.value)}/></label>
  {view.activePack.id!=='general'&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>call({action:'deactivatePack',reason},()=>setMessage('Returned to the platform baseline.'))}>Return to platform baseline</Button>}
  <details className="rounded-md border p-3"><summary className="cursor-pointer text-sm font-medium">Record the customer’s compliance approver</summary>
   <div className="mt-3 grid gap-2 text-sm">
    <label className="grid gap-1">Draft pack<select aria-label="Draft pack" className="rounded-md border bg-background px-3 py-2" value={approval.pack_id} onChange={e=>setApproval({...approval,pack_id:e.target.value})}><option value="">Choose a pack</option>{drafts.map(pack=><option key={pack.key} value={pack.id}>{pack.label} (version {pack.version})</option>)}</select></label>
    {['name','role','email'].map(key=><label key={key} className="grid gap-1">{key==='name'?'Approver’s name':key==='role'?'Their role':'Their email address'}<input aria-label={'Approver '+key} className="rounded-md border bg-background px-3 py-2" value={approval[key]} onChange={e=>setApproval({...approval,[key]:e.target.value})}/></label>)}
    <label className="grid gap-1">Approval note (optional)<input aria-label="Approval note" className="rounded-md border bg-background px-3 py-2" value={approval.statement} onChange={e=>setApproval({...approval,statement:e.target.value})}/></label>
    <label className="flex gap-2 text-xs"><input type="checkbox" checked={approval.confirmed} onChange={e=>setApproval({...approval,confirmed:e.target.checked})}/>This person approved this exact pack version for the customer’s business.</label>
    <Button size="sm" disabled={busy} onClick={()=>call({action:'recordApproval',approval},()=>setMessage('Compliance approver recorded.'))}>Record approver</Button>
   </div></details>
  {view.approval&&<p className="text-xs text-muted-foreground">Recorded approver: {view.approval.name}, {view.approval.role}, for {view.approval.pack_id} version {view.approval.pack_version}.</p>}
  <div className="border-t pt-4"><h3 className="text-lg font-semibold">Conversation audit export</h3><p className="mt-1 text-sm text-muted-foreground">For a complaint: policy version, sources, actions, reasons, consent, times and outcomes. Contact details and card numbers are masked; no prompts, model reasoning or keys are included. Every export is logged.</p>
   <div className="mt-2 grid gap-2 sm:grid-cols-2"><label className="grid gap-1 text-sm">Conversation ID<input aria-label="Conversation ID" className="rounded-md border bg-background px-3 py-2" value={conversationId} onChange={e=>setConversationId(e.target.value)}/></label>
   <label className="grid gap-1 text-sm">Complaint or case reference<input aria-label="Complaint reference" className="rounded-md border bg-background px-3 py-2" value={exportReason} onChange={e=>setExportReason(e.target.value)}/></label></div>
   <Button size="sm" className="mt-2" disabled={busy||!conversationId.trim()} onClick={()=>call({action:'exportAudit',conversationId:conversationId.trim(),reason:exportReason},data=>{if(data.record){download(data.record);setMessage('Audit record exported: '+data.record.timeline.length+' messages and '+data.record.events.length+' recorded decisions.');}})}>Export audit record</Button></div>
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}{message&&<p role="status" className="text-sm">{message}</p>}
 </section>;
}
