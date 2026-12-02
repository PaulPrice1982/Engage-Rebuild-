import {ExternalLink} from 'lucide-react';
import {base44} from '@/api/base44Client';

// v0.10: the business books through its own page. Opens it in a new tab (the conversation stays open here) and
// records the click as an outcome. Only the business's https link is used; nothing about the visitor is added to it.
export default function BookingLinkButton({link,workspaceKey,hostOrigin,session}){
 if(!link?.url)return null;
 const record=()=>{try{const current=session?.()||{};void base44.functions.invoke('recordBookingLinkClick',{key:workspaceKey,hostOrigin,conversationId:current.conversationId,sessionToken:current.sessionToken}).catch(()=>{});}catch{}};
 return <section className="border-t border-border px-4 py-3" aria-label="Book an appointment">
  <a href={link.url} target="_blank" rel="noopener noreferrer" onClick={record} className="flex w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90">
   {link.label||'Book your appointment'}<ExternalLink className="h-4 w-4" aria-hidden="true"/>
  </a>
  <p className="mt-1.5 text-center text-[11px] text-muted-foreground">Opens the booking page in a new tab. This chat stays open.</p>
 </section>;
}
