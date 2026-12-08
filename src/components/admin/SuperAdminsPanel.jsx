import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {useAuth} from '@/lib/AuthContext';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import SuperAdminCredentials from '@/components/admin/SuperAdminCredentials';
import {formatDateTime} from '@/lib/format';

const DAYS=[30,14,7,1];
// v0.7: staff roles, as in Revenue Office. Owners manage staff, archive customers, export customer data, edit plans and
// prices and approve discounts; administrators do everything else. Only an owner changes access here.
export const ROLE_LABELS={owner:'Platform owner',administrator:'Administrator'};
const when=value=>formatDateTime(value);
function statusOf(item){
 if(item.revoked)return 'Revoked';
 if(!Number.isFinite(Date.parse(item.expires_at))||Date.parse(item.expires_at)<=Date.now())return 'Expired';
 return 'Active';
}

export default function SuperAdminsPanel(){
 const {user}=useAuth();
 const [accounts,setAccounts]=useState([]);
 const [items,setItems]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const [busy,setBusy]=useState(false),[fullName,setFullName]=useState(''),[email,setEmail]=useState(''),[days,setDays]=useState('30'),[role,setRole]=useState('administrator');
 const owner=user?.staff_role!=='administrator';
 const [issued,setIssued]=useState(null),[confirm,setConfirm]=useState(null);
 const load=useCallback(async()=>{
  try{const {data}=await base44.functions.invoke('manageAdminAccess',{action:'list'});setItems(data.items||[]);setAccounts(data.accounts||[]);}
  catch(err){setError(err?.response?.data?.error||'Could not load super admins.');}
  finally{setLoading(false);}
 },[]);
 useEffect(()=>{load();},[load]);
 const hideIssued=useCallback(()=>setIssued(null),[]);
 async function act(action,values){
  setBusy(true);setError('');setNotice('');
  try{
   const {data}=await base44.functions.invoke('manageAdminAccess',{action,email:values.email,fullName:values.fullName,days:values.days,staffRole:values.staffRole,kind:values.kind});
   if(data.password)setIssued(data);else setNotice(action==='setRole'?data.email+' is now '+(data.staff_role==='owner'?'a platform owner':'an administrator')+'. Their current sessions have ended.':data.email+' no longer has super admin access.');
   setFullName('');setEmail('');await load();
  }catch(err){setError(err?.response?.data?.error||'Could not update super admin access.');}
  finally{setBusy(false);setConfirm(null);}
 }
 return <div className="space-y-6">
  <section className="rounded-sm border bg-card p-5" aria-label="Your role"><p className="text-sm">Your role: <strong>{ROLE_LABELS[owner?'owner':'administrator']}</strong>. Platform owners manage staff, archive customers, export customer data, edit plans and prices and approve discounts. Administrators do everything else.</p></section>
  {owner&&<section className="rounded-sm border bg-card p-5">
   <h2 className="font-heading text-lg font-semibold">Add a super admin</h2>
   <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Grants access to every customer. The password is shown once. Set an expiry date; access can be revoked at any time.</p>
   <form className="mt-5 grid gap-4 sm:grid-cols-3" onSubmit={event=>{event.preventDefault();setConfirm({action:'issue',email,fullName,days:Number(days),staffRole:role});}}>
    <div className="space-y-2"><Label htmlFor="super-admin-name">Full name</Label><Input id="super-admin-name" value={fullName} onChange={e=>setFullName(e.target.value)} placeholder="Alex Morgan"/></div>
    <div className="space-y-2"><Label htmlFor="super-admin-email">Email</Label><Input id="super-admin-email" type="email" required value={email} onChange={e=>setEmail(e.target.value)} placeholder="alex@example.com"/></div>
    <div className="space-y-2"><Label htmlFor="super-admin-days">Access expires after</Label><select id="super-admin-days" className="h-10 w-full rounded-sm border bg-background px-3 text-sm" value={days} onChange={e=>setDays(e.target.value)}>{DAYS.map(value=><option key={value} value={value}>{value} {value===1?'day':'days'}</option>)}</select></div>
    <div className="space-y-2"><Label htmlFor="super-admin-role">Role</Label><select id="super-admin-role" className="h-10 w-full rounded-sm border bg-background px-3 text-sm" value={role} onChange={e=>setRole(e.target.value)}><option value="administrator">Administrator</option><option value="owner">Platform owner</option></select></div>
    <div className="sm:col-span-3 flex flex-wrap items-center gap-4"><Button disabled={busy||!email}>Add super admin</Button><span className="text-xs text-muted-foreground">Your sign-in address is {user?.email}. Another super admin rotates or revokes your own access.</span></div>
   </form>
  </section>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
  {issued&&<SuperAdminCredentials issued={issued} onDismiss={hideIssued}/>}
  {confirm&&<div role="dialog" aria-label="Confirm super admin change" className="space-y-3 rounded-sm border bg-background p-4">
   <p className="text-sm">{confirm.action==='issue'?'Give '+confirm.email+' super admin access with a new password'+(confirm.staffRole?' as '+ROLE_LABELS[confirm.staffRole]:'')+'? Any existing sessions for that address end immediately.':confirm.action==='setRole'?'Make '+confirm.email+' '+(confirm.staffRole==='owner'?'a platform owner':'an administrator')+'? Their current sessions end so the new role applies at once.':'Remove super admin access for '+confirm.email+'? Their password stops working immediately.'}</p>
   <div className="flex gap-3"><Button disabled={busy} onClick={()=>act(confirm.action,confirm)}>Confirm</Button><Button variant="outline" disabled={busy} onClick={()=>setConfirm(null)}>Cancel</Button></div>
  </div>}
  <section className="rounded-sm border bg-card p-5">
   <h2 className="font-heading text-lg font-semibold">Who has super admin access</h2>
   {loading?<p className="mt-3 text-sm text-muted-foreground">Loading super admins…</p>:<ul className="mt-4 divide-y">
    {user?.auth_method!=='detent_admin_password'&&<li className="flex flex-wrap items-center justify-between gap-3 py-4">
     <div><p className="text-sm font-medium">{user?.full_name||user?.email}</p><p className="mt-1 text-xs text-muted-foreground">{user?.email} · {ROLE_LABELS[owner?'owner':'administrator']} · your verified account · permanent access</p></div>
     <span className="text-xs uppercase tracking-wide text-muted-foreground">You</span>
    </li>}
    {items.map(item=>{const status=statusOf(item);return <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
     <div>
      <p className="text-sm font-medium">{item.full_name||item.email}{item.is_self?' · you':''}</p>
      <p className="mt-1 text-xs text-muted-foreground">{item.email} · {ROLE_LABELS[item.staff_role]||ROLE_LABELS.owner} · {status} · expires {when(item.expires_at)}</p>
      <p className="mt-1 text-xs text-muted-foreground">Added by {item.issued_by||'unknown'} · last sign-in {item.last_login_at?when(item.last_login_at):'never'}</p>
     </div>
     {!item.is_self&&owner&&<div className="flex flex-wrap gap-2">{!item.revoked&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>setConfirm({action:'setRole',email:item.email,staffRole:item.staff_role==='owner'?'administrator':'owner'})}>{item.staff_role==='owner'?'Make administrator':'Make platform owner'}</Button>}{!item.revoked&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>setConfirm({action:'revoke',email:item.email})}>Revoke access</Button>}<Button size="sm" variant="outline" disabled={busy} onClick={()=>setConfirm({action:'issue',email:item.email,fullName:item.full_name,days:30})}>New password</Button></div>}
    </li>;})}
    {/* v0.7 staff e2e: staff who sign in with their own account. Only a platform owner changes a role; never their own. */}
    {accounts.filter(item=>!item.is_self).map(item=><li key={'account-'+item.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
     <div>
      <p className="text-sm font-medium">{item.full_name||item.email}</p>
      <p className="mt-1 text-xs text-muted-foreground">{item.email} · {ROLE_LABELS[item.staff_role]||ROLE_LABELS.owner} · signs in with their own account · last sign-in {item.last_login_at?when(item.last_login_at):'never'}</p>
     </div>
     {owner&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>setConfirm({action:'setRole',kind:'account',email:item.email,staffRole:item.staff_role==='owner'?'administrator':'owner'})}>{item.staff_role==='owner'?'Make administrator':'Make platform owner'}</Button>}
    </li>)}
    {!items.length&&!accounts.some(item=>!item.is_self)&&user?.auth_method==='detent_admin_password'&&<li className="py-4 text-sm text-muted-foreground">No super admin passwords have been issued yet.</li>}
   </ul>}
  </section>
 </div>;
}