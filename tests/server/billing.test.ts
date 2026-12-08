// v0.7 billing (spec v3.2 A1, A2, A3 and the B1 plan editor). Synthetic data only. Hand calculations are written out
// next to each expectation so a reviewer can check them to the minute and the penny.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as billing from '../../server/shared/billing.ts';
import {summariseTelemetry} from '../../server/shared/telemetry.ts';
import {usageChannel} from '../../server/shared/usage-cost.ts';
import {withUsageContext,setUsageConversation,recordModelUsage,recordSpeechUsage} from '../../server/shared/usage.ts';
import {customerTelemetry} from '../../server/functions/getAgentTelemetry/entry.ts';

const {localDay,dayStart,monthCharges,forecastMonth,applySubscriptionChange,catalogueSeed,termsOn,settlePending,formatMoney}=billing;
const tiers=catalogueSeed();
const tier=(key:string)=>tiers.find(row=>row.key===key);
const subscribe=(key:string,start:string,extra:any={})=>({id:'sub-1',...applySubscriptionChange(null,{tier_key:key,billing_cycle:'monthly',currency:'GBP',start_date:start,workspace_id:'A',...extra},tier(key),start).record});

// The acceptance month: November 2026 (all GMT). 12 voice calls totalling 47m10s, 300 billable replies.
// Calls: ten of 3m50s (230 s, billed 4 minutes each) and two of 4m25s (265 s, billed 5 minutes each).
// 10 x 230 + 2 x 265 = 2,830 s = 47m10s. Billable minutes (P2, each call rounded up): 10 x 4 + 2 x 5 = 50.
function acceptanceSeed(){
 const conversations:any[]=[],messages:any[]=[],usage:any[]=[];let n=0;
 const at=(day:number,hour=10)=>`2026-11-${String(day).padStart(2,'0')}T${String(hour).padStart(2,'0')}:00:00.000Z`;
 // Ten voice conversations; the first two have two calls each.
 for(let i=0;i<10;i++){
  const id='voice-'+i;conversations.push({id,workspace_id:'A',created_date:at(i+1)});
  const calls=i<2?2:1;for(let c=0;c<calls;c++){const long=(i===0&&c===1)||(i===1&&c===1);usage.push({id:'u'+(++n),workspace_id:'A',operation:i%2?'live_voice_session':'live_session',channel:i%2?undefined:'voice',conversation_id:id,connected_seconds:long?265:230,duration_seconds:long?265:230,duration_reported:true,created_date:at(i+1,11+c)});}
  // Replies inside a voice call are billed in minutes, not as replies.
  messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:id,role:'agent',content:'Spoken',turn_trace:{channel:'voice'},created_date:at(i+1,11)});
 }
 // Thirty text conversations with ten billable replies each (instant replies count), plus replies that do not count.
 for(let i=0;i<30;i++){
  const id='text-'+i,day=(i%28)+1;conversations.push({id,workspace_id:'A',created_date:at(day,9)});
  for(let r=0;r<10;r++)messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:id,role:'agent',content:'Reply',turn_trace:r===0?{version:2,engine:'instant',channel:'text',answer_status:'answered'}:{channel:'text',answer_status:'answered'},created_date:at(day,9)});
  messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:id,role:'visitor',content:'Hi',created_date:at(day,9)});
 }
 messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:'text-0',role:'agent',content:'Which service?',clarification:true,turn_trace:{answer_status:'clarification'},created_date:at(1,9)});
 messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:'text-0',role:'agent',content:'Sorry',turn_trace:{answer_status:'answer_unavailable'},created_date:at(1,9)});
 messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:'text-0',role:'agent',content:'Your booking is confirmed.',callback_request_id:'cb1',created_date:at(1,9)});
 // A test conversation never counts.
 conversations.push({id:'test',workspace_id:'A',test_harness:true,created_date:at(2)});
 messages.push({id:'m'+(++n),workspace_id:'A',conversation_id:'test',role:'agent',content:'Test',turn_trace:{channel:'text'},created_date:at(2)});
 usage.push({id:'u'+(++n),workspace_id:'A',operation:'live_session',conversation_id:'test',connected_seconds:600,created_date:at(2)});
 return {conversations,messages,usage};
}
const WORKSPACE={id:'A',business_name:'Synthetic Bakery',owner_email:'owner@example.com',display_timezone:'Europe/London',created_date:'2026-09-01T09:00:00.000Z'};

