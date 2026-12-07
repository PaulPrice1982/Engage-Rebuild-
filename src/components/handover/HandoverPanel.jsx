import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {Badge} from '@/components/ui/badge';
// v0.7 handover: one handover in Leads (and the request's detail view): the brief at the top, the prospect's details,
// the full conversation history and the email status, with Resend and Copy brief.
const errorOf=(e,fallback)=>e?.response?.data?.error||e?.data?.error||fallback;
export const EMAIL_STATES={queued:'Being prepared',sending:'Sending',sent:'Sent',retrying:'Failed, retrying',failed:'Failed',no_recipient:'No address to send to',covered:'Covered by a later request'};
const RECIPIENT_STATES={pending:'Waiting',sending:'Sending',sent:'Sent',failed:'Failed',unconfirmed:'Delivery not confirmed'};
// Times in UK time (the handover email's zone), whatever the viewer's own clock says (review L2).
const ukTime=value=>{if(!value)return '';const d=new Date(value);if(Number.isNaN(d.getTime()))return '';const p=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));return p.day+'/'+p.month+'/'+p.year+' '+p.hour+':'+p.minute;};
export default function HandoverPanel({workspace,source,id,compact=false}){
 const [data,setData]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const call=useCallback(async(action)=>(await base44.functions.invoke('manageHandover',{workspaceId:workspace.id,action,source,id})).data,[workspace.id,source,id]);
 const load=useCallback(async()=>{setError('');try{setData((await call('record')).handover);}catch(e){setError(errorOf(e,'The handover could not be loaded.'));}},[call]);
 useEffect(()=>{load();},[load]);
 const act=async action=>{setBusy(true);setError('');setNotice('');try{const d=await call(action);setData(d.handover);setNotice(d.notice||'');}catch(e){setError(errorOf(e,'The handover could not be sent.'));}finally{setBusy(false);}};
 const copy=async()=>{try{await navigator.clipboard.writeText(data.brief.text);setNotice('Brief copied.');}catch{setError('The brief could not be copied. Select the text and copy it instead.');}};
 if(error&&!data)return <p role="alert" className="text-sm text-destructive">{error}</p>;
 if(!data)return <p role="status" className="text-sm text-muted-foreground">Loading handover…</p>;
 const email=data.email,failed=['failed','retrying','no_recipient'].includes(email.state);
 return <section aria-label="Handover" className="space-y-4 rounded-sm border border-border bg-card p-5" data-handover-state={email.state}>
  <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-display text-2xl">Handover</h3><p className="text-sm text-muted-foreground">{data.label}</p></div>
   <div className="flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={busy||!data.brief} onClick={copy}>Copy brief</Button><Button size="sm" variant={failed?'default':'outline'} disabled={busy||email.state==='sending'} onClick={()=>act('resend')}>Resend</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>act('regenerate')}>Write the brief again</Button></div></div>
  {data.safeguarding&&<p role="status" className="rounded-sm border border-red-300 bg-red-50 p-3 text-sm font-semibold text-red-900">Handle with care: {data.safeguarding}. Contact the visitor carefully, with no sales follow-up.</p>}
  {data.glance&&<div aria-label="At a glance" className={'rounded-sm border p-3 text-sm '+(data.glance.urgent?'border-amber-400 bg-amber-50 text-amber-950':'border-border bg-muted/40')}><p className="font-semibold">{data.glance.lines[0]}</p><p className="mt-1 break-words">{[data.glance.contact?.name,data.glance.contact?.phone&&<a key="tel" className="underline" href={'tel:'+String(data.glance.contact.phone).replace(/[^\d+]/g,'')}>{data.glance.contact.phone}</a>,data.glance.contact?.email&&<a key="mail" className="underline" href={'mailto:'+data.glance.contact.email}>{data.glance.contact.email}</a>].filter(Boolean).reduce((all,part,i)=>i?[...all,' | ',part]:[part],[])}{!data.glance.contact?.name&&!data.glance.contact?.phone&&!data.glance.contact?.email&&'No contact details were given.'}{data.glance.contact?.fromChat&&' (typed in chat, not verified)'}</p>{data.glance.lines[2]&&<p className="mt-1">{data.glance.lines[2]}</p>}</div>}
  <div><h4 className="font-semibold">Brief</h4>{data.brief?<><p className="mt-2 whitespace-pre-wrap text-sm leading-6">{data.brief.text}</p><p className="mt-1 text-xs text-muted-foreground">{data.brief.source==='ai'?'Written by the AI assistant from the conversation. Check anything marked uncertain.':'Prepared from the saved answers, because the written summary was not available.'}{data.versions>1?' Version '+data.brief.version+' of '+data.versions+'.':''}</p></>:<p className="mt-2 text-sm text-muted-foreground">The brief is being written. Refresh in a moment.</p>}</div>
  <div><h4 className="font-semibold">Email</h4><p className="mt-1 text-sm">Status: <Badge variant={failed?'destructive':'secondary'}>{EMAIL_STATES[email.state]||email.state}</Badge>{email.sent_at&&<span className="ml-2 text-xs text-muted-foreground">Sent {ukTime(email.sent_at)}</span>}{email.next_attempt_at&&<span className="ml-2 text-xs text-muted-foreground">Next try {ukTime(email.next_attempt_at)}</span>}</p>
   {email.recipients.length>0&&<ul className="mt-2 space-y-1 text-sm">{email.recipients.map(r=><li key={r.email}>{r.email}: {RECIPIENT_STATES[r.state]||r.state}{r.at?' ('+ukTime(r.at)+')':''}</li>)}</ul>}
   {email.state==='no_recipient'&&<p className="mt-1 text-sm text-muted-foreground">Add a handover email address in Settings, Connections, then use Resend.</p>}
   {email.fallback&&<p className="mt-1 text-xs text-muted-foreground">No confirmed handover address, so this went to the team member or account owner instead.</p>}</div>
  {!compact&&<div><h4 className="font-semibold">Prospect details</h4>{data.details.length?<dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[180px_1fr]">{data.details.map(d=><div key={d.label} className="contents"><dt className="text-muted-foreground">{d.label}</dt><dd className="break-words">{d.value}</dd></div>)}</dl>:<p className="mt-2 text-sm text-muted-foreground">No contact details were given.</p>}</div>}
  <details open={!compact}><summary className="cursor-pointer font-semibold">Conversation history ({data.transcript.length} message{data.transcript.length===1?'':'s'})</summary>
   <ol className="mt-2 space-y-2">{data.transcript.map((t,i)=><li key={i} className={'rounded-sm p-3 text-sm '+(t.role==='visitor'?'bg-primary text-primary-foreground':(t.role==='notice'||t.role==='form')?'border border-dashed border-border text-muted-foreground':'bg-muted')}><p className="mb-1 text-xs font-medium">{t.speaker} · {t.when}</p><p className="whitespace-pre-wrap break-words">{t.text}</p></li>)}</ol></details>
  {notice&&<p role="status" className="text-sm text-muted-foreground">{notice}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
 </section>;
}
