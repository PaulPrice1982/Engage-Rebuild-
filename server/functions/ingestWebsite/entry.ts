import {requestUser} from '../../shared/pilot.ts';
// Public page importer: browser keyless extraction preview and authorized snapshot storage, revision 18.
import { createClientFromRequest } from '../../runtime/client.ts';
import { authorizeWorkspace } from '../../shared/access.ts';
import {fetchWebsite} from '../../shared/website.ts';
import { stripHtml, indexKnowledge, isPublicHttpUrl } from '../../shared/knowledge.ts';
import { pageMeta } from '../../shared/cards.ts';
import {speakabilityIssues} from '../../shared/speakability.ts';
import {idempotentSave} from '../../shared/idempotent-save.ts';
import {recordStaffAudit} from '../../shared/staff-audit.ts';
import {pageKey,sourceForPage,list,cleanPageUrl} from '../../shared/website-workflow.ts';
import {saveWebsitePage} from '../../shared/website-refresh.ts';

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await requestUser(base44,req);
    if (!user) return Response.json({ error: 'Please sign in again.' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    let url = String(body.url || '').trim();
    if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
    if (!isPublicHttpUrl(url)) return Response.json({error:'Use the HTTP or HTTPS source page address.'},{status:400});
    const auth = await authorizeWorkspace(base44, user, body.workspaceId);
    if (auth.error) return Response.json({error:auth.error},{status:auth.status});
    const supplied = String(body.content || '').trim();
    if(supplied.length > 400000)return Response.json({error:'Keep pasted content under 400,000 characters.'},{status:400});
    let readable, html = '';
    if(supplied){
      if(/<(html|body|p|div|h[1-6])\b/i.test(supplied)){html=supplied;readable=stripHtml(supplied,url);}else readable={title:'',text:supplied};
    }else{
      try{const page=await fetchWebsite(url);url=page.url;html=page.html;readable=stripHtml(page.html,url);}
      catch(error){
        const reason=String(error.message||'');
        const safe=/^(Website extraction|The public-page extraction service|This page|Private or reserved|Use a public|Enter a valid|The website returned no|The extraction service returned)/.test(reason)?reason:'Could not read this public page. Try again or use the optional pasted-text fallback.';
        return Response.json({error:safe},{status:422});
      }
    }
    const text=readable.text.trim();
    if(text.length<40)return Response.json({error:'This page contains too little readable text. It may require JavaScript or sign-in. Paste its text using the optional fallback.'},{status:422});
    if(text.length>400000)return Response.json({error:'This page has too much text. Add a more specific page or paste a shorter section.'},{status:422});
    const title = String(body.title || readable.title || new URL(url).hostname).trim().slice(0,140);

    if(body.previewOnly===true)return Response.json({preview:{title,text,url,char_count:text.length,speakability:speakabilityIssues(text)}});

    // v0.7 uploads: a resent save with the same request id returns the first source instead of a second copy.
    // Build five: under the same workspace lock as the website import job and the daily check, so a manual import and a
    // crawl of the same page at the same moment cannot both add it.
    // Build five audit (I-4): the website pages lock, which holds even inside this request's own transaction.
    const pagesLock = base44.asServiceRole.exclusive || base44.asServiceRole.atomic;
    const lock = typeof pagesLock === 'function' ? pagesLock : (_key, run) => run();
    const {response, repeated} = await lock('website-pages:' + auth.workspace.id, () => idempotentSave(base44.asServiceRole, auth.workspace.id, 'ingest_website', body.requestId, async () => {
      // Build five website imports: a page that is already stored (the same page under another address form, see
      // pageKey) is checked instead of copied: unchanged text keeps the source as it is, changed text becomes a
      // replacement that waits for approval, exactly as Check for updates does.
      const stored = list(await base44.asServiceRole.entities.KnowledgeSource.filter({ workspace_id: auth.workspace.id, type: 'website' }, '-created_date', 500));
      const existing = sourceForPage(stored, pageKey(url));
      if (existing) {
        const escape = (value) => String(value || '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
        const saved = await saveWebsitePage(base44, auth.workspace, existing, { url: cleanPageUrl(url).href, html: html || '<head><title>' + escape(title) + '</title></head><main>' + escape(text) + '</main>' });
        if (saved.status !== 'unreadable') {
          const s = saved.source;
          return { status: saved.status, source: { id: s.id, title: s.title, chunk_count: s.chunk_count, char_count: s.char_count, pages: 1, status: s.status, approved: s.approved === true } };
        }
      }
      const source = await indexKnowledge(base44, auth.workspace, {
        title,
        type: 'website',
        text,
        sourceUrl: url,
        pageUrls: [url],
      });
      // Page cards (2026-12-09): the page's title, description, image and canonical address.
      if(html)await base44.asServiceRole.entities.KnowledgeSource.update(source.id,{page_meta:pageMeta(html,url)}).catch(()=>{});
      return {
        source: {
          id: source.id,
          title: source.title,
          chunk_count: source.chunk_count,
          char_count: source.char_count,
          pages: 1,
          status: source.status,
          approved: source.approved === true,
        },
      };
    }));
    if (user?.role === 'admin' && !repeated) await recordStaffAudit(base44.asServiceRole, { workspaceId: auth.workspace.id, actor: String(user.email || ''), action: 'knowledge.add_page', after: { source: response.source.id, url }, reason: 'Web page added as knowledge on the customer\'s behalf' }).catch(() => {});

    return Response.json({ ...response, repeated });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }
}