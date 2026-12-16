// Instant replies page: the common questions the assistant answers straight away, what it currently says, and the
// business's decision on each (confirm, use its own reply, or never answer instantly). See
// server/shared/instant-replies.ts for how the chat path honours these decisions.
//
// v0.7: 'add' saves a reply the business writes itself (live at once); 'import' queues a CSV of questions and answers as
// a background job whose preview 'import_status' reads and 'import_save' applies (shared/instant-reply-import.ts).
//
// 6.1.1: 'edit' changes every field Add sets: the question, the answer and the other ways visitors ask it. A changed
// question is the same reply under new wording (setInstantReply renameFrom): its status, history and other wordings are
// kept, nothing is left under the old wording, and wording that belongs to another reply is refused (renameConflict).
// After every change the kept answers stored under wordings the reply no longer has are removed and its recordings are
// refreshed (refreshReplySpeech), so neither typed chat nor voice can give the old reply for the old wording.
//
// Read-only use of the pre-answer list (answer-warm.ts); the kept answers (answer-cache.ts) are read, and removed only
// for wordings an edited reply has given up. Only the calling workspace's data is read or changed. Nothing about
// questions or answers is logged.
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { collectWarmQuestions, warmEnabled, warmOrigin } from '../../shared/answer-warm.ts';
import { answerCacheOptions, listAnswers, normaliseQuestion, questionDigest, readEvidence, track } from '../../shared/answer-cache.ts';
import { approvedWorkspaceSources, workspaceKnowledgeChunks } from '../../shared/knowledge-review.ts';
import { instantReplies, instantReplyFor, setInstantReply, unsupportedFigures, withInstantRepliesLock, renameConflict, ownerWritten, sameWording, INSTANT_REPLY_LIMITS } from '../../shared/instant-replies.ts';
import { clearWarmCandidates } from '../../shared/instant-match.ts';
import { scheduleAnswerWarm, schedulePrewarm } from '../../shared/speech-prewarm.ts';
import { enqueueJob, enqueueUpload, publicJob } from '../../shared/jobs.ts';
import { listProposals, lastAnalysis, acceptQuickReplies, supplyAnswer, changeProposal, claimCheck, openQuickReplyProposal, acceptWrittenReply } from '../../shared/proposals.ts';
import { replyProblem, ownWordingNote, evidenceMessage, applyImport, IMPORT_LIMITS } from '../../shared/instant-reply-import.ts';
import { recordStaffAudit } from '../../shared/staff-audit.ts';
import { closingProblem, cleanClosing, CLOSING_LIMITS, CLOSING_EXAMPLE } from '../../shared/closing-message.ts';

const ANSWER_PREVIEW = 2000;
const LIVE_HELP = 'Instant replies are prepared once your assistant is live on your website. Add your website address under Add to website first.';

async function approvedText(service, workspace) {
  const sources = await approvedWorkspaceSources(service, workspace.id);
  const chunks = await workspaceKnowledgeChunks(service, workspace.id, sources);
  return chunks.map((chunk) => String(chunk?.content || '')).join('\n');
}

// The kept text-channel answer for each question, matched on the hashed normalised question and the current
// evidence fingerprint, so an answer kept before a knowledge change is never shown as current.
async function keptAnswers(service, workspace) {
  const store = answerCacheOptions().answerCache;
  if (!store) return new Map();
  const [entries, evidence] = await Promise.all([listAnswers(store, workspace.id), readEvidence(service, workspace.id)]);
  const byQuestion = new Map();
  for (const entry of entries) {
    if (entry.channel !== 'text' || entry.evidence !== evidence.fingerprint) continue;
    const current = byQuestion.get(entry.question);
    if (!current || Date.parse(entry.stored_at) > Date.parse(current.stored_at)) byQuestion.set(entry.question, entry);
  }
  return byQuestion;
}

