import { useCallback, useEffect, useState } from 'react';
import { Eye, Info, Loader2, Pencil, Plus, Power, Trash2 } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

// v0.7 Proactive messages (Growth group). Messages the assistant shows on the business's website when a visitor matches
// conditions, like Tidio Flows, LiveChat Campaigns and Qualified greetings. Every action calls manageProactiveMessages.
// Conditions are evaluated in the visitor's browser by the embed script; this page only edits the settings.
const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const BLANK = { name: '', enabled: false, priority: 10, text_a: '', text_b: '', ab_test: false, quick_replies: [], journey_route: '', voice_invite: false, match: 'all', conditions: [{ type: 'time_on_page', op: 'gte', value: 10 }], once_per_visitor: false, once_per_session: true, cooldown_days: 0, template_key: '' };
const percent = (part, whole) => whole ? Math.round((part / whole) * 100) + '%' : '0%';

// Fills the personalisation tokens with sample values for the preview.
export function previewText(text, { businessName = '', pageTitle = 'Your page title', firstName = 'Sam' } = {}) {
  return String(text || '').replace(/\{\{\s*(page_title|business_name|first_name)\s*(?:\|([^}]*))?\}\}/g, (_m, name, fallback) => {
    const value = name === 'page_title' ? pageTitle : name === 'business_name' ? businessName : firstName;
    return value || String(fallback || '').trim();
  });
}

// One plain sentence per condition, for the list and the editor.
export function describeCondition(rule, state) {
  const spec = state?.conditions?.[rule.type];
  if (!spec) return 'Unknown condition';
  const op = state.operators?.[rule.op] || rule.op;
  if (spec.value === 'none') return spec.label;
  if (rule.op === 'present') return spec.label + ' ' + op;
  const value = Array.isArray(spec.value) ? (state.values?.[rule.value] || rule.value) : '"' + rule.value + '"';
  return spec.label + ' ' + op + ' ' + (spec.value === 'number' ? rule.value : value);
}

function ConditionRow({ rule, index, state, onChange, onRemove, disabled }) {
  const spec = state.conditions[rule.type] || {};
  const types = Object.entries(state.conditions);
  const change = (patch) => onChange(index, { ...rule, ...patch });
  return (
    <div className="ep-condition flex flex-wrap items-center gap-2">
      <select className="ep-field" aria-label={'Condition ' + (index + 1)} value={rule.type} disabled={disabled}
        onChange={(e) => { const next = state.conditions[e.target.value]; change({ type: e.target.value, op: next.ops[0], value: Array.isArray(next.value) ? next.value[0] : next.value === 'number' ? 10 : '' }); }}>
        {types.map(([key, item]) => <option key={key} value={key}>{item.group}: {item.label}</option>)}
      </select>
      {spec.ops?.length > 1 && (
        <select className="ep-field" aria-label={'How condition ' + (index + 1) + ' is compared'} value={rule.op} disabled={disabled} onChange={(e) => change({ op: e.target.value })}>
          {spec.ops.map((op) => <option key={op} value={op}>{state.operators[op] || op}</option>)}
        </select>
      )}
      {Array.isArray(spec.value) && (
        <select className="ep-field" aria-label={'Value for condition ' + (index + 1)} value={rule.value} disabled={disabled} onChange={(e) => change({ value: e.target.value })}>
          {spec.value.map((value) => <option key={value} value={value}>{state.values[value] || value}</option>)}
        </select>
      )}
      {spec.value === 'number' && <input className="ep-field w-24" type="number" min="0" max={spec.max} aria-label={'Value for condition ' + (index + 1)} value={rule.value} disabled={disabled} onChange={(e) => change({ value: e.target.value })} />}
      {spec.value === 'text' && rule.op !== 'present' && <input className="ep-field" type="text" maxLength={200} aria-label={'Value for condition ' + (index + 1)} value={rule.value} disabled={disabled} onChange={(e) => change({ value: e.target.value })} placeholder={rule.op === 'pattern' ? 'For example /blog/*' : ''} />}
      <Button size="sm" variant="ghost" disabled={disabled} onClick={() => onRemove(index)} aria-label={'Remove condition ' + (index + 1)}>Remove</Button>
    </div>
  );
}

