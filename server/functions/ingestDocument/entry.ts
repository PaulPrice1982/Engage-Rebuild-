import {extractDocument} from '../../runtime/integrations.ts';
import {requestUser} from '../../shared/pilot.ts';
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import { indexKnowledge } from '../../shared/knowledge.ts';
import { readUpload, noSourceMessage, uploadCheck, sourceFields } from '../../shared/knowledge-ingest.ts';

// One uploaded file: a PDF, Word document, spreadsheet (.xlsx), CSV, text, Markdown or HTML file, or a zip of them.
// Every source it produces is a draft that needs approval, as before (unless the workspace approves imports itself).
//
// Spec v3.1 UP-01a: when the API passes enqueue (background uploads, the default), the file is checked, saved and
// queued as a BackgroundJob, and the request answers 202 with the job straight away; a separate worker reads and
// indexes it (shared/jobs.ts). Without enqueue (ENGAGE_BACKGROUND_UPLOADS=off, tools and tests) the file is read in
// the request exactly as before.
export default async function (req, { enqueue = undefined }: any = {}) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44,req);
    if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

    if (!(req.headers.get('content-type') || '').includes('multipart/form-data')) {
      return Response.json({error:'Upload the document file again. Existing file URLs are not accepted.'},{status:400});
    }
    const body = await req.formData();
    const auth = await authorizeWorkspace(base44, user, body.get('workspaceId'));
    if (auth.error) return Response.json({error:auth.error},{status:auth.status});
    const file = body.get('file');
    const problem = uploadCheck(file);
    if (problem) return Response.json({error:problem},{status:400});
    const fileName = file.name.slice(0,180);
    const title = String(body.get('title') || '').trim().slice(0,160);
    const bytes = Buffer.from(await file.arrayBuffer());

    if (enqueue) {
      const requestId = String(body.get('requestId') || '').slice(0,80);
      const {job, duplicate} = await enqueue({workspace:auth.workspace, user, requestId, files:[{name:fileName, title, bytes}]});
      return Response.json({job, duplicate:!!duplicate, queued:true}, {status:202});
    }

    const outcome = await readUpload(fileName, bytes, {extract:extractDocument, title});
    const error = noSourceMessage(fileName, outcome);
    if (error) return Response.json({error,refused:outcome.refused,skipped:outcome.skipped},{status:400});

    const created = [];
    for (const draft of outcome.sources) {
      const source = await indexKnowledge(base44, auth.workspace, sourceFields(draft));
      created.push({ id: source.id, title: source.title, chunk_count: source.chunk_count, char_count: source.char_count });
    }

    return Response.json({ source: created[0], sources: created, refused: outcome.refused, skipped: outcome.skipped });
  } catch (error) {
    const status = Number(error?.status) >= 400 && Number(error?.status) < 500 ? Number(error.status) : 500;
    return Response.json({ error: error.message }, { status });
  }
}
