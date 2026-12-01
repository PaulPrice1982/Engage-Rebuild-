import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { consoleEntities } from '@/api/base44Client';
import WorkspaceConsole from '@/components/WorkspaceConsole';

export default function AdminWorkspace() {
  const { workspaceId } = useParams();
  const [workspace, setWorkspace] = useState(undefined);

  useEffect(() => {
    let cancelled = false;
    setWorkspace(undefined);
    consoleEntities.Workspace.get(workspaceId)
      .then((record) => {
        if (!cancelled) setWorkspace(record || null);
      })
      .catch(() => {
        if (!cancelled) setWorkspace(null);
      });
    return () => {
      cancelled = true;
    };
  }, [workspaceId]);

  if (workspace === undefined) {
    return (
      <div className="flex items-center gap-2 py-16 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading workspace…
      </div>
    );
  }

  if (workspace === null) {
    return (
      <div className="py-16">
        <p className="font-display text-3xl">That workspace is not available</p>
        <Link to="/admin/customers" className="mt-4 inline-flex items-center gap-2 font-heading text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Back to customers
        </Link>
      </div>
    );
  }

  return (
    <div>
      <Link
        to="/admin/customers"
        className="inline-flex items-center gap-2 font-heading text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> All customers
      </Link>
      <div className="mt-6">
        <WorkspaceConsole key={workspace.id} workspace={workspace} adminMode onWorkspaceChange={setWorkspace} />
      </div>
    </div>
  );
}
