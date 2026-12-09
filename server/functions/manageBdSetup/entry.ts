import {defaultQuestionCollection} from '../../shared/question-collection.ts';
import {teamHandover} from '../../shared/team-handover.ts';
import {guidedHandoffEnabled,handoffQualification,nextAnswerFirstQuestion,nextHandoffQuestion} from '../../shared/handoff.ts';
import {handoffOffer,handoffRequestType} from '../../shared/request-type.mjs';
import {readAssistantBehaviour,materialiseAssistantBehaviour} from '../../shared/assistant-behaviour.mjs';
// Customer BD setup: draft and published question versions, prompts, publish and rollback.
import { createClientFromRequest } from '../../runtime/client.ts';
import { requestUser } from '../../shared/pilot.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import {
  activeConfig, explicitHumanRequest, ANSWER_TYPES, TARGET_FIELDS, ensureDraft, list, rowFor, validateBank, extractTurn, formulateFollowUp, normaliseAnswer, scoreLead, journeyFlags, bdQuestionPayload,
} from '../../shared/bd.ts';
import { generateEvidence } from '../../shared/ai.ts';
import { calendarReadiness } from '../../shared/calendar.ts';
import {liveWebFields} from '../../shared/conversation-web-authoring.ts';
import {schedulePrewarm} from '../../shared/speech-prewarm.ts';

import {bookingLinkUrl,bookingLinkLabel} from '../../shared/booking-method.ts';
// Settings a business edits on the Enquiry setup page (saveSettings). Anything else is kept from the live record.
const SETTINGS_KEYS=['team_handover','service_label','booking_mode','booking_mode_requested','booking_link_url','booking_link_label'];
const clean = (value, max) => String(value ?? '').trim().slice(0, max);

// calendarReady is derived from the connected and tested host calendars, never taken from the client:
// a version only goes live in calendar mode when appointments can really be made.
function metaFields(source = {}, calendarReady = false) {
  return {
    team_handover:teamHandover(source.team_handover),
    host_name: clean(source.host_name, 120),
    host_email: clean(source.host_email, 200),
    service_label: clean(source.service_label || 'specialist callback', 80),
    call_minutes: Math.min(Math.max(Number(source.call_minutes) || 20, 10), 180),
    // v0.10: the business chooses how visitors book. Calendar mode needs a live calendar; link mode needs an https link.
    booking_mode: source.booking_mode === 'calendar' && calendarReady === true ? 'calendar' : source.booking_mode === 'booking_link' && bookingLinkUrl(source.booking_link_url) ? 'booking_link' : 'callback_request',
    booking_mode_requested: ['calendar','callback_request','booking_link'].includes(source.booking_mode_requested||source.booking_mode) ? (source.booking_mode_requested||source.booking_mode) : 'callback_request',
    booking_link_url: bookingLinkUrl(source.booking_link_url),
    booking_link_label: bookingLinkLabel(source.booking_link_label),
    calendar_ready: calendarReady === true,
  };
}

function enquiryRecord(record) {
  const {id,version,status,published_at,published_by,rolled_back_from,warnings}=record;
  return {...metaFields(record,record.calendar_ready===true),id,version,status,published_at,published_by,rolled_back_from,warnings};
}

const signature = (questions) => JSON.stringify((questions || [])
  .map((question) => [question.key, question.wording, question.answer_type, (question.choices || []).join(','), question.required_mode,
    (question.ask_when || []).join(','), question.target_field, question.priority, question.order, question.enabled !== false,
    question.collect_in_form === true, question.supporting_answer||'',question.candidate,question.sector,question.topic,question.ask_when_text,question.guidance_text,question.answer_hint,question.source_keys,question.qualification_percent,question.score_points, (question.score_values || []).join(',')])
  .sort((a, b) => String(a[0]).localeCompare(String(b[0]))));

function sanitiseQuestions(workspace, input, email) {
  const rows = Array.isArray(input) ? input.slice(0, 400) : [];
  return rows
    .filter((question) => question && typeof question === 'object')
    .map((question, index) => ({ ...rowFor(workspace, { ...question, order: Number(question.order) || index + 1 }, 0, 'draft', email) }));
}

