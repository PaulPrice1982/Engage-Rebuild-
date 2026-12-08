// v0.7 fix-staff: staff console billing, audit and GDPR findings (docs/reviews/REVIEW-STAFF.md findings 2, 4, 6, 7, 8,
// 9, 11, 12 and 13) and scope audit gap 14 (Live voice minutes on a crash, Live text usage, realtime rates).
// Synthetic data only. Hand calculations are written next to each expectation.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {schemas} from '../../server/runtime/schema.ts';
import {EXPORT_PARTS,EXPORT_EXCLUDED,runCustomerExport} from '../../server/shared/customer-export.ts';
import {applyRetention,KEPT_ON_PURGE} from '../../server/shared/retention.ts';
import * as billing from '../../server/shared/billing.ts';
import {recordStaffAudit,verifyStaffAudit,auditHash,anchorStaffAudit,readAnchors,checkAnchors} from '../../server/shared/staff-audit.ts';
import {chainOrder} from '../../server/shared/staff-governance.ts';
import {realtimeTokens} from '../../server/shared/usage.ts';
import {rateTable,seedRows,rateFor} from '../../server/shared/provider-rates.ts';

// The sign-in limit tests at the end use the real shared counter on a throwaway SQLite database. Nothing above them
// loads the store, so it is chosen here before anything imports it.
import {mkdtempSync} from 'node:fs';
const limitDir=mkdtempSync(path.join(tmpdir(),'engage-limit-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:path.join(limitDir,'engage.sqlite')});
test.after(async()=>{const store=await import('../../server/runtime/store.ts');await store.closeDatabase().catch(()=>{});await rm(limitDir,{recursive:true,force:true});});
const {applySubscriptionChange,catalogueSeed,termsOn,monthCharges,classifyUsage,billableReplyCount,reconcileOpenVoiceRecords,callSeconds,billableMinutes}=billing;
const tiers=catalogueSeed(),tier=(key:string)=>tiers.find(row=>row.key===key);
const subscribe=(key:string,start:string,extra:any={})=>({id:'sub-1',...applySubscriptionChange(null,{tier_key:key,billing_cycle:'monthly',currency:'GBP',start_date:start,workspace_id:'A',...extra},tier(key),start).record});
// The memory service has no list(); the staff audit writer reads the newest events with it.
const withList=(f:any)=>({entities:new Proxy({},{get:(_t,name:string)=>{const entity=f.service.entities[name];return {...entity,list:(sort:any,limit:any,skip:any)=>entity.filter({},sort,limit,skip)};}})});
const OWNER={email:'owner@detent.example',role:'admin',staff_role:'owner'},ADMIN={email:'admin@detent.example',role:'admin',staff_role:'administrator'};

// ---------- finding 6: GDPR export covers every personal-data table ----------
// Column names that hold visitor or user personal data. A new table with any of these and a workspace_id must be
// exported, or deliberately excluded below with a reason the reviewer agreed.
const PERSONAL=/(^|_)(email|phone|name|visitor|customer|recipient|contact|content|transcript|message|messages|items|answers|details|description|notes?|address|evidence|body|detail|consent_text|request_summary|response_summary|ciphertext)($|_)/i;
const AGREED_PERSONAL_EXCLUSIONS=['ConversationArchive','StaffAuditEvent','StaffNote'];
test('GDPR export: every table with a workspace_id is exported or excluded with a reason, and personal data is never left out silently',()=>{
 const exported=new Set(EXPORT_PARTS.map(part=>part.entity));
 const tenant=Object.keys(schemas).filter(name=>schemas[name].properties?.workspace_id);
 for(const name of tenant){
  assert.ok(exported.has(name)!==(name in EXPORT_EXCLUDED),name+' must be either exported or listed in EXPORT_EXCLUDED, not both and not neither');
  if(name in EXPORT_EXCLUDED)assert.ok(String(EXPORT_EXCLUDED[name]).length>=20,name+' needs a real reason');
  const personal=Object.keys(schemas[name].properties).filter(column=>column!=='workspace_id'&&PERSONAL.test(column));
  if(personal.length&&!exported.has(name))assert.ok(AGREED_PERSONAL_EXCLUSIONS.includes(name),name+' holds personal data ('+personal.join(', ')+') but is not in the GDPR export');
 }
 for(const name of ['Conversation','Message','LeadRequest','LeadAnswer','LeadActivity','Contact','CallbackRequest','CallbackActivity','Booking','LiveHandover','KnowledgeSource','CommunicationLog','ContentSend','TeamPerson','TeamAvailability','PilotGrant','SupportRequest','PipelineEvent','DetentActionRun','ConversationAuditEvent','CommerceOrder','AgentUsage','VoiceUsage'])
  assert.ok(exported.has(name),name+' is exported');
 assert.equal(new Set(EXPORT_PARTS.map(part=>part.file)).size,EXPORT_PARTS.length,'one file per table');
});

test('GDPR export writes users, live handovers and callback activity, and the README names what is left out',async()=>{
 const dir=await mkdtemp(path.join(tmpdir(),'engage-export-'));const old=process.env.STORAGE_PATH;process.env.STORAGE_PATH=dir;
 try{
  const f=memoryService({AuthAccount:[{id:'acc',email:'boss@shop.example',full_name:'Bea Boss',password_hash:'never',last_login_at:'2026-12-01T09:00:00Z'}],
   LiveHandover:[{id:'h',workspace_id:'A',accepted_by_name:'Sam'}],LiveHandoverOther:[],CallbackActivity:[{id:'ca',workspace_id:'A',detail:'Called back'}],ConversationArchive:[{id:'x',workspace_id:'A',ciphertext:'SECRET-CIPHER'}]});
  const result=await runCustomerExport(f.service,{id:'A',business_name:'Bridal Synthetic',owner_email:'boss@shop.example',admin_emails:['helper@shop.example']},{cancelled:()=>false,step:async()=>{}});
  assert.equal(result.counts.LiveHandover,1);assert.equal(result.counts.CallbackActivity,1);assert.equal('ConversationArchive' in result.counts,false);
  const zip=await readFile(path.join(dir,'exports',result.file+'.zip'));const {inflateRawSync}=await import('node:zlib');
  const end=zip.lastIndexOf(Buffer.from([0x50,0x4b,0x05,0x06])),count=zip.readUInt16LE(end+10);let at=zip.readUInt32LE(end+16);const files:Record<string,string>={};
  for(let i=0;i<count;i++){const size=zip.readUInt32LE(at+20),nameLength=zip.readUInt16LE(at+28),offset=zip.readUInt32LE(at+42),name=zip.subarray(at+46,at+46+nameLength).toString();const local=offset+30+zip.readUInt16LE(offset+26)+zip.readUInt16LE(offset+28);files[name]=inflateRawSync(zip.subarray(local,local+size)).toString('utf8');at+=46+nameLength+zip.readUInt16LE(at+30)+zip.readUInt16LE(at+32);}
  const users=JSON.parse(files['users.json']);
  assert.deepEqual(users.map((u:any)=>[u.email,u.role]),[['boss@shop.example','primary_admin'],['helper@shop.example','customer_admin']]);
  assert.equal(users[0].full_name,'Bea Boss');assert.doesNotMatch(files['users.json'],/never/,'no credential');
  assert.match(files['live-handovers.json'],/Sam/);assert.match(files['callback-activity.json'],/Called back/);
  assert.doesNotMatch(Object.values(files).join('\n'),/SECRET-CIPHER/);assert.match(files['README.txt'],/Left out: .*ConversationArchive/);
 }finally{process.env.STORAGE_PATH=old;await rm(dir,{recursive:true,force:true});}
});

// ---------- finding 4: the purge keeps the audit chain and is audited ----------
test('30-day purge keeps every staff audit row, records customer.purged first, and the chain still verifies',async()=>{
 const f=memoryService({Workspace:[{id:'A',customer_state:'archived',purge_after:'2026-11-01T00:00:00Z'},{id:'B'}],Message:[{id:'m',workspace_id:'A'}]});
 const service=withList(f);
 for(const [ws,action] of [['A','customer.archived'],['B','customer.note_added'],['A','customer.user_added'],['B','plan.assign']])
  await recordStaffAudit(service,{workspaceId:ws,actor:'owner@detent.example',action});
 assert.deepEqual(KEPT_ON_PURGE,['StaffAuditEvent']);
 const report=await applyRetention({service,lock:f.lock,now:new Date('2026-12-07T10:00:00Z'),tenantEntities:['Message','StaffAuditEvent'],eraseFiles:async()=>{}});
 assert.equal(report.purged,1);assert.equal(f.tables.Message.length,0);assert.deepEqual(f.tables.Workspace.map((w:any)=>w.id),['B']);
 const events=f.tables.StaffAuditEvent;
 assert.equal(events.length,5,'the four earlier events are kept and the purge adds one');
 const purged=events.at(-1);assert.equal(purged.action,'customer.purged');assert.equal(purged.actor,'system');assert.match(purged.detail,/"tenant_key":"[a-f0-9]{64}"/);
 assert.deepEqual(verifyStaffAudit(chainOrder(events)),{ok:true,checked:5});
});

// ---------- finding 9: anonymised conversations keep their billable reply count ----------
test('anonymisation stores the billable reply count, keeps test and voice flags, and a recalculation bills the same',async()=>{
 const old=process.env.TOKEN_ENCRYPTION_KEY;process.env.TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,4).toString('base64');
 try{
  const at='2026-10-20T10:00:00.000Z';
  const f=memoryService({Workspace:[{id:'A'}],Conversation:[{id:'c',workspace_id:'A',created_date:at,updated_date:at},{id:'t',workspace_id:'A',created_date:at,updated_date:at,test_harness:true}],
   Message:[
    {id:'1',workspace_id:'A',conversation_id:'c',role:'visitor',content:'Do you have size 12?',created_date:at},
    {id:'2',workspace_id:'A',conversation_id:'c',role:'agent',content:'Yes we do.',turn_trace:{channel:'text',answer_status:'answered'},created_date:at},
    {id:'3',workspace_id:'A',conversation_id:'c',role:'agent',content:'Sam has joined the chat',author_kind:'handover_notice',created_date:at},
    {id:'4',workspace_id:'A',conversation_id:'c',role:'agent',content:'Sorry',error:true,created_date:at},
    {id:'5',workspace_id:'A',conversation_id:'c',role:'agent',content:'Please call 999',turn_trace:{answer_status:'safe_escalation'},created_date:at},
    {id:'6',workspace_id:'A',conversation_id:'t',role:'agent',content:'Test',turn_trace:{channel:'text'},created_date:at}]});
  // Billable: only message 2. The old stored count (agent_reply_count) would have been 4.
  assert.equal(billableReplyCount({id:'c'},f.tables.Message.filter((m:any)=>m.conversation_id==='c')),1);
  await applyRetention({service:f.service,lock:f.lock,now:new Date('2026-12-07T10:00:00Z'),tenantEntities:[],eraseFiles:async()=>{}});
  const c=f.tables.Conversation.find((r:any)=>r.id==='c'),t=f.tables.Conversation.find((r:any)=>r.id==='t');
  assert.equal(c.anonymised,true);assert.equal(c.agent_reply_count,4);assert.equal(c.billable_reply_count,1);assert.equal(t.test_harness,true);
  const days=classifyUsage({conversations:f.tables.Conversation,messages:[],usage:[]},'Europe/London');
  assert.equal(days.get('2026-10-20').replies,1,'one reply, and the test conversation is not billed');
  // Older anonymised rows without the exact count keep the earlier behaviour.
  assert.equal(classifyUsage({conversations:[{id:'old',created_date:at,anonymised:true,agent_reply_count:3}]},'Europe/London').get('2026-10-20').replies,3);
 }finally{process.env.TOKEN_ENCRYPTION_KEY=old;}
});

test('a final summary for a day older than retention survives a SUMMARY_VERSION bump',async()=>{
 const f=memoryService({Workspace:[{id:'A',display_timezone:'Europe/London',created_date:'2026-09-01T00:00:00Z'}],CustomerSubscription:[],PlanTier:[],
  UsageDailySummary:[{id:'s',workspace_id:'A',date:'2026-10-05',time_zone:'Europe/London',version:billing.SUMMARY_VERSION-1,final:true,replies:42,pricing_key:''}]});
 const ws=f.tables.Workspace[0],context=await billing.pricingContext(f.service,ws);
 f.tables.UsageDailySummary[0].pricing_key=context.keyFor('2026-10-05');
 const rows=await billing.ensureDailySummaries(f.service,ws,'2026-10-05','2026-10-05',{now:new Date('2026-12-07T10:00:00Z'),context});
 assert.equal(rows.get('2026-10-05').replies,42,'kept, not recomputed from messages that retention removed');
});

// ---------- finding 2: a discount ending mid-month ----------
test('a discount ending mid-month changes only the fee: the allowance stays whole and no overage is charged under it',()=>{
 // Tier 1: £100 a month, 210 replies included. 10% discount until 15/11. 200 replies between 01/11 and 10/11.
 const sub=subscribe('tier-1','2026-11-01',{discount_pct:10,discount_end_date:'2026-11-15'});
 const days=new Map();for(let d=1;d<=10;d++)days.set('2026-11-'+String(d).padStart(2,'0'),{replies:20,voice_minutes:0});
 const c=monthCharges(sub,'2026-11',days);
 assert.equal(c.parts.length,1,'one part: the plan did not change');
 assert.equal(c.included_replies,210);assert.equal(c.used_replies,200);assert.equal(c.overage_replies,0);assert.equal(c.overage_charge,0);
 // Fee: 15 days at £90/30 = £45.00 plus 15 days at £100/30 = £50.00.
 assert.equal(c.plan_fee,95);assert.equal(c.total,95);assert.deepEqual(c.notes,[]);
 assert.equal(c.parts[0].plan.discount_pct,10);assert.equal(c.parts[0].plan.discount_days,15);
 // A real plan change still splits the month and says so.
 const changed=applySubscriptionChange(sub,{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-11-16'},tier('tier-2'),'2026-11-20').record;
 assert.equal(monthCharges(changed,'2026-11',days).parts.length,2);
});

// ---------- findings 7 and 8: pending changes and closed months ----------
test('a later pending change is kept by a change today, and a change before this month is refused unless restated',()=>{
 const start=subscribe('tier-1','2026-10-01');
 const pending=applySubscriptionChange(start,{tier_key:'tier-3',billing_cycle:'monthly',currency:'GBP',effective_date:'2027-01-01'},tier('tier-3'),'2026-12-07').record;
 const discount=applySubscriptionChange(pending,{tier_key:'tier-1',billing_cycle:'monthly',currency:'GBP',discount_pct:10},tier('tier-1'),'2026-12-07').record;
 assert.equal(discount.pending_change?.effective_date,'2027-01-01','the January change is still waiting');assert.equal(termsOn(discount,'2027-01-02').tier_key,'tier-3');
 // Backdated into October (a closed month) on 07/12.
 const refused=applySubscriptionChange(start,{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-10-01'},tier('tier-2'),'2026-12-07');
 assert.match(refused.error,/before 01\/12\/2026/);
 const restated=applySubscriptionChange(start,{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-10-01',restate:true},tier('tier-2'),'2026-12-07').record;
 assert.equal(restated.history.length,1,'the replaced plan is kept');assert.equal(restated.history[0].terms.tier_key,'tier-1');assert.equal(restated.history[0].superseded,true);
 assert.equal(termsOn(restated,'2026-10-15').tier_key,'tier-2','a superseded entry is ignored for charges');
 // Within this month a change from its plan's own start still keeps history.
 const thisMonth=subscribe('tier-1','2026-12-01');
 const same=applySubscriptionChange(thisMonth,{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-12-01'},tier('tier-2'),'2026-12-07').record;
 assert.equal(same.history.length,1);assert.equal(termsOn(same,'2026-12-03').tier_key,'tier-2');
});

async function billingFunction(seed:any,user:()=>any,now=new Date('2026-12-07T10:00:00.000Z')){
 const f=memoryService(seed);const service=withList(f);
 const {default:handler}=await loadSource('server/functions/manageBilling/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>user()},'../../runtime/store.ts':{atomic:f.lock}});
 return {f,service,call:async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageBilling',{method:'POST',body:JSON.stringify(body)}),{lock:f.lock,now});return {status:res.status,data:await res.json()};}};
}
const WS={id:'A',business_name:'Synthetic Bridal',owner_email:'owner@shop.example',display_timezone:'Europe/London',created_date:'2026-09-01T09:00:00.000Z'};

test('manageBilling: a due pending change survives the next staff save, restating needs an owner and a reason',async()=>{
 let user:any=OWNER;
 const start=subscribe('tier-1','2026-10-01');
 const pending={...start,pending_change:{effective_date:'2026-12-01',terms:applySubscriptionChange(start,{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-12-01'},tier('tier-2'),'2026-11-20').record.pending_change.terms}};
 const {f,call}=await billingFunction({Workspace:[WS],CustomerSubscription:[pending]},()=>user);
 const view=await call({action:'subscription',workspaceId:'A'});
 assert.equal(view.data.subscription.tier_key,'tier-2','staff edit the plan that applies today');assert.equal(view.data.closedBefore,'2026-12-01');
 const saved=await call({action:'saveSubscription',workspaceId:'A',reason:'Add a discount',subscription:{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',discount_pct:10}});
 assert.equal(saved.status,200,JSON.stringify(saved.data));
 const row=f.tables.CustomerSubscription[0];
 assert.equal(termsOn(row,'2026-12-03').tier_key,'tier-2','01/12 to 06/12 stays on Tier 2');assert.equal(termsOn(row,'2026-11-20').tier_key,'tier-1');
 assert.deepEqual(f.tables.StaffAuditEvent.map((e:any)=>e.action),['plan.change_applied','plan.update']);
 // Restating: a customer on Tier 1 since 01/10 with no later change.
 const other=await billingFunction({Workspace:[WS],CustomerSubscription:[subscribe('tier-1','2026-10-01')]},()=>user);
 const back={action:'saveSubscription',workspaceId:'A',subscription:{tier_key:'tier-3',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-10-01',restate:true}};
 assert.equal((await other.call({...back,subscription:{...back.subscription,restate:false},reason:'Backdate'})).status,400,'a closed month is refused without restating');
 assert.equal((await other.call({...back,reason:''})).status,400,'restating needs a reason');
 user=ADMIN;assert.equal((await other.call({...back,reason:'Contract signed in October'})).status,403,'administrators cannot restate');
 user=OWNER;const ok=await other.call({...back,reason:'Contract signed in October'});assert.equal(ok.status,200,JSON.stringify(ok.data));
 assert.equal(other.f.tables.StaffAuditEvent.at(-1).action,'plan.restated');assert.equal(other.f.tables.CustomerSubscription[0].history.length,1,'the October plan is kept in history');
});

// ---------- finding 12: a change and its audit entry commit together ----------
test('manageBilling: when the audit entry cannot be written the change is not saved',async()=>{
 const {f,service,call}=await billingFunction({Workspace:[WS]},()=>OWNER);
 await call({action:'catalogue'});const before=structuredClone(f.tables.PlanTier);
 const original=service.entities.StaffAuditEvent;
 Object.defineProperty(service,'entities',{value:new Proxy({},{get:(_t,name:string)=>name==='StaffAuditEvent'?{...original,create:async()=>{throw Error('audit store down');}}:(withList(f).entities as any)[name]})});
 const result=await call({action:'saveTier',id:before[0].id,tier:{monthly_fee:1},reason:'Price change'});
 assert.equal(result.status,500);assert.deepEqual(f.tables.PlanTier,before,'the price change was rolled back');
 const sub=await call({action:'saveSubscription',workspaceId:'A',reason:'New plan',subscription:{tier_key:'tier-1',billing_cycle:'monthly',currency:'GBP'}});
 assert.equal(sub.status,500);assert.equal((f.tables.CustomerSubscription||[]).length,0);
});

// ---------- finding 11: legal hold ----------
test('legal hold: anyone on staff can place one; only an owner can lift it, with a reason, and it is audited',async()=>{
 let user:any=ADMIN;
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@shop.example',legal_hold:false}],StaffAuditEvent:[]});const service=withList(f);
 const {default:handler}=await loadSource('server/functions/manageCommercial/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:f.tables.Workspace[0]})}});
 const call=async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageCommercial',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:res.status,data:await res.json()};};
 assert.equal((await call({action:'get'})).data.canClearHold,false);
 assert.equal((await call({action:'save',settings:{legal_hold:true,legal_hold_reason:'Solicitor letter 12/2026'}})).status,200);
 assert.equal(f.tables.Workspace[0].legal_hold,true);
 const refused=await call({action:'save',settings:{legal_hold:false}});assert.equal(refused.status,403);assert.match(refused.data.error,/platform owner/);
 assert.equal(f.tables.Workspace[0].legal_hold,true);
 user=OWNER;assert.equal((await call({action:'get'})).data.canClearHold,true);
 assert.equal((await call({action:'save',settings:{legal_hold:false}})).status,400,'a reason is needed');
 assert.equal((await call({action:'save',settings:{legal_hold:false,legal_hold_lift_reason:'Matter closed by the solicitor'}})).status,200);
 assert.equal(f.tables.Workspace[0].legal_hold,false);
 const lifted=f.tables.StaffAuditEvent.find((e:any)=>e.action==='customer.legal_hold_lifted');assert.equal(lifted.reason,'Matter closed by the solicitor');assert.equal(lifted.actor,'owner@detent.example');
});

// ---------- finding 13: tamper evidence ----------
test('audit chain: keyed events cannot be forged with a plain hash, and checkpoints catch removed newest events',async()=>{
 const oldKey=process.env.STAFF_AUDIT_KEY;process.env.STAFF_AUDIT_KEY='k'.repeat(40);
 const dir=await mkdtemp(path.join(tmpdir(),'engage-anchor-')),file=path.join(dir,'anchors.jsonl');
 try{
  const f=memoryService({});const service=withList(f);
  for(const action of ['plan.assign','customer.suspended','customer.reactivated'])await recordStaffAudit(service,{workspaceId:'A',actor:'owner@detent.example',action});
  const events=f.tables.StaffAuditEvent;assert.ok(events.every((e:any)=>e.keyed===true));
  assert.equal(verifyStaffAudit(chainOrder(events)).ok,true);
  assert.equal(verifyStaffAudit(chainOrder(events),{key:''}).reason,'key_missing','without the key a keyed event is reported, not passed');
  // A database writer rewrites the middle event and recomputes a plain hash: verification fails.
  const forged=structuredClone(events);const {workspace_id,actor,detail,reason,at,prev_hash}=forged[1];
  forged[1].action='customer.note_added';forged[1].hash=auditHash(prev_hash,{workspace_id,actor,action:'customer.note_added',detail,reason,at,prev_hash,keyed:true});
  assert.equal(verifyStaffAudit(chainOrder(forged)).ok,false);
  // Checkpoint, then delete the newest event: the chain alone still verifies, the checkpoint does not.
  const sent:any[]=[];
  const anchor=await anchorStaffAudit({ordered:chainOrder(events),file,now:new Date('2026-12-08T01:00:00Z'),log:()=>{},send:async(mail:any)=>sent.push(mail),to:'owner@detent.example'});
  assert.equal(anchor.count,3);assert.equal(anchor.emailed,true);assert.equal(sent.length,1);assert.match(sent[0].body,/Latest event hash: [a-f0-9]{64}/);
  assert.match(sent[0].subject,/checkpoint 08\/12\/2026$/,'the subject date is DD/MM/YYYY, as everything a person reads');
  await anchorStaffAudit({ordered:chainOrder(events),file,now:new Date('2026-12-08T01:15:00Z'),log:()=>{},send:async(mail:any)=>sent.push(mail),to:'owner@detent.example'});
  assert.equal(sent.length,1,'one email a day');assert.equal((await readAnchors(file)).length,1,'an unchanged head is not written again');
  const truncated=chainOrder(events).slice(0,2);
  assert.equal(verifyStaffAudit(truncated).ok,true);
  const check=checkAnchors(truncated,await readAnchors(file));assert.equal(check.ok,false);assert.equal(check.failed?.missing,true);
  assert.equal(checkAnchors(chainOrder(events),await readAnchors(file)).ok,true);
 }finally{if(oldKey===undefined)delete process.env.STAFF_AUDIT_KEY;else process.env.STAFF_AUDIT_KEY=oldKey;await rm(dir,{recursive:true,force:true});}
});

// ---------- scope audit gap 14 ----------
test('voice call records left open by a stopped process are closed at their last written length and billed',async()=>{
 const now=new Date('2026-12-07T12:00:00Z');
 const f=memoryService({AgentUsage:[
  {id:'crashed',workspace_id:'A',operation:'live_voice_session',status:'open',created_date:'2026-12-07T10:00:00Z',connected_seconds:95,duration_seconds:95,duration_reported:true,last_seen_at:'2026-12-07T10:01:35Z'},
  {id:'early',workspace_id:'A',operation:'live_voice_session',status:'open',created_date:'2026-12-07T10:00:00Z'},
  {id:'live',workspace_id:'A',operation:'live_voice_session',status:'open',created_date:'2026-12-07T11:50:00Z',connected_seconds:30},
  {id:'text',workspace_id:'A',operation:'model',status:'returned',created_date:'2026-12-07T10:00:00Z'}]});
 assert.equal(await reconcileOpenVoiceRecords({service:f.service,now}),2);
 const row=(id:string)=>f.tables.AgentUsage.find((r:any)=>r.id===id);
 assert.equal(row('crashed').status,'closed');assert.equal(row('crashed').ended_at,'2026-12-07T10:01:35Z');assert.equal(row('crashed').ended_reason,'reconciled');
 // 95 seconds is two billable minutes (rounded up per call).
 assert.equal(billableMinutes(callSeconds(row('crashed'))),2);
 assert.equal(callSeconds(row('early')),0,'a length that was never written is not guessed');
 assert.equal(row('live').status,'open','a call that may still be running is left alone');
 const source=await readFile('server/runtime/live-voice.ts','utf8');
 assert.match(source,/VOICE_CHECKPOINT_MS=15_000/);assert.match(source,/connected_seconds:seconds,last_seen_at/);
});

test('Live text usage is recorded per response, and gpt-realtime-2 text and audio tokens are priced',async()=>{
 const {openTextSession}=await import('../../server/shared/live-text.ts');
 let socket:any;class Socket{handlers:any={};constructor(){socket=this;setImmediate(()=>this.handlers.open?.());}on(e:string,f:any){this.handlers[e]=f;}once(e:string,f:any){this.handlers[e]=f;}send(){}close(){}}
 const session:any=await openTextSession({apiKey:'k',instructions:'i',Socket});
 const seen:any[]=[];session.onUsage=(usage:any)=>seen.push(usage);
 socket.handlers.message(JSON.stringify({type:'response.done',response:{usage:{input_tokens:1200,output_tokens:80,input_token_details:{cached_tokens:1000}}}}));
 assert.equal(seen.length,1);
 assert.deepEqual(realtimeTokens(seen[0]),{input_tokens:1200,output_tokens:80,input_tokens_details:{cached_tokens:1000}});
 assert.match(await readFile('server/shared/live-chat.ts','utf8'),/onUsage:\(usage:any\)=>void recordModelUsage\(service,workspace,'openai',liveModel\(\)/);
 const table=rateTable(seedRows());
 assert.equal(rateFor(table,'openai','gpt-realtime-2','input_token','2026-12-08')?.rate_usd,4);
 assert.equal(rateFor(table,'openai','gpt-realtime-2','output_token','2026-12-08')?.rate_usd,24);
 assert.equal(rateFor(table,'openai','gpt-realtime-2','audio_output_token','2026-12-08')?.rate_usd,64);
 assert.equal(rateFor(table,'openai','gpt-realtime-2','minute','2026-12-08')?.rate_usd,null,'the per-minute voice rate is entered by staff, never guessed');
 assert.equal(billing.BILL_SAFEGUARDING_REPLIES,false);
});

test('production maintenance runs billing, plan alerts and the audit checkpoint when retention is on',async()=>{
 const source=await readFile('server/runtime/daily-maintenance.ts','utf8');
 assert.match(source,/PRODUCTION_JOBS=\['retention','billing','usage_alerts','audit_anchor'\]/);
});

// ---------- RC2 audit: a missing staff role is an administrator; configured owners can never be locked out ----------
test('staff roles: no role reads as administrator, explicit owners stay owners, ENGAGE_PLATFORM_OWNERS are always owners',async()=>{
 const {staffRole,storedStaffRole,requireStaffRole}=await import('../../server/shared/staff-governance.ts');
 const {publicAccount}=await import('../../server/runtime/auth.ts');
 const old=process.env.ENGAGE_PLATFORM_OWNERS;
 try{
  delete process.env.ENGAGE_PLATFORM_OWNERS;
  assert.equal(staffRole({role:'admin',email:'legacy@detent.example'}),'administrator','a missing role never grants owner powers');
  assert.equal(requireStaffRole({role:'admin',email:'legacy@detent.example'},'owner')?.status,403);
  assert.equal(staffRole({role:'admin',staff_role:'owner',email:'boss@detent.example'}),'owner');
  assert.equal(storedStaffRole(undefined,'legacy@detent.example'),'administrator');assert.equal(storedStaffRole('owner'),'owner');
  assert.equal(publicAccount({id:'a',email:'legacy@detent.example',role:'admin'}).staff_role,'administrator');
  process.env.ENGAGE_PLATFORM_OWNERS=' Founder@Detent.example , second@detent.example';
  assert.equal(staffRole({role:'admin',email:'founder@detent.example'}),'owner','a configured owner with no stored role');
  assert.equal(staffRole({role:'admin',staff_role:'administrator',email:'founder@detent.example'}),'owner','a configured owner cannot be demoted into a lock-out');
  assert.equal(requireStaffRole({role:'admin',email:'second@detent.example'},'owner'),null);
  assert.equal(publicAccount({id:'f',email:'founder@detent.example',role:'admin'}).staff_role,'owner');
  assert.equal(staffRole({role:'admin',email:'founder@detent.example',pilot_workspace_id:'ws'}),null,'a pilot session is never staff');
 }finally{if(old===undefined)delete process.env.ENGAGE_PLATFORM_OWNERS;else process.env.ENGAGE_PLATFORM_OWNERS=old;}
 // The first account made by db:bootstrap is an explicit owner.
 assert.match(await readFile('scripts/bootstrap.ts','utf8'),/role:'admin',staff_role:'owner'/);
});

// ---------- QA D8: dashboard and Charges show the same allowance, and a part month says so ----------
test('a part month: the dashboard and Charges use the same allowance figures and both explain the proration',async()=>{
 // Tier 2 includes 84 voice minutes and 840 replies a month. Starting 22/12 covers 10 of December's 31 days:
 // 84 x 10/31 = 27.1, so 27 minutes; 840 x 10/31 = 270.97, so 271 replies.
 assert.equal(tier('tier-2').included_voice_minutes,84);assert.equal(tier('tier-2').included_replies,840);
 const sub=subscribe('tier-2','2026-12-22');
 const c=monthCharges(sub,'2026-12',new Map());
 assert.equal(c.included_minutes,27);assert.equal(c.included_replies,271);
 assert.deepEqual([c.part_month.full_minutes,c.part_month.full_replies,c.part_month.days,c.part_month.total_days],[84,840,10,31]);
 assert.equal(c.part_month.text,'Your plan started on 22/12/2026, so this part month includes 27 of the 84 voice minutes and 271 of the 840 replies a full month includes (shared by days, 10 of 31).');
 assert.equal(c.notes[0],c.part_month.text,'Charges shows the same sentence');
 assert.equal(monthCharges(sub,'2027-01',new Map()).part_month,null,'a full month needs no note');
 // The same figures reach both screens.
 const f=memoryService({Workspace:[{...WS,created_date:'2026-12-01T09:00:00.000Z'}],CustomerSubscription:[sub],PlanTier:[]});
 const now=new Date('2026-12-28T12:00:00Z');
 const overview=await billing.billingOverview(f.service,f.tables.Workspace[0],{now});
 const statement=await billing.chargesStatement(f.service,f.tables.Workspace[0],{now});
 const december=statement.months.find((m:any)=>m.month==='2026-12');
 assert.equal(overview.allowance.minutes.included,december.included_minutes);assert.equal(overview.allowance.replies.included,december.included_replies);
 assert.equal(overview.allowance.part_month.text,december.notes[0]);
 const ui=await readFile('src/components/billing/UsageAllowance.jsx','utf8');assert.match(ui,/overview\.allowance\.part_month\.text/);
});

// ---------- sign-in attempt limit: never more than the limit, whatever the timing ----------
const limiterCall=async(mw:any,ip:string)=>{let status=200;const res:any={setHeader(){},status(code:number){status=code;return res;},send(){return res;}};let passed=false;
 await mw({ip,get:()=>undefined,socket:{remoteAddress:'203.0.113.1'}},res,()=>{passed=true;});return passed?200:status;};
test('sign-in limit: 50 and 200 parallel attempts, and two processes at once, let exactly the limit through',async()=>{
 const {sharedRateLimit,CREDENTIAL_LIMITS}=await import('../../server/runtime/shared-rate-limit.ts');
 assert.deepEqual(CREDENTIAL_LIMITS,['auth','adminPasswordLogin','unifiedLogin','pilotLogin']);
 const limit=sharedRateLimit({name:'auth',windowMs:900_000,limit:40});
 const burst=async(mws:any[],count:number,ip:string)=>(await Promise.all(Array.from({length:count},(_,i)=>limiterCall(mws[i%mws.length],ip))));
 let statuses=await burst([limit],50,'198.51.100.1');
 assert.equal(statuses.filter(s=>s===200).length,40,'50 parallel attempts: exactly 40 through');assert.ok(statuses.every(s=>s===200||s===429));
 statuses=await burst([limit],200,'198.51.100.2');assert.equal(statuses.filter(s=>s===200).length,40,'200 parallel attempts: exactly 40 through');
 // Two serving processes share only the database.
 const other=sharedRateLimit({name:'auth',windowMs:900_000,limit:40});
 statuses=await burst([limit,other],60,'198.51.100.3');assert.equal(statuses.filter(s=>s===200).length,40,'two processes together: 40, not 80');
});

test('sign-in limit: a burst across the 15-minute boundary still gets no more than the limit',async()=>{
 const {sharedRateLimit}=await import('../../server/runtime/shared-rate-limit.ts');
 const realNow=Date.now,windowMs=900_000,boundary=Math.ceil(realNow()/windowMs)*windowMs+windowMs;let clock=boundary-1000;Date.now=()=>clock;
 try{
  const limit=sharedRateLimit({name:'auth',windowMs,limit:40}),ip='198.51.100.9';
  const run=async(n:number)=>{let ok=0;for(let i=0;i<n;i++)if(await limiterCall(limit,ip)===200)ok++;return ok;};
  assert.equal(await run(45),40,'one second before the boundary: 40');
  clock=boundary+1000;assert.equal(await run(45),0,'one second after it: none (the old fixed window let 40 more through)');
  // Half way through the next window half of the earlier 40 still count: 20 more are allowed.
  clock=boundary+windowMs/2;assert.equal(await run(45),20);
  clock=boundary+windowMs+windowMs;assert.equal(await run(45),40,'a quiet window later the full limit is back');
 }finally{Date.now=realNow;}
});

test('sign-in limit fails closed when the shared counter fails; other limits keep counting in memory from what they saw',async()=>{
 const {sharedRateLimit}=await import('../../server/runtime/shared-rate-limit.ts');
 let fail=false,calls=0;const hit=async(...args:any[])=>{calls++;if(fail)throw new Error('database down');const {counterHit}=await import('../../server/runtime/coordination.ts');return (counterHit as any)(...args);};
 const signIn=sharedRateLimit({name:'auth',windowMs:900_000,limit:40,hit,value:async()=>{if(fail)throw new Error('database down');return 0;}});
 fail=true;assert.deepEqual(await Promise.all([1,2,3].map(()=>limiterCall(signIn,'198.51.100.20'))),[503,503,503],'no sign-in attempt goes uncounted');
 // A general limit: three requests counted by the database, then it fails. The memory fallback already saw those three.
 fail=false;const api=sharedRateLimit({name:'api-fallback',windowMs:60_000,limit:4,hit});
 for(let i=0;i<3;i++)assert.equal(await limiterCall(api,'198.51.100.21'),200);
 fail=true;assert.deepEqual([await limiterCall(api,'198.51.100.21'),await limiterCall(api,'198.51.100.21'),await limiterCall(api,'198.51.100.21')],[200,429,429],
  'the fallback allows only the one request left, not a fresh four');
 assert.ok(calls>0);
});

// The running API on the throwaway SQLite database (started once, shared by the tests below).
const apiServers:any[]=[];
async function startApi(){
 Object.assign(process.env,{STORAGE_PATH:path.join(limitDir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:path.join(limitDir,'local'),PUBLIC_ORIGIN:'https://engage.example.invalid',
  TOKEN_ENCRYPTION_KEY:process.env.TOKEN_ENCRYPTION_KEY||Buffer.alloc(32,5).toString('base64'),ENGAGE_CUSTOMER_CARE:'off'});
 const {createApp}=await import('../../server/app.ts');const app=await createApp();
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));apiServers.push(server);
 return 'http://127.0.0.1:'+(server.address() as any).port;
}
test.after(async()=>{for(const server of apiServers)await new Promise(r=>server.close(r));});
test('the running API: 50 parallel wrong-password sign-ins from one address let at most 40 reach the sign-in check',async()=>{
 {
  const root=await startApi();
  const statuses=await Promise.all(Array.from({length:50},(_,i)=>fetch(root+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'nobody'+i+'@limit.invalid',password:'wrong-password-1234'})}).then(r=>r.status)));
  const through=statuses.filter(s=>s!==429);
  assert.equal(through.length,40,'exactly the limit reaches the password check: '+statuses.join(','));
  assert.ok(through.every(s=>s!==200),'no wrong password signs in');
  // Checking who is signed in is still never counted, even once the limit is used up.
  assert.notEqual((await fetch(root+'/api/auth/me')).status,429);
 }
});

// ---------- per-account lockout: five wrong passwords, however they arrive (security review S1 and S2) ----------
test('account lockout: 50 parallel wrong passwords from 50 addresses, through two servers, check at most five; then the right password gets 429 with the 15-minute wording',async()=>{
 const store=await import('../../server/runtime/store.ts'),auth=await import('../../server/runtime/auth.ts');
 const roots=[await startApi(),await startApi()];
 const password='correct-'+'x'.repeat(20);
 const post=(root:string,route:string,body:any,ip:string)=>fetch(root+route,{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':ip},body:JSON.stringify(body)});
 for(const [label,route,email] of [['account sign-in','/api/auth/login','lock-a@limit.invalid'],['unified sign-in','/api/functions/unifiedLogin','lock-b@limit.invalid']] as const){
  await store.entity('AuthAccount').create({email,password_hash:await auth.passwordHash(password),role:'user',verified:true,session_version:auth.secret()});
  const statuses=await Promise.all(Array.from({length:50},(_,i)=>post(roots[i%2],route,{email:i%3?email:email.toUpperCase(),password:'wrong-password-'+i},'192.0.2.'+(i+1)).then(r=>r.status)));
  assert.equal(statuses.filter(s=>s===401).length,5,label+': exactly five wrong passwords were checked: '+statuses.join(','));
  assert.equal(statuses.filter(s=>s===429).length,45,label+': every other attempt is refused as locked');
  const account=(await store.entity('AuthAccount').filter({email},undefined,1))[0];assert.equal(account.failures,5);assert.ok(Date.parse(account.locked_until)>Date.now());
  // S2: the owner with the right password is told to wait, not that something broke.
  const right=await post(roots[0],route,{email,password},'192.0.2.200');
  assert.equal(right.status,429,label+': locked, even with the right password');assert.match((await right.json()).error,/Too many attempts\. Try again in 15 minutes\./);
 }
});

test('staff password lockout: 30 parallel wrong passwords from 30 addresses, in any capitalisation, check at most five',async()=>{
 const store=await import('../../server/runtime/store.ts'),{passwordHash}=await import('../../server/shared/admin-auth.ts');
 const root=await startApi(),email='staff-lock@limit.invalid',salt='s'.repeat(32),good='staff-correct-password-1234';
 await store.entity('AdminCredential').create({email,scope:'detent_admin',revoked:false,expires_at:new Date(Date.now()+86400000).toISOString(),salt,password_hash:await passwordHash(good,salt),session_version:'v1',staff_role:'owner'});
 const statuses=await Promise.all(Array.from({length:30},(_,i)=>fetch(root+'/api/functions/adminPasswordLogin',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'192.0.2.'+(100+i)},body:JSON.stringify({email:i%3?email:email.toUpperCase(),password:'staff-wrong-password-'+String(i).padStart(4,'0')})}).then(r=>r.status)));
 assert.equal(statuses.filter(s=>s===401).length,5,statuses.join(','));assert.equal(statuses.filter(s=>s===429).length,25);
 const right=await fetch(root+'/api/functions/unifiedLogin',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'192.0.2.250'},body:JSON.stringify({email,password:good})});
 assert.equal(right.status,429);assert.match((await right.json()).error,/15 minutes/);
});

test('pilot password lockout: 30 parallel wrong passwords from 30 addresses, in any capitalisation, check at most five',async()=>{
 const store=await import('../../server/runtime/store.ts'),pilot=await import('../../server/shared/pilot.ts');
 const root=await startApi(),email='pilot-lock@limit.invalid',salt='p'.repeat(32),good='pilot-correct-password-123456';
 const existing=(await store.entity('PilotSettings').filter({name:'pilot'},undefined,1))[0];
 if(!existing)await store.entity('PilotSettings').create({name:'pilot',enabled:true,version:'pv1'});else await store.entity('PilotSettings').update(existing.id,{enabled:true,version:'pv1'});
 await store.entity('PilotGrant').create({workspace_id:'ws-pilot',email,salt,password_hash:await pilot.passwordHash(good,salt),version:'pv1',revoked:false,expires_at:new Date(Date.now()+86400000).toISOString(),session_version:'s1'});
 const statuses=await Promise.all(Array.from({length:30},(_,i)=>fetch(root+'/api/functions/pilotLogin',{method:'POST',headers:{'Content-Type':'application/json','X-Forwarded-For':'192.0.2.'+(150+i)},body:JSON.stringify({workspaceId:'ws-pilot',email:i%3?email:email.toUpperCase(),password:'pilot-wrong-password-'+String(i).padStart(8,'0')})}).then(r=>r.status)));
 assert.equal(statuses.filter(s=>s===401).length,5,statuses.join(','));assert.equal(statuses.filter(s=>s===429).length,25);
});

test('the SQLite local copy refuses to run several serving processes (its locks hold within one process)',async()=>{
 const {execFile}=await import('node:child_process');
 const result:any=await new Promise(resolve=>execFile(process.execPath,['scripts/serve-cluster.mjs','--web','2','--workers','1'],{env:{...process.env,DB_ENGINE:'sqlite'},timeout:20000},(error,stdout,stderr)=>resolve({code:(error as any)?.code??0,stderr})));
 assert.equal(result.code,1);assert.match(result.stderr,/runs one serving process only/);
 assert.match(await readFile('docs/LOCAL-COPY.md','utf8'),/One serving process/);
});

// ---------- auditor #44: the manual privacy request procedure names every personal-data table ----------
test('docs/PRIVACY-REQUESTS.md names every table with an email, phone or visitor column (schemas and SQL install scripts)',async()=>{
 const {readdirSync}=await import('node:fs');
 const doc=await readFile('docs/PRIVACY-REQUESTS.md','utf8');
 const pattern=/email|phone|visitor/i,tables=new Map<string,Set<string>>();
 const add=(table:string,column:string)=>{if(!tables.has(table))tables.set(table,new Set());tables.get(table)!.add(column);};
 for(const [name,schema] of Object.entries<any>(schemas))for(const column of Object.keys(schema.properties||{}))if(pattern.test(column))add(name,column);
 // The SQL install script and every migration: computed columns ([column] AS ...) inside each CREATE or ALTER TABLE.
 for(const file of readdirSync('database').filter(name=>name.endsWith('.sql'))){
  const sql=await readFile(path.join('database',file),'utf8');
  for(const block of sql.split(/(?=CREATE TABLE|ALTER TABLE)/i)){
   const table=block.match(/^(?:CREATE|ALTER) TABLE \[engage\]\.\[([A-Za-z]+)\]/i)?.[1];if(!table)continue;
   for(const match of block.matchAll(/\[([a-z_]+)\] AS /g))if(pattern.test(match[1]))add(table,match[1]);
  }
 }
 assert.ok(tables.size>=25,'the scan found the personal-data tables ('+tables.size+')');
 const missing=[...tables.keys()].filter(table=>!doc.includes('[engage].['+table+']'));
 assert.deepEqual(missing,[],'tables with email, phone or visitor columns missing from docs/PRIVACY-REQUESTS.md: '+missing.join(', '));
 for(const table of ['LeadRequest','Contact','Booking','CallbackRequest','ContentSend','CommunicationLog','CallbackActivity','CommerceOrder','LiveHandover','PipelineEvent','DetentActionRun','Conversation','Message','ConversationArchive'])
  assert.ok(doc.includes('[engage].['+table+']'),table);
 for(const phrase of ['platform owner','one calendar month','privacy-subject-erasures.jsonl','PRIVACY_ERASURE_LEDGER','Confirm the person is gone'])assert.ok(doc.includes(phrase),phrase);
 assert.doesNotMatch(doc,/—/,'no em dashes');
 for(const linked of ['docs/GO-LIVE.md','docs/SECURITY-REVIEW-v07.md'])assert.match(await readFile(linked,'utf8'),/PRIVACY-REQUESTS\.md/,linked+' links the procedure');
 // RC2.1 (#44): the in-product action covers the same tables. Every table the scan found is erased or anonymised by the
 // action, or listed in SUBJECT_NOT_ERASED with a reason; and the action's order and D/A match section 3 rows 1 to 20.
 const {SUBJECT_TABLES,SUBJECT_NOT_ERASED}=await import('../../server/shared/subject-request.ts');
 const handled=new Set<string>(SUBJECT_TABLES.map(t=>t.entity));
 for(const table of tables.keys()){
  assert.ok(handled.has(table)!==(table in SUBJECT_NOT_ERASED),table+' ('+[...tables.get(table)!].join(', ')+') must be handled by the subject action or listed in SUBJECT_NOT_ERASED, not both and not neither');
  if(table in SUBJECT_NOT_ERASED)assert.ok(SUBJECT_NOT_ERASED[table].length>=20,table+' needs a real reason');
 }
 const rows=[...doc.matchAll(/^\| (\d+) \| `\[engage\]\.\[([A-Za-z]+)\]` \| [^|]+ \| ([DA])\b/gm)].filter(m=>Number(m[1])<=20).map(m=>[m[2],m[3]==='D'?'delete':'anonymise']);
 assert.deepEqual(SUBJECT_TABLES.map(t=>[t.entity,t.action]),rows,'the action erases the section 3 tables in the documented order (children first) with the documented action');
 for(const phrase of ["One person's data",'manageSubjectRequest','customer.subject_erased','customer.subject_exported','manual procedure'])assert.ok(doc.includes(phrase),'the procedure describes the in-product action: '+phrase);
});

// ---------- auditor #44 (RC2.1): one person's subject access or erasure request, in the product ----------
// Customer A holds the person (found by email in another case, and by phone in another format) and someone else;
// customer B holds a record with the same email, which must never be touched. Synthetic data only.
const PERSON='Jo.Visitor@Example.com',PHONE='07700 900123';
function subjectFixture(){
 const order=(id:string,ws:string,conversation:string,email:string)=>({id,workspace_id:ws,conversation_id:conversation,customer:{email,name:'Jo'},customer_email_digest:createHashOf('engage-order-email|'+email.toLowerCase())});
 return memoryService({
  Workspace:[{id:'A',business_name:'Bridal Synthetic',owner_email:'boss@shop.example'},{id:'B',business_name:'Other Shop',owner_email:'b@other.example'}],
  StaffAuditEvent:[],
  LeadRequest:[{id:'L1',workspace_id:'A',email:'jo.visitor@example.com',phone:'',conversation_id:'C1',conversation_ids:['C1','C2']},{id:'L2',workspace_id:'A',email:'someone@else.example',conversation_id:'C9'},{id:'LB',workspace_id:'B',email:'jo.visitor@example.com',conversation_id:'CB'}],
  Contact:[{id:'K1',workspace_id:'A',email:'',phone:'+44 7700 900123'},{id:'KB',workspace_id:'B',phone:'07700900123'}],
  Booking:[{id:'B1',workspace_id:'A',visitor_email:'JO.VISITOR@example.com',conversation_id:'C3'},{id:'BB',workspace_id:'B',visitor_email:'jo.visitor@example.com',conversation_id:'CB'}],
  CallbackRequest:[{id:'R1',workspace_id:'A',contact_id:'K1',conversation_id:'C3'},{id:'R2',workspace_id:'A',contact_id:'',email_normalized:'jo.visitor@example.com',email:'Jo.Visitor@example.com',conversation_id:''},{id:'RB',workspace_id:'B',email_normalized:'jo.visitor@example.com'}],
  CallbackActivity:[{id:'RA1',workspace_id:'A',request_id:'R1',detail:'Called back'}],
  Conversation:[{id:'C1',workspace_id:'A',visitor_id:'vis-1',created_date:'2026-11-01T10:00:00Z'},{id:'C2',workspace_id:'A',visitor_id:'vis-1',created_date:'2026-11-02T10:00:00Z'},
   {id:'C3',workspace_id:'A',visitor_id:'vis-3',created_date:'2026-11-03T10:00:00Z'},{id:'C4',workspace_id:'A',visitor_id:'vis-1',created_date:'2026-11-04T10:00:00Z'},
   {id:'C9',workspace_id:'A',visitor_id:'vis-9',created_date:'2026-11-05T10:00:00Z'},{id:'CB',workspace_id:'B',visitor_id:'vis-1',created_date:'2026-11-01T10:00:00Z'}],
  Message:[{id:'M1',workspace_id:'A',conversation_id:'C1',role:'visitor',content:'Hello'},{id:'M2',workspace_id:'A',conversation_id:'C1',role:'agent',content:'Hi'},{id:'M3',workspace_id:'A',conversation_id:'C4',role:'visitor',content:'Me again'},
   {id:'M9',workspace_id:'A',conversation_id:'C9',role:'visitor',content:'Ask jo.visitor@example.com'},{id:'MB',workspace_id:'B',conversation_id:'CB',role:'visitor',content:'Other shop'}],
  ConversationArchive:[{id:'X1',workspace_id:'A',conversation_id:'C1',ciphertext:'CIPHER'}],
  LeadAnswer:[{id:'LA1',workspace_id:'A',lead_id:'L1',value:'Ivory'}],LeadActivity:[{id:'LC1',workspace_id:'A',lead_id:'L1'}],
  ContentSend:[{id:'S1',workspace_id:'A',recipient:'jo.visitor@example.com',visitor_key:'other'},{id:'S2',workspace_id:'A',visitor_key:'vis-1',recipient:''}],
  PipelineEvent:[{id:'P1',workspace_id:'A',visitor_key:'vis-1'},{id:'P9',workspace_id:'A',visitor_key:'vis-9'},{id:'PB',workspace_id:'B',visitor_key:'vis-1'}],
  DetentActionRun:[{id:'D1',workspace_id:'A',conversation_id:'',visitor_key:createHashOf('vis-3').slice(0,32)}],
  CommunicationLog:[{id:'E1',workspace_id:'A',recipient:'jo.visitor@example.com'},{id:'EB',workspace_id:'B',recipient:'jo.visitor@example.com'}],
  CommerceOrder:[order('O1','A','','Jo.Visitor@example.com'),order('OB','B','','jo.visitor@example.com')],CommerceOrderEvent:[{id:'OE1',workspace_id:'A',order_id:'O1',detail:'Paid by Jo'}],
  AgentUsage:[{id:'U1',workspace_id:'A',conversation_id:'C1',duration_seconds:60}],
 });
}
import {createHash as createHashNode} from 'node:crypto';
function createHashOf(text:string){return createHashNode('sha256').update(text).digest('hex');}
// The memory service has no $regex; the store's is a case-insensitive "contains" on one field (runtime/sql-filter.ts).
const withSearch=(f:any)=>{const base=withList(f);return {entities:new Proxy({},{get:(_t,name:string)=>{const entity=base.entities[name];return {...entity,filter:async(q:any,...rest:any[])=>{
 const search=Object.entries<any>(q||{}).find(([,v])=>v&&typeof v==='object'&&'$regex' in v);if(!search)return entity.filter(q,...rest);
 const [field,{$regex}]=search,needle=String($regex).replace(/\\(.)/g,'$1').toLowerCase(),rest2={...q};delete rest2[field];
 return (await entity.filter(rest2,...rest)).filter((row:any)=>String(row[field]??'').toLowerCase().includes(needle));}};}})};};
async function subjectHandler(f:any,state:{user:any},ledger:string[]){
 const service=withSearch(f);
 const {default:handler}=await loadSource('server/functions/manageSubjectRequest/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>state.user},'../../runtime/store.ts':{atomic:f.lock}});
 return async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageSubjectRequest',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}),{writeLedger:async(line:string)=>{ledger.push(line);},now:()=>new Date('2026-12-08T10:00:00Z')});
  const text=await res.text();let data:any;try{data=JSON.parse(text);}catch{data=text;}return {status:res.status,data,headers:res.headers,text};};
}

test('#44 one person: owner only, finds by email in any case and phone in any format within one customer, and previews counts',async()=>{
 const f=subjectFixture(),state={user:ADMIN},ledger:string[]=[];const call=await subjectHandler(f,state,ledger);
 assert.equal((await call({action:'preview',email:PERSON})).status,403,'an administrator is refused');
 state.user={email:'ops@detent.example',role:'admin'};assert.equal((await call({action:'preview',email:PERSON})).status,403,'no staff role reads as administrator');
 const prev=process.env.ENGAGE_PLATFORM_OWNERS;process.env.ENGAGE_PLATFORM_OWNERS='ops@detent.example';
 try{assert.equal((await call({action:'preview',email:PERSON})).status,200,'an ENGAGE_PLATFORM_OWNERS email is an owner');}finally{if(prev===undefined)delete process.env.ENGAGE_PLATFORM_OWNERS;else process.env.ENGAGE_PLATFORM_OWNERS=prev;}
 state.user=OWNER;
 assert.equal((await call({action:'preview'})).status,400,'an email or phone is needed');
 assert.equal((await call({action:'preview',email:'not-an-email'})).status,400);
 assert.equal((await call({action:'preview',email:PERSON,workspaceId:'nope'})).status,404);
 const {data}=await call({action:'preview',email:PERSON,phone:PHONE});
 const count=(entity:string)=>data.tables.find((t:any)=>t.entity===entity).count;
 // Lead L1 (email, lower case), booking B1 (email, upper case), contact K1 (phone stored as +44 7700 900123).
 // Callback R2 has no contact or conversation: it is found by its own email_normalized (RC2.1); RB is customer B's.
 assert.deepEqual([count('LeadRequest'),count('Booking'),count('Contact'),count('CallbackRequest'),count('CallbackActivity')],[1,1,1,2,1]);
 // C1 and C2 from the lead, C3 from the booking and callback, C4 from the same browser as C1; C9 only mentions the email.
 assert.deepEqual(data.conversations.map((c:any)=>[c.id,c.found_by.join('+'),c.selected]),[['C1','lead',true],['C2','lead',true],['C3','booking+callback',true],['C4','browser',true],['C9','mention',false]]);
 assert.deepEqual([count('Conversation'),count('Message'),count('ConversationArchive'),count('PipelineEvent'),count('ContentSend'),count('DetentActionRun'),count('CommunicationLog'),count('CommerceOrder'),count('CommerceOrderEvent'),count('AgentUsage')],[4,3,1,1,2,1,1,1,1,1]);
 assert.equal(data.total,data.tables.reduce((n:number,t:any)=>n+t.count,0));
 assert.doesNotMatch(JSON.stringify(data),/jo\.visitor|7700|Hello|Ivory/i,'the preview shows ids, dates and counts, not the person’s details or messages');
 // The owner can leave out a shared-device conversation and add one that only mentions the person.
 const adjusted=(await call({action:'preview',email:PERSON,phone:PHONE,exclude:['C4'],include:['C9']})).data;
 assert.deepEqual(adjusted.conversations.filter((c:any)=>c.selected).map((c:any)=>c.id),['C1','C2','C3','C9']);
 // Phone only, typed differently again, still finds the contact; nothing from customer B ever appears.
 const byPhone=(await call({action:'preview',phone:'+447700900123'})).data;assert.equal(byPhone.tables.find((t:any)=>t.entity==='Contact').count,1);
 assert.equal(f.tables.StaffAuditEvent.length,0,'a preview changes and records nothing');
});

test('#44 one person: the export is JSON, audited with ids and counts only, and a reason naming the person is refused',async()=>{
 const f=subjectFixture(),ledger:string[]=[];const call=await subjectHandler(f,{user:OWNER},ledger);
 assert.equal((await call({action:'export',email:PERSON,reason:'x'})).status,400,'a reason is needed');
 const named=await call({action:'export',email:PERSON,reason:'Request from Jo.Visitor@example.com'});assert.equal(named.status,400);assert.match(named.data.error,/out of the reason/);
 assert.equal((await call({action:'export',phone:PHONE,reason:'Request from 07700-900-123'})).status,400,'the phone in any format is refused too');
 const res=await call({action:'export',email:PERSON,phone:PHONE,reason:'Subject access request SAR-0042'});
 assert.equal(res.status,200);assert.match(res.headers.get('content-type')||'',/application\/json/);assert.match(res.headers.get('content-disposition')||'',/attachment; filename="engage-subject-access-bridal-synthetic-20261208\.json"/);
 const exported=res.data;
 assert.equal(exported.kind,'engage-subject-access-export');assert.equal(exported.workspace_id,'A');
 assert.deepEqual(exported.records.Message.map((m:any)=>m.id).sort(),['M1','M2','M3']);assert.equal(exported.records.LeadAnswer[0].value,'Ivory');
 assert.doesNotMatch(res.text,/CIPHER/,'the encrypted archive is counted, not exported');assert.match(exported.left_out.ConversationArchive,/^1 encrypted/);
 assert.doesNotMatch(res.text,/Other shop|"LB"|"KB"|"OB"/,'nothing from another customer');
 const event=f.tables.StaffAuditEvent.at(-1);assert.equal(event.action,'customer.subject_exported');assert.equal(event.workspace_id,'A');assert.equal(event.reason,'Subject access request SAR-0042');
 assert.doesNotMatch(event.detail+event.reason,/jo\.visitor|7700/i,'the audit event holds ids and counts, never the email or phone');
 assert.match(event.detail,/"conversation_ids":\["C1","C2","C3","C4"\]/);
 assert.equal(ledger.length,0,'an export writes no ledger line');
});

test('#44 one person: erasure needs confirm, the request date and a second person, then erases children first in one transaction',async()=>{
 const f=subjectFixture(),ledger:string[]=[];const call=await subjectHandler(f,{user:OWNER},ledger);
 const preview=(await call({action:'preview',email:PERSON,phone:PHONE})).data;
 const base={action:'erase',email:PERSON,phone:PHONE,reason:'Erasure request SAR-0043',requestReceived:'01/12/2026',checkedBy:'second@detent.example',confirm:true,expectedTotal:preview.total};
 assert.equal((await call({...base,confirm:false})).status,400);
 assert.equal((await call({...base,requestReceived:'2026-12-01'})).status,400,'the date is DD/MM/YYYY');
 assert.equal((await call({...base,requestReceived:'31/12/2026'})).status,400,'not in the future');
 assert.equal((await call({...base,checkedBy:OWNER.email})).status,400,'the second check is someone else');
 const stale=await call({...base,expectedTotal:preview.total-1});assert.equal(stale.status,409,'refused when the records changed since the preview');assert.equal(stale.data.preview.total,preview.total);
 // A failure part way through rolls everything back (the API runs it in one SQL Server transaction).
 const deleteBooking=f.service.entities.Booking.delete;let failed=false;
 const failing=await subjectHandler({...f,service:{entities:new Proxy({},{get:(_t,name:string)=>name==='Booking'?{...f.service.entities.Booking,delete:async()=>{failed=true;throw new Error('disk full');}}:f.service.entities[name]})}},{user:OWNER},[]);
 assert.equal((await failing(base)).status,500);assert.ok(failed);
 assert.equal(f.tables.Message.length,5,'messages deleted before the failure are restored');assert.equal(f.tables.Conversation.length,6);assert.equal(typeof deleteBooking,'function');
 assert.equal(f.tables.StaffAuditEvent.length,0,'no audit event for a rolled-back erasure');
 const ok=await call(base);
 assert.equal(ok.status,200,JSON.stringify(ok.data));assert.equal(ok.data.total,preview.total);assert.match(ok.data.notice,/Erased \d+ records/);
 const left=(table:string)=>f.tables[table].map((r:any)=>r.id).sort();
 assert.deepEqual(left('Conversation'),['C9','CB'],'the person’s conversations are gone; the mention-only one and customer B’s stay');
 assert.deepEqual(left('Message'),['M9','MB']);assert.deepEqual(left('LeadRequest'),['L2','LB']);assert.deepEqual(left('Contact'),['KB']);assert.deepEqual(left('Booking'),['BB']);
 assert.deepEqual(left('PipelineEvent'),['P9','PB']);assert.deepEqual(left('CommunicationLog'),['EB']);
 for(const table of ['ConversationArchive','LeadAnswer','LeadActivity','CallbackActivity','ContentSend','DetentActionRun'])assert.deepEqual(left(table),[],table);
 assert.deepEqual(left('CallbackRequest'),['RB'],'both of the person’s callback requests are erased; customer B’s stays');
 // Kept for accounts and billing, with the person removed.
 const o1=f.tables.CommerceOrder.find((o:any)=>o.id==='O1');assert.deepEqual([o1.customer,o1.customer_email_digest,o1.conversation_id],[{},'',null]);
 assert.equal(f.tables.CommerceOrderEvent[0].detail,null);assert.equal(f.tables.AgentUsage[0].conversation_id,null);assert.equal(f.tables.AgentUsage[0].duration_seconds,60);
 assert.equal(f.tables.CommerceOrder.find((o:any)=>o.id==='OB').customer.email,'jo.visitor@example.com','customer B untouched');
 // The subject ledger line, exactly as PRIVACY-REQUESTS.md step 7 describes, with a digest and no readable identifier.
 assert.equal(ledger.length,1);const line=JSON.parse(ledger[0]);
 assert.deepEqual(line,{kind:'subject',workspace_id:'A',subject_key:createHashOf('jo.visitor@example.com'),erased_at:'2026-12-08T10:00:00.000Z',request_received:'01/12/2026',by:OWNER.email,checked_by:'second@detent.example'});
 assert.doesNotMatch(ledger[0],/jo\.visitor|7700/i);
 const event=f.tables.StaffAuditEvent.at(-1);assert.equal(event.action,'customer.subject_erased');assert.doesNotMatch(event.detail+event.reason,/jo\.visitor|7700/i);
 assert.match(event.detail,/"checked_by":"second@detent\.example"/);assert.match(event.detail,/"Message":3/);
 assert.deepEqual(verifyStaffAudit(chainOrder(f.tables.StaffAuditEvent)),{ok:true,checked:1});
 assert.equal((await call({...base,expectedTotal:0})).status,404,'a second erasure finds nothing');
});

test('#44 one person: helpers match the stored digests, the ledger sits beside PRIVACY_ERASURE_LEDGER, and the console and help describe it',async()=>{
 const subject=await import('../../server/shared/subject-request.ts');
 const {emailDigest}=await import('../../server/shared/commerce/orders.ts');
 assert.equal(subject.orderEmailDigest(' Jo@Example.com '),emailDigest('jo@example.com'),'the same order email digest as the shop');
 assert.match(await readFile('server/shared/detent-actions.ts','utf8'),/visitor_key:ctx\.visitorKey\?sha\(ctx\.visitorKey\)\.slice\(0,32\)/,'Detent Action runs key visitors as subject.actionVisitorKey does');
 assert.deepEqual(['07700 900123','+44 (0)7700 900123'.replace('(0)',''),'0044 7700 900123','447700900123'].map(subject.phoneDigits),['07700900123','07700900123','07700900123','07700900123']);
 assert.equal(subject.validUkDate('29/02/2026',new Date('2026-12-08')),false);assert.equal(subject.validUkDate('28/02/2026',new Date('2026-12-08')),true);
 const {subjectLedgerFile}=await import('../../server/functions/manageSubjectRequest/entry.ts');
 assert.equal(subjectLedgerFile({PRIVACY_ERASURE_LEDGER:'/data/engage/privacy-erasure-ledger.jsonl'}),'/data/engage/privacy-subject-erasures.jsonl','beside the whole-customer ledger, never in it');
 assert.equal(subjectLedgerFile({NODE_ENV:'production'}),'','production refuses to erase without the ledger setting');
 // The staff console shows it where the whole-customer export lives, and the audit log has readable names.
 assert.match(await readFile('src/components/WorkspaceConsole.jsx','utf8'),/section==='data'&&adminMode&&<CustomerExportPanel workspace=\{ws\}\/>\}\r\n\s+\{section==='data'&&adminMode&&<SubjectRequestPanel/);
 const {AUDIT_ACTION_LABELS}=await import('../../server/shared/staff-governance.ts');
 assert.ok(AUDIT_ACTION_LABELS['customer.subject_exported']&&AUDIT_ACTION_LABELS['customer.subject_erased']);
 const help=JSON.parse(await readFile('server/content/engage-help.json','utf8')),article=help.find((a:any)=>a.key==='staff-subject-request');
 assert.ok(article,'a help article for the new action');assert.match(article.body,/Platform owners only[\s\S]*one calendar month[\s\S]*email address, phone number or both[\s\S]*DD\/MM\/YYYY[\s\S]*Confirm erasure/);
 const panel=await readFile('src/components/admin/SubjectRequestPanel.jsx','utf8');
 for(const text of [article.title,panel])assert.doesNotMatch(text,/—/);assert.doesNotMatch(article.body,/—/);
});
