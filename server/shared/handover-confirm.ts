// v0.7 handover: the confirmation page for a handover email address (link in the confirmation email). The GET only
// shows a Confirm button; the POST confirms. Pages are plain HTML with every value escaped and no script.
import {entities} from '../runtime/store.ts';
import {confirmRecipient,escapeHtml} from './handover.ts';
const page=(title:string,body:string)=>'<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+escapeHtml(title)+'</title>'+
 '<style>body{font-family:Arial,sans-serif;max-width:560px;margin:48px auto;padding:0 16px;color:#1f2933;line-height:1.5}button{font-size:16px;padding:10px 18px;border-radius:6px;border:1px solid #1f2933;background:#1f2933;color:#fff;cursor:pointer}</style></head><body><h1>'+escapeHtml(title)+'</h1>'+body+'</body></html>';
const send=(res:any,status:number,html:string)=>{res.status(status).setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'");res.type('html').send(html);};
const tokenOf=(value:any)=>String(value??'').slice(0,200);
export function handoverConfirmPage(req:any,res:any){
 const token=tokenOf(req.query?.token);
 if(!/^[A-Za-z0-9_-]{1,80}\.[a-f0-9]{48}$/.test(token))return send(res,400,page('Link not valid','<p>This confirmation link is not valid. Ask your team to send a new one from the Command Centre.</p>'));
 send(res,200,page('Confirm handover email address','<p>Confirm that this address should receive conversation handovers from the website assistant. A handover includes the visitor’s contact details and the conversation.</p>'+
  '<form method="post" action="/api/handover-confirm"><input type="hidden" name="token" value="'+escapeHtml(token)+'"><button type="submit">Confirm this address</button></form>'));
}
export async function handoverConfirmPost(req:any,res:any){
 try{
  const result:any=await confirmRecipient({entities:entities()},tokenOf(req.body?.token));
  if(result.error)return send(res,400,page('Address not confirmed','<p>'+escapeHtml(result.error)+'</p>'));
  send(res,200,page('Address confirmed','<p>'+escapeHtml(result.email)+' will now receive conversation handovers for '+escapeHtml(result.business)+'.</p>'));
 }catch{send(res,500,page('Something went wrong','<p>The address could not be confirmed. Try the link again.</p>'));}
}
