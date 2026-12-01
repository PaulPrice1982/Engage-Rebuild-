import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createSmtpSettings, SMTP_DEFAULTS } from '../../server/smtp-settings.mjs';
import { handleSmtpAdmin } from '../../server/smtp-admin.mjs';

for (const application of ['engage', 'recover']) {
  test(`${application}: SMTP secrets remain encrypted and retained passwords cannot leak to a different server`, async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'detent-smtp-'));
    const deliveries = [];
    let clock = 100000;
    const environment = () => ({ TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'), DATA_ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64') });
    const make = () => createSmtpSettings({ application, storageDirectory: directory, environment, now: () => clock,
      createTransport: options => ({ sendMail: async message => { deliveries.push({ options, message }); return { accepted: [message.to], messageId: 'test' }; }, close() {} }) });
    const settings = make();
    try {
      assert.equal((await settings.publicSettings()).configured, false);
      await assert.rejects(settings.save(SMTP_DEFAULTS, 'admin'), /Enter the password/);
      const saved = await settings.save({ ...SMTP_DEFAULTS, password: 'test-only-mail-password' }, 'admin');
      assert.equal(saved.passwordConfigured, true);
      assert.equal(JSON.stringify(saved).includes('test-only-mail-password'), false);
      const stored = JSON.parse(await readFile(path.join(directory, 'smtp-settings.json'), 'utf8'));
      assert.ok(stored.passwordCipher);
      assert.equal(JSON.stringify(stored).includes('test-only-mail-password'), false);
      assert.equal(stored.password, undefined);
      await settings.save({ ...SMTP_DEFAULTS, from: 'other@mialab.co.uk', password: '' }, 'admin');
      await assert.rejects(settings.save({ ...SMTP_DEFAULTS, host: 'smtp.example.com', password: '' }, 'admin'), /changing its server or username/);
      await assert.rejects(settings.save({ ...SMTP_DEFAULTS, username: 'another@example.com', password: '' }, 'admin'), /changing its server or username/);
      await make().send({ to: 'recipient@example.com', subject: 'Test', text: 'Test', from: 'ignored@example.com' });
      assert.equal(deliveries[0].options.auth.pass, 'test-only-mail-password');
      assert.equal(deliveries[0].options.secure, true);
      assert.equal(deliveries[0].options.tls.rejectUnauthorized, true);
      assert.equal(deliveries[0].message.from, 'other@mialab.co.uk');
      await settings.sendTest('recipient@example.com');
      await assert.rejects(settings.sendTest('recipient@example.com'), error => error.status === 429);
      clock += 30001;
      await settings.sendTest('recipient@example.com');
    } finally { await rm(directory, { recursive: true, force: true }); }
  });
  test(`${application}: SMTP settings and test actions require a trusted platform administrator`, async () => {
    const calls = [];
    const settings = { publicSettings: async () => { calls.push('get'); return {}; }, save: async () => { calls.push('save'); return {}; }, sendTest: async () => { calls.push('test'); return { ok: true }; } };
    const denied = [null, { id: 'tenant-admin', role: 'user', is_verified: true, email: 'admin@customer.example' }, { id: 'spoof', role: 'user', is_verified: true, email: 'admin@detentgtm.io.attacker.example' }, { id: 'unverified', role: 'user', is_verified: false, email: 'admin@detentgtm.io' }];
    for (const user of denied) for (const op of ['get', 'save', 'test']) {
      const response = await handleSmtpAdmin({ application, user, body: { op, settings: {}, to: 'recipient@example.com' }, settings });
      assert.equal(response.status, user ? 403 : 401);
    }
    assert.deepEqual(calls, []);
    const user = application === 'engage' ? { id: 'admin', role: 'admin' } : { id: 'operator', is_verified: true, email: 'tom.haslett@detentgtm.io' };
    for (const op of ['get', 'save', 'test']) assert.equal((await handleSmtpAdmin({ application, user, body: { op, settings: {}, to: 'recipient@example.com' }, settings })).status, 200);
    assert.deepEqual(calls, ['get', 'save', 'test']);
  });
}

test('SMTP provider errors never expose authentication details', async () => {
  const settings = createSmtpSettings({ application: 'engage', environment: () => ({ SMTP_HOST: 'smtp.ionos.co.uk', SMTP_FROM: 'relay@mialab.co.uk', SMTP_USER: 'relay@mialab.co.uk', SMTP_PASSWORD: 'do-not-leak' }),
    storageDirectory: path.join(tmpdir(), 'detent-smtp-no-config-' + Date.now()),
    createTransport: () => ({ sendMail: async () => { throw new Error('Authentication failed: do-not-leak'); }, close() {} }) });
  await assert.rejects(settings.send({ to: 'recipient@example.com' }), error => error.status === 502 && !error.message.includes('do-not-leak'));
});
