// Commerce v0.7: per-workspace store and payment credentials. Encrypted with the platform's existing secret
// (TOKEN_ENCRYPTION_KEY, AES-256-GCM, the same key OAuth tokens and the conversation archive use), with a key derived
// for commerce only and the workspace and provider bound in as associated data, so a ciphertext copied to another
// workspace or provider cannot be decrypted. Plain values are never stored, logged, returned to a browser or placed in
// model context: callers only ever see whether a credential is configured and its last four characters.
import {createCipheriv,createDecipheriv,randomBytes,hkdfSync} from 'node:crypto';

function keyFor(secret:string|undefined){
 const raw=Buffer.from(secret||'','base64');
 if(raw.length!==32)throw new Error('Commerce credential encryption is not configured.');
 return Buffer.from(hkdfSync('sha256',raw,Buffer.from('detent-engage'),Buffer.from('commerce-credentials-v1'),32));
}
const aad=(workspaceId:string,name:string)=>Buffer.from(JSON.stringify(['commerce',String(workspaceId),String(name)]));
export function sealCredential(workspaceId:string,name:string,value:string,secret=process.env.TOKEN_ENCRYPTION_KEY){
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',keyFor(secret),iv);
 cipher.setAAD(aad(workspaceId,name));
 const data=Buffer.concat([cipher.update(String(value),'utf8'),cipher.final()]);
 return 'v1.'+[iv,cipher.getAuthTag(),data].map(part=>part.toString('base64')).join('.');
}
export function openCredential(workspaceId:string,name:string,sealed:string,secret=process.env.TOKEN_ENCRYPTION_KEY){
 const [version,...parts]=String(sealed||'').split('.');
 if(version!=='v1'||parts.length!==3)throw new Error('Stored credential is unreadable.');
 const [iv,tag,data]=parts.map(part=>Buffer.from(part,'base64'));
 const decipher=createDecipheriv('aes-256-gcm',keyFor(secret),iv);
 decipher.setAAD(aad(workspaceId,name));decipher.setAuthTag(tag);
 return Buffer.concat([decipher.update(data),decipher.final()]).toString('utf8');
}
// What the console may show about a credential.
export const credentialHint=(value:string)=>value?'••••'+String(value).slice(-4):'';
// Removes anything that looks like a provider secret from text before it is logged or stored as detail.
export function redactSecrets(text:unknown){
 return String(text??'')
  .replace(/\b(?:sk|rk|pk|whsec)_(?:live|test)?_?[A-Za-z0-9]{6,}\b/g,'[redacted]')
  .replace(/\bshp(?:at|ss|ca|pa)_[A-Za-z0-9]{6,}\b/g,'[redacted]')
  .replace(/\bBearer\s+[A-Za-z0-9._-]+/gi,'Bearer [redacted]')
  .slice(0,500);
}
