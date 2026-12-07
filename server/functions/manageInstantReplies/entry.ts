// Instant replies page: the common questions the assistant answers straight away, what it currently says, and the
// business's decision on each (confirm, use its own reply, or never answer instantly). See
// server/shared/instant-replies.ts for how the chat path honours these decisions.
//
// Read-only use of the pre-answer list (answer-warm.ts) and the kept answers (answer-cache.ts). Only the calling
// workspace's data is read or changed. Nothing about questions or answers is logged.
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { collectWarmQuestions, warmEnabled, warmOrigin } from '../../shared/answer-warm.ts';
import { answerCacheOptions, listAnswers, normaliseQuestion, questionDigest, readEvidence } from '../../shared/answer-cache.ts';
import { approvedWorkspaceSources, workspaceKnowledgeChunks } from '../../shared/knowledge-review.ts';
import { instantReplies, instantReplyFor, setInstantReply, unsupportedFigures, INSTANT_REPLY_LIMITS } from '../../shared/instant-replies.ts';
import { scheduleAnswerWarm } from '../../shared/speech-prewarm.ts';
import { enqueueJob, publicJob } from '../../shared/jobs.ts';
import { listProposals, lastAnalysis, acceptQuickReplies, supplyAnswer, changeProposal } from '../../shared/proposals.ts';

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
  const seen = new Set();
  const items = [];
  // Questions the business has decided on stay listed even if they leave the pre-answer list, so they can be restored.
  for (const question of [...questions, ...decisions.map((row) => row.question)]) {
    const key = normaliseQuestion(question);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const decision = byKey.get(key);
    const entry = kept.get(questionDigest(workspace.id, key));
    const unsupported = decision?.status === 'edited' ? unsupportedFigures(decision.answer, text) : [];
    items.push({
      question,
      status: decision?.status || 'automatic',
      kept_answer: entry ? String(entry.answer || '').slice(0, ANSWER_PREVIEW) : '',
      kept: !!entry,
      business_answer: decision?.status === 'edited' ? decision.answer : '',
      confirmed_answer: decision?.status === 'confirmed' ? decision.answer : '',
      needs_check: unsupported,
      updated_at: decision?.updated_at || '',
      updated_by: decision?.updated_by || '',
    });
  }
  return items;
}

const canWarm = (workspace) => warmEnabled() && !!workspace?.embed_key && !!warmOrigin(workspace);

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
    if (['proposal_edit', 'dismiss', 'restore_proposal'].includes(body.action)) {
      const action = body.action === 'proposal_edit' ? 'edit' : body.action === 'dismiss' ? 'dismiss' : 'restore';
      const result = await changeProposal(service, workspace, { id: body.id, action, expectedRevision: body.expectedRevision, actor: String(user.email || ''), answer: body.answer, aliases: body.aliases, title: body.title });
      return result.error ? Response.json(result, { status: result.status }) : Response.json(result);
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
    if (body.action === 'confirm') {
      if (!item.kept) return Response.json({ error: 'There is no instant reply to confirm yet. Press Refresh, or write your own reply instead.' }, { status: 400 });
      change = { status: 'confirmed', answer: item.kept_answer };
    } else if (body.action === 'edit') {
      const answer = String(body.answer || '').trim();
      if (answer.length < 2) return Response.json({ error: 'Write the reply you want visitors to receive.' }, { status: 400 });
      if (answer.length > INSTANT_REPLY_LIMITS.answer) return Response.json({ error: 'Keep the reply under ' + INSTANT_REPLY_LIMITS.answer + ' characters.' }, { status: 400 });
      // Evidence rule: every figure in the reply must already be in approved knowledge.
      const unsupported = unsupportedFigures(answer, await approvedText(service, workspace));
      if (unsupported.length) {
        return Response.json({ error: 'Your reply mentions ' + unsupported.join(', ') + ', which is not in your approved knowledge. Add it to your knowledge and approve it first, or take the figure out of the reply.', unsupported }, { status: 400 });
      }
      change = { status: 'edited', answer };
    } else if (body.action === 'remove') {
      change = { status: 'removed', answer: '' };
    } else {
      change = { status: null };
    }

    // v0.7 uploads: two people editing at once. The decision is written into the workspace as it is now (read again
    // under the workspace's instant-replies lock), so a colleague's change to another question is never lost. When
    // the page sends expectedUpdatedAt (the question's updated_at it showed) and someone has changed that same
    // question since, nothing is written and the page is told to reload.
    const lock = typeof service.atomic === 'function' ? service.atomic : (_key, work) => work();
    const outcome = await lock('instant-replies:' + workspace.id, async () => {
      const current = { ...workspace, ...((await service.entities.Workspace.get(workspace.id).catch(() => null)) || {}) };
      if (typeof body.expectedUpdatedAt === 'string' && String(instantReplyFor(current, item.question)?.updated_at || '') !== body.expectedUpdatedAt) {
        return { conflict: current };
      }
      const instant_replies = setInstantReply(current, item.question, { ...change, actor: String(user.email || ''), now });
      await service.entities.Workspace.update(workspace.id, { instant_replies });
      return { updated: { ...current, instant_replies } };
    });
    if (outcome.conflict) return Response.json({ error: 'Someone else changed this reply while you were editing. Your change was not saved. The list now shows their version; make your change again if it is still needed.', items: await listItems(service, outcome.conflict) }, { status: 409 });
    return Response.json({ ok: true, items: await listItems(service, outcome.updated) });
  } catch {
    return Response.json({ error: 'Instant replies could not be updated. Please try again.' }, { status: 500 });
  }
}
