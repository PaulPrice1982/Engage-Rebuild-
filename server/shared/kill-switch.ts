// Spec v3.2 C1: the kill switch. Three switches; any one of them turns the assistant off on the website.
//  1. Customer: "Assistant on website" (Workspace.assistant_on_website, absent means on). Owner and customer admins.
//  2. Detent, per customer: Workspace.status. This is the staff "Pause assistant" of earlier versions, kept as one
//     concept: 'active' is on, 'paused' is off. Suspend, archive, restore and onboarding keep setting status exactly as
//     before, so a suspended or archived customer stays off and reactivation returns the switch to its earlier position.
//  3. Detent, whole platform: the platform settings row PilotSettings{name:'assistant_platform_switch'} (absent means on).
// When off, the widget configuration says "off" (the embed script then draws nothing), every visitor chat, voice and
// form endpoint refuses new turns, and live voice calls are ended with SWITCHED_OFF_LINE. Leads, bookings, history and
// settings are never touched. Every change is written to the staff audit log (who, when, which switch, reason).
// This module has no imports, so every visitor endpoint can read the switches cheaply; the audited changes are in
// kill-switch-admin.ts.

export const SWITCHED_OFF_LINE='Sorry, this chat has been switched off.';
// Visitors see the same line whether a call is ended or a new turn is refused.
export const SWITCHED_OFF_ERROR=SWITCHED_OFF_LINE;
export const DETENT_CONTACT='Contact your Detent account manager to switch it back on.';
export const PLATFORM_SWITCH='assistant_platform_switch';
// The public widget configuration may be cached for this long. Build six (15/12/2026): the cache (10 s) is shorter than
// the embed script's re-check (15 s, buildSnippet.js CHECK_MS), so every re-check reaches the server. Before, both were
// 20 s, so one cached answer could be reused and a change could take two cycles (up to about 40 s). A switch now
// reaches a page within about 15 s, and within about 20 s for code copied earlier (it re-checks every 20 s). Each open
// page makes one request every 15 s, against one every 20 to 40 s before.
// Build 6.1 (16/12/2026, hide within a few seconds): the re-check is now 5 s and the cache 3 s, still shorter than the
// re-check, so every re-check reaches the server and a launcher with no chat open goes within about 5 s (at most about
// 8 s if a shared cache in front of the server keeps an answer for its full 3 s). The re-check is cheap: the answer is a
// few dozen bytes, served from the configuration cache with no database read, and the browser revalidates it with its
// ETag (304, no body) when nothing changed. The embed skips the check while its tab is hidden and never has two in
// flight, so an open, visible page makes 12 requests a minute and a hidden one none. Code copied before 15/12/2026
// still re-checks every 20 s.
export const WIDGET_CONFIG_MAX_AGE_S=3;
export const EMBED_RECHECK_MS=5_000;
// Each serving process keeps the platform switch for at most this long, so one database read serves a burst of turns.
const PLATFORM_TTL_MS=2_000;
const REASON_MAX=500;

const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
export const cleanReason=(value:any)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,REASON_MAX);

export type PlatformSwitch={on:boolean;changed_at:string;changed_by:string;reason:string};
let cache:{at:number;value:PlatformSwitch|null}={at:0,value:null};
export function resetPlatformSwitchCache(){cache={at:0,value:null};}

export async function platformRow(service:any){return rows(await service.entities.PilotSettings.filter({name:PLATFORM_SWITCH},'-updated_date',1))[0]||null;}
// A failed read keeps the last known value, or on when there is none: a database fault must not silently switch every
// customer off (the endpoints that need the database fail on their own).
export async function readPlatformSwitch(service:any,{fresh=false}:{fresh?:boolean}={}):Promise<PlatformSwitch>{
 if(!fresh&&cache.value&&Date.now()-cache.at<PLATFORM_TTL_MS)return cache.value;
 try{
  const row=await platformRow(service);
  const value={on:row?.enabled!==false,changed_at:String(row?.changed_at||''),changed_by:String(row?.changed_by||''),reason:String(row?.reason||'')};
  cache={at:Date.now(),value};return value;
 }catch{return cache.value||{on:true,changed_at:'',changed_by:'',reason:''};}
}

