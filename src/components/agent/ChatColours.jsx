// Build six (chat colours): the banner, banner text, background and text colours on the assistant's appearance screen,
// with a live contrast check and a preview of the chat panel. The rule and the suggested colours come from
// server/shared/widget-colours.mjs, the same code the API uses to refuse a failing combination and the chat uses to
// draw it, so what the preview shows is what visitors see.
import { useState } from 'react';
import { ArrowUp, Mic, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CHAT_BACKGROUND, DEFAULT_TEXT, colourProblems, contrast, validColour } from '../../../server/shared/widget-colours.mjs';
import { widgetTheme } from '@/components/widget/branding';
import '@/components/widget/branding.css';

export const CHAT_COLOUR_FIELDS = [
  { field: 'banner_colour', label: 'Banner colour', help: 'The bar across the top of the chat. Not set: the chat background with a line in your widget colour.', fallback: () => CHAT_BACKGROUND },
  { field: 'banner_text_colour', label: 'Banner text colour (optional)', help: 'Not set: white or navy, whichever is easier to read on the banner.', fallback: theme => theme.banner?.text || DEFAULT_TEXT, needs: 'banner_colour' },
  { field: 'background_colour', label: 'Background colour', help: 'Behind the conversation.', fallback: () => CHAT_BACKGROUND },
  { field: 'text_colour', label: 'Text colour', help: 'The assistant\'s messages and the chat\'s general text.', fallback: theme => theme.chat.text },
];

function ColourField({ spec, value, theme, disabled, onChange }) {
  // Build six fix (15/12/2026): the text box follows a new value in the same render (Reset to default, a suggested
  // colour, a saved setting). It followed in an effect after the screen had updated, so for a moment the box still
  // showed the old colour and a read straight after Reset to default could see it.
  const [draft, setDraft] = useState(value);
  const [shownFor, setShownFor] = useState(value);
  if (value !== shownFor) { setShownFor(value); setDraft(value); }
  const id = 'chat_' + spec.field, shown = value || spec.fallback(theme);
  const typed = draft.trim(), invalid = typed !== '' && !validColour(typed);
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id + '_hex'}>{spec.label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        <input id={id} type="color" aria-label={spec.label + ' picker'} value={shown.toLowerCase()} disabled={disabled} onChange={event => onChange(event.target.value.toUpperCase())} className="h-10 w-12 cursor-pointer rounded-md border bg-background p-1" />
        <Input id={id + '_hex'} value={draft} disabled={disabled} placeholder="Not set" aria-invalid={invalid ? 'true' : undefined} aria-describedby={id + '_help'} className="w-36 font-mono" maxLength={7}
          onChange={event => { const next = event.target.value; setDraft(next); const clean = next.trim(); if (clean === '' || validColour(clean)) onChange(clean.toUpperCase()); }} />
        <Button type="button" variant="ghost" size="sm" disabled={disabled || !value} onClick={() => onChange('')}>Reset to default</Button>
      </div>
      <p id={id + '_help'} className="text-xs text-muted-foreground">{invalid ? <span role="alert" className="text-rose-700">Enter a colour as # followed by six letters or numbers, such as #1F7A4D.</span> : spec.help}</p>
    </div>
  );
}

