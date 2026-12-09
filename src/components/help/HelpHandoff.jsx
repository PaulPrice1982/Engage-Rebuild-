import {useRef,useState} from 'react';
import {Link} from 'react-router-dom';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {randomId} from '@/lib/randomId';
import {SECTION_COPY} from '@/lib/workspaceNavigation';
import {formatDateTime} from '@/lib/format';
// In-console help (09/12/2026): Talk to a person. A short confirm form, prefilled from the Ask Detent conversation,
// that raises an ordinary support request (manageSupportRequests raise, source 'ask_detent'). The server writes the
// conversation and the screen into the request, so Detent staff read it in the Support queue. One id per attempt
// (handoffKey) and a guard against a second press mean a double click or a retry never raises two requests.
// Keyboard and screen readers (audit, 09/12/2026): focus moves to the heading of what is shown, the form when it opens
// and the confirmation once sent, and one live region that stays on the page announces sending and the reference.
const CATEGORIES=[['question','A question'],['fault','Something is not working'],['voice','Voice or the website launcher'],['leads','Leads, callbacks or the calendar'],['account','Signing in or my account'],['other','Something else']];
const SCREEN_CATEGORY={leads:'leads',calendar:'leads',team:'leads',live:'leads',embed:'voice',preferences:'voice'};
const SCREENSHOT_LIMIT=3*1024*1024;
const field='mt-1 w-full rounded-md border bg-background px-3 py-2 text-sm';
const screenName=id=>SECTION_COPY[id]?.[0]||'';
export function handoffSubject(messages){
 const last=[...(messages||[])].reverse().find(item=>item.role==='visitor')?.content||'';
 const text=String(last).replace(/\s+/g,' ').trim();
 const subject=text.length>=4?text:'Help with Engage';
 return subject.length>150?subject.slice(0,147).replace(/\s+\S*$/,'')+'…':subject;
}
const hoursText=sla=>!sla?'':sla.clock==='24x7'?'within '+sla.first_response_hours+' hour'+(sla.first_response_hours===1?'':'s')+', day or night':'within '+sla.first_response_hours+' business hour'+(sla.first_response_hours===1?'':'s')+' (09:00 to 17:00 UK time, Monday to Friday)';
export default function HelpHandoff({workspaceId,section='',messages=[],canHandOff=true,onClose=undefined,onNavigate=undefined}){
 const [subject,setSubject]=useState(()=>handoffSubject(messages)),[category,setCategory]=useState(SCREEN_CATEGORY[section]||'question'),[extra,setExtra]=useState(''),[screenshot,setScreenshot]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(null);
 const key=useRef(null);if(!key.current)key.current=randomId();
 const sending=useRef(false);
 // A callback ref focuses each heading once, when its view first appears (the form, or the confirmation).
 const focused=useRef('');const headingRef=view=>node=>{if(node&&focused.current!==view){focused.current=view;node.focus?.();}};
 const heading=(view,text)=><h3 ref={headingRef(view)} tabIndex={-1} className="font-semibold outline-none">{text}</h3>;
 const status=<p role="status" className="sr-only">{busy?'Sending your request to Detent support…':done?'Request sent to Detent support. Your reference is '+done.reference+'.':''}</p>;
 const transcript=messages.filter(item=>item.content).slice(-12).map(item=>({role:item.role==='assistant'?'assistant':'visitor',content:String(item.content).slice(0,1200)}));
 const asked=transcript.some(item=>item.role==='visitor');
 const pick=file=>{setError('');if(!file){setScreenshot('');return;}if(!/^image\/(png|jpeg|webp)$/.test(file.type)){setError('Attach a PNG, JPEG or WebP screenshot.');return;}if(file.size>SCREENSHOT_LIMIT){setError('The screenshot must be 3 MB or smaller.');return;}const reader=new FileReader();reader.onload=()=>setScreenshot(String(reader.result||''));reader.readAsDataURL(file);};
 const send=async event=>{
  event?.preventDefault?.();
  if(sending.current||done)return;
  sending.current=true;setBusy(true);setError('');
  try{
   const {data}=await base44.functions.invoke('manageSupportRequests',{action:'raise',workspaceId,source:'ask_detent',subject:subject.trim(),category,extra:extra.trim(),transcript:transcript.map(item=>({role:item.role,content:item.content})),screen:section||undefined,handoffKey:key.current,...(screenshot?{screenshot}:{})});
   setDone({reference:data.request?.reference||'',due:data.sla?.first_response_due_at||data.request?.first_response_due_at||'',sla:data.sla||null});
  }catch(e){setError(e?.response?.data?.error||'Your request could not be sent. Please try again.');sending.current=false;}
  finally{setBusy(false);}
 };
 const supportLink=<Link className="inline-block text-sm font-medium underline" to={{pathname:'/portal',search:'?section=support'+(workspaceId?'&workspace='+encodeURIComponent(workspaceId):'')}} onClick={()=>onNavigate?.()}>Follow replies in Support</Link>;
 if(!canHandOff)return <section id="ask-detent-handoff" aria-label="Talk to a person" className="space-y-2 rounded-lg border bg-card p-4 text-sm">{heading('form','Talk to a person')}<p>Only the account owner or a customer administrator can raise a support request with Detent. Ask one of them to raise it from Support, and share what Ask Detent told you.</p><Button type="button" variant="ghost" size="sm" onClick={()=>onClose?.()}>Close</Button></section>;
 if(done)return <section id="ask-detent-handoff" aria-label="Talk to a person" className="space-y-2 rounded-lg border border-emerald-300 bg-emerald-50 p-4 text-sm">{status}{heading('done','Request sent to Detent support')}<p>Your reference is <strong data-reference={done.reference}>{done.reference}</strong>.</p>{done.sla&&<p>Detent aims to send a first reply {hoursText(done.sla)}{done.due?', by '+formatDateTime(done.due,{time_format:'24'})+' UK time':''}.</p>}<p>Detent replies on the Support page and by email. Your Ask Detent conversation{section&&screenName(section)?' and the screen you were on ('+screenName(section)+')':''} went with the request.</p>{supportLink}</section>;
 return <section id="ask-detent-handoff" aria-label="Talk to a person" className="space-y-3 rounded-lg border bg-card p-4 text-sm">
  {status}{heading('form','Talk to a person')}
  {!asked?<><p>Ask your question in Ask Detent first, so Detent support can see what you need. You can also raise a request yourself on the Support page.</p><div className="flex flex-wrap gap-2">{supportLink}<Button type="button" variant="ghost" size="sm" onClick={()=>onClose?.()}>Close</Button></div></>:
  <form className="space-y-3" onSubmit={send} aria-describedby="ask-detent-handoff-note">
   <p id="ask-detent-handoff-note" className="text-xs text-muted-foreground">This sends a support request to Detent with your Ask Detent conversation{section&&screenName(section)?' and the screen you are on ('+screenName(section)+')':''}. Never include passwords, API keys or card numbers.</p>
   <label className="block">Subject<input className={field} maxLength={160} value={subject} onChange={event=>setSubject(event.target.value)} required/></label>
   <label className="block">What is it about?<select className={field} value={category} onChange={event=>setCategory(event.target.value)}>{CATEGORIES.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label>
   <label className="block">Anything else Detent should know? (optional)<textarea className={field+' min-h-20'} maxLength={2000} value={extra} onChange={event=>setExtra(event.target.value)}/></label>
   <label className="block">Screenshot (optional, PNG, JPEG or WebP up to 3 MB)<input type="file" accept="image/png,image/jpeg,image/webp" className="mt-1 block w-full text-sm" onChange={event=>pick(event.target.files?.[0])}/></label>
   <details className="rounded-md bg-muted p-3 text-xs"><summary className="cursor-pointer font-medium">{'The conversation that will be sent ('+transcript.length+' message'+(transcript.length===1?'':'s')+')'}</summary><ol className="mt-2 space-y-2">{transcript.map((item,index)=><li key={index}><strong>{item.role==='assistant'?'Ask Detent':'You'}:</strong> <span className="whitespace-pre-wrap">{item.content}</span></li>)}</ol></details>
   <div className="flex flex-wrap gap-2"><Button type="submit" disabled={busy||subject.trim().length<4}>{busy?'Sending…':'Send to Detent support'}</Button><Button type="button" variant="ghost" disabled={busy} onClick={()=>onClose?.()}>Cancel</Button></div>
   {error&&<p role="alert" className="text-destructive">{error}</p>}
  </form>}
 </section>;
}
