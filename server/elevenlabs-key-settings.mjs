import {randomBytes, createCipheriv, createDecipheriv} from 'node:crypto';
import {readFile, writeFile, mkdir, rename, unlink} from 'node:fs/promises';
import path from 'node:path';

const problem = (message, code) => Object.assign(new Error(message), {code});
const validateKey = value => {
  if (typeof value !== 'string') throw problem('Enter an ElevenLabs API key.', 'INVALID_ELEVENLABS_KEY');
  const key = value.trim();
  if (key.length < 16 || key.length > 4096 || /[^\x21-\x7e]/.test(key)) throw problem('Paste the complete API key, without spaces or line breaks.', 'INVALID_ELEVENLABS_KEY');
  return key;
};

// Private application data, not the frontend or deployment package. The service
// already has Modify access here; backend updates retain this directory.
export function createElevenLabsKeySettings({storageDirectory, environment = () => process.env, now = () => Date.now()} = {}) {
  let pendingSave = Promise.resolve();
  const directory = () => storageDirectory || path.dirname(path.resolve(environment().STORAGE_PATH || './var/uploads'));
  const filename = () => path.join(directory(), 'elevenlabs-settings.json');
  const encryptionKey = () => {
    const key = Buffer.from(environment().TOKEN_ENCRYPTION_KEY || '', 'base64');
    if (key.length !== 32) throw problem('The server encryption key is not configured.', 'ELEVENLABS_ENCRYPTION_UNAVAILABLE');
    return key;
  };
  function encrypt(value) {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
    cipher.setAAD(Buffer.from('detent:engage:elevenlabs:v1'));
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return [iv, cipher.getAuthTag(), data].map(part => part.toString('base64')).join('.');
  }
  function decrypt(record) {
    if (record?.version !== 1 || typeof record.keyCipher !== 'string') throw new Error('Invalid saved key');
    const parts = record.keyCipher.split('.');
    if (parts.length !== 3) throw new Error('Invalid saved key');
    const [iv, tag, data] = parts.map(part => Buffer.from(part, 'base64'));
    if (iv.length !== 12 || tag.length !== 16) throw new Error('Invalid saved key');
    const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), iv);
    cipher.setAAD(Buffer.from('detent:engage:elevenlabs:v1')); cipher.setAuthTag(tag);
    return validateKey(Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8'));
  }
  async function initialize() {
    let text;
    try {text = await readFile(filename(), 'utf8');}
    catch (error) {
      if (error.code === 'ENOENT') return {configured: !!environment().ELEVENLABS_API_KEY};
      delete environment().ELEVENLABS_API_KEY;
      throw problem('The saved ElevenLabs key could not be loaded. Re-enter it in ElevenLabs integration.', 'ELEVENLABS_KEY_UNREADABLE');
    }
    try {environment().ELEVENLABS_API_KEY = decrypt(JSON.parse(text));}
    catch {
      delete environment().ELEVENLABS_API_KEY;
      throw problem('The saved ElevenLabs key could not be loaded. Re-enter it in ElevenLabs integration.', 'ELEVENLABS_KEY_UNREADABLE');
    }
    return {configured: true};
  }
  async function saveNow(value, actorId) {
    const apiKey = validateKey(value);
    const record = {version: 1, keyCipher: encrypt(apiKey), updatedAt: new Date(now()).toISOString(), updatedBy: String(actorId)};
    await mkdir(directory(), {recursive: true});
    const temporary = `${filename()}.${randomBytes(8).toString('hex')}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(record, null, 2), {mode: 0o600, flag: 'wx'});
      await rename(temporary, filename());
    } finally {await unlink(temporary).catch(() => {});}
    // Tenant answer paths read the process's
    // server-side key. Apply only after durable storage succeeds.
    environment().ELEVENLABS_API_KEY = apiKey;
    return {configured: true, updatedAt: record.updatedAt};
  }
  return {
    initialize,
    save(value, actorId) {
      const task = pendingSave.catch(() => {}).then(() => saveNow(value, actorId));
      pendingSave = task; return task;
    },
  };
}

export async function handleElevenLabsKeySave({user, body, settings}) {
  if (!user) return Response.json({error: 'Sign in.'}, {status: 401});
  if (user.disabled || user.role !== 'admin') return Response.json({error: 'Super admin access required.'}, {status: 403});
  try {return Response.json(await settings.save(body?.apiKey, user.id), {headers: {'Cache-Control': 'no-store'}});}
  catch (error) {
    const invalid = error.code === 'INVALID_ELEVENLABS_KEY';
    const message = invalid ? 'Paste the complete ElevenLabs API key, without spaces or line breaks.'
      : error.code === 'ELEVENLABS_ENCRYPTION_UNAVAILABLE' ? 'The server encryption key is not configured. Contact your server administrator.'
      : 'The ElevenLabs API key could not be saved. Contact your server administrator.';
    return Response.json({error: message}, {status: invalid ? 400 : 503});
  }
}
