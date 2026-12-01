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

const TEXT_FILE = /\.(txt|md|markdown|csv|json|html?)$/i;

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
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [pageContent, setPageContent] = useState('');
  const [pagePreview,setPagePreview]=useState(null);
  

  const reset = () => {
    setTab('url');
    setTitle('');
    setContent('');
    setFile(null);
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
      await base44.functions.invoke('ingestText', { workspaceId: workspace.id, title, content });
      finish('Text imported — review and approve it to go live');
    } catch (err) {
      setError(readError(err));
      setBusy(false);
    }
  };

  const submitFile = async (event) => {
    event.preventDefault();
    if (!file) {
      setError('Choose a file first.');
      return;
    }
    setError('');
    if (file.size > 10 * 1024 * 1024) { setError('Use a file smaller than 10 MB. Split larger documents before uploading.'); return; }
    if (!/\.(pdf|txt|md|markdown|csv|json|html?|docx)$/i.test(file.name)) { setError('Use a PDF, Word, text, CSV, JSON or HTML file.'); return; }
    setBusy(true);
    try {
      if (TEXT_FILE.test(file.name)) {
        const text = await file.text();
        await base44.functions.invoke('ingestText', {
          workspaceId: workspace.id,
          title: title || file.name,
          content: text,
          type: 'document',
          fileName: file.name,
        });
      } else {
        const form = new FormData();
        form.set('workspaceId', workspace.id);
        form.set('title', title || file.name);
        form.set('file', file);
        await base44.functions.invoke('ingestDocument', form);
      }
      finish('Document imported — review and approve it to go live');
    } catch (err) {
      setError(readError(err));
      setBusy(false);
    }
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

  const saveWebsite=async()=>{setBusy(true);setError('');try{await base44.functions.invoke('ingestWebsite',{workspaceId:workspace.id,url:pagePreview.url,title:pagePreview.title,content:pagePreview.text});finish('Website page imported — review and approve it to go live');}catch(err){setError(readError(err));setBusy(false);}};

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy&&!websiteBusy) { onOpenChange(next); if (!next) reset(); } }}>
      <DialogContent className="max-h-[90dvh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-display text-2xl font-normal">Add knowledge</DialogTitle>
          <DialogDescription>
            Import website pages, upload a file or paste text.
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
                <Label htmlFor="source-file">Document</Label>
                <Input
                  id="source-file"
                  type="file"
                  accept=".pdf,.txt,.md,.markdown,.csv,.json,.html,.docx"
                  onChange={(event) => setFile(event.target.files?.[0] || null)}
                />
                <p className="text-xs text-muted-foreground">
                  PDF, Word, text, CSV or HTML. Files are kept private to your workspace.
                </p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="source-file-title">Title (optional)</Label>
                <Input
                  id="source-file-title"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder={file?.name || 'Product catalogue 2026'}
                />
              </div>
              {error && <p className="text-sm text-rose-600">{error}</p>}
              <Button type="submit" disabled={busy} className="w-full sm:w-auto">
                {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
                {busy ? 'Reading and indexing…' : 'Import for review'}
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
