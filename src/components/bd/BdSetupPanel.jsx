import CallbackSettings from './CallbackSettings';
import {useEffect,useState} from 'react';
import {Loader2,Save} from 'lucide-react';
import {Link} from 'react-router-dom';
import {base44} from '@/api/base44Client';
import {Button} from '@/components/ui/button';
import {useToast} from '@/components/ui/use-toast';
import BdHandoffSettings from './BdHandoffSettings';
import ConversationWebPanel from './ConversationWebPanel';
import QualificationCriteria from './QualificationCriteria';
import QualificationQuestions from './QualificationQuestions';
import PaceSetting from './PaceSetting';
import NextStepMessages,{useNextStepMessages} from './NextStepMessages';
import {loadBackendCapabilities,workflowAvailable,readinessUnreachable,workspaceHas} from '@/lib/backendCapabilities';

export default function BdSetupPanel({workspace}){
 const {toast}=useToast();
 // Build six: next-step messages and the booking pace share one load (manageNextStepMessages list).
 const nextStep=useNextStepMessages(workspace.id);
 const [meta,setMeta]=useState(null),[version,setVersion]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');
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

 const persist=async(next,title='Booking choices saved')=>{
  setBusy(true);setError('');
  try{
   const {data}=await base44.functions.invoke('manageBdSetup',{workspaceId:workspace.id,action:'saveSettings',meta:next,version});
   setMeta(data.meta);setVersion(data.version);toast({title});return true;
  }catch(err){
   setError(err?.response?.data?.errors?.join(' ')||err?.response?.data?.error||'Could not save. Please try again.');return false;
  }finally{setBusy(false);}
 };

 // First look 08/12: four numbered cards in the order a business thinks about an enquiry. 1 How visitors book (Save
 // booking choices), 2 the appointment and callback form (its own draft and publish), 3 qualification criteria (its own
 // save), 4 team routing (each change saved from its dialog). Every card has one action row at its foot, primary last.
 // The Conversation Web has its own page; Enquiry setup only links to it.
 const loading=!meta&&!error&&<p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading enquiry settings…</p>;
 return <div className="ep-enquiry space-y-5">
  {/* Build six: how hard the assistant works towards a booking, beside the booking choices. Unnumbered, so the five
      numbered cards stay as they are. */}
  {nextStep.data&&<PaceSetting workspace={workspace} pace={nextStep.data.pace} call={nextStep.call} onSaved={pace=>nextStep.setData(current=>current&&{...current,pace})}/>}
  <form onSubmit={event=>{event.preventDefault();persist(meta);}} aria-label="Enquiry setup" className="ep-card md:p-6">
   <h2 className="ep-step-title"><span className="ep-step-no" aria-hidden="true">1</span>How visitors book</h2>
   {error&&<p role="alert" className="ep-error mt-3">{error}</p>}
   {meta?<fieldset disabled={busy}><BdHandoffSettings part="booking" workspace={workspace} meta={meta} onChange={setMeta}/></fieldset>:loading}
   <div className="ep-card-actions"><p className="ep-card-actions-note">Covers the service name. How appointment requests are handled saves as soon as you choose, and your booking link when you choose Save booking link.</p><Button type="submit" disabled={busy||!meta}><Save className="mr-1.5 h-4 w-4"/>{busy?'Saving…':'Save booking choices'}</Button></div>
  </form>
  <CallbackSettings workspace={workspace} step={2}/>
  <QualificationQuestions workspace={workspace} step={3}/>
  <QualificationCriteria workspace={workspace} step={4}/>
  <section className="ep-card md:p-6" aria-label="Team routing">
   {meta?<fieldset disabled={busy}><BdHandoffSettings part="routing" workspace={workspace} meta={meta} onChange={setMeta} onSaveTeam={team_handover=>persist({...meta,team_handover},'Team routing saved')}/></fieldset>:loading||<p className="text-sm text-muted-foreground">Team routing is shown once enquiry setup has loaded.</p>}
  </section>
  <NextStepMessages store={nextStep}/>
  <p className="ep-enq-aside">Guided journeys and example conversations are set up on the <Link to={{search:'?section=flows'}}>Conversation Web</Link> page.</p>
 </div>;
}

// The Conversation Web is never hidden silently: say why it is not shown and who can change it.
export function ConversationWebUnavailable({workspace,backend,page=false}){
 if(!(backend instanceof Set))return null;
 const tenant=workspaceHas(workspace,'conversation_web_v1');
 const reason=readinessUnreachable(backend)?'The server readiness check could not be reached, so the Conversation Web is not shown. Reload the page to try again.':!tenant?'The Conversation Web is not switched on for this account. Detent staff can switch it on under AI & voice.':!backend.has('conversation-web-v1')?'The Conversation Web is not enabled in this environment. Detent staff can allow it in the deployment settings.':'The Conversation Web is waiting for a database update (the transcript store). Detent staff need to apply the pending database migration.';
 return <section className="mt-8 rounded-lg border p-4" aria-label="Conversation Web">{!page&&<h2 className="text-xl font-semibold">Conversation Web</h2>}<p role="status" className="mt-2 text-sm text-muted-foreground">{reason}</p></section>;
}

// v0.13: the Conversation Web as its own page, so a business finds where it designs its flows and uploads its example
// conversations, without opening Enquiry setup. UI prototype 07/12/2026: the page is a list of conversations; the four
// setup steps (UploadAndGoPanel) open from a Quick action, or by themselves when there are no conversations yet.
export function ConversationFlowsPage({workspace}){
 const [backend,setBackend]=useState(null);
 useEffect(()=>{let current=true;loadBackendCapabilities().then(next=>{if(current)setBackend(next);});return()=>{current=false;};},[]);
 if(!(backend instanceof Set))return <p role="status" className="text-sm text-muted-foreground">Loading Conversation Web…</p>;
 return workflowAvailable('conversation_web',workspace,backend)?<ConversationWebPanel workspace={workspace} page/>:<ConversationWebUnavailable workspace={workspace} backend={backend} page/>;
}
