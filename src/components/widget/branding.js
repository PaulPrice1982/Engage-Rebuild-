// Build five (widget branding): the business's colour and logo across the visitor chat, not just the header.
// Pure functions, no imports, so the server tests can check them (tests/server/widget-branding.test.ts).
//
// Colour: the configured accent colour fills the buttons and the visitor's message bubbles, draws the focus ring and
// colours links. Text on the accent is white or navy, whichever contrasts more, and must reach WCAG AA (4.5:1). A colour
// that cannot reach 4.5:1 with either is replaced by the navy default for every use, so no text becomes hard to read.
// The focus ring needs 3:1 against the chat's background and links need 4.5:1; where the accent falls short of those
// (a pale colour) that one use stays navy while the buttons still take the accent.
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

// "H S% L%" for Tailwind's hsl(var(--primary)) variables.
export function hslChannels(hex) {
  const [r, g, b] = channels(hex).map(c => c / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let h = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = Math.round(h * 60); if (h < 0) h += 360;
  }
  const round = value => Math.round(value * 1000) / 10;
  return `${h} ${round(s)}% ${round(l)}%`;
}

// Everything the chat draws from the configured colour. `fallback` is true when the configured colour was missing,
// malformed or could not reach 4.5:1 with either text colour, and the navy default is used instead.
export function widgetTheme(configured) {
  const requested = validAccent(configured) ? String(configured).trim().toUpperCase() : '';
  let accent = requested || DEFAULT_ACCENT;
  let text = textOn(accent);
  const fallback = !requested || contrast(accent, text) < AA_TEXT;
  if (fallback) { accent = DEFAULT_ACCENT; text = WHITE; }
  const link = contrast(accent, CHAT_BACKGROUND) >= AA_TEXT ? accent : DEFAULT_ACCENT;
  const focus = contrast(accent, CHAT_BACKGROUND) >= AA_NON_TEXT ? accent : DEFAULT_ACCENT;
  return {
    accent, text, link, focus, fallback, requested,
    // CSS custom properties for the chat's root element (typed for React's style prop).
    style: /** @type {import('react').CSSProperties} */ ({
      '--primary': hslChannels(accent), '--primary-foreground': hslChannels(text), '--ring': hslChannels(focus),
      '--kb-accent': accent, '--kb-on-accent': text, '--kb-link': link, '--kb-focus': focus,
    }),
  };
}

// The logo to draw: the configured one unless it failed to load, else the default avatar.
export const logoSource = (logoUrl, broken) => (logoUrl && logoUrl !== broken ? logoUrl : DEFAULT_AVATAR);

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