async function listItems(service, workspace) {
  const [questions, kept, text] = await Promise.all([collectWarmQuestions(service, workspace), keptAnswers(service, workspace), approvedText(service, workspace)]);
  const decisions = instantReplies(workspace);
  const byKey = new Map(decisions.map((row) => [normaliseQuestion(row.question), row]));
  // 6.1.1: a pre-answer question that is the old wording of a reply whose question was changed on Edit is that same
  // reply, so it is not listed a second time.
  const renamed = new Set(decisions.flatMap((row) => (row.previous_questions || []).map((q) => normaliseQuestion(q))));
  const seen = new Set();
  const items = [];
  // Questions the business has decided on stay listed even if they leave the pre-answer list, so they can be restored.
  for (const question of [...questions, ...decisions.map((row) => row.question)]) {
    const key = normaliseQuestion(question);
    if (!key || seen.has(key) || (renamed.has(key) && !byKey.has(key))) continue;
    seen.add(key);
    const decision = byKey.get(key);
    const entry = kept.get(questionDigest(workspace.id, key));
    // 6.1.1: only a reply the assistant drafted (marked as reviewed) is held back when a figure in it leaves approved
    // knowledge; a reply the business wrote is used as written, so it is never flagged.
    const unsupported = decision && decision.status !== 'removed' && !ownerWritten(decision) ? unsupportedFigures(decision.answer, text) : [];
    items.push({
      question,
      status: decision?.status || 'automatic',
      kept_answer: entry ? String(entry.answer || '').slice(0, ANSWER_PREVIEW) : '',
      kept: !!entry,
      business_answer: decision?.status === 'edited' ? decision.answer : '',
      source: decision?.source || '',
      aliases: decision?.aliases || [],
      confirmed_answer: decision?.status === 'confirmed' ? decision.answer : '',
      needs_check: unsupported,
      updated_at: decision?.updated_at || '',
      updated_by: decision?.updated_by || '',
    });
  }
  return items;
}

const canWarm = (workspace) => warmEnabled() && !!workspace?.embed_key && !!warmOrigin(workspace);

// Other wordings as the page sends them (a list, or one per line): spaces tidied, the question itself and repeats
// left out, at most 10. Shared by Add and Edit.
const cleanAliases = (value, question) => [...new Set((Array.isArray(value) ? value : String(value || '').split(/\r?\n/)).map((a) => String(a || '').replace(/\s+/g, ' ').trim().slice(0, INSTANT_REPLY_LIMITS.question)).filter((a) => normaliseQuestion(a) && normaliseQuestion(a) !== normaliseQuestion(question)))].slice(0, 10);

