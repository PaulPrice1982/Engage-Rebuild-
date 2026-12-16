import {assignHandover} from '../../shared/team-handover.ts';
import {atomic} from '../../runtime/store.ts';
import {guidedHandoffEnabled,handoffConfig} from '../../shared/handoff.ts';
// Leads workspace and the visitor callback request: contact capture, evidence-backed answers,
// advisory qualification scoring and staff follow-up. No calendar event is created here.
import { createClientFromRequest } from '../../runtime/client.ts';
import { leadFilters, callbackFieldErrors, approvedOwners } from '../../shared/lead-workspace.ts';
import { requestUser } from '../../shared/pilot.ts';
import { authorizeWorkspace, findWorkspaceByKey } from '../../shared/access.ts';
import { widgetAccess, digestToken } from '../../shared/guardrails.ts';
import {HANDOFF_SCOPE_REQUIRED,hasApprovedHandoff} from '../../shared/approved-scope.ts';
import { activeConfig, knownAnswers, list, normaliseAnswer, recordAnswers, scoreLead, DEFAULT_CONFIRMATION } from '../../shared/bd.ts';
import { formSentLine } from '../../shared/form-evidence.ts';
import { deliverClosing } from '../../shared/closing-message.ts';

const STAGES = ['new', 'qualifying', 'qualified', 'follow_up', 'converted', 'closed'];
const CALLBACK_STATES = ['none', 'requested', 'pending', 'confirmed', 'cancelled', 'completed', 'no_show'];
const clean = (value, max) => String(value ?? '').trim().slice(0, max);
const emailKey = (value) => String(value || '').trim().toLowerCase();
const CALLBACK_PHONE = 'Add a phone number so the team can call you back.';
const windows = (value) => (Array.isArray(value) ? value : []).map((item) => clean(item, 120)).filter(Boolean).slice(0, 4);

