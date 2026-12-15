import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import DateWords from '@/components/ui/date-words';

// Commerce v0.7: Settings > Shop and payments. Connect the store (Shopify or the built-in test store) and the
// retailer's own Stripe account, choose how visitors pay, set how long items are held and how long a payment page
// stays open, and switch buying through the assistant on or off without switching the assistant off.
// Credentials are typed here once and sent to the server, which checks them with the provider, stores them encrypted
// and only ever shows whether each is set and its last four characters.
const field='w-full rounded-sm border border-input bg-background px-2 py-1.5 text-sm';
const when=iso=>{if(!iso)return '';try{return new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso)).replace(',','');}catch{return '';}};

// Delivery estimates (2026-12-09): the business's own rules, from which the assistant works out "Estimated delivery"
// for the chosen delivery option, in the order summary and the order confirmation. An option with no transit days
// gives no estimate at all: the assistant never guesses a date.
const DAYS=[[1,'Mon'],[2,'Tue'],[3,'Wed'],[4,'Thu'],[5,'Fri'],[6,'Sat'],[7,'Sun']];
const numberOrBlank=v=>v===''||v===null||v===undefined?'':Number(v);
export function deliveryRows(rules,names=[]){
 const rows=(rules?.options||[]).map(o=>({title:o.title,min_days:o.min_days,max_days:o.max_days}));
 const have=new Set(rows.map(r=>r.title.trim().toLowerCase()));
 for(const name of names)if(!have.has(String(name).trim().toLowerCase())){have.add(String(name).trim().toLowerCase());rows.push({title:name,min_days:'',max_days:''});}
 return rows;
}
function DeliveryEstimates({data,busy,onSave}){
 const info=data.delivery||{},limits=info.limits||{processing_days:[0,30],transit_days:[0,30]};
 const initial=()=>{const r=data.settings.delivery||{};return {dispatch_days:r.dispatch_days||[1,2,3,4,5],cutoff:r.cutoff||'14:00',processing_days:r.processing_days??0,options:deliveryRows(r,info.option_names),closures:(r.closures||[]).map(c=>({...c})),newOption:''};};
 const [d,setD]=useState(initial);
 useEffect(()=>{setD(initial());},[data]);
 const set=(key,value)=>setD(v=>({...v,[key]:value}));
 const setRow=(i,key,value)=>setD(v=>({...v,options:v.options.map((r,j)=>j===i?{...r,[key]:value}:r)}));
 const setClosure=(i,key,value)=>setD(v=>({...v,closures:v.closures.map((c,j)=>j===i?{...c,[key]:value}:c)}));
 const toggleDay=day=>set('dispatch_days',d.dispatch_days.includes(day)?d.dispatch_days.filter(x=>x!==day):[...d.dispatch_days,day].sort());
 const save=()=>onSave({dispatch_days:d.dispatch_days,cutoff:d.cutoff,processing_days:numberOrBlank(d.processing_days),
  options:d.options.map(r=>({title:r.title,min_days:numberOrBlank(r.min_days),max_days:numberOrBlank(r.max_days)})),
  closures:d.closures.filter(c=>c.from).map(c=>({from:c.from,to:c.to||c.from}))});
 return <div className="rounded-lg border p-4" aria-label="Delivery estimates">
  <h2 className="font-medium">Delivery estimates</h2>
  <p className="mt-1 text-sm text-muted-foreground">The assistant shows an estimated delivery date for the delivery option a visitor chooses, and on the order confirmation, worked out only from these rules. Times are UK time ({info.time_zone||'Europe/London'}). Bank holidays: {info.bank_holidays||'England and Wales'}. An option with no transit days gets no date: the assistant never guesses one.</p>
  <fieldset className="mt-2"><legend className="text-sm">Dispatch days</legend><div className="mt-1 flex flex-wrap gap-3">
   {DAYS.map(([day,label])=><label key={day} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={d.dispatch_days.includes(day)} onChange={()=>toggleDay(day)}/>{label}</label>)}
  </div></fieldset>
  <label className="mt-2 grid gap-1 text-sm">Order cut-off time (orders at or after this time count from the next dispatch day)<input className={field} type="time" value={d.cutoff} onChange={e=>set('cutoff',e.target.value)}/></label>
  <label className="mt-2 grid gap-1 text-sm">Processing days before dispatch ({limits.processing_days[0]} to {limits.processing_days[1]})<input className={field} type="number" min={limits.processing_days[0]} max={limits.processing_days[1]} value={d.processing_days} onChange={e=>set('processing_days',e.target.value)}/></label>
  <div className="mt-3" aria-label="Transit days">
   <p className="text-sm">Transit working days for each delivery option (Monday to Friday, not bank holidays). Names must match the delivery options your store offers{data.settings.store_provider==='shopify'?' (your Shopify shipping rate names)':''}.</p>
   {!d.options.length&&<p className="mt-1 text-xs text-muted-foreground">No delivery options seen yet. Add the name of each option your store offers.</p>}
   <table className="mt-1 w-full text-left text-sm"><thead><tr><th>Delivery option</th><th>Minimum days</th><th>Maximum days</th></tr></thead><tbody>
    {d.options.map((r,i)=><tr key={i}><td>{r.title}</td>
     <td><input aria-label={'Minimum transit days for '+r.title} className={field} type="number" min={limits.transit_days[0]} max={limits.transit_days[1]} value={r.min_days} onChange={e=>setRow(i,'min_days',e.target.value)}/></td>
     <td><input aria-label={'Maximum transit days for '+r.title} className={field} type="number" min={limits.transit_days[0]} max={limits.transit_days[1]} value={r.max_days} onChange={e=>setRow(i,'max_days',e.target.value)}/></td></tr>)}
   </tbody></table>
   <div className="mt-1 flex gap-2"><input aria-label="New delivery option name" className={field} placeholder="Delivery option name, as your store shows it" value={d.newOption} onChange={e=>set('newOption',e.target.value)}/>
    <Button type="button" variant="outline" disabled={!d.newOption.trim()} onClick={()=>setD(v=>{const name=v.newOption.replace(/\s+/g,' ').trim();const known=v.options.some(r=>r.title.trim().toLowerCase()===name.toLowerCase());return {...v,options:known?v.options:[...v.options,{title:name,min_days:'',max_days:''}],newOption:''};})}>Add option</Button></div>
  </div>
  <div className="mt-3" aria-label="Close-downs">
   <p className="text-sm">Close-downs: dates with no dispatch, such as a holiday shutdown. Use the same date twice for a single day.</p>
   {d.closures.map((c,i)=><div key={i} className="mt-1 flex items-center gap-2 text-sm">
    <DateWords><input aria-label="Close-down from" className={field} type="date" value={c.from} onChange={e=>setClosure(i,'from',e.target.value)}/></DateWords>to
    <DateWords><input aria-label="Close-down to" className={field} type="date" value={c.to} onChange={e=>setClosure(i,'to',e.target.value)}/></DateWords>
    <Button type="button" variant="outline" size="sm" onClick={()=>setD(v=>({...v,closures:v.closures.filter((_,j)=>j!==i)}))}>Remove</Button></div>)}
   <Button type="button" variant="outline" className="mt-1" onClick={()=>setD(v=>({...v,closures:[...v.closures,{from:'',to:''}]}))}>Add close-down</Button>
  </div>
  <Button className="mt-3" disabled={busy} onClick={save}>Save delivery estimates</Button>
 </div>;
}

