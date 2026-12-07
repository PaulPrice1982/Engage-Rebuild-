import { CircleCheck, History, RotateCcw, Send, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {formatDateTime} from '@/lib/format';

export default function BdPublishPanel({ data, busy, onPublish, onRollback }) {
  const { validation, published, history, draftChanged } = data;
  return (
    <div className="space-y-8">
      <div>
        <h3 className="font-heading text-base font-semibold">Publish and history</h3>
        <p className="mt-1 text-sm text-muted-foreground">Publishing writes an immutable version and activates it for new conversations. Sessions already running keep the version they started with.</p>
      </div>

      <div className="rounded-sm border border-border p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-medium">{published ? 'Published version ' + published.meta.version : 'Nothing published yet'}</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {published
                ? 'Published by ' + (published.meta.published_by || 'a customer admin') + (published.meta.published_at ? ' on ' + formatDateTime(published.meta.published_at) : '')
                : 'The assistant asks no qualification questions until a version is published.'}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {draftChanged && <Badge variant="secondary">Unpublished changes</Badge>}
            <Button onClick={onPublish} disabled={busy || validation.errors.length > 0}><Send className="mr-1.5 h-4 w-4" />{busy ? 'Publishing…' : 'Publish draft'}</Button>
          </div>
        </div>

        {validation.errors.length > 0 && (
          <div className="mt-5 rounded-sm border border-destructive p-4">
            <p className="flex items-center gap-2 text-sm font-medium text-destructive"><TriangleAlert className="h-4 w-4" />Resolve these before publishing</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-destructive">{validation.errors.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        )}
        {validation.warnings.length > 0 && (
          <div className="mt-5 rounded-sm border border-border bg-muted/40 p-4">
            <p className="flex items-center gap-2 text-sm font-medium"><TriangleAlert className="h-4 w-4" />Worth knowing</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">{validation.warnings.map((item) => <li key={item}>{item}</li>)}</ul>
          </div>
        )}
        {!validation.errors.length && <p className="mt-5 flex items-center gap-2 text-sm text-emerald-700"><CircleCheck className="h-4 w-4" />Ready to publish. Warnings are recorded with the version.</p>}
      </div>

      <div>
        <p className="flex items-center gap-2 font-medium"><History className="h-4 w-4" />Earlier versions</p>
        {history.length ? (
          <div className="mt-4 rounded-sm border border-border divide-y divide-border">
            {history.map((version) => (
              <div key={version.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="text-sm font-medium">Version {version.version} {version.status === 'published' ? '· live' : '· retired'}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {version.published_by || 'customer admin'}{version.published_at ? ' · ' + formatDateTime(version.published_at) : ''}
                    {version.rolled_back_from ? ' · restored from version ' + version.rolled_back_from : ''}
                  </p>
                  {version.warnings?.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Published with {version.warnings.length} warning{version.warnings.length === 1 ? '' : 's'}.</p>}
                </div>
                {version.status !== 'published' && (
                  <Button variant="outline" size="sm" disabled={busy} onClick={() => onRollback(version.version)}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Restore this version</Button>
                )}
              </div>
            ))}
          </div>
        ) : <p className="mt-3 text-sm text-muted-foreground">No published versions yet.</p>}
      </div>
    </div>
  );
}