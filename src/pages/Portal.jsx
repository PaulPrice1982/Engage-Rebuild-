import {useEffect,useState} from 'react';
import {Link} from 'react-router-dom';
import {base44} from '@/api/base44Client';
import {useAuth} from '@/lib/AuthContext';
import WorkspaceConsole from '@/components/WorkspaceConsole';
export default function Portal(){
 const {user}=useAuth();const [entries,setEntries]=useState(null),[selected,setSelected]=useState(''),[error,setError]=useState('');
 useEffect(()=>{if(!user?.email)return;let active=true;base44.functions.invoke('getWorkspaceData',{action:'workspaces'}).then(({data})=>{if(active){setEntries(data.workspaces);const wanted=new URLSearchParams(globalThis.location?.search||'').get('workspace');/* 09/12 audit: links in emails name the workspace to open. */setSelected((data.workspaces.find(item=>item.workspace.id===wanted)||data.workspaces[0])?.workspace.id||'');}}).catch(()=>{if(active)setError('Your workspaces could not be loaded. Refresh to retry.');});return()=>{active=false;};},[user?.email]);
 if(error)return <p role="alert">{error}</p>;
 if(!entries)return <p className="py-16 text-sm text-muted-foreground">Opening your workspaces…</p>;
 if(!entries.length)return <div className="max-w-xl py-16"><h1 className="font-display text-4xl">No workspace on this account yet</h1><p className="mt-4 text-sm text-muted-foreground">Signed in as {user?.email}. Contact Detent to arrange customer access using this email.</p>{user?.role==='admin'&&<Link className="mt-6 inline-block underline" to="/admin">Open the command centre</Link>}</div>;
 const entry=entries.find(item=>item.workspace.id===selected)||entries[0],ws=entry.workspace;
 return <div>{entries.length>1&&<label className="mb-6 block text-sm">Choose workspace<select className="ml-3 rounded-sm border bg-background p-2" value={selected} onChange={e=>setSelected(e.target.value)}>{entries.map(item=><option key={item.workspace.id} value={item.workspace.id}>{item.workspace.business_name}</option>)}</select></label>}{entry.accessRole==='agent_user'?<div className="max-w-xl py-12"><h1 className="font-display text-4xl">{ws.business_name}</h1><p className="mt-4 text-sm text-muted-foreground">Your account has assistant access. Knowledge and settings are managed by your customer admins.</p><Link className="mt-6 inline-block rounded-sm bg-primary px-5 py-3 text-sm text-primary-foreground" to={'/widget?key='+encodeURIComponent(ws.embed_key)}>Open assistant</Link></div>:<WorkspaceConsole key={ws.id} workspace={ws} staff={entry.staff===true}/>}</div>;
}
