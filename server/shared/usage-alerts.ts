import {readTelemetryRows} from './telemetry.ts';
export async function sendUsageAlerts({service,workspaces,lock,now=new Date(),send}){
 const cycle=now.toISOString().slice(0,7),from=cycle+'-01T00:00:00.000Z';let sent=0;
 for(const ws of workspaces){
  if(ws.customer_state&&ws.customer_state!=='active'||ws.usage_alerts_enabled!==true||!(ws.monthly_token_allowance>0)||!ws.owner_email||ws.owner_email.endsWith('.invalid'))continue;
  const result=await readTelemetryRows(service.entities.AgentUsage,{workspace_id:ws.id,created_date:{$gte:from,$lte:now.toISOString()},tokens_reported:true});if(result.truncated)continue;
  const used=result.rows.reduce((n,row)=>n+(Number(row.total_tokens)||0),0),percent=used/ws.monthly_token_allowance*100;
  const threshold=[100,95,80].find(value=>percent>=value);if(!threshold)continue;
  const alert=await lock('usage-alert:'+ws.id+':'+cycle,async()=>{
   const previous=await service.entities.UsageAlert.filter({workspace_id:ws.id,cycle,threshold:{$gte:threshold}},'id',1);if(previous.length)return null;
   return service.entities.UsageAlert.create({workspace_id:ws.id,cycle,threshold,status:'sending'});
  });if(!alert)continue;
  const upgrade=ws.upgrade_url?'Upgrade options: '+ws.upgrade_url:'Upgrade options: open Usage in your customer portal to request an upgrade.';
  const credits=ws.credits_url?'Detent credits: '+ws.credits_url:'Detent credits: open Usage in your customer portal to request credits. Prices and payment are confirmed by Detent.';
  try{await send({log:{workspace_id:ws.id,template:'usage_alert',category:'alert',related_id:alert.id},to:ws.owner_email,subject:(process.env.PUBLIC_ORIGIN?.includes('engage-dev')?'[Dev] ':'')+'Engage usage: '+threshold+'% allowance alert',body:`${ws.business_name}: recorded model-token usage has reached ${used.toLocaleString('en-GB')} of your ${Number(ws.monthly_token_allowance).toLocaleString('en-GB')} monthly token allowance.\n\n${upgrade}\n${credits}\n\nThis is measured model-token usage for the UTC calendar month, not a bill. Live audio tokens and unavailable usage are excluded. No payment or automatic upgrade has been made.`});await service.entities.UsageAlert.update(alert.id,{status:'sent',sent_at:now.toISOString()});sent++;}
  catch{await service.entities.UsageAlert.update(alert.id,{status:'failed',error:'Email delivery failed or is unconfirmed. Review before retrying to avoid duplicates.'});}
 }
 return sent;
}
