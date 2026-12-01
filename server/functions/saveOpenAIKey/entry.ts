import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {openAiKeySettings} from '../../runtime/openai-key.ts';
import {handleOpenAiKeySave} from '../../openai-key-settings.mjs';

export default async function(req:Request) {
  const user = await requestUser(createClientFromRequest(req),req);
  return handleOpenAiKeySave({user,body:await req.json().catch(()=>({})),settings:openAiKeySettings});
}
