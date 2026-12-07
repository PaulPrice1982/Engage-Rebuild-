// Commerce v0.7: the HTTP routes that are not widget or console functions.
//   POST /api/commerce/webhooks/:provider/:workspaceId   signed provider webhooks (stripe, shopify, test)
//   GET  /api/commerce/return                            where Stripe or the store sends the visitor back after paying
//   GET  /api/commerce/test-pay, POST /api/commerce/test-pay   the built-in test payment and test store checkout pages
// The return page holds no order data: it tells the chat window that opened it to refresh, and the chat then reads
// the authoritative state through its own session (PAY-04: success, cancellation and failure return to the same chat).
import {entities} from '../../runtime/store.ts';
import {commerceEnv} from './env.ts';
import {handleWebhook,signStripeStyle} from './webhooks.ts';
import {credential} from './settings.ts';
import {formatMoney} from './money.ts';
import {randomBytes} from 'node:crypto';

const esc=(value:unknown)=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c] as string));
const page=(title:string,body:string)=>'<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><style>body{font-family:system-ui,sans-serif;max-width:28rem;margin:3rem auto;padding:0 1rem;color:#0e1b2a}button{font:inherit;padding:.6rem 1rem;margin:.3rem .3rem 0 0;border-radius:6px;border:1px solid #0e1b2a;background:#fff;cursor:pointer}button.primary{background:#0e1b2a;color:#fff}.note{font-size:.85rem;color:#555}</style></head><body>'+body+'</body></html>';
const workspaceFor=async(service:any,id:string)=>{const settings=(await service.entities.CommerceSettings.filter({workspace_id:String(id||'')},'-created_date',1))[0];return settings||null;};

