import {useEffect,useState} from 'react';
import {base44} from '@/api/base44Client';
// v0.7 handover: from a conversation, a link to the handover saved from it (Leads opens the record).
const LABELS={queued:'being prepared',sending:'sending',sent:'emailed',retrying:'email failed, retrying',failed:'email failed',no_recipient:'not emailed',covered:'covered by a later request'};
export const handoverHref=(found,search='')=>{const params=new URLSearchParams(search);params.set('section','leads');params.set('lead',found.source+':'+found.id);return '?'+params.toString();};
export default function ConversationHandoverLink({workspace,conversationId}){
 const [found,setFound]=useState(null);
 useEffect(()=>{let live=true;setFound(null);if(!conversationId)return undefined;
  base44.functions.invoke('manageHandover',{workspaceId:workspace.id,action:'forConversation',conversationId}).then(r=>{if(live)setFound(r.data?.handover||null);}).catch(()=>{});
  return()=>{live=false;};},[workspace.id,conversationId]);
 if(!found)return null;
 return <a className="mt-1 inline-block text-xs font-medium underline underline-offset-4" href={handoverHref(found,typeof window!=='undefined'?window.location?.search||'':'')} data-handover-link={found.source+':'+found.id}>Open the handover in Leads ({LABELS[found.state]||'saved'})</a>;
}