function Editor({ draft, setDraft, state, busy, onSave, onCancel }) {
  const set = (key, value) => setDraft({ ...draft, [key]: value });
  const conditions = draft.conditions || [];
  const replies = Array.isArray(draft.quick_replies) ? draft.quick_replies.join('\n') : String(draft.quick_replies || '');
  return (
    <section className="ep-row-edit space-y-3" aria-label={draft.id ? 'Edit proactive message' : 'New proactive message'}>
      <label className="block text-sm">Name<input className="ep-field w-full" maxLength={80} value={draft.name} onChange={(e) => set('name', e.target.value)} /></label>
      <label className="block text-sm">Message (version A)<Textarea aria-label="Message (version A)" rows={3} maxLength={280} value={draft.text_a} onChange={(e) => set('text_a', e.target.value)} /></label>
      <p className="ep-small">Personalise with {state.tokens.join(', ')}. A first name is used only for returning visitors who gave it and chose to be remembered; otherwise the word after | is used.</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.ab_test} onChange={(e) => set('ab_test', e.target.checked)} />A/B test: show a second version to half of your visitors</label>
      {draft.ab_test && <label className="block text-sm">Message (version B)<Textarea aria-label="Message (version B)" rows={3} maxLength={280} value={draft.text_b} onChange={(e) => set('text_b', e.target.value)} /></label>}
      <label className="block text-sm">Quick-reply buttons (one per line, up to {state.limits.quickReplies})<Textarea aria-label="Quick-reply buttons" rows={2} value={replies} onChange={(e) => set('quick_replies', e.target.value.split('\n'))} /></label>
      <label className="block text-sm">Start a Conversation Web journey
        <select className="ep-field w-full" value={draft.journey_route || ''} onChange={(e) => set('journey_route', e.target.value)}>
          <option value="">No journey</option>
          {state.routes.map((route) => <option key={route.id} value={route.id}>{route.label}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.voice_invite} onChange={(e) => set('voice_invite', e.target.checked)} />Invite the visitor to talk by voice (the microphone only starts when they press the voice button)</label>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">Show when</legend>
        <select className="ep-field" aria-label="Combine conditions" value={draft.match} onChange={(e) => set('match', e.target.value)}>
          <option value="all">All of these are true (AND)</option>
          <option value="any">Any of these is true (OR)</option>
        </select>
        {conditions.map((rule, index) => <ConditionRow key={index} rule={rule} index={index} state={state} disabled={busy}
          onChange={(at, next) => set('conditions', conditions.map((item, i) => i === at ? next : item))}
          onRemove={(at) => set('conditions', conditions.filter((_item, i) => i !== at))} />)}
        <Button size="sm" variant="outline" disabled={busy || conditions.length >= state.limits.conditions} onClick={() => set('conditions', [...conditions, { type: 'time_on_page', op: 'gte', value: 10 }])}><Plus className="mr-1 h-3.5 w-3.5" />Add condition</Button>
        <p className="ep-small">Basket abandonment works when your shop sends the engage:basket event (see the help article). Opening hours use your Calendar working hours.</p>
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold">How often</legend>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.once_per_visitor} onChange={(e) => set('once_per_visitor', e.target.checked)} />Only once per visitor</label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.once_per_session} onChange={(e) => set('once_per_session', e.target.checked)} />Only once per visit</label>
        <label className="block text-sm">Wait this many days before showing it again (0 for no wait)<input className="ep-field w-24" type="number" min="0" max={state.limits.cooldownDays} value={draft.cooldown_days} onChange={(e) => set('cooldown_days', e.target.value)} /></label>
        <label className="block text-sm">Priority (1 is checked first)<input className="ep-field w-24" type="number" min="1" max={state.limits.priority} value={draft.priority} onChange={(e) => set('priority', e.target.value)} /></label>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={draft.enabled} onChange={(e) => set('enabled', e.target.checked)} />On</label>
      </fieldset>
      <div className="flex gap-2">
        <Button disabled={busy} onClick={onSave}>{busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}Save</Button>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>Cancel</Button>
      </div>
    </section>
  );
}

