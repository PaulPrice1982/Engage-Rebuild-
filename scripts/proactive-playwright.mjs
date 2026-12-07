// v0.7 Proactive messages: a real-browser run of the embed snippet (Playwright driving Chrome). A test page on one
// origin embeds the real snippet from src/components/embed/buildSnippet.js; a stand-in chat frame on a second origin
// sends the proactive configuration exactly as the widget does (postMessage to the embedding page's origin) and
// records what the page sends back. Checks: a message appears after its time on page, an exit-intent message appears
// when the pointer leaves the top of the window, opening a message opens the chat and tells the frame, and a dismissed
// message stays dismissed after a reload.
//
// Playwright is not a project dependency. Run with a local playwright-core and Chrome:
//   PLAYWRIGHT_CORE=/path/to/node_modules/playwright-core CHROME_PATH=/usr/bin/google-chrome node scripts/proactive-playwright.mjs
// Ports: PROACTIVE_SITE_PORT (default 3112) and PROACTIVE_FRAME_PORT (default 5212). Both servers bind 0.0.0.0.
import http from 'node:http';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {buildSnippet} from '../src/components/embed/buildSnippet.js';

const sitePort=Number(process.env.PROACTIVE_SITE_PORT||3112),framePort=Number(process.env.PROACTIVE_FRAME_PORT||5212);
const siteOrigin='http://127.0.0.1:'+sitePort,frameOrigin='http://localhost:'+framePort;
const core=process.env.PLAYWRIGHT_CORE;
if(!core)throw Error('Set PLAYWRIGHT_CORE to a playwright-core package folder.');
const {chromium}=await import(pathToFileURL(path.join(core,'index.mjs')).href);

let scenario='time';
const configs={
 time:{v:1,on:true,biz:'Acme Bridal',m:[{id:'time-msg',c:{a:'all',r:[['time_on_page','gte',3]]},t:['Hello from {{business_name}}, still browsing {{page_title}}?'],q:['Which option suits me?'],f:[0,0,0]}]},
 exit:{v:1,on:true,biz:'Acme Bridal',m:[{id:'exit-msg',c:{a:'all',r:[['exit_intent','is']]},t:['Before you go, can I help?'],f:[0,0,0]}]},
};
const received=[];
const site=http.createServer((req,res)=>{
 if(req.url.startsWith('/site')){
  res.setHeader('content-type','text/html; charset=utf-8');
  res.end('<!doctype html><html><head><title>Pricing</title></head><body><h1>Pricing</h1>'+'<p>Gowns and alterations.</p>'.repeat(200)+buildSnippet(frameOrigin,'test-key-123','#0E1B2A','')+'</body></html>');
 }else{res.statusCode=404;res.end();}
});
const frame=http.createServer((req,res)=>{
 if(req.url.startsWith('/widget')){
  res.setHeader('content-type','text/html; charset=utf-8');
  res.end('<!doctype html><html><body>Chat<script>var origin=new URL(document.referrer).origin;'+
   'window.addEventListener("message",function(e){if(e.origin===origin&&e.source===parent)fetch("/record",{method:"POST",body:JSON.stringify(e.data)});});'+
   'setTimeout(function(){parent.postMessage({type:"detent:proactive-config",config:'+JSON.stringify(configs[scenario])+'},origin);},300);</script></body></html>');
 }else if(req.url==='/record'){let body='';req.on('data',c=>{body+=c;});req.on('end',()=>{try{received.push(JSON.parse(body));}catch{}res.end('ok');});}
 else{res.statusCode=404;res.end();}
});
await new Promise(resolve=>site.listen(sitePort,'0.0.0.0',resolve));
await new Promise(resolve=>frame.listen(framePort,'0.0.0.0',resolve));
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'/usr/bin/google-chrome',args:['--no-sandbox']});
let checks=0;const check=(value,label)=>{assert.ok(value,label);checks++;console.log('ok - '+label);};
const bubbleText=page=>page.evaluate(()=>{const host=document.getElementById('detent-engage-widget');const box=host&&host.shadowRoot&&host.shadowRoot.getElementById('detent-engage-proactive');return box?box.querySelector('p').textContent:null;});
try{
 // Time on page.
 scenario='time';
 let context=await browser.newContext({viewport:{width:1280,height:800}});let page=await context.newPage();
 const loaded=Date.now();await page.goto(siteOrigin+'/site');
 await page.waitForTimeout(1500);
 check(await bubbleText(page)===null,'no message before the time on page');
 await page.waitForFunction(()=>{const h=document.getElementById('detent-engage-widget');return !!(h&&h.shadowRoot&&h.shadowRoot.getElementById('detent-engage-proactive'));},null,{timeout:8000});
 const after=(Date.now()-loaded)/1000;
 check(after>=3,'the message appears after 3 seconds on the page ('+after.toFixed(1)+' s)');
 check(await bubbleText(page)==='Hello from Acme Bridal, still browsing Pricing?','tokens are filled in on the page');
 await page.waitForTimeout(500);
 check(received.some(m=>m.type==='detent:proactive-event'&&m.event==='impression'&&m.id==='time-msg'),'the impression reaches the chat frame');
 await page.screenshot({path:process.env.PROACTIVE_SCREENSHOT_DIR?path.join(process.env.PROACTIVE_SCREENSHOT_DIR,'time-on-page.png'):'/dev/null'}).catch(()=>{});
 await page.evaluate(()=>{const root=document.getElementById('detent-engage-widget').shadowRoot;[...root.querySelectorAll('#detent-engage-proactive button')].find(b=>b.textContent==='Which option suits me?').click();});
 await page.waitForTimeout(500);
 check(await page.evaluate(()=>document.getElementById('detent-engage-widget').shadowRoot.getElementById('detent-engage-chat-panel').style.display)==='block','choosing a quick reply opens the chat');
 check(received.some(m=>m.type==='detent:proactive-open'&&m.reply==='Which option suits me?'),'the chat frame is told the message and the quick reply');
 await context.close();

 // Exit intent: the pointer leaves the top of the window.
 scenario='exit';
 context=await browser.newContext({viewport:{width:1280,height:800}});page=await context.newPage();
 await page.goto(siteOrigin+'/site');await page.waitForTimeout(1200);
 await page.mouse.move(640,400);await page.mouse.move(640,200,{steps:5});
 check(await bubbleText(page)===null,'no exit-intent message while the pointer is on the page');
 await page.mouse.move(640,-20,{steps:5});
 let shown=await bubbleText(page);
 if(shown===null){
  // Some headless builds do not report a pointer leaving the window; send the same event the browser sends.
  await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mouseout',{clientX:640,clientY:-5,relatedTarget:null,bubbles:true})));
  console.log('note - exit intent sent as a synthetic mouseout (headless pointer did not leave the window)');
 }
 await page.waitForTimeout(300);
 check(await bubbleText(page)==='Before you go, can I help?','the exit-intent message appears when the pointer leaves the top of the window');
 // Dismiss, reload: it stays dismissed.
 await page.evaluate(()=>document.getElementById('detent-engage-widget').shadowRoot.querySelector('#detent-engage-proactive button[aria-label="Dismiss message"]').click());
 await page.reload();await page.waitForTimeout(1200);
 await page.evaluate(()=>document.dispatchEvent(new MouseEvent('mouseout',{clientX:640,clientY:-5,relatedTarget:null,bubbles:true})));
 await page.waitForTimeout(300);
 check(await bubbleText(page)===null,'a dismissed message is not shown again after a reload');
 await context.close();
 console.log(checks+' proactive message browser checks passed (Chrome '+browser.version()+').');
}finally{await browser.close();site.close();frame.close();}
