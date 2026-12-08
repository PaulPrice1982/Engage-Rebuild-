import {appendFile,mkdir,readFile,rm} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {entities,atomic} from './store.ts';
import {schemas} from './schema.ts';
import {allRows} from '../shared/daily-maintenance.ts';
import {applyRetention} from '../shared/retention.ts';
import {purgeSpeechCache} from '../shared/speech-cache.ts';
import {purgeAnswerCache} from '../shared/answer-cache.ts';
import {purgeWorkspaceLogos} from '../shared/workspace-logo.ts';
import {purgeSupportScreenshots} from '../shared/support-requests.ts';
import {forgetContentCache} from '../shared/content-send.ts';
const dev=()=>process.env.PUBLIC_ORIGIN==='https://engage-dev.mialab.co.uk'&&process.env.SQL_DATABASE==='Detent-Engage-Dev'&&Number(process.env.PORT)===3003;
// v0.7 security review: production runs retention only when ENGAGE_RETENTION=on and PRIVACY_ERASURE_LEDGER names the
// ledger file (so Dev's default ledger path is never used elsewhere). Dev keeps running it as before.
export const retentionEnabled=()=>dev()||(process.env.ENGAGE_RETENTION==='on'&&!!String(process.env.PRIVACY_ERASURE_LEDGER||'').trim());
// Go-live rehearsal R3: when retention is off in production the jobs used to be skipped with nothing in the log. Name
// each missing setting (never its value) so the operator can see why; the behaviour itself is unchanged.
export function retentionMissing(){
 if(dev())return [];
 const missing:string[]=[];
 if(process.env.ENGAGE_RETENTION!=='on')missing.push('ENGAGE_RETENTION');
 if(!String(process.env.PRIVACY_ERASURE_LEDGER||'').trim())missing.push('PRIVACY_ERASURE_LEDGER');
 return missing;
}
export const RETENTION_SKIPPED_JOBS=['retention','billing','usage_alerts','audit_anchor'];
export function warnRetentionDisabled(when:string){
 if(process.env.NODE_ENV!=='production')return false;
 const missing=retentionMissing();if(!missing.length)return false;
 console.warn(JSON.stringify({event:'retention_disabled',level:'warning',when,missing,skipped:RETENTION_SKIPPED_JOBS,
  message:'Retention and the daily production jobs are not running: set '+missing.map(name=>name==='ENGAGE_RETENTION'?'ENGAGE_RETENTION=on':name).join(' and ')+' (docs/GO-LIVE.md section 2).'}));
 return true;
}
const ledger=()=>path.resolve(process.env.PRIVACY_ERASURE_LEDGER||'C:/DetentData/engage-dev/privacy-erasure-ledger.jsonl');
export async function runRetentionMaintenance(processTranscripts=true){
 if(!retentionEnabled()){warnRetentionDisabled('retention_run');return {};}
 const service={entities:entities('retention-maintenance')};
 return applyRetention({service,lock:atomic,processTranscripts,eraseSpeech:workspaceId=>purgeSpeechCache(workspaceId),eraseAnswers:async workspaceId=>{await purgeAnswerCache(workspaceId);await purgeWorkspaceLogos(workspaceId);},tenantEntities:Object.keys(schemas).filter(name=>schemas[name].properties.workspace_id),beforePurge:async tenantKey=>{const file=ledger();await mkdir(path.dirname(file),{recursive:true});await appendFile(file,JSON.stringify({tenantKey,erasedAt:new Date().toISOString()})+'\n',{encoding:'utf8',flush:true});},eraseStorage:async workspaceId=>{await purgeSupportScreenshots(workspaceId);forgetContentCache(workspaceId);},eraseFiles:async keys=>{
  // Audit #45: a key is a private upload (<48 hex>.docx|pdf), a job folder (jobs/<24 hex>) or an export (exports/<32 hex>.zip).
  const root=path.resolve(process.env.STORAGE_PATH||'var/uploads');
  for(const key of keys){
   const valid=/^[a-f0-9]{48}\.(docx|pdf)$/i.test(key)||/^jobs\/[a-f0-9]{24}$/.test(key)||/^exports\/[a-f0-9]{32}\.zip$/.test(key);
   if(!valid)throw Error('Invalid private-file key.');
   const target=path.resolve(root,key);if(!target.startsWith(root+path.sep))throw Error('Invalid private-file path.');
   await rm(target,{recursive:true,force:true});
  }
 }});
}
export async function reconcileErasureLedger(){
 if(!retentionEnabled())return;
 let lines;try{lines=(await readFile(ledger(),'utf8')).trim().split('\n').filter(Boolean);}catch(error){if(error.code==='ENOENT')return;throw error;}
 const erased=new Set(lines.map(line=>{const item=JSON.parse(line);if(!/^[a-f0-9]{64}$/.test(item.tenantKey))throw Error('Invalid privacy erasure ledger.');return item.tenantKey;}));
 for(const ws of await allRows(entities().Workspace,{}))if(erased.has(createHash('sha256').update(ws.id).digest('hex')))await entities().Workspace.update(ws.id,{customer_state:'archived',status:'paused',legal_hold:false,purge_after:new Date(0).toISOString()});
 // Complete erasures before serving a database restored from an earlier backup.
 await runRetentionMaintenance(false);
}