// 6.1.1: after an instant reply changes, nothing recorded for its old wording is used again.
//  - Kept answers (answer-cache.ts) are stored by question wording. Those under a wording the reply has given up (its
//    old question, or another wording taken out) are removed, so the old reply is never served or pre-recorded for it.
//  - The workspace's recordings are refreshed in the background (speech-prewarm.ts schedulePrewarm, without clearing
//    the other kept answers): the new answer is recorded, and audio for wording no longer approved, including the old
//    answer and any spoken kept answer for the old wording, is deleted.
// Matching itself needs no refresh: every turn reads the replies from the workspace, which the configuration cache
// re-reads as soon as the workspace is saved (runtime/config-cache.ts), in typed chat and in a voice call.
async function forgetWordings(workspaceId, wordings) {
  const store = answerCacheOptions().answerCache;
  const digests = new Set(wordings.map((text) => normaliseQuestion(text)).filter(Boolean).map((key) => questionDigest(workspaceId, key)));
  if (!store || !digests.size) return 0;
  let removed = 0;
  for (const name of await store.list(workspaceId).catch(() => [])) {
    const bytes = await store.read(workspaceId, name).catch(() => null);
    let entry = null;
    try { entry = bytes ? JSON.parse(bytes.toString('utf8')) : null; } catch { entry = null; }
    if (entry && digests.has(String(entry.question))) { await store.remove(workspaceId, name).catch(() => {}); removed++; }
  }
  return removed;
}
function refreshReplySpeech(service, workspace, droppedWordings = []) {
  // v0.91: the warm-up candidates held for matching visitor wording to kept answers are read again on the next turn.
  // clearWarmCandidates has no per-workspace form, so this process's list is cleared for every workspace; each is read
  // again once (instant-match.ts is left unchanged here, as another branch is changing it).
  try { clearWarmCandidates(); } catch { /* nothing held */ }
  if (droppedWordings.length) track(forgetWordings(workspace.id, droppedWordings).catch(() => { console.error('Kept answers for an old instant reply wording could not be removed.'); }));
  // A stand-in speech module (tests) may not provide schedulePrewarm.
  if (typeof schedulePrewarm === 'function') {
    try { schedulePrewarm(service, workspace, { invalidate: false }); } catch { console.error('Speech prewarm could not be scheduled after an instant reply change.'); }
  }
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44, req);
    if (!user) return Response.json({ error: 'Sign in to manage instant replies.' }, { status: 401 });
    const body = await req.json().catch(() => ({}));
    const auth = await authorizeWorkspace(base44, user, body.workspaceId);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });
    const service = base44.asServiceRole;
    const workspace = auth.workspace;
    const now = new Date().toISOString();

    // 6.1.1: the optional closing message (server/shared/closing-message.ts), said once after a visitor completes a
    // request form, booking or callback when the Conversation Web step has no closing message of its own. Blank turns
    // it off. Stored on this workspace only.
    if (body.action === 'closing_get' || body.action === 'closing_save') {
      const view = (row) => ({ closing: { text: cleanClosing(row?.closing_message?.text), updated_at: String(row?.closing_message?.updated_at || ''), updated_by: String(row?.closing_message?.updated_by || '') }, limit: CLOSING_LIMITS.text, example: CLOSING_EXAMPLE });
      if (body.action === 'closing_get') return Response.json(view(workspace));
      const problem = closingProblem(body.text);
      if (problem) return Response.json({ error: problem }, { status: 400 });
      const closing_message = { text: cleanClosing(body.text), updated_at: now, updated_by: String(user.email || '') };
      await service.entities.Workspace.update(workspace.id, { closing_message });
      if (user.role === 'admin') await recordStaffAudit(service, { workspaceId: workspace.id, actor: String(user.email || ''), action: 'closing_message_save', after: { length: closing_message.text.length }, reason: 'Closing message saved for the customer' }).catch(() => {});
      return Response.json({ ok: true, message: closing_message.text ? 'Saved. Visitors see this after they complete a form, booking or callback.' : 'Closing message switched off.', ...view({ closing_message }) });
    }

    if (body.action === 'list') {
      return Response.json({ items: await listItems(service, workspace), live: canWarm(workspace), message: canWarm(workspace) ? '' : LIVE_HELP });
    }

    // Spec v3.1 QQ-01 to QQ-05: Suggested quick replies from the shared conversation analysis.
    if (body.action === 'generate') {
      const { job, duplicate } = await enqueueJob({ workspace, user, type: 'conversation_analysis', requestId: String(body.requestId || '').slice(0, 80) });
      return Response.json({ job, duplicate, message: duplicate ? 'An analysis is already running.' : 'Analysing your conversations. You can keep working; suggestions appear here when it finishes.' });
    }
    if (body.action === 'proposals') {
      const [list, last] = await Promise.all([
        listProposals(service, workspace, { type: 'quick_reply', q: body.q, status: body.status, sort: body.sort, page: body.page, pageSize: body.pageSize }),
        lastAnalysis(service, workspace.id),
      ]);
      return Response.json({ ...list, job: publicJob(last.active), lastRun: last.finished ? { finished_at: last.finished.finished_at, result: last.finished.result || null } : null });
    }
    if (body.action === 'accept') {
      const result = await acceptQuickReplies(service, workspace, { ids: body.ids, revisions: body.revisions || {}, actor: String(user.email || ''), idempotencyKey: body.idempotencyKey });
      return Response.json({ ok: true, ...result });
    }
    if (body.action === 'supply') {
      const result = await supplyAnswer(service, workspace, { id: body.id, answer: body.answer, expectedRevision: body.expectedRevision, actor: String(user.email || '') });
      return result.error ? Response.json(result, { status: result.status }) : Response.json(result);
    }
    if (['proposal_edit', 'dismiss', 'restore_proposal', 'snooze_proposal', 'unsnooze_proposal'].includes(body.action)) {
      const action = ({ proposal_edit: 'edit', dismiss: 'dismiss', restore_proposal: 'restore', snooze_proposal: 'snooze', unsnooze_proposal: 'unsnooze' } as const)[body.action as 'dismiss'];
      const result = await changeProposal(service, workspace, { id: body.id, action, expectedRevision: body.expectedRevision, actor: String(user.email || ''), answer: body.answer, aliases: body.aliases, title: body.title, days: Number(body.days) || undefined });
      return result.error ? Response.json(result, { status: result.status }) : Response.json(result);
    }

    // v0.7: the business writes a reply itself. Checked and saved at once, so the next visitor who asks gets it, on text
    // and voice. Detent staff adding one for a customer is recorded in the staff audit log.
    if (body.action === 'add') {
      const question = String(body.question || '').replace(/\s+/g, ' ').trim();
      const answer = String(body.answer || '').trim();
      const problem = replyProblem(question, answer);
      if (problem) return Response.json({ error: problem }, { status: 400 });
      const aliases = cleanAliases(body.aliases, question);
      // 6.1.1 (product owner, 16/12/2026): the business's own wording counts as approved, as for Conversation Web. A price,
      // figure or claim that is not in approved knowledge no longer stops the save; the message says so, to check it.
      const check = claimCheck(answer, await approvedText(service, workspace));
      const note = check.ok ? '' : ownWordingNote(check);
      // Checked and written under the instant-replies lock against the list as it is now (withInstantRepliesLock).
      const added = await withInstantRepliesLock(service, workspace, async (latest) => {
        const current = instantReplies(latest);
        const existing = current.find((row) => normaliseQuestion(row.question) === normaliseQuestion(question));
        if (existing && existing.status !== 'removed' && body.replace !== true) return { refused: Response.json({ error: 'You already have an instant reply for this question. Edit that reply instead.', existing: existing.question }, { status: 409 }) };
        if (!existing && current.length >= INSTANT_REPLY_LIMITS.entries) return { refused: Response.json({ error: 'You can have up to ' + INSTANT_REPLY_LIMITS.entries + ' instant replies. Disable or remove some first.' }, { status: 400 }) };
        // 2026.12.16 gaps: saved from a suggestion's Create instant reply, the suggestion is accepted in the same locked
        // write, so it does not stay open in Suggested quick replies.
        const proposal = body.proposalId ? await openQuickReplyProposal(service, workspace, String(body.proposalId)) : null;
        // v0.91 (release audit of v0.90): a suggestion's drafted answer saved unchanged is the assistant's draft, not the
        // business's own wording. It is stored as a reviewed draft (confirmed, source 'suggestion', with the
        // suggestion's knowledge and the current evidence fingerprint) and must be backed by approved knowledge, as in
        // 6.1. An answer the business supplied itself (answer_origin 'business', Supply answer) or changed here is its
        // own wording and is used as written.
        const drafted = !!proposal && proposal.answer_origin !== 'business' && sameWording(answer, proposal.proposed_answer);
        if (drafted && !check.ok) return { refused: Response.json({ error: evidenceMessage(check), unsupported: [...check.figures, ...check.claims] }, { status: 400 }) };
        const draftedFields = drafted ? { status: 'confirmed', source: 'suggestion', evidence: (proposal.knowledge_refs || []).slice(0, 5).map((r) => ({ source_id: r.source_id, quote: String(r.quote || '').slice(0, 300) })), fingerprint: (await readEvidence(service, workspace.id)).fingerprint } : { status: 'edited', source: 'manual' };
        const instant_replies = setInstantReply(latest, question, { ...draftedFields, answer, aliases, actor: String(user.email || ''), now, ...(proposal ? { proposal_id: proposal.id } : {}) });
        await service.entities.Workspace.update(workspace.id, { instant_replies, instant_reply_version: (Number(latest.instant_reply_version) || 0) + 1 });
        if (proposal) await acceptWrittenReply(service, proposal, { question, answer, actor: String(user.email || '') });
        return { instant_replies, latest, drafted };
      });
      if (added.refused) return added.refused;
      const { instant_replies } = added;
      if (user.role === 'admin') await recordStaffAudit(service, { workspaceId: workspace.id, actor: String(user.email || ''), action: 'instant_reply_add', after: { question }, reason: 'Instant reply added for the customer' }).catch(() => {});
      refreshReplySpeech(service, workspace);
      return Response.json({ ok: true, message: 'Your instant reply is live. Visitors who ask this now get your reply straight away.' + (note && !added.drafted ? ' ' + note : ''), ...(note && !added.drafted ? { unsupported: [...check.figures, ...check.claims] } : {}), items: await listItems(service, { ...added.latest, instant_replies }) });
    }

    // v0.7: a CSV of questions and answers. The file is checked here for type and size only, then read in a background
    // job, which stores a preview; nothing is saved until 'import_save'.
    if (body.action === 'import') {
      const name = String(body.fileName || '').slice(0, 120);
      if (!/\.csv$/i.test(name)) return Response.json({ error: 'Choose a CSV file (.csv) with a Question column and an Answer column.' }, { status: 400 });
      const encoded = String(body.contentBase64 || '');
      const bytes = Buffer.from(encoded, 'base64');
      if (!bytes.length) return Response.json({ error: 'The file is empty.' }, { status: 400 });
      if (bytes.length > IMPORT_LIMITS.bytes) return Response.json({ error: 'Choose a CSV file smaller than 1 MB.' }, { status: 413 });
      const { job, duplicate } = await enqueueUpload({ workspace, user, type: 'instant_reply_import', requestId: String(body.requestId || '').slice(0, 80), files: [{ name, format: 'csv', bytes }] });
      return Response.json({ job, duplicate, message: 'Reading your file. The preview appears here in a moment.' }, { status: 202 });
    }
    const importJob = async () => {
      const job = typeof body.jobId === 'string' ? await service.entities.BackgroundJob.get(body.jobId).catch(() => null) : null;
      return job && job.workspace_id === workspace.id && job.type === 'instant_reply_import' ? job : null;
    };
    if (body.action === 'import_status') {
      const job = await importJob();
      if (!job) return Response.json({ error: 'This import was not found. Choose the file again.' }, { status: 404 });
      return Response.json({ job: publicJob(job) });
    }
    if (body.action === 'import_save') {
      const job = await importJob();
      if (!job) return Response.json({ error: 'This import was not found. Choose the file again.' }, { status: 404 });
      if (job.status !== 'completed' || !Array.isArray(job.result?.rows)) return Response.json({ error: 'The preview is not ready yet.' }, { status: 409 });
      if (job.result.saved_at) return Response.json({ error: 'This file has already been saved.' }, { status: 409 });
      const skip = new Set((Array.isArray(body.skipLines) ? body.skipLines : []).map(Number));
      const rows = job.result.rows.filter((row) => !skip.has(Number(row.line)));
      const known = await approvedText(service, workspace);
      // Applied under the instant-replies lock to the list as it is now; the job is re-read there so a second Save
      // pressed at the same time cannot save the file twice.
      const outcome = await withInstantRepliesLock(service, workspace, async (latest) => {
        const fresh = await service.entities.BackgroundJob.get(job.id).catch(() => job);
        if (fresh?.result?.saved_at) return { already: true };
        const result = applyImport(latest, rows, { approvedText: known, actor: String(user.email || ''), now });
        if (result.saved) await service.entities.Workspace.update(workspace.id, { instant_replies: result.replies, instant_reply_version: (Number(latest.instant_reply_version) || 0) + 1 });
        await service.entities.BackgroundJob.update(job.id, { result: { ...job.result, saved_at: now, saved: result.saved, held: result.held }, events: [...(job.events || []).slice(-30), { at: now, kind: 'saved', saved: result.saved }] });
        return { applied: result, latest };
      });
      if (outcome.already) return Response.json({ error: 'This file has already been saved.' }, { status: 409 });
      const applied = outcome.applied;
      if (applied.saved) refreshReplySpeech(service, workspace);
      if (user.role === 'admin' && applied.saved) await recordStaffAudit(service, { workspaceId: workspace.id, actor: String(user.email || ''), action: 'instant_reply_import', after: { saved: applied.saved, job: job.id }, reason: 'Instant replies imported for the customer from a CSV file' }).catch(() => {});
      const message = applied.saved === 1 ? '1 instant reply saved. It is live for visitors now.' : applied.saved + ' instant replies saved. They are live for visitors now.';
      return Response.json({ ok: true, saved: applied.saved, held: applied.held, message: message + (applied.held.length ? ' ' + applied.held.length + ' could not be saved; the reason is shown on each.' : ''), items: await listItems(service, { ...outcome.latest, instant_replies: applied.saved ? applied.replies : instantReplies(outcome.latest) }) });
    }

    if (body.action === 'refresh') {
      if (!canWarm(workspace)) return Response.json({ error: LIVE_HELP }, { status: 400 });
      scheduleAnswerWarm(service, workspace);
      return Response.json({ ok: true, message: 'Your assistant is preparing its instant replies again. This takes a few minutes; refresh the list later to see them.' });
    }

    if (!['confirm', 'edit', 'remove', 'restore'].includes(body.action)) return Response.json({ error: 'Unknown action.' }, { status: 400 });
    const question = String(body.question || '').replace(/\s+/g, ' ').trim();
    const key = normaliseQuestion(question);
    if (!key) return Response.json({ error: 'Choose a question from the list.' }, { status: 400 });
    const items = await listItems(service, workspace);
    const item = items.find((row) => normaliseQuestion(row.question) === key);
    if (!item) return Response.json({ error: 'That question is not on your instant replies list. Refresh the page and try again.' }, { status: 404 });

    let change;
    // 6.1.1 Edit: the wording the reply will have and the wordings it gives up (removed from the kept answers after).
    let wording = item.question, dropped = [];
    if (body.action === 'confirm') {
      if (!item.kept) return Response.json({ error: 'There is no instant reply to confirm yet. Press Refresh, or write your own reply instead.' }, { status: 400 });
      change = { status: 'confirmed', answer: item.kept_answer };
    } else if (body.action === 'edit') {
      const answer = String(body.answer || '').trim();
      if (answer.length < 2) return Response.json({ error: 'Write the reply you want visitors to receive.' }, { status: 400 });
      if (answer.length > INSTANT_REPLY_LIMITS.answer) return Response.json({ error: 'Keep the reply under ' + INSTANT_REPLY_LIMITS.answer + ' characters.' }, { status: 400 });
      // 6.1.1 (product owner, 16/12/2026): the business's own wording counts as approved, as for Conversation Web, so a
      // figure that is not in approved knowledge no longer stops the save (it used to be refused here). A reviewed reply
      // the assistant drafted keeps its status only while its answer is unchanged, and is still checked at answer time.
      // 6.1.1: Edit shows every field Add has. newQuestion is the question as the business has now worded it, and aliases
      // the other ways visitors ask it; a page that sends neither changes only the answer, as before.
      if (body.newQuestion !== undefined) {
        wording = String(body.newQuestion || '').replace(/\s+/g, ' ').trim();
        const problem = replyProblem(wording, answer);
        if (problem) return Response.json({ error: problem }, { status: 400 });
      }
      const newKey = normaliseQuestion(wording);
      const before = instantReplies(workspace).find((row) => normaliseQuestion(row.question) === key);
      const aliases = body.aliases !== undefined ? cleanAliases(body.aliases, wording) : (before?.aliases || []).filter((a) => normaliseQuestion(a) !== newKey);
      // Another reply the business decided on already has this question or one of these wordings.
      const conflict = renameConflict(workspace, item.question, wording, aliases);
      if (conflict) return Response.json({ error: conflict }, { status: 409 });
      // A question the assistant has prepared a reply for on this list is another reply too.
      const taken = newKey !== key && items.find((row) => normaliseQuestion(row.question) === newKey);
      if (taken) return Response.json({ error: 'You already have an instant reply for "' + taken.question + '". Edit that reply instead, or choose different wording for this question.', existing: taken.question }, { status: 409 });
      // Status: a reviewed reply whose answer is unchanged stays reviewed, with the evidence it was reviewed against;
      // a new answer is the business's own wording. Its other wordings, the suggestion it came from and how it reached the
      // list are kept (setInstantReply renameFrom).
      // v0.91: compared ignoring case, spacing and closing punctuation (sameWording), so a stray full stop does not turn a
      // drafted reply into the business's own wording. Saving the assistant's prepared answer unchanged on a row with no
      // decision yet is reviewing it, so it is stored as reviewed (confirmed) and still needs approved knowledge.
      const same = before ? sameWording(before.answer, answer) : !!item.kept && sameWording(item.kept_answer, answer);
      const status = same && (!before || before.status === 'confirmed') ? 'confirmed' : 'edited';
      // A drafted suggestion the business now rewrites becomes its own wording (source 'suggestion' is drafts only).
      change = { status, answer, aliases, renameFrom: item.question, ...(same ? {} : { evidence: undefined, fingerprint: undefined }), ...(status === 'edited' && before?.source === 'suggestion' ? { source: 'manual' } : {}) };
      const keep = new Set([newKey, ...aliases.map((a) => normaliseQuestion(a))]);
      dropped = [item.question, ...(before?.aliases || [])].filter((text) => !keep.has(normaliseQuestion(text)));
    } else if (body.action === 'remove') {
      change = { status: 'removed', answer: '' };
    } else {
      change = { status: null };
    }

    // v0.7 uploads: two people editing at once. The decision is written into the workspace as it is now (read again
    // under the workspace's instant-replies lock), so a colleague's change to another question is never lost. When
    // the page sends expectedUpdatedAt (the question's updated_at it showed) and someone has changed that same
    // question since, nothing is written and the page is told to reload.
    const outcome = await withInstantRepliesLock(service, workspace, async (current) => {
      if (typeof body.expectedUpdatedAt === 'string' && String(instantReplyFor(current, item.question)?.updated_at || '') !== body.expectedUpdatedAt) {
        return { conflict: current };
      }
      // A question or wording someone else gave another reply in the meantime is refused here, against the list as it is now.
      if (body.action === 'edit') {
        const clash = renameConflict(current, item.question, wording, change.aliases || []);
        if (clash) return { refused: clash, current };
      }
      const instant_replies = setInstantReply(current, wording, { ...change, actor: String(user.email || ''), now });
      await service.entities.Workspace.update(workspace.id, { instant_replies, ...(body.action === 'edit' ? { instant_reply_version: (Number(current.instant_reply_version) || 0) + 1 } : {}) });
      return { updated: { ...current, instant_replies } };
    });
    if (outcome.conflict) return Response.json({ error: 'Someone else changed this reply while you were editing. Your change was not saved. The list now shows their version; make your change again if it is still needed.', items: await listItems(service, outcome.conflict) }, { status: 409 });
    if (outcome.refused) return Response.json({ error: outcome.refused, items: await listItems(service, outcome.current) }, { status: 409 });
    refreshReplySpeech(service, outcome.updated, dropped);
    const renamedTo = normaliseQuestion(wording) !== key ? wording : '';
    return Response.json({ ok: true, ...(renamedTo ? { question: renamedTo } : {}), items: await listItems(service, outcome.updated) });
  } catch {
    return Response.json({ error: 'Instant replies could not be updated. Please try again.' }, { status: 500 });
  }
}