async function payloadFor(service, workspace, email) {
  const { meta, questions, published } = await ensureDraft(service, workspace, email);
  const calendar = await calendarReadiness(service, workspace.id);
  const publishedQuestions = published
    ? list(await service.entities.BDQuestion.filter({ workspace_id: workspace.id, config_version: published.version }, 'order', 500))
    : [];
  const history = list(await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id, status: { $in: ['published', 'retired'] } }, '-version', 50));
  return {
    draft: { meta:enquiryRecord(meta), questions },
    published: published ? { meta:enquiryRecord(published), questions: publishedQuestions } : null,
    draftChanged: !published || signature(questions) !== signature(publishedQuestions) || JSON.stringify(metaFields(meta)) !== JSON.stringify(metaFields(published)),
    history:history.map(enquiryRecord),
    validation: validateBank(questions, meta),
    calendar: { live: calendar.live === true, reason: calendar.reason || '' },
    targetFields: TARGET_FIELDS,
    answerTypes: ANSWER_TYPES,
  };
}

// Screen audit 09/12: booking choices, service name and team routing are saved only by Save booking choices, which
// publishes at once without touching the question draft. Publishing or rolling back questions keeps the live values.
async function liveSettings(service, workspaceId) {
  const live = await activeConfig(service, workspaceId);
  return live?.meta ? Object.fromEntries(SETTINGS_KEYS.filter((key) => key in live.meta).map((key) => [key, live.meta[key]])) : {};
}

