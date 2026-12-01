import CallbackSettings from './CallbackSettings';
import {useEffect,useState} from 'react';
import {Loader2,Save} from 'lucide-react';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {useToast} from '@/components/ui/use-toast';
import BdHandoffSettings from './BdHandoffSettings';
import ConversationWebPanel from './ConversationWebPanel';
import {loadBackendCapabilities,workflowAvailable} from '@/lib/backendCapabilities';

export default function BdSetupPanel({workspace}){
 const {toast}=useToast();
 const [meta,setMeta]=useState(null),[version,setVersion]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState(''),[backend,setBackend]=useState(null);
 useEffect(()=>{let current=true;loadBackendCapabilities().then(next=>{if(current)setBackend(next);});return()=>{current=false;};},[]);
 useEffect(()=>{
  let current=true;
  setMeta(null);setError('');
  base44.functions.invoke('manageBdSetup',{workspaceId:workspace.id,action:'getSettings'}).then(({data})=>{
   if(current){setMeta(data.meta);setVersion(data.version);}
  }).catch(err=>{
   if(current)setError(err?.response?.data?.error||'Enquiry setup could not be loaded. Refresh to retry.');
  });
  return()=>{current=false;};
 },[workspace.id]);

 const persist=async next=>{
  setBusy(true);setError('');
  try{
   const {data}=await base44.functions.invoke('manageBdSetup',{workspaceId:workspace.id,action:'saveSettings',meta:next,version});
   setMeta(data.meta);setVersion(data.version);toast({title:'Enquiry settings saved'});return true;
  }catch(err){
   setError(err?.response?.data?.errors?.join(' ')||err?.response?.data?.error||'Could not save. Please try again.');return false;
  }finally{setBusy(false);}
 };

 return <div className="space-y-6">
  <CallbackSettings workspace={workspace}/>
  <form onSubmit={event=>{event.preventDefault();persist(meta);}} aria-label="Enquiry setup" className="space-y-6 border-t border-border pt-6">
   <div className="flex flex-wrap items-start justify-between gap-4">
    <div><h2 className="text-xl font-semibold">Enquiry setup</h2><p className="mt-1 text-sm text-muted-foreground">Set who handles enquiries.</p></div>
    <Button type="submit" disabled={busy||!meta}><Save className="mr-1.5 h-4 w-4"/>{busy?'Saving…':'Save enquiry settings'}</Button>
   </div>
   {error&&<p role="alert" className="rounded-md border border-destructive p-3 text-sm text-destructive">{error}</p>}
   {meta?<fieldset disabled={busy}><BdHandoffSettings meta={meta} onChange={setMeta} onSaveTeam={team_handover=>persist({...meta,team_handover})}/></fieldset>:!error&&<p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading enquiry settings…</p>}
  </form>
  {workflowAvailable('conversation_web',workspace,backend)&&<ConversationWebPanel workspace={workspace}/>}
 </div>;
}
