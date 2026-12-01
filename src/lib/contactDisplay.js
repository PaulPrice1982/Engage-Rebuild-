// Display formatting only. Validation and booking always use the server values.
export function emailDisplay(text, emailContext = false) {
  const original = String(text || '');
  const prefix = original.match(/^(You|Assistant):\s*/)?.[0] || '';
  const digits={zero:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9'};
  const raw = original.slice(prefix.length).replace(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine)(?:\s+(?:zero|one|two|three|four|five|six|seven|eight|nine))+\b/gi,run=>run.toLowerCase().split(/\s+/).map(word=>digits[word]).join(''));
  if (emailContext) {
    const address = raw.toLowerCase()
      .replace(/^(?:(?:my )?e[ -]?mail(?: address)? (?:is |should be )?|it is |it's |its )/i, '')
      .replace(/\bdouble\s+([a-z])\b/gi, '$1$1').replace(/\btriple\s+([a-z])\b/gi, '$1$1$1')
      .replace(/\bat\b/g, '@').replace(/\bdot\b/g, '.')
      .replace(/\bunderscore\b/g, '_').replace(/\b(?:dash|hyphen)\b/g, '-').replace(/\bplus\b/g, '+')
      .replace(/[\s,]/g, '').replace(/[.;]+$/, '');
    if (/^[a-z0-9._+\-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(address)) return prefix + address;
  }
  // Embedded addresses are converted only when both a spoken @ and a dotted
  // domain are present; ordinary phrases such as "at the office" stay intact.
  return original.replace(/\b([a-z0-9._+\-]+(?:\s+(?:dot|dash|hyphen|underscore|plus)\s+[a-z0-9]+)*)\s+at\s+([a-z0-9-]+(?:\s+dot\s+[a-z0-9-]+)+)\b/gi,
    (_, local, domain) => local.replace(/\s+dot\s+/gi, '.').replace(/\s+(?:dash|hyphen)\s+/gi, '-').replace(/\s+underscore\s+/gi, '_').replace(/\s+plus\s+/gi, '+') + '@' + domain.replace(/\s+dot\s+/gi, '.'));
}

export function emailCaption(caption, form) {
  if (/^Assistant:/.test(caption) && form?.question && /email address:/i.test(form.question)) return 'Assistant: ' + emailDisplay(form.question);
  const enteringEmail = /^You:/.test(caption) && /(?:your|correct|repeat|spell).*email address/i.test(form?.question || '') && !/\b(?:name|phone|telephone|mobile)\b/i.test(form?.question || '');
  return emailDisplay(caption, enteringEmail);
}