export function returnPage(outcome:string){
 const text=outcome==='success'?'Thank you. Your payment has been sent to the shop. Return to the chat to see your order confirmation.':outcome==='cancel'?'Payment was cancelled. Nothing has been charged. Return to the chat to try again or change your basket.':'The payment did not go through. Return to the chat to try again.';
 return page('Return to the chat','<h1>Return to the chat</h1><p data-outcome="'+esc(outcome)+'">'+esc(text)+'</p><p class="note">You can close this tab. The chat window will update by itself.</p><script>try{if(window.opener){window.opener.postMessage({type:"detent:commerce-return",outcome:'+JSON.stringify(String(outcome).replace(/[^a-z]/g,''))+'},location.origin);setTimeout(function(){window.close();},1500);}}catch(e){}</script>');
}
export function registerCommerceRoutes(app:any,{service={entities:entities('commerce')},fetchImpl}:{service?:any;fetchImpl?:typeof fetch}={}){
 app.post('/api/commerce/webhooks/:provider/:workspaceId',async(req:any,res:any)=>{
  try{
   const provider=String(req.params.provider),workspaceId=String(req.params.workspaceId);
   if(!['stripe','shopify','test'].includes(provider)||!/^[a-f0-9]{24}$/.test(workspaceId))return res.status(404).json({error:'Unknown webhook.'});
   if(!await workspaceFor(service,workspaceId))return res.status(404).json({error:'Unknown webhook.'});
   const env=await commerceEnv(service,workspaceId,{fetch:fetchImpl});
   const raw=Buffer.isBuffer(req.body)?req.body.toString('utf8'):'';
   const headers=new Headers();for(const [k,v] of Object.entries<any>(req.headers))if(typeof v==='string')headers.set(k,v);
   const result=await handleWebhook(env,provider,raw,headers);
   res.status(result.status).json(result.body);
  }catch{res.status(500).json({error:'Event could not be processed; it will be retried.'});}
 });
 app.get('/api/commerce/return',(req:any,res:any)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.send(returnPage(String(req.query.r||'')));});
 app.get('/api/commerce/test-pay',async(req:any,res:any)=>{
  res.setHeader('Content-Type','text/html; charset=utf-8');
  try{
   const kind=String(req.query.kind),w=String(req.query.w||''),ref=String(req.query.ref||'');
   const settings=await workspaceFor(service,w);
   const env=settings&&await commerceEnv(service,w);
   const record=env&&await env.connectors.test!.find(kind==='store'?'order':'payment',ref);
   if(!env||!record||(kind==='payment'&&settings.payment_mode!=='test_payment')||(kind==='store'&&settings.store_provider!=='test'))return res.status(404).send(page('Not found','<p>This test payment is not available.</p>'));
   const amount=formatMoney(record.payload.amount_minor??record.payload.total_minor,record.payload.currency||'GBP');
   const step=String(req.query.step||'');
   const form=(action:string,label:string,primary=false)=>'<form method="post" action="/api/commerce/test-pay" style="display:inline"><input type="hidden" name="kind" value="'+esc(kind)+'"><input type="hidden" name="w" value="'+esc(w)+'"><input type="hidden" name="ref" value="'+esc(ref)+'"><input type="hidden" name="action" value="'+action+'"><button'+(primary?' class="primary"':'')+' type="submit">'+esc(label)+'</button></form>';
   if(step==='3ds')return res.send(page('Bank check','<h1>Bank security check (test)</h1><p>Your bank is asking you to approve a payment of '+esc(amount)+'.</p>'+form('approve','Approve check',true)+form('decline','Fail check')));
   res.send(page(kind==='store'?'Test store checkout':'Test payment','<h1>'+(kind==='store'?'Test store checkout':'Test payment page')+'</h1><p>Amount to pay: <strong data-amount>'+esc(amount)+'</strong></p><p class="note">This is the built-in test provider. No money moves and no card details are asked for.</p>'+form('approve','Pay '+amount,true)+(kind==='payment'?form('decline','Decline payment')+'<form method="get" action="/api/commerce/test-pay" style="display:inline"><input type="hidden" name="kind" value="payment"><input type="hidden" name="w" value="'+esc(w)+'"><input type="hidden" name="ref" value="'+esc(ref)+'"><input type="hidden" name="step" value="3ds"><button type="submit">Pay with a bank check (3D Secure)</button></form>':'')+form('cancel','Cancel and return')));
  }catch{res.status(500).send(page('Unavailable','<p>The test payment page is unavailable.</p>'));}
 });
 app.post('/api/commerce/test-pay',async(req:any,res:any)=>{
  try{
   const form=new URLSearchParams(Buffer.isBuffer(req.body)?req.body.toString('utf8'):'');
   const kind=form.get('kind'),w=String(form.get('w')||''),ref=String(form.get('ref')||''),action=form.get('action');
   const settings=await workspaceFor(service,w);if(!settings)return res.status(404).send('Not found');
   const env=await commerceEnv(service,w);const test=env.connectors.test!;
   if(action==='cancel')return res.redirect(303,'/api/commerce/return?r=cancel');
   let event:any;
   if(kind==='store'){if(settings.store_provider!=='test'||action!=='approve')return res.redirect(303,'/api/commerce/return?r=cancel');
    const status=await test.payStoreCheckout(ref);event={id:'evt_test_'+randomBytes(8).toString('hex'),type:'order.paid',data:{engage_order_id:status.engage_order_id,store_order_id:status.store_order_id,order_number:status.order_number,transaction_id:'test_store:'+status.store_order_id,amount_minor:status.total_minor,currency:'GBP'}};}
   else{if(settings.payment_mode!=='test_payment')return res.status(404).send('Not found');
    const status=await test.payments.getStatus(ref);if(status.status!=='open')return res.redirect(303,'/api/commerce/return?r='+(status.status==='paid'?'success':'failed'));
    const settled=await test.settle(ref,action==='approve'?'paid':'failed');
    event={id:'evt_test_'+randomBytes(8).toString('hex'),type:settled.status==='paid'?'payment.succeeded':'payment.failed',data:{engage_order_id:settled.engage_order_id,session_id:settled.session_id,transaction_id:settled.transaction_id,amount_minor:settled.amount_minor,currency:settled.currency,reason:'The test card was declined.'}};}
   // Delivered through the same signed webhook path as a real provider.
   const raw=JSON.stringify(event),headers=new Headers({'x-engage-test-signature':signStripeStyle(credential(env.settings,'test_webhook_secret'),raw,Math.floor(Date.now()/1000))});
   await handleWebhook(env,'test',raw,headers);
   res.redirect(303,'/api/commerce/return?r='+(event.type==='payment.failed'?'failed':'success'));
  }catch{res.status(500).send('The test payment could not be completed.');}
 });
}
