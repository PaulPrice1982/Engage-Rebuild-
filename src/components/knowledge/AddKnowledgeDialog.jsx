import { useState } from 'react';
import {readPublicPageInBrowser} from '@/lib/read-public-page';
import { Loader2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';
import WebsiteManager from './WebsiteManager';

// v0.7 uploads: one id per save, sent with the request, so a resend returns the first result instead of a copy.
const newRequestId = () => (globalThis.crypto?.randomUUID?.() || String(Date.now()) + Math.random().toString(16).slice(2)).replace(/-/g, '');
// What the server reported for a save that finished in the request: in use only when it is approved and ready.
const savedMessage = (what, source) => source?.approved === true && source?.status === 'ready'
  ? what + ' saved and in use by your assistant.'
  : what + ' saved. Review and approve it to put it in use.';

// Plain text files are read in the browser. Everything else (PDF, Word, spreadsheets, CSV and zip files) is read on
// the server, which also keeps spreadsheet and CSV rows whole and refuses example conversations.
const TEXT_FILE = /\.(txt|md|markdown|json|html?)$/i;
const UPLOADABLE = /\.(pdf|docx|xlsx|xls|csv|zip|txt|md|markdown|json|html?)$/i;
const ACCEPT = '.pdf,.docx,.xlsx,.xls,.csv,.zip,.txt,.md,.markdown,.json,.html,.htm';
const MB = 1024 * 1024;
// Largest file accepted for each type, matching the server.
const uploadLimit = (name) => /\.zip$/i.test(name) ? 60 * MB : /\.(xlsx|xls|csv)$/i.test(name) ? 20 * MB : 10 * MB;
const limitLabel = (name) => /\.zip$/i.test(name) ? '60 MB' : /\.(xlsx|xls|csv)$/i.test(name) ? '20 MB' : '10 MB';

const readError = (error) =>
  error?.response?.data?.error || error?.data?.error || error?.message || 'Something went wrong. Please try again.';

export default function AddKnowledgeDialog({ workspace, sources=[], open, onOpenChange, onSaved }) {
  const { toast } = useToast();
  const [tab, setTab] = useState('url');
  const [websiteBusy,setWebsiteBusy]=useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [files, setFiles] = useState([]);
  const [progress, setProgress] = useState(null);
  const [results, setResults] = useState([]);
  const [url, setUrl] = useState('');
  const [pageContent, setPageContent] = useState('');
  const [pagePreview,setPagePreview]=useState(null);
  

  const reset = () => {
    setTab('url');
    setTitle('');
    setContent('');
    setFiles([]);
    setProgress(null);
    setResults([]);
    setUrl('');
    setPageContent('');
    setPagePreview(null);
    setError('');
  };

  const finish = (message) => {
    setBusy(false);
    reset();
    onOpenChange(false);
    toast({ title: message });
    onSaved?.();
  };

  const submitText = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      // v0.7 uploads: the text is indexed before the server answers, so the message says what the server reports;
      // the request id makes a double click or resend return the same source.
      const { data } = await base44.functions.invoke('ingestText', { workspaceId: workspace.id, title, content, requestId: newRequestId() });
      finish(savedMessage('Text', data?.source));
    } catch (err) {
      setError(readError(err));
      setBusy(false);
    }
  };

  // One file at a time, so a large batch shows its progress and one failure does not stop the rest.
  const uploadOne = async (file, fileTitle) => {
    if (!UPLOADABLE.test(file.name)) throw new Error('Use a PDF, Word, Excel spreadsheet (.xlsx or .xls), CSV, zip, text or HTML file.');
    if (file.size > uploadLimit(file.name)) throw new Error('Use a file smaller than ' + limitLabel(file.name) + '. Split larger files before uploading.');
    if (TEXT_FILE.test(file.name)) {
      const text = await file.text();
      const { data } = await base44.functions.invoke('ingestText', {
        workspaceId: workspace.id,
        title: fileTitle,
        content: text,
        type: 'document',
        fileName: file.name,
        requestId: newRequestId(),
      }) || {};
      return { added: 1, notes: [], inUse: data?.source?.approved === true && data?.source?.status === 'ready' };
    }
    const form = new FormData();
    form.set('workspaceId', workspace.id);
    form.set('title', fileTitle);
    form.set('file', file);
    // Spec v3.1: the server queues the file and answers at once with a job; the same request id makes a resent
    // request return that job instead of a second upload.
    const requestId = newRequestId();
    form.set('requestId', requestId);
    let response;
    try {
      response = await base44.functions.invoke('ingestDocument', form);
    } catch (err) {
      // No answer (connection dropped): the upload may still have been received. Ask the server before reporting.
      if (err?.response) throw err;
      const found = await base44.functions.invoke('manageJobs', { action: 'list', workspaceId: workspace.id, type: 'knowledge_upload', limit: 20 }).then(({ data }) => (data?.jobs || []).find((job) => job.request_id === requestId)).catch(() => null);
      if (!found) throw new Error('The connection dropped before the upload was confirmed. Please upload the file again.');
      return { queued: true, added: 0, notes: [] };
    }
    const data = response?.data || {};
    if (data.job) return { queued: true, added: 0, notes: data.same_content ? ['This file was already uploaded. The existing upload is shown under Uploads instead of a second copy.'] : [] };
    const notes = [...(data.refused || []).map((item) => item.file + ': ' + item.message), ...(data.skipped || []).map((item) => item.file + ': ' + item.reason)];
    return { added: data.sources?.length || 1, notes };
  };

  const submitFile = async (event) => {
    event.preventDefault();
    if (!files.length) {
      setError('Choose a file first.');
      return;
    }
    setError('');
    setResults([]);
    setBusy(true);
    const outcome = [];
    let added = 0, queued = 0;
    for (const [index, file] of files.entries()) {
      setProgress({ done: index, total: files.length, current: file.name });
      try {
        const result = await uploadOne(file, files.length === 1 ? (title || file.name) : file.name);
        added += result.added;
        if (result.queued) queued += 1;
        outcome.push({ file: file.name, ok: true, queued: !!result.queued, inUse: !!result.inUse, notes: result.notes });
      } catch (err) {
        outcome.push({ file: file.name, ok: false, message: readError(err) });
      }
    }
    setProgress(null);
    const failed = outcome.filter((item) => !item.ok);
    if (!failed.length && !outcome.some((item) => item.notes?.length)) {
      finish(queued
        ? (queued === 1 ? 'Upload received. It is being read now; progress shows under Uploads.' : queued + ' uploads received. They are being read now; progress shows under Uploads.')
        : outcome.every((item) => item.inUse) ? (added === 1 ? 'Document saved and in use by your assistant.' : added + ' sources saved and in use by your assistant.')
        : added === 1 ? 'Document saved. Review and approve it to put it in use.' : added + ' sources saved. Review and approve them to put them in use.');
      return;
    }
    // Something needs the owner's attention: keep the dialog open and show what happened to each file.
    setResults(outcome);
    setBusy(false);
    if (failed.length === outcome.length) setError(failed.length === 1 ? failed[0].message : 'None of the files could be added. See the details below.');
    else onSaved?.();
  };

  const submitUrl = async (event) => {
    event.preventDefault();
    setPagePreview(null);
    setError('');
    setBusy(true);
    try {
      const extracted=pageContent.trim()?{url, title:'',text:pageContent}:await readPublicPageInBrowser(url);
      const response=await base44.functions.invoke('ingestWebsite', {
        workspaceId: workspace.id,
        url:extracted.url,
        title:extracted.title,
        content: extracted.text,
        previewOnly: true,
      });
      setPagePreview(response.data.preview);setBusy(false);
    } catch (err) {
      setError(readError(err));
      setBusy(false);
    }
  };

  const saveWebsite=async()=>{setBusy(true);setError('');try{const {data}=await base44.functions.invoke('ingestWebsite',{workspaceId:workspace.id,url:pagePreview.url,title:pagePreview.title,content:pagePreview.text,requestId:newRequestId()})||{};finish(savedMessage('Website page',data?.source));}catch(err){setError(readError(err));setBusy(false);}};

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy&&!websiteBusy) { onOpenChange(next); if (!next) reset(); } }}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">Add knowledge</DialogTitle>
          <DialogDescription>
            Import website pages, upload files (including spreadsheets and zip files) or paste text.
          </DialogDescription>
        </DialogHeader>

        <Tabs value={tab} orientation="vertical" className="grid min-w-0 gap-5 sm:grid-cols-[130px_minmax(0,1fr)]" onValueChange={(value) => { setTab(value); setError(''); }}>
          <TabsList aria-label="Knowledge type" className="h-auto flex-col items-stretch justify-start gap-1 self-start">
            <TabsTrigger value="url" disabled={busy||websiteBusy}>Website</TabsTrigger>
            <TabsTrigger value="file" disabled={busy||websiteBusy}>Upload file</TabsTrigger>
            <TabsTrigger value="text" disabled={busy||websiteBusy}>Paste text</TabsTrigger>
          </TabsList>

          <TabsContent value="text" className="mt-0 min-w-0">
            <form onSubmit={submitText} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="source-title">Title</Label>
                <Input
                  id="source-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="Delivery and returns policy"
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="source-content">Content</Label>
                <Textarea
                  id="source-content"
                  value={content}
                  onChange={(event) => setContent(event.target.value)}
                  rows={9}
                  placeholder="Paste the exact wording your customers should be told…"
                />
              </div>
              {error && <p className="text-sm text-rose-600">{error}</p>}
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {busy ? 'Reading and indexing…' : 'Import for review'}
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="file" className="mt-0 min-w-0">
            <form onSubmit={submitFile} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="source-file">Documents</Label>
                <Input
                  id="source-file"
                  type="file"
                  multiple
                  accept={ACCEPT}
                  onChange={(event) => { setFiles(Array.from(event.target.files || [])); setResults([]); setError(''); }}
                />
                <p className="text-xs text-muted-foreground">
                  PDF, Word, Excel spreadsheet (.xlsx or .xls), CSV, text or HTML, or a zip of them. You can choose several files at once.
                  Each spreadsheet sheet becomes its own source and every row is kept together. PDF and Word up to 10 MB,
                  spreadsheets and CSV up to 20 MB, zip files up to 60 MB with at most 50 files. Files are kept private to your workspace.
                </p>
                <p className="text-xs text-muted-foreground">
                  Example conversations or scripts belong on the Conversation Web page, under Upload example conversations, not here.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="source-file-title">Title (optional)</Label>
                <Input
                  id="source-file-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  disabled={files.length > 1}
                  placeholder={files.length > 1 ? 'Each file keeps its own name' : files[0]?.name || 'Product catalogue 2026'}
                />
              </div>
              {progress && <p role="status" className="text-sm text-muted-foreground">{`Uploading ${progress.done + 1} of ${progress.total}: ${progress.current}`}</p>}
              {results.length > 0 && (
                <ul aria-label="Upload results" className="space-y-1 rounded-lg border p-3 text-sm">
                  {results.map((item, index) => (
                    <li key={item.file + index}>
                      <span className="font-medium">{item.file}</span>: {!item.ok ? item.message : item.queued ? 'uploaded, processing (progress shows under Uploads)' : item.inUse ? 'saved, in use by your assistant' : 'saved, awaiting approval'}
                      {item.notes?.map((note, n) => <span key={n} className="block text-xs text-muted-foreground">{note}</span>)}
                    </li>
                  ))}
                </ul>
              )}
              {error && <p className="text-sm text-rose-600">{error}</p>}
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {busy ? 'Reading and indexing…' : files.length > 1 ? 'Import ' + files.length + ' files for review' : 'Import for review'}
              </Button>
            </form>
          </TabsContent>

          <TabsContent value="url" className="mt-0 min-w-0">
            <WebsiteManager workspace={workspace} sources={sources} onSaved={onSaved} onBusyChange={setWebsiteBusy}/>
            <details className="mt-5 rounded-lg border p-4"><summary className="cursor-pointer text-sm font-medium">Import a single page or paste its content</summary>
            <form onSubmit={submitUrl} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="source-url">Page address</Label>
                <Input
                  id="source-url"
                  autoComplete="off"
                  value={url}
                  onChange={(event) => {setUrl(event.target.value);setPagePreview(null);}}
                  placeholder="https://yourbusiness.com/faqs or http://yourbusiness.com/faqs"
                />
                <p className="text-xs text-muted-foreground">
                  Read one public page, then check the text before saving.
                </p>
              </div>
              <details className="space-y-2"><summary className="cursor-pointer text-sm text-muted-foreground">Cannot fetch the page? Paste its content instead</summary><Label htmlFor="page-content">Page content (optional fallback)</Label><Textarea id="page-content" rows={8} value={pageContent} onChange={event=>{setPageContent(event.target.value);setPagePreview(null);}} placeholder="Paste the page text or HTML that should become reference knowledge."/><p className="text-xs text-muted-foreground">Leave blank to fetch the URL. If you paste text, only that text is imported and no website request is made.</p></details>
              {pagePreview&&<div className="space-y-2"><p className="text-xs text-muted-foreground">Check the extracted text against the source before approval. The agent uses saved, approved knowledge only.</p><a className="text-sm underline" href={pagePreview.url} target="_blank" rel="noreferrer">Open source page</a><p className="text-sm font-medium">{pagePreview.title} · {pagePreview.char_count.toLocaleString()} characters</p><Textarea aria-label="Fetched page preview" readOnly rows={7} value={pagePreview.text}/>{pagePreview.speakability?.length>0&&<section aria-label="Hard to read aloud" className="max-h-40 overflow-y-auto rounded border p-3"><p className="text-sm font-medium">Hard to read aloud</p><p className="text-xs text-muted-foreground">These do not stop you saving. Rewriting them helps the assistant speak clearly.</p><ul className="mt-2 space-y-2 text-sm">{pagePreview.speakability.map((issue,index)=><li key={issue.code+index}><span className="italic">“{issue.excerpt}”</span> <span className="text-muted-foreground">{issue.advice}</span></li>)}</ul></section>}<Button type="button" disabled={busy} onClick={saveWebsite}>Save as draft knowledge</Button></div>}
              {error && <p className="text-sm text-rose-600">{error}</p>}
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {busy ? 'Reading website…' : 'Fetch page for review'}
              </Button>
            </form>
            </details>
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
