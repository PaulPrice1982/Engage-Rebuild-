import {leadType,leadStatus} from './unified-leads.ts';
import {clientTopics} from './learning.ts';
import {scanRows} from './scan-rows.ts';
import {usageChannel,usageCostUsd} from './usage-cost.ts';
import {qualityMeasures} from './turn-trace.ts';
import {classifyUsage,totalDays} from './billing.ts';
export function telemetryWindow(days=30,now=new Date()){
 const count=Number(days);if(![7,30,90].includes(count))throw Error('Choose 7, 30 or 90 days.');
 return {from:new Date(now.getTime()-count*86400000),to:now,previousFrom:new Date(now.getTime()-count*2*86400000),days:count};
}
export function summariseTelemetry(data,from,to,timeZone='Europe/London'){
 const inRange=row=>Date.parse(row.created_date)>=from.getTime()&&Date.parse(row.created_date)<to.getTime();
 const convos=data.conversations.filter(inRange),messages=data.messages.filter(inRange),leads=data.leads.filter(inRange),callbacks=data.callbacks.filter(inRange),usage=data.usage.filter(inRange),voice=data.voice.filter(inRange);
 // Release audit 08/12: leads a team member adds by hand on the Leads page are not counted as captured by the assistant.
 const standaloneCallbacks=callbacks.filter(row=>!row.lead_id&&row.source!=='manual');
 const visitor=messages.filter(m=>m.role==='visitor'),answers=messages.filter(m=>m.role==='agent'&&!m.clarification);
 const summary={conversations:convos.length,interactions:visitor.length+convos.reduce((n,c)=>n+(c.anonymised?c.visitor_message_count||0:0),0),agentReplies:answers.length+convos.reduce((n,c)=>n+(c.anonymised?c.agent_reply_count||0:0),0),groundedAnswers:answers.filter(m=>m.grounded===true).length+convos.reduce((n,c)=>n+(c.anonymised?c.grounded_answer_count||0:0),0),leads:leads.length+standaloneCallbacks.length,callbacks:leads.filter(l=>leadType(l)==='Callback').length+standaloneCallbacks.filter(c=>c.appointment_kind!=='appointment').length,bookings:callbacks.filter(c=>c.reservation_state==='reserved'&&c.status==='Scheduled').length,inputTokens:0,outputTokens:0,cachedTokens:0,totalTokens:0,modelCalls:0,unmeteredCalls:0,elevenSpeechRequests:0,elevenTranscriptionRequests:0,elevenCharacters:0,voiceSessions:0,voiceSeconds:0,standardVoiceRequests:voice.length,engagedConversations:0,visitors:0,visitorCoverage:convos.filter(c=>c.visitor_id&&!c.anonymised).length};
 // v0.7 billing (A1): voice and text conversations, billable voice minutes (P2) and billable replies (P1).
 const billable=classifyUsage({conversations:convos,messages,usage},timeZone),billableTotal=totalDays(billable.values());
 Object.assign(summary,{voiceConversations:billableTotal.voice_conversations,textConversations:billableTotal.text_conversations,voiceMinutes:billableTotal.voice_minutes,voiceCalls:billableTotal.voice_calls,replies:billableTotal.replies});
 const byConversation=new Map();for(const message of visitor)byConversation.set(message.conversation_id,(byConversation.get(message.conversation_id)||0)+1);
 summary.engagedConversations=convos.filter(c=>c.anonymised?c.engaged===true:(byConversation.get(c.id)||0)>=2).length;
 summary.visitors=new Set(convos.filter(c=>!c.anonymised&&c.visitor_id).map(c=>c.visitor_id)).size;
 const conversionIds=new Set([...leads.flatMap(l=>[l.conversation_id,...(l.conversation_ids||[])].filter(Boolean)),...callbacks.map(row=>row.conversation_id).filter(Boolean)]);
 summary.conversionRate=convos.length?Math.round(convos.filter(c=>conversionIds.has(c.id)).length/convos.length*10000)/100:0;
 summary.engagementRate=convos.length?Math.round(summary.engagedConversations/convos.length*10000)/100:0;
 summary.groundedRate=summary.agentReplies?Math.round(summary.groundedAnswers/summary.agentReplies*10000)/100:0;
 const usageByChannel=Object.fromEntries(['text','voice','unclassified'].map(channel=>[channel,{tokens:0,estimatedUsd:0,pricedRecords:0,unpricedRecords:0}]));
 const models=new Map();for(const row of usage){
  const channel=usageByChannel[usageChannel(row)];
  channel.tokens+=row.tokens_reported?Math.max(0,Number(row.total_tokens)||0):0;
  const cost=usageCostUsd(row);
  if(cost===null)channel.unpricedRecords++;
  else{channel.estimatedUsd+=cost;channel.pricedRecords++;}
  if(row.provider==='elevenlabs'&&row.operation==='speech'){if(row.status==='completed'){summary.elevenSpeechRequests++;summary.elevenCharacters+=Math.max(0,Number(row.characters_submitted)||0);}continue;}
  if(row.provider==='elevenlabs'&&row.operation==='speech_recognition'){if(row.status==='completed')summary.elevenTranscriptionRequests++;continue;}
  if(row.operation==='natural_session'){summary.voiceSessions++;summary.voiceSeconds+=row.duration_reported?Math.max(0,Number(row.duration_seconds)||0):0;continue;}
  if(row.operation==='live_session'){summary.voiceSessions++;summary.voiceSeconds+=row.duration_reported?Math.max(0,Number(row.duration_seconds)||0):0;continue;}
  if(row.operation==='live_voice_session'){summary.voiceSessions++;summary.voiceSeconds+=Math.max(0,Number(row.connected_seconds??row.duration_seconds)||0);continue;}
  summary.modelCalls++;if(!row.tokens_reported){summary.unmeteredCalls++;continue;}
  for(const [target,key] of [['inputTokens','input_tokens'],['outputTokens','output_tokens'],['cachedTokens','cached_tokens'],['totalTokens','total_tokens']])summary[target]+=Math.max(0,Number(row[key])||0);
  const key=row.provider+' / '+row.model,model=models.get(key)||{name:key,calls:0,tokens:0};model.calls++;model.tokens+=Number(row.total_tokens)||0;models.set(key,model);
 }
 const dayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});
 const dayKey=value=>dayFormatter.format(new Date(value));
 const days=new Map();const bucket=row=>{const date=dayKey(row.created_date);if(!days.has(date))days.set(date,{date,conversations:0,interactions:0,leads:0,bookings:0,tokens:0,voiceMinutes:0,replies:0});return days.get(date);};
 for(const row of convos){const day=bucket(row);day.conversations++;if(row.anonymised)day.interactions+=row.visitor_message_count||0;}
 for(const row of visitor)bucket(row).interactions++;
 for(const row of [...leads,...standaloneCallbacks])bucket(row).leads++;
 for(const row of callbacks.filter(c=>c.reservation_state==='reserved'&&c.status==='Scheduled'))bucket(row).bookings++;
 for(const row of usage.filter(u=>u.tokens_reported))bucket(row).tokens+=Number(row.total_tokens)||0;
 for(const [date,row] of billable){if(!days.has(date))days.set(date,{date,conversations:0,interactions:0,leads:0,bookings:0,tokens:0,voiceMinutes:0,replies:0});const day=days.get(date);day.voiceMinutes+=row.voice_minutes;day.replies+=row.replies;}
 const first=dayKey(from),last=dayKey(new Date(to.getTime()-1));for(let day=new Date(first+'T12:00:00Z');day.toISOString().slice(0,10)<=last;day.setUTCDate(day.getUTCDate()+1)){const date=day.toISOString().slice(0,10);if(!days.has(date))days.set(date,{date,conversations:0,interactions:0,leads:0,bookings:0,tokens:0,voiceMinutes:0,replies:0});}
 const byDay=[...days.values()].sort((a,b)=>a.date.localeCompare(b.date));
 const weeks=new Map();for(const day of byDay){const date=new Date(day.date+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-((date.getUTCDay()+6)%7));const key=date.toISOString().slice(0,10);const week=weeks.get(key)||{date:key,conversations:0,interactions:0,leads:0,bookings:0,tokens:0,voiceMinutes:0,replies:0};for(const metric of ['conversations','interactions','leads','bookings','tokens','voiceMinutes','replies'])week[metric]+=day[metric];weeks.set(key,week);}
 const topics=new Map();for(const row of visitor)for(const topic of clientTopics({visitorTexts:[row.content||'']}))topics.set(topic,(topics.get(topic)||0)+1);
 const stages=new Map();for(const row of leads){const key=leadStatus(row);stages.set(key,(stages.get(key)||0)+1);}
 for(const row of standaloneCallbacks){const key=row.status||'New';stages.set(key,(stages.get(key)||0)+1);}
 return {quality:qualityMeasures(convos),summary,usageByChannel,byDay,byWeek:[...weeks.values()],models:[...models.values()].sort((a,b)=>b.tokens-a.tokens),topics:[...topics].map(([name,count])=>({name,count})).sort((a,b)=>b.count-a.count),stages:[...stages].map(([name,count])=>({name,count}))};
}
export function periodChanges(current,previous){return Object.fromEntries(['conversations','interactions','leads','bookings','totalTokens','engagementRate','voiceConversations','textConversations','voiceMinutes','replies'].map(key=>[key,{difference:current[key]-previous[key],percent:previous[key]?Math.round((current[key]-previous[key])/previous[key]*10000)/100:null}]));}
export async function readTelemetryRows(entity,filter,cap=50000){if(!filter||!Object.prototype.hasOwnProperty.call(filter,'id')){const rows=await scanRows(entity,filter||{},{cap:cap+1});return rows.length>cap?{rows:rows.slice(0,cap),truncated:true}:{rows,truncated:false};}// v0.7 scale: key paging
 const rows=[];for(let skip=0;skip<cap;skip+=1000){const batch=await entity.filter(filter,'id',1000,skip);const items=Array.isArray(batch)?batch:batch.items||[];rows.push(...items);if(items.length<1000)return {rows,truncated:false};}return {rows,truncated:true};}
