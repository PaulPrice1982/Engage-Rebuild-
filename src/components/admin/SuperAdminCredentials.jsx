import {useEffect,useState} from 'react';
import {Button} from '@/components/ui/button';
import {formatDateTime} from '@/lib/format';

export default function SuperAdminCredentials({issued,onDismiss}){
 const [copied,setCopied]=useState(false);
 const link=window.location.origin+'/admin-login';
 useEffect(()=>{const timer=setTimeout(onDismiss,120000);return()=>clearTimeout(timer);},[issued,onDismiss]);
 async function copy(){try{await navigator.clipboard.writeText(issued.password);setCopied(true);}catch{setCopied(false);}}
 return <section className="space-y-4 rounded-sm border border-amber-500/40 bg-amber-50/40 p-5">
  <div>
   <h2 className="font-heading text-lg font-semibold">Copy this password now</h2>
   <p className="mt-2 max-w-2xl text-sm">It is shown once, stored only as a salted hash, and cannot be retrieved later. This panel hides after two minutes or when you leave the page.</p>
  </div>
  <div className="grid gap-4 sm:grid-cols-2">
   <div className="space-y-2"><p className="text-xs uppercase tracking-wide text-muted-foreground">Sign-in page</p><input aria-label="Super admin sign-in page" className="w-full rounded-sm border bg-background p-2 text-xs" readOnly value={link}/></div>
   <div className="space-y-2"><p className="text-xs uppercase tracking-wide text-muted-foreground">Password for {issued.email}</p><input aria-label="Super admin password" autoComplete="off" className="w-full rounded-sm border bg-background p-2 font-mono text-xs" readOnly value={issued.password}/></div>
  </div>
  <p className="text-xs leading-relaxed text-muted-foreground">{issued.full_name?issued.full_name+' · ':''}Access expires {formatDateTime(issued.expires_at)}. Share it privately. Reissuing or revoking ends their existing sessions.</p>
  <div className="flex flex-wrap gap-3"><Button variant="outline" onClick={copy}>{copied?'Password copied':'Copy password'}</Button><Button variant="outline" onClick={onDismiss}>Hide now</Button></div>
 </section>;
}