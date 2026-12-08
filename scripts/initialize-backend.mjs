// One-time server bootstrap. Secrets arrive via the local installer environment.
import sql from 'mssql';
import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { parse } from 'dotenv';
import { resolve } from 'node:path';

const app = process.env.DETENT_SETUP_APPLICATION;
if (!['engage', 'recover'].includes(app)) throw new Error('Select engage or recover.');
const root = resolve(import.meta.dirname, '..');
process.chdir(root);
const database = process.env.DETENT_SETUP_SQL_DATABASE || (app === 'engage' ? 'Detent-Engage' : 'Detent-Recover');
const login = process.env.DETENT_SETUP_SQL_LOGIN || `detent_${app}_app`;
const origin = process.env.DETENT_SETUP_PUBLIC_ORIGIN || `https://${app}.mialab.co.uk`;
const apiPort = process.env.DETENT_SETUP_PORT || (app === 'engage' ? '3001' : '3002');
const dataRoot = process.env.DETENT_SETUP_DATA_ROOT || `C:/DetentData/${app}`;
const environment = process.env.DETENT_SETUP_ENVIRONMENT === 'Dev' ? 'Dev' : 'Live';
if (!/^[A-Za-z0-9_-]+$/.test(database) || !/^[A-Za-z0-9_]+$/.test(login)) throw new Error('Invalid database or SQL login name.');
if (!/^https:\/\/[a-z0-9.-]+$/i.test(origin)) throw new Error('Use an HTTPS application origin without a trailing slash.');
const email = process.env.DETENT_SETUP_ADMIN_EMAIL || 'tom.haslett@detentgtm.io';
const adminPassword = process.env.DETENT_SETUP_ADMIN_PASSWORD;
if (!adminPassword || adminPassword.length < 16 || adminPassword.length > 128 || !/[A-Z]/.test(adminPassword) || !/[a-z]/.test(adminPassword) || !/[0-9]/.test(adminPassword) || !/[^a-zA-Z0-9]/.test(adminPassword)) {
  throw new Error('Choose a 16–128 character administrator password with uppercase, lowercase, a number and a symbol.');
}
const server = process.env.DETENT_SETUP_SQL_SERVER || '192.168.10.20';
const port = Number(process.env.DETENT_SETUP_SQL_PORT || 1433);
const trustCertificate = process.env.DETENT_SETUP_TRUST_SQL_CERTIFICATE === 'true';
const admin = {
  server, port, database: 'master', user: process.env.DETENT_SETUP_SQL_USER || 'sa',
  password: process.env.DETENT_SETUP_SQL_PASSWORD,
  options: { encrypt: true, trustServerCertificate: trustCertificate },
};
if (!admin.password) throw new Error('Enter SQL setup credentials in the server installer.');
// RC2 fix-sql: the Engage settings a production server needs beyond the connection (docs/GO-LIVE.md section 2). Secrets
// are generated here, on the server, and written only to the protected .env: never printed, logged or sent anywhere.
// STAFF_AUDIT_KEY signs staff audit entries; the anchor email and file keep checkpoints of that log off the database.
// ENGAGE_RETENTION=on with PRIVACY_ERASURE_LEDGER runs the production daily jobs (retention, billing and plan changes,
// usage alerts, the audit checkpoint). The day-one capability list applies to Live only; Dev keeps its built-in list.
const DAY_ONE_CAPABILITIES = 'guided_handoff,voice_forms,live_voice,conversation_examples,conversation_web_v1,platform_guardrails';
function engageProductionSettings() {
  return {
    HOST: '0.0.0.0', ENGAGE_ROLE: 'web', ENGAGE_RETENTION: 'on',
    PRIVACY_ERASURE_LEDGER: `${dataRoot}/privacy-erasure-ledger.jsonl`,
    STAFF_AUDIT_KEY: randomBytes(48).toString('base64url'),
    STAFF_AUDIT_ANCHOR_EMAIL: email, STAFF_AUDIT_ANCHOR_FILE: `${dataRoot}/staff-audit-anchors.jsonl`,
    ENGAGE_PLATFORM_OWNERS: email,
    ...(environment === 'Live' ? { ENGAGE_CAPABILITIES: DAY_ONE_CAPABILITIES } : {}),
  };
}
const master = await new sql.ConnectionPool(admin).connect();
try {
  const existing = await master.request().input('name', sql.NVarChar, database).query('SELECT compatibility_level FROM sys.databases WHERE name=@name');
  if (existing.recordset.length !== 1) throw new Error(`Create ${database} first.`);
  if (existing.recordset[0].compatibility_level < 150) throw new Error('Database compatibility must be at least 150.');

  const envPath = resolve(root, '.env');
  let values;
  try { values = parse(await readFile(envPath)); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    values = {
      NODE_ENV: 'production', PUBLIC_ORIGIN: origin, PORT: apiPort,
      SQL_SERVER: server, SQL_PORT: String(port), SQL_DATABASE: database, SQL_USER: login,
      SQL_PASSWORD: `Aa1!${randomBytes(36).toString('base64url')}`,
      SQL_ENCRYPT: 'true', SQL_TRUST_CERTIFICATE: String(trustCertificate), ALLOW_REGISTRATION: 'false',
      SMTP_HOST: '', SMTP_PORT: '587', SMTP_SECURE: 'false', SMTP_REQUIRE_TLS: 'true', SMTP_USER: '', SMTP_PASSWORD: '', SMTP_FROM: '',
      ...(app === 'engage' ? {
        STORAGE_PATH: `${dataRoot}/uploads`, TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
        ...engageProductionSettings(),
      } : {
        STORAGE_ROOT: `${dataRoot}/private`, FILE_SIGNING_KEY: randomBytes(32).toString('base64url'),
        DATA_ENCRYPTION_KEY: randomBytes(32).toString('base64'), DETENT_CONNECTOR_ENCRYPTION_KEY_V1: randomBytes(32).toString('base64'),
        MFA_REQUIRED: 'true', DETENT_DEVELOPMENT_SUPERADMIN_ACCESS: 'false', WORKER_USER_ID: '',
      }),
    };
    // Generated values have no single quotes or newlines. No setup/SA secrets are saved.
    await writeFile(envPath, Object.entries(values).map(([key, value]) => `${key}='${value}'`).join('\r\n') + '\r\n', { flag: 'wx', mode: 0o600 });
  }
  if (values.SQL_DATABASE !== database || values.SQL_USER !== login || values.SQL_SERVER !== server || values.PUBLIC_ORIGIN !== origin || values.PORT !== apiPort) {
    throw new Error('Existing .env has different settings. Review it instead of overwriting it.');
  }
  if (app === 'engage') {
    // An existing .env keeps every value it has. Only settings it lacks are added (a new STAFF_AUDIT_KEY only when none).
    const missing = Object.entries(engageProductionSettings()).filter(([key]) => !(key in values));
    if (missing.length) {
      const text = await readFile(envPath, 'utf8');
      await writeFile(envPath, text.replace(/\r?\n?$/, '\r\n') + missing.map(([key, value]) => `${key}='${value}'`).join('\r\n') + '\r\n');
      for (const [key, value] of missing) values[key] = value;
      console.log('Added to .env: ' + missing.map(([key]) => key).join(', ') + '. Existing values were kept.');
    }
  }
  // Never reset an existing SQL login's password. A partial setup can safely be resumed.
  const escapedPassword = values.SQL_PASSWORD.replaceAll("'", "''");
  await master.request().batch(`IF SUSER_ID(N'${login}') IS NULL CREATE LOGIN [${login}] WITH PASSWORD=N'${escapedPassword}', CHECK_POLICY=ON;`);

  const cleanEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('DETENT_SETUP_')));
  const prefix = app === 'engage' ? ['--import', 'tsx'] : [];
  const run = (file, extra = {}, args = []) => {
    const result = spawnSync(process.execPath, [...prefix, file, ...args], {
      cwd: root, env: { ...cleanEnvironment, ...values, ...extra }, encoding: 'utf8', windowsHide: true,
    });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.status !== 0) {
      let diagnostic = result.stderr || result.error?.message || 'No diagnostic output.';
      for (const value of [admin.password, values.SQL_PASSWORD, adminPassword]) {
        if (value) diagnostic = diagnostic.replaceAll(value, '[redacted]');
      }
      process.stderr.write(diagnostic);
      throw new Error(`${file} failed. Check the server configuration; no credentials were logged.`);
    }
  };
  // RC2 fix-sql: Engage tables come from the reviewed path production uses (scripts/prod-schema.ts): 001 and every reviewed
  // migration in REVIEWED_MIGRATIONS, checksums checked first, each step idempotent, stopping on the first error.
  if (app === 'engage') run('scripts/prod-schema.ts', { DETENT_MIGRATION_SQL_USER: admin.user, DETENT_MIGRATION_SQL_PASSWORD: admin.password }, ['--apply', '--database', database]);
  else run('scripts/migrate.js', { SQL_USER: admin.user, SQL_PASSWORD: admin.password });
  const databaseAdmin = await new sql.ConnectionPool({ ...admin, database }).connect();
  try {
    await databaseAdmin.request().batch(`IF DATABASE_PRINCIPAL_ID(N'${login}') IS NULL CREATE USER [${login}] FOR LOGIN [${login}]; GRANT SELECT, INSERT, UPDATE, DELETE ON SCHEMA::[${app}] TO [${login}];`);
  } finally { await databaseAdmin.close(); }
  const runtime = await new sql.ConnectionPool({ ...admin, database, user: login, password: values.SQL_PASSWORD }).connect();
  try {
    const permissions = (await runtime.request().query("SELECT IS_MEMBER('db_owner') AS owner, HAS_PERMS_BY_NAME(DB_NAME(),'DATABASE','ALTER') AS alter_database")).recordset[0];
    if (permissions.owner || permissions.alter_database) throw new Error('The runtime SQL account has excessive database privileges. Review it before starting the app.');
    if (app === 'engage') {
      const found = await runtime.request().query("SELECT COUNT(*) AS total FROM engage.AuthAccount WHERE JSON_VALUE(data,'$.role')='admin'");
      if (!found.recordset[0].total) run('scripts/bootstrap.ts', { BOOTSTRAP_ADMIN_EMAIL: email, BOOTSTRAP_ADMIN_PASSWORD: adminPassword });
      else console.log('Existing Engage administrator retained.');
    } else {
      let found = await runtime.request().input('email', sql.NVarChar, email.toLowerCase()).query("SELECT id FROM recover.[User] WHERE JSON_VALUE(payload,'$.email')=@email");
      if (!found.recordset.length) run('scripts/create-admin.js', { BOOTSTRAP_EMAIL: email, BOOTSTRAP_PASSWORD: adminPassword });
      found = await runtime.request().input('email', sql.NVarChar, email.toLowerCase()).query("SELECT id FROM recover.[User] WHERE JSON_VALUE(payload,'$.email')=@email");
      if (!found.recordset.length) throw new Error('Recover administrator was not created.');
      const text = await readFile(envPath, 'utf8');
      const workerLine = `WORKER_USER_ID='${found.recordset[0].id}'`;
      await writeFile(envPath, /^WORKER_USER_ID=.*$/m.test(text) ? text.replace(/^WORKER_USER_ID=.*$/m, workerLine) : `${text}\r\n${workerLine}\r\n`);
    }
    console.log(`${database}: schema and restricted runtime account ready.`);
  } finally { await runtime.close(); }
} finally {
  await master.close();
  delete process.env.DETENT_SETUP_SQL_PASSWORD;
  delete process.env.DETENT_SETUP_ADMIN_PASSWORD;
}
