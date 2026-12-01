// Use the same website origin for config, conversation and preview requests.
export function widgetHostOrigin() {
  try { return new URL(document.referrer).origin; }
  catch { return window.location.origin; }
}
