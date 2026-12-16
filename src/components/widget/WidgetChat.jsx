import {emailDisplay,emailCaption} from '@/lib/contactDisplay';
import NextStepText from './NextStepText';
import {ALL_HOLDING_LINES,nextHoldingLine,TEXT_HOLD_AFTER_MS,HOLD_ROTATE_MS} from '../../../server/shared/holding-lines.mjs';
// The line ends with an ellipsis on screen while the reply is being checked.
const onScreenHolding=(line)=>String(line).replace(/[.!]$/,'')+'…';
import ConversationForm from './ConversationForm';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Loader2, X, Mic, Square, Volume2, Maximize2, Minimize2 } from 'lucide-react';
import { ICO_LINE } from '@/lib/icoRegistration';
import { base44 } from '@/api/base44Client';
import { cn } from '@/lib/utils';
import { randomId } from '@/lib/randomId';
import EnquiryForm from './EnquiryForm';
import BdPrompt from './BdPrompt';
import BdCallbackForm from './BdCallbackForm';
import BookingLinkButton from './BookingLinkButton';
import BdAvailability from './BdAvailability';
import BdBookingReview from './BdBookingReview';
import {closingBubble,replyBubbles} from '@/lib/closingMessage';
import BdBookingStatus from './BdBookingStatus';
import ShopPanel from './ShopPanel';
import ChatCards from './ChatCards';
import useVoiceConversation from './useVoiceConversation';
import useLiveVoiceConversation from './useLiveVoiceConversation';
import { VOICE_START_MARK } from '@/lib/liveVoice';
import { widgetHostOrigin } from '@/lib/widget-origin';
import { readMemoryToken, createMemoryToken, clearMemoryToken } from './visitorMemory';
import { unlockAudio } from '@/lib/audioUnlock';
import { notifyOff } from '@/lib/widgetSwitch';
import { BRANDING_CHECK_MS, COLOUR_FIELDS, DEFAULT_AVATAR, logoSource, mergeBranding, savedColours, showsLogo, widgetTheme } from './branding';
// The configuration's colour keys (bannerColour...) as the workspace field names savedColours reads.
const configColours = config => Object.fromEntries(COLOUR_FIELDS.map(({ field, key }) => [field, config?.[key]]));
import './branding.css';

// Spec v3.2 C1: the one line a visitor sees and hears when the assistant is switched off during a conversation.
export const SWITCHED_OFF_LINE = 'Sorry, this chat has been switched off.';
// During a voice call the chat re-checks the switch this often, so the call ends within 5 seconds of a switch-off.
export const VOICE_SWITCH_CHECK_MS = 2000;
function sayLine(text){try{const speech=globalThis.speechSynthesis,Utterance=globalThis.SpeechSynthesisUtterance;if(!speech||!Utterance)return;speech.cancel();const line=new Utterance(text);line.lang='en-GB';speech.speak(line);}catch{/* the written line is enough */}}
import { listenProactive, recordProactive, leadSaved } from './proactiveBridge';

const APPOINTMENT_CLOSE_DELAY_MS = 10_000;
const isConfirmedAppointment = data => {
  const form = data?.bd?.voiceForm;
  return form?.kind === 'appointment' && form.phase === 'complete' &&
    form.receipt?.status === 'Scheduled' && form.receipt.pending === false;
};

// Works on plain http:// pages too (lib/randomId.js), where crypto.randomUUID is undefined.
const createVisitorId = () => randomId();
// Go-live rehearsal R1: the chat runs in a frame; inside a plain http:// retailer page that frame is not a secure
// context, so the browser blocks the microphone. Starting voice there shows this one plain line in the chat instead of
// an error or nothing; typing carries on. lib/deviceSupport.js uses the same words.
const VOICE_NEEDS_HTTPS = 'Voice needs a secure (https) page. You can keep typing here.';
const insecurePage = () => { try { return window.isSecureContext === false; } catch { return false; } };
// Build 6.1: the microphone prompt (same words as ./micPrompt.js, checked by tests/customer-ui.mjs). When the browser has
// not been given the microphone yet, pressing Start voice also shows this line in the chat, so the browser's question
// makes sense; when the browser refuses, the voice hooks return the same line with the steps to allow it, and it is
// shown in the chat too (text mode and phone full screen alike). The check never delays the microphone request.
const MIC_PROMPT = 'To get started, enable microphone access.';
const MIC_ASK = MIC_PROMPT + ' When your browser asks, choose Allow.';
const micPermission = async () => { try { const status = await (typeof navigator === 'undefined' ? null : navigator)?.permissions?.query?.({ name: 'microphone' }); return status?.state || ''; } catch { return ''; } };

// Speed step 1: collect the rest of a turn whose answer was shown early, by resending the same turnId. The server
// replays the recorded result once the turn has finished, or says it is still being answered. Gives up quietly
// after 30 seconds or if a newer message replaced the turn; the answer already shown stays.
// v0.7 live (review F18): long enough for the server's worst case (an 8 s connection, a 20 s turn, then one reopen and
// retry after a dropped connection) plus a margin, so the server's own reply or fallback is always collected.
export const COLLECT_LIMIT_MS=65000;
export const SLOW_REPLY='That’s taking longer than usual. Please ask again in a moment.';
// RC2.1 speed (review F15): what a collected reply means. The full reply; null for a final outcome with no reply (a
// newer message replaced it, it could not be completed); undefined while it is still being answered.
export const collectedOutcome=(status,data)=>{if(status<300&&data&&!data.error&&!data.partial&&!data.pending)return data;if(data?.pending||status===202)return undefined;return data?.error||status>=400?null:undefined;};
async function collectTurn(fn,body,{wait=(ms)=>new Promise(resolve=>setTimeout(resolve,ms)),limitMs=COLLECT_LIMIT_MS}={}){
 const started=now();
 for(let attempt=0;now()-started<limitMs;attempt++){
  try{const response=await base44.functions.invoke(fn,body);const data=response?.data??response;if(data&&!data.error&&!data.partial)return data;if(data?.error&&!data.pending)return null;}
  catch(err){const data=err?.response?.data;if(!(err?.response?.status===409&&data?.pending))return null;}
  await wait(attempt<5?250:attempt<20?600:1500);
 }
 return null;
}

// v0.7 handoff stream: the page the visitor is on (origin and path only, never the query string) for the live inbox
// and the pipeline report's entry page. Inside the embed frame that is the host page, which the browser gives as referrer.
function framedPage(){const raw=typeof window!=='undefined'&&window.self!==window.top?document.referrer:globalThis.location?.href;const url=new URL(String(raw||''));return /^https?:$/.test(url.protocol)?url.origin+url.pathname:'';}

// Responsiveness dashboard: report when a reply is actually drawn. Never allowed to affect the chat: any missing
// browser feature or failed request is ignored.
const now=()=>{try{return globalThis.performance?.now?.()??Date.now();}catch{return Date.now();}};
// Build six: visitors never see the knowledge sources behind an answer (the customer console keeps them for audit),
// so the chat neither shows nor keeps them; sourceLabel and the source chips under assistant messages are gone. A
// restored conversation is stored without them too, whatever the server sends.
const withoutSources=message=>{if(!message||typeof message!=='object'||!('sources' in message))return message;const copy={...message};delete copy.sources;return copy;};
// Visitors who ask their device for reduced motion get the newest message without the smooth scrolling animation.
const scrollMotion=()=>{try{return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches?'auto':'smooth';}catch{return 'smooth';}};
// Build 6.1 sequencing (16/12/2026): resolves once what was just added has been drawn (two frames), or after 50 ms at
// most (a hidden tab draws no frames). The checked reply replaces an instant reply only after the instant reply is on
// screen, so the two are never drawn over each other, and the checked reply is held back by one frame at most.
export const afterPaint=()=>new Promise(resolve=>{let done=false;const finish=()=>{if(!done){done=true;resolve(undefined);}};
 try{const frame=typeof globalThis.requestAnimationFrame==='function'?globalThis.requestAnimationFrame.bind(globalThis):callback=>setTimeout(callback,16);frame(()=>frame(finish));setTimeout(finish,50);}catch{finish();}});
// Build 6.1 sequencing: the rotating holding line shows only while nothing of the reply is on screen yet. Once an instant
// or early reply is showing, no hold statement is drawn under or over it.
export const showsHoldingLine=({busy,restoring=false,slowReply,messages=[]})=>!!busy&&(!!restoring||(!!slowReply&&!messages.some(m=>m?.early)));
function reportDisplayed(sentAt,body,shownMs=null){
 try{
  const frame=typeof globalThis.requestAnimationFrame==='function'?globalThis.requestAnimationFrame.bind(globalThis):callback=>setTimeout(callback,16);
  frame(()=>frame(()=>{try{const displayedMs=Number.isFinite(shownMs)?shownMs:Math.round(now()-sentAt);Promise.resolve(base44.functions.invoke('recordDisplayTiming',{...body,displayedMs})).catch(()=>{});}catch{/* timing is optional */}}));
 }catch{/* timing is optional */}
}


// v0.7 live: a booking button, list of times or open form stays on screen when the next reply is an instant reply or a
// Live answer that carries no booking step of its own; a guarded reply (stop, safeguarding) or a new step replaces it.
const KEPT_STEPS=['link_offered','finding_time','details_required'];
export function nextBd(previous,reply){
  if(previous?.state==='requested')return previous;
  if(reply?.bd)return reply.bd;
  if(KEPT_STEPS.includes(previous?.state)&&['instant','verified'].includes(reply?.responseClass)&&['answered','repeat_question',undefined].includes(reply?.answerStatus))return previous;
  return null;
}

