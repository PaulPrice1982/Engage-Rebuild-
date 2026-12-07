import {useCallback,useEffect,useRef,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// v0.7 handoff stream: Live conversations inbox. Polls every 4 seconds while open (the same polling the console uses
// for upload jobs and suggestions); a new waiting visitor plays a short sound. Team members set Available or Away,
// accept a waiting visitor, reply, and hand the conversation back to the assistant. Detent staff see it read only.
const POLL_MS=4000;
const errorText=e=>e?.response?.data?.error||e?.message||'Please try again.';
const time=iso=>{try{return new Date(iso).toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'});}catch{return '';}};
const dateTime=iso=>{try{return new Date(iso).toLocaleString('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});}catch{return '';}};
const STATUS={waiting:'Waiting',live:'Live',returned:'Handed back',missed:'Nobody accepted',closed:'Closed',unavailable:'Nobody available'};
export function chime(){try{const Audio=window.AudioContext||/** @type {any} */(window).webkitAudioContext;if(!Audio)return;const ctx=new Audio(),osc=ctx.createOscillator(),gain=ctx.createGain();osc.frequency.value=880;gain.gain.value=0.08;osc.connect(gain);gain.connect(ctx.destination);osc.start();osc.stop(ctx.currentTime+0.25);}catch{/* sound is optional */}}

export default function LiveConversations({workspace}){
 const [data,setData]=useState(null),[error,setError]=useState(''),[selected,setSelected]=useState(''),[detail,setDetail]=useState(null),[draft,setDraft]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const seen=useRef(new Set());
 const call=useCallback((action,extra={})=>base44.functions.invoke('manageLiveHandover',{workspaceId:workspace.id,action,...extra}).then(r=>r?.data??r),[workspace.id]);
 const load=useCallback(async()=>{
  try{
   const next=await call('inbox');
   const fresh=(next.waiting||[]).filter(item=>!seen.current.has(item.id));
   fresh.forEach(item=>seen.current.add(item.id));
   if(fresh.length&&next.settings?.sound!==false&&next.member)chime();
   setData(next);setError('');
  }catch(e){setError(errorText(e));}
 },[call]);
 const loadDetail=useCallback(async id=>{if(!id)return;try{setDetail(await call('detail',{handoverId:id}));}catch(e){setError(errorText(e));}},[call]);
 useEffect(()=>{load();const timer=setInterval(load,POLL_MS);return()=>clearInterval(timer);},[load]);
 useEffect(()=>{if(!selected)return undefined;loadDetail(selected);const timer=setInterval(()=>loadDetail(selected),POLL_MS);return()=>clearInterval(timer);},[selected,loadDetail]);
 const act=async(action,extra={},message='')=>{setBusy(true);setError('');setNotice('');try{await call(action,extra);if(message)setNotice(message);await load();if(selected)await loadDetail(selected);return true;}catch(e){setError(errorText(e));return false;}finally{setBusy(false);}};
 const me=data?.roster?.find(row=>row.email===data.me);
 const open=detail?.handover;
 const mine=open?.status==='live'&&open.acceptedBy===data?.me;
 const send=async event=>{event.preventDefault();if(!draft.trim())return;if(await act('send',{handoverId:open.id,text:draft}))setDraft('');};
 const row=(item,kind)=><li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
  <button type="button" className="text-left underline-offset-2 hover:underline" onClick={()=>setSelected(item.id)} aria-label={'Open conversation from '+dateTime(item.requestedAt)}>
   <strong className="block">{STATUS[item.status]||item.status}{item.channel==='voice'?' · started in voice':''}</strong>
   <span className="text-muted-foreground">{kind==='live'?'With '+item.personName:kind==='recent'?dateTime(item.endedAt||item.requestedAt):'Waiting since '+time(item.requestedAt)}</span>
  </button>
  {kind==='waiting'&&data?.member&&<Button size="sm" disabled={busy} onClick={()=>act('accept',{handoverId:item.id},'You have taken this conversation.').then(ok=>ok&&setSelected(item.id))}>Accept</Button>}
 </li>;
 return <div className="space-y-6">
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div><h2 className="font-display text-3xl">Live conversations</h2><p className="mt-1 text-sm text-muted-foreground">Visitors who asked for a person during opening hours. The first team member to accept takes the conversation and the assistant stays silent until it is handed back.</p></div>
   {data?.member&&<div role="group" aria-label="Your availability" className="flex gap-2">
    <Button size="sm" variant={me?.status==='available'?'default':'outline'} aria-pressed={me?.status==='available'} disabled={busy} onClick={()=>act('availability',{status:'available'},'You are available for live conversations while this page is open.')}>Available</Button>
    <Button size="sm" variant={me?.status!=='available'?'default':'outline'} aria-pressed={me?.status!=='available'} disabled={busy} onClick={()=>act('availability',{status:'away'},'You are away. You will not be offered to visitors.')}>Away</Button>
   </div>}
  </div>
  {data&&!data.member&&<p role="status" className="rounded-md border p-3 text-sm">Staff view: you can see live conversations but only the customer’s team can accept or reply.</p>}
  {data&&!data.settings?.enabled&&<p role="status" className="rounded-md border p-3 text-sm">Live handover is switched off, so visitors who ask for a person are offered a callback or booking instead. A workspace admin can switch it on below.</p>}
  {notice&&<p role="status" className="text-sm">{notice}</p>}
  {error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!data?<p role="status" className="text-sm text-muted-foreground">Loading live conversations…</p>:<div className="grid gap-6 lg:grid-cols-2">
   <div className="space-y-5">
    <section aria-label="Waiting"><h3 className="mb-2 text-sm font-semibold">Waiting ({data.waiting.length})</h3>{data.waiting.length?<ul className="space-y-2">{data.waiting.map(item=>row(item,'waiting'))}</ul>:<p className="text-sm text-muted-foreground">Nobody is waiting.</p>}</section>
    <section aria-label="Live"><h3 className="mb-2 text-sm font-semibold">Live ({data.live.length})</h3>{data.live.length?<ul className="space-y-2">{data.live.map(item=>row(item,'live'))}</ul>:<p className="text-sm text-muted-foreground">No live conversations.</p>}</section>
    <section aria-label="Recent"><h3 className="mb-2 text-sm font-semibold">Recent</h3>{data.recent.length?<ul className="space-y-2">{data.recent.map(item=>row(item,'recent'))}</ul>:<p className="text-sm text-muted-foreground">No recent handovers.</p>}</section>
    <section aria-label="Team availability"><h3 className="mb-2 text-sm font-semibold">Team</h3><ul className="space-y-1 text-sm">{(data.roster||[]).map(person=><li key={person.email}>{person.name}: {person.available?'Available':person.status==='available'?'Available (page not open)':'Away'}</li>)}</ul></section>
   </div>
   <section aria-label="Conversation" className="rounded-md border p-4">
    {!open?<p className="text-sm text-muted-foreground">Choose a conversation to see the transcript, lead details and page.</p>:<div className="space-y-4">
     <div className="flex flex-wrap items-center justify-between gap-2"><strong>{STATUS[open.status]||open.status}{open.personName?' · '+open.personName:''}</strong>
      {mine&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>act('handBack',{handoverId:open.id},'Handed back to the assistant.')}>Hand back to assistant</Button>}
      {open.status==='waiting'&&data.member&&<Button size="sm" disabled={busy} onClick={()=>act('accept',{handoverId:open.id},'You have taken this conversation.')}>Accept</Button>}</div>
     <p className="text-xs text-muted-foreground">Page: {detail.page||'Unknown'}</p>
     {detail.lead&&<dl className="grid grid-cols-2 gap-1 text-xs"><dt>Name</dt><dd>{detail.lead.name||'Not given'}</dd><dt>Email</dt><dd>{detail.lead.email||'Not given'}</dd><dt>Telephone</dt><dd>{detail.lead.phone||'Not given'}</dd>{detail.lead.service&&<><dt>Service</dt><dd>{detail.lead.service}</dd></>}</dl>}
     <ol aria-label="Transcript" className="max-h-96 space-y-2 overflow-y-auto text-sm">{detail.transcript.map(m=><li key={m.id} className={m.role==='visitor'?'rounded bg-muted p-2':'p-2'}><span className="block text-xs text-muted-foreground">{m.role==='visitor'?'Visitor':m.author||'Assistant'} · {time(m.created_date)}</span>{m.content}</li>)}</ol>
     {mine&&<form onSubmit={send} className="flex gap-2"><label className="sr-only" htmlFor="live-reply">Reply to the visitor</label><input id="live-reply" className="min-w-0 flex-1 rounded-md border px-3 py-2 text-sm" value={draft} maxLength={2000} onChange={e=>setDraft(e.target.value)} placeholder="Write a reply"/><Button type="submit" disabled={busy||!draft.trim()}>Send</Button></form>}
    </div>}
   </section>
  </div>}
  {data?.member!==undefined&&<LiveSettings workspace={workspace} settings={data?.settings} onSaved={load}/>}
 </div>;
}

export function LiveSettings({workspace,settings,onSaved}){
 const [form,setForm]=useState(null),[teams,setTeams]=useState(''),[slack,setSlack]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState('');
 const current=form||settings||{};
 const set=(key,value)=>setForm({...current,[key]:value});
 const save=async(extra={})=>{setBusy(true);setError('');setMessage('');try{await base44.functions.invoke('manageLiveHandover',{workspaceId:workspace.id,action:'saveSettings',settings:{enabled:current.enabled===true,timeoutSeconds:Number(current.timeout_seconds)||60,emailAlerts:current.email_alerts!==false,sound:current.sound!==false,...(teams?{teamsWebhook:teams}:{}),...(slack?{slackWebhook:slack}:{}),...extra}});setTeams('');setSlack('');setForm(null);setMessage('Live handover settings saved.');await onSaved?.();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
 return <details className="rounded-md border p-4">
  <summary className="cursor-pointer text-sm font-medium">Live handover settings</summary>
  <div className="mt-4 space-y-3 text-sm">
   <label className="flex items-center gap-2"><input type="checkbox" checked={current.enabled===true} onChange={e=>set('enabled',e.target.checked)}/> Offer visitors a live handover to a person during opening hours</label>
   <p className="text-xs text-muted-foreground">Opening hours are your callback calendar’s working hours and closed days, in its time zone. A team member counts as available when they choose Available and have this page open.</p>
   <label className="block">Seconds to wait for someone to accept<input type="number" min="20" max="600" className="ml-2 w-24 rounded-md border px-2 py-1" value={current.timeout_seconds??60} onChange={e=>set('timeout_seconds',e.target.value)}/></label>
   <label className="flex items-center gap-2"><input type="checkbox" checked={current.email_alerts!==false} onChange={e=>set('email_alerts',e.target.checked)}/> Email available team members</label>
   <label className="flex items-center gap-2"><input type="checkbox" checked={current.sound!==false} onChange={e=>set('sound',e.target.checked)}/> Play a sound on this page</label>
   <label className="block">Microsoft Teams incoming webhook URL<input type="password" autoComplete="off" className="mt-1 block w-full rounded-md border px-2 py-1" value={teams} onChange={e=>setTeams(e.target.value)} placeholder={settings?.teams_webhook?.saved?'Saved ('+settings.teams_webhook.host+'). Enter a new URL to replace it.':'Optional'}/></label>
   {settings?.teams_webhook?.saved&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>save({teamsWebhook:''})}>Remove Teams webhook</Button>}
   <label className="block">Slack incoming webhook URL<input type="password" autoComplete="off" className="mt-1 block w-full rounded-md border px-2 py-1" value={slack} onChange={e=>setSlack(e.target.value)} placeholder={settings?.slack_webhook?.saved?'Saved ('+settings.slack_webhook.host+'). Enter a new URL to replace it.':'Optional'}/></label>
   {settings?.slack_webhook?.saved&&<Button size="sm" variant="ghost" disabled={busy} onClick={()=>save({slackWebhook:''})}>Remove Slack webhook</Button>}
   <p className="text-xs text-muted-foreground">Webhook URLs are stored encrypted and are never shown again.</p>
   {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="text-destructive">{error}</p>}
   <Button disabled={busy} onClick={()=>save()}>Save settings</Button>
  </div>
 </details>;
}
