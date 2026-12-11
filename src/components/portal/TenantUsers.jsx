import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {formatDate,formatDateTime} from '@/lib/format';

// build5 users (11/12/2026): the customer admins' own Users page (portal, Settings, Users). Invite colleagues, change
// roles, withdraw or resend invitations, deactivate, reactivate and remove access, and read every change to who has
// access. The server (functions/manageTenantUsers) checks every action: only this workspace's admins, never above
// their own role, never the last active admin, and the primary admin changes only through Detent.
const ROLES={primary_admin:'Primary admin',customer_admin:'Customer admin',agent_user:'Assistant user'};
const RANK={primary_admin:3,customer_admin:2,agent_user:1};
const QUESTIONS={invite:'Send the invitation?',resend:'Send a new invitation?',withdraw:'Withdraw the invitation?',deactivate:'Deactivate this user?',reactivate:'Reactivate this user?',remove:'Remove their access?',update:'Change their role?'};
const EXPLAIN={
 invite:'An invitation email is sent. The link lasts {days} days.',
 resend:'A new invitation email is sent and the link lasts {days} days. Any earlier link stops working.',
 withdraw:'The link in the invitation email stops working at once. They stay in this list until you remove their access.',
 deactivate:'They are signed out at once and cannot sign in until reactivated. Their access and history are kept.',
 reactivate:'They can sign in again with their existing password.',
 remove:'They lose access to this workspace at their next request. Their account and any access to other businesses are kept.',
 update:'This changes what they can do in this workspace. Customer admins manage settings and users; assistant users can only use the assistant.',
};
const CONFIRM={invite:'Send invitation',resend:'Send new invitation',withdraw:'Withdraw invitation',deactivate:'Deactivate',reactivate:'Reactivate',remove:'Remove access',update:'Change role'};
const describe=value=>!value?'':Object.entries(value).filter(([key])=>!['email','expires_at','resent'].includes(key)).map(([key,item])=>key==='role'?ROLES[item]||item:key==='active'?(item?'active':'deactivated'):key==='invitation'?'invitation '+item:key==='owner_email'?'primary admin '+item:String(item)).join(', ');

