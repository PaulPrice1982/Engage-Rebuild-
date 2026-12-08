import {randomId} from '@/lib/randomId';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';

const blank = {
  key: '', label: '', wording: '', answer_type: 'text', choices: [], required_mode: 'optional', ask_when: [],
  target_field: '', priority: 50, order: 0, enabled: true, skip_when_known: true, collect_in_form: false,
  help_text: '', supporting_answer:'', routing_tags: [], qualification_percent:0, score_points: 0, score_values: [],
};

const lines = (value) => String(value || '').split('\n').map((item) => item.trim()).filter(Boolean);

export default function QuestionEditorDialog({ open, question, answerTypes, targetFields, onOpenChange, onSave }) {
  const [form, setForm] = useState(blank);
  const [choices, setChoices] = useState('');
  const [conditions, setConditions] = useState('');
  const [scoreValues, setScoreValues] = useState('');

  useEffect(() => {
    if (!open) return;
    const next = { ...blank, ...(question || {}) };
    if(!next.key)next.key='question_'+randomId().replaceAll('-','').slice(0,24);
    setForm(next);
    setChoices((next.choices || []).join('\n'));
    setConditions((next.ask_when || []).join('\n'));
    setScoreValues((next.score_values || []).join(', '));
  }, [open, question]);

  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));
  const isChoice = ['single_choice', 'multi_choice'].includes(form.answer_type);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{question?.key ? 'Edit question' : 'Add a question'}</DialogTitle>
          <DialogDescription>Choose the question and how visitors can answer it.</DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="q-label">Admin label</Label>
            <Input id="q-label" value={form.label} maxLength={80} onChange={(event) => set({ label: event.target.value })} placeholder="Intended use" />
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="q-wording">Question the visitor sees</Label>
          <Textarea id="q-wording" rows={2} maxLength={300} value={form.wording} onChange={(event) => set({ wording: event.target.value })} placeholder="What would you mainly use it for?" />
          <p className="text-xs text-muted-foreground">{(form.wording || '').length} of 300 characters.</p>
        </div>

        <div className="space-y-2"><Label htmlFor="q-supporting">Supporting answer or information</Label><Textarea id="q-supporting" rows={4} maxLength={800} value={form.supporting_answer||''} onChange={event=>set({supporting_answer:event.target.value})} placeholder="Optional approved information the assistant can use alongside your main Knowledge sources."/><p className="text-xs text-muted-foreground">Published answers become secondary knowledge. Keep facts accurate. Up to 800 characters.</p></div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Answer type</Label>
            <Select value={form.answer_type} onValueChange={(value) => set({ answer_type: value })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{answerTypes.map((type) => <SelectItem key={type} value={type}>{type.replace(/_/g, ' ')}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label>When is it needed?</Label>
            <Select value={form.required_mode} onValueChange={(value) => set({ required_mode: value })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="optional">Optional</SelectItem>
                <SelectItem value="required_qualification">Required for qualification</SelectItem>
                <SelectItem value="required_booking">Required for booking</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        {form.candidate&&<div className="space-y-3"><p className="text-sm text-muted-foreground">{form.sector} · {form.topic} · {form.conversation_purpose}</p><Label htmlFor="q-when-useful">Ask when</Label><Textarea id="q-when-useful" rows={2} maxLength={800} value={form.ask_when_text||''} onChange={event=>set({ask_when_text:event.target.value})}/><Label htmlFor="q-guidance">Usage guidance</Label><Textarea id="q-guidance" rows={4} maxLength={2000} value={form.guidance_text||''} onChange={event=>set({guidance_text:event.target.value})}/><p className="text-xs text-muted-foreground">Listen for: {form.answer_hint}. Sources: {form.source_keys}.</p></div>}
        {isChoice && (
          <div className="space-y-2">
            <Label htmlFor="q-choices">Choices</Label>
            <Textarea id="q-choices" rows={4} value={choices} onChange={(event) => setChoices(event.target.value)} placeholder={'exploring|Just exploring\ncomparing|Comparing options'} />
            <p className="text-xs text-muted-foreground">One per line. Use value|label to keep a stable value with friendlier wording.</p>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label>Record field</Label>
            <Select value={form.target_field || 'none'} onValueChange={(value) => set({ target_field: value === 'none' ? '' : value })}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Not stored on the lead</SelectItem>
                {targetFields.map((field) => <SelectItem key={field} value={field}>{field.replace(/_/g, ' ')}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="q-conditions">Ask only when</Label>
            <Textarea id="q-conditions" rows={2} value={conditions} onChange={(event) => setConditions(event.target.value)} placeholder="handoff_interest:yes" />
            <p className="text-xs text-muted-foreground">One condition per line: answer_key:value, or :answered / :not_answered.</p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div className="space-y-2">
            <Label htmlFor="q-priority">Priority</Label>
            <Input id="q-priority" type="number" min={0} max={100} value={form.priority} onChange={(event) => set({ priority: Number(event.target.value) })} />
            <p className="text-xs text-muted-foreground">Higher is asked sooner.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="q-score">Qualification contribution (%)</Label><p className="text-xs text-muted-foreground">Contribution to the lead’s qualification percentage. Enabled questions must total no more than 100%. Contact fields and callback interest do not count.</p>
            <Input id="q-score" type="number" min={0} max={100} step={0.01} value={form.qualification_percent||0} onChange={(event) => set({ qualification_percent: Number(event.target.value) })} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="q-scorevalues">Qualifying answers</Label>
            <Input id="q-scorevalues" value={scoreValues} onChange={(event) => setScoreValues(event.target.value)} placeholder="comparing, ready" />
            <p className="text-xs text-muted-foreground">Leave empty to qualify any valid answer.</p>
          </div>
        </div>

        <div className="space-y-2">
          <Label htmlFor="q-help">Why we ask (optional)</Label>
          <Input id="q-help" value={form.help_text} maxLength={400} onChange={(event) => set({ help_text: event.target.value })} placeholder="Used to prepare the specialist." />
        </div>

        <div className="space-y-3 rounded-sm border border-border p-4">
          <label className="flex items-start gap-3 text-sm">
            <Checkbox checked={form.enabled !== false} onCheckedChange={(value) => set({ enabled: value === true })} />
            <span>Ask this question<small className="block text-xs text-muted-foreground">Disabled questions stay in the bank but are never asked.</small></span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox checked={form.skip_when_known !== false} onCheckedChange={(value) => set({ skip_when_known: value === true })} />
            <span>Skip when the visitor has already answered<small className="block text-xs text-muted-foreground">Answers from the conversation are kept, including any correction.</small></span>
          </label>
          <label className="flex items-start gap-3 text-sm">
            <Checkbox checked={form.collect_in_form === true} onCheckedChange={(value) => set({ collect_in_form: value === true })} />
            <span>Collect in the callback form instead<small className="block text-xs text-muted-foreground">Used for name, email, callback number and time zone.</small></span>
          </label>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button
            onClick={() => onSave({ ...form, choices: lines(choices), ask_when: lines(conditions), score_values: lines(scoreValues.replace(/,/g, '\n')) })}
            disabled={!form.key || !form.wording}
          >
            Save question
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}