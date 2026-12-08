// Go-live rehearsal R4: at API and worker start in production, check the settings docs/GO-LIVE.md section 2 marks as
// required. One log line per problem, naming the setting only: a value is never logged, measured or echoed.
// GO-LIVE.md section 2 "Required" settings that do not stop start-up are logged as errors; optional ones as warnings.
// Start-up stops (fail fast) only where running without the setting is already broken: without the SQL connection
// settings nothing can be read or written. Everything else is logged and the process starts, because visitors can
// still be answered (for example without SMTP, emails fail but chat works).
export type SettingFinding={setting:string,level:'fatal'|'error'|'warning',reason:string};
export const NODE_ENV_NOT_PRODUCTION='NODE_ENV is not production on an https site: cookies are not Secure and settings are not checked';
const present=(env:NodeJS.ProcessEnv,name:string)=>String(env[name]??'').trim().length>0;

export function checkRequiredSettings(env:NodeJS.ProcessEnv=process.env,role:'api'|'worker'='api'):SettingFinding[]{
 // Auditor (Low a): an https site that is not running in production mode gets no Secure cookies and no checks at all.
 if(env.NODE_ENV!=='production')return /^https:\/\//i.test(String(env.PUBLIC_ORIGIN||'').trim())?[{setting:'NODE_ENV',level:'error',reason:NODE_ENV_NOT_PRODUCTION}]:[];
 const findings:SettingFinding[]=[];
 const add=(setting:string,level:SettingFinding['level'],reason:string)=>findings.push({setting,level,reason});
 // TOKEN_ENCRYPTION_KEY first: saved OpenAI and SMTP keys, calendar connections, conversation archives and staff-saved
 // secrets are encrypted with it. Without it (or with the wrong length) those fail every time they are used.
 if(!present(env,'TOKEN_ENCRYPTION_KEY'))add('TOKEN_ENCRYPTION_KEY','error','missing: saved provider keys, calendar connections and conversation archives cannot be read or written');
 else if(Buffer.from(String(env.TOKEN_ENCRYPTION_KEY),'base64').length!==32)add('TOKEN_ENCRYPTION_KEY','error','set but not 32 bytes in base64: saved provider keys, calendar connections and conversation archives cannot be read or written');
 if(String(env.DB_ENGINE||'').toLowerCase()!=='sqlite')for(const name of ['SQL_SERVER','SQL_DATABASE','SQL_USER','SQL_PASSWORD'])
  if(!present(env,name))add(name,'fatal','missing: the database cannot be reached');
 if(role==='api'&&!present(env,'PUBLIC_ORIGIN'))add('PUBLIC_ORIGIN','fatal','missing: the API refuses to start without the public HTTPS address');
 if(!present(env,'STORAGE_PATH'))add('STORAGE_PATH','warning','missing: uploads go to ./var/uploads inside the application folder');
 for(const name of ['SMTP_HOST','SMTP_FROM'])if(!present(env,name))add(name,'error','missing: invitations, password resets and notifications cannot be emailed unless SMTP is saved in Command Centre');
 if(!present(env,'OPENAI_API_KEY'))add('OPENAI_API_KEY','warning','not set: the assistant answers only if a key is saved in Command Centre (OpenAI integration)');
 if(!present(env,'ENGAGE_CAPABILITIES'))add('ENGAGE_CAPABILITIES','error','missing: the features this environment allows are not switched on');
 if(!present(env,'ENGAGE_PLATFORM_OWNERS'))add('ENGAGE_PLATFORM_OWNERS','error','missing: only the first owner account is a platform owner');
 if(!present(env,'STAFF_AUDIT_KEY'))add('STAFF_AUDIT_KEY','error','missing: staff audit entries are hashed but not signed');
 if(!present(env,'STAFF_AUDIT_ANCHOR_EMAIL'))add('STAFF_AUDIT_ANCHOR_EMAIL','error','missing: no daily staff audit checkpoint email');
 if(Number(env.ENGAGE_SERVING_PROCESSES)>1&&!present(env,'ENGAGE_INTERNAL_SECRET'))add('ENGAGE_INTERNAL_SECRET','error','missing with more than one serving process: a voice call cannot be passed to the process that owns it');
 // ENGAGE_RETENTION and PRIVACY_ERASURE_LEDGER are reported by the worker's retention check (runtime/retention.ts).
 return findings;
}

// Logs each finding once and returns whether start-up must stop.
export function reportRequiredSettings(role:'api'|'worker',env:NodeJS.ProcessEnv=process.env,log:{error:(line:string)=>void,warn:(line:string)=>void}=console){
 const findings=checkRequiredSettings(env,role);
 for(const item of findings){
  const line=JSON.stringify({event:'config_setting',level:item.level==='warning'?'warning':'error',process:role,setting:item.setting,reason:item.reason});
  if(item.level==='warning')log.warn(line);else log.error(line);
 }
 const fatal=findings.filter(item=>item.level==='fatal').map(item=>item.setting);
 if(fatal.length)log.error(JSON.stringify({event:'config_fatal',process:role,settings:fatal,message:'Start-up stopped: set '+fatal.join(', ')+' in .env (docs/GO-LIVE.md section 2).'}));
 return {fatal:fatal.length>0,findings};
}