export default function TenantUsers({workspace,onWorkspaceChange}){
 const [state,setState]=useState({users:[],history:[],my_role:'',invitation_days:7}),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState(''),[email,setEmail]=useState(''),[role,setRole]=useState('agent_user'),[sendNow,setSendNow]=useState(true),[pending,setPending]=useState(null),[reason,setReason]=useState('');
 const call=useCallback(body=>base44.functions.invoke('manageTenantUsers',{workspaceId:workspace.id,...body}),[workspace.id]);
 const load=useCallback(async()=>{setLoading(true);try{const [{data},{data:audit}]=await Promise.all([call({action:'list'}),call({action:'history'})]);setState({...data,history:audit?.items||[]});}catch(err){setError(err?.response?.data?.error||'Users could not be loaded. Refresh to retry.');}finally{setLoading(false);}},[call]);
 useEffect(()=>{load();},[load]);
 const days=state.invitation_days||7,mine=RANK[state.my_role]||0;
 const apply=data=>{if(data?.changes)onWorkspaceChange?.({...workspace,...data.changes});};
 async function run(next){
  setBusy(true);setError('');setNotice('');
  try{
   const action=next.action==='resend'?'invite':next.action;
   const {data}=await call({action,email:next.email,role:next.role,reason:reason.trim()||undefined});apply(data);
   let message=data?.notice||'Saved.';
   if(next.action==='add'&&next.send){const {data:sent}=await call({action:'invite',email:next.email});message=sent?.notice||message;}
   setNotice(message);setPending(null);setReason('');if(next.action==='add')setEmail('');
  }catch(err){setError(err?.response?.data?.error||'The change could not be saved. Please retry.');setPending(null);}
  finally{setBusy(false);await load();}
 }
 const canChange=user=>user.role!=='primary_admin'&&RANK[user.role]<=mine;
 const actions=user=>{
  if(!canChange(user))return [];
  const out=[];
  if(user.account_status==='Not registered')out.push(['invite','Send invitation']);
  if(user.account_status==='Invited')out.push(['resend','Resend invitation'],['withdraw','Withdraw invitation']);
  if(user.account_status==='Invitation expired')out.push(['resend','Send a new invitation'],['withdraw','Withdraw invitation']);
  if(user.account_status==='Invitation withdrawn')out.push(['resend','Send a new invitation']);
  if(user.account_status==='Registered'&&!user.you)out.push(['deactivate','Deactivate']);
  if(user.deactivated)out.push(['reactivate','Reactivate']);
  out.push(['remove','Remove access']);
  return out;
 };
 const status=user=>user.account_status==='Invited'&&user.invitation_expires_at?'Invited, link expires '+formatDate(user.invitation_expires_at):user.account_status;
 return <div className="space-y-6">
  <p className="max-w-2xl text-sm text-muted-foreground">Customer admins manage this workspace and its users. Assistant users can only use the assistant. Invitation links last {days} days and you can withdraw one at any time. Only Detent can change the primary admin: raise a support request if you need to.</p>
  {error&&<p role="alert" className="rounded-sm border border-destructive p-3 text-sm text-destructive">{error}</p>}{notice&&<p role="status" className="rounded-sm border p-3 text-sm">{notice}</p>}
  <form aria-label="Invite a user" className="grid gap-4 rounded-sm border bg-card p-5 sm:grid-cols-[1fr_190px_auto] sm:items-end" onSubmit={e=>{e.preventDefault();run({action:'add',email:email.trim(),role,send:sendNow});}}>
   <div className="space-y-2"><Label htmlFor="tenant-user-email">Email address</Label><Input id="tenant-user-email" type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} placeholder="colleague@company.com"/></div>
   <div className="space-y-2"><Label htmlFor="tenant-user-role">Role</Label><select id="tenant-user-role" className="h-10 w-full rounded-sm border bg-background px-3 text-sm" value={role} onChange={e=>setRole(e.target.value)}><option value="agent_user">Assistant user</option>{mine>=RANK.customer_admin&&<option value="customer_admin">Customer admin</option>}</select></div>
   <Button disabled={busy||loading}>Add user</Button>
   <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" checked={sendNow} onChange={e=>setSendNow(e.target.checked)}/>Send the invitation email now</label>
  </form>
  {loading?<p className="text-sm">Loading users…</p>:<div className="overflow-x-auto rounded-sm border"><table className="w-full text-left text-sm"><thead className="bg-muted"><tr><th className="p-4">User</th><th className="p-4">Role</th><th className="p-4">Account</th><th className="p-4">Last sign-in</th><th className="p-4">Actions</th></tr></thead>
   <tbody>{state.users.map(user=><tr key={user.email} className="border-t align-top">
    <td className="p-4"><p className="font-medium">{user.name||user.email}{user.you?' (you)':''}</p>{user.name&&<p className="mt-1 text-xs text-muted-foreground">{user.email}</p>}</td>
    <td className="p-4">{canChange(user)?<select aria-label={'Role for '+user.email} disabled={busy} value={user.role} className="rounded-sm border bg-background p-2" onChange={e=>setPending({action:'update',email:user.email,role:e.target.value})}><option value="agent_user">Assistant user</option><option value="customer_admin">Customer admin</option></select>:ROLES[user.role]}</td>
    <td className="p-4 text-muted-foreground">{status(user)}</td>
    <td className="p-4 text-muted-foreground">{user.last_login_at?formatDateTime(user.last_login_at):'Never'}</td>
    <td className="p-4"><div className="flex flex-wrap gap-2">{actions(user).map(([action,label])=><Button key={action} size="sm" variant={action==='remove'?'ghost':'outline'} disabled={busy} onClick={()=>setPending({action,email:user.email})}>{label}</Button>)}</div></td>
   </tr>)}</tbody></table></div>}
  {pending&&<section role="dialog" aria-label="Confirm user change" className="rounded-sm border-2 border-primary bg-card p-5">
   <h3 className="font-semibold">{QUESTIONS[pending.action]}</h3><p className="mt-2 text-sm">{pending.email}{pending.role?' → '+ROLES[pending.role]:''}</p>
   <p className="mt-2 text-xs text-muted-foreground">{EXPLAIN[pending.action].replace('{days}',days)}</p>
   {['deactivate','reactivate','remove','withdraw','update'].includes(pending.action)&&<label className="mt-3 block text-sm">Reason (optional, kept in the change history)<Input className="mt-1" maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>}
   <div className="mt-4 flex gap-3"><Button disabled={busy} onClick={()=>run(pending)}>{CONFIRM[pending.action]}</Button><Button variant="outline" disabled={busy} onClick={()=>{setPending(null);setReason('');}}>Cancel</Button></div>
  </section>}
  <section aria-label="Change history" className="rounded-sm border p-5">
   <h3 className="font-semibold">Change history</h3>
   <p className="mt-1 text-xs text-muted-foreground">Every change to who can use this workspace: who made it, when, and what it was before and after. Changes made by Detent show as Detent staff.</p>
   {!state.history.length?<p className="mt-3 text-sm text-muted-foreground">No changes yet.</p>:<ul className="mt-3 divide-y text-sm">{state.history.map(item=><li key={item.id} className="py-2">
    <p><span className="font-medium">{item.label}</span> · {formatDateTime(item.at)} · {item.actor}{item.by==='detent_staff'?'':' (customer admin)'}</p>
    <p className="text-xs text-muted-foreground">{(item.after?.email||item.before?.email||item.after?.owner_email||'')}{item.before||item.after?': ':''}{describe(item.before)||'none'} → {describe(item.after)||'none'}{item.reason?' · Reason: '+item.reason:''}</p>
   </li>)}</ul>}
  </section>
 </div>;
}
