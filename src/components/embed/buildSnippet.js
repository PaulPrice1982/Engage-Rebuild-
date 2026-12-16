const DEFAULT_MARK = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"239 171 597 682\" width=\"14.01\" height=\"16\" role=\"img\" aria-label=\"Detent\"><title>Detent</title><path fill=\"currentColor\" fill-rule=\"evenodd\" d=\"M239 171H495A341 341 0 0 1 495 853H239ZM341 273H495A239 239 0 0 1 495 751H341Z\"/><path fill=\"#F4A23B\" d=\"M249.92 427.40L365.92 537.40A35.0 35.0 0 0 0 414.08 486.60L298.08 376.60A35.0 35.0 0 0 0 249.92 427.40ZM365.92 486.60L249.92 596.60A35.0 35.0 0 0 0 298.08 647.40L414.08 537.40A35.0 35.0 0 0 0 365.92 486.60Z\"/></svg>";
import {detentProactiveRuntime} from '../../lib/proactiveRuntime.js';
import {brandColours} from '../widget/branding.js';
const scriptValue=value=>JSON.stringify(value).replace(/</g,'\\u003c');
// v0.7: the snippet also carries the proactive-message runtime (src/lib/proactiveRuntime.js), copied in as text so
// conditions are evaluated on the visitor's page with no extra script request.
// Whole-line comments and indentation are dropped (the runtime has no multi-line strings, so this is safe).
const runtimeSource=()=>String(detentProactiveRuntime).split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('//')).join('\n').replace(/<\//g,'<\\/');
// Build five (widget branding, QA D1/D2): the chat button's colours follow the same rule as the chat, from the same
// function (src/components/widget/branding.js brandColours), copied in as text the same way: its label is white or
// navy at 4.5:1 or more (a mid colour is shown slightly darker), and a fill under 3:1 against a white page gets a 1px
// inside line in a darker shade (held in SHADOW, so the focus ring and blur keep it). Applied when the button is drawn and
// whenever the saved colour changes.
export const brandSource=()=>String(brandColours).split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('//')).join('\n').replace(/<\//g,'<\\/');
// RC2 F5: {proactive:false} leaves the proactive runtime out entirely (a smaller embed and no dead code on the shop's
// site) for a customer without Proactive messages. The product callers pass the customer's entitlement.
// Notes on the snippet below (kept here, not in the snippet, so they are not sent to every website):
// 9 Dec 2026 (iPad: chat shifted up and left inside its panel on first open): the frame is display:block, so no text
// baseline makes the panel taller inside than out, and the panel clips (overflow:clip) instead of being a scroll box, so
// nothing (WebKit's scrollIntoView or focus reaching out of the frame) can scroll the chat within it. Opening focuses
// the frame without scrolling, and every layout() puts the panel back at its start (for browsers without clip).
// A page zoomed with CSS zoom (body{zoom:1.25}) also zooms the panel, so its size is divided by that zoom
// (currentCSSZoom) to keep its header on screen.
// v0.7 Proactive messages: started once, on the first draw (so never while the assistant is off). It shows nothing
// until the chat frame sends this page view's configuration, which only happens while the assistant is on.
// When the assistant is switched off: An open chat is told, so the visitor sees the switched-off line straight away (the chat checks it itself first).
// 9 Dec 2026 (widget size): from 700px wide the panel is 420x680 (380x600 below that, as before), within the same caps.
// The chat can ask for a larger panel with {type:'detent:size',expanded}: 640px wide and the full available height.
// The request is ignored where expanding is not offered (under 700px wide, or the short-screen sheet). Both caps are
// divided by the page's CSS zoom (audit, 09/12): with only the height divided, a zoomed page pushed the panel off the
// left edge (an expanded panel at 125% and 700px wide spanned -125 to 675).
// Accepted only from this snippet's own frame and origin, like detent:close. The snippet tells the chat whether that
// is offered (detent:size-state), so a chat inside an older snippet never shows an expand control it cannot use. The
// choice lasts for the browser session (sessionStorage) and is cleared when the chat is closed.
// Build six (launcher logo): the customer's logo sits to the left of "Chat", 22px tall with its shape kept (at most
// 64px wide) and slightly rounded corners, alt="" (the button keeps its name). On a dark fill (white label) it sits on a small white rounded backing
// so a dark transparent logo stays visible. A logo that fails to load is replaced by the default mark, never a broken
// image. The logo comes from /api/widget-config each time it is checked, so a new, changed or removed logo reaches the
// button without the code being copied again; the one in the copied code is used only until the first answer.
// 09/12 audit: the snippet's look() applies the colour and logo saved in the Command Centre (reported by /api/widget-config),
// so they win over the ones in the copied code and changing them does not need the code to be copied again.
export function buildSnippet(origin, key, colour = '#0E1B2A', logoUrl = '', {proactive: withProactive = true} = {}) {
 const safeLogo=scriptValue(logoUrl.startsWith('https://')?logoUrl:''), markJSON=scriptValue(DEFAULT_MARK);
 const safeOrigin=scriptValue(origin),safeKey=scriptValue(key),safeColour=scriptValue(/^#[a-f0-9]{6}$/i.test(colour)?colour:'#0E1B2A');
 // Spec v3.2 C1: the launcher is drawn only while the widget configuration says "on". The script reads it on load,
 // every CHECK_MS and again, fresh, when the launcher is opened. When it says "off" nothing is drawn: no button, no
 // frame, no error. An open chat is removed as soon as the visitor closes it.
 // Build six (15/12/2026, switch-off timing): CHECK_MS is 15 s and the server caches the answer for 10 s
 // (WIDGET_CONFIG_MAX_AGE_S), shorter than the re-check, so every re-check reaches the server and a launcher with no
 // chat open goes within about 15 s. With a chat open, the launcher is hidden as soon as the switch is seen, by this
 // script's own check or by the chat (detent:off from this snippet's own frame and origin, which the chat sends when it
 // learns it is off); the chat stays on screen with its switched-off line until the visitor closes it, then everything
 // is removed. Code copied before this change re-checks every 20 s and keeps its launcher until the chat is closed.
 // Build 6.1 (16/12/2026, hide within a few seconds): CHECK_MS is 5 s and the server cache 3 s, so a launcher with no
 // chat open goes within about 5 s. The check is skipped while the page's tab is hidden (a background tab makes no
 // requests) and runs at once when the tab is shown again; a check still waiting for its answer is never doubled (one
 // that never answers is given up after 30 s). Turning the assistant back on draws the launcher at the next check.
 // v0.7 accessibility: the launcher's spoken name starts with its visible word "Chat" (M1). Opening moves focus into the
 // chat, and the launcher comes before the chat in the page order so Tab goes into it (H1); closing returns focus to the
 // launcher. On a short screen (under 500px tall: phone landscape, on-screen keyboard open, 200% zoom) the open chat is a
 // full-height sheet sized to the visible area (visualViewport), with the launcher hidden while it is open (H4).
 // Build six (phone full screen): under 700px wide the open chat fills the visible screen (sized to visualViewport, so
// the on-screen keyboard never covers the question box), with square corners, no shadow and the notch and home bar
// kept clear (safe-area padding). The launcher is hidden while it is open, the page behind it stops scrolling, and its
// own overflow values are put back on close, on widening to 700px or more and on removal. The chat is told (mobile:
// true, sent only then) so it shows the larger close X. From 700px wide nothing changes.
// RC2.1: the launcher's keyboard focus ring is its own, not the browser's: a white ring inside a navy ring, so one of
 // the two contrasts with any page background and with any launcher colour.
 // It is set on the button itself when it takes keyboard focus (no style sheet, so a shop's content security policy
 // cannot block it and the shop's own styles are untouched). Mouse clicks show no ring; Windows high contrast shows the
 // outline in the system colour.
 // Like the runtime, the snippet's indentation and whole-line comments are dropped, so it stays small.
 return `<script>
(function () {
 if (window.__detentEngageLoaded || document.getElementById('detent-engage-widget')) return;
 window.__detentEngageLoaded = true;
 var ORIGIN = ${safeOrigin};
 var KEY = ${safeKey};
 var CHECK_MS = 5000;
 var LIFT = '0 8px 25px #0e1b2a30', SHADOW = LIFT;
 var host = null, root = null, panel = null, frame = null, button = null, label = null, mark = null, logoImg = null, open = false, removeOnClose = false, offSeen = false;
 var proactive = null;
 var locked = null, expanded = false, SIZE_KEY = 'detent_size_' + KEY, sizeSent = '';
 try { expanded = window.sessionStorage.getItem(SIZE_KEY) === '1'; } catch (e) {}
 function post(message) { if (frame && frame.contentWindow) frame.contentWindow.postMessage(message, ORIGIN); }
 function status(fresh, done) {
  if (typeof fetch !== 'function') { done('on'); return; }
  try {
   fetch(ORIGIN + '/api/widget-config?key=' + encodeURIComponent(KEY) + (fresh ? '&fresh=1' : ''), {credentials: 'omit', cache: fresh ? 'no-store' : 'default'})
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (d) { if (d && d.status === 'on') look(d); done(d && (d.status === 'on' || d.status === 'off') ? d.status : null); }, function () { done(null); });
  } catch (e) { done(null); }
 }
 var liveColour = null, liveLogo = null, BASE = ${safeColour}, MARK = ${markJSON};
 var COLOURS = (${brandSource()});
 function tone() { return COLOURS(liveColour || BASE); }
 function edge(t) { SHADOW = (t.pageEdge ? 'inset 0 0 0 1px ' + t.pageEdge + ',' : '') + LIFT; return SHADOW; }
 function paint() { if (!button) return; var t = tone(), ring = !!button.style.outline; button.style.background = t.accent; button.style.color = t.text; edge(t); button.style.boxShadow = (ring ? '0 0 0 3px #FFFFFF,0 0 0 6px #0E1B2A,' : '') + SHADOW; backing(); }
 function backing(){var s=mark&&mark.style,on=logoImg&&tone().text=='#FFFFFF';if(s){s.background=on?'#FFF':'';s.padding=on?'2px':'';s.borderRadius=on?'6px':'';}}
 function logoMark(u){var i;if(!mark)return;mark.innerHTML=u?'':MARK;logoImg=null;if(u){i=logoImg=document.createElement('img');i.alt='';i.style.cssText='height:22px;max-width:64px;object-fit:contain;border-radius:4px';i.onerror=function(){if(logoImg==i)logoMark('');};i.src=u;mark.appendChild(i);}backing();}
 function look(d){var c=d.accentColour,l=d.logoUrl;if(/^#[a-f0-9]{6}$/i.test(c||'')){liveColour=c;paint();}l=typeof l=='string'&&!l.indexOf('https://')?l:'';if(l!==liveLogo){liveLogo=l;logoMark(l);}}
 function remove() {
  lock(false);
  if (host && host.parentNode) host.parentNode.removeChild(host);
  host = root = panel = frame = button = label = mark = logoImg = null; open = false; removeOnClose = false; offSeen = false;
 }
 function setOpen(value) {
  if (!button) return;
  if (!value && removeOnClose) { remove(); return; }
  var was = open; open = value;
  if (!value && frame && frame.contentWindow) frame.contentWindow.postMessage('detent:pause', ORIGIN);
  if (!value) { expanded = false; try { window.sessionStorage.removeItem(SIZE_KEY); } catch (e) {} }
  panel.style.display = value ? 'block' : 'none';
  layout();
  button.setAttribute('aria-expanded', String(value));
  button.setAttribute('aria-label', value ? 'Close chat' : 'Chat with the AI assistant');
  label.textContent = value ? 'Close' : 'Chat';
  if(value&&!was){try{frame.focus({preventScroll:true});}catch(e){}post('detent:focus');}
  if (!value && button.focus) button.focus();
  if (proactive) { try { if (value) proactive.opened(); else if (was) proactive.closed(); } catch (error) {} }
 }
 var PANEL='border-radius:16px;overflow:hidden;overflow:clip;background:white;box-shadow:0 20px 70px #0e1b2a30;',FLOAT='position:absolute;right:0;bottom:72px;';
 function layout(){
  if(!panel)return;
  var v=window.visualViewport,m=phone(),s=open&&window.innerHeight<500,z=host.currentCSSZoom||1,wide=wideOK(),big=wide&&expanded;
  var size=big?'width:640px;height:calc(100dvh/'+z+' - 120px);':wide?'width:420px;height:680px;':'width:380px;height:600px;';
  panel.style.cssText=PANEL+(m?'position:fixed;left:0;right:0;top:'+(v?v.offsetTop|0:0)/z+'px;height:'+(v?v.height:window.innerHeight)/z+'px;border-radius:0;box-shadow:none;box-sizing:border-box;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom);':s?'position:fixed;left:8px;right:8px;top:'+(8+(v?v.offsetTop|0:0))/z+'px;height:'+Math.max(160,(v?v.height:window.innerHeight)-16|0)/z+'px;':FLOAT+size+'max-width:calc(100vw/'+z+' - 40px);max-height:calc(100dvh/'+z+' - 120px);')+'display:'+(open?'block':'none');
  button.style.display=offSeen||s||m?'none':'flex';lock(m);
  panel.scrollTop=0;panel.scrollLeft=0;
  sizeState(false);
 }
 function wideOK(){return !(open&&window.innerHeight<500)&&window.innerWidth>=700;}
 function phone(){return open&&window.innerWidth<700;}
 function lock(on){if(!on==!locked)return;var d=document.documentElement.style,b=document.body.style;if(on){locked=[d.overflow,b.overflow];d.overflow=b.overflow='hidden';}else{d.overflow=locked[0];b.overflow=locked[1];locked=null;}}
 function sizeState(force){var wide=wideOK(),m=phone(),key=wide+','+(wide&&expanded)+m;if(!force&&key==sizeSent)return;sizeSent=key;var o={type:'detent:size-state',available:wide,expanded:wide&&expanded};if(m)o.mobile=true;post(o);}
 function size(value){if(!wideOK())return;expanded=value===true;try{if(expanded)window.sessionStorage.setItem(SIZE_KEY,'1');else window.sessionStorage.removeItem(SIZE_KEY);}catch(e){}layout();sizeState(true);}
 function draw() {
  if (host) return;
  host = document.createElement('div');
  host.id = 'detent-engage-widget';
  host.style.cssText = 'position:fixed;z-index:2147483000;right:20px;bottom:20px;font-family:system-ui,sans-serif;';
  root = host.attachShadow ? host.attachShadow({mode:'open'}) : host;
  panel = document.createElement('div');
  panel.id = 'detent-engage-chat-panel';
  panel.setAttribute('role','dialog');
  panel.setAttribute('aria-label','Chat assistant');
  frame = document.createElement('iframe');
  frame.title = 'AI assistant';
  frame.referrerPolicy = 'origin';
  frame.allow = 'microphone; autoplay';
  frame.style.cssText = 'display:block;width:100%;height:100%;border:0;';
  frame.src = ORIGIN + '/widget?key=' + encodeURIComponent(KEY);
  panel.appendChild(frame);
  button = document.createElement('button');
  button.type = 'button';
  mark = document.createElement('span'); mark.style.cssText = 'display:inline-flex;align-items:center;margin-right:8px;';
  label = document.createElement('span'); label.textContent = 'Chat'; button.appendChild(mark); button.appendChild(label);
  button.setAttribute('aria-label','Chat with the AI assistant');
  button.setAttribute('aria-expanded','false');
  button.setAttribute('aria-controls',panel.id);
  button.style.cssText = 'min-width:68px;height:56px;padding:0 18px;border:0;border-radius:28px;background:' + tone().accent + ';color:' + tone().text + ';font:600 15px system-ui;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:' + edge(tone()) + ';';
  logoMark(liveLogo === null ? ${safeLogo} : liveLogo);
  layout();
  button.onclick = function () {
   if (open) { setOpen(false); return; }
   status(true, function (state) { if (state === 'off') remove(); else setOpen(true); });
  };
  button.onfocus = function () { var keyboard = true; try { keyboard = button.matches(':focus-visible'); } catch (e) {} if (keyboard) { button.style.outline = '3px solid transparent'; button.style.outlineOffset = '2px'; button.style.boxShadow = '0 0 0 3px #FFFFFF,0 0 0 6px #0E1B2A,' + SHADOW; } };
  button.onblur = function () { button.style.outline = ''; button.style.boxShadow = SHADOW; };
  root.appendChild(button); root.appendChild(panel);
  document.body.appendChild(host);
${withProactive ? `  if (!proactive) { try { proactive = (${runtimeSource()})(window, document, {key: KEY, root: root, colour: COLOURS(BASE).link, post: post, open: function () { if (!open) setOpen(true); }}); } catch (error) { proactive = null; } }` : ''}
 }
 function apply(state, fromChat) {
  if (state === 'on') { removeOnClose = false; if (offSeen) { offSeen = false; layout(); } draw(); }
  else if (state === 'off' && host) { if (open) { removeOnClose = true; offSeen = true; layout(); if (!fromChat) post('detent:off'); } else remove(); }
 }
 var waiting = 0;
 function check() { if (document.visibilityState === 'hidden' || Date.now() - waiting < 30000) return; waiting = Date.now(); status(false, function (state) { waiting = 0; apply(state); }); }
 function start() { check(); setInterval(check, CHECK_MS); document.addEventListener('visibilitychange', check); }
 if (document.body) start(); else document.addEventListener('DOMContentLoaded', start, {once:true});
 window.addEventListener('message', function (e) {
  if (!frame || e.origin !== ORIGIN || e.source !== frame.contentWindow) return;
  if (e.data === 'detent:close') setOpen(false);
  if (e.data === 'detent:off') apply('off', true);
  if (e.data === 'detent:size-ready') sizeState(true);
  if (e.data && e.data.type === 'detent:size' && typeof e.data.expanded === 'boolean') size(e.data.expanded);
${withProactive ? `  else if (proactive && e.data && e.data.type === 'detent:proactive-config') { try { proactive.config(e.data); } catch (error) {} }` : ''}
 });
 document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && open) setOpen(false); });
 var vv=window.visualViewport;window.addEventListener('resize',layout);if(vv){vv.addEventListener('resize',layout);vv.addEventListener('scroll',layout);}
})();
<\/script>`.split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('//')).join('\n');}