async function log(service, { workspace, leadId, actor, action, detail = '' }) {
  await service.entities.LeadActivity.create({
    workspace_id: workspace.id, owner_email: workspace.owner_email, lead_id: String(leadId), actor: clean(actor, 200),
    action: clean(action, 80), detail: clean(detail, 400), at: new Date().toISOString(),
  });
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const body = await req.json().catch(() => ({}));
    const service = base44.asServiceRole;

    if (body.action === 'submit') {
      const ws = await findWorkspaceByKey(base44, body.key);
      if (!ws || ws.status !== 'active' || !await widgetAccess(base44, ws, req, body.hostOrigin, body._pilotSession)) return Response.json({ error: 'Assistant unavailable.' }, { status: 403 });
      const conversation = await service.entities.Conversation.get(String(body.conversationId || '')).catch(() => null);
      if (!conversation || conversation.workspace_id !== ws.id || conversation.session_digest !== await digestToken(String(body.sessionToken || '')) ||
        (conversation.access_version || '') !== (ws.access_version || '') || !Number.isFinite(Date.parse(conversation.expires_at)) || Date.parse(conversation.expires_at) <= Date.now())
        return Response.json({ error: 'Start a conversation before sending your details.' }, { status: 403 });
      if (!await hasApprovedHandoff(service,ws,conversation)) return Response.json({error:HANDOFF_SCOPE_REQUIRED},{status:403});
      if (body.source === 'bd' && body.confirmed !== true) return Response.json({ error: 'Review and confirm the callback details before sending.' }, { status: 400 });
      if (body.consent !== true) return Response.json({ error: 'Agree to share your details with this business.' }, { status: 400 });
      const config = guidedHandoffEnabled()?await handoffConfig(service,ws,conversation):await activeConfig(service, ws.id, conversation.bd_version || 0);
      // QA D14: the request is recorded in the shop's own time zone (its published calendar settings, else UK time), not
      // the visitor's browser, so the team email shows the shop's times.
      // Loaded on use, so this handler's import list is unchanged.
      const modules = await Promise.all([import('../../shared/callback-config.ts'), import('../../shared/callback-schema.ts')]).catch(() => null);
      const published = modules ? await modules[0].callbackSnapshot(ws.id).catch(() => null) : null;
      const { typedAnswers, appointmentTypes, TYPE_KEY } = modules ? modules[1] : ({} as any);
      const name = clean(body.name, 100), email = emailKey(body.email), phone = clean(body.phone, 60), timezone = clean(published?.timezone || ws.display_timezone || 'Europe/London', 60);
      // The enquiry form also carries the business's own callback questions (for example a wedding date) and the
      // appointment type, checked against the published calendar settings. Only sent by the enquiry-only form.
      let formAnswers = null, formLabels = {};
      if (published && ((body.answers && typeof body.answers === 'object') || body.appointmentType)) {
        // The wedding date the enquiry form asks a bridal business when its own questions ask no date: optional, a real date.
        const ownDate = (published.fields || []).some((f) => f.key === 'wedding_date' || f.type === 'date');
        const extraFields = ownDate ? [] : [{ key: 'wedding_date', label: 'Wedding date', type: 'date', required: false, max_length: 10 }];
        const typed = typedAnswers({ ...published, fields: [...(published.fields || []), ...extraFields] }, body.answers || {});
        if (Object.keys(typed.errors).length) return Response.json({ error: 'Check the highlighted details.', fields: typed.errors }, { status: 400 });
        const types = appointmentTypes(published), chosenType = types.find((t) => t.label.toLowerCase() === String(body.appointmentType || '').trim().toLowerCase());
        if (body.appointmentType && !chosenType) return Response.json({ error: 'Choose an appointment type from the list.', fields: { [TYPE_KEY]: 'Choose an appointment type from the list.' } }, { status: 400 });
        formAnswers = { ...typed.values, ...(chosenType ? { [TYPE_KEY]: chosenType.label } : {}) };
        formLabels = { ...Object.fromEntries([...(published.fields || []), ...extraFields].map((f) => [f.key, clean(f.label, 120)])), ...(chosenType ? { [TYPE_KEY]: 'Appointment type' } : {}) };
      }

      const details = clean(body.details, 2000), company = clean(body.company, 120);
      // Answers the callback form collected on the visitor's behalf, limited to form-collected questions.
      const extraEntries = [];
      if (config && body.extra && typeof body.extra === 'object') {
        for (const [key, raw] of Object.entries(body.extra).slice(0, 12)) {
          const question = config.questions.find((item) => item.key === key && item.enabled !== false && item.collect_in_form === true);
          const value = question ? normaliseAnswer(question, raw) : '';
          if (value) extraEntries.push({ key: question.key, raw: clean(raw, 2000), value });
        }
      }
      // v0.7 handover review H4: a phone number is optional when an email address is given (some visitors will not share one).
      if(guidedHandoffEnabled()&&(!name||!email))return Response.json({error:'Name and email are required. A phone number is optional.'},{status:400});
      // RC2.1 (review H2): the visitor's own choice in the request form, an appointment or a callback, decides the request
      // type, so the handover, its subject and Leads follow it. A callback needs a number to call.
      const choice = ['appointment', 'callback'].includes(body.requestType) ? body.requestType : '';
      if (choice === 'callback' && !phone) return Response.json({ error: CALLBACK_PHONE, fields: { phone: CALLBACK_PHONE } }, { status: 400 });
      const fieldErrors=callbackFieldErrors(config,{name,email,phone,timezone,company},body.extra,normaliseAnswer,{phoneOptionalWithEmail:true});
      if(Object.keys(fieldErrors).length)return Response.json({error:'Check the highlighted details.',fields:fieldErrors},{status:400});
      const known = (await knownAnswers(service, ws.id, conversation.id)).map;
      const answers = { ...known, name, email, timezone, ...(phone ? { phone } : {}), ...Object.fromEntries(extraEntries.map((entry) => [entry.key, entry.value])) };
      const { score, reasons } = config ? scoreLead(config, answers) : { score: 0, reasons: [] };
      const qualified=conversation.bd_lead_qualified===true||conversation.bd_handoff==='accepted'||conversation.bd_booking_requested===true;
      const appointmentRequest=choice?choice==='appointment':guidedHandoffEnabled()&&conversation.guided_request_type==='appointment';
      const confirmation=appointmentRequest?'Your appointment request has been saved. The team will confirm a time.':DEFAULT_CONFIRMATION;
      const requestType = body.requestType === 'enquiry' ? 'enquiry' : choice === 'callback' ? 'callback' : 'booking';
      // An unverified address must never attach somebody else's lead or transcript.
      // Repeat submits may only update this authenticated visitor conversation.
      // v0.7 booking reliability (M5): one lead per conversation. Two submits at once (a double tap, or a voice submit
      // racing the typed form) are serialised here and the second updates the first one's lead, so the team gets one
      // lead and one handover email (the handover job is keyed by the lead).
      const saved = await atomic('lead-submit:' + conversation.id, async () => {
      const current = await service.entities.Conversation.get(conversation.id).catch(() => conversation);
      const existing = current.lead_id ? await service.entities.LeadRequest.get(current.lead_id).catch(() => null) : null;
      if (existing && (existing.workspace_id !== ws.id || existing.conversation_id !== conversation.id)) return { denied: true };
      const fields = {
        conversation_id: conversation.id,
        conversation_ids: [...new Set([...(existing?.conversation_ids || []), existing?.conversation_id, conversation.id].filter(Boolean))],
        source: body.source === 'bd' ? 'bd' : 'enquiry',
        request_type: requestType, appointment_request: appointmentRequest, name, email, email_normalized: email, phone, company, timezone,
        details: details || existing?.details || '', need: known.need || existing?.need || '',
        product: known.product || known.intended_use || existing?.product || '', timeframe: known.timeframe || existing?.timeframe || '',
        preferred_time: clean(body.preferredTime, 150), preferred_windows: windows(body.preferredWindows),
        service_label: clean(config?.meta?.service_label || 'specialist callback', 80),
        owner_host: clean(existing?.owner_host ?? config?.meta?.host_email ?? '', 200),
        owner_host_name: clean(existing?.owner_host_name ?? config?.meta?.host_name ?? '', 120),
        stage: existing?.stage || (qualified ? 'qualified' : Object.keys(answers).length ? 'qualifying' : 'new'),
        callback_state: existing?.callback_state || 'requested', qualification_score: score, qualification_reasons: reasons,
        next_action: existing?.next_action || (appointmentRequest?'Confirm an appointment time with the visitor':'Confirm a callback time with the visitor'), consent_at: new Date().toISOString(),
        confirmed_at: body.confirmed === true ? new Date().toISOString() : '', marketing_opt_in: body.marketingOptIn === true,
        delivery_status: appointmentRequest?'Appointment request saved. The team must confirm a time.':'Callback request saved in the customer workspace. No calendar appointment was created.',
        status: 'new', last_activity_at: new Date().toISOString(),
        ...(formAnswers ? { answers: formAnswers, answer_labels: formLabels } : {}),
      };
      let lead = existing
        ? await service.entities.LeadRequest.update(existing.id, fields)
        : await service.entities.LeadRequest.create({ workspace_id: ws.id, owner_email: ws.owner_email, ...fields });
      lead=await assignHandover(service,ws.id,'LeadRequest',lead,config?.meta?.team_handover,body.extra||{},atomic);
      if (existing) await log(service, { workspace: ws, leadId: lead.id, actor: email, action: 'Request revised', detail: 'Same authenticated visitor conversation' });
      await log(service, { workspace: ws, leadId: lead.id, actor: email || phone, action: existing ? 'Callback request updated' : 'Callback request received', detail: 'Visitor shared contact details and agreed to follow-up' });
      if (body.marketingOptIn === true) await log(service, { workspace: ws, leadId: lead.id, actor: email, action: 'Marketing opt-in recorded', detail: 'Separate choice, unticked by default' });
      const formEvidence = await service.entities.Message.create({
        workspace_id: ws.id, owner_email: ws.owner_email, conversation_id: conversation.id, role: 'visitor',
        content: formSentLine(appointmentRequest ? 'appointment request' : 'callback request', { preferredTime: fields.preferred_time }),
        sources: [], grounded: false,
      });
      if (config) {
        await recordAnswers(service, {
          workspace: ws, config, conversationId: conversation.id, leadId: lead.id, messageId: formEvidence.id,
          entries: [
            { key: 'name', raw: name, confirmed: true }, { key: 'email', raw: email, confirmed: true },
            ...(phone ? [{ key: 'phone', raw: phone, confirmed: true }] : []), ...(timezone ? [{ key: 'timezone', raw: timezone, confirmed: true }] : []),
            ...extraEntries.map((entry) => ({ key: entry.key, raw: entry.raw, confirmed: true })),
          ],
        });
      }
      if (extraEntries.length) await log(service, { workspace: ws, leadId: lead.id, actor: email || phone, action: 'Callback form answers recorded', detail: extraEntries.map((entry) => entry.key).join(', ') });
      await service.entities.LeadAnswer.updateMany({ workspace_id: ws.id, conversation_id: conversation.id }, { $set: { lead_id: lead.id } });
      await service.entities.Conversation.update(conversation.id, { bd_state: 'requested', lead_id: lead.id, ...(choice ? { guided_request_type: choice } : {}) });
      return { lead, fields };
      });
      if (saved.denied) return Response.json({ error: 'Request unavailable.' }, { status: 403 });
      const { lead, fields } = saved;
      // LEAD-01/02/05: route stored on the lead, confirmed next step for the visitor, expert summary in the background.
      const handoff = await routeLeadHandoff(service, ws, conversation, lead, answers);
      // 6.1.1: the business's optional closing message, once, after a saved request. A booking still to be confirmed
      // (closingLater, from the booking review) or a spoken form (converseWithAgent) closes after its own confirmation.
      const closing = body.closingLater === true ? null : await deliverClosing(service, { workspace: ws, conversation, config, kind: 'lead', id: lead.id, channel: 'text' });
      return Response.json({
        id: lead.id, stage: fields.stage, score, reasons,
        message: confirmation,
        ...(handoff ? { nextStep: handoff.route.visitorStep, route: handoff.outcome.route } : {}),
        ...(closing ? { closing } : {}),
      });
    }

    const user = await requestUser(base44, req);
    if (!user) return Response.json({ error: 'Sign in.' }, { status: 401 });
    const auth = await authorizeWorkspace(base44, user, body.workspaceId);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });
    const workspace = auth.workspace;

    if (body.action === 'list') {
      let query;
      try { query={workspace_id:workspace.id,...leadFilters(body,STAGES,CALLBACK_STATES)}; }
      catch(error){return Response.json({error:error.message},{status:400});}
      const rows = list(await service.entities.LeadRequest.filter(query, '-created_date', 200));
      const counts = { identified: rows.length, qualified: rows.filter((row) => row.stage === 'qualified').length, requested: rows.filter((row) => row.callback_state === 'requested').length, confirmed: rows.filter((row) => row.callback_state === 'confirmed').length };
      return Response.json({ items: rows, counts, limited:rows.length===200, approvedOwners:approvedOwners(workspace) });
    }

    const lead = body.leadId ? await service.entities.LeadRequest.get(String(body.leadId)).catch(() => null) : null;

    if (body.action === 'detail') {
      if (!lead || lead.workspace_id !== workspace.id) return Response.json({ error: 'Lead not found.' }, { status: 404 });
      const answers = list(await service.entities.LeadAnswer.filter({ workspace_id: workspace.id, lead_id: lead.id, superseded: { $ne: true } }, '-answered_at', 100));
      const conversationIds=[...new Set([lead.conversation_id,...(lead.conversation_ids||[])].filter(Boolean))].slice(-20);
      const messages=[];
      // 09/12/2026: says why a lead has no transcript (deleted on the Conversations page, or past the history window).
      let transcriptDeleted=false,transcriptExpired=false;
      for(const id of conversationIds) {
        const conversation=await service.entities.Conversation.get(id).catch(()=>null);
        if(conversation?.workspace_id!==workspace.id)continue;
        if(conversation.anonymised===true){if(conversation.deleted_by_business_at)transcriptDeleted=true;else transcriptExpired=true;}
        messages.push(...list(await service.entities.Message.filter({workspace_id:workspace.id,conversation_id:id},'created_date',200)));
      }
      // Older answers may reference messages beyond the transcript page; fetch only authorized evidence.
      const missing=[...new Set(answers.flatMap(answer=>answer.evidence_message_ids||[]))].filter(id=>!messages.some(message=>message.id===id)).slice(0,100);
      for(const id of missing){
        const message=await service.entities.Message.get(id).catch(()=>null);
        if(message?.workspace_id===workspace.id&&conversationIds.includes(message.conversation_id))messages.push(message);
      }
      messages.sort((a,b)=>String(a.created_date||'').localeCompare(String(b.created_date||'')));

      const activity = list(await service.entities.LeadActivity.filter({ workspace_id: workspace.id, lead_id: lead.id }, '-at', 100));
      const evidence = answers.map((answer) => ({
        id:answer.id, questionVersion:answer.question_version, evidence:(answer.evidence_message_ids||[]).map(id=>messages.find(message=>message.id===id)).filter(Boolean).map(message=>({id:message.id,content:message.content})), key: answer.question_key, value: answer.value, raw: answer.raw_value, source: answer.source,
        confidence: answer.confidence, confirmed: answer.confirmed === true, at: answer.answered_at,
        quotes: (answer.evidence_message_ids || []).map((id) => messages.find((message) => message.id === id)?.content).filter(Boolean),
      }));
      // The lead's booking (made when the team confirmed a time), so the lead can show it and offer Move booking.
      const held = lead.appointment_id ? await service.entities.CallbackRequest.get(String(lead.appointment_id)).catch(() => null) : null;
      const booking = held && held.workspace_id === workspace.id ? { id: held.id, start: held.start || '', end: held.end || '', timezone: held.move_zone || held.config?.timezone || held.timezone || '', status: held.status || '', reservation: held.reservation_state || '', provider: held.provider || '', kind: held.appointment_kind || 'callback', name: held.name || lead.name || '', movedFrom: held.moved_at ? held.previous_start || '' : '' } : null;
      return Response.json({ lead, answers: evidence, messages, activity, booking, approvedOwners:approvedOwners(workspace), transcriptDeleted, transcriptExpired });
    }

    if (!lead || lead.workspace_id !== workspace.id) return Response.json({ error: 'Lead not found.' }, { status: 404 });

    if (body.action === 'update') {
      const changes = {};
      const notes = [];
      if (STAGES.includes(body.stage)) { changes.stage = body.stage; notes.push('Stage set to ' + body.stage.replace('_', ' ')); }
      if (CALLBACK_STATES.includes(body.callbackState)) { changes.callback_state = body.callbackState; notes.push('Callback set to ' + body.callbackState.replace('_', ' ')); }
      if (typeof body.ownerHost === 'string') {
        if(body.ownerHost.trim()&&!approvedOwners(workspace).includes(body.ownerHost.trim().toLowerCase()))return Response.json({error:'Choose an approved member of this customer workspace as the callback owner.'},{status:400});
        changes.owner_host = clean(body.ownerHost, 200).toLowerCase(); changes.owner_host_name = clean(body.ownerHostName, 120); notes.push('Callback owner set to ' + (clean(body.ownerHostName, 120) || clean(body.ownerHost, 200) || 'nobody')); }
      if (typeof body.nextAction === 'string') { changes.next_action = clean(body.nextAction, 200); notes.push('Next action updated'); }
      // 09/12 audit: a follow-up status on its own (the Conversations screen sends only that) is handled further down;
      // it used to be refused here, so that select never saved.
      if (!Object.keys(changes).length && body.status === undefined) return Response.json({ error: 'Choose a valid stage, callback state, owner or next action.' }, { status: 400 });
      if (changes.callback_state === 'confirmed') return Response.json({ error: 'A calendar appointment can only be confirmed by a successful provider booking.' }, { status: 400 });
      // 09/12 audit: a booked lead's callback state follows its booking. Changing it here left the booking, and the slot,
      // in place, so the change is refused with the place to make it.
      if (changes.callback_state && lead.appointment_id) return Response.json({ error: 'This lead has a booking. Use Move booking on this lead to change its time, or cancel it in Calendar.' }, { status: 409 });
      if (Object.keys(changes).length) {
        await service.entities.LeadRequest.update(lead.id, { ...changes, last_activity_at: new Date().toISOString(), updated_by: user.email });
        await log(service, { workspace, leadId: lead.id, actor: user.email, action: 'Lead updated', detail: notes.join('; ') });
        return Response.json({ ok: true, lead: await service.entities.LeadRequest.get(lead.id) });
      }
    }

    if (body.action === 'note') {
      const note = clean(body.note, 600);
      if (!note) return Response.json({ error: 'Write a note first.' }, { status: 400 });
      await log(service, { workspace, leadId: lead.id, actor: user.email, action: 'Note added', detail: note });
      await service.entities.LeadRequest.update(lead.id, { last_activity_at: new Date().toISOString(), updated_by: user.email });
      return Response.json({ ok: true });
    }

    if (body.action === 'answer') {
      const sourceConversation=lead.conversation_id?await service.entities.Conversation.get(lead.conversation_id).catch(()=>null):null;
      const config = await activeConfig(service, workspace.id, sourceConversation?.bd_version || 0);
      const question = config?.questions.find((item) => item.key === body.questionKey);
      if (!config || !question) return Response.json({ error: 'That question is not in the published bank.' }, { status: 400 });
      const value = normaliseAnswer(question, body.value);
      if (!value) return Response.json({ error: 'That value does not match the question type.' }, { status: 400 });
      await service.entities.LeadAnswer.updateMany({workspace_id:workspace.id,lead_id:lead.id,question_key:question.key,superseded:{$ne:true}},{$set:{superseded:true}});
      const entry = await service.entities.LeadAnswer.create({
        workspace_id: workspace.id, owner_email: workspace.owner_email, lead_id: lead.id, conversation_id: lead.conversation_id || '',
        question_key: question.key, question_version: config.version, answer_type: question.answer_type || 'text',
        raw_value: clean(body.value, 2000), value, evidence_message_ids: [], source: 'staff', confidence: 1, confirmed: true,
        answered_at: new Date().toISOString(), updated_by: user.email,
      });
      await log(service, { workspace, leadId: lead.id, actor: user.email, action: 'Answer recorded by staff', detail: (question.label || question.key) });
      return Response.json({ ok: true, answer: entry });
    }

    if (body.action !== 'update' || !['new', 'contacted', 'closed'].includes(body.status)) return Response.json({ error: 'Choose a valid follow-up status.' }, { status: 400 });
    await service.entities.LeadRequest.update(lead.id, { status: body.status, updated_by: user.email, last_activity_at: new Date().toISOString() });
    await log(service, { workspace, leadId: lead.id, actor: user.email, action: 'Follow-up status set to ' + body.status });
    return Response.json({ ok: true });
  } catch (error) {
    return Response.json({ error: 'The request could not be saved. Please try again.' }, { status: 500 });
  }
}
// Loaded on use so the lead path keeps its existing imports. Any failure leaves the saved lead untouched.
async function routeLeadHandoff(service, workspace, conversation, lead, answers) {
  try {
    const [{ qualifyHandoff, sendHandoffSummary }, { sendEmail }] = await Promise.all([import('../../shared/handoff-summary.ts'), import('../../runtime/integrations.ts')]);
    const prepared = await qualifyHandoff(service, { workspace, conversation, kind: 'LeadRequest', row: lead, answers });
    if (prepared) void sendHandoffSummary(service, { workspace, conversation, kind: 'LeadRequest', row: prepared.row, outcome: prepared.outcome, send: sendEmail }).catch(() => {});
    return prepared;
  } catch { return null; }
}
