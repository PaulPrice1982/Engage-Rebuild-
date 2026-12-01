import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {authorizeWorkspace} from '../../shared/access.ts';
import {reserveVoiceUse,validateWav,openAIRequest} from '../../shared/voice.ts';
export default async function(req) {
 try {
  const client=createClientFromRequest(req),user=await requestUser(client,req);
  if(!user)return Response.json({error:'Sign in to add a voice note.'},{status:401});
  if(!(req.headers.get('content-type')||'').includes('multipart/form-data'))return Response.json({error:'Send a voice note.'},{status:400});
  const form=await req.formData(),auth=await authorizeWorkspace(client,user,String(form.get('workspaceId')||''));
  if(auth.error)return Response.json({error:auth.error},{status:auth.status});
  const file=form.get('file');
  if(!(file instanceof File)||file.size>960044)return Response.json({error:'Keep voice notes under 30 seconds.'},{status:400});
  try{validateWav(new Uint8Array(await file.arrayBuffer()));}catch(error){return Response.json({error:error.message},{status:400});}
  const key=process.env.OPENAI_API_KEY;
  if(!key)return Response.json({error:'Voice notes are awaiting configuration. Please type instead.'},{status:503});
  if(!await reserveVoiceUse(client,auth.workspace,'transcribe'))return Response.json({error:'Voice note limit reached. Please type or try later.'},{status:429});
  const body=new FormData();body.set('file',file,'note.wav');body.set('model','whisper-1');body.set('response_format','json');
  const response=await openAIRequest('transcriptions',key,body),result=await response.json(),text=String(result.text||'').trim();
  if(!text||text.length>4000)return Response.json({error:'Please record a shorter, clear voice note.'},{status:422});
  return Response.json({text});
 }catch{return Response.json({error:'The voice note could not be transcribed. Please try again or type.'},{status:502});}
}