test('time zone days: month boundaries and both BST changes in Europe/London',()=>{
 assert.equal(localDay('2026-06-30T23:30:00.000Z'),'2026-07-01','23:30 UTC on 30 June is 1 July in BST');
 assert.equal(localDay('2026-06-30T22:59:59.000Z'),'2026-06-30');
 assert.equal(localDay('2026-12-31T23:30:00.000Z'),'2026-12-31','GMT in winter');
 assert.equal(localDay('2026-03-29T00:30:00.000Z'),'2026-03-29','clocks go forward at 01:00 UTC on 29 March 2026');
 assert.equal(localDay('2026-03-28T23:30:00.000Z'),'2026-03-28');
 assert.equal(localDay('2026-10-24T23:30:00.000Z'),'2026-10-25','00:30 BST on 25 October');
 assert.equal(localDay('2026-10-25T23:30:00.000Z'),'2026-10-25','23:30 GMT on 25 October, a 25-hour day');
 assert.equal(dayStart('2026-07-01'),'2026-06-30T23:00:00.000Z');
 assert.equal(dayStart('2026-03-29'),'2026-03-29T00:00:00.000Z');
 assert.equal(dayStart('2026-03-30'),'2026-03-29T23:00:00.000Z');
 assert.equal(dayStart('2026-10-26'),'2026-10-26T00:00:00.000Z');
 assert.equal(dayStart('2026-10-25'),'2026-10-24T23:00:00.000Z');
 assert.equal(localDay('2026-07-01T01:00:00.000Z','Australia/Sydney'),'2026-07-01');
 assert.equal(billing.daysInMonth('2028-02'),29);
});

test('P1 and P2: replies and voice minutes from seeded usage, split into voice and text conversations',()=>{
 const days=billing.classifyUsage(acceptanceSeed());const total=billing.totalDays(days.values());
 assert.equal(total.voice_calls,12);assert.equal(total.voice_seconds,2830,'47m10s of connected call time');
 assert.equal(total.voice_minutes,50,'each call rounded up: 10 x 4 + 2 x 5');
 assert.equal(total.replies,300,'clarifications, errors, booking notices, voice-call replies and tests are excluded');
 assert.equal(total.voice_conversations,10);assert.equal(total.text_conversations,30);
 assert.equal(billing.billableMinutes(60),1);assert.equal(billing.billableMinutes(61),2);assert.equal(billing.billableMinutes(0),0);
});

test('A1 tiles come from the same counts in the dashboard telemetry, and customers never receive tokens',()=>{
 const seed=acceptanceSeed();
 const data={...seed,leads:[],callbacks:[],voice:[],usage:[...seed.usage,{workspace_id:'A',operation:'model',provider:'openai',model:'gpt-4.1-mini',channel:'text',tokens_reported:true,input_tokens:10,output_tokens:5,total_tokens:15,created_date:'2026-11-05T10:00:00.000Z'}]};
 const result=summariseTelemetry(data,new Date('2026-11-01T00:00:00.000Z'),new Date('2026-12-01T00:00:00.000Z'));
 assert.equal(result.summary.voiceConversations,10);assert.equal(result.summary.textConversations,30);assert.equal(result.summary.voiceMinutes,50);assert.equal(result.summary.replies,300);
 assert.equal(result.byDay.reduce((n:number,row:any)=>n+row.voiceMinutes,0),50);
 const payload={current:result,previous:result,changes:{totalTokens:{difference:1},replies:{difference:0}},monthUsage:{used:15},allowance:{monthlyTokens:10},exchangeRate:{gbpPerUsd:0.8},coverage:{tokens:'Tokens'},platformTokens:9};
 const safe=customerTelemetry(payload),text=JSON.stringify(safe);
 assert.ok(!/okens|gpt-|estimatedUsd/.test(text),'no token, model or cost field reaches a customer');
 assert.equal(safe.current.summary.replies,300);
});

test('the live_voice_session call record counts as voice, not Unclassified usage',()=>{
 assert.equal(usageChannel({operation:'live_voice_session'}),'voice','older rows without a channel');
 assert.equal(usageChannel({operation:'live_voice_session',channel:'voice'}),'voice');
 const days=billing.classifyUsage({conversations:[{id:'c',created_date:'2026-11-02T10:00:00Z'}],usage:[{operation:'live_voice_session',conversation_id:'c',duration_seconds:61,created_date:'2026-11-02T10:00:00Z'}]});
 assert.equal(billing.totalDays(days.values()).voice_minutes,2,'61 s of a Live call is 2 billable minutes');
});

