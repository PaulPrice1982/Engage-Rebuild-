import {RegionalContext} from '@/lib/RegionalContext';
import TelemetryDashboard from '@/components/TelemetryDashboard';
import TenantPreferences from '@/components/TenantPreferences';
import VoiceConversationSettings from '@/components/VoiceConversationSettings';
import ConnectionsMarketplace from '@/components/ConnectionsMarketplace';
import HandoverEmailSettings from '@/components/handover/HandoverEmailSettings';
import CustomerDataSettings from '@/components/admin/CustomerDataSettings';
import CustomerLearningSettings from '@/components/admin/CustomerLearningSettings';
import SmallTalkStaffSettings from '@/components/admin/SmallTalkStaffSettings';
import StaffControlsPanel from '@/components/admin/StaffControlsPanel';
import LeadsInbox from '@/components/leads/LeadsInbox';
import AppointmentHandling from '@/components/calendar/AppointmentHandling';
import { useEffect, useState } from 'react';
import {useSearchParams} from 'react-router-dom';
import {useWorkspaceSidebar} from '@/lib/ConsoleNavigationContext';
import {currentWorkspaceSection,sectionEntitled,ENTITLED_SECTIONS} from '@/lib/workspaceNavigation';
import NotInPlan from '@/components/NotInPlan';
import AssistantSwitch,{DetentSwitchButton} from '@/components/AssistantSwitch';
import StatusPill from '@/components/StatusPill';
import CustomerActions from '@/components/admin/CustomerActions';
import WorkspaceUsers from '@/components/admin/WorkspaceUsers';
import TenantUsers from '@/components/portal/TenantUsers';
import TenantAISettings from '@/components/admin/TenantAISettings';
import CustomerCompany from '@/components/admin/CustomerCompany';
import CustomerTimeline from '@/components/admin/CustomerTimeline';
import StaffAuditLog from '@/components/admin/StaffAuditLog';
import CustomerExportPanel from '@/components/admin/CustomerExportPanel';
import SubjectRequestPanel from '@/components/admin/SubjectRequestPanel';
import CompliancePanel from '@/components/admin/CompliancePanel';
import KnowledgePanel from '@/components/knowledge/KnowledgePanel';
import AgentPlayground from '@/components/agent/AgentPlayground';
import AgentPanel from '@/components/agent/AgentPanel';
import EmbedPanel from '@/components/embed/EmbedPanel';
import ConversationsPanel from '@/components/conversations/ConversationsPanel';
import LearningPanel from '@/components/conversations/LearningPanel';
import AgentInstructionsPanel from '@/components/agent/AgentInstructionsPanel';
import BdSetupPanel,{ConversationFlowsPage} from '@/components/bd/BdSetupPanel';
import CalendarPanel from '@/components/calendar/CalendarPanel';
import BookingMoveSwitch from '@/components/calendar/BookingMoveSwitch';
import InstantRepliesPanel from '@/components/InstantRepliesPanel';
import DetentActionsPanel from '@/components/DetentActionsPanel';
import ProactiveMessagesPanel from '@/components/proactive/ProactiveMessagesPanel';
import ChargesPage from '@/components/billing/ChargesPage';
import PlanBillingPanel from '@/components/billing/PlanBillingPanel';
import LiveConversations from '@/components/handoff/LiveConversations';
import TeamCalendars from '@/components/handoff/TeamCalendars';
import ContentLibrary from '@/components/handoff/ContentLibrary';
import PipelineSection from '@/components/handoff/PipelineSection';
import ShopPaymentsSettings from '@/components/commerce/ShopPaymentsSettings';
import CommerceOrdersPanel from '@/components/commerce/CommerceOrdersPanel';
import {loadBackendCapabilities,readinessUnreachable} from '@/lib/backendCapabilities';
// v0.7 staff2: Support (customer and staff) and Customer care (staff)
import SupportPanel from '@/components/care/SupportPanel';
import CustomerCarePanel from '@/components/care/CustomerCarePanel';
// v0.7 seller: Your best seller (customer and staff)
import BestSellerPanel from '@/components/seller/BestSellerPanel';
// Listings catalogue (customer and staff)
import CatalogueManager from '@/components/catalogue/CatalogueManager';

