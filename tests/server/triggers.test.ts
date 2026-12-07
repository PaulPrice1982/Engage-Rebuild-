// v0.7 Proactive messages ("triggers"): condition evaluation for every condition type with AND/OR, frequency caps,
// dismissal memory, the kill-switch guard, the A/B split, personalisation tokens, the configuration size budget, the
// console handler (with tenant isolation and the staff audit log) and the public event counter.
import test from 'node:test';
import assert from 'node:assert/strict';
import {detentProactiveRuntime} from '../../src/lib/proactiveRuntime.js';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {
 PROACTIVE_TEMPLATES,CONFIG_BUDGET_BYTES,CONDITION_TYPES,validateMessage,validateCondition,fromTemplate,buildProactiveConfig,configBytes,
 assistantSwitchedOff,compactHours,proactiveRouteEntry,journeyRoutes,statsByMessage,recordProactiveEvent,firstNameFrom,proactiveForWidget,clearProactiveCache,
} from '../../server/shared/proactive.ts';
import {digestToken} from '../../server/shared/guardrails.ts';
import {recordFacts} from '../../server/shared/conversation-state.ts';

// ------------------------------------------------------------------ a fake browser page for the embed runtime
function storageArea(){const map=new Map<string,string>();return {getItem:(k:string)=>map.has(k)?map.get(k)!:null,setItem:(k:string,v:string)=>{map.set(k,String(v));},removeItem:(k:string)=>{map.delete(k);},map};}
function page({local=storageArea(),session=storageArea(),ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120',href='https://shop.example/pricing?utm_campaign=spring&gclid=abc',title='Pricing',referrer='https://www.google.com/',dnt='',random=0.2,start=1_000_000,consent=undefined as any}:any={}){
 const listeners:Record<string,Function[]>={},options:Record<string,any[]>={};let clock=start;const posts:any[]=[],opened:any[]=[];
 const url=new URL(href);
 const win:any={navigator:{userAgent:ua,doNotTrack:dnt,maxTouchPoints:0},localStorage:local,sessionStorage:session,location:{href,pathname:url.pathname,search:url.search},
  pageYOffset:0,innerHeight:800,detentEngageConsent:consent,
  addEventListener:(n:string,f:Function,o:any)=>{(listeners[n]||=[]).push(f);(options[n]||=[]).push(o);},removeEventListener:(n:string,f:Function)=>{listeners[n]=(listeners[n]||[]).filter(x=>x!==f);},
  setInterval:()=>7,clearInterval:()=>{},requestAnimationFrame:(f:Function)=>f()};
 const element=(tag:string)=>({tag,style:{} as any,attrs:{} as any,children:[] as any[],textContent:'',parentNode:null as any,setAttribute(k:string,v:string){this.attrs[k]=v;},appendChild(c:any){this.children.push(c);c.parentNode=this;},removeChild(c:any){this.children=this.children.filter((x:any)=>x!==c);c.parentNode=null;}});
 const doc:any={title,referrer,visibilityState:'visible',documentElement:{scrollHeight:4000},body:{scrollHeight:4000},createElement:element,
  addEventListener:(n:string,f:Function)=>{(listeners['doc:'+n]||=[]).push(f);},removeEventListener:(n:string,f:Function)=>{listeners['doc:'+n]=(listeners['doc:'+n]||[]).filter(x=>x!==f);}};
 const root=element('shadow');
 const runtime=detentProactiveRuntime(win,doc,{key:'site-key',root,colour:'#123456',post:(m:any)=>posts.push(m),open:(p:any)=>opened.push(p),now:()=>clock,random:()=>random});
 return {runtime,win,doc,root,posts,opened,local,session,listeners,options,advance:(ms:number)=>{clock+=ms;},bubble:()=>root.children.find((c:any)=>c.attrs?.role==='status')};
}
const message=(id:string,rules:any[],{a='all',t=['Hello'],f=[0,1,0],q=undefined,vo=undefined,j=undefined}:any={})=>({id,c:{a,r:rules},t,f,...(q?{q}:{}),...(vo?{vo}:{}),...(j?{j}:{})});
const cfg=(...m:any[])=>({config:{v:1,on:true,biz:'Acme Bridal',m}});
const ctx=(over:any={})=>({url:'https://shop.example/products/gown?x=1',path:'/products/gown?x=1',title:'Ivory gown',referrer:'https://www.google.com/',time:0,scroll:0,exit:false,idle:0,returning:false,visits:1,pages:1,utm:{},clicks:{},device:'desktop',basket:0,open:true,business:'Acme Bridal',firstName:'',...over});

test('every condition type evaluates in the browser, combined with AND and OR',()=>{
 const {runtime}=page();const {rule,matches}=runtime.internals;
 // Page URL: equals (trailing slash ignored, path form), contains, starts with, wildcard pattern.
 assert.equal(rule(['url','equals','/products/gown?x=1'],ctx()),true);
 assert.equal(rule(['url','equals','https://shop.example/products/gown?x=1/'],ctx()),true);
 assert.equal(rule(['url','contains','gown'],ctx()),true);
 assert.equal(rule(['url','contains','pricing'],ctx()),false);
 assert.equal(rule(['url','starts_with','/products'],ctx()),true);
 assert.equal(rule(['url','starts_with','/blog'],ctx()),false);
 assert.equal(rule(['url','pattern','/products/*'],ctx()),true);
 assert.equal(rule(['url','pattern','*://shop.example/*/gown*'],ctx()),true);
 assert.equal(rule(['url','pattern','/blog/*'],ctx()),false);
 // The pattern is a wildcard, not a regular expression: special characters are literal and a hostile pattern is fast.
 assert.equal(rule(['url','pattern','/products/(.*)'],ctx()),false);
 const started=Date.now();assert.equal(runtime.internals.glob('*a*a*a*a*a*a*a*a*b','a'.repeat(4000)),false);assert.ok(Date.now()-started<500,'linear-time wildcard');
 assert.equal(rule(['title','contains','ivory'],ctx()),true);
 assert.equal(rule(['title','equals','Ivory gown'],ctx()),true);
 assert.equal(rule(['referrer','contains','google'],ctx()),true);
 assert.equal(rule(['referrer','present'],ctx({referrer:''})),false);
 assert.equal(rule(['time_on_page','gte',20],ctx({time:19.9})),false);
 assert.equal(rule(['time_on_page','gte',20],ctx({time:20})),true);
 assert.equal(rule(['scroll','gte',50],ctx({scroll:60})),true);
 assert.equal(rule(['scroll','gte',50],ctx({scroll:40})),false);
 assert.equal(rule(['exit_intent','is'],ctx({exit:true})),true);
 assert.equal(rule(['exit_intent','is'],ctx()),false);
 assert.equal(rule(['idle','gte',30],ctx({idle:31})),true);
 assert.equal(rule(['visitor','is','returning'],ctx({returning:true})),true);
 assert.equal(rule(['visitor','is','new'],ctx({returning:true})),false);
 assert.equal(rule(['visits','gte',3],ctx({visits:3})),true);
 assert.equal(rule(['visits','lte',2],ctx({visits:3})),false);
 assert.equal(rule(['pages','eq',2],ctx({pages:2})),true);
 for(const key of ['utm_source','utm_medium','utm_campaign','utm_content']){
  assert.equal(rule([key,'equals','spring'],ctx({utm:{[key]:'Spring'}})),true,key);
  assert.equal(rule([key,'present'],ctx()),false,key);
 }
 assert.equal(rule(['utm_campaign','contains','spr'],ctx({utm:{utm_campaign:'spring'}})),true);
 assert.equal(rule(['ad_click','is','any'],ctx({clicks:{fbclid:1}})),true);
 assert.equal(rule(['ad_click','is','gclid'],ctx({clicks:{fbclid:1}})),false);
 assert.equal(rule(['ad_click','is','li_fat_id'],ctx({clicks:{li_fat_id:1}})),true);
 assert.equal(rule(['device','is','mobile'],ctx({device:'mobile'})),true);
 assert.equal(rule(['device','is','desktop'],ctx({device:'tablet'})),false);
 // Basket abandonment: items in the basket and exit intent, or idling for the set time.
 assert.equal(rule(['basket','gte',30],ctx({basket:2,exit:true})),true);
 assert.equal(rule(['basket','gte',30],ctx({basket:2,idle:31})),true);
 assert.equal(rule(['basket','gte',30],ctx({basket:0,exit:true})),false);
 assert.equal(rule(['hours','is','inside'],ctx({open:true})),true);
 assert.equal(rule(['hours','is','outside'],ctx({open:true})),false);
 assert.equal(rule(['hours','is','outside'],ctx({open:null})),false,'unknown hours never match');
 assert.equal(rule(['unknown_future_type','is','x'],ctx()),false,'an unknown condition never shows a message');
 // AND / OR.
 const both=[['url','contains','gown'],['time_on_page','gte',10]];
 assert.equal(matches({a:'all',r:both},ctx({time:5})),false);
 assert.equal(matches({a:'all',r:both},ctx({time:10})),true);
 assert.equal(matches({a:'any',r:both},ctx({time:5})),true);
 assert.equal(matches({a:'any',r:[['url','contains','blog'],['time_on_page','gte',10]]},ctx({time:5})),false);
 assert.equal(matches({a:'all',r:[]},ctx()),false,'a message with no conditions is never shown');
 // Device detection.
 assert.equal(page({ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148'}).runtime.internals.device(),'mobile');
 assert.equal(page({ua:'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'}).runtime.internals.device(),'tablet');
 assert.equal(page({ua:'Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/120'}).runtime.internals.device(),'tablet');
 assert.equal(page().runtime.internals.device(),'desktop');
 // Opening hours in the business's time zone (Monday 09:00 to 17:00 London; 07/12/2026 is a Monday).
 const hours={z:'Europe/London',w:[[1,540,1020]]};
 assert.equal(runtime.internals.hoursOpen(hours,new Date('2026-12-07T10:00:00Z')),true);
 assert.equal(runtime.internals.hoursOpen(hours,new Date('2026-12-07T17:30:00Z')),false);
 assert.equal(runtime.internals.hoursOpen(hours,new Date('2026-12-06T10:00:00Z')),false,'Sunday is closed');
});

test('page signals: campaign parameters, visits, pages, scroll, exit intent, idle and the basket hook',()=>{
 const local=storageArea(),session=storageArea();
 const first=page({local,session});
 first.runtime.config(cfg(message('m1',[['time_on_page','gte',999]])));
 let c=first.runtime.internals.context();
 assert.deepEqual([c.visits,c.pages,c.returning,c.utm.utm_campaign,c.clicks.gclid],[1,1,false,'spring',1]);
 // Desktop exit intent: the pointer leaves the top of the window.
 first.runtime.internals.onLeave({clientY:5,relatedTarget:null});assert.equal(first.runtime.internals.context().exit,false);
 first.runtime.internals.onLeave({clientY:0,relatedTarget:null});assert.equal(first.runtime.internals.context().exit,true);
 // Scroll depth is measured once per frame from reads only.
 first.win.pageYOffset=1200;first.listeners.scroll.forEach(f=>f());assert.equal(first.runtime.internals.context().scroll,50);
 first.advance(45_000);assert.ok(first.runtime.internals.context().idle>=45);
 first.listeners.mousemove.forEach(f=>f());assert.equal(first.runtime.internals.context().idle,0);
 // Commerce hook: window.dispatchEvent(new CustomEvent('engage:basket',{detail:{count:2}})).
 first.listeners['engage:basket'].forEach(f=>f({detail:{count:2}}));assert.equal(first.runtime.internals.context().basket,2);
 first.listeners['engage:basket'].forEach(f=>f({detail:{items:[]}}));assert.equal(first.runtime.internals.context().basket,0);
 // Next page in the same visit: one visit, two pages, campaign kept for the visit.
 const second=page({local,session,href:'https://shop.example/contact'});second.runtime.config(cfg(message('m1',[['time_on_page','gte',999]])));
 c=second.runtime.internals.context();assert.deepEqual([c.visits,c.pages,c.utm.utm_campaign],[1,2,'spring']);
 // A new visit (new session): returning visitor.
 const third=page({local,session:storageArea(),href:'https://shop.example/'});third.runtime.config(cfg(message('m1',[['time_on_page','gte',999]])));
 c=third.runtime.internals.context();assert.deepEqual([c.visits,c.pages,c.returning,c.utm.utm_campaign],[2,1,true,undefined]);
 // Mobile exit intent: a fast flick back up the page after reading down it.
 const phone=page({ua:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile/15E148'});phone.runtime.config(cfg(message('m1',[['time_on_page','gte',999]])));
 phone.win.pageYOffset=2000;phone.advance(1000);phone.listeners.scroll.forEach(f=>f());
 phone.win.pageYOffset=200;phone.advance(100);phone.listeners.scroll.forEach(f=>f());
 assert.equal(phone.runtime.internals.context().exit,true);
 // Passive listeners for scroll and activity, so the page never waits for the script.
 for(const name of ['scroll','mousemove','touchstart','wheel','keydown'])assert.ok(first.options[name].every((o:any)=>o?.passive===true),name);
});

test('a message appears after the conditions hold, at most once per page view, in priority order, and listeners stop',()=>{
 const p=page();
 p.runtime.config(cfg(message('first',[['time_on_page','gte',30]],{t:['First']}),message('second',[['time_on_page','gte',10]],{t:['Second']}),message('third',[['time_on_page','gte',10]],{t:['Third']})));
 assert.equal(p.runtime.evaluate(),null);
 p.advance(10_000);assert.equal(p.runtime.evaluate(),'second','the highest-priority message whose conditions hold');
 assert.equal(p.bubble().children.find((c:any)=>c.tag==='p').textContent,'Second');
 p.advance(30_000);assert.equal(p.runtime.evaluate(),null,'never a second message on the same page view');
 assert.equal(p.runtime.internals.state().listeners,0,'every listener is removed once a message is shown');
 assert.deepEqual(p.posts[0],{type:'detent:proactive-event',event:'impression',id:'second',variant:'a'});
 // Opening it records an open and asks the chat to show the message; a quick reply is passed on as the first reply.
 const withReplies=page();withReplies.runtime.config(cfg(message('q',[['time_on_page','gte',0]],{q:['Which option suits me?'],vo:1,j:'route-pricing'})));
 const buttons=withReplies.bubble().children[2].children;
 assert.deepEqual(buttons.map((b:any)=>b.textContent),['Which option suits me?','Talk by voice']);
 buttons[0].onclick();
 assert.equal(withReplies.opened[0].reply,'Which option suits me?');
 assert.equal(withReplies.opened[0].route,'route-pricing');
 assert.equal(withReplies.opened[0].voice,false);
 assert.ok(withReplies.posts.some(m=>m.type==='detent:proactive-event'&&m.event==='open'));
 assert.ok(withReplies.posts.some(m=>m.type==='detent:proactive-open'&&m.reply==='Which option suits me?'));
 assert.equal(withReplies.bubble(),undefined,'the bubble closes when the chat opens');
 // The voice invitation only opens the chat with voice suggested; nothing starts a microphone.
 const voice=page();voice.runtime.config(cfg(message('v',[['time_on_page','gte',0]],{vo:1})));
 voice.bubble().children[2].children.find((b:any)=>b.textContent==='Talk by voice').onclick();
 assert.equal(voice.opened[0].voice,true);assert.equal(voice.opened[0].reply,undefined);
});

test('frequency caps: once per visitor, once per visit and cool-down days',()=>{
 const local=storageArea();
 const visitorOnce=message('once',[['time_on_page','gte',0]],{f:[1,0,0]});
 let p=page({local});p.runtime.config(cfg(visitorOnce));assert.equal(p.runtime.internals.state().shown,true);
 p=page({local,session:storageArea()});p.runtime.config(cfg(visitorOnce));assert.equal(p.runtime.internals.state().shown,false,'never again for this visitor');

 const local2=storageArea(),session2=storageArea();
 const perVisit=message('visit',[['time_on_page','gte',0]],{f:[0,1,0]});
 p=page({local:local2,session:session2});p.runtime.config(cfg(perVisit));assert.equal(p.runtime.internals.state().shown,true);
 p=page({local:local2,session:session2});p.runtime.config(cfg(perVisit));assert.equal(p.runtime.internals.state().shown,false,'not again in the same visit');
 p=page({local:local2,session:storageArea()});p.runtime.config(cfg(perVisit));assert.equal(p.runtime.internals.state().shown,true,'shown again on the next visit');

 const local3=storageArea(),day=86_400_000;
 const cooled=message('cool',[['time_on_page','gte',0]],{f:[0,0,3]});
 p=page({local:local3,start:10*day});p.runtime.config(cfg(cooled));assert.equal(p.runtime.internals.state().shown,true);
 p=page({local:local3,session:storageArea(),start:12*day});p.runtime.config(cfg(cooled));assert.equal(p.runtime.internals.state().shown,false,'inside the three-day cool-down');
 p=page({local:local3,session:storageArea(),start:13*day+1});p.runtime.config(cfg(cooled));assert.equal(p.runtime.internals.state().shown,true,'after the cool-down');
 // A capped message lets the next one in priority order through.
 const local4=storageArea();
 p=page({local:local4});p.runtime.config(cfg(visitorOnce));
 p=page({local:local4,session:storageArea()});p.runtime.config(cfg(visitorOnce,message('next',[['time_on_page','gte',0]])));
 assert.equal(p.posts.find(m=>m.event==='impression').id,'next');
});

test('dismissal memory and closing the chat: never shown again after dismissing, nothing for the rest of the visit after closing',()=>{
 const local=storageArea(),session=storageArea();
 const m=message('d',[['time_on_page','gte',0]],{f:[0,0,0]});
 let p=page({local,session});p.runtime.config(cfg(m));
 p.bubble().children[0].onclick();
 assert.equal(p.bubble(),undefined);
 p=page({local,session:storageArea()});p.runtime.config(cfg(m));assert.equal(p.runtime.internals.state().shown,false,'a dismissed message stays dismissed on later visits');
 assert.equal(JSON.parse(local.getItem('detent_pa_site-key')!).d.d,1);
 // Closing the chat this session stops every proactive message for the visit, even a different one.
 const s2=storageArea(),l2=storageArea();
 p=page({local:l2,session:s2});p.runtime.config(cfg(message('x',[['time_on_page','gte',60]])));
 p.runtime.opened();p.runtime.closed();p.advance(61_000);assert.equal(p.runtime.evaluate(),null);
 p=page({local:l2,session:s2});p.runtime.config(cfg(message('y',[['time_on_page','gte',0]])));assert.equal(p.runtime.internals.state().shown,false,'closed this session');
 p=page({local:l2,session:storageArea()});p.runtime.config(cfg(message('y',[['time_on_page','gte',0]])));assert.equal(p.runtime.internals.state().shown,true,'a new visit may show again');
 // While the chat is open nothing is shown.
 p=page();p.runtime.opened();p.runtime.config(cfg(message('z',[['time_on_page','gte',0]])));assert.equal(p.runtime.internals.state().shown,false);
});

test('privacy: Do Not Track, Global Privacy Control and the page consent hook stop everything, and nothing is stored',()=>{
 for(const options of [{dnt:'1'},{consent:false}]){
  const local=storageArea();const p=page({local,...options});p.runtime.config(cfg(message('m',[['time_on_page','gte',0]])));
  assert.equal(p.runtime.internals.state().shown,false);assert.equal(local.map.size,0,'nothing written to the visitor device');
 }
 const gpc=page();gpc.win.navigator.globalPrivacyControl=true;gpc.runtime.config(cfg(message('m',[['time_on_page','gte',0]])));assert.equal(gpc.runtime.internals.state().shown,false);
});

test('kill-switch guard: nothing is shown until the chat frame confirms the assistant is on, and an off assistant clears everything',()=>{
 // Server side.
 const workspace={id:'A',status:'active',business_name:'Acme'};
 const rows=[{id:'m1',workspace_id:'A',enabled:true,priority:1,text_a:'Hello',conditions:[{type:'time_on_page',op:'gte',value:5}],match:'all'}];
 assert.ok(buildProactiveConfig({workspace,messages:rows}));
 for(const off of [{status:'paused'},{customer_state:'suspended'},{assistant_enabled:false},{enabled:false},{kill_switch:true},{assistant_off:true}]){
  assert.equal(assistantSwitchedOff({...workspace,...off}),true,JSON.stringify(off));
  assert.equal(buildProactiveConfig({workspace:{...workspace,...off},messages:rows}),null,JSON.stringify(off));
 }
 assert.equal(buildProactiveConfig({workspace,messages:rows.map(row=>({...row,enabled:false}))}),null,'no enabled message, nothing sent');
 // Browser side: a cached configuration measures page signals but never shows on its own.
 const local=storageArea();
 let p=page({local});p.runtime.config(cfg(message('m',[['time_on_page','gte',0]],{f:[0,0,0]})));assert.equal(p.runtime.internals.state().shown,true);
 p=page({local,session:storageArea()});
 assert.equal(p.runtime.internals.state().config?.m?.[0]?.id,'m','the cached rules load at once');
 p.advance(5000);assert.equal(p.runtime.evaluate(),null,'not shown before the frame confirms for this page view');
 p.runtime.config({config:null});
 assert.equal(local.getItem('detent_pc_site-key'),null,'the cached configuration is removed when the assistant is off');
 assert.equal(p.runtime.evaluate(),null);
 p=page({local,session:storageArea()});assert.equal(p.runtime.internals.state().config,null);
 p.runtime.config({config:{v:1,on:false,m:[message('m',[['time_on_page','gte',0]])]}});assert.equal(p.runtime.internals.state().shown,false);
 // A message already on screen is removed if the assistant is switched off.
 p=page();p.runtime.config(cfg(message('m',[['time_on_page','gte',0]])));assert.ok(p.bubble());
 p.runtime.config({config:null});assert.equal(p.bubble(),undefined);
 // Events are held until the chat frame is ready, then delivered.
 p=page({local:storageArea()});assert.equal(p.posts.length,0);
});

test('A/B split is even, sticky per visitor, and impressions are reported per variant',()=>{
 let b=0;const runs=4000;
 for(let i=0;i<runs;i++){const p=page({random:(i+0.5)/runs});p.runtime.config(cfg(message('ab',[['time_on_page','gte',0]],{t:['Version A','Version B']})));if(p.posts.find(m=>m.event==='impression').variant==='b')b++;}
 assert.ok(Math.abs(b/runs-0.5)<0.01,'split evenly: '+b+' of '+runs);
 const local=storageArea();
 let p=page({local,random:0.9});p.runtime.config(cfg(message('ab',[['time_on_page','gte',0]],{t:['Version A','Version B'],f:[0,0,0]})));
 assert.equal(p.bubble().children.find((c:any)=>c.tag==='p').textContent,'Version B');
 p=page({local,session:storageArea(),random:0.1});p.runtime.config(cfg(message('ab',[['time_on_page','gte',0]],{t:['Version A','Version B'],f:[0,0,0]})));
 assert.equal(p.posts.find(m=>m.event==='impression').variant,'b','the same visitor keeps the same version');
 p=page({random:0.9});p.runtime.config(cfg(message('single',[['time_on_page','gte',0]])));assert.equal(p.posts.find(m=>m.event==='impression').variant,'a','no B text, always A');
 // Server counts per variant.
 const stats=statsByMessage([{message_id:'m',variant:'a',impressions:3,opens:1,replies:1,leads:0},{message_id:'m',variant:'b',impressions:2,opens:2,replies:1,leads:1},{message_id:'m',variant:'c',impressions:9}]);
 assert.deepEqual(stats.m,{a:{impressions:3,opens:1,replies:1,leads:0},b:{impressions:2,opens:2,replies:1,leads:1}});
});

test('personalisation tokens: page title, business name and a remembered first name with fallback',()=>{
 const {render}=page().runtime.internals;
 assert.equal(render('Questions about {{page_title}}?',ctx()),'Questions about Ivory gown?');
 assert.equal(render('Welcome to {{business_name}}.',ctx()),'Welcome to Acme Bridal.');
 assert.equal(render('Welcome back, {{first_name|there}}.',ctx({firstName:'Sam'})),'Welcome back, Sam.');
 assert.equal(render('Welcome back, {{first_name|there}}.',ctx()),'Welcome back, there.');
 assert.equal(render('Welcome back, {{first_name}}!',ctx()),'Welcome back!','no name and no fallback leaves tidy text');
 assert.equal(render('{{page_title}}',ctx({title:'x'.repeat(200)})).length,80);
 // The first name reaches the page only with the configuration and is never written to the website's storage.
 const local=storageArea();const p=page({local});
 p.runtime.config({config:{v:1,on:true,biz:'Acme',fn:'Sam',m:[message('n',[['time_on_page','gte',0]],{t:['Hi {{first_name|there}}']})]}});
 assert.equal(p.bubble().children.find((c:any)=>c.tag==='p').textContent,'Hi Sam');
 assert.ok(!String(local.getItem('detent_pc_site-key')).includes('Sam'));
 assert.ok(![...local.map.values()].some(value=>value.includes('Sam')));
 // Server: first name only, letters only.
 assert.equal(firstNameFrom('Samantha Jones'),'Samantha');
 assert.equal(firstNameFrom('sam@example.com'),'');
 assert.equal(firstNameFrom('07700 900123'),'');
 assert.equal(firstNameFrom('Zoë'),'Zoë');
});

test('returning visitor first name needs the visitor memory token, a usable earlier conversation and a name given there',async()=>{
 const token='a'.repeat(64),digest=await digestToken('visitor-memory\n'+token);
 const workspace={id:'A',status:'active',business_name:'Acme',conversation_retention_days:30,capabilities:['proactive_v1']};
 const now=new Date().toISOString();
 const rows=[{id:'m1',workspace_id:'A',enabled:true,priority:1,text_a:'Welcome back, {{first_name|there}}.',conditions:[{type:'visitor',op:'is',value:'returning'}],match:'all'}];
 const {service}=memoryService({ProactiveMessage:rows,Conversation:[{id:'c1',workspace_id:'A',memory_digest:digest,updated_date:now,conversation_state:recordFacts(undefined,[{concept:'contact.name',value:'Sam Jones',raw:'Sam Jones',status:'confirmed'}],{channel:'text',at:now}).state}]});
 clearProactiveCache();
 assert.equal((await proactiveForWidget(service,workspace,{memoryToken:token}))?.fn,'Sam');
 clearProactiveCache();
 assert.equal((await proactiveForWidget(service,workspace,{}))?.fn,undefined,'no token, no name');
 clearProactiveCache();
 assert.equal((await proactiveForWidget(service,workspace,{memoryToken:'b'.repeat(64)}))?.fn,undefined,'another device, no name');
 clearProactiveCache();
 assert.equal(await proactiveForWidget(service,{...workspace,status:'paused'},{memoryToken:token}),null);
});

test('configuration size budget: the six templates fit in 5 KB, and an oversized set is trimmed by priority',()=>{
 assert.equal(PROACTIVE_TEMPLATES.length,6);
 const workspace={id:'A',status:'active',business_name:'Acme Bridal and Formal Wear'};
 const rows=PROACTIVE_TEMPLATES.map((template,index)=>({id:'0123456789abcdef0123456'+index,workspace_id:'A',...validateMessage({...fromTemplate(template.key),enabled:true,priority:index+1}).message}));
 const config=buildProactiveConfig({workspace,messages:rows,connections:[]});
 assert.equal(config.m.length,6);
 assert.ok(configBytes(config)<=CONFIG_BUDGET_BYTES,'typical configuration is '+configBytes(config)+' bytes');
 assert.ok(config.h&&config.h.w.length===5,'opening hours from the calendar defaults are included when a message needs them');
 const huge=Array.from({length:20},(_v,i)=>({id:'id'+i,workspace_id:'A',enabled:true,priority:i+1,text_a:'x'.repeat(280),text_b:'y'.repeat(280),ab_test:true,quick_replies:['q'.repeat(40),'r'.repeat(40),'s'.repeat(40),'t'.repeat(40)],match:'all',conditions:Array.from({length:12},()=>({type:'url',op:'contains',value:'z'.repeat(200)}))}));
 const capped=buildProactiveConfig({workspace,messages:huge});
 assert.ok(configBytes(capped)<=16384);assert.equal(capped.m[0].id,'id0','highest priority kept');
 // Hours from connected calendars, any host open counts.
 const hours=compactHours([{timezone:'Europe/London',working_hours:['1:09:00-12:00']},{working_hours:['1:13:00-17:00','6:10:00-14:00']}]);
 assert.deepEqual(hours,{z:'Europe/London',w:[[1,540,720],[1,780,1020],[6,600,840]]});
});

test('the console validates every message it saves',()=>{
 const good={name:'Pricing help',text_a:'Comparing options?',conditions:[{type:'url',op:'contains',value:'pricing'}]};
 assert.ok(validateMessage(good).message);
 assert.match(validateMessage({...good,name:''}).error,/name/);
 assert.match(validateMessage({...good,text_a:''}).error,/message/);
 assert.match(validateMessage({...good,text_a:'x'.repeat(281)}).error,/280/);
 assert.match(validateMessage({...good,ab_test:true,text_b:''}).error,/version \(B\)/);
 assert.match(validateMessage({...good,conditions:[]}).error,/condition/);
 assert.match(validateMessage({...good,quick_replies:['a','b','c','d','e']}).error,/4/);
 assert.match(validateMessage({...good,journey_route:'gone'},{routes:[{id:'r1',label:'Pricing'}]}).error,/journey/);
 assert.equal(validateMessage({...good,journey_route:'r1'},{routes:[{id:'r1',label:'Pricing'}]}).message.journey_label,'Pricing');
 assert.equal(validateMessage({...good,text_a:'Hi <b>there</b>'}).message.text_a,'Hi bthere/b','plain text only');
 assert.equal(validateCondition({type:'scroll',op:'gte',value:150}).rule.value,100);
 assert.match(validateCondition({type:'nope'}).error,/condition/);
 assert.match(validateCondition({type:'url',op:'regex',value:'x'}).error,/compared/);
 assert.match(validateCondition({type:'device',op:'is',value:'watch'}).error,/value/);
 assert.match(validateCondition({type:'time_on_page',op:'gte',value:-1}).error,/number/);
 for(const [type,spec] of Object.entries(CONDITION_TYPES)){
  const value=spec.value==='number'?5:Array.isArray(spec.value)?spec.value[0]:spec.value==='none'?'':'x';
  assert.ok(validateCondition({type,op:spec.ops[0],value}).rule,type);
 }
 for(const template of PROACTIVE_TEMPLATES)assert.ok(validateMessage(fromTemplate(template.key)).message,template.key);
 for(const template of PROACTIVE_TEMPLATES)assert.ok(!/—/.test(template.text_a+template.text_b+template.name),'no em dashes');
});

test('a linked Conversation Web journey starts only on a conversation with no route yet',()=>{
 const graph={routes:[{id:'r1',label:'Book',entry:'n1'},{id:'r2',label:'Broken',entry:'missing'}],nodes:[{id:'n1'}],edges:[]};
 assert.equal(proactiveRouteEntry(graph,{route:'r1'},{route:''})?.id,'r1');
 assert.equal(proactiveRouteEntry(graph,{route:'r1'},{route:'r9'}),null,'an active route is not replaced');
 assert.equal(proactiveRouteEntry(graph,{route:'r2'},{}),null);
 assert.equal(proactiveRouteEntry(graph,{route:'nope'},{}),null);
 assert.equal(proactiveRouteEntry(graph,undefined,{}),null);
 assert.deepEqual(journeyRoutes({meta:{conversation_web:graph}}),[{id:'r1',label:'Book'},{id:'r2',label:'Broken'}]);
});

const WORKSPACE={id:'A',owner_email:'owner@example.invalid',embed_key:'public-key-A',status:'active',capabilities:['proactive_v1'],business_name:'Acme',website_url:'https://acme.example',allowed_origins:['https://acme.example']};
async function consoleHarness(){
 const {service,tables}=memoryService({Workspace:[structuredClone(WORKSPACE),{id:'B',owner_email:'b@example.invalid',embed_key:'public-key-B',status:'active'}],ProactiveMessage:[{id:'other',workspace_id:'B',name:'Theirs',enabled:true,text_a:'Hi',conditions:[{type:'idle',op:'gte',value:5}]}],ProactiveStat:[],StaffAuditEvent:[]});
 let user:any={email:'owner@example.invalid',role:'user'};
 const {default:handler}=await loadSource('server/functions/manageProactiveMessages/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  // The audit writer is the shared helper's job (tested with it); here it records which actions were audited.
  '../../shared/staff-audit.ts':{recordStaffAudit:async(_service:any,input:any)=>{tables.StaffAuditEvent.push({action:input.action,detail:JSON.stringify({before:input.before??null,after:input.after??null}),workspace_id:input.workspaceId});}},
  '../../shared/bd.ts':{activeConfig:async()=>({meta:{conversation_web:{routes:[{id:'route-1',label:'Book a fitting',entry:'n1'}],nodes:[{id:'n1'}],edges:[]}}})},
 });
 const call=async(body:any)=>{const response=await handler(new Request('https://engage.example/api',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 return {call,tables,setUser:(next:any)=>{user=next;}};
}

test('console handler: templates, save, turn on, edit with revision check, delete, tenant isolation and audit',async()=>{
 const {call,tables,setUser}=await consoleHarness();
 let result=await call({action:'list'});
 assert.equal(result.status,200);assert.equal(result.data.messages.length,0,'another workspace is never listed');
 assert.equal(result.data.templates.length,6);assert.deepEqual(result.data.routes,[{id:'route-1',label:'Book a fitting'}]);
 const draft=(await call({action:'template',key:'pricing-help'})).data.draft;
 assert.equal(draft.enabled,false);assert.equal(draft.ab_test,true);
 result=await call({action:'save',message:{...draft,journey_route:'route-1',voice_invite:true}});
 assert.equal(result.status,200,JSON.stringify(result.data));
 const saved=result.data.messages[0];
 assert.equal(saved.journey_label,'Book a fitting');assert.equal(saved.revision,1);assert.deepEqual(saved.stats.b,{impressions:0,opens:0,replies:0,leads:0});
 result=await call({action:'toggle',id:saved.id,enabled:true,expectedRevision:1});
 assert.equal(result.data.messages[0].enabled,true);assert.match(result.data.message,/within a minute/);
 assert.ok(result.data.configBytes>0&&result.data.configBytes<result.data.configBudget);
 result=await call({action:'save',id:saved.id,expectedRevision:1,message:{...saved,name:'Stale'}});
 assert.equal(result.status,409,'an out-of-date edit is refused');
 result=await call({action:'save',id:saved.id,expectedRevision:2,message:{...saved,name:'Pricing help (edited)'}});
 assert.equal(result.data.messages[0].name,'Pricing help (edited)');
 result=await call({action:'save',message:{...draft,conditions:[]}});assert.equal(result.status,400);
 result=await call({action:'toggle',id:'other',enabled:false});assert.equal(result.status,404,'another workspace message cannot be changed');
 assert.equal(tables.ProactiveMessage.find((row:any)=>row.id==='other').enabled,true);
 assert.deepEqual(tables.StaffAuditEvent.map((row:any)=>row.action),['proactive_message.create','proactive_message.on','proactive_message.update']);
 assert.ok(!tables.StaffAuditEvent.some((row:any)=>String(row.detail).includes('Comparing options')),'message text is not written to the audit log');
 tables.ProactiveStat.push({id:'s1',workspace_id:'A',message_id:saved.id,variant:'a',impressions:4});
 result=await call({action:'delete',id:saved.id});
 assert.equal(result.data.messages.length,0);assert.equal(tables.ProactiveStat.length,0,'its counts are deleted with it');
 setUser({email:'stranger@example.invalid',role:'user'});
 assert.equal((await call({action:'list'})).status,403);
 setUser(null);
 assert.equal((await call({action:'list'})).status,401);
});

test('public event counter: allowed origin, own message, known event and variant only; counts never collide',async()=>{
 const {service,tables}=memoryService({Workspace:[structuredClone(WORKSPACE),{id:'B',embed_key:'public-key-B',status:'active',allowed_origins:['https://b.example']}],
  ProactiveMessage:[{id:'m1',workspace_id:'A',name:'One',text_a:'Hi'},{id:'mB',workspace_id:'B',name:'Theirs',text_a:'Hi'}],ProactiveStat:[]});
 let allowed=true;
 const {default:handler}=await loadSource('server/functions/recordProactiveEvent/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service,entities:service.entities})},
  '../../runtime/store.ts':{atomic:async(_key:string,work:any)=>work()},
  '../../shared/access.ts':{findWorkspaceByKey:async(_client:any,key:string)=>tables.Workspace.find((row:any)=>row.embed_key===key)||null},
  '../../shared/guardrails.ts':{widgetAccess:async()=>allowed},
 });
 const send=async(body:any)=>{const response=await handler(new Request('https://engage.example/api',{method:'POST',body:JSON.stringify({key:'public-key-A',hostOrigin:'https://acme.example',messageId:'m1',variant:'a',event:'impression',...body})}));return response.status;};
 assert.equal(await send({}),200);assert.equal(await send({}),200);assert.equal(await send({event:'open',variant:'b'}),200);
 assert.equal(await send({event:'reply'}),200);assert.equal(await send({event:'lead'}),200);
 assert.equal(await send({event:'purchase'}),400);assert.equal(await send({variant:'c'}),400);
 assert.equal(await send({messageId:'mB'}),404,'another workspace message is refused');
 allowed=false;assert.equal(await send({}),403,'a website not allowed for this assistant is refused');allowed=true;
 tables.Workspace[0].status='paused';assert.equal(await send({}),403,'a switched-off assistant records nothing');tables.Workspace[0].status='active';
 const a=tables.ProactiveStat.find((row:any)=>row.variant==='a'),b=tables.ProactiveStat.find((row:any)=>row.variant==='b');
 assert.deepEqual([a.impressions,a.opens,a.replies,a.leads],[2,0,1,1]);assert.deepEqual([b.impressions,b.opens],[0,1]);
 // Under the per-message lock, concurrent visitors never lose a count.
 const locks=new Map<string,Promise<any>>();
 const lock=(key:string,work:any)=>{const previous=locks.get(key)||Promise.resolve();const next=previous.then(work,work);locks.set(key,next.catch(()=>{}));return next;};
 const mem=memoryService({ProactiveStat:[]});
 await Promise.all(Array.from({length:25},()=>recordProactiveEvent(mem.service,{workspaceId:'A',messageId:'m1',variant:'a',event:'impression',lock})));
 assert.equal(mem.tables.ProactiveStat.length,1);assert.equal(mem.tables.ProactiveStat[0].impressions,25);
});
