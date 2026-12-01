import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {LIVE_VOICE_ORIGIN} from '../../shared/live-voice.ts';
import {bridalDemoKey} from '../../shared/speech-engine.ts';
import {findWorkspaceByKey} from '../../shared/access.ts';
import {bridalSpeechEngineStatus,configureBridalSpeechEngine} from '../../runtime/speech-engine-settings.ts';
import {elevenCatalog} from '../../shared/elevenlabs.ts';

export default async function(req:Request) {
 if (process.env.PUBLIC_ORIGIN !== LIVE_VOICE_ORIGIN) return Response.json({error:'Available in Engage Dev only.'},{status:404});
 const client = createClientFromRequest(req);
 const user = await requestUser(client,req);
 if (!user) return Response.json({error:'Sign in.'},{status:401});
 if (user.disabled || user.role !== 'admin') return Response.json({error:'Super admin access required.'},{status:403});
 const body = await req.json().catch(()=>({}));
 if (body.action === 'status') return Response.json(bridalSpeechEngineStatus());
 if (!['enable','disable'].includes(body.action)) return Response.json({error:'Unknown action.'},{status:400});
 try {
  if (body.action === 'enable') {
   if (!process.env.ELEVENLABS_API_KEY) return Response.json({error:'Save the ElevenLabs API key first.'},{status:400});
   const workspace = await findWorkspaceByKey(client,bridalDemoKey);
   if (!workspace || workspace.status !== 'active' || workspace.voice_enabled !== true) return Response.json({error:'Enable voice for the active Bridal demo workspace first.'},{status:409});
   const catalogue = await elevenCatalog();
   if (!catalogue.voices.some(voice=>voice.value === body.voiceId)) return Response.json({error:'Test the connection and choose one of the available voices.'},{status:400});
  }
  return Response.json(await configureBridalSpeechEngine(body.action === 'enable',body.voiceId));
 } catch (error) {
  const message = /^(The Dev WebSocket|ElevenLabs (?:could not|did not|returned))/.test(error.message||'')?error.message:'Could not update Bridal Speech Engine. Check the Dev service and ElevenLabs connection.';
  return Response.json({error:message},{status:502});
 }
}