test('usage records carry the conversation (and message) id without awaiting anything extra',async()=>{
 const f=memoryService({});const ws={id:'A'};
 await withUsageContext({},async()=>{setUsageConversation('conv-9');await recordModelUsage(f.service,ws,'openai','gpt-4.1-mini',{status:'completed',usage:{input_tokens:1,output_tokens:1}},'text');});
 await withUsageContext({conversationId:'conv-9',messageId:'msg-1'},()=>recordSpeechUsage(f.service,ws,'openai','tts-1','speech',{characters_submitted:5}));
 await recordModelUsage(f.service,ws,'openai','gpt-4.1-mini',{status:'completed'},'text');
 assert.equal(f.tables.AgentUsage[0].conversation_id,'conv-9');
 assert.equal(f.tables.AgentUsage[1].message_id,'msg-1');
 assert.equal(f.tables.AgentUsage[2].conversation_id,undefined,'outside a turn nothing is invented');
});

test('plan catalogue is seeded from the Engage price list: 15 tiers in GBP and the quoted Signature Voice add-on',()=>{
 assert.equal(tiers.filter(row=>row.kind==='tier').length,15);
 const one=tier('tier-1');assert.deepEqual([one.monthly_fee,one.annual_upfront_fee,one.included_replies,one.included_voice_minutes,one.overage_per_reply,one.overage_per_voice_minute,one.currency],[100,1140,210,21,0.43,1.71,'GBP']);
 assert.equal(one.annual_upfront_fee,Math.round(one.monthly_fee*12*0.95),'annual upfront is 12 months less 5%');
 assert.ok(tiers.some(row=>row.kind==='add_on'&&row.name==='Signature Voice'&&/quoted/.test(row.price_note)));
 assert.equal(billing.validateTier({key:'tier-x',name:'X',monthly_fee:-1,annual_upfront_fee:1,included_replies:1,included_voice_minutes:1,overage_per_reply:1,overage_per_voice_minute:1}).error,'Prices must be amounts of 0 or more.');
});

const pricedBy=(sub:any)=>({pricingFor:(day:string)=>billing.pricingOn(sub,null,day)});
test('A1 and A3 acceptance: November 2026 on Tier 1 shows the expected allowance, overage and charges',()=>{
 const sub=subscribe('tier-1','2026-10-01');
 // Before the conversation cap (the formula on raw counts):
 const days=billing.classifyUsage(acceptanceSeed());
 const c=monthCharges(sub,'2026-11',days);
 // Tier 1: £100.00 a month, 21 minutes and 210 replies included, £1.71 a minute and £0.43 a reply over.
 assert.equal(c.included_minutes,21);assert.equal(c.included_replies,210);assert.equal(c.used_minutes,50);assert.equal(c.used_replies,300);
 assert.equal(c.overage_minutes,29);assert.equal(c.overage_minutes_charge,49.59,'29 x £1.71');
 assert.equal(c.overage_replies,90);assert.equal(c.overage_replies_charge,38.70,'90 x £0.43');
 assert.equal(c.overage_charge,88.29);assert.equal(c.plan_fee,100);assert.equal(c.total,188.29);assert.equal(c.currency,'GBP');
 assert.equal(formatMoney(c.total,'GBP'),'£188.29');assert.equal(formatMoney(1234.5,'EUR'),'€1,234.50');
 const quiet=monthCharges(sub,'2026-11',new Map());assert.equal(quiet.overage_charge,0);assert.equal(quiet.total,100);
 // With the £3.00 conversation cap, as billed. Every seeded call and text conversation is worth more than £3.00 at
 // overage prices. The two voice conversations with two calls had an hour between the calls, so each call is its own
 // billing conversation (more than 30 minutes without activity): 12 billing conversations of 4 minutes (£6.84) or
 // 5 minutes (£8.55), each counting 3.00 / 1.71 = 1.7544 minutes. A text conversation of 10 replies is £4.30 and counts
 // 3.00 / 0.43 = 6.9767 replies. 12 x 1.7544 = 21.0526 minutes (21 included): 0.0526 x £1.71 = £0.09 overage.
 // 30 x 6.9767 = 209.30 replies (210 included): no overage. Total £100.09.
 // Value before the cap: 10 x £6.84 + 2 x £8.55 + 30 x £4.30 = £214.50; charged value 42 x £3.00 = £126.00; Detent
 // covers £88.50.
 const capped=monthCharges(sub,'2026-11',billing.classifyUsage(acceptanceSeed(),'Europe/London',pricedBy(sub)));
 assert.equal(billing.showMinutes(capped.used_minutes),21.1);assert.equal(billing.showReplies(capped.used_replies),209.3);
 assert.equal(capped.raw_minutes,50);assert.equal(capped.raw_replies,300);
 assert.deepEqual([capped.overage_charge,capped.total,capped.capped_conversations,capped.uncapped_value,capped.capped_value,capped.absorbed_value,capped.cap_amount],[0.09,100.09,42,214.5,126,88.5,3]);
});