export default function ShopPaymentsSettings({workspace}){
 const [data,setData]=useState(null),[draft,setDraft]=useState(null),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[error,setError]=useState(''),[off,setOff]=useState(false);
 const [shopify,setShopify]=useState({shopDomain:'',accessToken:'',webhookSecret:''}),[stripe,setStripe]=useState({secretKey:'',webhookSecret:'',publishableKey:''});
 const [orders,setOrders]=useState([]);
 const accept=result=>{setData(result);setDraft({...result.settings});};
 const call=async(body,done)=>{setBusy(true);setError('');setMessage('');
  try{const {data:result}=await base44.functions.invoke('manageCommerce',{workspaceId:workspace.id,...body});done?.(result);return result;}
  catch(err){const payload=err?.response?.data||{};if(payload.featureOff)setOff(true);setError(payload.error||'Shop and payments could not be updated.');return null;}
  finally{setBusy(false);}};
 useEffect(()=>{setData(null);setOff(false);setError('');
  call({action:'get'},result=>result?.featureOff?setOff(true):accept(result)).then(result=>{if(result&&!result.featureOff)call({action:'orders',limit:20},r=>setOrders(r.orders||[]));});
 },[workspace.id]);
 if(off)return <section className="rounded-lg border p-4"><p className="mt-1 text-sm text-muted-foreground">Selling through the assistant is not switched on for this workspace.</p></section>;
 if(error&&!data)return <section className="rounded-lg border p-4"><p role="alert" className="text-sm text-destructive">{error}</p></section>;
 if(!data||!draft)return <section className="rounded-lg border p-4"><p className="text-sm text-muted-foreground">Loading shop and payment settings…</p></section>;
 const s=data.settings,limits=data.limits;
 const save=(patch,done='Saved.')=>call({action:'save',settings:patch},result=>{accept(result);setMessage(done);});
 const set=(key,value)=>setDraft(d=>({...d,[key]:value}));

 return <section className="grid gap-4" aria-label="Shop and payments">
  {error&&<p role="alert" className="rounded-sm bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
  {message&&<p role="status" className="rounded-sm bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</p>}

  <div className="rounded-lg border p-4" aria-label="Purchases">
   <h2 className="font-medium">Buying through the assistant</h2>
   <p className="mt-1 text-sm text-muted-foreground">When this is off, the assistant still answers questions about products, stock and orders, and still offers help. It only stops baskets and checkout.</p>
   <p className="mt-2 text-sm">Purchases are <strong>{s.purchases_enabled?'on':'off'}</strong>.</p>
   {!data.readiness.ready&&<ul className="mt-2 list-disc pl-5 text-sm text-amber-800" aria-label="Before purchases can be switched on">{data.readiness.problems.map(p=><li key={p}>{p}</li>)}</ul>}
   <Button className="mt-2" disabled={busy||(!s.purchases_enabled&&!data.readiness.ready)} onClick={()=>save({purchases_enabled:!s.purchases_enabled},s.purchases_enabled?'Purchases are off. The assistant keeps answering questions.':'Purchases are on.')}>{s.purchases_enabled?'Switch purchases off':'Switch purchases on'}</Button>
  </div>

  <div className="rounded-lg border p-4" aria-label="Store">
   <h2 className="font-medium">Store</h2>
   <p className="mt-1 text-sm">Connected: <strong>{s.store_provider==='shopify'?'Shopify ('+s.shopify_shop_domain+')':'Test store (built in, no real goods or money)'}</strong></p>
   {s.store_provider==='shopify'&&<p className="text-xs text-muted-foreground">Access token {s.shopify_token_hint||'not set'}. API secret {s.shopify_webhook_secret_hint||'not set'}.</p>}
   <form className="mt-3 grid gap-2" onSubmit={e=>{e.preventDefault();call({action:'connectShopify',...shopify},result=>{accept(result);setShopify({shopDomain:'',accessToken:'',webhookSecret:''});setMessage('Shopify connected.');});}}>
    <p className="text-sm">Connect Shopify: create a custom app in your Shopify admin with the scopes read_products, read_inventory, write_draft_orders and read_orders, then paste its details here.</p>
    <label className="grid gap-1 text-sm">Shop address<input className={field} placeholder="your-shop.myshopify.com" value={shopify.shopDomain} onChange={e=>setShopify(v=>({...v,shopDomain:e.target.value}))}/></label>
    <label className="grid gap-1 text-sm">Admin API access token<input className={field} type="password" autoComplete="off" value={shopify.accessToken} onChange={e=>setShopify(v=>({...v,accessToken:e.target.value}))}/></label>
    <label className="grid gap-1 text-sm">API secret key (checks Shopify’s webhooks)<input className={field} type="password" autoComplete="off" value={shopify.webhookSecret} onChange={e=>setShopify(v=>({...v,webhookSecret:e.target.value}))}/></label>
    <p className="text-xs text-muted-foreground">In Shopify, send the orders/paid and orders/cancelled webhooks to <code className="break-all">{data.webhooks.shopify}</code></p>
    <div className="flex gap-2"><Button type="submit" disabled={busy}>Check and connect Shopify</Button>{s.store_provider==='shopify'&&<Button type="button" variant="outline" disabled={busy} onClick={()=>call({action:'disconnect',provider:'shopify'},result=>{accept(result);setMessage('Shopify disconnected. The test store is selected.');})}>Disconnect Shopify</Button>}</div>
   </form>
  </div>

  <div className="rounded-lg border p-4" aria-label="Payments">
   <h2 className="font-medium">Payments</h2>
   <p className="mt-1 text-sm text-muted-foreground">Payments go to your own Stripe account, or are taken on your store’s own checkout. Engage never sees or stores a card number.</p>
   <label className="mt-2 grid gap-1 text-sm">How visitors pay<select className={field} value={draft.payment_mode} onChange={e=>set('payment_mode',e.target.value)}>{data.paymentModes.map(m=><option key={m.id} value={m.id}>{m.label}</option>)}</select></label>
   <p className="mt-1 text-xs text-muted-foreground">Stripe: {s.stripe_secret_set?'connected ('+s.stripe_secret_hint+(s.stripe_live_mode?', live':', test mode')+')':'not connected'}.</p>
   <form className="mt-3 grid gap-2" onSubmit={e=>{e.preventDefault();call({action:'connectStripe',...stripe},result=>{accept(result);setStripe({secretKey:'',webhookSecret:'',publishableKey:''});setMessage('Stripe connected.');});}}>
    <label className="grid gap-1 text-sm">Secret or restricted key<input className={field} type="password" autoComplete="off" placeholder="rk_live_… or sk_test_…" value={stripe.secretKey} onChange={e=>setStripe(v=>({...v,secretKey:e.target.value}))}/></label>
    <label className="grid gap-1 text-sm">Webhook signing secret<input className={field} type="password" autoComplete="off" placeholder="whsec_…" value={stripe.webhookSecret} onChange={e=>setStripe(v=>({...v,webhookSecret:e.target.value}))}/></label>
    <label className="grid gap-1 text-sm">Publishable key (only for the payment form inside the chat)<input className={field} placeholder="pk_…" value={stripe.publishableKey} onChange={e=>setStripe(v=>({...v,publishableKey:e.target.value}))}/></label>
    <p className="text-xs text-muted-foreground">In Stripe, add a webhook endpoint <code className="break-all">{data.webhooks.stripe}</code> for checkout.session.completed, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed, checkout.session.expired, payment_intent.succeeded and payment_intent.payment_failed.</p>
    <div className="flex gap-2"><Button type="submit" disabled={busy}>Check and connect Stripe</Button>{s.stripe_secret_set&&<Button type="button" variant="outline" disabled={busy} onClick={()=>call({action:'disconnect',provider:'stripe'},result=>{accept(result);setMessage('Stripe disconnected.');})}>Disconnect Stripe</Button>}</div>
   </form>
  </div>

  <div className="rounded-lg border p-4" aria-label="Timings and options">
   <h2 className="font-medium">Timings and options</h2>
   <label className="mt-2 grid gap-1 text-sm">Hold items for (minutes, {limits.reservation_minutes[0]} to {limits.reservation_minutes[1]}, default {limits.reservation_minutes[2]})<input className={field} type="number" min={limits.reservation_minutes[0]} max={limits.reservation_minutes[1]} value={draft.reservation_minutes??''} onChange={e=>set('reservation_minutes',e.target.value)}/></label>
   <label className="mt-2 grid gap-1 text-sm">Payment page open for (minutes, {limits.payment_timeout_minutes[0]} to {limits.payment_timeout_minutes[1]}, default {limits.payment_timeout_minutes[2]})<input className={field} type="number" min={limits.payment_timeout_minutes[0]} max={limits.payment_timeout_minutes[1]} value={draft.payment_timeout_minutes??''} onChange={e=>set('payment_timeout_minutes',e.target.value)}/></label>
   <label className="mt-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={!!draft.upsell_enabled} onChange={e=>set('upsell_enabled',e.target.checked)}/>Suggest related items (once, with their price; declining never blocks the purchase)</label>
   <label className="mt-2 grid gap-1 text-sm">Terms of sale page (https)<input className={field} value={draft.terms_url||''} onChange={e=>set('terms_url',e.target.value)}/></label>
   <label className="mt-2 grid gap-1 text-sm">Returns policy page (https)<input className={field} value={draft.returns_url||''} onChange={e=>set('returns_url',e.target.value)}/></label>
   <Button className="mt-3" disabled={busy} onClick={()=>save({payment_mode:draft.payment_mode,reservation_minutes:draft.reservation_minutes,payment_timeout_minutes:draft.payment_timeout_minutes,upsell_enabled:!!draft.upsell_enabled,terms_url:draft.terms_url||'',returns_url:draft.returns_url||''})}>Save shop settings</Button>
  </div>

  <DeliveryEstimates data={data} busy={busy} onSave={delivery=>save({delivery},'Delivery estimates saved.')}/>

  <div className="rounded-lg border p-4" aria-label="Recent orders">
   <h2 className="font-medium">Recent orders from the assistant</h2>
   <p className="mt-1 text-sm text-muted-foreground">Your store sends confirmation emails and records each sale in its own accounts. An order shows its number only once your store confirms it.</p>
   {!orders.length?<p className="mt-2 text-sm text-muted-foreground">No orders yet.</p>:<table className="mt-2 w-full text-left text-sm"><thead><tr><th>Date</th><th>Order</th><th>Status</th><th>Total</th><th>Estimated delivery</th></tr></thead><tbody>
    {orders.map(o=><tr key={o.id}><td>{when(o.created_date)}</td><td>{o.order_number||o.pending_number||'Not created'}</td><td>{o.state_label}{o.state==='paid'?' (waiting for the store)':''}</td><td>{o.total}</td><td>{o.delivery_estimate?.window||''}</td></tr>)}
   </tbody></table>}
  </div>
 </section>;
}
