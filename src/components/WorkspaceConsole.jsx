import {RegionalContext} from '@/lib/RegionalContext';
import TelemetryDashboard from '@/components/TelemetryDashboard';
import TenantPreferences from '@/components/TenantPreferences';
import ConnectionsMarketplace from '@/components/ConnectionsMarketplace';
import CustomerDataSettings from '@/components/admin/CustomerDataSettings';
import CustomerLearningSettings from '@/components/admin/CustomerLearningSettings';
import SmallTalkStaffSettings from '@/components/admin/SmallTalkStaffSettings';
import StaffControlsPanel from '@/components/admin/StaffControlsPanel';
import LeadsInbox from '@/components/leads/LeadsInbox';
import { useEffect, useState } from 'react';
import {useSearchParams} from 'react-router-dom';
import {useWorkspaceSidebar} from '@/lib/ConsoleNavigationContext';
import {currentWorkspaceSection} from '@/lib/workspaceNavigation';
import { Button } from '@/components/ui/button';
import { consoleEntities } from '@/api/base44Client';
import { useToast } from '@/components/ui/use-toast';
import StatusPill from '@/components/StatusPill';
import CustomerActions from '@/components/admin/CustomerActions';
import WorkspaceUsers from '@/components/admin/WorkspaceUsers';
import TenantAISettings from '@/components/admin/TenantAISettings';
import KnowledgePanel from '@/components/knowledge/KnowledgePanel';
import AgentPlayground from '@/components/agent/AgentPlayground';
import AgentPanel from '@/components/agent/AgentPanel';
import EmbedPanel from '@/components/embed/EmbedPanel';
import ConversationsPanel from '@/components/conversations/ConversationsPanel';
import LearningPanel from '@/components/conversations/LearningPanel';
import AgentInstructionsPanel from '@/components/agent/AgentInstructionsPanel';
import BdSetupPanel,{ConversationFlowsPage} from '@/components/bd/BdSetupPanel';
import CalendarPanel from '@/components/calendar/CalendarPanel';
import InstantRepliesPanel from '@/components/InstantRepliesPanel';
import LiveConversations from '@/components/handoff/LiveConversations';
import TeamCalendars from '@/components/handoff/TeamCalendars';
import ContentLibrary from '@/components/handoff/ContentLibrary';
import PipelineSection from '@/components/handoff/PipelineSection';
import {loadBackendCapabilities,readinessUnreachable} from '@/lib/backendCapabilities';