// staff: someone managing a customer's workspace from Portal who is not its owner or an admin (Detent staff listed as
// a member, or a pilot share-link user). As in adminMode for booking actions: Move booking is hidden, as the server
// refuses it.
export default function WorkspaceConsole({ workspace, adminMode = false, staff = false, onWorkspaceChange = undefined }) {
  const [ws, setWs] = useState(workspace);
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
  useWorkspaceSidebar(ws,adminMode);
  const [searchParams]=useSearchParams();
  const section=currentWorkspaceSection(searchParams.get('section'),adminMode);

  useEffect(() => {
    setWs(workspace);
  }, [workspace]);

  // v0.7 day-one gating: a record returned by a save has no entitlements list; the customer cannot change their
  // features, so the list the portal loaded stays until the staff switches change.
  const update = (next) => {
    const same=JSON.stringify(next?.capabilities||[])===JSON.stringify(ws?.capabilities||[])&&JSON.stringify(next?.capabilities_off||[])===JSON.stringify(ws?.capabilities_off||[]);
    const merged=next&&!Array.isArray(next.entitlements)&&Array.isArray(ws?.entitlements)&&same?{...next,entitlements:ws.entitlements}:next;
    setWs(merged);
    onWorkspaceChange?.(merged);
  };
  const inPlan=sectionEntitled(ws,section);

  return (
    <RegionalContext.Provider value={ws}><div>
      {/* Customers see the workspace name and status in the portal header. Staff see the same header in the Command
          Centre, and their customer controls sit in this collapsible card, which customers never receive. */}
      {adminMode&&<section className="ep-staff-card" aria-label="Staff controls">
        <details className="ep-staff-controls">
          <summary><strong>Staff controls</strong><span>{ws.owner_email}{ws.website_url ? ` · ${ws.website_url}` : ''}</span></summary>
          <div className="ep-staff-body">
            <div className="flex flex-wrap items-center gap-3">
              <StatusPill status={ws.status} label={ws.customer_state==='deleted'?'Deleted':ws.customer_state==='suspended'?'Suspended':ws.status==='active'?(ws.assistant_on_website===false?'Switched off by customer':'Live'):'Switched off by Detent'} />
              <CustomerActions workspace={ws} onChange={update}/>
              {/* Spec v3.2 C1: the former Pause assistant is Detent's per-customer kill switch. */}
              <DetentSwitchButton workspace={ws} onChange={update}/>
            </div>
            <CustomerLearningSettings workspace={ws} onChange={update}/>
            <SmallTalkStaffSettings workspace={ws} onChange={update}/>
            {/* The customer's own choice of how appointment requests are handled: shown to Detent staff, read-only. */}
            <AppointmentHandling workspace={ws} readOnly/>
            {/* Build six: the customer's Move booking switch (Calendar, Moving bookings), read-only for staff. */}
            <BookingMoveSwitch workspace={ws} enabled={ws.booking_move_enabled!==false} changed={ws.booking_move_changed||null} readOnly/>
          </div>
        </details>
        {ws.onboarding?.status==='draft'&&<p className="ep-staff-notice">Onboarding is in progress. <a className="underline" href={'/admin/customers?onboarding='+ws.id}>Resume onboarding</a> to complete setup and review activation.</p>}
      </section>}
      {ws.customer_state&&ws.customer_state!=='active'&&<p role="status" className="mt-6 rounded-sm border p-4 text-sm">Customer {ws.customer_state}. Customer access and the embedded assistant are blocked. Super admins can review retained data here.</p>}
      <div className={adminMode?'mt-8':''} data-section={section}>
        {!inPlan&&<NotInPlan feature={ENTITLED_SECTIONS[section]} adminMode={adminMode}/>}

        {section==='dashboard'&&<div className="space-y-6"><AssistantSwitch workspace={ws} adminMode={adminMode} onChange={update} variant="dashboard"/><TelemetryDashboard workspace={ws} staff={adminMode}/></div>}
        {section==='dashboard'&&<div className="mt-8"><PipelineSection workspace={ws}/></div>}
        {section==='charges'&&<ChargesPage workspace={ws}/>}
        {section==='billing'&&adminMode&&<PlanBillingPanel workspace={ws}/>}
        {section==='preferences'&&<TenantPreferences workspace={ws} onWorkspaceChange={update} adminMode={adminMode}/>}
        {section==='preferences'&&<div className="mt-6"><VoiceConversationSettings workspace={ws}/></div>}
        {section==='connections'&&<HandoverEmailSettings key={ws.id} workspace={ws}/>}
        {section==='connections'&&<ConnectionsMarketplace workspace={ws}/>}
        {section==='actions'&&inPlan&&<DetentActionsPanel key={ws.id} workspace={ws} adminMode={adminMode}/>}
        {section==='data'&&adminMode&&<CustomerDataSettings workspace={ws} onChange={update}/>}
        {section==='data'&&adminMode&&<CustomerExportPanel workspace={ws}/>}
        {section==='data'&&adminMode&&<SubjectRequestPanel key={ws.id} workspace={ws}/>}
        {section==='company'&&adminMode&&<CustomerCompany workspace={ws}/>}
        {section==='timeline'&&adminMode&&<CustomerTimeline workspace={ws}/>}
        {section==='audit'&&adminMode&&<StaffAuditLog workspaceId={ws.id}/>}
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
        {section==='seller'&&<div><BestSellerPanel key={ws.id} workspace={ws} adminMode={adminMode}/></div>}
        {section==='catalogue'&&<div><CatalogueManager key={ws.id} workspace={ws}/></div>}
        {section==='flows'&&<div><ConversationFlowsPage workspace={ws}/></div>}
        {section==='proactive'&&inPlan&&<div><ProactiveMessagesPanel workspace={ws}/></div>}
        {section==='leads'&&<div><LeadsInbox workspace={ws} staff={adminMode||staff} onWorkspaceChange={update}/></div>}
        {section==='calendar'&&<div><CalendarPanel workspace={ws} staff={adminMode||staff} onWorkspaceChange={update}/></div>}
        {section==='live'&&inPlan&&<div><LiveConversations workspace={ws}/></div>}
        {section==='team'&&<div><TeamCalendars workspace={ws}/></div>}
        {section==='content'&&<div><ContentLibrary workspace={ws}/></div>}
        {section==='shop'&&inPlan&&<div><ShopPaymentsSettings workspace={ws}/></div>}
        {section==='orders'&&<div>{adminMode&&<CommerceOrdersPanel workspace={ws}/>}</div>}
        {section==='users'&&<div>{adminMode && <WorkspaceUsers workspace={ws} onWorkspaceChange={update}/>}</div>}
        {/* build5 users: the customer admins' own Users page; the server checks they are an admin of this workspace. */}
        {section==='people'&&!adminMode&&<div><TenantUsers key={ws.id} workspace={ws} onWorkspaceChange={update}/></div>}
        {section==='ai'&&<div>{adminMode&&<StaffControlsPanel workspace={ws} onChange={update}/>}{adminMode && <TenantAISettings workspace={ws} onWorkspaceChange={update}/>}{adminMode&&<div className="mt-8"><CompliancePanel workspace={ws}/></div>}</div>}
        {section==='preview'&&<div><AgentPlayground key={ws.id} workspace={ws}/></div>}
        {section==='embed'&&<div>
          <AssistantSwitch workspace={ws} adminMode={adminMode} onChange={update} variant="settings"/>
          <div className="mt-6"><EmbedPanel workspace={ws} /></div>
        </div>}
        {/* v0.7 staff2 START */}
        {section==='support'&&<div><SupportPanel workspace={ws} adminMode={adminMode}/></div>}
        {section==='care'&&adminMode&&<div><CustomerCarePanel workspace={ws}/></div>}
        {/* v0.7 staff2 END */}
        {section==='conversations'&&<div>
          <ConversationsPanel workspace={ws} staff={adminMode} />
        </div>}
      </div>
    </div></RegionalContext.Provider>
  );
}
