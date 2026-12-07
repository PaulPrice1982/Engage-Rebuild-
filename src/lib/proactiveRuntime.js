// v0.7 Proactive messages: the part that runs on the business's own website, inside the embed script.
//
// This one function is copied into the embed snippet as text (buildSnippet.js uses Function.prototype.toString), so it
// must stay completely self-contained: no imports, no references to anything outside its own body, every browser
// feature read from the `win` and `doc` it is given and every access guarded. The same function is imported by the
// tests, so what is tested is exactly what runs on a visitor's page.
//
// What it does:
//  - Evaluates each message's conditions (AND/OR) in the visitor's browser from the small configuration the chat frame
//    already receives with the widget configuration. No extra request is made per page view.
//  - Page performance: passive listeners, scroll measured at most once per animation frame (reads only, no writes),
//    a one-second timer for time-based conditions, and every listener removed once a message has been shown.
//  - Shows at most one message per page view, in priority order, with frequency caps (once per visitor, once per
//    session, cool-down days), never after the visitor closed the chat this session or dismissed that message, never
//    while the chat is open, never with Do Not Track or Global Privacy Control, never when the page sets
//    window.detentEngageConsent = false, and never until the chat frame has confirmed for this page view that the
//    assistant is switched on (kill-switch guard).
//  - A voice invitation only opens the chat; the microphone is never started automatically.
export function detentProactiveRuntime(win, doc, opts) {
 'use strict';
 opts = opts || {};
 var KEY = String(opts.key || ''), LOCAL_KEY = 'detent_pa_' + KEY, SESSION_KEY = 'detent_ps_' + KEY, CONFIG_KEY = 'detent_pc_' + KEY;
 var CACHE_DAYS = 7, DAY = 86400000;
 var now = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
 var random = typeof opts.random === 'function' ? opts.random : function () { return Math.random(); };
 var nav = (win && win.navigator) || {};

 // ---------------------------------------------------------------- storage (every access guarded)
 function storage(kind) { try { return win[kind] || null; } catch (e) { return null; } }
 function read(kind, key) { try { var s = storage(kind), v = s && s.getItem(key); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
 function write(kind, key, value) { try { var s = storage(kind); if (s) s.setItem(key, JSON.stringify(value)); } catch (e) { /* storage blocked */ } }
 function remove(kind, key) { try { var s = storage(kind); if (s) s.removeItem(key); } catch (e) { /* storage blocked */ } }

 function privacyBlocked() {
  var dnt = String(nav.doNotTrack || (win && win.doNotTrack) || nav.msDoNotTrack || '');
  return dnt === '1' || dnt === 'yes' || nav.globalPrivacyControl === true || (win && win.detentEngageConsent === false);
 }
 // A paused or switched-off assistant: the chat frame sends no configuration (or on: false) and nothing is shown.
 function assistantSwitchedOff(config) { return !config || config.on === false || !config.m || !config.m.length; }

 // ---------------------------------------------------------------- matching helpers
 function norm(value) { return String(value == null ? '' : value).toLowerCase().trim(); }
 function trimSlash(value) { return value.length > 1 ? value.replace(/\/+$/, '') : value; }
 // Wildcard match ("*" means anything) without regular expressions: linear time, so a pattern can never stall a page.
 function glob(pattern, text) {
  var p = 0, s = 0, star = -1, mark = 0;
  while (s < text.length) {
   if (p < pattern.length && pattern.charAt(p) === text.charAt(s)) { p++; s++; }
   else if (p < pattern.length && pattern.charAt(p) === '*') { star = p++; mark = s; }
   else if (star >= 0) { p = star + 1; s = ++mark; }
   else return false;
  }
  while (p < pattern.length && pattern.charAt(p) === '*') p++;
  return p === pattern.length;
 }
 function matchText(op, actual, expected) {
  var a = norm(actual), e = norm(expected);
  if (op === 'present') return a !== '';
  if (op === 'equals') return trimSlash(a) === trimSlash(e);
  if (op === 'contains') return e !== '' && a.indexOf(e) >= 0;
  if (op === 'starts_with') return e !== '' && a.indexOf(e) === 0;
  if (op === 'pattern') return e !== '' && glob(e.slice(0, 200), a.slice(0, 4000));
  return false;
 }
 function compare(op, actual, expected) {
  var a = Number(actual) || 0, e = Number(expected) || 0;
  return op === 'lte' ? a <= e : op === 'eq' ? a === e : a >= e;
 }
 function device() {
  var ua = String(nav.userAgent || ''), touch = Number(nav.maxTouchPoints) || 0;
  if (/iPad|Tablet|PlayBook|Silk|Kindle/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) || (/Macintosh/i.test(ua) && touch > 1)) return 'tablet';
  if (/Mobi|iPhone|iPod|Android|BlackBerry|IEMobile|Opera Mini/i.test(ua)) return 'mobile';
  return 'desktop';
 }
 // Opening hours in the business's time zone: h = {z: zone, w: [[weekday 0-6, start minute, end minute], ...]}.
 function hoursOpen(hours, date) {
  if (!hours || !hours.w) return null;
  try {
   var parts = new Intl.DateTimeFormat('en-GB', { timeZone: hours.z || 'Europe/London', hour12: false, weekday: 'short', hour: '2-digit', minute: '2-digit' }).formatToParts(date);
   var got = {};
   for (var i = 0; i < parts.length; i++) got[parts[i].type] = parts[i].value;
   var day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(got.weekday), minute = (Number(got.hour) % 24) * 60 + Number(got.minute);
   for (var j = 0; j < hours.w.length; j++) { var w = hours.w[j]; if (w[0] === day && minute >= w[1] && minute < w[2]) return true; }
   return false;
  } catch (e) { return null; }
 }
 // One condition: [type, operator, value]. Unknown types never match, so an older script never shows by mistake.
 function rule(r, c) {
  var type = r[0], op = r[1], v = r.length > 2 ? r[2] : '';
  switch (type) {
   case 'url': return matchText(op, String(v).charAt(0) === '/' && op !== 'contains' ? c.path : c.url, v);
   case 'title': return matchText(op, c.title, v);
   case 'referrer': return matchText(op, c.referrer, v);
   case 'time_on_page': return c.time >= Number(v);
   case 'scroll': return c.scroll >= Number(v);
   case 'exit_intent': return !!c.exit;
   case 'idle': return c.idle >= Number(v);
   case 'visitor': return v === 'returning' ? !!c.returning : !c.returning;
   case 'visits': return compare(op, c.visits, v);
   case 'pages': return compare(op, c.pages, v);
   case 'utm_source': case 'utm_medium': case 'utm_campaign': case 'utm_content': return matchText(op, (c.utm || {})[type], v);
   case 'ad_click': var k = c.clicks || {}; return v === 'any' ? !!(k.gclid || k.fbclid || k.li_fat_id) : !!k[v];
   case 'device': return c.device === v;
   // Basket abandonment: the basket has items (from the engage:basket event) and the visitor shows exit intent or idles.
   case 'basket': return (Number(c.basket) || 0) > 0 && (!!c.exit || c.idle >= (Number(v) || 30));
   case 'hours': return c.open === null || c.open === undefined ? false : v === 'inside' ? c.open : !c.open;
  }
  return false;
 }
 function matches(cond, c) {
  var rules = (cond && cond.r) || [];
  if (!rules.length) return false;
  var check = function (item) { return rule(item, c); };
  return cond.a === 'any' ? rules.some(check) : rules.every(check);
 }
 // Personalisation: {{page_title}}, {{business_name}}, {{first_name}} or {{first_name|fallback}}.
 function render(text, c) {
  var out = String(text || '').replace(/\{\{\s*(page_title|business_name|first_name)\s*(?:\|([^}]*))?\}\}/g, function (_m, name, fallback) {
   var value = name === 'page_title' ? String(c.title || '').trim().slice(0, 80) : name === 'business_name' ? String(c.business || '') : String(c.firstName || '');
   return value || String(fallback || '').trim();
  });
  return out.replace(/\s+([,.!?])/g, '$1').replace(/,(\s*[,.!?])/g, '$1').replace(/\s{2,}/g, ' ').trim();
 }
 function params(search) {
  var out = {}, text = String(search || '').replace(/^\?/, '');
  if (!text) return out;
  var pairs = text.split('&');
  for (var i = 0; i < pairs.length && i < 100; i++) {
   var at = pairs[i].indexOf('='), key = at < 0 ? pairs[i] : pairs[i].slice(0, at), value = at < 0 ? '' : pairs[i].slice(at + 1);
   try { key = decodeURIComponent(key.replace(/\+/g, ' ')); value = decodeURIComponent(value.replace(/\+/g, ' ')); } catch (e) { continue; }
   out[key.toLowerCase()] = value.slice(0, 200);
  }
  return out;
 }

 // ---------------------------------------------------------------- state
 var config = null, confirmed = false, ready = false, started = false, shown = false, widgetOpen = false, firstName = '';
 var closedEarly = false, queue = [], bubble = null, current = null, timer = 0, frame = 0, listeners = [], pendingBasket = null;
 var local = null, session = null, dev = device();
 var pageStart = now(), lastActive = pageStart, maxScroll = 0, exit = false, lastY = 0, lastYAt = 0, peakY = 0, docHeight = 0, docHeightAt = 0;
 function save() { if (local) write('localStorage', LOCAL_KEY, local); if (session) write('sessionStorage', SESSION_KEY, session); }
 function listen(target, name, fn, options) {
  try { if (target && target.addEventListener) { target.addEventListener(name, fn, options); listeners.push([target, name, fn, options]); } } catch (e) { /* ignore */ }
 }
 function stopWatching() {
  for (var i = 0; i < listeners.length; i++) { try { listeners[i][0].removeEventListener(listeners[i][1], listeners[i][2], listeners[i][3]); } catch (e) { /* ignore */ } }
  listeners = [];
  if (timer) { try { win.clearInterval(timer); } catch (e) { /* ignore */ } timer = 0; }
 }
 function send(message) {
  if (ready && typeof opts.post === 'function') { try { opts.post(message); } catch (e) { /* ignore */ } }
  else if (queue.length < 10) queue.push(message);
 }
 function flush() { var pending = queue; queue = []; for (var i = 0; i < pending.length; i++) send(pending[i]); }

 function locationInfo() {
  var loc = (win && win.location) || {}, href = String(loc.href || '').split('#')[0];
  return { url: href, path: String(loc.pathname || '/') + String(loc.search || '') };
 }
 function context() {
  var t = now(), where = locationInfo();
  return {
   url: where.url, path: where.path, title: doc && doc.title, referrer: doc && doc.referrer,
   time: (t - pageStart) / 1000, scroll: maxScroll, exit: exit, idle: (t - lastActive) / 1000,
   returning: local ? local.n > 1 : false, visits: local ? local.n : 0, pages: session ? session.p : 0,
   utm: session ? session.u : {}, clicks: session ? session.k : {}, device: dev, basket: session ? session.b : 0,
   open: hoursOpen(config && config.h, new Date(t)), business: config && config.biz, firstName: firstName,
  };
 }
 function capped(m) {
  var id = m.id, f = m.f || [0, 1, 0], t = now();
  if (!local || !session) return true;
  if (local.d[id]) return true;
  if (f[0] && local.o[id]) return true;
  if (f[1] && session.s.indexOf(id) >= 0) return true;
  if (f[2] && local.s[id] && t - local.s[id] < f[2] * DAY) return true;
  return false;
 }
 function blocked() {
  if (assistantSwitchedOff(config) || !confirmed || shown || widgetOpen || privacyBlocked()) return true;
  if (closedEarly || (session && session.c)) return true;
  try { if (doc && doc.visibilityState === 'hidden') return true; } catch (e) { /* ignore */ }
  return false;
 }
 function variant(m) {
  if (!m.t || m.t.length < 2) return 'a';
  var chosen = local && local.ab[m.id];
  if (chosen !== 'a' && chosen !== 'b') { chosen = random() < 0.5 ? 'a' : 'b'; if (local) { local.ab[m.id] = chosen; save(); } }
  return chosen;
 }
 function evaluate() {
  if (blocked()) return null;
  var c = context(), list = config.m;
  for (var i = 0; i < list.length; i++) {
   if (capped(list[i])) continue;
   if (matches(list[i].c, c)) { show(list[i], c); return list[i].id; }
  }
  return null;
 }

 // ---------------------------------------------------------------- display
 function element(tag, css, text) { var e = doc.createElement(tag); if (css) e.style.cssText = css; if (text) e.textContent = text; return e; }
 function hide() { if (bubble && bubble.parentNode) { try { bubble.parentNode.removeChild(bubble); } catch (e) { /* ignore */ } } bubble = null; }
 function engage(reply, voice) {
  if (!current) return;
  var info = current; current = null; hide();
  send({ type: 'detent:proactive-event', event: 'open', id: info.m.id, variant: info.v });
  var payload = { type: 'detent:proactive-open', id: info.m.id, variant: info.v, text: info.text, route: info.m.j || '', voice: !!voice };
  if (reply) payload.reply = reply;
  if (typeof opts.open === 'function') { try { opts.open(payload); } catch (e) { /* ignore */ } }
  send(payload);
 }
 function dismiss() {
  if (!current) return;
  if (local) { local.d[current.m.id] = 1; save(); }
  current = null; hide();
 }
 function show(m, c) {
  shown = true; stopWatching();
  var v = variant(m), text = render(m.t[v === 'b' ? 1 : 0], c);
  local.s[m.id] = now(); local.o[m.id] = 1; if (session.s.indexOf(m.id) < 0) session.s.push(m.id); save();
  current = { m: m, v: v, text: text };
  send({ type: 'detent:proactive-event', event: 'impression', id: m.id, variant: v });
  if (!opts.root || !doc || !doc.createElement) return;
  var colour = /^#[a-f0-9]{6}$/i.test(String(opts.colour || '')) ? opts.colour : '#0E1B2A';
  var box = element('div', 'position:absolute;right:0;bottom:72px;width:300px;max-width:calc(100vw - 40px);box-sizing:border-box;background:#fff;color:#0E1B2A;border-radius:14px;box-shadow:0 12px 40px #0e1b2a33;padding:14px 38px 14px 14px;font:14px/1.45 system-ui,sans-serif;');
  box.id = 'detent-engage-proactive';
  box.setAttribute('role', 'status');
  box.setAttribute('aria-live', 'polite');
  var close = element('button', 'position:absolute;top:6px;right:6px;width:28px;height:28px;border:0;background:transparent;color:#5b6675;font:18px/1 system-ui;cursor:pointer;', '×');
  close.type = 'button'; close.setAttribute('aria-label', 'Dismiss message'); close.onclick = dismiss;
  var copy = element('p', 'margin:0 0 10px;cursor:pointer;', text);
  copy.onclick = function () { engage(null, false); };
  var actions = element('div', 'display:flex;flex-wrap:wrap;gap:6px;');
  var button = function (label, onClick, filled) {
   var b = element('button', 'border:1px solid ' + colour + ';border-radius:16px;padding:5px 12px;font:600 13px system-ui;cursor:pointer;background:' + (filled ? colour + ';color:#fff;' : '#fff;color:' + colour + ';'), label);
   b.type = 'button'; b.onclick = onClick; actions.appendChild(b);
  };
  var replies = m.q || [];
  for (var i = 0; i < replies.length; i++) (function (reply) { button(reply, function () { engage(reply, false); }, false); })(replies[i]);
  if (!replies.length) button('Chat now', function () { engage(null, false); }, true);
  // The voice invitation opens the chat with the voice option highlighted. The visitor starts the microphone.
  if (m.vo) button('Talk by voice', function () { engage(null, true); }, false);
  box.appendChild(close); box.appendChild(copy); box.appendChild(actions);
  bubble = box;
  try { opts.root.appendChild(box); } catch (e) { bubble = null; }
 }

 // ---------------------------------------------------------------- page signals
 function measure() {
  frame = 0;
  var t = now(), y = Number(win.pageYOffset || win.scrollY) || 0, vh = Number(win.innerHeight) || 0;
  if (!docHeight || t - docHeightAt > 1000) {
   var root = doc && doc.documentElement, body = doc && doc.body;
   docHeight = Math.max((root && root.scrollHeight) || 0, (body && body.scrollHeight) || 0); docHeightAt = t;
  }
  var depth = docHeight > vh ? Math.min(100, Math.round((y + vh) / docHeight * 100)) : 100;
  if (depth > maxScroll) maxScroll = depth;
  // Mobile and tablet exit intent: a fast flick back up the page after reading down it (there is no mouse to leave).
  if (dev !== 'desktop') {
   if (y > peakY) peakY = y;
   var dt = t - lastYAt, dy = lastY - y;
   if (dt > 0 && dt < 300 && dy / dt > 1.5 && peakY > vh * 0.5 && y < peakY * 0.5) exit = true;
  }
  lastY = y; lastYAt = t; lastActive = t;
  evaluate();
 }
 function onScroll() {
  if (frame) return;
  frame = 1;
  try { if (win.requestAnimationFrame) win.requestAnimationFrame(measure); else win.setTimeout(measure, 50); } catch (e) { frame = 0; }
 }
 // Desktop exit intent: the pointer leaves the top of the window.
 function onLeave(event) {
  if (dev !== 'desktop' || !event || event.relatedTarget || event.toElement) return;
  if (Number(event.clientY) <= 0) { exit = true; evaluate(); }
 }
 function onActive() { lastActive = now(); }
 function basketCount(detail) {
  if (typeof detail === 'number') return detail;
  if (!detail) return 0;
  if (typeof detail.count === 'number') return detail.count;
  if (detail.items && typeof detail.items.length === 'number') return detail.items.length;
  if (typeof detail.items === 'number') return detail.items;
  return 0;
 }
 // Commerce hook: the shop (or the commerce feature) emits window.dispatchEvent(new CustomEvent('engage:basket',
 // {detail: {count: 2}})) whenever the basket changes.
 function onBasket(event) {
  var count = Math.max(0, Math.min(999, basketCount(event && event.detail)));
  if (session) { session.b = count; save(); evaluate(); } else pendingBasket = count;
 }

 function start() {
  if (started || privacyBlocked() || assistantSwitchedOff(config)) return;
  started = true;
  local = read('localStorage', LOCAL_KEY) || {};
  local.n = Number(local.n) || 0; local.s = local.s || {}; local.o = local.o || {}; local.d = local.d || {}; local.ab = local.ab || {};
  session = read('sessionStorage', SESSION_KEY);
  if (!session) { session = { p: 0, c: 0, s: [], u: {}, k: {}, b: 0 }; local.n += 1; }
  session.s = session.s || []; session.u = session.u || {}; session.k = session.k || {};
  session.p = (Number(session.p) || 0) + 1;
  var query = params(((win && win.location) || {}).search);
  var utm = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'], clicks = ['gclid', 'fbclid', 'li_fat_id'];
  for (var i = 0; i < utm.length; i++) if (query[utm[i]]) session.u[utm[i]] = query[utm[i]];
  for (var j = 0; j < clicks.length; j++) if (query[clicks[j]]) session.k[clicks[j]] = 1;
  if (pendingBasket !== null) { session.b = pendingBasket; pendingBasket = null; }
  if (closedEarly) session.c = 1;
  local.l = now();
  save();
  var passive = { passive: true };
  listen(win, 'scroll', onScroll, passive);
  listen(doc, 'mouseout', onLeave, passive);
  var activity = ['mousemove', 'keydown', 'touchstart', 'pointerdown', 'wheel'];
  for (var a = 0; a < activity.length; a++) listen(win, activity[a], onActive, passive);
  try { timer = win.setInterval(evaluate, 1000); } catch (e) { timer = 0; }
  onScroll();
 }

 // The chat frame reports the configuration it received with the widget configuration (or null when the assistant is
 // paused or switched off). This is also the frame saying it is ready for events.
 function receive(data) {
  ready = true;
  var incoming = data && data.config;
  if (privacyBlocked()) { flush(); return; }
  if (assistantSwitchedOff(incoming)) {
   config = null; confirmed = false; remove('localStorage', CONFIG_KEY); stopWatching(); current = null; hide(); queue = []; return;
  }
  flush();
  firstName = typeof incoming.fn === 'string' ? incoming.fn.slice(0, 30) : '';
  var copy = {};
  for (var k in incoming) if (Object.prototype.hasOwnProperty.call(incoming, k) && k !== 'fn') copy[k] = incoming[k];
  // The first name is never stored on the business's website; only the rules are cached.
  write('localStorage', CONFIG_KEY, { at: now(), cfg: copy });
  config = copy; confirmed = true;
  if (!shown) { start(); evaluate(); }
 }

 // Start from the cached configuration so page signals are measured from the moment the page loads. Nothing is shown
 // until the chat frame confirms the assistant is on for this page view.
 if (!privacyBlocked()) {
  var cached = read('localStorage', CONFIG_KEY);
  if (cached && cached.cfg && now() - Number(cached.at || 0) < CACHE_DAYS * DAY && !assistantSwitchedOff(cached.cfg)) { config = cached.cfg; start(); }
  listen(win, 'engage:basket', onBasket);
 }

 return {
  config: receive,
  opened: function () { widgetOpen = true; if (current) { current = null; hide(); } },
  // The visitor closed the chat: no proactive message for the rest of this session.
  closed: function () { widgetOpen = false; closedEarly = true; if (session && !privacyBlocked()) { session.c = 1; save(); } },
  evaluate: evaluate,
  // For tests only.
  internals: {
   matches: matches, rule: rule, render: render, glob: glob, matchText: matchText, device: device, hoursOpen: hoursOpen, context: context,
   variant: variant, capped: capped, blocked: blocked, privacyBlocked: privacyBlocked, assistantSwitchedOff: assistantSwitchedOff,
   state: function () { return { local: local, session: session, shown: shown, confirmed: confirmed, ready: ready, queue: queue.slice(), config: config, listeners: listeners.length, timer: timer }; },
   signal: function (name, value) { if (name === 'exit') exit = !!value; else if (name === 'idleSince') lastActive = value; else if (name === 'pageStart') pageStart = value; else if (name === 'scroll') maxScroll = value; },
   engage: engage, dismiss: dismiss, onBasket: onBasket, onLeave: onLeave, measure: measure,
  },
 };
}
