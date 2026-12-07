import { useState } from 'react';
import { CalendarCheck, Link2Off, Loader2, ShieldCheck } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useToast } from '@/components/ui/use-toast';
import {formatDateTime} from '@/lib/format';

const statusLabel = (connection, provider) => {
  if (!provider?.configured) return 'Not set up for this assistant';
  if (connection.status === 'connected') return 'Connected';
  if (connection.status === 'error') return 'Needs reconnecting';
  return 'Not connected';
};

export default function HostConnectionCard({ provider, connection, busy, onReload, onTest, onDisconnect }) {
  const { toast } = useToast();
  const [connecting, setConnecting] = useState(false);
  const connected = connection.status === 'connected';

  const connect = async () => {
    if (!provider?.connectorId) return;
    setConnecting(true);
    try {
      const url = await base44.connectors.connectAppUser(provider.connectorId);
      const popup = window.open(url, '_blank');
      const timer = setInterval(() => {
        if (!popup || popup.closed) { clearInterval(timer); setConnecting(false); onReload(); }
      }, 600);
    } catch (error) {
      setConnecting(false);
      toast({ title: 'Could not start the Microsoft 365 sign-in', description: error?.message || 'Please try again.', variant: 'destructive' });
    }
  };

  return (
    <section className="rounded-sm border border-border p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-heading text-sm uppercase tracking-[0.18em] text-muted-foreground">Host calendar</h3>
          <p className="mt-2 text-sm">{provider?.name || 'Microsoft 365 / Outlook'} · {connection.host_email}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {connected && connection.account_email
              ? 'Availability and appointments stay inside ' + connection.account_email + '.'
              : 'Each host authorizes their own calendar. One host calendar is never shared with another tenant.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={connected ? 'default' : 'secondary'}>{statusLabel(connection, provider)}</Badge>
          {connection.test_passed && <Badge variant="outline"><ShieldCheck className="mr-1 h-3 w-3" />Provider tested</Badge>}
        </div>
      </div>

      {!provider?.configured && (
        <p className="mt-4 rounded-sm border border-dashed border-border p-3 text-xs text-muted-foreground">No Microsoft 365 app is registered for this assistant yet, so hosts cannot sign in. An app owner registers it once, then each host connects their own account here.</p>
      )}

      {(connection.last_error || connection.test_detail) && (
        <p className="mt-4 text-xs text-muted-foreground">
          {connection.last_error || connection.test_detail}
          {connection.tested_at ? ' · last checked ' + formatDateTime(connection.tested_at) : ''}
        </p>
      )}

      <div className="mt-5 flex flex-wrap gap-2">
        <Button size="sm" disabled={connecting || busy === 'test' || !provider?.configured} onClick={connect}>
          {connecting ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <CalendarCheck className="mr-1.5 h-4 w-4" />}
          {connected ? 'Reconnect Microsoft 365' : 'Connect Microsoft 365'}
        </Button>
        <Button size="sm" variant="outline" disabled={!connected || !!busy} onClick={onTest}>{busy === 'test' ? 'Testing…' : 'Run provider test'}</Button>
        <Button size="sm" variant="ghost" disabled={!connected || !!busy} onClick={onDisconnect}><Link2Off className="mr-1.5 h-4 w-4" />Disconnect</Button>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">The provider test reads existing appointments and creates, updates and removes a test appointment, so booking can be trusted before visitors use it.</p>
    </section>
  );
}