export default function WorkspaceConsole({ workspace, adminMode = false, onWorkspaceChange = undefined }) {
  const { toast } = useToast();
  const [ws, setWs] = useState(workspace);
  const [saving, setSaving] = useState(false);
  // Knowledge: Suggested improvements opens as a side panel from the Knowledge toolbar.
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  // Spec v3.1 MIG-01: Suggested behaviour updates are retired. The old panel appears only when the running backend
  // confirms the feature is still on (the 'off' rollback stage, or a backend from before v3.1); hidden until known.
  const [behaviourUpdates, setBehaviourUpdates] = useState(false);
  useEffect(() => {
    let live = true;
    loadBackendCapabilities().then((set) => { if (live) setBehaviourUpdates(!readinessUnreachable(set) && !set.has('behaviour-updates-retired-v1')); }).catch(() => {});
    return () => { live = false; };
  }, []);
  useWorkspaceSidebar(workspace,adminMode);
  const [searchParams]=useSearchParams();
  const section=currentWorkspaceSection(searchParams.get('section'),adminMode);

  useEffect(() => {
    setWs(workspace);
  }, [workspace]);

  const update = (next) => {
    setWs(next);
    onWorkspaceChange?.(next);
  };

  const toggleStatus = async () => {
    setSaving(true);
    try {
      const status = ws.status === 'active' ? 'paused' : 'active';
      await consoleEntities.Workspace.update(ws.id, { status });
      update({ ...ws, status });
      toast({ title: status === 'active' ? 'Assistant is live again' : 'Assistant paused' });
    } catch (error) {
      toast({
        title: 'Could not change the status',
        description: error?.response?.data?.error || error?.message || 'Please try again.',
        variant: 'destructive',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <RegionalContext.Provider value={ws}><div>
      {/* Customers see the workspace name and status in the portal header. Staff see the same header in the Command
          Centre, and their customer controls sit in this collapsible card, which customers never receive. */}
      {adminMode&&<section className="ep-staff-card" aria-label="Staff controls">
        <details className="ep-staff-controls">
          <summary><strong>Staff controls</strong><span>{ws.owner_email}{ws.website_url ? ` · ${ws.website_url}` : ''}</span></summary>
          <div className="ep-staff-body">
            <div className="flex flex-wrap items-center gap-3">
              <StatusPill status={ws.status} label={ws.customer_state==='deleted'?'Deleted':ws.customer_state==='suspended'?'Suspended':ws.status==='active'?'Live':'Assistant paused'} />
              <CustomerActions workspace={ws} onChange={update}/>
              <Button variant="outline" size="sm" onClick={toggleStatus} disabled={saving||ws.onboarding?.status==='draft'||(ws.customer_state&&ws.customer_state!=='active')}>
                {ws.status === 'active' ? 'Pause assistant' : 'Activate assistant'}
              </Button>
            </div>
            <CustomerLearningSettings workspace={ws} onChange={update}/>
            <SmallTalkStaffSettings workspace={ws} onChange={update}/>
          </div>
        </details>
        {ws.onboarding?.status==='draft'&&<p className="ep-staff-notice">Onboarding is in progress. <a className="underline" href={'/admin/customers?onboarding='+ws.id}>Resume onboarding</a> to complete setup and review activation.</p>}
      </section>}
      {ws.customer_state&&ws.customer_state!=='active'&&<p role="status" className="mt-6 rounded-sm border p-4 text-sm">Customer {ws.customer_state}. Customer access and the embedded assistant are blocked. Super admins can review retained data here.</p>}
      <div className={adminMode?'mt-8':''} data-section={section}>

        {section==='dashboard'&&<TelemetryDashboard workspace={ws}/>}
        {section==='dashboard'&&<div className="mt-8"><PipelineSection workspace={ws}/></div>}
        {section==='preferences'&&<TenantPreferences workspace={ws} onWorkspaceChange={update} adminMode={adminMode}/>}
        {section==='connections'&&<ConnectionsMarketplace workspace={ws}/>}
        {section==='data'&&adminMode&&<CustomerDataSettings workspace={ws} onChange={update}/>}
        {section==='knowledge'&&<div className={'ep-screen'+(suggestionsOpen&&behaviourUpdates?' ep-has-panel':'')}>
          <div><KnowledgePanel key={ws.id} workspace={ws} onWorkspaceChange={update} suggestionsOpen={suggestionsOpen} onSuggestions={behaviourUpdates?()=>setSuggestionsOpen(open=>!open):undefined} /></div>
          {behaviourUpdates&&<div hidden={!suggestionsOpen}><LearningPanel key={ws.id+':'+ws.sector_learning_opt_in} workspace={ws} asPanel onClose={()=>setSuggestionsOpen(false)} /></div>}
        </div>}
        {section==='agent'&&<div>
          <AgentPanel workspace={ws} onWorkspaceChange={update} />
          <AgentInstructionsPanel workspace={ws} onWorkspaceChange={update} />
        </div>}
        {section==='instant'&&<div><InstantRepliesPanel workspace={ws}/></div>}
        {section==='bd'&&<div><BdSetupPanel workspace={ws}/></div>}
        {section==='flows'&&<div><ConversationFlowsPage workspace={ws}/></div>}
        {section==='leads'&&<div><LeadsInbox workspace={ws}/></div>}
        {section==='calendar'&&<div><CalendarPanel workspace={ws}/></div>}
        {section==='live'&&<div><LiveConversations workspace={ws}/></div>}
        {section==='team'&&<div><TeamCalendars workspace={ws}/></div>}
        {section==='content'&&<div><ContentLibrary workspace={ws}/></div>}
        {section==='users'&&<div>{adminMode && <WorkspaceUsers workspace={ws} onWorkspaceChange={update}/>}</div>}
        {section==='ai'&&<div>{adminMode&&<StaffControlsPanel workspace={ws} onChange={update}/>}{adminMode && <TenantAISettings workspace={ws} onWorkspaceChange={update}/>}</div>}
        {section==='preview'&&<div><AgentPlayground key={ws.id} workspace={ws}/></div>}
        {section==='embed'&&<div>
          <EmbedPanel workspace={ws} />
        </div>}
        {section==='conversations'&&<div>
          <ConversationsPanel workspace={ws} />
        </div>}
      </div>
    </div></RegionalContext.Provider>
  );
}
