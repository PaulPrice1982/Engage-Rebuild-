import { useCallback, useEffect, useState } from 'react';
import { Filter, Loader2, Search } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {useRegionalFormat} from '@/lib/RegionalContext';
import LeadDetail from './LeadDetail';
import DateWords from '@/components/ui/date-words';

const STAGES = [['new', 'New'], ['qualifying', 'Qualifying'], ['qualified', 'Qualified'], ['follow_up', 'Follow up'], ['converted', 'Converted'], ['closed', 'Closed']];
const CALLBACKS = [['none', 'No callback'], ['requested', 'Requested'], ['pending', 'Pending'], ['confirmed', 'Confirmed'], ['cancelled', 'Cancelled'], ['completed', 'Completed'], ['no_show', 'No show']];
const label = (rows, value, fallback = 'All') => (rows.find(([key]) => key === value) || [null, fallback])[1];

export default function LeadsPanel({ workspace, embedded = false }) {
 const {formatDateTime}=useRegionalFormat();
  const [items, setItems] = useState([]);
  const [counts, setCounts] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('all');
  const [callbackState, setCallbackState] = useState('all');
  const [search, setSearch] = useState('');
  const [ownerHost,setOwnerHost]=useState('');
  const [service,setService]=useState('');
  const [dateFrom,setDateFrom]=useState('');
  const [dateTo,setDateTo]=useState('');
  const [limited,setLimited]=useState(false);
  const [active, setActive] = useState(null);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const { data } = await base44.functions.invoke('manageLeadRequest', {
        workspaceId: workspace.id, action: 'list',
        stage: STAGES.some(([key]) => key === stage) ? stage : undefined,
        callbackState: CALLBACKS.some(([key]) => key === callbackState) ? callbackState : undefined,
        search: search.trim() || undefined,ownerHost:ownerHost.trim()||undefined,service:service.trim()||undefined,dateFrom:dateFrom||undefined,dateTo:dateTo||undefined,
      });
      if (data.error) throw new Error(data.error);
      setItems(data.items || []);
      setCounts(data.counts || null); setLimited(data.limited===true);
    } catch (err) {
      setError(err?.response?.data?.error || 'Leads could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [workspace.id, stage, callbackState, search, ownerHost, service, dateFrom, dateTo]);

  useEffect(() => { load(); }, [load]);

  if (active) return <LeadDetail workspace={workspace} leadId={active} onClose={() => { setActive(null); load(); }} />;

  return (
    <div className="space-y-6">
      <div>
        <h2 className={embedded ? "text-xl font-semibold" : "font-display text-3xl"}>{embedded ? "Enquiries" : "Leads"}</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">Review enquiries, assign an owner and track the next step.</p>
      </div>

      {counts && (
        <div className="grid gap-3 sm:grid-cols-4">
          {[['Identified leads', counts.identified], ['Qualified', counts.qualified], ['Callbacks requested', counts.requested], ['Callbacks confirmed', counts.confirmed]].map(([title, value]) => (
            <div key={title} className="rounded-sm border border-border p-4">
              <p className="text-xs uppercase tracking-[0.16em] text-muted-foreground">{title}</p>
              <p className="mt-2 font-heading text-2xl">{value}</p>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3 rounded-sm border border-border p-4">
        <div className="space-y-2">
          <label className="text-xs text-muted-foreground" htmlFor="lead-stage">Stage</label>
          <Select value={stage} onValueChange={setStage}>
            <SelectTrigger id="lead-stage" className="w-[190px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All stages</SelectItem>
              {STAGES.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <label className="text-xs text-muted-foreground" htmlFor="lead-callback">Callback</label>
          <Select value={callbackState} onValueChange={setCallbackState}>
            <SelectTrigger id="lead-callback" className="w-[190px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All callback states</SelectItem>
              {CALLBACKS.map(([key, text]) => <SelectItem key={key} value={key}>{text}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-[220px] flex-1 space-y-2">
          <label className="text-xs text-muted-foreground" htmlFor="lead-search">Search</label>
          <div className="flex items-center gap-2 rounded-sm border border-input px-3 py-2 focus-within:border-foreground">
            <Search className="h-4 w-4 text-muted-foreground" />
            <Input id="lead-search" className="border-0 p-0 shadow-none focus-visible:ring-0" value={search} maxLength={80} placeholder="Name, email, business or need" onChange={(event) => setSearch(event.target.value)} />
          </div>
        </div>
        <div className="space-y-2"><label className="text-xs text-muted-foreground" htmlFor="lead-owner-filter">Owner email</label><Input id="lead-owner-filter" type="email" value={ownerHost} onChange={event=>setOwnerHost(event.target.value)} placeholder="Any owner" maxLength={200}/></div>
        <div className="space-y-2"><label className="text-xs text-muted-foreground" htmlFor="lead-service-filter">Service</label><Input id="lead-service-filter" value={service} onChange={event=>setService(event.target.value)} placeholder="Any service" maxLength={80}/></div>
        <div className="space-y-2"><label className="text-xs text-muted-foreground" htmlFor="lead-date-from">Created from</label><DateWords><Input id="lead-date-from" type="date" value={dateFrom} onChange={event=>setDateFrom(event.target.value)}/></DateWords></div>
        <div className="space-y-2"><label className="text-xs text-muted-foreground" htmlFor="lead-date-to">Created to</label><DateWords><Input id="lead-date-to" type="date" value={dateTo} onChange={event=>setDateTo(event.target.value)}/></DateWords></div>
        <Button variant="ghost" onClick={()=>{setStage('all');setCallbackState('all');setSearch('');setOwnerHost('');setService('');setDateFrom('');setDateTo('');}}>Clear filters</Button>
        <Button variant="outline" onClick={load} disabled={loading}><Filter className="mr-1.5 h-4 w-4" />Refresh</Button>
      </div>

      <p className="text-xs text-muted-foreground">Totals reflect the current filters. Date filters use GMT, so in summer they run one hour behind UK time. {limited?"Showing the latest 200 matches; narrow the filters to see older leads.":""}</p>
      {error && <p role="alert" className="rounded-sm border border-destructive p-3 text-sm text-destructive">{error}</p>}
      {loading && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading leads…</p>}

      {!loading && !items.length && (
        <div className="rounded-sm border border-dashed border-border px-6 py-14 text-center">
          <p className="font-medium">No leads match this view</p>
          <p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">New enquiries appear when visitors share their details. To practise without saving leads, use Enquiry setup → Advanced enquiry questions → Test draft.</p>
        </div>
      )}

      {!loading && items.length > 0 && (
        <div className="overflow-x-auto rounded-sm border border-border">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-muted">
              <tr>
                <th className="p-4">Visitor</th><th className="p-4">Interest</th><th className="p-4">Stage</th><th className="p-4">Score</th><th className="p-4">Callback</th><th className="p-4">Owner / next action</th><th className="p-4">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {items.map((lead) => (
                <tr key={lead.id} className="border-t border-border align-top">
                  <td className="p-4">
                    <button type="button" className="text-left font-medium underline-offset-2 hover:underline" onClick={() => setActive(lead.id)}>{lead.name || 'Visitor'}</button>
                    <p className="mt-1 text-xs text-muted-foreground">{lead.email || lead.phone || 'No contact'}</p>
                    {lead.company && <p className="mt-0.5 text-xs text-muted-foreground">{lead.company}</p>}
                  </td>
                  <td className="max-w-[260px] p-4 text-muted-foreground">{lead.need || lead.product || lead.details?.slice(0, 90) || 'None'}</td>
                  <td className="p-4"><Badge variant="outline">{label(STAGES, lead.stage, 'New')}</Badge></td>
                  <td className="p-4">{Number(lead.qualification_score) || 0}{lead.qualification_reasons?.length ? <span className="ml-1 text-xs text-muted-foreground">({lead.qualification_reasons.length} signals)</span> : null}</td>
                  <td className="p-4"><Badge variant={lead.callback_state === 'confirmed' ? 'default' : 'secondary'}>{label(CALLBACKS, lead.callback_state, 'Requested')}</Badge></td>
                  <td className="max-w-[220px] p-4 text-xs"><p>{lead.owner_host_name||lead.owner_host||"Unassigned"}</p><p className="mt-1 text-muted-foreground">{lead.next_action||"No next action"}</p></td>
                  <td className="p-4 text-muted-foreground">{formatDateTime(lead.last_activity_at || lead.created_date)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}