test('conversation cap: £3.00 on Tier 1, text and voice share it, a resume after 31 minutes starts a new one, EUR uses €3.50',()=>{
 const sub=subscribe('tier-1','2026-10-01',{overrides:{included_replies:0,included_voice_minutes:0}});
 const at=(minute:number)=>new Date(Date.parse('2026-11-10T10:00:00.000Z')+minute*60_000).toISOString();
 const reply=(conversation:string,minute:number)=>({role:'agent',conversation_id:conversation,turn_trace:{channel:'text'},created_date:at(minute)});
 const classify=(data:any,s=sub,extra:any={})=>billing.totalDays(billing.classifyUsage({conversations:[],...data},'Europe/London',{...pricedBy(s),...extra}).values());
 // 10 replies x £0.43 = £4.30. The 7th reply takes the running value from £2.58 to £3.01, so it counts 0.42 / 0.43 of a
 // reply; replies 8 to 10 count nothing. 6 + 0.9767 = 6.9767 replies, charged exactly £3.00.
 const text=classify({conversations:[{id:'t',created_date:at(0)}],messages:Array.from({length:10},(_,i)=>reply('t',i))});
 assert.ok(Math.abs(text.replies-(6+42/43))<1e-9);assert.equal(text.raw_replies,10);
 assert.deepEqual([text.uncapped_value,text.capped_value,text.absorbed_value,text.capped_conversations],[4.3,3,1.3,1]);
 const charged=monthCharges(sub,'2026-11',billing.classifyUsage({conversations:[{id:'t',created_date:at(0)}],messages:Array.from({length:10},(_,i)=>reply('t',i))},'Europe/London',pricedBy(sub)));
 assert.equal(charged.overage_replies_charge,3,'charged exactly £3.00');assert.equal(billing.showReplies(charged.used_replies),6.98,'allowance use shown to 2 decimal places');
 // Mixed: 4 typed replies (4 x £0.43 = £1.72), then a 2-minute call (2 x £1.71 = £3.42). £1.28 is left when the call
 // starts, so its first minute counts 1.28 / 1.71 = 0.7485 of a minute and its second counts nothing.
 const mixed=classify({conversations:[{id:'m',created_date:at(0)}],messages:[0,1,2,3].map(i=>reply('m',i)),usage:[{operation:'live_session',conversation_id:'m',connected_seconds:100,created_date:at(5)}]});
 assert.equal(mixed.replies,4);assert.ok(Math.abs(mixed.voice_minutes-128/171)<1e-9);assert.equal(mixed.raw_voice_minutes,2);
 assert.deepEqual([mixed.uncapped_value,mixed.capped_value,mixed.absorbed_value],[5.14,3,2.14]);
 // Spoken replies in the call are billed as minutes, not replies.
 assert.equal(classify({conversations:[{id:'m',created_date:at(0)}],messages:[{...reply('m',6),turn_trace:{channel:'voice'}}],usage:[{operation:'live_session',conversation_id:'m',connected_seconds:30,created_date:at(5)}]}).replies,0);
 // 10 replies, then 31 minutes without activity, then 10 more: two billing conversations, two caps, £6.00.
 const resumed=classify({conversations:[{id:'r',created_date:at(0)}],messages:[...Array.from({length:10},(_,i)=>reply('r',i/10)),...Array.from({length:10},(_,i)=>reply('r',0.9+31+i/10))]});
 assert.deepEqual([resumed.billing_conversations,resumed.capped_conversations,resumed.capped_value,resumed.absorbed_value],[2,2,6,2.6]);
 const within=classify({conversations:[{id:'r',created_date:at(0)}],messages:[...Array.from({length:10},(_,i)=>reply('r',i/10)),...Array.from({length:10},(_,i)=>reply('r',0.9+30+i/10))]});
 assert.deepEqual([within.billing_conversations,within.capped_value],[1,3],'exactly 30 minutes is not a new conversation');
 // The resume gap and cap amounts are staff settings, applied from the day they are saved.
 const settings=billing.nextCapSettings(null,{cap_amounts:{GBP:5,EUR:3.5,USD:4,AUD:6},resume_gap_minutes:45},'2026-11-10','staff@detent.example');
 assert.equal(billing.capSettingsOn(settings,'2026-11-09').cap_amounts.GBP,3,'earlier days keep the £3.00 cap');
 const later=billing.totalDays(billing.classifyUsage({conversations:[{id:'r',created_date:at(0)}],messages:[...Array.from({length:10},(_,i)=>reply('r',i/10)),...Array.from({length:10},(_,i)=>reply('r',0.9+31+i/10))]},'Europe/London',
  {pricingFor:(day:string)=>billing.pricingOn(sub,settings,day),gapFor:(day:string)=>billing.resumeGapOn(settings,day)}).values());
 assert.deepEqual([later.billing_conversations,later.capped_value],[1,5],'45-minute gap and £5.00 cap');
 // EUR plan at €0.50 a reply: the €3.50 cap is reached on exactly the 7th reply.
 const euro=applySubscriptionChange(null,{tier_key:'tier-1',currency:'EUR',start_date:'2026-10-01',overrides:{monthly_fee:120,overage_per_reply:0.5,overage_per_voice_minute:2,included_replies:0}},tier('tier-1'),'2026-10-01').record;
 const eur=classify({conversations:[{id:'t',created_date:at(0)}],messages:Array.from({length:10},(_,i)=>reply('t',i))},euro);
 assert.deepEqual([eur.replies,eur.capped_value,eur.absorbed_value],[7,3.5,1.5]);
 assert.equal(formatMoney(monthCharges(euro,'2026-11',billing.classifyUsage({conversations:[{id:'t',created_date:at(0)}],messages:Array.from({length:10},(_,i)=>reply('t',i))},'Europe/London',pricedBy(euro))).overage_charge,'EUR'),'€3.50');
 assert.equal(billing.validateCapSettings({cap_amounts:{GBP:3,EUR:0,USD:4,AUD:6},resume_gap_minutes:30}).error,'Set a cap of more than 0 for EUR.');
});

