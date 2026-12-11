// Build five (widget branding): the business's colour and logo across the visitor chat, not just the header.
// Pure functions, no imports, so the server tests can check them (tests/server/widget-branding.test.ts).
//
// Colour: the configured accent colour fills the buttons and the visitor's message bubbles, draws the focus ring and
// colours links. Text on the accent is white or navy, whichever contrasts more, and must reach WCAG AA (4.5:1). A colour
// that cannot reach 4.5:1 with either (a mid grey, a mid pink) is darkened in small steps, keeping its hue and
// saturation, until white text on it reaches 4.5:1. Links need 4.5:1 and the focus ring 3:1 against the chat's
// background; a colour too pale for those (a yellow) is darkened the same way for that use only, while the buttons keep
// the colour itself with navy text. The navy default is used only when no valid #rrggbb colour is saved.
export const DEFAULT_ACCENT = '#0E1B2A';
export const DEFAULT_AVATAR = '/brand/assistant-avatar-default.svg';
export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;
// The chat's background (--background: 220 23% 98% in src/index.css) as RGB, for the link and focus ring checks.
const CHAT_BACKGROUND = '#F9FAFB';
const WHITE = '#FFFFFF';
const HEX = /^#[0-9a-f]{6}$/i;

// Branding refresh: how often an open, visible chat looks for a newly saved colour or logo. One cached GET of the
// public widget configuration, never on the reply path. See WidgetChat.jsx (useBrandingRefresh).
export const BRANDING_CHECK_MS = 60_000;

export const validAccent = value => HEX.test(String(value || '').trim());

function channels(hex) {
  const value = String(hex).trim().slice(1);
  return [0, 2, 4].map(at => parseInt(value.slice(at, at + 2), 16));
}

