import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {buildSnippet} from '../src/components/embed/buildSnippet.js';
const nodes=[],events={};let mounted=null;
const document={body:{appendChild:e=>{mounted=e;}},createElement:tag=>{const e={tag,style:{},children:[],attrs:{},appendChild(c){this.children.push(c);},setAttribute(k,v){this.attrs[k]=v;}};nodes.push(e);return e;},getElementById:id=>mounted?.id===id?mounted:null,addEventListener:(n,f)=>{events[n]=f;}};
const window={addEventListener:(n,f)=>{events[n]=f;}};
const html=buildSnippet('https://app.example.com','public-demo-key','#0E1B2A','');
assert.ok(html.endsWith('</script>'),'Produces valid closing script tag');
const js=html.slice('<script>'.length,-'</script>'.length);
vm.runInNewContext(js,{document,window,encodeURIComponent});
const iframe=nodes.find(n=>n.tag==='iframe'),button=nodes.find(n=>n.tag==='button'),panel=nodes[1];
assert.equal(iframe.allow,'microphone; autoplay');
assert.equal(iframe.src,'https://app.example.com/widget?key=public-demo-key');
assert.ok(nodes.some(n=>n.innerHTML?.includes('aria-label="Detent"')),'Uses supplied D launcher mark');
panel.style.display='none'; // Browser CSSStyleDeclaration parses display from cssText.
button.onclick();assert.equal(panel.style.display,'block');assert.equal(button.attrs['aria-expanded'],'true');
events.message({origin:'https://evil.example',source:iframe.contentWindow,data:'detent:close'});assert.equal(panel.style.display,'block');
events.message({origin:'https://app.example.com',source:iframe.contentWindow,data:'detent:close'});assert.equal(panel.style.display,'none');
vm.runInNewContext(js,{document,window,encodeURIComponent});assert.equal(nodes.filter(n=>n.tag==='iframe').length,1);
assert.ok(mounted.style.cssText.includes('position:fixed')&&mounted.style.cssText.includes('right:20px')&&mounted.style.cssText.includes('bottom:20px'),'Launcher is fixed bottom-right');
assert.ok(panel.style.cssText.includes('bottom:72px')&&panel.style.cssText.includes('max-width:calc(100vw - 40px)'),'Chat floats above launcher and fits mobile width');
button.onclick();events.keydown({key:'Escape'});assert.equal(panel.style.display,'none');
assert.equal(button.attrs['aria-controls'],'detent-engage-chat-panel');
const hostile=buildSnippet('https://app.example.com','public-key','#0E1B2A','https://example.com/</script><script>alert(1)</script>');
assert.equal((hostile.match(/<\/script>/g)||[]).length,1,'Configuration cannot inject a closing script tag');
console.log('13 embed-loader and floating-window checks passed.');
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
 vm.runInNewContext(js,{document:doc2,window:win2,encodeURIComponent,Date:class extends RealDate{static now(){return RealDate.now()+clock;}},Math,JSON,Intl,Object});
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
 assert.ok(html.length<24000,'The snippet stays small, even unminified ('+html.length+' characters; the production build is minified)');
 console.log('9 proactive message embed checks passed.');
}