export const customerSwitchOn=(ws:any)=>ws?.assistant_on_website!==false;
export const detentSwitchOn=(ws:any)=>ws?.status==='active';
// Suspended, archived or deleted customers and unfinished onboarding are off whatever the switches say.
export const accountBlocked=(ws:any)=>(!!ws?.customer_state&&ws.customer_state!=='active')||ws?.onboarding?.status==='draft';

export type OffReason='missing'|'platform'|'account'|'detent'|'customer'|null;
// Which switch (if any) has the assistant off, in the order a visitor is affected.
export function offReason(ws:any,platform?:{on:boolean}|null):OffReason{
 if(!ws)return 'missing';
 if(platform&&platform.on===false)return 'platform';
 if(accountBlocked(ws))return 'account';
 if(!detentSwitchOn(ws))return 'detent';
 if(!customerSwitchOn(ws))return 'customer';
 return null;
}
export async function assistantOffReason(service:any,ws:any,options:{fresh?:boolean}={}){return offReason(ws,await readPlatformSwitch(service,options));}

// The state of every switch, for the console. Customers see whether Detent has switched the assistant off, but not the
// staff member or their reason; staff see everything.
export function switchState(ws:any,platform:PlatformSwitch,{staff=false}:{staff?:boolean}={}){
 const reason=offReason(ws,platform);
 const detentOff=reason==='platform'||(!accountBlocked(ws)&&!detentSwitchOn(ws));
 return {
  on:!reason,reason,
  customer:{on:customerSwitchOn(ws),changed_at:String(ws?.assistant_switch_changed_at||''),changed_by:String(ws?.assistant_switch_changed_by||''),reason:String(ws?.assistant_switch_reason||'')},
  detent:{on:detentSwitchOn(ws),available:!accountBlocked(ws),...(staff?{changed_at:String(ws?.detent_switch_changed_at||''),changed_by:String(ws?.detent_switch_changed_by||''),reason:String(ws?.detent_switch_reason||'')}:{})},
  platform:{on:platform.on,...(staff?{changed_at:platform.changed_at,changed_by:platform.changed_by,reason:platform.reason}:{})},
  switchedOffByDetent:detentOff,
  account:accountBlocked(ws)?(ws?.onboarding?.status==='draft'?'onboarding':String(ws?.customer_state||'')):'',
  contact:DETENT_CONTACT,
 };
}

// Visitor endpoints: every function a website visitor can call with the public embed key. getWidgetConfig answers
// "off" itself; the others refuse new turns while the assistant is off (server/app.ts applies this to every request).
export const VISITOR_FUNCTIONS=['chatWithAgent','converseWithAgent','speakAgentReply','transcribeVoice','manageLiveVoice','switchConversationMode','resumeConversation','manageLeadRequest','calendarBooking','manageCallbacks','manageVisitorMemory','recordBookingLinkClick','recordDisplayTiming','manageBridalSpeechEngine','shopWithAgent'];
// A live voice call may still post its status, receipts and stop while it is being ended, so those few actions pass;
// the call itself is ended by the live voice runtime (endSwitchedOffVoice).
const passWhileOff=(name:string,body:any)=>name==='manageLiveVoice'&&['status','stop'].includes(String(body?.action||''));
export async function visitorGate(service:any,name:string,body:any,findByKey:(key:string)=>Promise<any>){
 if(!VISITOR_FUNCTIONS.includes(name)||typeof body?.key!=='string'||!body.key||passWhileOff(name,body))return null;
 // v0.7 booking reliability (L3): fails closed. If the switches cannot be read (a database fault) a visitor turn,
 // form or booking is refused with "try again" rather than let through: the handlers check only the workspace status,
 // so letting it through could serve a customer who has switched the assistant off. The database is down then anyway.
 let ws:any=null;
 try{ws=await findByKey(body.key);}catch{return GATE_UNAVAILABLE;}
 if(!ws)return null; // An unknown key gets each endpoint's own answer.
 let reason:any;
 try{reason=await assistantOffReason(service,ws);}catch{return GATE_UNAVAILABLE;}
 return reason?{status:403,body:{error:SWITCHED_OFF_ERROR,switchedOff:true}}:null;
}
export const GATE_UNAVAILABLE_ERROR='Sorry, the assistant is unavailable just now. Please try again in a moment.';
const GATE_UNAVAILABLE={status:503,body:{error:GATE_UNAVAILABLE_ERROR,retry:true}};
