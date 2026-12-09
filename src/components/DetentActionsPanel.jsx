import { useCallback, useEffect, useState } from 'react';
import { Loader2, Plus } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

// Detent Actions (v0.7): tasks the assistant can carry out for a visitor, described in plain language. Each action says
// when to use it, which details to collect, what it does (a request to your own HTTPS endpoint, a tool on your MCP
// server, or a built-in step), what to say while it runs and afterwards, and whether the visitor must confirm first.
// Secrets are write-only: once saved they are never shown again. Staff also see the plan limit, last runs and failure rate.
const KIND = { https: 'HTTPS request', mcp: 'MCP tool', builtin: 'Built-in' };
const TYPES = [['text', 'Text'], ['number', 'Number'], ['email', 'Email'], ['phone', 'Phone'], ['date', 'Date'], ['choice', 'Choice'], ['boolean', 'Yes or no']];
const STATUS = { succeeded: 'Succeeded', failed: 'Failed', refused: 'Refused', running: 'Running', awaiting_confirmation: 'Waiting for confirmation' };
const readError = (error) => error?.response?.data?.error || error?.data?.error || error?.message || 'That could not be completed. Please try again.';
const when = (value) => { const date = value ? new Date(value) : null; return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('en-GB') + ' ' + date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : ''; };
const blankInput = () => ({ label: '', type: 'text', required: true, pattern: '', personal: false, options: '' });
export const blankAction = () => ({
  name: '', when_to_use: '', what_it_does: '', kind: 'https', enabled: false, confirm_required: false,
  inputs: [blankInput()],
  config: { method: 'POST', url: 'https://', headers: [], auth_type: 'bearer', auth_header: 'X-Api-Key', body_template: '', response_mapping: [], success_path: '', timeout_ms: 8000, builtin: 'create_lead', tag: '' },
  say_success: '', say_failure: '', say_waiting: '',
});
// The editor's draft from a saved action (secrets are never part of it).
export const draftFrom = (action) => ({
  ...blankAction(), ...action,
  inputs: (action.inputs || []).map((input) => ({ ...input, options: (input.options || []).join(', ') })),
  config: { ...blankAction().config, ...(action.config || {}) },
});

function Field({ label, hint = '', children }) {
  return <label className="ep-field"><span className="ep-field-label">{label}</span>{children}{hint && <span className="ep-field-hint">{hint}</span>}</label>;
}

