import { useEffect, useState } from 'react';
import { Mail, Save, Send } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { useAuth } from '@/lib/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

const defaults = { host: 'smtp.ionos.co.uk', port: 465, username: 'relay@mialab.co.uk', from: 'relay@mialab.co.uk', password: '' };
export default function SmtpSettings() {
  const { user } = useAuth();
  const [form, setForm] = useState(defaults);
  const [saved, setSaved] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [recipient, setRecipient] = useState('');
  useEffect(() => { if (user?.email) setRecipient(user.email); }, [user?.email]);
  useEffect(() => {
    let active = true;
    base44.functions.invoke('smtpAdmin', { op: 'get' }).then(({ data }) => {
      if (!active) return;
      setSaved(data.settings); setForm({ ...data.settings, password: '' });
    }).catch(err => { if (active) setError(err.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const dirty = saved && (!!form.password || ['host', 'port', 'username', 'from'].some(key => form[key] !== saved[key]));
  const update = (key, value) => { setForm(previous => ({ ...previous, [key]: value })); setNotice(''); };
  async function save(event) {
    event.preventDefault(); setBusy('save'); setError(''); setNotice('');
    try {
      const { data } = await base44.functions.invoke('smtpAdmin', { op: 'save', settings: { host: form.host, port: form.port, username: form.username, from: form.from, password: form.password } });
      setSaved(data.settings); setForm({ ...data.settings, password: '' });
      setNotice('Email settings saved. They apply immediately. Send a test email to check delivery.');
    } catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }
  async function test(event) {
    event.preventDefault(); setBusy('test'); setError(''); setNotice('');
    try { const { data } = await base44.functions.invoke('smtpAdmin', { op: 'test', to: recipient.trim() }); setNotice(data.message); }
    catch (err) { setError(err.message); }
    finally { setBusy(''); }
  }
  return <div className="mx-auto max-w-3xl space-y-6">
    <header><div className="flex items-center gap-3"><Mail className="h-6 w-6 text-primary" /><h1 className="text-3xl font-semibold">Email settings</h1></div>
      <p className="mt-3 text-sm text-muted-foreground">Set up email for invitations, sign-in codes and password resets.</p>
    </header>
    {error && <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive">{error}</div>}
    {notice && <div role="status" className="rounded-lg border border-primary/30 bg-primary/5 p-4 text-sm">{notice}</div>}
    {loading ? <p role="status">Loading email settings…</p> : saved && <>
      <form onSubmit={save} className="space-y-5 rounded-xl border bg-card p-6">
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-lg font-semibold">SMTP connection</h2><span className="rounded-full border px-3 py-1 text-xs">{saved.configured ? 'Configured' : 'Password required'}</span></div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div className="space-y-2"><Label htmlFor="smtp-host">SMTP server</Label><Input id="smtp-host" value={form.host} onChange={event => update('host', event.target.value)} required maxLength={253} autoCapitalize="none" spellCheck={false} disabled={!!busy} /></div>
          <div className="space-y-2"><Label htmlFor="smtp-port">Encryption and port</Label><select id="smtp-port" className="h-10 w-full rounded-md border bg-background px-3 text-sm" value={form.port} onChange={event => update('port', Number(event.target.value))} disabled={!!busy}><option value={465}>TLS on port 465</option><option value={587}>STARTTLS on port 587</option></select></div>
          <div className="space-y-2"><Label htmlFor="smtp-user">SMTP username</Label><Input id="smtp-user" value={form.username} onChange={event => update('username', event.target.value)} required maxLength={320} autoComplete="off" autoCapitalize="none" spellCheck={false} disabled={!!busy} /></div>
          <div className="space-y-2"><Label htmlFor="smtp-from">Sender email address</Label><Input id="smtp-from" type="email" value={form.from} onChange={event => update('from', event.target.value)} required maxLength={254} disabled={!!busy} /></div>
        </div>
        <div className="space-y-2"><Label htmlFor="smtp-password">SMTP password</Label><Input id="smtp-password" type="password" value={form.password} onChange={event => update('password', event.target.value)} required={!saved.passwordConfigured} maxLength={4096} autoComplete="new-password" placeholder={saved.passwordConfigured ? 'Password saved. Leave blank to keep it' : 'Enter the mailbox SMTP password'} disabled={!!busy} /><p className="text-xs text-muted-foreground">The password is encrypted on the server and is never shown here. Enter a new password when changing the SMTP server or username.</p></div>
        <Button type="submit" disabled={!!busy || !dirty}><Save className="mr-2 h-4 w-4" />{busy === 'save' ? 'Saving…' : 'Save email settings'}</Button>
      </form>
      <form onSubmit={test} className="space-y-4 rounded-xl border bg-card p-6">
        <h2 className="text-lg font-semibold">Test delivery</h2><p className="text-sm text-muted-foreground">Send a test using your saved settings. Check the inbox and junk folder after the SMTP server accepts it.</p>
        <div className="space-y-2"><Label htmlFor="smtp-recipient">Test recipient</Label><Input id="smtp-recipient" type="email" value={recipient} onChange={event => setRecipient(event.target.value)} required maxLength={254} disabled={!!busy} /></div>
        {dirty && <p className="text-sm text-muted-foreground">Save your changes before sending a test email.</p>}
        <Button type="submit" variant="outline" disabled={!!busy || !!dirty || !saved.configured || !recipient}><Send className="mr-2 h-4 w-4" />{busy === 'test' ? 'Sending…' : 'Send test email'}</Button>
      </form>
    </>}
  </div>;
}
