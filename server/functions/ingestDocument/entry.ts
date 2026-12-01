import {extractDocument} from '../../runtime/integrations.ts';
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { indexKnowledge } from '../../shared/knowledge.ts';

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: { text: { type: 'string' } },
  required: ['text'],
};

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44,req);
    if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

    if (!(req.headers.get('content-type') || '').includes('multipart/form-data')) {
      return Response.json({error:'Upload the document file again. Existing file URLs are not accepted.'},{status:400});
    }
    const body = await req.formData();
    const auth = await authorizeWorkspace(base44, user, body.get('workspaceId'));
    if (auth.error) return Response.json({error:auth.error},{status:auth.status});
    const file = body.get('file');
    if (!(file instanceof File) || !file.size || file.size > 10 * 1024 * 1024 || !/\.(pdf|docx)$/i.test(file.name)) {
      return Response.json({error:'Upload a PDF or Word file smaller than 10 MB.'},{status:400});
    }
    const fileName = file.name.slice(0,180);
    const title = String(body.get('title') || fileName).trim().slice(0,160);
    const {text:extracted,file_uri:fileUri}=await extractDocument(file);

    const text = String(extracted || '').trim();
    if (text.length > 400000) return Response.json({error:'This document is too long. Split it into smaller files.'},{status:400});
    if (text.length < 40) {
      return Response.json({ error: 'We could not read any text in that file. If it is a scan or an image, paste the text in instead.' }, { status: 400 });
    }

    const source = await indexKnowledge(base44, auth.workspace, {
      title: title.slice(0, 160),
      type: 'document',
      text,
      fileUri,
      fileName,
    });

    return Response.json({
      source: { id: source.id, title: source.title, chunk_count: source.chunk_count, char_count: source.char_count },
    });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}