// The business's own site in a frame, with the message drawn where visitors see it. Some sites refuse to be shown in a
// frame; the message is still drawn on a plain background.
function Preview({ message, state, onClose }) {
  const [variant, setVariant] = useState('a');
  const text = previewText(variant === 'b' && message.ab_test ? message.text_b : message.text_a, { businessName: state.businessName });
  const site = /^https:\/\//.test(state.websiteUrl) ? state.websiteUrl : '';
  return (
    <section className="ep-row-edit space-y-2" aria-label={'Preview of ' + message.name}>
      <div className="flex flex-wrap items-center gap-2">
        <strong className="text-sm">Preview on {site || 'a plain page'}</strong>
        {message.ab_test && <select className="ep-field" aria-label="Preview version" value={variant} onChange={(e) => setVariant(e.target.value)}><option value="a">Version A</option><option value="b">Version B</option></select>}
        <Button size="sm" variant="ghost" onClick={onClose}>Close preview</Button>
      </div>
      <div className="relative overflow-hidden rounded-md border" style={{ height: 420, background: '#f4f5f7' }}>
        {site && <iframe title="Your website" src={site} sandbox="" referrerPolicy="no-referrer" className="h-full w-full border-0" />}
        <div role="status" className="absolute rounded-xl bg-white p-3 text-sm shadow-lg" style={{ right: 20, bottom: 92, width: 280 }}>
          <p className="mb-2">{text}</p>
          <div className="flex flex-wrap gap-1">
            {(message.quick_replies?.length ? message.quick_replies : ['Chat now']).map((reply) => <span key={reply} className="rounded-full border px-2 py-0.5 text-xs">{reply}</span>)}
            {message.voice_invite && <span className="rounded-full border px-2 py-0.5 text-xs">Talk by voice</span>}
          </div>
        </div>
        <span className="absolute rounded-full px-4 py-3 text-sm font-semibold text-white" style={{ right: 20, bottom: 20, background: '#0E1B2A' }}>Chat</span>
      </div>
      {!site && <p className="ep-small">Add your website address under Add to website to preview the message on your own site.</p>}
      {site && <p className="ep-small">If your website does not allow previews in a frame, the message is shown on a plain background.</p>}
    </section>
  );
}

function Stats({ stats, abTest }) {
  const rows = abTest ? ['a', 'b'] : ['a'];
  return (
    <table className="ep-small mt-1" aria-label="Results by version">
      <thead><tr><th className="pr-3 text-left">Version</th><th className="pr-3 text-right">Shown</th><th className="pr-3 text-right">Opened</th><th className="pr-3 text-right">Replied</th><th className="text-right">Leads</th></tr></thead>
      <tbody>{rows.map((key) => { const s = stats?.[key] || {}; return (
        <tr key={key}><td className="pr-3">{key.toUpperCase()}</td><td className="pr-3 text-right">{s.impressions || 0}</td><td className="pr-3 text-right">{s.opens || 0} ({percent(s.opens, s.impressions)})</td><td className="pr-3 text-right">{s.replies || 0}</td><td className="text-right">{s.leads || 0}</td></tr>
      ); })}</tbody>
    </table>
  );
}

