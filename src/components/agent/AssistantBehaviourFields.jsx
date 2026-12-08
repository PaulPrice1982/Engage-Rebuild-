import VoiceNoteButton from '@/components/agent/VoiceNoteButton';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

export default function AssistantBehaviourFields({value, onChange, workspaceId, busy=false, prefix='assistant'}) {
  const set = (key, change) => onChange({...value, [key]:change},key);
  const text = (key, label, limit, description) => {
    const id = prefix+'-'+key;
    return <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-start gap-2">
        <Textarea id={id} rows={2} maxLength={limit} value={value[key] || ''} onChange={event=>set(key,event.target.value)}/>
        <VoiceNoteButton workspaceId={workspaceId} disabled={busy} onText={note=>set(key,note.slice(0,limit))}/>
      </div>
      {description&&<p className="text-xs text-muted-foreground">{description}</p>}
    </div>;
  };
  return <section aria-label="Assistant behaviour" className="space-y-4 rounded-md border p-4 sm:col-span-2">
    <h3 className="font-medium">Conversation behaviour</h3>
    {text('opening','Opening question',800,'Used when a new chat or voice conversation starts.')}
    {text('disclosure','AI disclosure',400,'Tell visitors they’re speaking with an AI assistant.')}
    <div className="flex items-start gap-2">
      <input id={prefix+'-returnToTopics'} type="checkbox" className="mt-1 h-4 w-4" checked={value.returnToTopics!==false} disabled={busy} onChange={event=>set('returnToTopics',event.target.checked)}/>
      <div className="space-y-1">
        <Label htmlFor={prefix+'-returnToTopics'}>Offer to return to earlier topics</Label>
        <p className="text-xs text-muted-foreground">When a visitor moves on to something new before an earlier enquiry is finished, the assistant answers, then offers once to go back to it. Applies to chat and voice.</p>
      </div>
    </div>
  </section>;
}
