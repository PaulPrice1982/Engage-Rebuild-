import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {buildSnippet} from '../src/components/embed/buildSnippet.js';
const nodes=[],events={};let mounted=null;
const document={body:{appendChild:e=>{mounted=e;e.parentNode=document.body;},removeChild:e=>{if(mounted===e)mounted=null;}},createElement:tag=>{const e={tag,style:{},children:[],attrs:{},appendChild(c){this.children.push(c);},setAttribute(k,v){this.attrs[k]=v;}};nodes.push(e);return e;},getElementById:id=>mounted?.id===id?mounted:null,addEventListener:(n,f)=>{events[n]=f;}};
const window={addEventListener:(n,f)=>{events[n]=f;}};
// Spec v3.2 C1: the script asks the public widget configuration before drawing anything.
let state='on';const asked=[];const fetch=async(url,options)=>{asked.push({url,options});return {ok:true,json:async()=>({status:state})};};
const intervals=[];const setInterval=(f,ms)=>{intervals.push({f,ms});return intervals.length;};
const settle=()=>new Promise(resolve=>setTimeout(resolve,0));
const context={document,window,encodeURIComponent,fetch,setInterval};
const html=buildSnippet('https://app.example.com','public-demo-key','#0E1B2A','');
assert.ok(html.endsWith('</script>'),'Produces valid closing script tag');
const js=html.slice('<script>'.length,-'</script>'.length);
vm.runInNewContext(js,context);await settle();
const iframe=nodes.find(n=>n.tag==='iframe'),button=nodes.find(n=>n.tag==='button'),panel=nodes[1];
assert.equal(iframe.allow,'microphone; autoplay');
assert.equal(iframe.src,'https://app.example.com/widget?key=public-demo-key');
assert.ok(nodes.some(n=>n.innerHTML?.includes('aria-label="Detent"')),'Uses supplied D launcher mark');
panel.style.display='none'; // Browser CSSStyleDeclaration parses display from cssText.
button.onclick();await settle();assert.equal(panel.style.display,'block');assert.equal(button.attrs['aria-expanded'],'true');
events.message({origin:'https://evil.example',source:iframe.contentWindow,data:'detent:close'});assert.equal(panel.style.display,'block');
events.message({origin:'https://app.example.com',source:iframe.contentWindow,data:'detent:close'});assert.equal(panel.style.display,'none');
vm.runInNewContext(js,context);await settle();assert.equal(nodes.filter(n=>n.tag==='iframe').length,1);
assert.ok(mounted.style.cssText.includes('position:fixed')&&mounted.style.cssText.includes('right:20px')&&mounted.style.cssText.includes('bottom:20px'),'Launcher is fixed bottom-right');
// Changed 09/12/2026 (zoom audit): the width cap is now divided by the page's CSS zoom like the height cap, so with no
// zoom it reads calc(100vw/1 - 40px); it is the same width.
assert.ok(panel.style.cssText.includes('bottom:72px')&&panel.style.cssText.includes('max-width:calc(100vw/1 - 40px)'),'Chat floats above launcher and fits mobile width');
button.onclick();await settle();events.keydown({key:'Escape'});assert.equal(panel.style.display,'none');
assert.equal(button.attrs['aria-controls'],'detent-engage-chat-panel');
const hostile=buildSnippet('https://app.example.com','public-key','#0E1B2A','https://example.com/</script><script>alert(1)</script>');
assert.equal((hostile.match(/<\/script>/g)||[]).length,1,'Configuration cannot inject a closing script tag');
// Spec v3.2 C1: the kill switch. The configuration is read from the public endpoint without credentials, re-checked
// on a timer of no more than 60 seconds and freshly when the launcher is opened; "off" draws nothing at all.
assert.equal(asked[0].url,'https://app.example.com/api/widget-config?key=public-demo-key');assert.equal(asked[0].options.credentials,'omit');
assert.ok(intervals.length===1&&intervals[0].ms<=60000,'Launcher re-checks the configuration at least once a minute');
assert.ok(asked.some(item=>item.url.endsWith('&fresh=1')),'Opening the launcher re-checks the configuration');
state='off';await intervals[0].f();await settle();assert.equal(mounted,null,'Switched off: the closed launcher is removed');
state='on';await intervals[0].f();await settle();assert.equal(mounted?.id,'detent-engage-widget','Switched back on: the launcher returns');
const button2=nodes.filter(n=>n.tag==='button').at(-1),panel2=nodes.filter(n=>n.attrs?.role==='dialog').at(-1);panel2.style.display='none';
button2.onclick();await settle();assert.equal(panel2.style.display,'block');
state='off';await intervals[0].f();await settle();assert.equal(mounted?.id,'detent-engage-widget','An open chat stays until the visitor closes it');
button2.onclick();await settle();assert.equal(mounted,null,'Closing a switched-off chat removes the launcher');
state='on';await intervals[0].f();await settle();const button3=nodes.filter(n=>n.tag==='button').at(-1);state='off';button3.onclick();await settle();assert.equal(mounted,null,'Opening re-checks and removes a launcher switched off since the last check');
const offNodes=nodes.length;mounted=null;state='off';delete window.__detentEngageLoaded;vm.runInNewContext(js,context);await settle();assert.equal(mounted,null);assert.equal(nodes.length,offNodes,'Off from the start: no button, frame or box is created');
console.log('21 embed-loader, floating-window and kill switch checks passed.');
// v0.7 Proactive messages: the snippet carries the runtime, waits for the chat frame to confirm the configuration, then
// shows a message in its own shadow root and passes events to the frame. Closing the chat stops further messages.
{
 const proactiveNodes=[],handlers={};let interval=null,mounted2=null,clock=0;
 const area=()=>{const map=new Map();return {getItem:k=>map.has(k)?map.get(k):null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k),map};};
 const make=tag=>{const e={tag,style:{},children:[],attrs:{},setAttribute(k,v){this.attrs[k]=v;},appendChild(c){this.children.push(c);c.parentNode=this;},removeChild(c){this.children=this.children.filter(x=>x!==c);}};proactiveNodes.push(e);return e;};
 const doc2={title:'Pricing',referrer:'',visibilityState:'visible',documentElement:{scrollHeight:2000},body:{appendChild:e=>{mounted2=e;}},createElement:make,getElementById:()=>null,addEventListener:(n,f)=>{handlers['doc:'+n]=f;},removeEventListener(){}};
 const posted=[];
 const win2={navigator:{userAgent:'Mozilla/5.0 (Windows NT 10.0) Chrome/120'},localStorage:area(),sessionStorage:area(),location:{href:'https://shop.example/pricing',pathname:'/pricing',search:''},innerHeight:800,pageYOffset:0,
  addEventListener:(n,f)=>{handlers[n]=f;},removeEventListener(){},setInterval:f=>{interval=f;return 1;},clearInterval(){interval=null;},requestAnimationFrame:f=>f()};
 const RealDate=Date;
 // Merge of v0.7 kill switch and proactive messages: the snippet now re-checks the switch on a global timer, so the
 // sandbox provides one (never fired here); with no fetch the switch reads as on and the launcher draws at once.
 vm.runInNewContext(js,{document:doc2,window:win2,encodeURIComponent,setInterval:()=>0,Date:class extends RealDate{static now(){return RealDate.now()+clock;}},Math,JSON,Intl,Object});
 const frame2=proactiveNodes.find(n=>n.tag==='iframe');frame2.contentWindow={postMessage:(m,origin)=>posted.push({m,origin})};
 const host2=mounted2,root2=host2;
 handlers.message({origin:'https://app.example.com',source:frame2.contentWindow,data:{type:'detent:proactive-config',config:{v:1,on:true,biz:'Acme',m:[{id:'m1',c:{a:'all',r:[['time_on_page','gte',5]]},t:['Hello from {{business_name}}'],f:[0,1,0]}]}}});
 interval();assert.equal(proactiveNodes.filter(n=>n.attrs.role==='status').length,0,'Not shown before the time on page');
 clock=6000;interval();
 const bubble=proactiveNodes.find(n=>n.attrs.role==='status');
 assert.ok(bubble&&root2.children.includes(bubble),'Shown in the widget root after the time on page');
 assert.equal(bubble.children.find(c=>c.tag==='p').textContent,'Hello from Acme');
 assert.deepEqual(JSON.parse(JSON.stringify(posted[0])),{m:{type:'detent:proactive-event',event:'impression',id:'m1',variant:'a'},origin:'https://app.example.com'},'Impression posted only to the chat origin');
 bubble.children.find(c=>c.tag==='p').onclick();
 const panel2=proactiveNodes.find(n=>n.attrs.role==='dialog');
 assert.equal(panel2.style.display,'block','Opening the message opens the chat');
 assert.ok(posted.some(p=>p.m.type==='detent:proactive-open'&&p.m.text==='Hello from Acme'),'The chat is told which message was opened');
 handlers.message({origin:'https://app.example.com',source:frame2.contentWindow,data:'detent:close'});
 assert.ok(JSON.parse(win2.sessionStorage.getItem('detent_ps_public-demo-key')).c===1,'Closing the chat stops messages for the rest of the visit');
 handlers.message({origin:'https://evil.example',source:frame2.contentWindow,data:{type:'detent:proactive-config',config:null}});
 assert.ok(win2.localStorage.getItem('detent_pc_public-demo-key'),'Another origin cannot change the configuration');
 // Changed 09/12/2026 (screen action audit): the limit rises from 24,000 to 24,500 characters. The snippet now applies the
 // colour and logo saved in the Command Centre, so changing them no longer needs the website code to be copied again;
 // that adds about 330 characters. The production build is minified, and the snippet's comments are not sent.
 // Product owner, 09/12: the snippet may be as large as its features need. This limit only catches accidental growth;
 // raise it, with the reason here, when a feature needs the room.
 // Changed 09/12/2026 (widget size): raised from 24,500 to 25,500 characters. The larger default panel, the expand
 // request from the chat (checked for origin and frame) and the session-only memory of it add about 1,000 characters.
 // Changed 11/12/2026 (build five widget branding, QA D1/D2): raised from 25,500 to 28,500 characters. The chat button's
 // label and outline now follow the same contrast rule as the chat (WCAG AA 4.5:1 label, 3:1 edge for a pale colour on
 // a white page), carried as the shared brandColours function from src/components/widget/branding.js: about 2,800 characters.
 // Changed 15/12/2026 (build six): raised from 28,500 to 29,500 characters. The launcher now shows the customer's logo
 // live, with a white backing on a dark button (about 300 characters), and under 700px wide the open chat fills the
 // screen, the launcher hides and the page behind it stops scrolling until it closes (about 600 characters).
 assert.ok(html.length<29500,'The snippet stays small, even unminified ('+html.length+' characters; the production build is minified)');
 console.log('9 proactive message embed checks passed.');
}
// Widget size (09/12/2026): from 700px wide the panel is 420x680, and the chat can ask (only from its own frame and the
// Engage origin) for the expanded size, 640px wide and the full available height. Phones keep 380x600 and get no expand.
// The choice is kept in sessionStorage for the visit and cleared when the chat is closed.
{
 const sizeNodes=[],on={};let host=null;
 const store=new Map(),sessionStorage={getItem:k=>store.has(k)?store.get(k):null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
 const make=tag=>{const e={tag,style:{},children:[],attrs:{},appendChild(c){this.children.push(c);},setAttribute(k,v){this.attrs[k]=v;},focus(){}};sizeNodes.push(e);return e;};
 const doc={documentElement:{style:{overflow:'scroll'}},body:{style:{overflow:''},appendChild:e=>{host=e;}},createElement:make,getElementById:()=>null,addEventListener:(n,f)=>{on['doc:'+n]=f;}};
 const win={innerWidth:1280,innerHeight:720,sessionStorage,addEventListener:(n,f)=>{on[n]=f;}};
 vm.runInNewContext(js,{document:doc,window:win,encodeURIComponent,setInterval:()=>0});
 const frame=sizeNodes.find(n=>n.tag==='iframe'),panel=sizeNodes.find(n=>n.attrs.role==='dialog'),launcher=sizeNodes.find(n=>n.tag==='button');
 const told=[];frame.contentWindow={postMessage:(m,origin)=>told.push({m,origin})};
 const css=()=>panel.style.cssText,lastState=()=>told.filter(t=>t.m&&t.m.type==='detent:size-state').at(-1);
 const from=(data,origin='https://app.example.com',source=frame.contentWindow)=>on.message({origin,source,data});
 launcher.onclick();await settle();
 assert.ok(css().includes('width:420px;height:680px;')&&css().includes('max-width:calc(100vw/1 - 40px)')&&css().includes('max-height:calc(100dvh/1 - 120px)'),'Desktop: 420x680 within the viewport caps ('+css()+')');
 from('detent:size-ready');
 assert.deepEqual(JSON.parse(JSON.stringify(lastState())),{m:{type:'detent:size-state',available:true,expanded:false},origin:'https://app.example.com'},'The chat is told, at the Engage origin only, that it can expand');
 from({type:'detent:size',expanded:true},'https://evil.example');assert.ok(css().includes('width:420px'),'A size message from another origin is ignored');
 from({type:'detent:size',expanded:true},'https://app.example.com',{postMessage(){}});assert.ok(css().includes('width:420px'),'A size message from another window is ignored');
 from({type:'detent:size',expanded:'yes'});assert.ok(css().includes('width:420px'),'A size message without a true or false value is ignored');
 from({type:'detent:size',expanded:true});
 assert.ok(css().includes('width:640px;height:calc(100dvh/1 - 120px);')&&css().includes('max-width:calc(100vw/1 - 40px)'),'Expanded: 640px wide (capped) and the full available height ('+css()+')');
 assert.equal(lastState().m.expanded,true,'The chat is told it is expanded');assert.equal(store.get('detent_size_public-demo-key'),'1','The choice is kept for the visit');
 from({type:'detent:size',expanded:false});assert.ok(css().includes('width:420px;height:680px;'),'Return to normal size');assert.equal(store.has('detent_size_public-demo-key'),false);
 from({type:'detent:size',expanded:true});from('detent:close');
 assert.equal(store.has('detent_size_public-demo-key'),false,'Closing the chat resets the size');
 launcher.onclick();await settle();assert.ok(css().includes('width:420px;height:680px;'),'Reopened at the default size');
 // CSS zoom on the shop's page: the height cap is still divided by the zoom, expanded or not.
 host.currentCSSZoom=1.25;from({type:'detent:size',expanded:true});
 assert.ok(css().includes('height:calc(100dvh/1.25 - 120px);')&&css().includes('max-height:calc(100dvh/1.25 - 120px)'),'Zoomed page: the expanded height is divided by the zoom');
 assert.ok(css().includes('max-width:calc(100vw/1.25 - 40px)'),'Zoomed page: the width cap is divided by the zoom too, so the panel cannot pass the left edge');
 host.currentCSSZoom=1;from({type:'detent:size',expanded:false});
 // A phone (390px wide): no expand offered, and an expand request changes nothing.
 // Changed 15/12/2026 (build six): this asserted the 380x600 floating panel on a phone. The product owner now wants the
 // open chat to fill a phone screen (under 700px wide), with the launcher hidden and the page behind it not scrolling,
 // so the old size is wrong. The checks below replace it; wide screens are unchanged and still checked above.
 win.innerWidth=390;win.innerHeight=844;on.resize();
 const phoneFull=()=>css().includes('position:fixed;left:0;right:0;top:0px;height:844px;border-radius:0;box-shadow:none;')&&!css().includes('380px');
 assert.ok(phoneFull(),'Phone: the open chat fills the screen ('+css()+')');assert.equal(lastState().m.available,false,'Phone: no expand control is offered');
 assert.equal(lastState().m.mobile,true,'Phone: the chat is told it is full screen');assert.equal(launcher.style.display,'none','Phone: the launcher is hidden while the chat is open');
 assert.ok(doc.documentElement.style.overflow==='hidden'&&doc.body.style.overflow==='hidden','Phone: the page behind the chat does not scroll');
 from({type:'detent:size',expanded:true});assert.ok(phoneFull(),'Phone: an expand request leaves the size unchanged');
 assert.equal(store.has('detent_size_public-demo-key'),false,'Phone: an expand request is ignored, not stored');
 win.innerWidth=1280;on.resize();assert.ok(css().includes('width:420px;height:680px;'),'Back on a wide screen the ignored request has not expanded the panel');
 assert.ok(doc.documentElement.style.overflow==='scroll'&&doc.body.style.overflow==='','Back on a wide screen the page scrolls again, with its own values restored');
 assert.equal(lastState().m.mobile,undefined,'A wide screen is never told it is full screen');
 win.innerWidth=390;on.resize();from('detent:close');
 assert.ok(doc.documentElement.style.overflow==='scroll'&&doc.body.style.overflow===''&&launcher.style.display==='flex','Phone: closing restores the page scroll and the launcher');
 launcher.onclick();await settle();assert.ok(phoneFull(),'Phone: reopened full screen');win.innerWidth=1280;on.resize();
 // A short screen: the full-height sheet as before, no expand offered.
 win.innerWidth=1280;win.innerHeight=450;on.resize();
 assert.ok(css().includes('position:fixed;left:8px;right:8px;')&&!css().includes('640px'),'Short screen: the full-height sheet, never expanded');assert.equal(lastState().m.available,false);
 from({type:'detent:size',expanded:true});assert.equal(store.has('detent_size_public-demo-key'),false,'Short screen: an expand request is ignored, not stored');
 win.innerHeight=720;on.resize();assert.ok(css().includes('width:420px;height:680px;'),'Leaving the short sheet, the ignored request has not expanded the panel');
 console.log('31 widget size checks passed.');
}
