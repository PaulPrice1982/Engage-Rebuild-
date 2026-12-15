// Build six (chat colours): the customer's banner, background and text colours for the visitor chat, on top of the
// accent colour and logo of build five. Shared by the chat (src/components/widget/branding.js), the settings screen
// (src/components/agent/ChatColours.jsx) and the API (updateAgentSettings, getWidgetConfig, /api/widget-config), so it
// has no imports. Pure functions; tests/server/widget-branding.test.ts checks them.
//
// The rule: every piece of text a visitor reads reaches WCAG AA (4.5:1) on what it sits on.
//  - Text colour against the background colour and against the assistant's message bubble.
//  - Banner text (the header's name, business name and icons) against the banner colour: white or navy, whichever
//    contrasts more, darkening the banner in small steps (same hue and saturation) when neither reaches 4.5:1, exactly
//    as the accent is treated; a banner text colour set by the customer is used when it reaches 4.5:1 on the banner.
//  - Links (4.5:1) and the focus ring (3:1) are recomputed against a customer background.
// Nothing set means today's chat: chatColours() then reports `custom: false` and the chat adds no style at all.

export const DEFAULT_ACCENT = '#0E1B2A';
export const DEFAULT_TEXT = '#0E1B2A';
// The chat's own background, assistant bubble and secondary text (src/index.css :root --background, --muted,
// --muted-foreground) as #rrggbb.
export const CHAT_BACKGROUND = '#F9FAFB';
export const CHAT_SURFACE = '#EFF2F6';
export const CHAT_MUTED_TEXT = '#5D7289';
export const AA_TEXT = 4.5;
export const AA_NON_TEXT = 3;
const WHITE = '#FFFFFF', BLACK = '#000000';
const HEX = /^#[0-9a-f]{6}$/i;

// The four colours a customer may set, as stored on the workspace and as sent in the public widget configuration.
export const COLOUR_FIELDS = Object.freeze([
  { field: 'banner_colour', key: 'bannerColour', label: 'Banner colour' },
  { field: 'banner_text_colour', key: 'bannerTextColour', label: 'Banner text colour' },
  { field: 'background_colour', key: 'backgroundColour', label: 'Background colour' },
  { field: 'text_colour', key: 'textColour', label: 'Text colour' },
]);

export const validColour = value => HEX.test(String(value || '').trim());
export const cleanColour = value => validColour(value) ? String(value).trim().toUpperCase() : '';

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

// White or navy, whichever contrasts more with `fill`.
export function textOn(fill) {
  return contrast(fill, WHITE) >= contrast(fill, DEFAULT_ACCENT) ? WHITE : DEFAULT_ACCENT;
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

// "H S% L%" for Tailwind's hsl(var(--x)) variables, precise enough that the browser draws exactly the checked #rrggbb.
export function hslChannels(hex) {
  const { h, s, l } = toHsl(hex);
  const round = value => Math.round(value * 1000) / 1000;
  return `${round(h % 360)} ${round(s * 100)}% ${round(l * 100)}%`;
}

// The colour itself if `passes` already holds, else the same hue and saturation one lightness point darker at a time.
export function darkenUntil(hex, passes) {
  if (passes(hex)) return hex;
  const hsl = toHsl(hex);
  for (let l = Math.round(hsl.l * 100) - 1; l >= 0; l--) {
    const candidate = fromHsl({ ...hsl, l: l / 100 });
    if (passes(candidate)) return candidate;
  }
  return BLACK;
}

// The nearest passing shade: the colour itself if `passes` holds, else the same hue and saturation moved one lightness
// point at a time, darker first then lighter, until one passes. This is the settings screen's "Use suggested colour"
// and the chat's fallback for a saved combination that fails (old data). Black or white if no shade of the hue passes.
export function nearestPassing(hex, passes) {
  const start = cleanColour(hex) || DEFAULT_TEXT;
  if (passes(start)) return start;
  const hsl = toHsl(start), from = Math.round(hsl.l * 100);
  for (let step = 1; step <= 100; step++) {
    for (const l of [from - step, from + step]) {
      if (l < 0 || l > 100) continue;
      const candidate = fromHsl({ ...hsl, l: l / 100 });
      if (passes(candidate)) return candidate;
    }
  }
  return passes(BLACK) ? BLACK : WHITE;
}

// `a` moved towards `b` by `amount` (0 to 1), channel by channel.
export function mix(a, b, amount) {
  const x = channels(a), y = channels(b);
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * amount).toString(16).padStart(2, '0')).join('').toUpperCase();
}

// The colours the customer has saved, cleaned: only valid #rrggbb values, as the public widget configuration sends them
// (keys bannerColour, bannerTextColour, backgroundColour, textColour; a colour that is not set is left out).
export function savedColours(workspace) {
  const out = {};
  for (const { field, key } of COLOUR_FIELDS) { const value = cleanColour(workspace?.[field]); if (value) out[key] = value; }
  return out;
}

