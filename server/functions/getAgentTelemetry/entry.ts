import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {telemetryWindow,summariseTelemetry,periodChanges,readTelemetryRows} from '../../shared/telemetry.ts';
import {usageExchangeRate} from '../../shared/usage-cost.ts';
import {loadRateTable} from '../../shared/provider-rates.ts';
import {responsiveness} from '../../shared/responsiveness.ts';
import {readSpeedReference} from '../../shared/speed-reference.ts';
const TOKEN_KEYS=['inputTokens','outputTokens','cachedTokens','totalTokens','modelCalls','unmeteredCalls','elevenSpeechRequests','elevenTranscriptionRequests','elevenCharacters','standardVoiceRequests','voiceSessions','voiceSeconds'];
const withoutTokens=(period:any)=>({...period,summary:Object.fromEntries(Object.entries(period.summary||{}).filter(([key])=>!TOKEN_KEYS.includes(key))),usageByChannel:null,models:[],byDay:(period.byDay||[]).map(({tokens,...row}:any)=>row),byWeek:(period.byWeek||[]).map(({tokens,...row}:any)=>row)});
export function customerTelemetry(payload:any){
 const {totalTokens,...changes}=payload.changes||{};
 const {platformTokens,...rest}=payload,{tokens,...coverage}=payload.coverage||{};
 return {...rest,current:withoutTokens(payload.current),previous:withoutTokens(payload.previous),changes,monthUsage:null,exchangeRate:null,allowance:null,coverage};
}
export default async function(req){try{
 const client=createClientFromRequest(req),user=await requestUser(client,req);if(!user)return Response.json({error:'Sign in.'},{status:401});
 const body=await req.json(),service=client.asServiceRole;let workspace=null;
 if(body.platform===true){if(user.role!=='admin')return Response.json({error:'Super admin access required.'},{status:403});}
 else{const auth=await authorizeWorkspace(client,user,body.workspaceId);if(auth.error)return Response.json({error:auth.error},{status:auth.status});workspace=auth.workspace;}
 let window;try{window=telemetryWindow(body.days||30);}catch(error){return Response.json({error:error.message},{status:400});}
 const filter={...(workspace?{workspace_id:workspace.id}:{}),created_date:{$gte:window.previousFrom.toISOString(),$lt:window.to.toISOString()}};
 const names={conversations:'Conversation',messages:'Message',leads:'LeadRequest',callbacks:'CallbackRequest',usage:'AgentUsage',voice:'VoiceUsage'};
 const results=await Promise.all(Object.entries(names).map(async([key,name])=>[key,await readTelemetryRows(service.entities[name],filter)]));
 const data=Object.fromEntries(results.map(([key,result]:any)=>[key,result.rows]));
 // v0.7 cost: price usage with the staff-maintained rate table (cached; seed rates if it cannot be read).
 await loadRateTable(service);
 const timeZone=workspace?.display_timezone||'Europe/London',current=summariseTelemetry(data,window.from,window.to,timeZone),previous=summariseTelemetry(data,window.previousFrom,window.from,timeZone);
 let customers=[];
 if(body.platform===true){const workspaces=await readTelemetryRows(service.entities.Workspace,{});customers=workspaces.rows.map(ws=>{const own=Object.fromEntries(Object.entries(data).map(([key,rows]:any)=>[key,rows.filter(row=>row.workspace_id===ws.id)]));return {id:ws.id,name:ws.business_name,state:ws.customer_state||'active',...summariseTelemetry(own,window.from,window.to,timeZone).summary};});}
 let monthUsage=null;if(workspace){const start=new Date().toISOString().slice(0,7)+'-01T00:00:00.000Z';const measured=await readTelemetryRows(service.entities.AgentUsage,{workspace_id:workspace.id,created_date:{$gte:start},tokens_reported:true});const used=measured.rows.reduce((n,row)=>n+(Number(row.total_tokens)||0),0);monthUsage={used,allowance:workspace.monthly_token_allowance||0,percent:workspace.monthly_token_allowance?Math.round(used/workspace.monthly_token_allowance*100):null,truncated:measured.truncated};}
 const platformTokens=body.platform===true?data.usage.filter(row=>row.workspace_id==='__platform__'&&row.tokens_reported&&Date.parse(row.created_date)>=window.from.getTime()).reduce((n,row)=>n+(Number(row.total_tokens)||0),0):0;
 const exchangeRate=Object.values(current.usageByChannel).some(item=>item.pricedRecords)?await usageExchangeRate():null;
 // Responsiveness dashboard: response times by channel and stage, compared with the staff-entered ChatGPT reference.
 const reference=await readSpeedReference(service).catch(()=>null);
 const testConversations=new Set<string>(data.conversations.filter((row:any)=>row.test_harness===true).map((row:any)=>row.id));
 const speed=responsiveness({messages:data.messages,usage:data.usage,from:window.from,to:window.to,reference,testConversations});
 const payload:any={responsiveness:speed,monthUsage,platformTokens,current,previous,exchangeRate,changes:periodChanges(current.summary,previous.summary),customers,period:{from:window.from.toISOString(),to:window.to.toISOString(),days:window.days,timeZone},truncated:results.some(([,result]:any)=>result.truncated),baseline:workspace?.pre_agent_baseline||null,allowance:workspace?{monthlyTokens:workspace.monthly_token_allowance||0,creditTokens:workspace.credit_tokens||0,alertsEnabled:workspace.usage_alerts_enabled===true}:null,coverage:{tokens:'Totals include recorded provider-reported model tokens. Where available, voice costs also include separately metered speech. Historical model records without a channel appear under Unclassified usage.',engagement:'Engaged means at least two visitor messages in a conversation started in this period. Conversion counts those conversations linked to a saved lead. Visitor counts cover identifiable anonymous browser IDs still retained; they are not website traffic or verified people.',retention:'After 30 days, transcripts move to a restricted encrypted archive for at most 90 days from last activity. Normal history retains minimal session counts for trends; topic and visitor detail coverage reduces accordingly.'}};
 // v0.7 billing (spec v3.2 A1, A3): customers never receive tokens, model names or provider cost. Detent staff keep them.
 return Response.json(user.role==='admin'?payload:customerTelemetry(payload));
}catch{return Response.json({error:'Telemetry could not be loaded. Retry shortly.'},{status:500});}}
