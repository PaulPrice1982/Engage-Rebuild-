import VoiceNoteButton from '@/components/agent/VoiceNoteButton';
import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/use-toast';

const EMPTY = {
  sector: 'other',
  agent_instructions: '',
  sector_script: '',
};

export default function AgentInstructionsPanel({ workspace, onWorkspaceChange, enquiry = false }) {
  const { toast } = useToast();
  const [sectors, setSectors] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setError('');
    base44.functions.invoke('getWorkspaceData', { workspaceId: workspace.id, action: 'profile' }).then((response) => {
      const data = response?.data ?? response;
      if (cancelled) return;
      setSectors(data.sectors || []);
    }).catch(() => {
      if (!cancelled) setError('The agent profile could not be loaded. Refresh to retry.');
    });
    return () => { cancelled = true; };
  }, [workspace.id]);

  useEffect(() => {
    setForm({
      sector: workspace.sector || 'other',
      agent_instructions: workspace.agent_instructions || '',
      sector_script: workspace.sector_script || '',
    });
  }, [workspace]);

  const template = sectors.find((item) => item.key === form.sector);

  const save = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const response = await base44.functions.invoke('updateAgentSettings', { workspaceId: workspace.id, settings: enquiry ? {agent_instructions: form.agent_instructions, sector_script: form.sector_script} : {sector: form.sector} });
      const data = response?.data ?? response;
      if (data.error) throw new Error(data.error);
      onWorkspaceChange?.(data.workspace || { ...workspace, ...form });
      toast({ title: 'Agent profile saved' });
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={enquiry ? "space-y-6 rounded-sm border border-border bg-card p-5 md:p-6" : "mt-10 max-w-3xl space-y-6 border-t border-border pt-10"}>
      <form onSubmit={save} className="space-y-5">
        <div>
          <h2 className="font-heading text-lg font-semibold tracking-tight">{enquiry ? 'Conversation guidance' : 'Language and sector'}</h2>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {enquiry ? 'Set how your assistant qualifies enquiries and offers the next step.' : 'Choose your business sector.'}
          </p>
        </div>

        {!enquiry && <>
        <div className="space-y-2">
          <Label htmlFor="sector">Business sector</Label>
          <Select value={form.sector || 'other'} onValueChange={(value) => setForm((prev) => ({ ...prev, sector: value }))}>
            <SelectTrigger id="sector"><SelectValue /></SelectTrigger>
            <SelectContent>
              {sectors.map((item) => <SelectItem key={item.key} value={item.key}>{item.label}</SelectItem>)}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            {template ? template.summary : 'Choose a sector for a suggested style and script.'}
          </p>
        </div>

        </>}
        {enquiry && <>
        <p className="text-xs text-muted-foreground">Add facts in Knowledge. These instructions guide style and follow-up questions.</p>
        <div className="space-y-2">
          <Label htmlFor="agent_instructions">Style and boundaries</Label>
          <div className="flex items-start gap-2"><Textarea
            maxLength={4000}
            id="agent_instructions"
            rows={6}
            value={form.agent_instructions}
            onChange={(event) => setForm((prev) => ({ ...prev, agent_instructions: event.target.value }))}
            placeholder="You are the senior client assistant for a Bristol law firm. Introduce yourself as Priya. Be warm but precise. Never guess at fee levels. Always offer a consultation before the conversation ends."
          /><VoiceNoteButton workspaceId={workspace.id} disabled={busy} onText={text=>setForm(prev=>({...prev,agent_instructions:[prev.agent_instructions,text].filter(Boolean).join('\n')}))}/></div>
          <p className="text-xs text-muted-foreground">Up to 4,000 characters.</p>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Label htmlFor="sector_script">Sales or business script</Label>
            {template && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setForm((prev) => ({ ...prev, sector_script: template.script }))}>
                Use the {template.label} template
              </Button>
            )}
          </div>
          <div className="flex items-start gap-2"><Textarea
            maxLength={4000}
            id="sector_script"
            rows={8}
            value={form.sector_script}
            onChange={(event) => setForm((prev) => ({ ...prev, sector_script: event.target.value }))}
            placeholder="The step-by-step script your assistant should follow."
          /><VoiceNoteButton workspaceId={workspace.id} disabled={busy} onText={text=>setForm(prev=>({...prev,sector_script:[prev.sector_script,text].filter(Boolean).join('\n')}))}/></div>
          <p className="text-xs text-muted-foreground">Put each follow-up question on a separate line, ending with a question mark.</p>
        </div>

        </>}

        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? 'Saving…' : enquiry ? 'Save guidance' : 'Save language and sector'}</Button>
      </form>


    </div>
  );
}