export default function ProactiveMessagesPanel({ workspace }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [draft, setDraft] = useState(null);
  const [preview, setPreview] = useState('');
  const [template, setTemplate] = useState('');

  const call = useCallback(async (action, payload = {}) => {
    const response = await base44.functions.invoke('manageProactiveMessages', { workspaceId: workspace.id, action, ...payload });
    const data = response?.data ?? response;
    if (data?.error) throw new Error(data.error);
    return data;
  }, [workspace.id]);

  useEffect(() => {
    setState(null); setError(''); setNotice(''); setDraft(null);
    call('list').then(setState).catch(() => setError('Proactive messages could not be loaded. Refresh the page to try again.'));
  }, [call]);

  const run = async (action, payload) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const data = await call(action, payload);
      if (data.messages) setState(data);
      setNotice(data.message || '');
      return true;
    } catch (err) { setError(readError(err)); return false; } finally { setBusy(false); }
  };
  const save = async () => {
    const message = { ...draft, quick_replies: (draft.quick_replies || []).map((item) => String(item).trim()).filter(Boolean) };
    if (await run('save', { id: draft.id, expectedRevision: draft.id ? draft.revision || 0 : undefined, message })) setDraft(null);
  };
  const useTemplate = async () => {
    if (!template) return;
    setError('');
    try { const data = await call('template', { key: template }); setDraft({ ...BLANK, ...data.draft }); setPreview(''); } catch (err) { setError(readError(err)); }
  };

  if (error && !state) return <p role="alert" className="ep-error">{error}</p>;
  if (!state) return <div className="flex items-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading proactive messages…</div>;
  const messages = state.messages || [];

  return (
    <section className="min-w-0 space-y-4">
      <div className="ep-toolbar">
        <Button disabled={busy || messages.length >= state.limits.messages} onClick={() => { setDraft({ ...BLANK }); setPreview(''); }}><Plus className="mr-2 h-4 w-4" />New message</Button>
        <label><span className="sr-only">Start from a template</span>
          <select className="ep-field" value={template} onChange={(e) => setTemplate(e.target.value)} aria-label="Start from a template">
            <option value="">Start from a template…</option>
            {state.templates.map((item) => <option key={item.key} value={item.key}>{item.name}</option>)}
          </select>
        </label>
        <Button variant="outline" disabled={busy || !template || messages.length >= state.limits.messages} onClick={useTemplate}>Use template</Button>
      </div>
      <div className="ep-info"><Info aria-hidden="true" /><div><strong>How proactive messages work</strong>
        <p>Your assistant shows one short message on a page when a visitor matches your conditions. Visitors see at most one message per page, never after they close the chat or dismiss that message, and never when your assistant is switched off or their browser asks not to be tracked. If you added the assistant to your website before 07/12/2026, copy the code from Add to website again so your website can show these messages.</p></div></div>
      {notice && <p role="status" className="ep-notice">{notice}</p>}
      {error && <p role="alert" className="ep-error">{error}</p>}
      {draft && <Editor draft={draft} setDraft={setDraft} state={state} busy={busy} onSave={save} onCancel={() => setDraft(null)} />}
      {!messages.length && !draft && <p className="ep-empty">No proactive messages yet. Start from a template, or create a new message.</p>}
      <ul aria-label="Proactive messages" className="ep-rows">
        {messages.map((item) => (
          <li key={item.id} className="ep-row">
            <div className="ep-row-copy">
              <strong>{item.name}</strong>
              <p>{item.text_a}</p>
              {item.ab_test && <p>B: {item.text_b}</p>}
              <p className="ep-small">{item.match === 'any' ? 'Any of: ' : 'All of: '}{(item.conditions || []).map((rule) => describeCondition(rule, state)).join('; ')}</p>
              <p className="ep-small">Priority {item.priority}{item.journey_label ? ' · Starts journey: ' + item.journey_label : ''}{item.voice_invite ? ' · Voice invitation' : ''}{item.once_per_visitor ? ' · Once per visitor' : ''}{item.once_per_session ? ' · Once per visit' : ''}{Number(item.cooldown_days) ? ' · Waits ' + item.cooldown_days + ' days' : ''}</p>
              <Stats stats={item.stats} abTest={item.ab_test} />
            </div>
            <div className="ep-row-actions">
              <span className={item.enabled ? 'ep-badge ep-live' : 'ep-badge ep-disabled'}>{item.enabled ? 'On' : 'Off'}</span>
              <div className="ep-controls">
                <Button size="sm" variant="outline" disabled={busy} onClick={() => run('toggle', { id: item.id, enabled: !item.enabled, expectedRevision: item.revision || 0 })}><Power className="mr-1 h-3.5 w-3.5" />{item.enabled ? 'Turn off' : 'Turn on'}</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { setDraft({ ...BLANK, ...item, quick_replies: item.quick_replies || [] }); setPreview(''); }}><Pencil className="mr-1 h-3.5 w-3.5" />Edit</Button>
                <Button size="sm" variant="outline" disabled={busy} aria-expanded={preview === item.id} onClick={() => setPreview(preview === item.id ? '' : item.id)}><Eye className="mr-1 h-3.5 w-3.5" />Preview</Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => { if (window.confirm('Delete "' + item.name + '"? Its results are deleted too.')) run('delete', { id: item.id }); }}><Trash2 className="mr-1 h-3.5 w-3.5" />Delete</Button>
              </div>
            </div>
            {preview === item.id && <Preview message={item} state={state} onClose={() => setPreview('')} />}
          </li>
        ))}
      </ul>
      {!!state.configBytes && <p className="ep-small">Settings sent to your website: {(state.configBytes / 1024).toFixed(2)} KB{state.configBytes > state.configBudget ? '. This is larger than usual; fewer or shorter messages keep pages fast.' : '.'}</p>}
    </section>
  );
}