export default function WidgetChat({ config, workspaceKey,testHarness=false,onTestTrace=undefined,onNewConversation=undefined,onKnowledgeReview=undefined }) {
  // The greeting and the AI disclosure open the conversation before the visitor asks anything.
  const opening = () => [
    ...(config.greeting ? [{ role: 'agent', content: config.greeting }] : []),
    ...(config.disclosure ? [{ role: 'agent', content: config.disclosure }] : []),
  ];
  const [messages, setMessages] = useState(opening);
  const [input, setInput] = useState('');
  const questionRef = useRef(null);
  // Grow the message box with its text, up to its maximum height; reset it after sending.
  const fitQuestion = (element, reset = false) => {const box=element?.style?element:null;if(!box)return;box.style.height='auto';if(!reset)box.style.height=Math.min(box.scrollHeight||0,144)+'px';};
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');
  // v0.7 limits: after a voice call reaches its time (or a visitor is slowed down), the offer to leave details stays on screen.
  const [detailsOffer, setDetailsOffer] = useState(false);
  const noticesRef = useRef(new Set());
  const [bd, setBd] = useState(null);
  // v0.7 handoff stream: a live handover to a team member (waiting or live) and the buttons offered with a handover or
  // content email question. While a person is in control the assistant is silent and the person's messages are polled.
  const [live, setLive] = useState(null);
  const [offerActions, setOfferActions] = useState(null);
  const liveAfterRef = useRef('');
  const [slot, setSlot] = useState(null);
  // v0.7 commerce: the conversation's shop state (products shown, basket, order), always as the server last reported it.
  const [commerce, setCommerce] = useState(null);
  // Widget size (9 Dec 2026): the embed code says whether a larger panel is offered here (a wide screen, not the
  // full-screen sheet) and whether it is in use. Older embed code never says so, and then there is no expand control.
  // The button's label says the state (Expand chat / Return to normal size), so it has no aria-pressed as well (audit,
  // 09/12: a screen reader announced the state twice). kb-close makes it 44px on touch screens, like Close and Send.
  const [size, setSize] = useState({available:false,expanded:false,mobile:false});
  // Folded footer (9 Dec 2026): one Privacy panel holds Privacy and memory and Voice privacy. 'voice' is the first
  // press of the microphone in this browser session: the voice privacy notice is shown, and audio starts only when the
  // visitor chooses Continue and start voice.
  const [privacyOpen, setPrivacyOpen] = useState(''); // '', 'open' or 'voice'
  const privacyButtonRef = useRef(null), micButtonRef = useRef(null), micIconRef = useRef(null), privacyHeadingRef = useRef(null), endVoiceRef = useRef(null), focusEndVoiceRef = useRef(false);
  useEffect(()=>{if(privacyOpen)privacyHeadingRef.current?.focus?.({preventScroll:true});},[privacyOpen]);
  const shopTurnRef = useRef(false);
  const [changing, setChanging] = useState(false);
  const [appointmentClosePending, setAppointmentClosePending] = useState(false);
  // UX-06: Talk to a person is always available. It opens the callback or booking form, never a generic link.
  const [personOpen, setPersonOpen] = useState(false);
  const appointmentCloseTimer = useRef(0);
  const voiceStopRef = useRef(null);
  const busyRef = useRef(false);
  const conversationRef = useRef(null);
  const tokenRef = useRef('');
  const hostOrigin = widgetHostOrigin();
  const pageUrl = (()=>{try{return framedPage();}catch{return '';}})();
  const visitorRef = useRef('');
  // The visitor id is created and saved on first use: when the visitor opens the chat, asks something or starts voice.
  const visitorId = () => {
    if (visitorRef.current) return visitorRef.current;
    let id = '';
    try { id = localStorage.getItem('kb_visitor_id') || ''; } catch { /* storage blocked */ }
    if (!id) { id = createVisitorId(); try { localStorage.setItem('kb_visitor_id', id); } catch { /* kept for this page only */ } }
    visitorRef.current = id;
    return id;
  };
  // Recommendation 8: memory is off unless the visitor ticks the option; the token never leaves this device except to this assistant.
  const memoryRef = useRef('');
  const [remember, setRemember] = useState(false);
  const [memoryNote, setMemoryNote] = useState('');
  const historyRef = useRef(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  // True unless the visitor has scrolled back through the conversation: the chat then keeps the latest message in view
  // whenever the conversation's box changes size (the chat opening, rotating, the on-screen keyboard).
  const atLatestRef = useRef(true);
  // Keeps the latest message in view by scrolling the conversation box itself, never with scrollIntoView. scrollIntoView
  // scrolls every scrollable ancestor, and on iPad and iPhone (WebKit) that reaches out of this frame into the shop's
  // page and scrolls the launcher's panel, so the chat showed shifted up and left inside its panel, the first message cut
  // off and an empty band at the bottom, until the next message scrolled it back.
  const showLatest = (behavior = 'auto') => {const box=historyRef.current;if(!box)return;atLatestRef.current=true;const top=Math.max(0,box.scrollHeight-box.clientHeight);if(typeof box.scrollTo==='function')box.scrollTo({top,behavior});else box.scrollTop=top;};
  // Holding line: shown only when the reply is still not on screen at the 2 s mark (Build 6.1), so instant replies never flash it.
  const [slowReply, setSlowReply] = useState(false);
  // v0.14: a varied holding line, never the same twice running (Live's own line replaces it when it arrives).
  // RC2.1: the shared set of 50 (server/shared/holding-lines.mjs), none repeated in a conversation until all are used,
  // and never two in a row starting with the same word.
  const usedHolding=useRef([]);
  const [holdingLine,setHoldingLine]=useState(()=>onScreenHolding(ALL_HOLDING_LINES[0]));
  const framed = typeof window !== 'undefined' && window.self !== window.top;
  // Spec v3.2 C1: switched off mid-conversation. Any voice call stops, the line is written and spoken once, and the
  // chat accepts nothing more. The embed script removes the launcher when the visitor closes the chat.
  const [switchedOff, setSwitchedOff] = useState(false);
  const switchedOffRef = useRef(false);
  const switchOff = () => {
    if (switchedOffRef.current) return;
    switchedOffRef.current = true; setSwitchedOff(true); setError('');
    try { voiceStopRef.current?.(); } catch { /* already stopped */ }
    setMessages(previous => [...previous, { role: 'agent', content: SWITCHED_OFF_LINE }]);
    sayLine(SWITCHED_OFF_LINE);
    if (framed) notifyOff();
  };
  const showError = message => { if (message === SWITCHED_OFF_LINE) switchOff(); else if (String(message || '').startsWith(MIC_PROMPT)) voiceBusy(message); else setError(message); };
  // Build five (widget branding): the business's colour and logo as last reported. They start from the configuration
  // the chat opened with and follow a newly saved colour or logo without a page reload (see the refresh below).
  // Build six: plus the banner, banner text, background and text colours (savedColours: only the ones set).
  const [branding, setBranding] = useState(() => ({ accentColour: config.accentColour, logoUrl: config.logoUrl, ...savedColours(configColours(config)) }));
  useEffect(() => { setBranding({ accentColour: config.accentColour, logoUrl: config.logoUrl, ...savedColours(configColours(config)) }); }, [config.accentColour, config.logoUrl, config.bannerColour, config.bannerTextColour, config.backgroundColour, config.textColour]);
  const theme = widgetTheme(branding.accentColour, branding);
  // A logo that fails to load (moved, deleted, blocked) falls back to the default avatar everywhere, as the launcher does.
  const [brokenLogo, setBrokenLogo] = useState('');
  const logo = logoSource(branding.logoUrl, brokenLogo, (() => { try { return window.location.origin; } catch { return ''; } })());
  // The failed image switches at once; the state keeps every other logo in the chat on the default too. The default
  // itself is never retried in a loop.
  const logoFailed = event => { const image = event?.currentTarget; if (image && !String(image.src || '').endsWith(DEFAULT_AVATAR)) image.src = DEFAULT_AVATAR; if (branding.logoUrl) setBrokenLogo(branding.logoUrl); };
  // Branding refresh: while the chat is open and its tab is visible, at most once every BRANDING_CHECK_MS (60 s) the
  // chat reads the public widget configuration, the same cached GET the embed script already makes every 20 seconds
  // on every page, which reports the saved colour and logo. Nothing is added to a reply or a message. A closed chat (the
  // frame has no size) or a hidden tab sends nothing; returning to the tab checks at once if the last check is a
  // minute old. The staff test chat (testHarness) does not check.
  useEffect(() => {
    if (testHarness || switchedOff || typeof fetch !== 'function' || typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    let stopped = false, last = now();
    const open = () => !framed || (window.innerWidth > 0 && window.innerHeight > 0);
    const check = () => {
      if (stopped || document.visibilityState === 'hidden' || !open() || now() - last < BRANDING_CHECK_MS) return;
      last = now();
      fetch('/api/widget-config?key=' + encodeURIComponent(workspaceKey), { credentials: 'omit' })
        .then(response => response.ok ? response.json() : null)
        .then(data => { if (!stopped) setBranding(current => mergeBranding(current, data)); })
        .catch(() => {});
    };
    const timer = setInterval(check, BRANDING_CHECK_MS / 4);
    document.addEventListener('visibilitychange', check);
    return () => { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [testHarness, switchedOff, framed, workspaceKey]);
  // v0.7 Proactive messages: the message the visitor engaged with on the page (if any), so the first reply and any lead
  // are counted once against its A/B variant, and a linked Conversation Web journey starts on the first turn.
  const proactiveRef = useRef(null);
  const askRef = useRef(null);
  const [voiceInvite, setVoiceInvite] = useState(false);
  const markProactiveReply = () => {const engaged=proactiveRef.current;if(!engaged||engaged.replied)return null;engaged.replied=true;recordProactive(workspaceKey,hostOrigin,'reply',engaged);return engaged;};

  // iPad and iPhone: the first tap anywhere in the chat unlocks sound for spoken replies (see src/lib/audioUnlock.js).
  useEffect(()=>{if(typeof document==='undefined')return undefined;const unlock=()=>unlockAudio();document.addEventListener('pointerdown',unlock,{capture:true,once:true});return ()=>document.removeEventListener('pointerdown',unlock,true);},[]);
  useEffect(() => {
    // The chat frame loads hidden with every page of the business's website. Nothing is written to the visitor's device
    // until they open the chat (see visitorId below); an id saved on an earlier visit is read so it can be reused.
    try { visitorRef.current = localStorage.getItem('kb_visitor_id') || ''; } catch { visitorRef.current = ''; }
    memoryRef.current = readMemoryToken(workspaceKey);
    setRemember(!!memoryRef.current);
    try {
      const saved = JSON.parse(sessionStorage.getItem(`detent_session_${workspaceKey}`) || 'null');
      conversationRef.current = saved?.id || null; tokenRef.current = saved?.token || '';
      if (saved?.id && saved?.token) {
        busyRef.current=true;setBusy(true);setRestoring(true);
        base44.functions.invoke('resumeConversation',{key:workspaceKey,conversationId:saved.id,sessionToken:saved.token,hostOrigin})
        .then(({data})=>{
            setMessages([...opening(),...(data.messages||[]).map(withoutSources),...(data.confirmation?[{role:'agent',content:data.confirmation}]:[])]);
            if(testHarness){const history=data.messages||[];history.forEach((message,index)=>{if(message.role==='agent'&&message.test_trace)onTestTrace?.({question:[...history.slice(0,index)].reverse().find(item=>item.role==='visitor')?.content||'Previous test question',answer:message.content,trace:message.test_trace,createdAt:message.created_date});});}
            setBd(data.bd||null);
            Promise.resolve(base44.functions.invoke('visitorLive',{action:'poll',key:workspaceKey,hostOrigin,conversationId:saved.id,sessionToken:saved.token})).then(response=>{const view=response?.data??response;const latest=view?.messages?.[view.messages.length-1];if(latest)liveAfterRef.current=latest.created_date;if(view?.handover&&['waiting','live'].includes(view.handover.status))setLive(view.handover);}).catch(()=>{});
            if(config.commerce?.enabled)base44.functions.invoke('shopWithAgent',{action:'state',key:workspaceKey,hostOrigin,conversationId:saved.id,sessionToken:saved.token}).then(({data:shop})=>{if(shop?.commerce)setCommerce(shop.commerce);}).catch(()=>{});
          })
          .catch(err=>{
            if(err?.response?.status===403){conversationRef.current=null;tokenRef.current='';sessionStorage.removeItem('detent_session_'+workspaceKey);}
            else setError('Your saved conversation could not be restored. Refresh to retry.');
          })
          .finally(()=>{busyRef.current=false;setBusy(false);setRestoring(false);});
      }
    } catch {
      conversationRef.current = null;
    }
  }, [workspaceKey,testHarness,onTestTrace]);

  // v0.7 handoff stream: count this visitor as having opened the assistant (pipeline report), at most once per day on
  // the server. The embed loads this frame hidden with the page, so the frame first gaining a size is the moment the
  // visitor opens the launcher; no change to installed snippets is needed. Fire and forget: it never touches the chat.
  useEffect(()=>{
    if(testHarness||typeof window==='undefined'||typeof window.addEventListener!=='function')return undefined;
    let sent=false;
    const report=()=>{if(sent||!(window.innerWidth>0&&window.innerHeight>0))return;sent=true;try{Promise.resolve(base44.functions.invoke('visitorLive',{action:'open',key:workspaceKey,hostOrigin,visitorId:visitorId(),pageUrl})).catch(()=>{});}catch{/* reporting is optional */}};
    report();window.addEventListener('resize',report);
    return ()=>window.removeEventListener('resize',report);
  },[workspaceKey,testHarness]);
  // While a person is joining or in control, fetch their messages every 3 seconds. The reply path is untouched.
  useEffect(()=>{
    if(!live||!['waiting','live'].includes(live.status))return undefined;
    let stopped=false;
    const poll=async()=>{if(!conversationRef.current||!tokenRef.current)return;try{
      const response=await base44.functions.invoke('visitorLive',{action:'poll',key:workspaceKey,hostOrigin,conversationId:conversationRef.current,sessionToken:tokenRef.current,after:liveAfterRef.current});
      const data=response?.data??response;if(stopped||!data)return;
      const fresh=(data.messages||[]).filter(m=>!liveAfterRef.current||m.created_date>liveAfterRef.current);
      if(fresh.length){liveAfterRef.current=fresh[fresh.length-1].created_date;setMessages(prev=>{const ids=new Set(prev.map(m=>m.liveId).filter(Boolean));return [...prev,...fresh.filter(m=>!ids.has(m.id)).map(m=>({role:'agent',content:m.content,author:m.notice?'':m.author,liveId:m.id}))];});}
      if(data.handover)setLive(previous=>previous?.status===data.handover.status&&previous?.personName===data.handover.personName?previous:data.handover);
    }catch{/* the next poll retries */}};
    poll();const timer=setInterval(poll,3000);
    return ()=>{stopped=true;clearInterval(timer);};
  },[live,workspaceKey,hostOrigin]);
  useEffect(() => {
    showLatest(scrollMotion());
  }, [messages, busy, slowReply]);
  // The chat frame loads while the panel is closed, so the conversation (a returning visitor's restored history too) is
  // first laid out with no height. When the panel opens, rotates or the on-screen keyboard changes the visible area, the
  // box changes size and the latest message is put back in view, at once, unless the visitor had scrolled up.
  useEffect(() => {
    const box=historyRef.current;if(!box||typeof ResizeObserver!=='function')return undefined;
    let height=box.clientHeight;
    const observer=new ResizeObserver(()=>{if(box.clientHeight===height)return;height=box.clientHeight;if(atLatestRef.current)showLatest('auto');});
    observer.observe(box);
    return ()=>observer.disconnect();
  }, []);
  useEffect(() => {
    if(!busy){setSlowReply(false);return undefined;}
    // Build 6.1 sequencing (product owner, 16/12/2026): replaces the line at half a second. The answer is due within 2 s;
    // only when it is not on screen by then does the holding line appear, at the 2 s mark (TEXT_HOLD_AFTER_MS, drawn by
    // 2 s), then change to the next line of the rotation every HOLD_ROTATE_MS (one line at a time, in place, never a
    // repeat) until the answer starts, when it goes at once (showsHoldingLine).
    const pick=()=>{const line=nextHoldingLine(usedHolding.current);usedHolding.current=[...usedHolding.current,line];setHoldingLine(shopTurnRef.current?'Checking with the shop…':onScreenHolding(line));};
    let timer=setTimeout(function hold(){if(!busyRef.current)return;pick();setSlowReply(true);timer=setTimeout(hold,HOLD_ROTATE_MS);},TEXT_HOLD_AFTER_MS);
    return ()=>clearTimeout(timer);
  }, [busy]);

  const cancelAppointmentClose = () => {
    if(appointmentCloseTimer.current)window.clearTimeout(appointmentCloseTimer.current);
    appointmentCloseTimer.current=0;
    setAppointmentClosePending(false);
  };
  const closeChat = () => {
    cancelAppointmentClose();
    voiceStopRef.current?.();
    window.parent.postMessage('detent:close', hostOrigin || window.location.origin);
  };

  const ask = async (text, inputMode = 'text',fieldEdits=undefined,editedVersion=undefined) => {
    if (text.trim().length < (bd?.voiceForm?.active?1:2) || busyRef.current) throw new Error('Please wait for the current answer.');
    cancelAppointmentClose();
    const engaged=markProactiveReply();
    shopTurnRef.current=!!config.commerce?.enabled&&/\b(?:buy|order|basket|price|cost|stock|sell|have you got|do you have|checkout|pay|add|remove)\b/i.test(text);
    busyRef.current = true; setError(''); setBusy(true);
    setMessages(prev=>[...prev,{role:'visitor',content:text}]);
    const sentAt=now();
    try {
      const fn=config.voiceFormsEnabled?'converseWithAgent':'chatWithAgent';
      const request={
        key: workspaceKey, message: text, turnId:createVisitorId(), formVersion:editedVersion??bd?.voiceForm?.version, conversationId: conversationRef.current,testHarness,
        sessionToken: tokenRef.current, hostOrigin, visitorId: visitorId(), inputMode,fieldEdits,pageUrl,
        ...(memoryRef.current ? { memoryToken: memoryRef.current } : {}),
        ...(engaged ? { proactive: { id: engaged.id, route: engaged.route || '' } } : {}),
      };
      // Speed step 1: typed turns ask for the checked answer first; the follow-up arrives a moment later.
      // RC2.1 speed (review F15): and ask for the rest to be pushed down the same reply (push:true), so it is drawn the
      // moment the server has it instead of at the next resend. Without it (older server, a proxy that cut the reply)
      // the rest is collected by resending the turn, exactly as before.
      const pushing=inputMode==='text'&&typeof base44.functions.stream==='function';
      const response = pushing?await base44.functions.stream(fn,{...request,earlyAnswer:true,push:true}):await base44.functions.invoke(fn, inputMode==='text'?{...request,earlyAnswer:true}:request);
      let data = response?.data ?? response;
      let earlyMs=null;
      if(data?.partial){
        conversationRef.current = data.conversationId;
        tokenRef.current = data.sessionToken || tokenRef.current;
        try { sessionStorage.setItem('detent_session_'+workspaceKey,JSON.stringify({id:data.conversationId,token:tokenRef.current})); } catch {}
        // Build 6.1 sequencing: a holding line from the server is not shown as a second hold statement: the chat's own
        // rotating line covers the wait from the 2 s mark. A real early reply is shown as a message.
        if(!data.holding)setMessages(prev=>[...prev,{role:'agent',content:data.answer,early:true}]);
        earlyMs=Math.round(now()-sentAt);
        const early=data,painted=afterPaint();
        const pushed=response?.rest?await response.rest:null;
        const pushedOutcome=pushed?collectedOutcome(pushed.status,pushed.data):undefined;
        const full=pushedOutcome!==undefined?pushedOutcome:await collectTurn(fn,{...request,conversationId:early.conversationId,sessionToken:tokenRef.current});
        // Keep the answer already shown if the rest cannot be collected (for example a newer message replaced it).
        // A holding line ("Let me just check that for you") is never left as the answer: the visitor is told to ask again.
        if(!full){setMessages(prev=>early.holding?[...prev,{role:'agent',content:SLOW_REPLY}]:prev.map(m=>m.early?{...m,early:false}:m));return {...early,partial:false,...(early.holding?{answer:SLOW_REPLY}:{})};}
        data=full;
        await painted;
        setMessages(prev=>{const next=[...prev];const index=next.findIndex(m=>m.early);if(index>=0)next.splice(index,1);return next;});
      }
      if (data?.error) throw new Error(data.error);
      if(data.knowledgeReview){
        onKnowledgeReview?.();
        setMessages(prev=>[...prev,{role:'agent',content:data.answer}]);
        return data;
      }
      if(data.testTrace)onTestTrace?.({question:text,answer:data.answer,trace:data.testTrace});
      conversationRef.current = data.conversationId;
      tokenRef.current = data.sessionToken || tokenRef.current;
      try { if (data.conversationId) sessionStorage.setItem('detent_session_'+workspaceKey,JSON.stringify({id:data.conversationId,token:tokenRef.current})); } catch {}
      if(!data.silent&&data.answer)setMessages(prev=>[...prev,{role:'agent',content:data.answer,...(data.cards?.length?{cards:data.cards}:{})}]);
      // Build six: the business's next-step message, exactly as written, as its own bubble after the answer.
      if(!data.silent&&data.nextStep?.text)setMessages(prev=>[...prev,{role:'agent',content:data.nextStep.text,nextStep:data.nextStep}]);
      // UX-06: a request to stop also ends voice; the microphone is released and typing still works.
      if(data.stopVoice)voiceStopRef.current?.();
      if(data.liveHandover&&['waiting','live'].includes(data.liveHandover.status))setLive(data.liveHandover);
      setOfferActions(data.liveHandover?.actions||data.contentEmail?.actions||null);
      // Responsiveness dashboard: report when the reply is actually drawn (two frames after it is added). Typed turns
      // only; milliseconds only; a failure is ignored.
      if(inputMode==='text'&&data.messageId&&data.conversationId)reportDisplayed(sentAt,{key:workspaceKey,conversationId:data.conversationId,sessionToken:tokenRef.current,messageId:data.messageId},earlyMs);
      if(data.memoryForgotten){clearMemoryToken(workspaceKey);memoryRef.current='';setRemember(false);}
      setBd(previous=>nextBd(previous,data));
      if(data.commerce)setCommerce(previous=>({...(previous||{}),...data.commerce}));
      setChanging(false);
      if(isConfirmedAppointment(data))setAppointmentClosePending(true);
      return {...data,sessionToken:tokenRef.current};
    } catch (err) {
      if (err?.response?.data?.switchedOff) { switchOff(); throw err; }
      if (err?.response?.status === 403) { conversationRef.current=null;tokenRef.current='';try {sessionStorage.removeItem('detent_session_'+workspaceKey);} catch {} }
      // v0.7 limits: messages sent faster than a person types are slowed down politely, with the enquiry form, never a bare error.
      if (err?.response?.data?.rateLimited) { setMessages(prev=>[...prev,{role:'agent',content:err.response.data.error}]); if(err.response.data.offerEnquiry)setDetailsOffer(true); throw err; }
      setError(err?.response?.data?.error || err?.message || 'Something went wrong. Please try again.');
      throw err;
    } finally { busyRef.current=false;setBusy(false); }
  };
  const {voiceProvider,voiceReady}=config;
  // v0.7 limits: the voice call's two-minute warning and its graceful end appear in the chat; at the end the visitor can
  // carry on typing (the same conversation) or leave their details. A full voice capacity offers typed chat at once.
  const voiceNotice = notice => {
    if (!notice?.text || noticesRef.current.has(notice.id || notice.text)) return;
    noticesRef.current.add(notice.id || notice.text);
    setMessages(prev => [...prev, { role: 'agent', content: notice.text }]);
    if (notice.kind === 'time_up') { setDetailsOffer(true); setError(''); try { questionRef.current?.focus({ preventScroll: true }); } catch { /* focus is optional */ } }
  };
  // Cards (2026-12-09): Add to basket and No thanks on a card use the shop panel's own endpoint, tools and basket.
  const cardTool=async(name,args)=>{
    const conversationId=conversationRef.current,sessionToken=tokenRef.current;if(!conversationId)return null;
    const response=await base44.functions.invoke('shopWithAgent',{action:'tool',tool:name,args,key:workspaceKey,hostOrigin,conversationId,sessionToken,inputMode:voiceActive?'voice':'text'}).catch(e=>({data:e?.response?.data||{error:'The shop could not be reached.'}}));
    const data=response?.data??response;
    if(data?.commerce)setCommerce(data.commerce);
    return data?.result||(data?.error?{ok:false,message:data.error}:null);
  };
  const voiceBusy = message => { setError(''); setMessages(prev => [...prev, { role: 'agent', content: message }]); try { questionRef.current?.focus({ preventScroll: true }); } catch { /* focus is optional */ } };
  const standardVoice = useVoiceConversation({workspaceKey,hostOrigin,onTranscript:text=>ask(text,'voice'),onVisitorSpeech:cancelAppointmentClose,onError:showError,onNotice:voiceNotice,callMinutes:config.voiceCallMinutes});
  // CH06: after a handover the transcript and request state come from the server, including any reply to the
  // last spoken turn that finished while switching.
  const applyHandover=data=>{
    if(!data?.messages)return;
    setMessages([...opening(),...data.messages.map(withoutSources),...(data.confirmation?[{role:'agent',content:data.confirmation}]:[])]);
    setBd(previous=>previous?.state==='requested'?previous:data.bd||null);
    if(data.handover?.recoverable)setError('Your last spoken request is still being finished. It will appear here shortly.');
    if(data.handover?.recoverable&&conversationRef.current)window.setTimeout(()=>{base44.functions.invoke('resumeConversation',{key:workspaceKey,conversationId:conversationRef.current,sessionToken:tokenRef.current,hostOrigin}).then(({data:later})=>{if(later?.messages){setMessages([...opening(),...later.messages]);setBd(previous=>previous?.state==='requested'?previous:later.bd||null);setError('');}}).catch(()=>{});},4000);
  };
  const liveVoice=useLiveVoiceConversation({workspaceKey,voiceProvider,onError:showError,onHandover:applyHandover,onNotice:voiceNotice,onVoiceBusy:voiceBusy,
    session:()=>({key:workspaceKey,hostOrigin,conversationId:conversationRef.current,sessionToken:tokenRef.current,visitorId:visitorId(),testHarness,...(memoryRef.current?{memoryToken:memoryRef.current}:{})}),
    onSession:data=>{conversationRef.current=data.conversationId;tokenRef.current=data.sessionToken;try{sessionStorage.setItem('detent_session_'+workspaceKey,JSON.stringify({id:data.conversationId,token:data.sessionToken}));}catch{}},
    onVisitorSpeech:cancelAppointmentClose,
    onTurn:({question,reply,interrupted})=>{
      cancelAppointmentClose();markProactiveReply();
      if(!interrupted)setError('');
      if(reply.testTrace)onTestTrace?.({question,answer:reply.answer,trace:reply.testTrace});
      // CH07: an interrupted answer is stale and is not shown as current; a confirmed request receipt still is.
      const receipt=interrupted&&(isConfirmedAppointment(reply)||reply.bd?.voiceForm?.phase==='complete'||reply.bd?.requestSaved)?(reply.bd?.voiceForm?.receipt?.message||reply.answer):'';
      // 6.1.1: a closing message the server joined to the spoken confirmation is still shown as its own bubble.
      const said=replyBubbles(reply);
      setMessages(previous=>[...previous,{role:'visitor',content:question},...(!interrupted?[{role:'agent',content:said.answer,...(reply.cards?.length?{cards:reply.cards}:{})}]:receipt?[{role:'agent',content:receipt}]:[]),
        ...(!interrupted&&reply.nextStep?.text?[{role:'agent',content:reply.nextStep.text,nextStep:reply.nextStep}]:[]),...(!interrupted?closingBubble(previous,said.closing):[])]);
      if(!interrupted&&reply.knowledgeReview)onKnowledgeReview?.();
      // UX-06: after the spoken "I'll stop here", voice ends and the conversation carries on in text.
      if(!interrupted&&reply.stopVoice)window.setTimeout(()=>{void liveVoice.handover();},4000);
      if(reply.commerce)setCommerce(previous=>({...(previous||{}),...reply.commerce}));
      if((!interrupted||isConfirmedAppointment(reply))&&!reply.retryable&&!reply.knowledgeReview){
        setBd(previous=>nextBd(previous,reply));
        if(!interrupted&&isConfirmedAppointment(reply))setAppointmentClosePending(true);
      }
    },
  });
  const naturalVoice=!!config.liveVoiceEnabled;
  const voice=naturalVoice?liveVoice:standardVoice;
  const voiceActive=voice.phase!=='idle';
  useEffect(()=>{if(voiceActive&&focusEndVoiceRef.current){focusEndVoiceRef.current=false;try{endVoiceRef.current?.focus?.({preventScroll:true});}catch{}}},[voiceActive]);
  voiceStopRef.current=voice.stop;
  // Spec v3.2 C1: while a voice call is open, check the switch every VOICE_SWITCH_CHECK_MS (fresh, never cached).
  useEffect(()=>{
    if(!voiceActive||switchedOff||typeof fetch!=='function')return undefined;
    let stopped=false;
    // The same answer carries the saved colour and logo, so a call also picks up new branding (no extra request).
    const check=()=>fetch('/api/widget-config?fresh=1&key='+encodeURIComponent(workspaceKey),{cache:'no-store',credentials:'omit'}).then(response=>response.ok?response.json():null).then(data=>{if(stopped)return;if(data?.status==='off')switchOff();else setBranding(current=>mergeBranding(current,data));}).catch(()=>{});
    const timer=setInterval(check,VOICE_SWITCH_CHECK_MS);
    return ()=>{stopped=true;clearInterval(timer);};
  },[voiceActive,switchedOff,workspaceKey]);
  useEffect(()=>{
    if(!framed||testHarness||!appointmentClosePending||busy||!['idle','listening'].includes(voice.phase))return;
    appointmentCloseTimer.current=window.setTimeout(()=>{
      appointmentCloseTimer.current=0;
      setAppointmentClosePending(false);
      voiceStopRef.current?.();
      window.parent.postMessage('detent:close',hostOrigin||window.location.origin);
    },APPOINTMENT_CLOSE_DELAY_MS);
    return ()=>{
      window.clearTimeout(appointmentCloseTimer.current);
      appointmentCloseTimer.current=0;
    };
  },[appointmentClosePending,busy,framed,hostOrigin,testHarness,voice.phase,workspaceKey]);
  useEffect(()=>{
    if(!framed||testHarness)return;
    const pause=event=>{
      // Spec v3.2 C1: the embed script saw the switch go off while this chat is open. The chat confirms it with a fresh
      // check (a page cannot switch a working chat off) and then shows the switched-off line without waiting for a message.
      if(event.source===window.parent&&event.origin===(hostOrigin||window.location.origin)&&event.data==='detent:off'&&typeof fetch==='function'){
        fetch('/api/widget-config?fresh=1&key='+encodeURIComponent(workspaceKey),{cache:'no-store',credentials:'omit'}).then(response=>response.ok?response.json():null).then(data=>{if(data?.status==='off')switchOff();}).catch(()=>{});
        return;
      }
      // v0.7 accessibility (H1): the embed script opened the chat; focus goes to the open form's heading, or else the question box.
      if(event.source===window.parent&&event.origin===(hostOrigin||window.location.origin)&&event.data==='detent:focus'){
        const target=document.querySelector('[data-step-heading]')||questionRef.current;
        target?.focus?.({preventScroll:true});
        revealFocus();
        return;
      }
      if(event.source===window.parent&&event.origin===(hostOrigin||window.location.origin)&&event.data?.type==='detent:size-state'){
        // Build six: mobile is true when the launcher shows the chat full screen on a phone (under 700px wide).
        setSize({available:event.data.available===true,expanded:event.data.available===true&&event.data.expanded===true,mobile:event.data.mobile===true});
        return;
      }
      if(event.source===window.parent&&event.origin===(hostOrigin||window.location.origin)&&event.data==='detent:pause'){
        window.clearTimeout(appointmentCloseTimer.current);
        appointmentCloseTimer.current=0;
        setAppointmentClosePending(false);
      }
    };
    // On a very short sheet the focused field can be below what is visible: scroll the chat itself (never the shop's
    // page or the panel, which scrollIntoView would also move) just far enough to show it. Checked again whenever the
    // chat's visible area changes (the panel opening, the on-screen keyboard, turning the device), because the frame
    // learns its new size only after the open message has arrived, and whenever focus moves (the chat focuses the box
    // without scrolling in several places).
    const revealFocus=()=>{const field=document.activeElement,page=field?.closest?.('.kb-widget');if(!page)return;const below=field.getBoundingClientRect().bottom-page.getBoundingClientRect().bottom;if(below>0)page.scrollTop+=below+8;};
    window.addEventListener('message',pause);
    // Ask the embed code for the panel size state now that this chat is listening (it is sent again on every change).
    try{window.parent.postMessage('detent:size-ready',hostOrigin||window.location.origin);}catch{}
    window.addEventListener('resize',revealFocus);
    document.addEventListener('focusin',revealFocus);
    return ()=>{window.removeEventListener('message',pause);window.removeEventListener('resize',revealFocus);document.removeEventListener('focusin',revealFocus);};
  },[framed,hostOrigin,testHarness,workspaceKey]);
  // H1: if the page opened the chat while it was still loading, the focus request came too early; the frame has focus,
  // so the open form's heading or the question box takes it once the chat is ready (and whenever focus lands on nothing).
  useEffect(()=>{
    if(!framed||testHarness||typeof document==='undefined')return undefined;
    const take=()=>{const active=document.activeElement;if(!active||active===document.body)(document.querySelector('[data-step-heading]')||questionRef.current)?.focus?.({preventScroll:true});};
    if(document.hasFocus?.())take();
    window.addEventListener('focus',take);
    return ()=>window.removeEventListener('focus',take);
  },[framed,testHarness]);
  // Keyboard: Escape anywhere in the chat closes it, as it does on the page; the embed script returns focus to the button.
  useEffect(()=>{
    if(!framed||testHarness||typeof document==='undefined')return undefined;
    const escape=event=>{if(event.key==='Escape'&&!event.defaultPrevented)closeChat();};
    document.addEventListener('keydown',escape);
    return ()=>document.removeEventListener('keydown',escape);
  },[framed,hostOrigin,testHarness]);
  askRef.current=ask;
  // v0.7 accessibility (H2): when a reply finishes, focus that was dropped (a button that was disabled or replaced while the
  // chat worked) goes back to the question box. A form step that has taken focus for its heading keeps it.
  const wasBusy=useRef(false);
  useEffect(()=>{
    if(busy){wasBusy.current=true;return;}
    if(!wasBusy.current||testHarness||typeof document==='undefined')return;
    wasBusy.current=false;
    const active=document.activeElement;
    if(document.hasFocus?.()&&(!active||active===document.body||active===questionRef.current))questionRef.current?.focus?.({preventScroll:true});
  },[busy,testHarness]);
  useEffect(()=>{
    if(testHarness)return undefined;
    return listenProactive({hostOrigin,
      onEvent:(event,data)=>recordProactive(workspaceKey,hostOrigin,event,data),
      onOpen:info=>{
        proactiveRef.current={...info,replied:false,lead:false};
        if(info.text)setMessages(previous=>[...previous,{role:'agent',content:info.text}]);
        // A voice invitation only points to the voice button. The microphone starts when the visitor presses it.
        if(info.voice)setVoiceInvite(true);
        if(info.reply&&!busyRef.current)askRef.current?.(info.reply).catch(()=>{});
      }});
  },[hostOrigin,testHarness,workspaceKey]);
  useEffect(()=>{
    const engaged=proactiveRef.current;
    if(engaged&&!engaged.lead&&leadSaved(bd)){engaged.lead=true;recordProactive(workspaceKey,hostOrigin,'lead',engaged);}
  },[bd,hostOrigin,workspaceKey]);
  const handoffReady=bd?.detailsRequired&&(!config.guidedHandoffEnabled||bd.qualifiedForHandoff===true);
  const voiceLabels={switching:'Switching to text…',starting:'Starting microphone…',listening:'Listening: speak, then pause',transcribing:'Transcribing your question…',thinking:'Working on your answer…',preparing:'Preparing the spoken reply…',speaking:'Speaking: AI-generated voice'};
  const send = async event => {
    event.preventDefault();const text=input.trim();if(text.length<(bd?.voiceForm?.active?1:2)||busy||voiceActive||switchedOff)return;
    setInput('');fitQuestion(questionRef.current,true);try {await ask(text);} catch {setInput(text);}
  };
  // Unticking or "Forget me" removes the token from this device first, then asks the server to forget it and reports what happened.
  const forgetMe = async () => {
    const token=memoryRef.current;
    clearMemoryToken(workspaceKey);memoryRef.current='';setRemember(false);
    try {
      const { data } = await base44.functions.invoke('manageVisitorMemory',{action:'forget',key:workspaceKey,hostOrigin,memoryToken:token||undefined,conversationId:conversationRef.current,sessionToken:tokenRef.current});
      if (data?.error) throw new Error(data.error);
      setMemoryNote(data?.message||'This device no longer remembers you.');
    } catch (err) {
      setMemoryNote('This device no longer holds your memory key, but the assistant could not confirm it has forgotten you. Please try Forget me again later.');
    }
  };
  const toggleRemember = event => {
    if (event.target.checked) {
      const token=createMemoryToken(workspaceKey);
      memoryRef.current=token;setRemember(!!token);
      setMemoryNote(token?'This device will remember what you asked about for the business’s retention period.':'This browser does not allow saving, so nothing will be remembered.');
    } else void forgetMe();
  };
  // UX-06 and LEAD-05: one server decision (manageCallbacks personRequest) asks a live team member to join when one is
  // available in opening hours, and otherwise opens the callback or booking route; a conversation is started first if
  // the visitor has not typed anything yet.
  const requestPerson = async () => {
    if(busyRef.current)return;
    cancelAppointmentClose();setError('');
    if(voiceActive){if(naturalVoice)await liveVoice.handover().catch(()=>{});else voice.stop();}
    busyRef.current=true;setBusy(true);
    try {
      if(!conversationRef.current){
        const {data}=await base44.functions.invoke('manageCallbacks',{action:'start',key:workspaceKey,hostOrigin});
        conversationRef.current=data.conversationId;tokenRef.current=data.sessionToken;
        try{sessionStorage.setItem('detent_session_'+workspaceKey,JSON.stringify({id:data.conversationId,token:data.sessionToken}));}catch{}
      }
      const {data}=await base44.functions.invoke('manageCallbacks',{action:'personRequest',key:workspaceKey,hostOrigin,conversationId:conversationRef.current,sessionToken:tokenRef.current,channel:'text'});
      if(data?.error)throw new Error(data.error);
      setMessages(prev=>[...prev,{role:'agent',content:data.message}]);
      // A team member is joining (live handover): show the waiting notice and poll for them instead of the callback form.
      if(data.route==='live_handover'&&data.handover){setLive(data.handover);setSlot(null);setChanging(false);}
      else {setSlot(null);setChanging(false);setPersonOpen(true);}
    } catch (err) {
      setError(err?.response?.data?.error||err?.message||'A person could not be requested just now. Please try again.');
    } finally {busyRef.current=false;setBusy(false);}
  };
  const cancelAppointment = async () => {
    const booking = bd?.booking;
    if (!booking) return;
    setError('');
    try {
      const { data } = await base44.functions.invoke('calendarBooking', { action:'cancel', key:workspaceKey, hostOrigin, bookingId:booking.id, leadId:booking.lead_id||'', conversationId:conversationRef.current, sessionToken:tokenRef.current });
      if (data?.error) throw new Error(data.error);
      setBd(null);
      setMessages(prev=>[...prev,{role:'agent',content:data.message||'Your appointment is cancelled.'}]);
    } catch (err) {
      setError(err?.response?.data?.error || err?.message || 'That appointment could not be cancelled. Please try again.');
    }
  };

  // Start a new conversation and Privacy and memory: shown under the chat, or in "More" on short screens (H4).
  const newConversation=extra=><button type="button" disabled={busy || voiceActive} className={cn('min-h-[24px] text-left text-xs text-muted-foreground underline disabled:opacity-50',extra)} onClick={()=>{cancelAppointmentClose();conversationRef.current=null;tokenRef.current='';try{sessionStorage.removeItem('detent_session_'+workspaceKey);}catch{}setMessages(opening());setBd(null);setCommerce(null);setLive(null);setOfferActions(null);liveAfterRef.current='';setSlot(null);setChanging(false);setPersonOpen(false);setError('');onNewConversation?.();}}>Start a new conversation</button>;
  const privacyMemoryBody=<>
          <label className="mt-1 flex min-h-[24px] items-start gap-2"><input type="checkbox" checked={remember} onChange={toggleRemember} className="mt-0.5 h-4 w-4 shrink-0"/><span>Remember this conversation on this device</span></label>
          <p className="mt-1 text-sm">Off unless you tick it. When on, a random key is saved in this browser so a later conversation can recall what you asked about and your preferred time and meeting format. Contact details and budgets are never recalled, except your first name, which this business’s welcome messages may use. Memory ends when this business’s retention period for the earlier conversation ends, or when you choose Forget me or type “forget me”.</p>
          {remember && <button type="button" className="mt-1 min-h-[24px] underline" onClick={()=>{void forgetMe();}}>Forget me</button>}
          {memoryNote && <p role="status" className="mt-1">{memoryNote}</p>}
        </>;
  const privacyMemory=extra=>!testHarness && <details className={cn('text-xs text-muted-foreground',extra)}><summary className="cursor-pointer py-1">Privacy and memory</summary>
          {privacyMemoryBody}
        </details>;
  const voicePrivacyText=<>{voiceProvider?.startsWith('elevenlabs')?'ElevenLabs processes speech input and generates the spoken voice.':'OpenAI processes speech input and generates the spoken voice.'} Engage handles answers and actions using this business’s approved knowledge and settings. Engage saves text conversations and keeps audio out of conversation history. Sessions last up to fifteen minutes. You can restart voice to continue an unfinished request.</>;
  const VOICE_NOTICE_KEY='detent_voice_notice_'+workspaceKey;
  const voiceNoticeSeen=()=>{try{return sessionStorage.getItem(VOICE_NOTICE_KEY)==='1';}catch{return false;}};
  // Build six speed: the press is marked for the start-up timing (liveVoice.js VOICE_START_MARK), and switching a typed
  // conversation to voice runs alongside the microphone and connection setup instead of before it.
  const startVoice=async()=>{try{performance.clearMarks?.(VOICE_START_MARK);performance.mark?.(VOICE_START_MARK);}catch{}unlockAudio({recording:true});cancelAppointmentClose();setError('');askForMic();
    const switching=naturalVoice&&conversationRef.current?base44.functions.invoke('switchConversationMode',{to:'voice',key:workspaceKey,hostOrigin,conversationId:conversationRef.current,sessionToken:tokenRef.current}).catch(()=>{}):null;
    if(naturalVoice)liveVoice.start(switching);else voice.start();};
  // The microphone button: on an insecure page nothing can start; the first time in this session the voice privacy
  // notice opens instead (the microphone is not requested); after that it starts voice straight away.
  const pressMic=async()=>{if(insecurePage()){voiceBusy(VOICE_NEEDS_HTTPS);return;}if(!voiceNoticeSeen()){setPrivacyOpen('voice');return;}await startVoice();};
  // Build 6.1: not awaited, so the microphone is still requested inside the tap (iPad and iPhone).
  const askForMic=()=>{void micPermission().then(state=>{if(state==='prompt')voiceNotice({id:'mic-prompt',text:MIC_ASK});});};
  // After Continue and start voice the notice closes: focus goes to the microphone button at once (not to the page
  // body), then to End voice as soon as the call is on. Never scrolls (preventScroll).
  // Build six: with voice ready there are two voice buttons, the labelled one above the conversation's actions and,
  // on short screens only (where the labelled one is hidden), the microphone beside Send. Focus goes to the one shown.
  const voiceButton=()=>{const big=micButtonRef.current;return big&&big.offsetParent===null&&micIconRef.current?micIconRef.current:big||micIconRef.current;};
  const continueVoice=async()=>{try{sessionStorage.setItem(VOICE_NOTICE_KEY,'1');}catch{}setPrivacyOpen('');focusEndVoiceRef.current=true;try{voiceButton()?.focus?.({preventScroll:true});}catch{}await startVoice();};
  const closePrivacy=()=>{const back=privacyOpen==='voice'?voiceButton():privacyButtonRef.current;setPrivacyOpen('');try{back?.focus?.({preventScroll:true});}catch{}};
  const hasPrivacy=!testHarness||(config.voiceEnabled&&!switchedOff);
  const voicePrivacySection=<section aria-labelledby="kb-voice-privacy-title" className="text-xs text-muted-foreground"><h3 id="kb-voice-privacy-title" className="py-1 font-medium text-foreground">Voice privacy</h3><p className="mt-1">{voicePrivacyText}</p></section>;
  const privacyPanel=privacyOpen&&hasPrivacy&&<div id="kb-privacy-panel" role="dialog" aria-modal="false" aria-labelledby="kb-privacy-title" data-privacy-panel={privacyOpen==='voice'?'voice':'open'}
    onKeyDown={event=>{if(event.key==='Escape'){event.preventDefault();closePrivacy();}}}
    className="kb-privacy absolute inset-x-2 bottom-full z-30 mb-1 max-h-[min(70vh,30rem)] space-y-3 overflow-y-auto overscroll-contain rounded-md border border-border bg-background p-3 shadow-md">
    <div className="flex items-start justify-between gap-2"><h2 id="kb-privacy-title" ref={privacyHeadingRef} tabIndex={-1} className="text-sm font-semibold outline-none">{privacyOpen==='voice'?'Before you start voice':'Privacy'}</h2>
      <button type="button" aria-label="Close privacy" onClick={closePrivacy} className="-mr-1 -mt-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground"><X className="h-4 w-4" aria-hidden="true"/></button></div>
    {privacyOpen==='voice'&&config.voiceEnabled&&<div data-voice-notice="" className="space-y-2">{voicePrivacySection}
      <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={busy || !voiceReady} onClick={()=>{void continueVoice();}} className="flex min-h-[32px] items-center gap-2 rounded-sm bg-primary px-3 py-1.5 text-xs text-primary-foreground disabled:opacity-50"><Mic className="h-4 w-4" aria-hidden="true"/>Continue and start voice</button>
      <button type="button" onClick={closePrivacy} className="min-h-[24px] text-xs underline">Not now</button></div></div>}
    {!testHarness&&<section aria-labelledby="kb-privacy-memory-title" className="text-xs text-muted-foreground"><h3 id="kb-privacy-memory-title" className="py-1 font-medium text-foreground">Privacy and memory</h3>{privacyMemoryBody}</section>}
    {privacyOpen!=='voice'&&config.voiceEnabled&&!switchedOff&&voicePrivacySection}
    <p className="text-xs text-muted-foreground" data-ico-registration="">{ICO_LINE}</p>
  </div>;

  return (
    // Build five: the business's colour reaches every button, the visitor's messages, focus rings and links through the
    // --primary, --ring and --kb-* variables (branding.js widgetTheme, branding.css).
    <div className={cn('kb-branded flex h-full flex-col bg-background',theme.edge&&'kb-pale')} style={theme.style} data-accent={theme.accent} data-accent-fallback={theme.fallback?'true':undefined} data-accent-adjusted={theme.adjusted?'true':undefined} data-banner={theme.banner?theme.banner.fill:undefined} data-chat-background={theme.chat.requestedBackground||undefined} data-chat-text={theme.chat.custom?theme.chat.text:undefined} data-mobile-full={size.mobile?'':undefined}>
      {/* The header stays at the top of the chat's scrolling page (sticky, opaque), so on a very short sheet that scrolls
          the "AI assistant" disclosure is still on screen (audit, 09/12). Build six: with a banner colour the header is
          filled with it and its text and icons use the banner text colour (branding.css [data-banner]). */}
      <header style={{borderTop:'3px solid '+(theme.banner?.fill || theme.requested || theme.accent)}} className="kb-head sticky top-0 z-10 flex items-center gap-3 border-b border-border bg-background px-4 py-3">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary font-heading text-sm font-semibold text-primary-foreground">
          {/* A business logo that fails to load (moved, deleted, blocked) falls back to the default avatar, as the launcher does. */}
          {<img src={logo} alt="" data-header-logo="" onError={logoFailed} className="h-9 w-9 rounded-full bg-white object-contain"/>}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-heading text-sm font-semibold leading-tight text-foreground">{config.agentName}</p>
          {/* Only the business name may be cut short: "AI assistant" is never truncated (audit, 09/12). */}
          <p className="flex min-w-0 text-xs text-muted-foreground" data-ai-disclosure="">
            <span className="min-w-0 truncate">{config.businessName}</span><span className="shrink-0 whitespace-nowrap">{'\u00a0· AI assistant'}</span>
          </p>
        </div>
        {/* Short screens only (H4): Start a new conversation and Privacy and memory move here, so the question box stays in view. */}
        <details className="kb-short-only relative text-xs text-muted-foreground">
          <summary className="cursor-pointer rounded-sm px-2 py-1">More</summary>
          <div className="absolute right-0 top-full z-20 mt-1 w-64 space-y-2 rounded-md border border-border bg-background p-3 shadow-md">
            {newConversation('')}
            {privacyMemory('')}
          </div>
        </details>
        {framed && !testHarness && size.available && (
          <button
            type="button"
            aria-label={size.expanded?'Return to normal size':'Expand chat'}
            title={size.expanded?'Return to normal size':'Expand chat'}
            data-expand-chat=""
            onClick={()=>window.parent.postMessage({type:'detent:size',expanded:!size.expanded},hostOrigin||window.location.origin)}
            className="kb-close flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {size.expanded?<Minimize2 className="h-4 w-4" aria-hidden="true"/>:<Maximize2 className="h-4 w-4" aria-hidden="true"/>}
          </button>
        )}
        {framed && (
          <button
            type="button"
            aria-label="Close chat"
            title="Close chat"
            data-close-chat=""
            onClick={closeChat}
            className="kb-close -mr-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            {/* Build six: full screen on a phone the X is the way back to the page: 44px, in the banner's text colour (branding.css). */}
            <X className="h-4 w-4" aria-hidden="true"/>
          </button>
        )}
      </header>

      {/* Chat history: always shows a scrollbar on the right (desktop browsers) so the visitor can scroll back; min-h-0
          lets it scroll inside the chat window instead of stretching it. On iPad and iPhone the bar shows while
          swiping, and "Back to latest" appears whenever the visitor has scrolled up. */}
      {/* v0.7 polish D9: a minimum height keeps the history (and "Back to latest") visible on a phone when a form is open; never below 96px (accessibility H4). */}
      <div className="relative min-h-[max(96px,min(160px,22vh))] flex-1">
      <div ref={historyRef} role="log" aria-live="polite" aria-label="Conversation" onScroll={event=>{const box=event.currentTarget;if(!box.clientHeight)return;const up=box.scrollHeight-box.scrollTop-box.clientHeight>80;atLatestRef.current=!up;setScrolledUp(up);}} className="kb-scroll kb-history h-full space-y-4 overflow-y-scroll overscroll-contain px-4 py-4">
        {messages.map((message, index) => (
          <div key={index} className={message.role === 'visitor' ? 'flex justify-end' : 'flex items-start justify-start gap-2'}>
            {/* Build five: the business logo beside each of the assistant's messages (decorative: the log already says who
                is speaking). A live team member's message keeps its own look, with their name and no logo. */}
            {showsLogo(message) && <img src={logo} alt="" aria-hidden="true" data-message-logo="" onError={logoFailed} className="mt-0.5 h-7 w-7 shrink-0 rounded-full border border-border bg-white object-contain"/>}
            <div className="min-w-0 max-w-[86%]">
              <div
                className={cn(
                  'whitespace-pre-wrap rounded-lg px-3.5 py-2.5 text-sm leading-relaxed',
                  message.role === 'visitor'
                    ? 'rounded-br-sm bg-primary text-primary-foreground'
                    : 'rounded-bl-sm bg-muted text-foreground'
                )}
              >
                {message.author&&<span className="mb-0.5 block text-xs font-medium text-muted-foreground">{message.author}</span>}
                {message.nextStep?<NextStepText text={message.content} step={message.nextStep} workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})}/>:message.role==='agent'&&!message.author&&/https?:\/\//i.test(String(message.content||''))?<NextStepText text={message.content}/>:emailDisplay(message.content,message.role==='visitor'&&/email address/i.test(messages[index-1]?.content||'')&&!/\b(?:name|phone|telephone|mobile)\b/i.test(messages[index-1]?.content||''))}
              </div>
              {message.cards?.length>0&&<ChatCards cards={message.cards} disabled={switchedOff} onTool={cardTool}/>}
            </div>
          </div>
        ))}

        {/* L8: no live region of its own: the conversation log around it already announces it once, as it appears. */}
        {showsHoldingLine({busy,restoring,slowReply,messages}) && (
          <div data-holding="" className="flex items-start gap-2">
            <img src={logo} alt="" aria-hidden="true" data-message-logo="" onError={logoFailed} className="mt-0.5 h-7 w-7 shrink-0 rounded-full border border-border bg-white object-contain"/>
            <div className="flex max-w-[85%] items-center gap-2 rounded-lg bg-muted px-3 py-2 text-sm">
              <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> {restoring?'Restoring your conversation…':holdingLine}
            </div>
          </div>
        )}
      </div>
      {scrolledUp && <button type="button" onClick={()=>showLatest(scrollMotion())} className="absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full border border-border bg-background px-3 py-1 text-xs text-muted-foreground shadow-sm hover:text-foreground">Back to latest</button>}
      </div>

      {live&&['waiting','live'].includes(live.status)&&<p role="status" aria-live="polite" className="mx-4 mb-2 rounded-sm border border-border bg-muted/40 px-3 py-2 text-xs">{live.status==='live'?(live.personName||'A member of the team')+' from the team has joined this chat. The assistant will stay quiet until they hand back.':'Waiting for a member of the team to join. If nobody is free in a moment, I’ll offer you a callback instead.'}</p>}
      {offerActions?.length>0&&!busy&&<div role="group" aria-label="Suggested replies" className="flex flex-wrap gap-2 px-4 pb-2">{offerActions.map(action=><button key={action} type="button" disabled={voiceActive} className="rounded-full border border-border px-3 py-1 text-xs hover:bg-muted disabled:opacity-50" onClick={()=>{setOfferActions(null);ask(action).catch(()=>{});}}>{action}</button>)}</div>}
      {commerce?.enabled && <ShopPanel commerce={commerce} workspaceKey={workspaceKey} hostOrigin={hostOrigin} inputMode={voiceActive?'voice':'text'} disabled={busy} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})} onChange={setCommerce} onMessage={content=>setMessages(prev=>prev[prev.length-1]?.content===content?prev:[...prev,{role:'agent',content}])}/>}
      {/* Build six (voice prominence): with voice on and ready, a labelled button in the brand colours sits above the
          actions, full width and at least 44px tall, so visitors see it without scrolling. The first press opens the
          voice privacy notice as before. Short screens hide it and keep the microphone beside Send (branding.css). */}
      {config.voiceEnabled && !switchedOff && !voiceActive && voiceReady && <div className="kb-voice-start mx-4 mb-2">
        <button type="button" ref={micButtonRef} title="Start voice conversation" data-voice-button="" disabled={busy || !voiceReady} onClick={pressMic}
          className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        ><Mic className="h-4 w-4 shrink-0" aria-hidden="true"/>Start voice conversation</button>
      </div>}
      {/* Folded footer: Talk to a person and Start a new conversation share one row. */}
      <div className="kb-actions mx-4 mb-2 flex flex-wrap items-center gap-x-4 gap-y-1" data-chat-actions="">
      <button type="button" disabled={busy || switchedOff || personOpen || bd?.state==='requested' || ['waiting','live'].includes(live?.status)} aria-label="Talk to a person" className="rounded-sm border border-border px-3 py-1.5 text-xs disabled:opacity-50" onClick={()=>{void requestPerson();}}>Talk to a person</button>
      {newConversation('kb-short-hide')}
      </div>
      {/* v0.7 polish D9: request and booking forms scroll inside at most 45% of the screen, so on a 390x844 phone the
          chat history above them keeps its height instead of collapsing under the header. */}
      <div className="max-h-[45vh] min-h-0 shrink overflow-y-auto overscroll-contain" data-testid="chat-forms">
      {personOpen
        ? <div aria-label="Talk to a person"><BdCallbackForm workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})} onDone={(confirmation,closing)=>{setPersonOpen(false);setBd(previous=>({...(previous||{}),state:'requested',detailsRequired:false}));setMessages(prev=>[...prev,{role:'agent',content:confirmation},...closingBubble(prev,closing)]);}}/><button type="button" className="min-h-[24px] px-4 pb-2 text-left text-xs text-muted-foreground underline" onClick={()=>setPersonOpen(false)}>Not now, keep chatting</button></div>
        : <>
      {bd?.booking && !slot && !changing && !(bd?.state==='finding_time') && (
        <BdBookingStatus booking={bd.booking} busy={busy||voiceActive} onChange={()=>setChanging(true)} onCancel={cancelAppointment}/>
      )}
      {bd?.bookingLink?.url
        ? <BookingLinkButton link={bd.bookingLink} workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})}/>
        : config.voiceFormsEnabled&&bd?.voiceForm?.active
        ? <ConversationForm onEdit={async (fields,version)=>{if(busyRef.current)throw Error('Please wait for the current reply.');if(naturalVoice&&voiceActive){busyRef.current=true;setBusy(true);try{await liveVoice.edit(fields,version);}finally{busyRef.current=false;setBusy(false);}}else await ask('Updated details using the on-screen editor.','text',fields,version);}} form={bd.voiceForm} voiceActive={voiceActive} busy={busy} onType={()=>voice.stop()} onAnswer={async text=>{if(busyRef.current)return;if(naturalVoice&&voiceActive){busyRef.current=true;setBusy(true);setError('');try{await liveVoice.answer(text,bd.voiceForm.version);}catch(err){setError(err?.response?.data?.error||err?.message||'Please try that choice again.');}finally{busyRef.current=false;setBusy(false);}}else{if(voiceActive)voice.stop();ask(text).catch(()=>{});}}}/>
        : slot
        ? <BdBookingReview bd={bd} slot={slot} collectedFields={bd?.collectedFields||config.collectedFields||[]} workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})} onBack={()=>setSlot(null)} onDone={(confirmation,closing)=>{setSlot(null);setBd(null);setMessages(prev=>[...prev,{role:'agent',content:confirmation},...closingBubble(prev,closing)]);}}/>
        : (changing || (bd?.calendar?.live && bd?.state==='finding_time'))
          ? <BdAvailability bd={bd} workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})} busy={busy||voiceActive} onPick={picked=>{setChanging(false);setSlot({...picked,timezone:bd?.booking?.timezone||picked.timezone||''});}} onCancelBooking={cancelAppointment}/>
          : handoffReady&&(bd.enquiryOnly||bd.requestType==='appointment'&&!bd.bookable)
            ? <div onFocusCapture={()=>{if(voiceActive)voice.stop();}}><EnquiryForm autoOpen requestType="booking" kind={bd.requestType==='callback'?'callback':'appointment'} prefill={bd?.prefill||null} workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})} onDone={(message,closing)=>{setBd(previous=>({...previous,state:'requested',detailsRequired:false}));setMessages(previous=>[...previous,{role:'agent',content:message},...closingBubble(previous,closing)]);}}/></div>
          : handoffReady
            ? <div onFocusCapture={()=>{if(voiceActive)voice.stop();}}><BdCallbackForm appointment={bd.requestType==='appointment'} appointmentType={bd.appointmentType||''} prefill={bd?.prefill||null} workspaceKey={workspaceKey} hostOrigin={hostOrigin} session={()=>({conversationId:conversationRef.current,sessionToken:tokenRef.current})} onDone={(confirmation,closing)=>{setBd(previous=>({...previous,state:'requested',detailsRequired:false}));setMessages(prev=>[...prev,{role:'agent',content:confirmation},...closingBubble(prev,closing)]);}}/></div>
            : <BdPrompt bd={bd} busy={busy||voiceActive} onAnswer={text=>{setBd(null);ask(text).catch(()=>{});}}/>}
        </>}
      </div>
      <form onSubmit={send} className="kb-chat-form relative border-t border-border px-4 py-3">
        {privacyPanel}
        {error && <p role="alert" className="mb-2 text-xs text-rose-600">{error}</p>}
        {/* Voice (folded footer, 9 Dec 2026): while a call is on, its status and controls show here, above the question
            box. Build six: before voice is set up the microphone beside Send says Voice awaiting setup; once it is ready
            the labelled Start voice conversation button above is shown, and the microphone only on short screens. */}
        {config.voiceEnabled && !switchedOff && voiceInvite&&!voiceActive&&<p role="status" className="mb-2 text-xs">Would you rather talk? Press Start voice conversation. Your microphone only turns on when you press it.</p>}
        {config.voiceEnabled && !switchedOff && voiceActive && <section className="kb-voice mb-2 rounded-sm bg-muted/40 px-3 py-2" aria-label="Voice conversation">
        {/* F10 (build six, 15 Dec 2026): the call controls are 44 px touch targets. End voice is a full-width button in
            the chat's brand colours (the accent, contrast-checked in widget-colours.mjs), not a small text link. */}
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-xs"><span className="h-2 w-2 rounded-full bg-emerald-600"/>{voiceLabels[voice.phase]}</p>
        <div className="kb-voice-controls mt-2 flex flex-col gap-2">
          {!naturalVoice&&(voice.phase==='listening'||voice.phase==='speaking')&&<div className="flex gap-2">
          {voice.phase==='listening'&&<button type="button" className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium" onClick={voice.sendNow}>Send now</button>}
          {voice.phase==='speaking'&&<button type="button" className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium" onClick={voice.interrupt}><Volume2 className="h-4 w-4" aria-hidden="true"/>Interrupt</button>}
          </div>}
          <button type="button" ref={endVoiceRef} data-voice-end="" className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition-opacity hover:opacity-90" onClick={naturalVoice?()=>{void liveVoice.handover();}:voice.stop}><Square className="h-4 w-4" aria-hidden="true"/>End voice</button>
        </div>
        {naturalVoice&&voiceActive&&liveVoice.caption&&<p aria-live="off" data-voice-caption="" className="kb-voice-caption mt-2 whitespace-pre-line text-xs text-muted-foreground">{liveVoice.caption.split('\n').map(line=>emailCaption(line,bd?.voiceForm)).join('\n')}</p>}
        </section>}
        {detailsOffer && !personOpen && !voiceActive && <p className="mb-2 flex flex-wrap items-center gap-2 text-xs"><span>Carry on typing below, or</span><button type="button" className="underline" disabled={busy} onClick={()=>{setDetailsOffer(false);void requestPerson();}}>leave your details</button></p>}
        <div className="flex items-end gap-2 rounded-md border border-input px-3 py-2 focus-within:border-foreground focus-within:ring-2 focus-within:ring-[color:var(--kb-focus,#0E1B2A)]">
          {/* The message wraps onto new lines and the box grows upwards as you type (up to about six lines, then it
              scrolls), so the whole message stays visible. Enter sends; Shift+Enter starts a new line. */}
          <textarea
            ref={questionRef}
            rows={1}
            aria-label="Your question"
            // H2: read-only (not disabled) while a reply is on its way, so focus stays in the box; send() refuses to submit meanwhile.
            readOnly={busy || voiceActive}
            aria-disabled={busy || voiceActive || switchedOff ? 'true' : undefined}
            disabled={switchedOff}
            value={input}
            onChange={(event) => {cancelAppointmentClose();setInput(event.target.value);fitQuestion(event.target);}}
            onKeyDown={(event) => {if(event.key==='Enter'&&!event.shiftKey&&!event.nativeEvent?.isComposing){event.preventDefault();event.currentTarget.form?.requestSubmit?.();}}}
            placeholder={config.placeholder || 'Ask a question…'}
            maxLength={1200}
            className="kb-question max-h-36 min-h-[20px] min-w-0 flex-1 resize-none overflow-y-auto bg-transparent text-sm leading-5 outline-none placeholder:text-muted-foreground"
          />
          {config.voiceEnabled && !switchedOff && !voiceActive && <button
            type="button"
            ref={voiceReady?micIconRef:micButtonRef}
            title={voiceReady?'Start voice conversation':'Voice awaiting setup'}
            data-voice-button={voiceReady?'compact':''}
            className={cn('kb-send -my-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40',voiceReady&&'kb-voice-compact')}
            disabled={busy || !voiceReady}
            onClick={pressMic}
          ><Mic className="h-4 w-4" aria-hidden="true"/><span className="sr-only">{voiceReady?'Start voice conversation':'Voice awaiting setup'}</span></button>}
          <button
            type="submit"
            disabled={busy || voiceActive || switchedOff || input.trim().length < (bd?.voiceForm?.active?1:2)}
            aria-label="Send"
            className="kb-send -my-1.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-sm bg-primary text-primary-foreground transition-opacity disabled:opacity-30"
          >
            <ArrowUp className="h-3.5 w-3.5" />
          </button>
        </div>
        {/* One line under the question box (folded footer, 9 Dec 2026). "AI assistant" is always shown, on every screen
            size, as well as in the header. Privacy opens the panel holding Privacy and memory and Voice privacy. */}
        <div className="kb-footline mt-2 flex flex-wrap items-center justify-center gap-x-1.5 gap-y-0.5 text-center text-xs leading-4 text-muted-foreground" data-footer-line="">
          <span>AI assistant</span><span aria-hidden="true">·</span><span>Approved knowledge</span>
          {hasPrivacy&&<><span aria-hidden="true">·</span><button type="button" ref={privacyButtonRef} aria-expanded={!!privacyOpen} aria-controls="kb-privacy-panel" onClick={()=>privacyOpen?closePrivacy():setPrivacyOpen('open')} className="min-h-[20px] rounded-sm underline hover:text-foreground">Privacy</button></>}
          <span aria-hidden="true">·</span><img src="/brand/powered-by-detent-light.svg" alt="Powered by Detent" className="inline-block h-3"/>
        </div>
      </form>
    </div>
  );
}
