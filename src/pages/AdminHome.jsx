import TelemetryDashboard from '@/components/TelemetryDashboard';
import PlatformControlsPanel from '@/components/admin/PlatformControlsPanel';
import {PlatformSwitchCard} from '@/components/AssistantSwitch';
import GuidanceRetirementPanel from '@/components/admin/GuidanceRetirementPanel';
import UsageAlertFlags from '@/components/admin/UsageAlertFlags';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { base44, consoleEntities } from '@/api/base44Client';
import { money } from '@/lib/billingFormat';
import StatCard from '@/components/StatCard';
import StatusPill from '@/components/StatusPill';
import { formatDate } from '@/lib/format';

export default function AdminHome() {
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');
  const [customers, setCustomers] = useState([]);
  // v0.7 billing: monthly and annual recurring revenue from active plans, per plan currency (never converted).
  const [revenue, setRevenue] = useState(null);
  useEffect(() => {
    let live = true;
    base44.functions.invoke('manageBilling', { action: 'platform' }).then(({ data }) => { if (live) setRevenue(data?.revenue || null); }).catch(() => { if (live) setRevenue({ error: true }); });
    return () => { live = false; };
  }, []);
  const perCurrency = (values) => { const entries = Object.entries(values || {}); return entries.length ? entries.map(([currency, amount]) => money(amount, currency)).join(' · ') : money(0, 'GBP'); };

  useEffect(() => {
    let cancelled = false;

    (async () => {
      const [workspaces, live, sources, convos, messages] = await Promise.all([
        consoleEntities.Workspace.count({customer_state:{$ne:'deleted'}}),
        consoleEntities.Workspace.count({ status: 'active' }),
        consoleEntities.KnowledgeSource.count(),
        consoleEntities.Conversation.count(),
        consoleEntities.Message.count(),
      ]);
      if (cancelled) return;
      setStats({ workspaces, live, sources, convos, messages });

      const wsResult = await consoleEntities.Workspace.filter({customer_state:{$ne:'deleted'}}, {sort:'-created_date',limit:5});
      const wsList = Array.isArray(wsResult) ? wsResult : wsResult.items || [];
      if (cancelled) return;
      setCustomers(wsList);

    })().catch(() => { if (!cancelled) setError('The overview could not be loaded. Please refresh and try again.'); });

    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div>
      <div className="border-b border-border pb-6">
        <p className="font-heading text-[11px] uppercase tracking-[0.24em] text-muted-foreground">Command centre</p>
        <h1 className="mt-2 font-display text-4xl leading-tight text-foreground">Overview</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Manage customers and review agent performance.
        </p>
      </div>

      {/* v0.7 staff e2e: the platform kill switch sits at the top of Overview, before the figures, so it is found at once.
          Its confirmation is unchanged (components/AssistantSwitch.jsx). */}
      <section className="mt-6" aria-label="Platform kill switch"><PlatformSwitchCard/></section>
      {error && <p role="alert" className="mt-6 text-sm">{error}</p>}
      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Customers" value={stats?.workspaces}  />
        <StatCard label="Live assistants" value={stats?.live}  />
        <StatCard label="Knowledge sources" value={stats?.sources}  />
        <StatCard label="Conversations" value={stats?.convos} hint={`${stats?.messages ?? 0} messages exchanged`} />
        <StatCard label="MRR" value={revenue && !revenue.error ? perCurrency(revenue.mrr) : undefined} hint={revenue?.error ? 'Revenue could not be loaded' : `${revenue?.active ?? 0} active plans, ex VAT`} />
        <StatCard label="ARR" value={revenue && !revenue.error ? perCurrency(revenue.arr) : undefined} hint="MRR x 12, per plan currency" />
      </div>

      <div className="mt-8"><UsageAlertFlags/></div>
      <div className="mt-8"><TelemetryDashboard platform/></div>
      <div className="mt-8"><PlatformControlsPanel/></div>
      <div className="mt-8"><GuidanceRetirementPanel/></div>
      <div className="mt-10 grid gap-10 ">
        <section>
          <div className="flex items-center justify-between">
            <h2 className="font-heading text-sm font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Latest customers
            </h2>
            <Link to="/admin/customers" className="font-heading text-xs text-muted-foreground hover:text-foreground">
              All customers
            </Link>
          </div>
          <ul className="mt-4 divide-y divide-border border-y border-border">
            {customers.length === 0 && (
              <li className="py-6 text-sm text-muted-foreground">No customers yet. Create the first workspace.</li>
            )}
            {customers.map((customer) => (
              <li key={customer.id} className="flex items-center gap-4 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-heading text-sm font-medium">{customer.business_name}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {customer.owner_email} · added {formatDate(customer.created_date)}
                  </p>
                </div>
                <StatusPill status={customer.status} label={customer.status === 'active' ? 'Live' : 'Paused'} />
                <Link
                  to={`/admin/customers/${customer.id}`}
                  aria-label={`Open ${customer.business_name}`}
                  className="inline-flex h-6 w-6 items-center justify-center text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ArrowUpRight className="h-4 w-4" />
                </Link>
              </li>
            ))}
          </ul>
        </section>


      </div>
    </div>
  );
}