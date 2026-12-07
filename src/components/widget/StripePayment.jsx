// Commerce v0.7: Stripe's own Payment Element inside the chat window (retailer's Stripe account). Card numbers are typed
// into Stripe's secure fields, never into Engage; Stripe shows Apple Pay and Google Pay where the retailer, browser and
// device allow, and runs 3D Secure when the bank asks. A redirect-based method returns to Engage's return page, which
// tells this chat to refresh; the authoritative result always comes from the server (webhook or status check).
import {useMemo,useState} from 'react';
import {loadStripe} from '@stripe/stripe-js';
import {Elements,PaymentElement,useElements,useStripe} from '@stripe/react-stripe-js';

function PayForm({returnUrl,onDone}){
 const stripe=useStripe(),elements=useElements();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const submit=async event=>{
  event.preventDefault();if(!stripe||!elements)return;setBusy(true);setError('');
  const result=await stripe.confirmPayment({elements,confirmParams:{return_url:returnUrl},redirect:'if_required'});
  setBusy(false);
  if(result.error)setError(result.error.message||'The payment did not go through.');else onDone?.();
 };
 return <form onSubmit={submit} className="mt-2 grid gap-2">
  <PaymentElement/>
  {error&&<p role="alert" className="text-xs text-destructive">{error}</p>}
  <button type="submit" className="rounded-sm bg-primary px-3 py-2 text-xs text-primary-foreground disabled:opacity-50" disabled={busy||!stripe}>{busy?'Checking with your bank…':'Pay now'}</button>
 </form>;
}
export default function StripePayment({clientSecret,publishableKey,returnUrl,onDone}){
 const stripePromise=useMemo(()=>publishableKey?loadStripe(publishableKey):null,[publishableKey]);
 if(!stripePromise)return <p className="text-xs text-destructive">The payment form is not set up. Please contact the shop.</p>;
 return <Elements stripe={stripePromise} options={{clientSecret}}><PayForm returnUrl={returnUrl} onDone={onDone}/></Elements>;
}
