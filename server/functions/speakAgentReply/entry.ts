import {createClientFromRequest} from '../../runtime/client.ts';
import {voiceAccess,reserveVoiceUse,validVoiceSession} from '../../shared/voice.ts';
import {validateElevenVoice} from '../../shared/elevenlabs.ts';
import {renderAgentSpeech} from '../../shared/agent-speech.ts';
import {withUsageContext} from '../../shared/usage.ts';
import {spokenNextStep} from '../../shared/next-step-messages.ts';
export default async function(req) {
 try {
  const base44=createClientFromRequest(req),body=await req.json().catch(()=>({}));
  const auth=await voiceAccess(base44,req,body);
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  if(!await validVoiceSession(base44,auth.workspace,body.conversationId,body.sessionToken))return Response.json({error:'Start a new conversation to continue with voice.'},{status:403});
  const message=await base44.asServiceRole.entities.Message.get(String(body.messageId||'')).catch(()=>null);
  if(!message||message.workspace_id!==auth.workspace.id||message.conversation_id!==body.conversationId||message.role!=='agent')return Response.json({error:'That assistant reply is unavailable.'},{status:404});
  // Build six: a next-step message is spoken as its short spoken version (never a web address); the full text and links
  // stay on screen.
  // The stored line goes through the same rule again, so no address (web, domain or email) is ever read out.
  const input=message.next_step?spokenNextStep({message:String(message.content||''),spoken:String(message.spoken_text||'')}):String(message.content||'');
  if(!input||input.length>2500)return Response.json({error:'This reply is available as text only.'},{status:400});
  if(!await reserveVoiceUse(base44,auth.workspace,'speak'))return Response.json({error:'Voice usage limit reached. The answer is available as text.'},{status:429});
  await validateElevenVoice(auth.workspace);
  // v0.7 billing: the speech usage record carries this conversation and reply.
  return Response.json(await withUsageContext({conversationId:message.conversation_id,messageId:message.id},()=>renderAgentSpeech(base44.asServiceRole,auth.workspace,input,auth.apiKey)));
 } catch(error){return Response.json({error:error.name==='TimeoutError'?'Speech took too long. Your text answer is still available.':error.message||'The spoken reply is unavailable.'},{status:502});}
}
