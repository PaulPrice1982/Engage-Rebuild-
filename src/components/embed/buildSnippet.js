const DEFAULT_MARK = "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"239 171 597 682\" width=\"14.01\" height=\"16\" role=\"img\" aria-label=\"Detent\"><title>Detent</title><path fill=\"currentColor\" fill-rule=\"evenodd\" d=\"M239 171H495A341 341 0 0 1 495 853H239ZM341 273H495A239 239 0 0 1 495 751H341Z\"/><path fill=\"#F4A23B\" d=\"M249.92 427.40L365.92 537.40A35.0 35.0 0 0 0 414.08 486.60L298.08 376.60A35.0 35.0 0 0 0 249.92 427.40ZM365.92 486.60L249.92 596.60A35.0 35.0 0 0 0 298.08 647.40L414.08 537.40A35.0 35.0 0 0 0 365.92 486.60Z\"/></svg>";
import {detentProactiveRuntime} from '../../lib/proactiveRuntime.js';
const scriptValue=value=>JSON.stringify(value).replace(/</g,'\\u003c');
// v0.7: the snippet also carries the proactive-message runtime (src/lib/proactiveRuntime.js), copied in as text so
// conditions are evaluated on the visitor's page with no extra script request.
// Whole-line comments and indentation are dropped (the runtime has no multi-line strings, so this is safe).
const runtimeSource=()=>String(detentProactiveRuntime).split('\n').map(line=>line.trim()).filter(line=>line&&!line.startsWith('//')).join('\n').replace(/<\//g,'<\\/');
export function buildSnippet(origin, key, colour = '#0E1B2A', logoUrl = '') {
 const safeLogo=scriptValue(logoUrl.startsWith('https://')?logoUrl:''), markJSON=scriptValue(DEFAULT_MARK);
 const safeOrigin=scriptValue(origin),safeKey=scriptValue(key),safeColour=scriptValue(/^#[a-f0-9]{6}$/i.test(colour)?colour:'#0E1B2A');
 return `<script>
(function () {
 if (document.getElementById('detent-engage-widget')) return;
 var ORIGIN = ${safeOrigin};
 var KEY = ${safeKey};
 var host = document.createElement('div');
 host.id = 'detent-engage-widget';
 host.style.cssText = 'position:fixed;z-index:2147483000;right:20px;bottom:20px;font-family:system-ui,sans-serif;';
 var root=host.attachShadow?host.attachShadow({mode:'open'}):host;
 var open=false;
 var panel = document.createElement('div');
 panel.id='detent-engage-chat-panel';
 panel.setAttribute('role','dialog');
 panel.setAttribute('aria-label','Chat assistant');
 panel.style.cssText = 'position:absolute;right:0;bottom:72px;width:380px;height:600px;max-height:calc(100dvh - 120px);max-width:calc(100vw - 40px);border-radius:16px;overflow:hidden;background:white;box-shadow:0 20px 70px #0e1b2a30;display:none;';
 var frame = document.createElement('iframe');
 frame.title = 'AI assistant';
 frame.referrerPolicy = 'origin';
 frame.allow = 'microphone; autoplay';
 frame.style.cssText = 'width:100%;height:100%;border:0;';
 frame.src = ORIGIN + '/widget?key=' + encodeURIComponent(KEY);
 panel.appendChild(frame);
 var button = document.createElement('button');
 button.type = 'button';
 var mark=document.createElement('span');mark.style.cssText='display:inline-flex;align-items:center;margin-right:8px;';
 var logo=${safeLogo};
 if(logo){var image=document.createElement('img');image.src=logo;image.alt='';image.style.cssText='width:20px;height:20px;object-fit:contain;';mark.appendChild(image);}
 else{mark.innerHTML=${markJSON};}
 var label=document.createElement('span');label.textContent='Chat';button.appendChild(mark);button.appendChild(label);
 button.setAttribute('aria-label','Open AI assistant');
 button.setAttribute('aria-expanded','false');
 button.setAttribute('aria-controls',panel.id);
 button.style.cssText = 'min-width:68px;height:56px;padding:0 18px;border:0;border-radius:28px;background:' + ${safeColour} + ';color:white;font:600 15px system-ui;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 8px 25px #0e1b2a30;';
 var proactive=null;
 function post(message){if(frame.contentWindow)frame.contentWindow.postMessage(message,ORIGIN);}
 function setOpen(value){var was=open;open=value;if(!value&&frame.contentWindow)frame.contentWindow.postMessage('detent:pause',ORIGIN);panel.style.display=value?'block':'none';button.setAttribute('aria-expanded',String(value));button.setAttribute('aria-label',value?'Close AI assistant':'Open AI assistant');label.textContent=value?'Close':'Chat';if(!value&&button.focus)button.focus();if(proactive){try{if(value)proactive.opened();else if(was)proactive.closed();}catch(error){}}}
 button.onclick=function(){setOpen(!open);};
 root.appendChild(panel);root.appendChild(button);
 function mount(){document.body.appendChild(host);}
 if(document.body)mount();else document.addEventListener('DOMContentLoaded',mount,{once:true});
 try{proactive=(${runtimeSource()})(window,document,{key:KEY,root:root,colour:${safeColour},post:post,open:function(){if(!open)setOpen(true);}});}catch(error){proactive=null;}
 window.addEventListener('message',function(e){
  if(e.origin!==ORIGIN || e.source!==frame.contentWindow)return;
  if(e.data==='detent:close')setOpen(false);
  else if(proactive && e.data && e.data.type==='detent:proactive-config'){try{proactive.config(e.data);}catch(error){}}
 });
 document.addEventListener('keydown',function(e){if(e.key==='Escape')setOpen(false);});
})();
<\/script>`;
}
