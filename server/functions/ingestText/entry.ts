// Readable HTML imports, revision 2026-10-22.
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { indexKnowledge, stripHtml } from '../../shared/knowledge.ts';
import { looksLikeConversationText, CONVERSATION_REFUSAL } from '../../shared/knowledge-files.ts';
import { idempotentSave } from '../../shared/idempotent-save.ts';
import { recordStaffAudit } from '../../shared/staff-audit.ts';

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44,req);
    if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const title = String(body.title || '').trim();
    const rawContent = String(body.content || '').trim();
    const content = /<!doctype html|<(html|body|style|p|div|h[1-6])\b/i.test(rawContent)?stripHtml(rawContent,'').text:rawContent;
    const type = body.type === 'document' ? 'document' : 'text';

    if (title.length < 2) return Response.json({ error: 'Give this knowledge source a title.' }, { status: 400 });
    if (content.length < 40) return Response.json({ error: 'Add a little more content so the agent has something to learn from.' }, { status: 400 });
    if (content.length > 400000) return Response.json({ error: 'This is too long for one source. Split it into a few entries.' }, { status: 400 });
    // Example conversations shape how the assistant talks (Conversation flows); they are never facts.
    if (looksLikeConversationText(content)) return Response.json({ error: CONVERSATION_REFUSAL }, { status: 400 });

    const auth = await authorizeWorkspace(base44, user, body.workspaceId);
    if (auth.error) return Response.json({ error: auth.error }, { status: auth.status });

    // v0.7 uploads: the save finishes in this request (the answer says ready only once the text is indexed), and a
    // resent request with the same request id (double click, dropped connection) returns the first source.
    const {response, repeated} = await idempotentSave(base44.asServiceRole, auth.workspace.id, 'ingest_text', body.requestId, async () => {
      const source = await indexKnowledge(base44, auth.workspace, {
        title: title.slice(0, 160),
        type,
        text: content,
        fileUri: String(body.fileUri || ''),
        fileName: String(body.fileName || ''),
      });
      return { source: { id: source.id, title: source.title, chunk_count: source.chunk_count, char_count: source.char_count, status: source.status, approved: source.approved === true } };
    });
    // Detent staff adding knowledge for a customer is recorded in the staff audit log.
    if (user?.role === 'admin' && !repeated) await recordStaffAudit(base44.asServiceRole, { workspaceId: auth.workspace.id, actor: String(user.email || ''), action: 'knowledge.add_text', after: { source: response.source.id, title: response.source.title }, reason: 'Knowledge text added on the customer\'s behalf' }).catch(() => {});

    return Response.json({ ...response, repeated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}