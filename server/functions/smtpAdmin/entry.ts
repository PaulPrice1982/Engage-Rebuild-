import {createClientFromRequest} from '../../runtime/client.ts';
import {requestUser} from '../../shared/pilot.ts';
import {smtpSettings} from '../../runtime/smtp.ts';
import {handleSmtpAdmin} from '../../smtp-admin.mjs';

export default async function smtpAdmin(req:Request) {
  const user = await requestUser(createClientFromRequest(req),req);
  return handleSmtpAdmin({application:'engage',user,body:await req.json(),settings:smtpSettings});
}
