// Commerce v0.7: the shop inside the chat window. Product cards, the editable basket, delivery details, the final
// summary with explicit consent, the hand-off to the secure payment page (Stripe or the store's own checkout) and the
// order confirmation. Every action goes to the server (shopWithAgent), which runs the same validated tools as the
// assistant against the conversation's single basket, so typed, spoken and on-screen changes always agree.
// Card details are never asked for here: payment happens on Stripe's page, in Stripe's own Payment Element, or on the
// store's checkout. After a 3D Secure check or a redirect the visitor comes back to this same conversation.
import {lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {Loader2,Minus,Plus,ShoppingBasket,Trash2} from 'lucide-react';
import {base44} from '@/api/base44Client';

const StripePayment=lazy(()=>import('./StripePayment'));
const field='w-full rounded-sm border border-input bg-background px-2 py-1.5 text-sm';
const button='rounded-sm border border-border px-2 py-1 text-xs disabled:opacity-50';
const primary='rounded-sm bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-50';
const POLL_MS=5000;
const timeOf=iso=>{try{return new Intl.DateTimeFormat('en-GB',{hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso));}catch{return '';}};
const stock=v=>!v.purchasable?'Out of stock':v.available!==null&&v.available<=5?'Only '+v.available+' left':'In stock';

export function shouldPoll(commerce){
 const next=commerce?.next;
 return !!next&&['working','redirect','payment_element','pending_confirmation'].includes(next.type);
}

export default function ShopPanel({commerce,workspaceKey,hostOrigin,session,inputMode='text',onChange,onMessage,disabled=false}){
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[details,setDetails]=useState(null),[agreed,setAgreed]=useState(false);
 const [values,setValues]=useState({name:'',email:'',phone:'',address1:'',address2:'',city:'',postcode:''});
 const latest=useRef(commerce);latest.current=commerce;
 const basket=commerce?.basket,order=commerce?.order,next=commerce?.next,quote=basket?.quote;
 const purchases=commerce?.purchases_enabled!==false;

 const call=useCallback(async payload=>{
  const {conversationId,sessionToken}=session();if(!conversationId)return null;
  const response=await base44.functions.invoke('shopWithAgent',{key:workspaceKey,hostOrigin,conversationId,sessionToken,inputMode,...payload}).catch(e=>({data:e?.response?.data||{error:'The shop could not be reached. Nothing has been charged.'}}));
  const data=response?.data??response;
  if(data?.commerce)onChange?.(data.commerce);
  return data;
 },[workspaceKey,hostOrigin,session,inputMode,onChange]);
 const refresh=useCallback(()=>call({action:'state'}),[call]);
 const tool=async(name,args={})=>{
  if(busy)return null;setBusy(true);setError('');
  try{const data=await call({action:'tool',tool:name,args});
   if(data?.error){setError(data.error);return null;}
   if(data?.result&&!data.result.ok&&data.result.message)setError(data.result.message);
   return data?.result||null;}
  finally{setBusy(false);}
 };

 // A changed summary needs a fresh tick: consent is for one exact total.
 useEffect(()=>{setAgreed(false);},[quote?.hash]);
 // While an order is moving or a payment page is open, the authoritative state is read every few seconds (paused
 // while the page is hidden), and at once when the payment tab reports back or the visitor returns to this window.
 useEffect(()=>{
  if(!shouldPoll(commerce))return undefined;
  const tick=()=>{if(typeof document==='undefined'||document.visibilityState!=='hidden')refresh().catch(()=>{});};
  const timer=window.setInterval(tick,POLL_MS);
  return ()=>window.clearInterval(timer);
 },[commerce?.next?.type,commerce?.order?.id,refresh]);
 useEffect(()=>{
  const onMessage=event=>{if(event.origin===window.location.origin&&event.data?.type==='detent:commerce-return')refresh().catch(()=>{});};
  const onFocus=()=>{if(shouldPoll(latest.current))refresh().catch(()=>{});};
  window.addEventListener('message',onMessage);window.addEventListener('focus',onFocus);
  return ()=>{window.removeEventListener('message',onMessage);window.removeEventListener('focus',onFocus);};
 },[refresh]);
 // Tell the conversation when an order reaches a final state, once.
 const announced=useRef('');
 useEffect(()=>{
  if(!order||!next)return;
  const key=order.id+':'+next.type;
  if(['confirmed','cancelled','payment_failed'].includes(next.type)&&announced.current!==key){announced.current=key;onMessage?.(next.message);}
 },[order?.id,next?.type]);

 if(!commerce?.enabled)return null;
 const products=commerce.products||[];
 const lines=basket?.lines||[];
 const showBasket=lines.length>0;
 if(!products.length&&!showBasket&&!order)return null;
 const saveDetails=async event=>{
  event.preventDefault();
  const result=await tool('set_details',{customer:{...values,country:'GB'},expected_version:basket?.version});
  if(result?.ok){setDetails(null);await tool('get_quote',{});}
 };
 const pay=()=>{if(next?.url)window.open(next.url,'_blank');};
 const activeOrder=order&&next&&!['cancelled'].includes(next.type)&&!(next.type==='confirmed'&&showBasket);

 return <section aria-label="Shop" className="max-h-[55vh] overflow-y-auto border-t border-border bg-background px-4 py-3 text-sm">
  {error&&<p role="alert" className="mb-2 rounded-sm bg-destructive/10 px-2 py-1 text-xs text-destructive">{error}</p>}
  {!purchases&&<p className="mb-2 text-xs text-muted-foreground">Buying through the assistant is switched off at the moment. You can still ask about products and orders.</p>}

  {products.length>0&&!activeOrder&&<div className="mb-3 grid gap-2" aria-label="Products">
   {products.map(p=><article key={p.product_id} className="rounded-md border border-border p-2" data-product={p.product_id}>
    <div className="flex gap-2">{p.image_url&&<img src={p.image_url} alt="" className="h-12 w-12 rounded-sm object-cover"/>}
     <div className="min-w-0 flex-1"><h3 className="font-medium">{p.title}</h3>{p.description&&<p className="line-clamp-2 text-xs text-muted-foreground">{p.description}</p>}</div></div>
    <ul className="mt-2 grid gap-1">{p.variants.map(v=><li key={v.variant_id} className="flex items-center justify-between gap-2 text-xs">
     <span>{v.variant_title||'Standard'}: <strong>{v.price}</strong> <span className="text-muted-foreground">({stock(v)}, checked {timeOf(v.checked_at)})</span></span>
     <button type="button" className={button} disabled={busy||disabled||!purchases||!v.purchasable} onClick={()=>tool('basket_add',{variant_id:v.variant_id,quantity:1,expected_version:basket?.version})} aria-label={'Add '+p.title+' '+(v.variant_title||'')}>Add</button>
    </li>)}</ul>
   </article>)}
  </div>}

  {showBasket&&!activeOrder&&<div aria-label="Basket" className="rounded-md border border-border p-2">
   <h3 className="mb-1 flex items-center gap-1 font-medium"><ShoppingBasket className="h-4 w-4"/>Your basket ({basket.item_count} item{basket.item_count===1?'':'s'})</h3>
   {(basket.price_changes||[]).map(c=><p key={c.title} className="text-xs text-amber-700">The price of {c.title} has changed from {c.from} to {c.to}.</p>)}
   {(basket.unavailable||[]).map(u=><p key={u.title+u.variant_title} className="text-xs text-destructive">{u.title}{u.variant_title?' ('+u.variant_title+')':''} is no longer available in that quantity{u.available?' (only '+u.available+' left)':''}.</p>)}
   {basket.delivery_problem&&<p className="text-xs text-destructive">{basket.delivery_problem}</p>}
   <ul className="grid gap-1">{lines.map(l=><li key={l.line_id} className="flex items-center justify-between gap-2 text-xs" data-line={l.variant_id}>
    <span>{l.title}{l.variant_title?' ('+l.variant_title+')':''} at {l.unit_price}</span>
    <span className="flex items-center gap-1">
     <button type="button" className={button} aria-label={'One fewer '+l.title} disabled={busy||disabled||!purchases} onClick={()=>tool('basket_update',{line_id:l.line_id,quantity:l.quantity-1,expected_version:basket.version})}><Minus className="h-3 w-3"/></button>
     <span aria-label="Quantity">{l.quantity}</span>
     <button type="button" className={button} aria-label={'One more '+l.title} disabled={busy||disabled||!purchases} onClick={()=>tool('basket_update',{line_id:l.line_id,quantity:l.quantity+1,expected_version:basket.version})}><Plus className="h-3 w-3"/></button>
     <button type="button" className={button} aria-label={'Remove '+l.title} disabled={busy||disabled||!purchases} onClick={()=>tool('basket_remove',{line_id:l.line_id,expected_version:basket.version})}><Trash2 className="h-3 w-3"/></button>
    </span></li>)}</ul>
   {(basket.offers||[]).length>0&&<div className="mt-2 rounded-sm bg-muted p-2 text-xs" aria-label="Suggestion">
    {basket.offers.map(o=><p key={o.variant_id}>{o.reason}: {o.title} at {o.price}. <button type="button" className="underline" disabled={busy||disabled} onClick={()=>tool('basket_add',{variant_id:o.variant_id,quantity:1,upsell:true,expected_version:basket.version})}>Add it</button></p>)}
    <button type="button" className="underline" disabled={busy} onClick={()=>tool('decline_offer',{})}>No thanks</button>
   </div>}
   {!quote&&purchases&&<button type="button" className={primary+' mt-2'} disabled={busy||disabled} onClick={async()=>{const result=await tool('get_quote',{expected_version:basket.version});if(result?.ok&&!basket.customer)setDetails(true);}}>Check total and buy</button>}

   {(details||(quote&&quote.needs_details))&&purchases&&<form className="mt-2 grid gap-1.5" onSubmit={saveDetails} aria-label="Delivery details">
    <p className="text-xs text-muted-foreground">Delivery details, sent to the shop for this order only.</p>
    {[['name','Full name','name'],['email','Email address','email'],['phone','Phone (optional)','tel'],['address1','Address','address-line1'],['address2','Address line 2 (optional)','address-line2'],['city','Town or city','address-level2'],['postcode','Postcode','postal-code']].map(([key,label,auto])=>
     <label key={key} className="grid gap-0.5 text-xs">{label}<input className={field} autoComplete={auto} type={key==='email'?'email':'text'} required={!/optional/.test(label)} value={values[key]} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/></label>)}
    <button type="submit" className={primary} disabled={busy}>Save details and show summary</button>
   </form>}

   {quote&&!quote.needs_details&&purchases&&<div className="mt-2 rounded-sm border border-border p-2 text-xs" aria-label="Order summary">
    <h4 className="font-medium">Order summary</h4>
    <ul>{lines.map(l=><li key={l.line_id}>{l.quantity} × {l.title}{l.variant_title?' ('+l.variant_title+')':''}: {l.line_total}</li>)}</ul>
    {(quote.delivery_options||[]).length>1?<fieldset aria-label="Delivery option" className="my-1"><legend>Delivery</legend>
     {quote.delivery_options.map(o=><label key={o.title} className="flex items-center gap-2"><input type="radio" name="delivery-option" checked={o.title===quote.delivery_option} disabled={busy||disabled} onChange={()=>tool('choose_delivery',{option:o.title,expected_version:basket.version})}/>{o.title}: {o.price}</label>)}
    </fieldset>:<p>{quote.delivery_label}: {quote.delivery}</p>}
    {quote.delivery_estimate_text&&<p aria-label="Estimated delivery">{quote.delivery_estimate_text}.</p>}
    <p className="font-medium">Total {quote.total}{quote.tax_included?' including VAT of '+quote.tax:' plus tax'}</p>
    {basket.customer&&<p className="text-muted-foreground">Deliver to {basket.customer.name}, {basket.customer.address1}, {basket.customer.city} {basket.customer.postcode}. <button type="button" className="underline" onClick={()=>{setValues(v=>({...v,...basket.customer}));setDetails(true);}}>Change</button></p>}
    <p className="text-muted-foreground">Prices checked just now and held for this summary until {timeOf(quote.valid_until)}.{quote.terms_url&&<> <a className="underline" href={quote.terms_url} target="_blank" rel="noreferrer">Terms</a></>}{quote.returns_url&&<> <a className="underline" href={quote.returns_url} target="_blank" rel="noreferrer">Returns</a></>}</p>
    <label className="mt-1 flex items-start gap-2"><input type="checkbox" checked={agreed} onChange={e=>setAgreed(e.target.checked)}/><span>I want to buy these items for {quote.total}.</span></label>
    <button type="button" className={primary+' mt-2 w-full'} disabled={!agreed||busy||disabled} onClick={()=>tool('give_consent',{quote_hash:quote.hash,confirm:true})}>{busy?<Loader2 className="mx-auto h-4 w-4 animate-spin"/>:'Place order for '+quote.total}</button>
    <p className="mt-1 text-muted-foreground">You pay on a secure payment page. Card details are never asked for in this chat.</p>
   </div>}
  </div>}

  {activeOrder&&<div aria-label="Your order" className="rounded-md border border-border p-2" data-order-state={order.state}>
   <h3 className="font-medium">Your order{order.order_number?' '+order.order_number:''}</h3>
   <ul className="text-xs">{(order.lines||[]).map(l=><li key={l.title+l.variant_title}>{l.quantity} × {l.title}{l.variant_title?' ('+l.variant_title+')':''} at {l.unit_price}</li>)}</ul>
   <p className="text-xs">Total {order.total}. Status: {order.state_label}{next.type==='pending_confirmation'?' (waiting for the shop to confirm)':''}.</p>
   <p role="status" aria-live="polite" className="mt-1 text-xs">{next.message}</p>
   {next.type==='working'&&<p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin"/>Checking with the shop…</p>}
   {next.type==='redirect'&&next.url&&<button type="button" className={primary+' mt-2 w-full'} onClick={pay}>{next.provider==='store'?'Go to the shop’s checkout':'Pay '+order.total+' securely'}</button>}
   {next.type==='payment_element'&&next.client_secret&&<Suspense fallback={<p className="text-xs">Loading the secure payment form…</p>}><StripePayment clientSecret={next.client_secret} publishableKey={next.publishable_key} returnUrl={window.location.origin+'/api/commerce/return?r=success'} onDone={()=>refresh()}/></Suspense>}
   {(next.type==='redirect'||next.type==='payment_element'||next.type==='payment_failed')&&<div className="mt-2 flex gap-2">
    {next.type==='payment_failed'&&next.can_retry!==false&&<button type="button" className={primary} disabled={busy} onClick={()=>tool('retry_payment',{order_id:order.id})}>Try again</button>}
    <button type="button" className={button} disabled={busy} onClick={()=>tool('cancel_order',{order_id:order.id})}>Cancel order</button>
   </div>}
   {next.type==='confirmed'&&<p className="mt-1 text-xs text-muted-foreground">The shop will email your confirmation.</p>}
  </div>}
  {order&&next?.type==='cancelled'&&!showBasket&&<p className="text-xs" role="status">{next.message}</p>}
 </section>;
}