// Banner: the fill and its text. A banner text colour reaching 4.5:1 is kept; otherwise white or navy, whichever
// contrasts more, and a fill that reaches 4.5:1 with neither is darkened until white does (the accent's rule).
export function bannerColours(banner, bannerText = '') {
  const requested = cleanColour(banner);
  if (!requested) return null;
  const chosen = cleanColour(bannerText);
  if (chosen && contrast(requested, chosen) >= AA_TEXT) return { requested, fill: requested, text: chosen, adjusted: false, textFallback: false };
  let fill = requested, text = textOn(requested), adjusted = false;
  if (contrast(fill, text) < AA_TEXT) { fill = darkenUntil(fill, c => contrast(c, WHITE) >= AA_TEXT); text = WHITE; adjusted = true; }
  return { requested, fill, text, adjusted, textFallback: !!chosen };
}

// Everything the chat draws from the banner, background and text colours. `colours` takes either the workspace field
// names (banner_colour...) or the configuration keys (bannerColour...).
//  background: the conversation area; surface: the assistant's bubble, moved away from the text colour so the text
//  contrasts at least as much on it as on the background (today's #EFF2F6 while the background is not set);
//  text: the customer's text colour when it reaches 4.5:1 on both, else the nearest passing shade (or today's navy,
//  white or black when none is set); mutedText: the secondary lines (business name, footer, sources), 4.5:1 on both;
//  border: a quiet line for the bubbles and question box on a customer background; error: the error line's red,
//  readable on the background.
export function chatColours(colours = {}) {
  const pick = (field, key) => colours?.[key] ?? colours?.[field];
  const background = cleanColour(pick('background_colour', 'backgroundColour'));
  const requestedText = cleanColour(pick('text_colour', 'textColour'));
  const banner = bannerColours(pick('banner_colour', 'bannerColour'), pick('banner_text_colour', 'bannerTextColour'));
  const bg = background || CHAT_BACKGROUND;
  const onBackground = c => contrast(c, bg) >= AA_TEXT;
  // The text direction is set first (against the background alone), then the bubble moves away from it.
  const provisional = requestedText && onBackground(requestedText) ? requestedText : [DEFAULT_TEXT, WHITE, BLACK].find(onBackground) || nearestPassing(DEFAULT_TEXT, onBackground);
  const surface = background ? mix(bg, luminance(provisional) < luminance(bg) ? WHITE : BLACK, luminance(provisional) < luminance(bg) ? 0.55 : 0.08) : CHAT_SURFACE;
  const readable = c => contrast(c, bg) >= AA_TEXT && contrast(c, surface) >= AA_TEXT;
  const text = requestedText ? nearestPassing(requestedText, readable) : [DEFAULT_TEXT, WHITE, BLACK].find(readable) || nearestPassing(DEFAULT_TEXT, readable);
  const custom = !!(background || requestedText);
  const mutedText = custom ? nearestPassing(mix(text, bg, 0.3), readable) : CHAT_MUTED_TEXT;
  return {
    custom, background: bg, surface, text, mutedText,
    requestedBackground: background, requestedText,
    textAdjusted: !!requestedText && text !== requestedText,
    border: background ? mix(bg, text, 0.18) : '',
    error: background ? nearestPassing('#E11D48', onBackground) : '',
    banner,
  };
}

// The settings screen's and the API's check of a combination about to be saved. Returns '' when it passes, else the
// message shown, with the nearest passing colour to offer.
export function colourProblems(colours = {}) {
  const pick = (field, key) => cleanColour(colours?.[key] ?? colours?.[field]);
  const theme = chatColours(colours), problems = [];
  if (theme.requestedText && theme.textAdjusted) {
    const ratio = Math.min(contrast(theme.requestedText, theme.background), contrast(theme.requestedText, theme.surface));
    problems.push({ field: 'text_colour', ratio, suggestion: theme.text, message: `Text colour on the background is ${ratio.toFixed(2)}:1. Visitor text needs at least 4.5:1 (WCAG AA).` });
  }
  const bannerText = pick('banner_text_colour', 'bannerTextColour'), banner = pick('banner_colour', 'bannerColour');
  if (bannerText && banner && contrast(banner, bannerText) < AA_TEXT) {
    const ratio = contrast(banner, bannerText);
    problems.push({ field: 'banner_text_colour', ratio, suggestion: nearestPassing(bannerText, c => contrast(c, banner) >= AA_TEXT), message: `Banner text on the banner colour is ${ratio.toFixed(2)}:1. It needs at least 4.5:1 (WCAG AA).` });
  }
  return problems;
}
