import {requestUser} from '../../shared/pilot.ts';
import {createClientFromRequest} from '../../runtime/client.ts';
import {validateAI,tenantAI} from '../../shared/ai.ts';
import {auditStaff,changedFields} from '../../shared/staff-governance.ts';
import {syncedVoices,LIVE_VOICES,REALTIME_VOICES} from '../../shared/tenant-preferences.mjs';
import {liveEngineEnabled} from '../../shared/live-switch.ts';
export default async function(req){
 try{
 const base44=createClientFromRequest(req),user=await requestUser(base44,req);
 if(!user)return Response.json({error:'Sign in.'},{status:401});
 if(user.role!=='admin')return Response.json({error:'Only super admins can change AI and voice settings.'},{status:403});
 const body=await req.json(),workspace=await base44.asServiceRole.entities.Workspace.get(String(body.workspaceId||'')).catch(()=>null);
 if(!workspace)return Response.json({error:'Workspace not found.'},{status:404});
 let changes;try{changes=validateAI({...tenantAI(workspace),...body.settings});}catch(error){return Response.json({error:error.message},{status:400});}
 if(changes.answer_provider==='openai'&&!process.env.OPENAI_API_KEY)return Response.json({error:'Add OPENAI_API_KEY to the API service environment before activating OpenAI answers.'},{status:400});
 if(changes.answer_provider==='anthropic'&&!process.env.ANTHROPIC_API_KEY)return Response.json({error:'Add an API key in Anthropic integration before activating Claude answers.'},{status:400});
 // Every live call speaks realtime_voice_name, so a changed assistant voice is carried to the live and natural voices too.
 const writes={...changes};
 // The voice moves only when the person changed it: the screen says so with voiceChanged, and an older client that sends
 // a different voice_name counts too. Saving any other setting never touches the voice of live calls.
 // liveVoice sets the voice of live calls on its own (the deployed-site check uses it to put both voices back exactly).
 const liveVoice=typeof body.liveVoice==='string'?body.liveVoice:null;
 if(liveVoice!==null&&!(liveEngineEnabled()?LIVE_VOICES:REALTIME_VOICES).includes(liveVoice))return Response.json({error:'That voice cannot be used for live calls. Choose another.'},{status:400});
 const voiceChanged=liveVoice===null&&typeof body.settings?.voice_name==='string'&&(body.voiceChanged===true||body.settings.voice_name!==workspace.voice_name);
 if(voiceChanged&&liveEngineEnabled()&&!REALTIME_VOICES.includes(changes.voice_name))return Response.json({error:'That voice cannot be used for live calls. Choose another.'},{status:400});
 if(voiceChanged){const synced=syncedVoices(changes.voice_name,[changes.voice_name]);delete synced.voice_name;Object.assign(writes,synced);}
 if(liveVoice!==null){const synced=syncedVoices(liveVoice,[]);Object.assign(writes,synced);}
 await base44.asServiceRole.entities.Workspace.update(workspace.id,writes);
 const diff=changedFields({...tenantAI(workspace),live_voice_model:workspace.live_voice_model,live_voice_name:workspace.live_voice_name,realtime_voice_name:workspace.realtime_voice_name},writes,Object.keys(writes));
 if(diff.changed.length)await auditStaff(base44.asServiceRole,user,{workspaceId:workspace.id,action:'customer.ai_settings_saved',before:diff.before,after:diff.after});
 return Response.json({workspace:{...workspace,...writes}});
 }catch{return Response.json({error:'AI settings could not be saved.'},{status:500});}
}
