import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {runDailyMaintenance,refreshCandidates} from '../../server/shared/daily-maintenance.ts';
import {applyRetention} from '../../server/shared/retention.ts';
import {encryptConversation,decryptConversation,archiveExpiry} from '../../server/shared/conversation-archive.mjs';
import {providerTokens,recordModelUsage} from '../../server/shared/usage.ts';
import {usageCostUsd} from '../../server/shared/usage-cost.ts';
import {summariseTelemetry,periodChanges,telemetryWindow} from '../../server/shared/telemetry.ts';
import {sendUsageAlerts} from '../../server/shared/usage-alerts.ts';
import {applySubscriptionChange,catalogueSeed} from '../../server/shared/billing.ts';
import {qualificationWeights,percentageQuestions} from '../../server/shared/qualification.mjs';
import {scoreLead,validateBank} from '../../server/shared/bd.ts';
import {validatePreferences} from '../../server/shared/tenant-preferences.mjs';
const now=new Date('2026-11-19T12:00:00Z');
test('daily website checks catch up once per day, retain tenant boundaries and skip archived customers',async()=>{
 const f=memoryService({Workspace:[{id:'A',customer_state:'active'},{id:'B',customer_state:'archived'}],KnowledgeSource:[{id:'old',workspace_id:'A',type:'website',source_url:'https://business.example.com',status:'ready',approved:true},{id:'pending',workspace_id:'A',type:'website',source_url:'https://business.example.com',status:'ready',approved:false,replaces_source_id:'old'},{id:'hidden',workspace_id:'B',type:'website',source_url:'https://other.example.com',status:'ready',approved:true}]});
 assert.equal(refreshCandidates(f.tables.KnowledgeSource.filter(row=>row.workspace_id==='A')).length,1);const reads=[];
 const run=()=>runDailyMaintenance({...f,now,readPage:async url=>{reads.push(url);return {url,html:'Readable page'};},commitWebsite:async(ws,source)=>{assert.equal(ws.id,source.workspace_id);await f.service.entities.KnowledgeSource.update(source.id,{last_checked_at:now.toISOString()});return Response.json({status:'unchanged'});},analyse:async()=>Response.json({}),generate:async()=>Response.json({})});
 assert.equal((await run()).checked,1);assert.equal((await run()).checked,0);assert.deepEqual(reads,['https://business.example.com']);assert.equal(f.tables.Workspace[0].sector_learning_opt_in,true);
});
test('failed website extraction records a failure and preserves approved content',async()=>{
 const f=memoryService({Workspace:[{id:'A'}],KnowledgeSource:[{id:'s',workspace_id:'A',type:'website',source_url:'https://business.example.com',status:'ready',approved:true,content_hash:'retained'}]});
 const result=await runDailyMaintenance({...f,now,readPage:async()=>{throw Error();},commitWebsite:async()=>assert.fail(),analyse:async()=>Response.json({}),generate:async()=>Response.json({})});assert.equal(result.failed,1);assert.equal(f.tables.KnowledgeSource[0].approved,true);assert.equal(f.tables.KnowledgeSource[0].content_hash,'retained');assert.match(f.tables.KnowledgeSource[0].refresh_error,/retained/);
});
test('archive uses authenticated encryption tied to tenant and expiry, with a 90-day maximum',()=>{
 const secret=Buffer.alloc(32,7).toString('base64'),row={workspace_id:'A',conversation_id:'c',expires_at:archiveExpiry('2026-11-01T12:00:00Z')};assert.equal(row.expires_at,'2027-01-30T12:00:00.000Z');const ciphertext=encryptConversation({text:'PRIVATE MATTER'},row,secret);assert.ok(!ciphertext.includes('PRIVATE'));assert.deepEqual(decryptConversation({...row,ciphertext},secret),{text:'PRIVATE MATTER'});assert.throws(()=>decryptConversation({...row,workspace_id:'B',ciphertext},secret));assert.throws(()=>decryptConversation({...row,expires_at:now.toISOString(),ciphertext},secret));assert.throws(()=>encryptConversation({},row,'broken'));
});
test('30-day archival removes live PII only after encrypted storage; a legal hold and another tenant remain intact',async()=>{
 const oldKey=process.env.TOKEN_ENCRYPTION_KEY;process.env.TOKEN_ENCRYPTION_KEY=Buffer.alloc(32,9).toString('base64');try{
 const f=memoryService({Workspace:[{id:'A'},{id:'B',legal_hold:true}],Conversation:[{id:'c',workspace_id:'A',created_date:'2026-10-01T12:00:00Z',updated_date:'2026-10-01T12:00:00Z',preview:'PRIVATE',visitor_id:'browser-id',voice_form:{email:'secret@example.com'}},{id:'held',workspace_id:'B',updated_date:'2026-10-01T12:00:00Z',preview:'HELD'}],Message:[{id:'m',workspace_id:'A',conversation_id:'c',role:'visitor',content:'PRIVATE',created_date:'2026-10-01T12:00:00Z'}]});
 await applyRetention({...f,now,tenantEntities:['Conversation','Message','ConversationArchive'],eraseFiles:async()=>{}});assert.equal(f.tables.Message.length,0);assert.equal(f.tables.Conversation[0].preview,undefined);assert.equal(f.tables.Conversation[0].voice_form,undefined);assert.equal(f.tables.Conversation[0].visitor_id,undefined);assert.equal(f.tables.Conversation[0].visitor_message_count,1);assert.equal(f.tables.Conversation[1].preview,undefined);assert.equal(f.tables.ConversationArchive.length,2);assert.equal(decryptConversation(f.tables.ConversationArchive.find(row=>row.workspace_id==='B')).conversation.preview,'HELD');assert.equal(decryptConversation(f.tables.ConversationArchive[0]).messages[0].content,'PRIVATE');
 const later=new Date('2027-01-02T12:00:00Z');await applyRetention({...f,now:later,tenantEntities:['Conversation','Message','ConversationArchive'],eraseFiles:async()=>{}});assert.equal(f.tables.ConversationArchive.length,1);assert.equal(f.tables.ConversationArchive[0].workspace_id,'B');
 }finally{if(oldKey===undefined)delete process.env.TOKEN_ENCRYPTION_KEY;else process.env.TOKEN_ENCRYPTION_KEY=oldKey;}
});
test('contract-end purge removes the complete tenant after 30 days and records durable file cleanup',async()=>{
 const f=memoryService({Workspace:[{id:'A',customer_state:'archived',purge_after:'2026-11-18T12:00:00Z'},{id:'B'}],KnowledgeSource:[{id:'s',workspace_id:'A',file_uri:'local-private:'+('a'.repeat(48))+'.pdf'}],Message:[{id:'a',workspace_id:'A'},{id:'b',workspace_id:'B'}],ConversationArchive:[{id:'archive',workspace_id:'A',ciphertext:'encrypted'}]});const erased=[],files=[];
 const result=await applyRetention({...f,now,tenantEntities:['KnowledgeSource','Message','ConversationArchive'],beforePurge:async hash=>erased.push(hash),eraseFiles:async keys=>files.push(...keys)});assert.equal(result.purged,1);assert.deepEqual(f.tables.Workspace.map(w=>w.id),['B']);assert.deepEqual(f.tables.Message.map(m=>m.id),['b']);assert.equal(f.tables.ConversationArchive.length,0);assert.equal(erased[0].length,64);assert.equal(files.length,1);assert.equal(f.tables.CustomerErasure[0].status,'complete');
});
test('an archive encryption failure never removes the live conversation',async()=>{
 const previous=process.env.TOKEN_ENCRYPTION_KEY;process.env.TOKEN_ENCRYPTION_KEY='invalid';try{
  const f=memoryService({Workspace:[{id:'A'}],Conversation:[{id:'c',workspace_id:'A',created_date:'2026-10-01T12:00:00Z',updated_date:'2026-10-01T12:00:00Z',preview:'RETAIN THIS'}],Message:[{id:'m',workspace_id:'A',conversation_id:'c',content:'RETAIN THIS'}]});
  const report=await applyRetention({...f,now,tenantEntities:['Conversation','Message'],eraseFiles:async()=>{}});assert.equal(report.failed,1);assert.equal(f.tables.Conversation[0].preview,'RETAIN THIS');assert.equal(f.tables.Message[0].content,'RETAIN THIS');assert.match(f.tables.Workspace[0].retention_error,/retry/);
 }finally{if(previous===undefined)delete process.env.TOKEN_ENCRYPTION_KEY;else process.env.TOKEN_ENCRYPTION_KEY=previous;}
});
test('telemetry separates measured tokens, live duration, conversion and repeat-period comparisons',()=>{
 const stamp='2026-11-19T10:00:00Z',data={conversations:[{id:'c',created_date:stamp,visitor_id:'v'}],messages:[{conversation_id:'c',role:'visitor',content:'consultation fees',created_date:stamp},{conversation_id:'c',role:'visitor',content:'booking please',created_date:stamp}],leads:[{id:'lead',conversation_id:'c',request_type:'callback',created_date:stamp}],callbacks:[{lead_id:'lead',status:'Scheduled',reservation_state:'reserved',created_date:stamp}],voice:[],usage:[{operation:'model',provider:'openai',model:'model',tokens_reported:true,input_tokens:100,output_tokens:20,cached_tokens:30,total_tokens:120,created_date:stamp},{operation:'live_session',duration_seconds:60,duration_reported:true,created_date:stamp},{operation:'model',tokens_reported:false,created_date:stamp}]};
 const w=telemetryWindow(7,now),result=summariseTelemetry(data,w.from,w.to);assert.equal(result.summary.leads,1);assert.equal(result.summary.totalTokens,120);assert.equal(result.summary.inputTokens,100);assert.equal(result.summary.voiceSeconds,60);assert.equal(result.summary.engagementRate,100);assert.equal(result.summary.conversionRate,100);assert.equal(result.summary.unmeteredCalls,1);const callbackOnly=summariseTelemetry({...data,leads:[],callbacks:[{conversation_id:'c',status:'New',created_date:stamp}]},w.from,w.to);assert.equal(callbackOnly.summary.leads,1);assert.equal(callbackOnly.summary.callbacks,1);assert.equal(callbackOnly.summary.conversionRate,100);assert.ok(result.byDay.some(day=>day.conversations===0));assert.equal(periodChanges(result.summary,{...result.summary,conversations:0}).conversations.percent,null);assert.throws(()=>telemetryWindow(1000,now));
 assert.deepEqual(providerTokens('anthropic',{input_tokens:10,output_tokens:5,cache_read_input_tokens:20,cache_creation_input_tokens:30}),{tokens_reported:true,input_tokens:60,output_tokens:5,cached_tokens:20,total_tokens:65,cache_write_tokens:30});assert.deepEqual(providerTokens('openai',null),{tokens_reported:false});
});
test('usage separates text and voice models, prices measured audio and preserves unsplit historical tokens',async()=>{
 const data={conversations:[],messages:[],leads:[],callbacks:[],voice:[],usage:[]};
 const workspace={id:'A'};
 const service={entities:{AgentUsage:{create:async row=>data.usage.push({...row,created_date:'2026-11-19T10:00:00Z'})}}};
 const response={usage:{input_tokens:1000000,output_tokens:1000000,input_tokens_details:{cached_tokens:500000}}};
 await recordModelUsage(service,workspace,'openai','gpt-4.1-mini',response,'text');
 await recordModelUsage(service,workspace,'openai','gpt-4.1-mini',response,'voice');
 await recordModelUsage(service,workspace,'openai','gpt-4.1-mini',response);
 const audio={provider:'openai',model:'gpt-live-1',operation:'live_session',active_seconds:48,paused_seconds:12,duration_seconds:60,duration_reported:true,created_date:data.usage[0].created_date};
 data.usage.push(audio,{...audio,active_seconds:null,paused_seconds:null});
 const window=telemetryWindow(7,now);
 const {usageByChannel,summary}=summariseTelemetry(data,window.from,window.to);
 assert.equal(usageByChannel.text.tokens,2000000);
 assert.equal(usageByChannel.voice.tokens,2000000);
 assert.equal(usageByChannel.unclassified.tokens,2000000);
 assert.equal(summary.totalTokens,6000000);
 assert.ok(Math.abs(usageByChannel.text.estimatedUsd-1.85)<1e-9);
 assert.ok(Math.abs(usageByChannel.voice.estimatedUsd-1.894)<1e-9);
 assert.equal(usageByChannel.voice.unpricedRecords,1);
 assert.equal(usageCostUsd({operation:'speech',provider:'elevenlabs',model:'eleven_flash_v2_5',characters_submitted:1000}),0.05);
 assert.equal(usageCostUsd({operation:'speech',provider:'openai',model:'gpt-4o-mini-tts',characters_submitted:1000}),null);
});
// v0.7 billing (spec v3.2 A3): allowance alerts now follow the customer's plan (included voice minutes and replies),
// not a model-token allowance, so this test seeds a plan and replies instead of tokens. The behaviour under test is the
// same: only the highest crossed threshold is sent, once a month, and no purchase is implied.
test('usage alerts send only the highest crossed threshold once per month and never invent a purchase',async()=>{
 const ws={id:'A',owner_email:'owner@example.com',business_name:'A',display_timezone:'Europe/London',created_date:'2026-10-01T09:00:00Z'};const tier=catalogueSeed().find(row=>row.key==='tier-1');
 const plan=applySubscriptionChange(null,{tier_key:'tier-1',currency:'GBP',start_date:'2026-10-01',workspace_id:'A',overrides:{included_replies:100}},tier,'2026-10-01').record;
 const conversations=Array.from({length:96},(_,i)=>({id:'c'+i,workspace_id:'A',created_date:'2026-11-18T10:00:00Z'}));
 const f=memoryService({CustomerSubscription:[{id:'s',...plan}],Conversation:conversations,Message:conversations.map(c=>({workspace_id:'A',conversation_id:c.id,role:'agent',turn_trace:{channel:'text'},created_date:c.created_date}))});const emails=[];const run=()=>sendUsageAlerts({...f,workspaces:[ws],now,send:async email=>emails.push(email)});assert.equal(await run(),1);assert.equal(await run(),0);assert.equal(emails.length,1);assert.match(emails[0].subject,/95%/);assert.match(emails[0].body,/No payment/);assert.equal(f.tables.UsageAlert[0].status,'sent');
});
test('percentage reporting preserves legacy weights and supports explicit contributions',()=>{
 const q=[{key:'need',enabled:true,score_points:30},{key:'time',enabled:true,score_points:20},{key:'handoff_interest',score_points:50}];assert.equal(qualificationWeights(q).need,60);assert.equal(scoreLead({questions:q},{need:'yes'}).percentage,60);const converted=percentageQuestions(q);converted[0].qualification_percent=25;converted[1].qualification_percent=35;const result=scoreLead({questions:converted},{need:'yes',time:'soon'});assert.equal(result.percentage,60);assert.equal(result.qualified,undefined);assert.match(result.reasons[0],/25%/);assert.ok(validateBank([{key:'need',wording:'What do you need?',qualification_percent:80},{key:'time',wording:'When?',qualification_percent:40}]).errors.some(error=>error.includes('100%')));
});
test('language catalog and regional preferences reject unsupported settings and arbitrary voice injection',()=>{
 assert.equal(validatePreferences({display_timezone:'Europe/London',time_format:'24'}).time_format,'24');assert.throws(()=>validatePreferences({agent_language:'zh'}));assert.throws(()=>validatePreferences({live_voice_name:'injected-custom-voice'}));assert.throws(()=>validatePreferences({display_timezone:'not/a/timezone'}));assert.throws(()=>validatePreferences({answer_provider:'other'}));
});
