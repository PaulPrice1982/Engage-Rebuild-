// Shared validation for lead filters and reviewed callback fields. No database or provider writes.
export function leadFilters(body, stages, callbacks) {
  const query = {};
  if (stages.includes(body.stage)) query.stage = body.stage;
  if (callbacks.includes(body.callbackState)) query.callback_state = body.callbackState;
  if (typeof body.ownerHost === 'string' && body.ownerHost.trim()) query.owner_host = body.ownerHost.trim().toLowerCase().slice(0,200);
  if (typeof body.service === 'string' && body.service.trim()) query.service_label = body.service.trim().slice(0,80);
  const range = {};
  for (const [input,operator] of [['dateFrom','$gte'],['dateTo','$lt']]) {
    if (!body[input]) continue;
    const value=String(body[input]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Choose valid dates.');
    const date=new Date(value+'T00:00:00.000Z');
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10)!==value) throw new Error('Choose valid dates.');
    range[operator]=new Date(date.getTime()+(input==='dateTo'?86400000:0)).toISOString();
  }
  if (range.$gte && range.$lt && range.$gte>=range.$lt) throw new Error('The end date must be on or after the start date.');
  if (Object.keys(range).length) query.created_date=range;
  if (typeof body.search==='string' && body.search.trim()) {
    const escaped=body.search.trim().slice(0,80).replace(/[.*+?^\x24{}()|[\]\\]/g,'\\$&');
    query.$or=['name','email','company','need'].map(field=>({[field]:{$regex:escaped,$options:'i'}}));
  }
  return query;
}

export function callbackFieldErrors(config, values, extra, normalise, { phoneOptionalWithEmail = false } = {}) {
  const fields = {};
  if (!String(values.name||'').trim()) fields.name='Enter your name.';
  if (!values.email && !values.phone) fields.email='Enter an email address or callback number.';
  if (values.email && !normalise({answer_type:'email'},values.email)) fields.email='Check the email address.';
  if (values.phone && !normalise({answer_type:'phone'},values.phone)) fields.phone='Check the callback number.';
  if (values.timezone && !normalise({answer_type:'timezone'},values.timezone)) fields.timezone='Choose a valid time zone, for example Europe/London.';
  for (const question of config?.questions || []) {
    if (question.enabled===false || !question.collect_in_form || question.required_mode!=='required_booking' || question.answer_type==='confirmation' || question.key==='confirmation') continue;
    // v0.7 handover review H4 (product decision): the enquiry form passes phoneOptionalWithEmail, so an email address is
    // enough there even when the published bank marks the callback number as required for booking.
    if (phoneOptionalWithEmail && question.key==='phone' && values.email && !String(values.phone||'').trim()) continue;
    const raw = Object.prototype.hasOwnProperty.call(values,question.key) ? values[question.key] : extra?.[question.key];
    if (!normalise(question,raw)) fields[question.key]='Enter a valid answer for '+(question.label||question.key)+'.';
  }
  return fields;
}

export function approvedOwners(workspace) {
  return [...new Set([workspace.owner_email,...(workspace.admin_emails||[]),...(workspace.member_emails||[])]
    .filter(Boolean).map(value=>String(value).trim().toLowerCase()))];
}
