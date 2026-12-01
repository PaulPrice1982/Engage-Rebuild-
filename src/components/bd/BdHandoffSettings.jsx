import TeamHandoverEditor from './TeamHandoverEditor';
import { CalendarClock, ShieldCheck } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

export default function BdHandoffSettings({ meta, onChange, onSaveTeam }) {
  const set = (patch) => onChange({ ...meta, ...patch });
  return (
    <div className="space-y-6">
      <div>
        <h3 className="font-heading text-base font-semibold">Handoff rules</h3>
        <p className="mt-1 text-sm text-muted-foreground">Choose who handles enquiries.</p>
      </div>

      <TeamHandoverEditor value={meta.team_handover} onChange={onSaveTeam||((team_handover)=>set({team_handover}))}/>

      <div className="space-y-2">
        <Label htmlFor="bd-service">Service name</Label>
        <Input id="bd-service" value={meta.service_label || ''} maxLength={80} onChange={(event) => set({ service_label: event.target.value })} placeholder="specialist callback" />
      </div>

      <div className="space-y-3 rounded-sm border border-border p-4 text-sm">
        <p className="flex items-center gap-2 font-medium"><CalendarClock className="h-4 w-4" />Live availability</p>
        <p className="text-muted-foreground">
          Set the calendar provider, duration and availability in Calendar → Callback availability.
        </p>
        <p className="flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" />Visitors review their details and explicitly confirm. A scheduled callback is shown only after its calendar reservation is verified.</p>
      </div>
    </div>
  );
}
