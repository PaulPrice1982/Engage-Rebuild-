import { smtpAdministratorAllowed } from './smtp-settings.mjs';

export async function handleSmtpAdmin({ application, user, body, settings }) {
  if (!user) return Response.json({ error: 'Sign in to continue.' }, { status: 401 });
  if (!smtpAdministratorAllowed(application, user)) return Response.json({ error: 'Platform administrator access required.' }, { status: 403 });
  try {
    if (body.op === 'get') return Response.json({ settings: await settings.publicSettings() });
    if (body.op === 'save') return Response.json({ settings: await settings.save(body.settings || {}, user.id) });
    if (body.op === 'test') return Response.json(await settings.sendTest(body.to));
    return Response.json({ error: 'Unknown email settings action.' }, { status: 400 });
  } catch (error) {
    return Response.json({ error: error.status ? error.message : 'Email settings could not be updated. Contact your server administrator.' }, { status: error.status || 503 });
  }
}