export default function DetentActionsPanel({ workspace, adminMode = false }) {
  const [state, setState] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(null);
  const [secret, setSecret] = useState('');
  const [testing, setTesting] = useState(null);
  const [sample, setSample] = useState({});
  const [testResult, setTestResult] = useState(null);
  const [serverDraft, setServerDraft] = useState(null);
  const [serverSecret, setServerSecret] = useState('');
  const [staff, setStaff] = useState(null);
  const [policyDraft, setPolicyDraft] = useState(null);

  const call = useCallback(async (action, payload = {}) => (await base44.functions.invoke('manageDetentActions', { workspaceId: workspace.id, action, ...payload })).data, [workspace.id]);
  const load = useCallback(async () => {
    try {
      setState(await call('list'));
      if (adminMode) { const overview = await call('staff_overview'); setStaff(overview); setPolicyDraft({ ...overview.policy, reason: '' }); }
    } catch (e) { setError(readError(e)); }
  }, [call, adminMode]);
  useEffect(() => { load(); }, [load]);

  const run = async (label, work, success = '') => {
    setBusy(label); setError(''); setNotice('');
    try { await work(); if (success) setNotice(success); await load(); return true; } catch (e) { setError(readError(e)); return false; } finally { setBusy(''); }
  };

  const save = () => run('save', async () => {
    const draft = { ...editing, inputs: editing.inputs.filter((input) => input.label.trim()).map((input) => ({ ...input, options: String(input.options || '').split(',').map((o) => o.trim()).filter(Boolean) })) };
    await call('save', { id: editing.id, detentAction: draft, ...(secret ? { secret } : {}) });
    setEditing(null); setSecret('');
  }, 'Detent Action saved.');
  const toggle = (action) => run('toggle:' + action.id, () => call('toggle', { id: action.id, enabled: !action.enabled }), action.enabled ? 'Detent Action switched off.' : 'Detent Action switched on.');
  const remove = (action) => run('delete:' + action.id, () => call('delete', { id: action.id }), 'Detent Action removed.');
  const runTest = () => run('test', async () => { const data = await call('test', { id: testing.id, inputs: sample }); setTestResult(data.result); });
  const saveServer = () => run('server', async () => { await call('server_save', { id: serverDraft.id, server: serverDraft, ...(serverSecret ? { secret: serverSecret } : {}) }); setServerDraft(null); setServerSecret(''); }, 'MCP server saved.');
  const listTools = (server) => run('tools:' + server.id, () => call('server_tools', { id: server.id }), 'Tools listed.');
  const adoptTool = (server, tool) => run('tool:' + tool.name, () => call('enable_mcp_tool', { serverId: server.id, tool: tool.name, name: tool.name, when_to_use: tool.description || ('When a visitor needs ' + tool.name) }), 'Added as a Detent Action. Review it, then switch it on.');
  const removeServer = (server) => run('server-delete:' + server.id, () => call('server_delete', { id: server.id }), 'MCP server removed.');
  const savePolicy = () => run('policy', () => call('set_policy', policyDraft), 'Plan limit saved.');

  const setConfig = (patch) => setEditing((current) => ({ ...current, config: { ...current.config, ...patch } }));
  const setInput = (index, patch) => setEditing((current) => ({ ...current, inputs: current.inputs.map((input, i) => i === index ? { ...input, ...patch } : input) }));
  const list = (key, patch) => setConfig({ [key]: patch });

  if (!state) return <div className="ep-card">{error ? <p role="alert">{error}</p> : <p><Loader2 className="inline h-4 w-4 animate-spin" /> Loading Detent Actions…</p>}</div>;
  const full = state.count >= state.limit;

  return (
    <div className="ep-detent-actions space-y-6">
      <section className="ep-card">
        <p className="text-sm">Let your assistant do things for visitors, such as checking an order or booking a callback. Describe when to use each action in plain language, choose the details to collect and say what the assistant should say. Engage checks every request before anything runs, and the assistant never sees your web addresses or secrets.</p>
        <p className="text-sm" data-testid="detent-actions-limit">Using {state.count} of {state.limit} Detent Actions on your plan.</p>
        {error && <p role="alert" className="ep-error">{error}</p>}
        {notice && <p role="status" className="ep-notice">{notice}</p>}
        <Button disabled={full || !!editing} onClick={() => { setEditing(blankAction()); setSecret(''); }}><Plus className="h-4 w-4" /> New Detent Action</Button>
        {full && <p className="text-sm">You have reached your plan’s limit. Remove an action, or ask Detent to raise your limit.</p>}
      </section>

      {editing && <section className="ep-card" aria-label="Detent Action editor">
        <h3 className="font-semibold">{editing.id ? 'Edit ' + editing.name : 'New Detent Action'}</h3>
        <Field label="Name"><Input value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} placeholder="Order status" /></Field>
        <Field label="When to use it" hint="In plain language, for example: When a visitor asks where their order is."><Textarea value={editing.when_to_use} onChange={(e) => setEditing({ ...editing, when_to_use: e.target.value })} /></Field>
        <Field label="What it does"><Textarea value={editing.what_it_does} onChange={(e) => setEditing({ ...editing, what_it_does: e.target.value })} /></Field>
        {!editing.id && <Field label="Type">
          <select value={editing.kind} onChange={(e) => setEditing({ ...editing, kind: e.target.value })}>
            <option value="https">HTTPS request to your own endpoint</option>
            <option value="builtin">Built-in action</option>
          </select>
        </Field>}

        <fieldset className="ep-fieldset"><legend>Details to collect from the visitor</legend>
          {/* v0.7 security review: a visitor can type any value, so an action must never return another customer's data. */}
          <p className="text-xs text-muted-foreground" role="note">Visitors can type any value here, including someone else's order number. Only set up an action whose answer is safe for whoever asks, or one that also checks a detail only the real customer knows, such as the email address on the order.</p>
          {editing.inputs.map((input, index) => <div key={index} className="ep-input-row" data-testid="detent-action-input">
            <Input aria-label="Detail name" value={input.label} onChange={(e) => setInput(index, { label: e.target.value })} placeholder="Order number" />
            <select aria-label="Type" value={input.type} onChange={(e) => setInput(index, { type: e.target.value })}>{TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
            <label><input type="checkbox" checked={input.required} onChange={(e) => setInput(index, { required: e.target.checked })} /> Required</label>
            <label><input type="checkbox" checked={input.personal} onChange={(e) => setInput(index, { personal: e.target.checked })} /> Personal data</label>
            <Input aria-label="Validation pattern" value={input.pattern || ''} onChange={(e) => setInput(index, { pattern: e.target.value })} placeholder="Validation pattern (optional)" />
            {input.type === 'choice' && <Input aria-label="Choices" value={input.options || ''} onChange={(e) => setInput(index, { options: e.target.value })} placeholder="Choices, separated by commas" />}
            <Button variant="outline" size="sm" onClick={() => setEditing({ ...editing, inputs: editing.inputs.filter((_, i) => i !== index) })}>Remove</Button>
          </div>)}
          <Button variant="outline" size="sm" onClick={() => setEditing({ ...editing, inputs: [...editing.inputs, blankInput()] })}>Add a detail</Button>
        </fieldset>

        {editing.kind === 'https' && <fieldset className="ep-fieldset"><legend>Request to your endpoint</legend>
          <Field label="Method"><select value={editing.config.method} onChange={(e) => setConfig({ method: e.target.value })}>{['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => <option key={m}>{m}</option>)}</select></Field>
          <Field label="Web address" hint="HTTPS only. Put visitor details in the path or query with placeholders, for example https://shop.example.com/orders/{{order_number}}. Requests only ever go to this exact host."><Input value={editing.config.url} onChange={(e) => setConfig({ url: e.target.value })} /></Field>
          {(editing.config.headers || []).map((header, index) => <div key={index} className="ep-input-row">
            <Input aria-label="Header name" value={header.name} onChange={(e) => list('headers', editing.config.headers.map((h, i) => i === index ? { ...h, name: e.target.value } : h))} />
            <Input aria-label="Header value" value={header.value} onChange={(e) => list('headers', editing.config.headers.map((h, i) => i === index ? { ...h, value: e.target.value } : h))} />
            <Button variant="outline" size="sm" onClick={() => list('headers', editing.config.headers.filter((_, i) => i !== index))}>Remove</Button>
          </div>)}
          <Button variant="outline" size="sm" onClick={() => list('headers', [...(editing.config.headers || []), { name: '', value: '' }])}>Add a header</Button>
          <Field label="JSON body template" hint='For example {"order": "{{order_number}}"}. Leave empty for GET.'><Textarea value={editing.config.body_template} onChange={(e) => setConfig({ body_template: e.target.value })} /></Field>
          <Field label="Authentication">
            <select value={editing.config.auth_type} onChange={(e) => setConfig({ auth_type: e.target.value })}>
              <option value="none">None</option><option value="bearer">Bearer token</option><option value="header">Secret in a header</option>
            </select>
          </Field>
          {editing.config.auth_type === 'header' && <Field label="Header name"><Input value={editing.config.auth_header} onChange={(e) => setConfig({ auth_header: e.target.value })} /></Field>}
          {editing.config.auth_type !== 'none' && <Field label="Secret" hint={editing.has_secret ? 'A secret is saved. It is never shown again. Enter a new value only to replace it.' : 'Stored encrypted. It is never shown again after saving and never reaches the assistant.'}>
            <Input type="password" autoComplete="new-password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={editing.has_secret ? 'Saved' : ''} />
          </Field>}
          <fieldset className="ep-fieldset"><legend>What the assistant may say from the response</legend>
            {(editing.config.response_mapping || []).map((field, index) => <div key={index} className="ep-input-row">
              <Input aria-label="Response field" value={field.path} onChange={(e) => list('response_mapping', editing.config.response_mapping.map((m, i) => i === index ? { ...m, path: e.target.value } : m))} placeholder="order.status" />
              <Input aria-label="Name in replies" value={field.label} onChange={(e) => list('response_mapping', editing.config.response_mapping.map((m, i) => i === index ? { ...m, label: e.target.value } : m))} placeholder="status" />
              <label><input type="checkbox" checked={!!field.personal} onChange={(e) => list('response_mapping', editing.config.response_mapping.map((m, i) => i === index ? { ...m, personal: e.target.checked } : m))} /> Personal data</label>
              <Button variant="outline" size="sm" onClick={() => list('response_mapping', editing.config.response_mapping.filter((_, i) => i !== index))}>Remove</Button>
            </div>)}
            <Button variant="outline" size="sm" onClick={() => list('response_mapping', [...(editing.config.response_mapping || []), { path: '', label: '', personal: false }])}>Add a response field</Button>
            <Field label="Success field (optional)" hint="If set, the action only counts as a success when this response field is true."><Input value={editing.config.success_path} onChange={(e) => setConfig({ success_path: e.target.value })} placeholder="ok" /></Field>
          </fieldset>
          <Field label="Timeout in seconds" hint="Default 8, at most 20."><Input type="number" min="1" max="20" value={Math.round((editing.config.timeout_ms || 8000) / 1000)} onChange={(e) => setConfig({ timeout_ms: Number(e.target.value) * 1000 })} /></Field>
        </fieldset>}

        {editing.kind === 'builtin' && <Field label="Built-in action">
          <select value={editing.config.builtin} onChange={(e) => setConfig({ builtin: e.target.value })}>{state.builtins.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}</select>
          {editing.config.builtin === 'add_tag' && <Input aria-label="Tag" value={editing.config.tag} onChange={(e) => setConfig({ tag: e.target.value })} placeholder="Wants a quote" />}
        </Field>}

        <Field label="While it runs, say" hint="Shown or spoken straight away, for example: Let me check your order."><Input value={editing.say_waiting} onChange={(e) => setEditing({ ...editing, say_waiting: e.target.value })} /></Field>
        <Field label="On success, say" hint="Use response fields in double braces, for example: Your order is {{status}}."><Input value={editing.say_success} onChange={(e) => setEditing({ ...editing, say_success: e.target.value })} /></Field>
        <Field label="On failure, say"><Input value={editing.say_failure} onChange={(e) => setEditing({ ...editing, say_failure: e.target.value })} /></Field>
        <label><input type="checkbox" checked={editing.confirm_required} onChange={(e) => setEditing({ ...editing, confirm_required: e.target.checked })} /> Ask the visitor to confirm the details before it runs</label>
        <label><input type="checkbox" checked={editing.enabled} onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })} /> On</label>
        <div className="flex gap-2">
          <Button onClick={save} disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save'}</Button>
          <Button variant="outline" onClick={() => { setEditing(null); setSecret(''); }}>Cancel</Button>
        </div>
      </section>}

      <section className="ep-card" aria-label="Your Detent Actions">
        <h3 className="font-semibold">Your Detent Actions</h3>
        {!state.actions.length && <p className="text-sm">No Detent Actions yet.</p>}
        {state.actions.map((action) => <article key={action.id} className="ep-row" data-testid="detent-action-row">
          <div>
            <strong>{action.name}</strong> <span className={action.enabled ? 'ep-badge ep-live' : 'ep-badge ep-disabled'}>{action.enabled ? 'On' : 'Off'}</span> <span className="ep-badge">{KIND[action.kind]}</span>
            {action.confirm_required && <span className="ep-badge">Confirmation needed</span>}
            <p className="text-sm">{action.when_to_use}</p>
            {action.last_run_at && <p className="text-xs">Last run {when(action.last_run_at)}: {STATUS[action.last_status] || action.last_status}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => toggle(action)} disabled={busy === 'toggle:' + action.id}>{action.enabled ? 'Switch off' : 'Switch on'}</Button>
            <Button size="sm" variant="outline" onClick={() => { setEditing(draftFrom(action)); setSecret(''); }}>Edit</Button>
            <Button size="sm" variant="outline" onClick={() => { setTesting(action); setSample({}); setTestResult(null); }}>Test</Button>
            <Button size="sm" variant="outline" onClick={() => remove(action)} disabled={busy === 'delete:' + action.id}>Remove</Button>
          </div>
        </article>)}
      </section>

      {testing && <section className="ep-card" aria-label="Test panel">
        <h3 className="font-semibold">Test {testing.name}</h3>
        <p className="text-sm">Runs the action now with sample details, even while it is off, and shows the exact request and response. Secrets are masked. This is a real run: a lead action creates a real lead and an email action sends a real email.</p>
        {(testing.inputs || []).map((input) => <Field key={input.key} label={input.label + (input.required ? '' : ' (optional)')}>
          <Input value={sample[input.key] || ''} onChange={(e) => setSample({ ...sample, [input.key]: e.target.value })} />
        </Field>)}
        <div className="flex gap-2">
          <Button onClick={runTest} disabled={busy === 'test'}>{busy === 'test' ? 'Running…' : 'Run test'}</Button>
          <Button variant="outline" onClick={() => setTesting(null)}>Close</Button>
        </div>
        {testResult && <div className="ep-test-result" data-testid="detent-action-test-result">
          <p><strong>Result:</strong> {STATUS[testResult.status] || testResult.status}{testResult.duration_ms != null ? ' in ' + testResult.duration_ms + ' ms' : ''}</p>
          {testResult.problem && <p>{testResult.problem}</p>}
          {[...testResult.missing, ...testResult.errors].map((line) => <p key={line}>{line}</p>)}
          <p><strong>The assistant would say:</strong> {testResult.say}</p>
          {testResult.request && <><h4>Request</h4><pre>{testResult.request.method + ' ' + testResult.request.url + '\n' + Object.entries(testResult.request.headers).map(([k, v]) => k + ': ' + v).join('\n') + (testResult.request.body ? '\n\n' + testResult.request.body : '')}</pre></>}
          {testResult.response && <><h4>Response</h4><pre>{'Status ' + testResult.response.status + '\n\n' + testResult.response.body}</pre></>}
        </div>}
      </section>}

      <section className="ep-card" aria-label="MCP servers">
        <h3 className="font-semibold">MCP servers</h3>
        <p className="text-sm">Connect your own remote MCP server (HTTPS, streamable HTTP), list its tools and use the ones you choose as Detent Actions.</p>
        {state.servers.map((server) => <article key={server.id} className="ep-row">
          <div><strong>{server.name}</strong> <span className="text-xs">{server.url}</span>{server.last_error && <p className="text-xs">{server.last_error}</p>}
            {(server.tools || []).map((tool) => <div key={tool.name} className="ep-input-row"><span>{tool.name}: {tool.description}</span>
              <Button size="sm" variant="outline" disabled={full || busy === 'tool:' + tool.name} onClick={() => adoptTool(server, tool)}>Use as a Detent Action</Button></div>)}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => listTools(server)} disabled={busy === 'tools:' + server.id}>List tools</Button>
            <Button size="sm" variant="outline" onClick={() => { setServerDraft({ id: server.id, name: server.name, url: server.url, auth_header_name: server.auth_header_name, has_secret: server.has_secret }); setServerSecret(''); }}>Edit</Button>
            <Button size="sm" variant="outline" onClick={() => removeServer(server)}>Remove</Button>
          </div>
        </article>)}
        {!serverDraft && <Button variant="outline" onClick={() => setServerDraft({ name: '', url: 'https://', auth_header_name: 'Authorization' })}>Connect an MCP server</Button>}
        {serverDraft && <div aria-label="MCP server editor">
          <Field label="Name"><Input value={serverDraft.name} onChange={(e) => setServerDraft({ ...serverDraft, name: e.target.value })} /></Field>
          <Field label="Server address" hint="For example https://mcp.example.com/mcp"><Input value={serverDraft.url} onChange={(e) => setServerDraft({ ...serverDraft, url: e.target.value })} /></Field>
          <Field label="Auth header name"><Input value={serverDraft.auth_header_name} onChange={(e) => setServerDraft({ ...serverDraft, auth_header_name: e.target.value })} /></Field>
          <Field label="Auth header value" hint={serverDraft.has_secret ? 'Saved and never shown again. Enter a new value only to replace it.' : 'For example Bearer and your token. Stored encrypted and never shown again.'}>
            <Input type="password" autoComplete="new-password" value={serverSecret} onChange={(e) => setServerSecret(e.target.value)} />
          </Field>
          <div className="flex gap-2"><Button onClick={saveServer} disabled={busy === 'server'}>Save server</Button><Button variant="outline" onClick={() => setServerDraft(null)}>Cancel</Button></div>
        </div>}
      </section>

      <section className="ep-card" aria-label="Recent runs">
        <h3 className="font-semibold">Recent runs</h3>
        {!state.runs.length && <p className="text-sm">No runs yet.</p>}
        {state.runs.length > 0 && <table className="ep-table"><thead><tr><th>When</th><th>Action</th><th>Result</th><th>Details</th></tr></thead><tbody>
          {state.runs.map((r) => <tr key={r.id}><td>{when(r.started_at)}</td><td>{r.action_name}{r.test ? ' (test)' : ''}</td><td>{STATUS[r.status] || r.status}{r.error ? ': ' + r.error : ''}</td>
            <td>{Object.entries(r.args).map(([k, v]) => k + ': ' + v).join(', ')}</td></tr>)}
        </tbody></table>}
      </section>

      {adminMode && staff && <section className="ep-card ep-staff-card" aria-label="Staff: Detent Actions">
        <h3 className="font-semibold">Staff: plan limit and runs</h3>
        <p className="text-sm">Changes here are recorded in the staff audit log.</p>
        <div className="ep-input-row">
          <Field label="Detent Actions allowed"><Input type="number" min="0" max="50" value={policyDraft.max_actions} onChange={(e) => setPolicyDraft({ ...policyDraft, max_actions: e.target.value })} /></Field>
          <Field label="Runs per visitor per hour"><Input type="number" min="1" value={policyDraft.per_visitor_per_hour} onChange={(e) => setPolicyDraft({ ...policyDraft, per_visitor_per_hour: e.target.value })} /></Field>
          <Field label="Runs per workspace per hour"><Input type="number" min="1" value={policyDraft.per_workspace_per_hour} onChange={(e) => setPolicyDraft({ ...policyDraft, per_workspace_per_hour: e.target.value })} /></Field>
          <Field label="Reason"><Input value={policyDraft.reason} onChange={(e) => setPolicyDraft({ ...policyDraft, reason: e.target.value })} /></Field>
          <Button onClick={savePolicy} disabled={busy === 'policy'}>Save limit</Button>
        </div>
        <table className="ep-table"><thead><tr><th>Action</th><th>Status</th><th>Runs (30 days)</th><th>Failed</th><th>Failure rate</th><th>Last run</th></tr></thead><tbody>
          {staff.actions.map((a) => <tr key={a.id} data-testid="staff-action-row"><td>{a.name}</td><td>{a.enabled ? 'On' : 'Off'}</td><td>{a.runs}</td><td>{a.failed}</td><td>{a.failure_rate}%</td><td>{when(a.last_run_at)}</td></tr>)}
        </tbody></table>
        <h4>Last runs</h4>
        <ul>{staff.runs.slice(0, 20).map((r) => <li key={r.id}>{when(r.started_at)} {r.action_name}: {STATUS[r.status] || r.status}{r.error ? ' (' + r.error + ')' : ''}{r.test ? ', test' : ''}</li>)}</ul>
      </section>}
    </div>
  );
}
