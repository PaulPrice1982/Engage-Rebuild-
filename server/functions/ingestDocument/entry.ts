import {extractDocument} from '../../runtime/integrations.ts';
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { indexKnowledge } from '../../shared/knowledge.ts';
import { knowledgeFromFile, unpackZip, UPLOAD_FILE, UPLOAD_LIMITS, CONVERSATION_REFUSAL } from '../../shared/knowledge-files.ts';

// One uploaded file: a PDF, Word document, spreadsheet (.xlsx), CSV, text, Markdown or HTML file, or a zip of them.
// Every source it produces is a draft that needs approval, as before (unless the workspace approves imports itself).
const sizeLimit=(name:string)=>/\.zip$/i.test(name)?UPLOAD_LIMITS.zipBytes:/\.(xlsx|csv)$/i.test(name)?UPLOAD_LIMITS.spreadsheetBytes:UPLOAD_LIMITS.documentBytes;
const sizeLabel=(name:string)=>/\.zip$/i.test(name)?'60 MB':/\.(xlsx|csv)$/i.test(name)?'20 MB':'10 MB';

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
    if (!(file instanceof File) || !file.size || !UPLOAD_FILE.test(file.name)) {
      return Response.json({error:'Upload a PDF, Word, spreadsheet (.xlsx), CSV, text, HTML or zip file.'},{status:400});
    }
    if (file.size > sizeLimit(file.name)) return Response.json({error:'Use a file smaller than '+sizeLabel(file.name)+'. Split larger files before uploading.'},{status:400});
    const fileName = file.name.slice(0,180);
    const title = String(body.get('title') || '').trim().slice(0,160);
    const bytes = Buffer.from(await file.arrayBuffer());

    let outcome:any={sources:[],refused:[],skipped:[]};
    if (/\.zip$/i.test(fileName)) {
      const zip = unpackZip(bytes);
      outcome.skipped.push(...zip.skipped);
      for (const inner of zip.files) outcome = await knowledgeFromFile(inner.name, inner.bytes, {extract:extractDocument,outcome});
    } else {
      outcome = await knowledgeFromFile(fileName, bytes, {extract:extractDocument,title,outcome});
    }

    if (!outcome.sources.length) {
      const refusal = outcome.refused[0]?.message;
      const reason = outcome.skipped[0]?.reason;
      const error = refusal ? CONVERSATION_REFUSAL
        : /\.zip$/i.test(fileName) ? 'Nothing in this zip could be added. '+(reason||'Use PDF, Word, spreadsheet, CSV, text or HTML files.')
        : reason || 'We could not read any text in that file. If it is a scan or an image, paste the text in instead.';
      return Response.json({error,refused:outcome.refused,skipped:outcome.skipped},{status:400});
    }

    const created = [];
    for (const draft of outcome.sources) {
      const source = await indexKnowledge(base44, auth.workspace, {
        title: draft.title.slice(0, 160),
        type: 'document',
        text: draft.text,
        fileUri: draft.fileUri || '',
        fileName: draft.fileName,
        ...(draft.chunks ? {chunks: draft.chunks} : {}),
      });
      created.push({ id: source.id, title: source.title, chunk_count: source.chunk_count, char_count: source.char_count });
    }

    return Response.json({ source: created[0], sources: created, refused: outcome.refused, skipped: outcome.skipped });
  } catch (error) {
    const status = Number(error?.status) >= 400 && Number(error?.status) < 500 ? Number(error.status) : 500;
    return Response.json({ error: error.message }, { status });
  }
}
