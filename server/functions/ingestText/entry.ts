// Readable HTML imports, revision 2026-10-22.
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { indexKnowledge, stripHtml } from '../../shared/knowledge.ts';
import { looksLikeConversationText, CONVERSATION_REFUSAL } from '../../shared/knowledge-files.ts';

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

    const source = await indexKnowledge(base44, auth.workspace, {
      title: title.slice(0, 160),
      type,
      text: content,
      fileUri: String(body.fileUri || ''),
      fileName: String(body.fileName || ''),
    });

    return Response.json({
      source: { id: source.id, title: source.title, chunk_count: source.chunk_count, char_count: source.char_count },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}