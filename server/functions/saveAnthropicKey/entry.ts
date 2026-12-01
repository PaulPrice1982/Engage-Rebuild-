import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {anthropicKeySettings} from '../../runtime/anthropic-key.ts';
import {handleAnthropicKeySave} from '../../anthropic-key-settings.mjs';

export default async function(req:Request) {
  const user = await requestUser(createClientFromRequest(req),req);
  return handleAnthropicKeySave({user,body:await req.json().catch(()=>({})),settings:anthropicKeySettings});
}
