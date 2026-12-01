import nodemailer from 'nodemailer';
import { randomBytes, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFile, writeFile, mkdir, rename, unlink } from 'node:fs/promises';
import path from 'node:path';

export const SMTP_DEFAULTS = Object.freeze({ host: 'smtp.ionos.co.uk', port: 465, secure: true, username: 'relay@mialab.co.uk', from: 'relay@mialab.co.uk' });
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export function smtpAdministratorAllowed(application, user) {
  if (!user || user.disabled) return false;
  if (application === 'engage') return user.role === 'admin';
  return user.is_verified === true && /^[^@\s]+@(detentgtm\.io|haslett\.family)$/i.test(String(user.email || ''));
}
export function validateSmtpSettings(input) {
  const host = String(input.host || '').trim().toLowerCase();
  const username = String(input.username || '').trim();
  const from = String(input.from || '').trim();
  const port = Number(input.port);
  if (!/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(host) || !host.includes('.') || host.includes('..')) throw fail('Enter the SMTP server hostname, without a URL or port.');
  if (![465, 587].includes(port)) throw fail('Use port 465 for TLS or 587 for STARTTLS.');
  if (!username || username.length > 320 || /[\r\n\0]/.test(username)) throw fail('Enter a valid SMTP username.');
  if (!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(from) || from.length > 254) throw fail('Enter a single sender email address.');
  if (input.password !== undefined && (typeof input.password !== 'string' || input.password.length > 4096 || input.password.includes('\0'))) throw fail('Enter a valid SMTP password.');
  return { host, port, secure: port === 465, username, from };
}

export function createSmtpSettings({ application, storageDirectory, environment = () => process.env, createTransport = nodemailer.createTransport, now = () => Date.now() }) {
  let pendingSave = Promise.resolve();
  let lastTestAt = -Infinity;
  const directory = () => storageDirectory || path.dirname(path.resolve(environment()[application === 'engage' ? 'STORAGE_PATH' : 'STORAGE_ROOT'] || (application === 'engage' ? './var/uploads' : './var/private')));
  const filename = () => path.join(directory(), 'smtp-settings.json');
  const key = () => {
    const result = Buffer.from(environment()[application === 'engage' ? 'TOKEN_ENCRYPTION_KEY' : 'DATA_ENCRYPTION_KEY'] || '', 'base64');
    if (result.length !== 32) throw fail('The server encryption key is not configured. Contact your server administrator.', 503);
    return result;
  };
  const encrypt = password => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', key(), iv);
    cipher.setAAD(Buffer.from(`detent:${application}:smtp:v1`));
    const data = Buffer.concat([cipher.update(password, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map(part => part.toString('base64')).join('.');
  };
  const decrypt = value => {
    try {
      const [iv, tag, data] = value.split('.').map(part => Buffer.from(part, 'base64'));
      const cipher = createDecipheriv('aes-256-gcm', key(), iv);
      cipher.setAAD(Buffer.from(`detent:${application}:smtp:v1`)); cipher.setAuthTag(tag);
      return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8');
    } catch { throw fail('The saved SMTP password cannot be read. Re-enter it and save again.', 503); }
  };
  async function saved() {
    try { return JSON.parse(await readFile(filename(), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw fail('Email settings could not be read. Contact your server administrator.', 503); }
  }
  function serverSettings() {
    const env = environment();
    if (!env.SMTP_HOST || !env.SMTP_FROM) return null;
    return { host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 587), secure: env.SMTP_SECURE === 'true', username: env.SMTP_USER || '', from: env.SMTP_FROM, password: env.SMTP_PASSWORD || '' };
  }
  async function publicSettings() {
    const record = await saved(), existing = record || serverSettings();
    const source = existing || SMTP_DEFAULTS;
    return { host: source.host, port: source.port, secure: source.secure, username: source.username, from: source.from,
      passwordConfigured: !!(record ? record.passwordCipher : existing?.password),
      configured: !!(existing && (!existing.username || (record ? record.passwordCipher : existing.password))),
      updatedAt: record?.updatedAt || null };
  }
  async function saveNow(input, actorId) {
    const values = validateSmtpSettings(input), record = await saved(), existing = record || serverSettings();
    const password = input.password || '';
    if (!password && (!existing || existing.host !== values.host || existing.username !== values.username)) throw fail('Enter the password when setting up SMTP or changing its server or username.');
    const passwordCipher = password ? encrypt(password) : record?.passwordCipher || (existing?.password ? encrypt(existing.password) : '');
    if (!passwordCipher) throw fail('Enter the SMTP password.');
    const data = { ...values, passwordCipher, updatedAt: new Date(now()).toISOString(), updatedBy: String(actorId) };
    await mkdir(directory(), { recursive: true });
    const temporary = `${filename()}.${randomBytes(8).toString('hex')}.tmp`;
    try { await writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' }); await rename(temporary, filename()); }
    finally { await unlink(temporary).catch(() => {}); }
    return publicSettings();
  }
  async function send(message) {
    const record = await saved(), existing = record || serverSettings();
    if (!existing) throw fail('Email is not configured. Ask a platform administrator to open Email settings.', 503);
    const password = record ? decrypt(record.passwordCipher) : existing.password;
    const transport = createTransport({ host: existing.host, port: existing.port, secure: existing.secure,
      requireTLS: !existing.secure, tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
      auth: existing.username ? { user: existing.username, pass: password } : undefined });
    try {
      const result = await transport.sendMail({ ...message, from: existing.from });
      if (!result.accepted?.length) throw new Error('Message not accepted');
      return result;
    } catch { throw fail('The SMTP server could not accept the email. Check the saved settings, password and sender address.', 502); }
    finally { transport.close?.(); }
  }
  return {
    publicSettings,
    save(input, actorId) { const task = pendingSave.catch(() => {}).then(() => saveNow(input, actorId)); pendingSave = task; return task; },
    send,
    async sendTest(to) {
      if (!/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(String(to || '')) || to.length > 254) throw fail('Enter a valid test recipient email address.');
      if (now() - lastTestAt < 30000) throw fail('Wait 30 seconds before sending another test email.', 429);
      lastTestAt = now();
      await send({ to, subject: `Detent ${application === 'engage' ? 'Engage' : 'Recover'} SMTP test`, text: 'Your Detent email configuration successfully submitted this test message.', html: '<p>Your Detent email configuration successfully submitted this test message.</p>' });
      return { ok: true, message: 'The SMTP server accepted the test email. Check the recipient inbox and junk folder.' };
    },
  };
}

