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

      {/* v0.10: how visitors book. Each step in the conversation flow can choose differently (Conversation Web). */}
      <fieldset className="space-y-3 rounded-sm border border-border p-4 text-sm" aria-label="How visitors book">
        <legend className="px-1 font-medium">How visitors book</legend>
        <p className="text-muted-foreground">When a visitor wants an appointment, the assistant first asks your questions, then:</p>
        {[['calendar','Offer times from my calendar','The assistant shows real free times from your connected calendar and books one. Needs a live calendar (Calendar → Callback availability); until then visitors get the request form.'],
          ['callback_request','Collect details for my team','The visitor leaves their details in the chat and your team confirms a time.'],
          ['booking_link','Send my booking link','The visitor gets a button that opens your own booking page in a new tab. The click is counted as an outcome.']].map(([value,label,help])=>
          <label key={value} className="flex items-start gap-2"><input type="radio" name="booking-method" value={value} className="mt-1" checked={(meta.booking_mode_requested||meta.booking_mode||'callback_request')===value} onChange={()=>set({booking_mode:value,booking_mode_requested:value})}/><span><span className="font-medium">{label}</span><span className="block text-xs text-muted-foreground">{help}</span></span></label>)}
        {(meta.booking_mode_requested||meta.booking_mode)==='booking_link'&&<div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="bd-link">Booking page address</Label><Input id="bd-link" type="url" inputMode="url" placeholder="https://" value={meta.booking_link_url||''} maxLength={500} onChange={(event)=>set({booking_link_url:event.target.value})}/>
            {meta.booking_link_url&&!/^https:\/\/[^\s/]+\.[^\s]+/.test(meta.booking_link_url)&&<p role="alert" className="text-xs text-destructive">Use the full secure address, starting https://</p>}</div>
          <div className="space-y-1"><Label htmlFor="bd-link-label">Button wording</Label><Input id="bd-link-label" placeholder="Book your appointment" value={meta.booking_link_label||''} maxLength={60} onChange={(event)=>set({booking_link_label:event.target.value})}/></div>
        </div>}
      </fieldset>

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
