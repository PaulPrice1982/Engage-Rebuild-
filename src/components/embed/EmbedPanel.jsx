import {useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {Textarea} from '@/components/ui/textarea';
import FloatingWidgetPreview from './FloatingWidgetPreview';
import {buildSnippet} from './buildSnippet';
import {sectionEntitled} from '@/lib/workspaceNavigation';// RC2 F5: proactive runtime only for customers with Proactive messages
import {effectiveLogoUrl} from '../../../server/shared/logo-url.mjs';
export default function EmbedPanel({workspace}){
 const [origins,setOrigins]=useState((workspace.allowed_origins||[]).join('\n')),[base,setBase]=useState(window.location.origin),[note,setNote]=useState(''),[busy,setBusy]=useState(false);
 const [copied,setCopied]=useState(false);let validBase='';try{const u=new URL(base);if((u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1'].includes(u.hostname))&&!u.username&&!u.password&&!/preview|sandbox/.test(u.hostname))validBase=u.origin;}catch{}
 const snippet=validBase?buildSnippet(validBase,workspace.embed_key,workspace.accent_colour,effectiveLogoUrl(workspace,validBase),{proactive:sectionEntitled(workspace,'proactive')}):'Enter the published app URL to generate installation code.';
 const save=async()=>{setBusy(true);try{await base44.functions.invoke('updateAgentSettings',{workspaceId:workspace.id,settings:{allowed_origins:origins.split(/\n|,/).map(s=>s.trim()).filter(Boolean)}});setNote('Allowed websites saved.');}catch(e){setNote(e?.response?.data?.error||'Could not save websites.');}finally{setBusy(false);}};
 return <div className="max-w-3xl space-y-6"><div><h2 className="text-xl font-semibold">Add to website</h2><p className="mt-2 text-sm text-muted-foreground">Allow your website, then copy the code into it before the closing &lt;/body&gt; tag.</p></div>
 <FloatingWidgetPreview workspace={workspace}/>
 <div className="rounded-lg border bg-card p-5"><Label htmlFor="origins">Your websites</Label><Textarea id="origins" className="mt-2" rows={3} placeholder="https://example.com" value={origins} onChange={e=>setOrigins(e.target.value)}/><p className="mt-2 text-xs text-muted-foreground">One exact origin per line. Add https://www.example.com separately if used.</p><Button className="mt-4" disabled={busy} onClick={save}>{busy?'Saving…':'Save allowed websites'}</Button>{note&&<p role="status" className="mt-3 text-sm">{note}</p>}</div>
 <div><Label htmlFor="published-url">Engage web address</Label><Input id="published-url" value={base} onChange={e=>setBase(e.target.value)} className="mt-2" placeholder="https://engage.yourdomain.com"/><p className="mt-2 text-xs text-muted-foreground">Use the published app address, not the editor or a temporary preview address.</p></div>
 <div className="overflow-hidden rounded-lg border"><div className="flex items-center justify-between border-b bg-muted px-4 py-3"><p className="text-sm font-medium">Installation code</p><Button size="sm" variant="outline" disabled={!validBase} onClick={async()=>{try{await navigator.clipboard.writeText(snippet);setCopied(true);}catch{setNote('Select and copy the code below.');}}}>{copied?'Copied':'Copy code'}</Button></div><pre className="max-h-80 overflow-auto p-4 text-xs leading-relaxed"><code>{snippet}</code></pre></div>
 <a className="inline-block text-sm font-medium underline" target="_blank" rel="noreferrer" href={'/widget?key='+encodeURIComponent(workspace.embed_key)}>Open assistant preview</a>
 {workspace.access_mode==='internal' && <p className="rounded border p-4 text-sm">Staff-only mode is enabled. Anonymous visitors are denied even if they know this embed key. Staff must sign in using an authorised email. Use the assistant in its own tab when browser iframe restrictions prevent sign-in.</p>}
 <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Installation help</summary><p className="mt-2">Use your published Engage address. The code adds a chat button in the bottom-right corner. Your website must allow the Engage script and frame. Public assistants answer anyone; staff-only assistants require sign-in. Admin panels always require sign-in.</p><p className="mt-2">The code checks the Assistant on website switch when the page loads, every 20 seconds and when a visitor opens the chat. When the assistant is off it draws nothing. If your website has code copied before 07/12/2026, copy it again so the switch also removes the chat button.</p></details></div>;
}