test('A3: a mid-month plan change applies from its date, pro rata by days, and the statement says so',()=>{
 const start=subscribe('tier-1','2026-10-01');
 const changed=applySubscriptionChange(start,{tier_key:'tier-2',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-11-16'},tier('tier-2'),'2026-11-20').record;
 assert.equal(termsOn(changed,'2026-11-15').tier_key,'tier-1');assert.equal(termsOn(changed,'2026-11-16').tier_key,'tier-2');
 const days=new Map();for(let d=1;d<=30;d++){const day='2026-11-'+String(d).padStart(2,'0');days.set(day,d<=15?{voice_minutes:d<=10?2:0,replies:10}:{voice_minutes:2,replies:20});}
 // 1 to 15 Nov (15 of 30 days) on Tier 1: fee £50.00, 11 minutes (10.5 rounded) and 105 replies included; used 20
 // minutes and 150 replies, so 9 x £1.71 = £15.39 and 45 x £0.43 = £19.35. 16 to 30 Nov on Tier 2: fee £147.50,
 // 42 minutes and 420 replies included; used 30 and 300, no overage. Total £50 + £147.50 + £15.39 + £19.35 = £232.24.
 const c=monthCharges(changed,'2026-11',days);
 assert.equal(c.parts.length,2);assert.deepEqual(c.parts.map((p:any)=>[p.from,p.to,p.fee,p.included_minutes,p.included_replies]),[['2026-11-01','2026-11-15',50,11,105],['2026-11-16','2026-11-30',147.5,42,420]]);
 assert.equal(c.overage_minutes_charge,15.39);assert.equal(c.overage_replies_charge,19.35);assert.equal(c.total,232.24);
 assert.match(c.notes[0],/Plan changed to Tier 2 from 16\/11\/2026/);
 assert.equal(monthCharges(changed,'2026-10',new Map()).total,100,'October is untouched');
});

test('plan editor rules: future changes wait, currencies are never converted, discounts and annual billing',()=>{
 const start=subscribe('tier-3','2026-11-01');
 const pending=applySubscriptionChange(start,{tier_key:'tier-4',billing_cycle:'monthly',currency:'GBP',effective_date:'2026-12-01'},tier('tier-4'),'2026-11-20').record;
 assert.equal(pending.tier_key,'tier-3');assert.equal(pending.pending_change.effective_date,'2026-12-01');
 assert.equal(settlePending(pending,'2026-11-30'),null);const settled=settlePending(pending,'2026-12-01');assert.equal(settled.tier_key,'tier-4');assert.equal(settled.history.length,1);
 assert.match(applySubscriptionChange(null,{tier_key:'tier-1',currency:'EUR',start_date:'2026-11-01'},tier('tier-1'),'2026-11-01').error,/never converted/);
 const euro=applySubscriptionChange(null,{tier_key:'tier-1',currency:'EUR',start_date:'2026-11-01',overrides:{monthly_fee:120,overage_per_reply:0.5,overage_per_voice_minute:2}},tier('tier-1'),'2026-11-01').record;
 assert.equal(monthCharges(euro,'2026-11',new Map([['2026-11-02',{voice_minutes:22,replies:211}]])).total,120+2+0.5);
 assert.equal(formatMoney(122.5,'EUR'),'€122.50');
 assert.match(applySubscriptionChange(euro,{tier_key:'tier-1',currency:'USD',effective_date:'2026-11-15',overrides:{monthly_fee:1,overage_per_reply:1,overage_per_voice_minute:1}},tier('tier-1'),'2026-11-20').error,/first day of a month/);
 // 10% discount until 15 Nov on Tier 1 (£100): 15 days at £90/30 + 15 days at £100/30 = £45.00 + £50.00.
 const discounted=subscribe('tier-1','2026-11-01',{discount_pct:10,discount_end_date:'2026-11-15'});
 assert.equal(monthCharges(discounted,'2026-11',new Map()).plan_fee,95);
 // Annual upfront Tier 1 (£1,140) is shown as its monthly equivalent, £95.00; ARR is MRR x 12.
 const annual=subscribe('tier-1','2026-11-01',{billing_cycle:'annual_upfront'});
 assert.equal(annual.renewal_date,'2027-11-01');assert.equal(monthCharges(annual,'2026-11',new Map()).plan_fee,95);
 const revenue=billing.recurringRevenue([annual,subscribe('tier-2','2026-11-01'),euro,{...subscribe('tier-1','2026-01-01'),status:'cancelled',end_date:'2026-06-01'}],'2026-11-20');
 assert.deepEqual(revenue.mrr,{GBP:390,EUR:120});assert.deepEqual(revenue.arr,{GBP:4680,EUR:1440});assert.equal(revenue.active,3);
});

test('A2 forecast rows match hand calculations, cross the month boundary and say when history is short',()=>{
 // November: 1 minute and 10 replies a day. December 1 to 9: 3 minutes and 25 replies a day. Today is 10 December.
 const rows=new Map();for(let d=1;d<=30;d++)rows.set('2026-11-'+String(d).padStart(2,'0'),{voice_minutes:1,replies:10});for(let d=1;d<=9;d++)rows.set('2026-12-0'+d,{voice_minutes:3,replies:25});
 const charges={has_plan:true,included_minutes:21,included_replies:210},prices={overage_per_voice_minute:1.71,overage_per_reply:0.43};
 const rowsOut=forecastMonth({dayRows:rows,today:'2026-12-10',firstDay:'2026-11-15',charges,prices});
 const [yesterday,seven,fourteen,twentyOne]=rowsOut;
 // Used so far (1 to 9 Dec): 27 minutes, 225 replies. Days left, today included: 31 - 10 + 1 = 22.
 // Yesterday: 3 a day -> 27 + 66 = 93 minutes, over by 72 x £1.71 = £123.12; 225 + 550 = 775 replies, over by 565 x £0.43 = £242.95.
 assert.deepEqual([yesterday.projected_minutes,yesterday.projected_replies,yesterday.projected_overage_minutes,yesterday.projected_overage_replies,yesterday.projected_overage_charge],[93,775,72,565,366.07]);
 assert.equal(seven.projected_minutes,93,'3 to 9 December averages 3 minutes a day too');
 // 14 days (26 Nov to 9 Dec): 5 + 27 = 32 minutes, 2.2857 a day -> 27 + 50.29 = 77; 50 + 225 = 275 replies, 19.643 a
 // day -> 225 + 432.14 = 657. Charges use the unrounded projection (to the penny): 56.2857 x £1.71 = £96.25 and
 // 447.1429 x £0.43 = £192.27, total £288.52.
 assert.deepEqual([fourteen.from,fourteen.projected_minutes,fourteen.projected_replies,fourteen.projected_overage_charge],['2026-11-26',77,657,288.52]);
 // 21 days (19 Nov to 9 Dec): 12 + 27 = 39 minutes -> 27 + 40.86 = 68; 120 + 225 = 345 replies -> 225 + 361.43 = 586.
 // Over: 46.8571 x £1.71 = £80.13 and 376.4286 x £0.43 = £161.86, total £241.99.
 assert.deepEqual([twentyOne.projected_minutes,twentyOne.projected_replies,twentyOne.projected_overage_charge],[68,586,241.99]);
 const short=forecastMonth({dayRows:rows,today:'2026-12-10',firstDay:'2026-11-25',charges,prices});
 assert.equal(short[3].enough,false,'21 days back is before the workspace started');assert.equal(short[2].enough,true);
 // On the first of a month nothing is used yet and every day is still to come.
 const first=forecastMonth({dayRows:rows,today:'2026-12-01',firstDay:'2026-11-01',charges,prices});
 assert.equal(first[0].used_minutes,0);assert.equal(first[0].days_remaining,31);assert.equal(first[0].projected_minutes,31,'30 Nov had 1 minute: 1 x 31');
 // Across the BST change: on 27 October the 7-day window is 20 to 26 October; 26 October is a GMT day.
 const autumn=new Map([['2026-10-26',{voice_minutes:7,replies:0}]]);
 assert.equal(forecastMonth({dayRows:autumn,today:'2026-10-27',firstDay:'2026-01-01',charges,prices})[1].average_minutes,1);
});

test('daily summaries are stored once, read instead of raw usage, and calls are dated in local time across BST',async()=>{
 const seed=acceptanceSeed();
 // A call at 23:30 UTC on 24 October is 00:30 BST on 25 October.
 seed.conversations.push({id:'late',workspace_id:'A',created_date:'2026-10-24T23:30:00.000Z'});
 seed.usage.push({id:'late-call',workspace_id:'A',operation:'live_session',conversation_id:'late',connected_seconds:59,created_date:'2026-10-24T23:30:00.000Z'});
 const f=memoryService({Workspace:[WORKSPACE],Conversation:seed.conversations,Message:seed.messages,AgentUsage:seed.usage,CustomerSubscription:[subscribe('tier-1','2026-10-01')]});
 const now=new Date('2026-12-07T10:00:00.000Z');
 const rows=await billing.ensureDailySummaries(f.service,WORKSPACE,'2026-10-20','2026-11-30',{now,lock:f.lock});
 assert.equal(rows.get('2026-10-25').raw_voice_minutes,1);assert.equal(rows.get('2026-10-24').raw_voice_minutes,0);
 assert.equal(f.tables.UsageDailySummary.length,42);assert.ok(f.tables.UsageDailySummary.every((row:any)=>row.final));
 f.tables.AgentUsage.length=0;f.tables.Message.length=0;
 const again=await billing.billableUsage(f.service,'A','2026-11',{now,lock:f.lock});
 assert.equal(again.rawVoiceMinutes,50,'read from summaries, not raw usage');assert.equal(again.rawReplies,300);assert.equal(f.tables.UsageDailySummary.length,42+0);
 assert.equal(Math.round(again.voiceMinutes*100)/100,21.05,'after the cap');assert.equal(Math.round(again.replies*100)/100,209.3);
 const revenue=await billing.customerRevenue(f.service,'A','2026-11',{now,lock:f.lock});
 assert.deepEqual([revenue.currency,revenue.planFee,revenue.overageCharge,revenue.total,revenue.cappedConversations,revenue.absorbedValue],['GBP',100,0.09,100.09,42,88.5]);
});

async function billingFunction(seed:any,user:any,now=new Date('2026-12-07T10:00:00.000Z')){
 const f=memoryService(seed);
 // The memory service has no list(); the staff audit writer reads the latest event with it.
 const service={entities:new Proxy({},{get:(_target,name:string)=>{const entity=f.service.entities[name];return {...entity,list:(sort:any,limit:any,skip:any)=>entity.filter({},sort,limit,skip)};}})};
 const {default:handler}=await loadSource('server/functions/manageBilling/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>user()},'../../runtime/store.ts':{atomic:f.lock}});
 return {f,call:async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageBilling',{method:'POST',body:JSON.stringify(body)}),{lock:f.lock,now});return {status:res.status,data:await res.json()};}};
}

test('manageBilling: staff assign plans with an audit trail; customers see their charges and set alerts, never staff notes',async()=>{
 let user:any={email:'staff@detent.example',role:'admin',staff_role:'owner'};const seed=acceptanceSeed();
 const {f,call}=await billingFunction({Workspace:[WORKSPACE],Conversation:seed.conversations,Message:seed.messages,AgentUsage:seed.usage},()=>user);
 assert.equal((await call({action:'catalogue'})).data.tiers.length,16);
 const saved=await call({action:'saveSubscription',workspaceId:'A',subscription:{tier_key:'tier-1',billing_cycle:'monthly',currency:'GBP',start_date:'2026-10-01',notes:'Internal: agreed on a call'},reason:'New contract'});
 assert.equal(saved.status,200);assert.equal(f.tables.StaffAuditEvent.at(-1).action,'plan.assign');assert.equal(f.tables.StaffAuditEvent.at(-1).actor,'staff@detent.example');
 const edited=await call({action:'saveTier',id:f.tables.PlanTier[0].id,tier:{monthly_fee:110},reason:'Price review'});
 assert.equal(edited.data.tier.monthly_fee,110);assert.equal(f.tables.StaffAuditEvent.at(-1).action,'plan_catalogue.update');assert.match(f.tables.StaffAuditEvent.at(-1).detail,/"monthly_fee":100/);
 const cap=await call({action:'saveCap',cap:{cap_amounts:{GBP:3,EUR:3.5,USD:4,AUD:6},resume_gap_minutes:40},reason:'Longer pause'});
 assert.equal(cap.data.cap.resume_gap_minutes,40);assert.equal(f.tables.StaffAuditEvent.at(-1).action,'plan_catalogue.cap');
 assert.equal((await call({action:'catalogue'})).data.tiers.length,16,'the cap setting is not a plan');assert.equal((await call({action:'catalogue'})).data.cap.cap_amounts.EUR,3.5);
 const platform=await call({action:'platform'});
 assert.deepEqual(platform.data.revenue.mrr,{GBP:100},'a catalogue edit does not reprice an assigned plan');assert.equal(platform.data.customers[0].plan,'Tier 1');
 user={email:'owner@example.com',role:'user'};
 assert.equal((await call({action:'saveSubscription',workspaceId:'A',subscription:{tier_key:'tier-15'}})).status,403);
 assert.equal((await call({action:'platform'})).status,403);assert.equal((await call({action:'saveTier',tier:{}})).status,403);assert.equal((await call({action:'saveCap',cap:{}})).status,403);
 const charges=await call({action:'charges',workspaceId:'A'});
 const november=charges.data.months.find((m:any)=>m.month==='2026-11');
 assert.deepEqual([november.total,november.capped_conversations,november.absorbed_value,november.cap_amount],[100.09,42,88.5,3],'see the acceptance test');assert.equal(charges.data.months[0].current,true);assert.equal(charges.data.months.length,3,'December so far, November and October');
 assert.ok(!JSON.stringify(charges.data).includes('Internal'),'staff notes stay with staff');assert.ok(!/okens|provider/i.test(JSON.stringify(charges.data)));
 const overview=await call({action:'overview',workspaceId:'A'});
 assert.equal(overview.data.plan.tier_name,'Tier 1');assert.equal(overview.data.allowance.minutes.included,21);assert.equal(overview.data.forecast.length,4);
 const alerts=await call({action:'saveAlerts',workspaceId:'A',enabled:true,overage_spend_amount:50});
 assert.equal(alerts.data.alerts.overage_spend_amount,50);assert.equal(f.tables.StaffAuditEvent.at(-1).action,'billing.alerts');
 assert.equal((await call({action:'saveAlerts',workspaceId:'A',overage_spend_amount:-1})).status,400);
});

test('allowance alerts use minutes, replies and the overage spend amount, once per month each',async()=>{
 const seed=acceptanceSeed();
 // Move the acceptance usage into December so it is all this month on 30 December.
 const shift=(row:any)=>({...row,created_date:row.created_date.replace('2026-11-','2026-12-')});
 const f=memoryService({Workspace:[WORKSPACE],Conversation:seed.conversations.map(shift),Message:seed.messages.map(shift),AgentUsage:seed.usage.map(shift),
  CustomerSubscription:[{...subscribe('tier-1','2026-10-01',{overrides:{included_voice_minutes:10,included_replies:100}}),alerts:{enabled:true,overage_spend_amount:50}}]});
 // After the cap: 21.05 minutes (10 included) and 209.30 replies (100 included). Overage 11.05 x £1.71 = £18.90 and
 // 109.30 x £0.43 = £47.00, £65.90 in all, past the £50.00 alert.
 const emails:any[]=[];const now=new Date('2026-12-30T20:00:00.000Z');
 const {sendUsageAlerts}=await import('../../server/shared/usage-alerts.ts');
 const run=()=>sendUsageAlerts({service:f.service,workspaces:[WORKSPACE],lock:f.lock,now,send:async(email:any)=>emails.push(email)});
 assert.equal(await run(),3);assert.equal(await run(),0);
 assert.deepEqual(emails.map(e=>e.subject).sort(),['Engage usage: 100% of your included replies','Engage usage: 100% of your included voice minutes','Engage usage: overage charges have passed £50.00']);
 assert.ok(emails.every(e=>/not a bill/.test(e.body)&&!/token/i.test(e.body)));
 f.tables.CustomerSubscription[0].alerts.enabled=false;f.tables.UsageAlert.length=0;assert.equal(await run(),0,'customers can turn alerts off');
});
