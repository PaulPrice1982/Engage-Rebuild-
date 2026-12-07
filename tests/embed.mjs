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
assert.ok(panel.style.cssText.includes('bottom:72px')&&panel.style.cssText.includes('max-width:calc(100vw - 40px)'),'Chat floats above launcher and fits mobile width');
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