// WCAG 2.x relative luminance of a #rrggbb colour.
export function luminance(hex) {
  const [r, g, b] = channels(hex).map(c => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

// The text colour to put on `accent`: white or navy, whichever contrasts more.
export function textOn(accent) {
  return contrast(accent, WHITE) >= contrast(accent, DEFAULT_ACCENT) ? WHITE : DEFAULT_ACCENT;
}

// Hue (degrees), saturation and lightness (0 to 1) of a #rrggbb colour.
export function toHsl(hex) {
  const [r, g, b] = channels(hex).map(c => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s, l };
}

export function fromHsl({ h, s, l }) {
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map(v => Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

// "H S% L%" for Tailwind's hsl(var(--primary)) variables, precise enough that the browser draws exactly the #rrggbb
// whose contrast was checked (a darkened colour sits just over 4.5:1, so a rounding step could take it under).
export function hslChannels(hex) {
  const { h, s, l } = toHsl(hex);
  const round = value => Math.round(value * 1000) / 1000;
  return `${round(h % 360)} ${round(s * 100)}% ${round(l * 100)}%`;
}

// The colour itself if `passes` already holds, else the same hue and saturation made darker one lightness point at a
// time until it does. Darker always contrasts more with white and the near-white background, so this ends by black.
export function darkenUntil(hex, passes) {
  if (passes(hex)) return hex;
  const hsl = toHsl(hex);
  for (let l = Math.round(hsl.l * 100) - 1; l >= 0; l--) {
    const candidate = fromHsl({ ...hsl, l: l / 100 });
    if (passes(candidate)) return candidate;
  }
  return '#000000';
}

// The one colour rule, shared by the chat and the chat button on the business's website. It is written in plain ES5
// with no outside references because buildSnippet.js embeds its source text in the installation code (as it does the
// proactive runtime): tests/server/widget-branding.test.ts runs the copy taken from the generated code and checks it
// gives the same answer as the chat for every colour in a sweep.
//  accent/text: the fill and its text, at least 4.5:1 (a mid colour darkened until white text reaches it);
//  link (4.5:1) and focus (3:1) against the chat background; edge: a 1px boundary for a fill under 3:1 against the
//  chat background (WCAG 1.4.11), else ''; pageEdge: the same against a white page, for the chat button.
export function brandColours(value) {
  var NAVY = '#0E1B2A', WHITE = '#FFFFFF', CHAT = '#F9FAFB', PAGE = '#FFFFFF';
  function channels(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.slice(i, i + 2), 16); }); }
  function luminance(hex) { var c = channels(hex).map(function (v) { v = v / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  function contrast(a, b) { var x = luminance(a), y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  function hsl(hex) {
    var c = channels(hex).map(function (v) { return v / 255; }), max = Math.max(c[0], c[1], c[2]), min = Math.min(c[0], c[1], c[2]), l = (max + min) / 2, d = max - min, h = 0, s = 0;
    if (d) { s = d / (1 - Math.abs(2 * l - 1)); h = max === c[0] ? ((c[1] - c[2]) / d) % 6 : max === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4; h = h * 60; if (h < 0) h += 360; }
    return [h, s, l];
  }
  function toHex(h, s, l) {
    var k = (1 - Math.abs(2 * l - 1)) * s, x = k * (1 - Math.abs(((h / 60) % 2) - 1)), m = l - k / 2;
    var rgb = h < 60 ? [k, x, 0] : h < 120 ? [x, k, 0] : h < 180 ? [0, k, x] : h < 240 ? [0, x, k] : h < 300 ? [x, 0, k] : [k, 0, x];
    return '#' + rgb.map(function (v) { var n = Math.round(Math.min(1, Math.max(0, v + m)) * 255).toString(16); return n.length < 2 ? '0' + n : n; }).join('').toUpperCase();
  }
  function darken(hex, ok) {
    if (ok(hex)) return hex;
    var p = hsl(hex);
    for (var l = Math.round(p[2] * 100) - 1; l >= 0; l--) { var next = toHex(p[0], p[1], l / 100); if (ok(next)) return next; }
    return '#000000';
  }
  var requested = /^#[0-9a-f]{6}$/i.test(String(value || '').trim()) ? String(value).trim().toUpperCase() : '';
  var accent = requested || NAVY, text = contrast(accent, WHITE) >= contrast(accent, NAVY) ? WHITE : NAVY, adjusted = contrast(accent, text) < 4.5;
  if (adjusted) { accent = darken(accent, function (c) { return contrast(c, WHITE) >= 4.5; }); text = WHITE; }
  var focus = darken(accent, function (c) { return contrast(c, CHAT) >= 3; });
  return {
    requested: requested, fallback: !requested, adjusted: adjusted, accent: accent, text: text, focus: focus,
    link: darken(accent, function (c) { return contrast(c, CHAT) >= 4.5; }),
    edge: contrast(accent, CHAT) < 3 ? focus : '',
    pageEdge: contrast(accent, PAGE) < 3 ? darken(accent, function (c) { return contrast(c, PAGE) >= 3; }) : '',
  };
}

// Everything the chat draws from the configured colour (brandColours plus the CSS variables). `fallback` is true only
// when no valid colour is saved (navy is used); `adjusted` when the fill is a darker shade for readable text; `edge`
// when the fill is too pale to stand out on the chat background and buttons and the visitor's bubble get a 1px line.
export function widgetTheme(configured) {
  const colours = brandColours(configured);
  const { accent, text, link, focus, edge } = colours;
  return {
    ...colours,
    // CSS custom properties for the chat's root element (typed for React's style prop).
    style: /** @type {import('react').CSSProperties} */ ({
      '--primary': hslChannels(accent), '--primary-foreground': hslChannels(text), '--ring': hslChannels(focus),
      '--kb-accent': accent, '--kb-on-accent': text, '--kb-link': link, '--kb-focus': focus, ...(edge ? { '--kb-edge': edge } : {}),
    }),
  };
}

// Only an https address, a path on Engage itself or an address on the chat's own origin is drawn (the server sends
// nothing else; this is a second guard so a stored value can never become a script or data address in the chat).
export function safeLogoUrl(value, origin = '') {
  const url = String(value || '').trim();
  if (/^https:\/\//i.test(url) || /^\/(?!\/)/.test(url)) return url;
  try { return origin && new URL(url).origin === origin ? url : ''; } catch { return ''; }
}

// The logo to draw: the configured one (if safe) unless it failed to load, else the default avatar.
export const logoSource = (logoUrl, broken, origin = '') => { const safe = safeLogoUrl(logoUrl, origin); return safe && safe !== broken ? safe : DEFAULT_AVATAR; };

// Messages that carry the business logo: the assistant's own replies and notices. A live team member's message (it has
// an author and arrives through the live handover) keeps its own treatment, with the person's name and no logo.
export const showsLogo = message => message?.role === 'agent' && !message.author && !message.liveId;

// Applies a /api/widget-config answer to the branding the chat is showing. That answer reports the colour only when it
// is a valid #rrggbb and the logo only when it is an https address, so:
//  - a reported colour or logo replaces the one shown;
//  - no colour reported means none is saved (or it is invalid): the navy default;
//  - no logo reported removes the logo only when the one shown is an https address (it would have been reported had it
//    still been saved). A logo on a plain http address (a local copy) cannot be judged and is kept.
// Anything but status "on" (off, unknown, an error) changes nothing. Returns `current` itself when nothing changed.
export function mergeBranding(current, answer) {
  if (!answer || answer.status !== 'on') return current;
  const accentColour = validAccent(answer.accentColour) ? answer.accentColour : DEFAULT_ACCENT;
  const shownLogo = String(current?.logoUrl || '');
  const logoUrl = typeof answer.logoUrl === 'string' && /^https:\/\//i.test(answer.logoUrl) ? answer.logoUrl : /^https:\/\//i.test(shownLogo) ? '' : shownLogo;
  const sameColour = String(current?.accentColour || DEFAULT_ACCENT).toUpperCase() === accentColour.toUpperCase();
  if (sameColour && shownLogo === logoUrl) return current;
  return { accentColour, logoUrl };
}
