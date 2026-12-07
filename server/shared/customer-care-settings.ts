// v0.7 staff console (items 14, 15, 22): the owner-tunable settings for customer health, support SLAs and operations
// alerts. One platform settings row (PilotSettings name 'customer_care_settings'), so no schema change is needed for
// it. Every value is validated and clamped; anything not listed here is dropped.
export const CARE_SETTINGS='customer_care_settings';
export const SEVERITY_IDS=['P1','P2','P3','P4'] as const;
export type Severity=typeof SEVERITY_IDS[number];
export const SEVERITY_LABELS:Record<Severity,{name:string,meaning:string}>={
 P1:{name:'Critical',meaning:'The assistant is down for every visitor, visitors see wrong prices or facts, or another customer’s data may be visible.'},
 P2:{name:'High',meaning:'A main feature is not working (voice, leads, calendar or the website launcher) and there is no reasonable workaround.'},
 P3:{name:'Normal',meaning:'A question, or a fault with a workaround.'},
 P4:{name:'Low',meaning:'A suggestion or feature request.'},
};
// Health signal keys with their default weights. Billing signals (overage, failed payments) are added later by
// registering a signal in shared/customer-health.ts and giving it a weight here.
export const HEALTH_WEIGHT_KEYS=['usage_trend','quality','responsiveness','lead_trend','errors','support','staff_contact'] as const;
export const DEFAULT_CARE_SETTINGS={
 health:{weights:{usage_trend:20,quality:15,responsiveness:10,lead_trend:15,errors:15,support:15,staff_contact:10} as Record<string,number>,amber_below:70,red_below:45,contact_days:30},
 // Hours are UK business hours (09:00 to 17:00, Monday to Friday) unless the severity runs around the clock.
 support:{severities:{
  P1:{first_response_hours:1,resolution_hours:8,clock:'24x7'},
  P2:{first_response_hours:4,resolution_hours:24,clock:'business'},
  P3:{first_response_hours:8,resolution_hours:40,clock:'business'},
  P4:{first_response_hours:16,resolution_hours:80,clock:'business'},
 } as Record<Severity,{first_response_hours:number,resolution_hours:number,clock:'business'|'24x7'}>,warn_at:75},
 operations:{window_hours:24,min_sample:20,error_rate_percent:5,voice_failure_percent:10,slow_reply_percent:10,slow_reply_ms:8000,slow_voice_ms:4000},
 alert_emails:[] as string[],
};
export type CareSettings=typeof DEFAULT_CARE_SETTINGS;
const list=(rows:any)=>Array.isArray(rows)?rows:rows?.items||[];
const num=(value:any,min:number,max:number,fallback:number)=>{const n=Number(value);return Number.isFinite(n)?Math.min(max,Math.max(min,Math.round(n*100)/100)):fallback;};
const isEmail=(value:string)=>/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(value)&&value.length<=254;
// Merges an input over the defaults, clamping each value. Returns {settings} or {error} for values that cannot be
// clamped into sense (an amber threshold below the red one, an email address that is not one).
export function cleanCareSettings(input:any){
 const d=DEFAULT_CARE_SETTINGS,out:CareSettings=structuredClone(d);
 const weights:Record<string,number>={};
 for(const [key,fallback] of Object.entries({...d.health.weights,...Object.fromEntries(Object.keys(input?.health?.weights||{}).filter(k=>/^[a-z_]{2,40}$/.test(k)).map(k=>[k,0]))}))weights[key]=num(input?.health?.weights?.[key]??fallback,0,100,fallback as number);
 if(!Object.values(weights).some(v=>v>0))return {error:'Give at least one health signal a weight above 0.'};
 out.health={weights,amber_below:num(input?.health?.amber_below,1,100,d.health.amber_below),red_below:num(input?.health?.red_below,0,99,d.health.red_below),contact_days:num(input?.health?.contact_days,1,365,d.health.contact_days)};
 if(out.health.red_below>=out.health.amber_below)return {error:'The red threshold must be below the amber threshold.'};
 for(const id of SEVERITY_IDS){
  const given=input?.support?.severities?.[id]||{},fallback=d.support.severities[id];
  const first=num(given.first_response_hours,0.25,720,fallback.first_response_hours),resolution=num(given.resolution_hours,0.25,2160,fallback.resolution_hours);
  if(resolution<first)return {error:id+': the resolution time cannot be shorter than the first response time.'};
  out.support.severities[id]={first_response_hours:first,resolution_hours:resolution,clock:given.clock==='24x7'||given.clock==='business'?given.clock:fallback.clock};
 }
 out.support.warn_at=num(input?.support?.warn_at,10,99,d.support.warn_at);
 const o=input?.operations||{},od=d.operations;
 out.operations={window_hours:num(o.window_hours,1,168,od.window_hours),min_sample:num(o.min_sample,1,10000,od.min_sample),error_rate_percent:num(o.error_rate_percent,0.1,100,od.error_rate_percent),
  voice_failure_percent:num(o.voice_failure_percent,0.1,100,od.voice_failure_percent),slow_reply_percent:num(o.slow_reply_percent,0.1,100,od.slow_reply_percent),
  slow_reply_ms:num(o.slow_reply_ms,500,120000,od.slow_reply_ms),slow_voice_ms:num(o.slow_voice_ms,300,60000,od.slow_voice_ms)};
 const emails=[...new Set((Array.isArray(input?.alert_emails)?input.alert_emails:String(input?.alert_emails||'').split(/[\s,;]+/)).map((v:any)=>String(v).trim().toLowerCase()).filter(Boolean))] as string[];
 if(emails.length>20)return {error:'Use at most 20 alert email addresses.'};
 const bad=emails.find(v=>!isEmail(v));if(bad)return {error:'Check the alert email address '+bad+'.'};
 out.alert_emails=emails;
 return {settings:out};
}
export async function readCareSettings(service:any):Promise<CareSettings>{
 const row=list(await service.entities.PilotSettings.filter({name:CARE_SETTINGS},'-updated_date',1).catch(()=>[]))[0];
 const clean=cleanCareSettings(row?.settings||{});
 return 'settings' in clean?clean.settings!:structuredClone(DEFAULT_CARE_SETTINGS);
}
export async function saveCareSettings(service:any,input:any,email=''){
 const clean=cleanCareSettings(input);if('error' in clean)return clean;
 const before=await readCareSettings(service);
 const existing=list(await service.entities.PilotSettings.filter({name:CARE_SETTINGS},'-updated_date',1))[0];
 const value={settings:clean.settings,updated_by:String(email||'').slice(0,200)};
 if(existing)await service.entities.PilotSettings.update(existing.id,value);
 else await service.entities.PilotSettings.create({name:CARE_SETTINGS,enabled:true,...value});
 return {settings:clean.settings!,before};
}
// Small key/value row for the background schedule (last run times), kept beside the settings.
export const CARE_RUNS='customer_care_runs';
export async function readCareRuns(service:any){return list(await service.entities.PilotSettings.filter({name:CARE_RUNS},'-updated_date',1).catch(()=>[]))[0]||null;}
export async function writeCareRuns(service:any,patch:Record<string,string>){
 const row=await readCareRuns(service);
 if(row)return service.entities.PilotSettings.update(row.id,{runs:{...(row.runs||{}),...patch}});
 return service.entities.PilotSettings.create({name:CARE_RUNS,enabled:true,runs:patch});
}
