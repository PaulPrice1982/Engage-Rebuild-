import {useEffect,useRef,useState} from 'react';
import {MessageCircle,X} from 'lucide-react';
import {brandColours,safeLogoUrl} from '@/components/widget/branding';
import {effectiveLogoUrl} from '../../../server/shared/logo-url.mjs';
export default function FloatingWidgetPreview({workspace}){
 const [open,setOpen]=useState(false),frame=useRef(null);
 // Build six: the preview button matches the website's chat button: the same colours (brandColours) and the customer's
 // logo left of "Chat", on a small white backing when the button is dark; the chat icon when no logo is saved or it
 // fails to load.
 const tone=brandColours(workspace.accent_colour),logo=safeLogoUrl(effectiveLogoUrl(workspace),window.location.origin),[broken,setBroken]=useState('');
 const showLogo=!open&&logo&&broken!==logo,backed=tone.text==='#FFFFFF';
 function close(){frame.current?.contentWindow?.postMessage('detent:pause',window.location.origin);setOpen(false);}
 useEffect(()=>{function message(event){if(event.origin===window.location.origin&&event.source===frame.current?.contentWindow&&event.data==='detent:close')close();}window.addEventListener('message',message);return()=>window.removeEventListener('message',message);},[]);
 return <section aria-label="Floating widget preview" className="overflow-hidden rounded-lg border"><div className="border-b bg-muted px-4 py-3"><h3 className="text-sm font-medium">Website appearance preview</h3><p className="mt-1 text-xs text-muted-foreground">Try the bottom-right button. On the customer website, it stays fixed while visitors scroll.</p></div><div className="relative h-[520px] overflow-hidden bg-[#F5F7FA] p-6"><div className="max-w-sm"><p className="text-[10px] uppercase tracking-[.2em] text-slate-500">Illustrative customer website</p><h4 className="mt-3 font-display text-3xl">{workspace.business_name}</h4><p className="mt-3 text-sm leading-relaxed text-slate-500">Your website content stays visible behind the floating chat window.</p><div className="mt-6 h-24 rounded-lg bg-white/80"/><div className="mt-4 h-12 w-3/4 rounded-lg bg-white/80"/></div>
 {open&&<div role="dialog" aria-label="Floating chat preview window" className="absolute bottom-[88px] right-4 h-[400px] w-[380px] max-w-[calc(100%_-_32px)] overflow-hidden rounded-2xl border bg-white shadow-2xl"><iframe ref={frame} title="Customer assistant preview" allow="microphone; autoplay" src={'/widget?key='+encodeURIComponent(workspace.embed_key)} className="h-full w-full border-0"/></div>}
 <button type="button" aria-label={open?'Close floating chat preview':'Open floating chat preview'} aria-expanded={open} onClick={()=>open?close():setOpen(true)} className="absolute bottom-4 right-4 flex h-14 items-center gap-2 rounded-full px-5 text-sm font-semibold shadow-lg" style={{background:tone.accent,color:tone.text}}>{open?<X className="h-5 w-5"/>:showLogo?<span data-preview-logo="" className={backed?'flex items-center rounded-md bg-white p-0.5':'flex items-center'}><img src={logo} alt="" onError={()=>setBroken(logo)} className="block h-[22px] w-auto max-w-[64px] rounded object-contain"/></span>:<MessageCircle className="h-5 w-5"/>}{open?'Close':'Chat'}</button></div></section>;
}
