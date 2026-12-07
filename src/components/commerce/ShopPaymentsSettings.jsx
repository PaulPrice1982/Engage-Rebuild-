import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';

// Commerce v0.7: Settings > Shop and payments. Connect the store (Shopify or the built-in test store) and the
// retailer's own Stripe account, choose how visitors pay, set how long items are held and how long a payment page
// stays open, and switch buying through the assistant on or off without switching the assistant off.
// Credentials are typed here once and sent to the server, which checks them with the provider, stores them encrypted
// and only ever shows whether each is set and its last four characters.
const field='w-full rounded-sm border border-input bg-background px-2 py-1.5 text-sm';
const when=iso=>{if(!iso)return '';try{return new Intl.DateTimeFormat('en-GB',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(iso)).replace(',','');}catch{return '';}};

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
 if(off)return <section className="rounded-lg border p-4"><h2 className="font-medium">Shop and payments</h2><p className="mt-1 text-sm text-muted-foreground">Selling through the assistant is not switched on for this workspace. Ask Detent if you would like to try it.</p></section>;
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

  <div className="rounded-lg border p-4" aria-label="Recent orders">
   <h2 className="font-medium">Recent orders from the assistant</h2>
   <p className="mt-1 text-sm text-muted-foreground">Your store sends confirmation emails and records each sale in its own accounts. An order shows its number only once your store confirms it.</p>
   {!orders.length?<p className="mt-2 text-sm text-muted-foreground">No orders yet.</p>:<table className="mt-2 w-full text-left text-sm"><thead><tr><th>Date</th><th>Order</th><th>Status</th><th>Total</th></tr></thead><tbody>
    {orders.map(o=><tr key={o.id}><td>{when(o.created_date)}</td><td>{o.order_number||o.pending_number||'Not created'}</td><td>{o.state_label}{o.state==='paid'?' (waiting for the store)':''}</td><td>{o.total}</td></tr>)}
   </tbody></table>}
  </div>
 </section>;
}