async function activate(service, workspace, email, { questions, meta, sourceVersion = 0, calendarReady = false, syncDraft = true }) {
  // Capture existing assistant behaviour before replacing an old published enquiry version.
  await materialiseAssistantBehaviour(service,workspace);
  const versions = list(await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id }, '-version', 200));
  const version = versions.reduce((max, item) => Math.max(max, Number(item.version) || 0), 0) + 1;
  const validation = validateBank(questions, meta);
  // CH10: republishing or rolling back questions keeps the live Conversation Web; only its own publish changes it.
  const liveWeb = await liveWebFields(service, workspace.id);
  await service.entities.BDQuestion.updateMany({ workspace_id: workspace.id, status: 'published' }, { $set: { status: 'retired' } });
  await service.entities.BDConfigVersion.updateMany({ workspace_id: workspace.id, status: 'published' }, { $set: { status: 'retired' } });
  await service.entities.BDQuestion.bulkCreate(questions.map((question) => rowFor(workspace, question, version, 'published', email)));
  await service.entities.BDConfigVersion.create({
    workspace_id: workspace.id, owner_email: workspace.owner_email, version, status: 'published',
    ...metaFields(meta, calendarReady), published_at: new Date().toISOString(), published_by: email, rolled_back_from: sourceVersion || 0,
    warnings: validation.warnings, ...liveWeb,
  });
  // Recommendation 1: refresh pre-recorded approved wording in the background once this publication commits.
  schedulePrewarm(service, workspace);
  if(!syncDraft)return {version,warnings:validation.warnings};
  // The working draft continues from what is now live.
  await service.entities.BDQuestion.deleteMany({ workspace_id: workspace.id, config_version: 0, status: 'draft' });
  await service.entities.BDQuestion.bulkCreate(questions.map((question) => rowFor(workspace, question, 0, 'draft', email)));
  const drafts = list(await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id, status: 'draft' }, '-created_date', 5));
  const fields = { ...metaFields(meta, calendarReady), warnings: [] };
  if (drafts[0]) await service.entities.BDConfigVersion.update(drafts[0].id, fields);
  else await service.entities.BDConfigVersion.create({ workspace_id: workspace.id, owner_email: workspace.owner_email, version: 0, status: 'draft', ...fields });
  return { version, warnings: validation.warnings };
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44, req);
    if (!user) return Response.json({ error: 'Sign in to manage BD setup.' }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const service = base44.asServiceRole;
    const auth = await authorizeWorkspace(base44, user, body.workspaceId);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });
    const workspace = auth.workspace;

    if(body.action==='getSettings'||body.action==='saveSettings'){
      const live=await activeConfig(service,workspace.id);
      const calendar=await calendarReadiness(service,workspace.id);
      const draft=live?null:list(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:'draft'},'-created_date',1))[0];
      const source=live?.meta||draft||{};
      if(body.action==='getSettings')return Response.json({meta:enquiryRecord(source),version:live?.version||0});
      if(Number(body.version)!==(live?.version||0))return Response.json({error:'Enquiry setup changed in another window. Reload it before saving.'},{status:409});
      const input=body.meta||{};
      // v0.13 fix: "How visitors book" is edited here too. Before, only the team and service name were kept, so the
      // chosen method, link and button wording were rebuilt from the old record and never saved. metaFields still
      // validates them: an https link only, and calendar mode only while the calendar is live (the choice itself is
      // kept as booking_mode_requested, so it takes effect once the calendar is connected).
      const editable:any=Object.fromEntries(SETTINGS_KEYS.filter(key=>key in input).map(key=>[key,input[key]]));
      if('booking_mode' in editable&&!('booking_mode_requested' in editable))editable.booking_mode_requested=editable.booking_mode;
      const meta=metaFields({...source,...editable},calendar.live);
      if(meta.booking_mode_requested==='booking_link'&&String(input.booking_link_url??'').trim()&&!meta.booking_link_url)
        return Response.json({error:'Check your enquiry settings.',errors:['Use the full secure booking page address, starting https://']},{status:400});
      const questions=live?.questions||(draft?list(await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:0,status:'draft'},'order',500)):defaultQuestionCollection(workspace.sector||workspace.business_sector));
      const validation=validateBank(questions,meta);
      if(validation.errors.length)return Response.json({error:'Check your enquiry settings.',errors:validation.errors},{status:400});
      const result=await activate(service,workspace,user.email,{questions,meta,calendarReady:calendar.live,syncDraft:false});
      return Response.json({meta:enquiryRecord({...meta,version:result.version}),version:result.version,saved:true});
    }

    if (body.action === 'simulate') {
      // Only authenticated admins may test. No entity writes, notifications or provider actions.
      const questions = sanitiseQuestions(workspace, body.questions, user.email);
      const meta = metaFields(body.meta || {}, false);
      const validation = validateBank(questions, meta);
      if (validation.errors.length) return Response.json({ error: 'Resolve the draft errors first.', errors: validation.errors }, { status: 400 });
      const behaviour=await readAssistantBehaviour(service,workspace);
      const config = { version: 0, meta, questions, behaviour };
      const known = {};
      for (const [key, raw] of Object.entries(body.known || {}).slice(0, 60)) {
        const question = questions.find(item => item.key === key);
        const value = question ? normaliseAnswer(question, raw) : null;
        if (value) known[key] = value;
      }
      const message = clean(body.message, 1200);
      if (message.length < 2) return Response.json({ error: 'Enter a visitor message.' }, { status: 400 });
      const answerFirst=guidedHandoffEnabled();
      const history = Array.isArray(body.history) ? body.history.slice(answerFirst?-60:-8).map(item => ({ role: item.role === 'agent' ? 'agent' : 'visitor', content: clean(item.content, 600) })) : [];
      const askedKeys=Array.isArray(body.askedKeys)?body.askedKeys.filter(key=>typeof key==='string'&&questions.some(q=>q.key===key)).slice(0,60):[];
      const proposal=explicitHumanRequest(message)?{intent:'booking_request',answers:[],nextQuestionKey:'',discussionUseful:false}:await extractTurn(service,workspace,config,known,message,history,generateEvidence,answerFirst);
      const captured = [];
      for (const entry of proposal.answers) {
        const question = questions.find(item => item.key === entry.key && item.enabled && !item.collect_in_form);
        const value = question ? normaliseAnswer(question, entry.value) : null;
        if (value && Number(entry.confidence) >= 0.6) { known[entry.key] = value; captured.push(entry.key); }
      }
      const flags = journeyFlags({ bd_handoff: clean(body.handoff, 20), bd_booking_requested: body.bookingRequested === true }, known, proposal.intent);
      const requested=flags.bookingRequested||flags.handoff==='accepted';
      const qualified=handoffQualification(config,proposal.discussionUseful,requested);
      let question=answerFirst
        ? requested||proposal.intent==='off_topic'?null:nextAnswerFirstQuestion(config,known,{suggestedKey:proposal.nextQuestionKey,qualified,discussionUseful:proposal.discussionUseful,handoff:flags.handoff,askedKeys})
        : nextHandoffQuestion(config,known,{suggestedKey:proposal.nextQuestionKey,qualified,declined:flags.handoff==='declined',requesting:requested});
      if(answerFirst&&question?.key==='handoff_interest'){
        flags.handoff='offered';
        question={...question,wording:handoffOffer(handoffRequestType(config,{},message),undefined,behaviour.offer)};
      }else if(question){
        const wording=await formulateFollowUp(service,workspace,question,known,[...history,{role:'visitor',content:message}],'',generateEvidence,answerFirst);
        question=wording?{...question,wording}:null;
      }
      const requesting = (flags.bookingRequested || flags.handoff === 'accepted') && !question;
      const reply = requesting ? 'Simulation: the callback details and review form would open here. No request has been saved.'
        : question?.wording || 'Simulation: continue answering from approved knowledge.';
      return Response.json({ simulation: true, reply, question: bdQuestionPayload(question), known, captured, handoff: flags.handoff,
        bookingRequested: flags.bookingRequested, requesting, askedKeys:question?[...new Set([...askedKeys,question.key])]:askedKeys, score: scoreLead(config, known, { relevance: false }),
        notice: 'Draft simulation only. No leads, appointments or notifications are created. Product answers and live availability are not tested here.' });
    }

    if (body.action === 'get') return Response.json(await payloadFor(service, workspace, user.email));

    if (body.action === 'saveDraft') {
      await ensureDraft(service, workspace, user.email);
      const questions = Array.isArray(body.questions)
        ? sanitiseQuestions(workspace, body.questions, user.email)
        : list(await service.entities.BDQuestion.filter({workspace_id:workspace.id,config_version:0,status:'draft'},'order',500));
      const current = list(await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id, status: 'draft' }, '-created_date', 5));
      // Merge over the stored draft so wording the client did not resend is never wiped.
      const readiness = await calendarReadiness(service, workspace.id);
      const fields = metaFields({ ...(current[0] || {}), ...(body.meta || {}) }, readiness.live);
      await service.entities.BDQuestion.deleteMany({ workspace_id: workspace.id, config_version: 0, status: 'draft' });
      if (questions.length) await service.entities.BDQuestion.bulkCreate(questions);
      if (current[0]) await service.entities.BDConfigVersion.update(current[0].id, fields);
      else await service.entities.BDConfigVersion.create({ workspace_id: workspace.id, owner_email: workspace.owner_email, version: 0, status: 'draft', ...fields });
      return Response.json({ ...(await payloadFor(service, workspace, user.email)), saved: true });
    }

    if (body.action === 'seedBank') {
      const questions = sanitiseQuestions(workspace, defaultQuestionCollection(workspace.sector||workspace.business_sector), user.email);
      await service.entities.BDQuestion.deleteMany({ workspace_id: workspace.id, config_version: 0, status: 'draft' });
      await service.entities.BDQuestion.bulkCreate(questions);
      return Response.json({ ...(await payloadFor(service, workspace, user.email)), saved: true });
    }

    if (body.action === 'publish') {
      // A workspace that has never opened BD setup still publishes the starter bank rather than an empty version.
      await ensureDraft(service, workspace, user.email);
      const questions = list(await service.entities.BDQuestion.filter({ workspace_id: workspace.id, config_version: 0, status: 'draft' }, 'order', 500));
      const current = list(await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id, status: 'draft' }, '-created_date', 5))[0] || {};
      const readiness = await calendarReadiness(service, workspace.id);
      const meta = metaFields({ ...current, ...(body.meta || {}), ...(await liveSettings(service, workspace.id)) }, readiness.live);
      const validation = validateBank(questions, meta);
      if (validation.errors.length) return Response.json({ error: 'Resolve these before publishing.', errors: validation.errors, warnings: validation.warnings }, { status: 400 });
      if (!questions.length) return Response.json({ error: 'There are no questions to publish yet.', errors: ['Add or restore at least one question.'] }, { status: 400 });
      const result = await activate(service, workspace, user.email, { questions, meta, calendarReady: readiness.live });
      return Response.json({ ...(await payloadFor(service, workspace, user.email)), publicationSucceeded: true, version: result.version, warnings: result.warnings });
    }

    if (body.action === 'rollback') {
      const target = Number(body.version);
      const stored = list(await service.entities.BDConfigVersion.filter({ workspace_id: workspace.id, version: target }, '-created_date', 5))[0];
      const meta = stored ? { ...stored, ...(await liveSettings(service, workspace.id)) } : null;
      const questions = meta ? list(await service.entities.BDQuestion.filter({ workspace_id: workspace.id, config_version: target }, 'order', 500)) : [];
      if (!meta || !questions.length) return Response.json({ error: 'That version can no longer be restored.' }, { status: 404 });
      const validation = validateBank(questions, meta);
      if (validation.errors.length) return Response.json({ error: 'This version no longer passes publication checks.', errors: validation.errors }, { status: 400 });
      const readiness = await calendarReadiness(service, workspace.id);
      const result = await activate(service, workspace, user.email, { questions, meta, sourceVersion: target, calendarReady: readiness.live });
      return Response.json({ ...(await payloadFor(service, workspace, user.email)), publicationSucceeded: true, version: result.version, warnings: result.warnings });
    }

    return Response.json({ error: 'Unsupported request.' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: 'BD setup could not be saved.', detail: String(error?.message || error) }, { status: 500 });
  }
}
