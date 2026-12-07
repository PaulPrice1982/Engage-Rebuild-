import {useCallback,useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// v0.7 handoff stream: Team calendars. Named people with their own hours, services and calendar, and the rules that
// route a meeting to one of them. The Calendar page itself is unchanged; with routing off, bookings use it as before.
const DAYS=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
const errorText=e=>e?.response?.data?.error||e?.message||'Please try again.';
const EMPTY={name:'',email:'',user_email:'',active:true,timezone:'',hours:[],services:[],calendar:'workspace',calendar_provider:''};
export const hoursLabel=hours=>(hours||[]).map(text=>{const [day,...rest]=String(text).split(':');return DAYS[Number(day)].slice(0,3)+' '+rest.join(':');}).join(', ')||'Calendar working hours';

export default function TeamCalendars({workspace}){
 const [data,setData]=useState(null),[person,setPerson]=useState(null),[routing,setRouting]=useState(null),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
 const call=useCallback((action,extra={})=>base44.functions.invoke('manageTeamCalendars',{workspaceId:workspace.id,action,...extra}).then(r=>r?.data??r),[workspace.id]);
 const apply=next=>{setData(next);setRouting(next.routing);};
 useEffect(()=>{call('get').then(apply).catch(e=>setError(errorText(e)));},[call]);
 const run=async(action,extra,done)=>{setBusy(true);setError('');setMessage('');try{apply(await call(action,extra));setMessage(done);return true;}catch(e){setError(errorText(e));return false;}finally{setBusy(false);}};
 const savePerson=async event=>{event.preventDefault();if(await run('savePerson',{person},'Person saved.'))setPerson(null);};
 const setRule=(index,changes)=>setRouting({...routing,rules:routing.rules.map((rule,i)=>i===index?{...rule,...changes}:rule)});
 const people=data?.people||[];
 return <div className="space-y-6">
  <div><h2 className="font-display text-3xl">Team calendars</h2><p className="mt-1 text-sm text-muted-foreground">Route meetings to named people. Each person has their own working hours, the services they take and their own calendar. With routing off, bookings use your Calendar page as before.</p></div>
  {message&&<p role="status" className="text-sm">{message}</p>}{error&&<p role="alert" className="text-sm text-destructive">{error}</p>}
  {!data?<p role="status" className="text-sm text-muted-foreground">Loading team calendars…</p>:<>
  <section aria-label="People" className="space-y-3">
   <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">People</h3><Button size="sm" onClick={()=>setPerson({...EMPTY})}>Add person</Button></div>
   {people.length?<ul className="space-y-2">{people.map(p=><li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
    <span><strong className="block">{p.name}{p.active?'':' (inactive)'}</strong><span className="text-muted-foreground">{p.services.length?p.services.join(', '):'All services'} · {hoursLabel(p.hours)} · {p.calendar==='own'?(p.calendar_connected?'Own calendar connected':'Own calendar not connected, uses an Engage calendar'):'Engage calendar'}</span></span>
    <span className="flex gap-2"><Button size="sm" variant="outline" onClick={()=>setPerson({...p})}>Edit</Button><Button size="sm" variant="ghost" disabled={busy} onClick={()=>run('removePerson',{personId:p.id},'Person removed.')}>Remove</Button></span>
   </li>)}</ul>:<p className="text-sm text-muted-foreground">No people yet. Add the people who take meetings.</p>}
  </section>
  {person&&<form onSubmit={savePerson} aria-label="Person" className="space-y-3 rounded-md border p-4 text-sm">
   <label className="block">Name<input required className="mt-1 block w-full rounded-md border px-2 py-1" value={person.name} onChange={e=>setPerson({...person,name:e.target.value})}/></label>
   <label className="block">Email for booking confirmations<input type="email" className="mt-1 block w-full rounded-md border px-2 py-1" value={person.email} onChange={e=>setPerson({...person,email:e.target.value})}/></label>
   <label className="block">Services or meeting types they take (comma separated, blank for all)<input className="mt-1 block w-full rounded-md border px-2 py-1" value={person.services.join(', ')} onChange={e=>setPerson({...person,services:e.target.value.split(',').map(s=>s.trim()).filter(Boolean)})}/></label>
   <label className="block">Working hours, one per line as day:HH:MM-HH:MM with 1 for Monday (blank uses the calendar’s hours)<textarea rows={3} className="mt-1 block w-full rounded-md border px-2 py-1" value={person.hours.join('\n')} onChange={e=>setPerson({...person,hours:e.target.value.split('\n').map(s=>s.trim()).filter(Boolean)})}/></label>
   <label className="block">Time zone (blank uses the calendar’s)<input className="mt-1 block w-full rounded-md border px-2 py-1" value={person.timezone} placeholder="Europe/London" onChange={e=>setPerson({...person,timezone:e.target.value})}/></label>
   <fieldset className="space-y-1"><legend>Calendar</legend>
    <label className="flex items-center gap-2"><input type="radio" name="calendar" checked={person.calendar!=='own'} onChange={()=>setPerson({...person,calendar:'workspace'})}/> An Engage calendar for this person</label>
    <label className="flex items-center gap-2"><input type="radio" name="calendar" checked={person.calendar==='own'} onChange={()=>setPerson({...person,calendar:'own',calendar_provider:person.calendar_provider||'outlook'})}/> Their own connected calendar (they connect it from the Calendar page while signed in)</label>
    {person.calendar==='own'&&<div className="grid gap-2 sm:grid-cols-2"><label className="block">Their sign-in email<input type="email" className="mt-1 block w-full rounded-md border px-2 py-1" value={person.user_email} onChange={e=>setPerson({...person,user_email:e.target.value})}/></label>
     <label className="block">Calendar<select className="mt-1 block w-full rounded-md border px-2 py-1" value={person.calendar_provider} onChange={e=>setPerson({...person,calendar_provider:e.target.value})}><option value="outlook">Microsoft 365 / Outlook</option><option value="google-calendar">Google Calendar</option></select></label></div>}
   </fieldset>
   <label className="flex items-center gap-2"><input type="checkbox" checked={person.active!==false} onChange={e=>setPerson({...person,active:e.target.checked})}/> Takes meetings</label>
   <div className="flex gap-2"><Button type="submit" disabled={busy}>Save person</Button><Button type="button" variant="ghost" onClick={()=>setPerson(null)}>Cancel</Button></div>
  </form>}
  {routing&&<section aria-label="Routing" className="space-y-3 rounded-md border p-4 text-sm">
   <h3 className="font-semibold">Routing</h3>
   <label className="flex items-center gap-2"><input type="checkbox" checked={routing.enabled} onChange={e=>setRouting({...routing,enabled:e.target.checked})}/> Route meetings to these people</label>
   <p className="text-xs text-muted-foreground">A visitor who is already a lead with an owner goes to that owner. Otherwise the first matching rule picks the people, and meetings rotate between them in turn.</p>
   <ol className="space-y-2">{routing.rules.map((rule,index)=><li key={index} className="flex flex-wrap items-end gap-2 rounded-md border p-2">
    <label>When<select className="ml-1 rounded-md border px-1 py-1" value={rule.type} onChange={e=>setRule(index,{type:e.target.value})}><option value="service">the service is</option><option value="answer">a visitor answer</option></select></label>
    {rule.type==='service'?<input aria-label="Service" className="rounded-md border px-2 py-1" value={rule.service||''} onChange={e=>setRule(index,{service:e.target.value})}/>:<><input aria-label="Question key" placeholder="location" className="w-28 rounded-md border px-2 py-1" value={rule.question_key||''} onChange={e=>setRule(index,{question_key:e.target.value})}/><span>is</span><input aria-label="Answer" placeholder="Leeds" className="w-28 rounded-md border px-2 py-1" value={rule.answer||''} onChange={e=>setRule(index,{answer:e.target.value})}/></>}
    <span>route to</span>{people.map(p=><label key={p.id} className="flex items-center gap-1"><input type="checkbox" checked={(rule.people||[]).includes(p.id)} onChange={e=>setRule(index,{people:e.target.checked?[...(rule.people||[]),p.id]:(rule.people||[]).filter(id=>id!==p.id)})}/>{p.name}</label>)}
    <Button size="sm" variant="ghost" onClick={()=>setRouting({...routing,rules:routing.rules.filter((_,i)=>i!==index)})}>Remove rule</Button>
   </li>)}</ol>
   <Button size="sm" variant="outline" onClick={()=>setRouting({...routing,rules:[...routing.rules,{type:'service',service:'',people:[]}]})}>Add rule</Button>
   <label className="block">When no rule matches<select className="ml-2 rounded-md border px-1 py-1" value={routing.fallback} onChange={e=>setRouting({...routing,fallback:e.target.value})}><option value="round_robin">Rotate between everyone who takes the service</option><option value="none">Use the Calendar page as before</option></select></label>
   <Button disabled={busy} onClick={()=>run('saveRouting',{routing},'Routing saved.')}>Save routing</Button>
  </section>}
  </>}
 </div>;
}
