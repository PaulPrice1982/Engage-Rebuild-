import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {elevenLabsKeySettings} from '../../runtime/elevenlabs-key.ts';
import {handleElevenLabsKeySave} from '../../elevenlabs-key-settings.mjs';
import {elevenLabsEnabled} from '../../shared/elevenlabs.ts';
export default async function(req:Request){if(!elevenLabsEnabled())return Response.json({error:'ElevenLabs is available in Engage Dev only.'},{status:404});const user=await requestUser(createClientFromRequest(req),req);return handleElevenLabsKeySave({user,body:await req.json().catch(()=>({})),settings:elevenLabsKeySettings});}