// The preview: the chat panel drawn with the same theme variables and branding.css rules as the visitor chat.
export function ChatPreview({ accent, colours, logo, agentName, businessName, voice = true }) {
  const theme = widgetTheme(accent, Object.fromEntries(Object.entries(colours).filter(([, value]) => value)));
  return (
    <div aria-label="Chat preview" role="img" className="w-full max-w-[340px] overflow-hidden rounded-2xl border shadow-md">
      <div className={'kb-branded flex flex-col bg-background' + (theme.edge ? ' kb-pale' : '')} style={theme.style} data-banner={theme.banner ? theme.banner.fill : undefined} data-chat-background={theme.chat.requestedBackground || undefined} data-preview-chat="">
        <div style={{ borderTop: '3px solid ' + (theme.banner?.fill || theme.requested || theme.accent) }} className="kb-head flex items-center gap-3 border-b border-border bg-background px-4 py-3" data-preview-banner="">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary"><img src={logo} alt="" className="h-9 w-9 rounded-full bg-white object-contain" /></span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight text-foreground">{agentName || 'Assistant'}</p>
            <p className="truncate text-xs text-muted-foreground">{(businessName || 'Your business') + ' · AI assistant'}</p>
          </div>
          <span className="flex h-8 w-8 items-center justify-center text-muted-foreground"><X className="h-4 w-4" /></span>
        </div>
        <div className="kb-history space-y-3 px-4 py-4">
          <div className="flex items-start gap-2">
            <img src={logo} alt="" className="mt-0.5 h-7 w-7 shrink-0 rounded-full border border-border bg-white object-contain" />
            <div className="max-w-[86%] rounded-lg rounded-bl-sm bg-muted px-3.5 py-2.5 text-sm leading-relaxed text-foreground" data-preview-assistant="">Hello. Our opening hours are on <span className="underline" style={{ color: 'var(--kb-link)' }} data-preview-link="">our contact page</span>.</div>
          </div>
          <div className="flex justify-end"><div className="max-w-[86%] rounded-lg rounded-br-sm bg-primary px-3.5 py-2.5 text-sm leading-relaxed text-primary-foreground" data-preview-visitor="">Can I book an appointment?</div></div>
        </div>
        {voice && <div className="mx-4 mb-2"><span className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground"><Mic className="h-4 w-4" />Start voice conversation</span></div>}
        <div className="border-t border-border px-4 py-3">
          <div className="flex items-center gap-2 rounded-md border border-input px-3 py-2"><span className="flex-1 text-sm text-muted-foreground">Ask a question…</span><span className="flex h-8 w-8 items-center justify-center rounded-sm bg-primary text-primary-foreground"><ArrowUp className="h-3.5 w-3.5" /></span></div>
          <p className="mt-2 text-center text-xs text-muted-foreground">AI assistant · Approved knowledge · Privacy</p>
        </div>
      </div>
    </div>
  );
}

// The colour fields, the contrast check and the preview. `values` holds the four fields ('' = not set).
export default function ChatColours({ values, accent, logo, agentName, businessName, disabled, onChange }) {
  const set = Object.fromEntries(Object.entries(values).filter(([, value]) => value));
  const theme = widgetTheme(accent, set);
  const problems = colourProblems(values);
  const textRatio = Math.min(contrast(theme.chat.text, theme.chat.background), contrast(theme.chat.text, theme.chat.surface));
  const bannerRatio = theme.banner ? contrast(theme.banner.fill, theme.banner.text) : 0;
  return (
    <section aria-labelledby="chat-colours-title" className="space-y-4 rounded-md border p-4" data-chat-colours="">
      <div>
        <h4 id="chat-colours-title" className="text-sm font-semibold">Chat colours</h4>
        <p className="mt-1 text-xs text-muted-foreground">Match the chat to your brand. Colours you leave unset keep the standard look. Text visitors read must reach WCAG AA contrast (4.5:1), so a combination that fails cannot be saved.</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          {CHAT_COLOUR_FIELDS.map(spec => (!spec.needs || values[spec.needs]) && <ColourField key={spec.field} spec={spec} value={values[spec.field] || ''} theme={theme} disabled={disabled} onChange={value => onChange(spec.field, value)} />)}
          <div role="status" aria-live="polite" className="space-y-1 text-xs" data-contrast-check="">
            {problems.length === 0 && <p className="text-emerald-800">Contrast check passed: text on the background {textRatio.toFixed(2)}:1{theme.banner ? ', banner text ' + bannerRatio.toFixed(2) + ':1' : ''} (WCAG AA needs 4.5:1).</p>}
            {theme.banner?.adjusted && <p className="text-muted-foreground">White or navy text cannot reach 4.5:1 on this banner colour, so the chat shows the banner slightly darker ({theme.banner.fill}).</p>}
          </div>
          {problems.map(problem => (
            <div key={problem.field} role="alert" className="flex flex-wrap items-center gap-2 rounded-md border border-rose-300 bg-rose-50 p-2 text-xs text-rose-800" data-contrast-problem={problem.field}>
              <span className="min-w-0 flex-1">{problem.message}</span>
              <span className="flex items-center gap-1"><span aria-hidden="true" className="inline-block h-4 w-4 rounded border" style={{ background: problem.suggestion }} />{problem.suggestion}</span>
              <Button type="button" size="sm" variant="outline" disabled={disabled} onClick={() => onChange(problem.field, problem.suggestion)}>Use suggested colour</Button>
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <p className="text-xs font-medium">Preview</p>
          <ChatPreview accent={accent} colours={set} logo={logo} agentName={agentName} businessName={businessName} />
          <p className="text-xs text-muted-foreground">This is how the chat looks on your website. Your logo still comes from the Logo setting above.</p>
        </div>
      </div>
    </section>
  );
}
