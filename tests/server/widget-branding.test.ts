// Build five (widget branding): the business's colour and logo across the visitor chat.
// - widgetTheme: text on the accent always reaches WCAG AA (4.5:1); a colour that cannot is darkened (same hue and
//   saturation) until white text does; links (4.5:1) and the focus ring (3:1) are darkened the same way against the
//   chat's background when the colour is too pale. Navy only when no valid colour is saved.
// - mergeBranding: how the chat applies a /api/widget-config answer to the colour and logo it is showing.
// - The chat (WidgetChat.jsx): the logo beside the assistant's messages with the default avatar on a load error, a live
//   team member's messages without it, and the branding refresh kept off the reply path (one cached GET, at most once a
//   minute, only while the chat is open and its tab visible).
// - Server: a newly saved colour or logo reaches /api/widget-config (the refresh's source) without a reload, and
//   getWidgetConfig sends only a valid #rrggbb colour. Real API on SQLite with the provider stub; no provider is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {AA_NON_TEXT,AA_TEXT,BRANDING_CHECK_MS,DEFAULT_ACCENT,DEFAULT_AVATAR,contrast,hslChannels,logoSource,safeLogoUrl,toHsl,fromHsl,mergeBranding,showsLogo,textOn,widgetTheme} from '../../src/components/widget/branding.js';

const BACKGROUND='#F9FAFB';

test('contrast: the WCAG 2 formula',()=>{
 assert.equal(Math.round(contrast('#FFFFFF','#000000')*10)/10,21);
 assert.equal(contrast('#123456','#123456'),1);
 assert.ok(contrast(DEFAULT_ACCENT,'#FFFFFF')>15,'navy on white');
 assert.equal(hslChannels('#FFFFFF'),'0 0% 100%');
 assert.equal(hslChannels('#FF0000'),'0 100% 50%');
});

test('widgetTheme: a dark brand colour keeps white text, a bright one gets navy text, both at least 4.5:1',()=>{
 const wine=widgetTheme('#7a1f3d');
 assert.equal(wine.accent,'#7A1F3D');assert.equal(wine.text,'#FFFFFF');assert.equal(wine.fallback,false);
 assert.ok(contrast(wine.accent,wine.text)>=AA_TEXT);
 assert.equal(wine.link,'#7A1F3D','dark enough for links on the chat background');
 assert.equal(wine.focus,'#7A1F3D');
 const yellow=widgetTheme('#FFD400');
 assert.equal(yellow.accent,'#FFD400');assert.equal(yellow.text,DEFAULT_ACCENT);assert.equal(yellow.fallback,false);
 assert.ok(contrast(yellow.accent,yellow.text)>=AA_TEXT);
 assert.equal(yellow.adjusted,false,'the buttons keep the yellow itself');
 for(const [use,min] of [['link',AA_TEXT],['focus',AA_NON_TEXT]] as const){
  assert.notEqual(yellow[use],'#FFD400',use+': yellow on white would be unreadable');
  assert.notEqual(yellow[use],DEFAULT_ACCENT,use+': a darker yellow, not navy');
  assert.ok(contrast(yellow[use],BACKGROUND)>=min,use);
  assert.ok(Math.abs(toHsl(yellow[use]).h-toHsl('#FFD400').h)<=2,use+': same hue');
 }
 assert.equal(yellow.style['--primary'],hslChannels('#FFD400'));
 assert.equal(yellow.style['--primary-foreground'],hslChannels(DEFAULT_ACCENT));
});

test('widgetTheme: a mid colour that cannot reach 4.5:1 with white or navy text is darkened, keeping its hue; navy only when none is saved',()=>{
 for(const mid of ['#777777','#7F7F7F','#E0457B']){
  assert.ok(contrast(mid,'#FFFFFF')<AA_TEXT&&contrast(mid,DEFAULT_ACCENT)<AA_TEXT,mid+' is a true mid tone');
  const theme=widgetTheme(mid),before=toHsl(mid),after=toHsl(theme.accent);
  assert.equal(theme.fallback,false,mid);assert.equal(theme.adjusted,true,mid);assert.equal(theme.text,'#FFFFFF');
  assert.notEqual(theme.accent,DEFAULT_ACCENT,mid+': a darker shade of the colour, not navy');
  assert.ok(contrast(theme.accent,'#FFFFFF')>=AA_TEXT,mid);
  assert.ok(Math.abs(after.h-before.h)<=2&&Math.abs(after.s-before.s)<=0.03,mid+': same hue and saturation '+JSON.stringify({before,after}));
  assert.ok(after.l<before.l&&before.l-after.l<=0.08,mid+': only slightly darker ('+theme.accent+')');
  assert.equal(theme.requested,mid.toUpperCase(),'the header border still shows the configured colour');
 }
 assert.equal(widgetTheme('#7F7F7F').accent,'#757575');
 for(const bad of [undefined,'','red','#12345','#GGGGGG','javascript:alert(1)','#0E1B2A;background:url(x)']){
  const theme=widgetTheme(bad);
  assert.equal(theme.accent,DEFAULT_ACCENT,String(bad));assert.equal(theme.fallback,true);assert.equal(theme.requested,'');
 }
 assert.equal(widgetTheme('#0E1B2A').fallback,false,'the default itself is not a fallback');
});

test('widgetTheme: every colour in a sweep meets AA for text on the accent, links and the focus ring',()=>{
 const steps=['00','33','55','77','88','99','AA','CC','EE','FF'];
 let checked=0;
 for(const r of steps)for(const g of steps)for(const b of steps){
  const theme=widgetTheme('#'+r+g+b);checked++;
  assert.ok(contrast(theme.accent,theme.text)>=AA_TEXT,'text on #'+r+g+b);
  assert.ok(contrast(theme.link,BACKGROUND)>=AA_TEXT,'link for #'+r+g+b);
  assert.ok(contrast(theme.focus,BACKGROUND)>=AA_NON_TEXT,'focus ring for #'+r+g+b);
  assert.equal(theme.text,textOn(theme.accent));
  assert.equal(theme.fallback,false,'a valid colour never falls back to navy');
  // The browser draws exactly the checked colour: the HSL variables convert back to the same #rrggbb.
  for(const [name,hex] of [['--primary',theme.accent],['--primary-foreground',theme.text],['--ring',theme.focus]] as const){const [h,sat,l]=String((theme.style as any)[name]).replace(/%/g,'').split(' ').map(Number);assert.equal(fromHsl({h,s:sat/100,l:l/100}),hex,name+' for #'+r+g+b);}
  const requested='#'+r+g+b;
  if(contrast(requested,'#FFFFFF')>=AA_TEXT||contrast(requested,DEFAULT_ACCENT)>=AA_TEXT)assert.equal(theme.accent,requested,'a readable colour is kept as it is: '+requested);
  else{assert.equal(theme.adjusted,true);assert.ok(toHsl(theme.accent).l<toHsl(requested).l,'darker: '+requested);}
 }
 assert.equal(checked,1000);
});

test('logoSource and showsLogo: the logo with the default avatar after a load error; a live team member has none',()=>{
 const url='https://cdn.example.invalid/logo.png';
 assert.equal(logoSource(url,''),url);
 assert.equal(logoSource(url,url),DEFAULT_AVATAR,'a broken logo falls back to the default avatar');
 assert.equal(logoSource('https://cdn.example.invalid/new.png',url),'https://cdn.example.invalid/new.png','a new logo is tried again');
 assert.equal(logoSource('',''),DEFAULT_AVATAR);
 // Only https, an Engage path or the chat's own origin is ever drawn.
 for(const bad of ['javascript:alert(1)','data:image/svg+xml,<svg onload=alert(1)>','http://evil.example/x.png','//evil.example/x.png',' vbscript:x'])assert.equal(logoSource(bad,''),DEFAULT_AVATAR,bad);
 assert.equal(safeLogoUrl('/api/logo/w1/'+'a'.repeat(32)+'.png'),'/api/logo/w1/'+'a'.repeat(32)+'.png');
 assert.equal(safeLogoUrl('http://localhost:5173/api/logo/w1/x.png','http://localhost:5173'),'http://localhost:5173/api/logo/w1/x.png','the local copy\'s own origin');
 assert.equal(safeLogoUrl('http://localhost:9999/x.png','http://localhost:5173'),'');
 assert.equal(showsLogo({role:'agent',content:'Hello'}),true);
 assert.equal(showsLogo({role:'agent',content:'Hi, I am Sam',author:'Sam',liveId:'m1'}),false,'a live team member keeps their own treatment');
 assert.equal(showsLogo({role:'agent',content:'Sam has joined',author:'',liveId:'m2'}),false,'live handover notices too');
 assert.equal(showsLogo({role:'visitor',content:'Hello'}),false);
});

test('mergeBranding: applies a saved colour and logo, a removed logo and colour, and ignores off and errors',()=>{
 const shown={accentColour:'#0E1B2A',logoUrl:'https://engage.example.invalid/api/logo/w1/aaa.png'};
 assert.equal(mergeBranding(shown,{status:'on',accentColour:'#0E1B2A',logoUrl:shown.logoUrl}),shown,'nothing changed: the same object, no re-render');
 assert.deepEqual(mergeBranding(shown,{status:'on',accentColour:'#7A1F3D',logoUrl:'https://engage.example.invalid/api/logo/w1/bbb.png'}),{accentColour:'#7A1F3D',logoUrl:'https://engage.example.invalid/api/logo/w1/bbb.png'});
 assert.deepEqual(mergeBranding(shown,{status:'on',accentColour:'#7A1F3D'}),{accentColour:'#7A1F3D',logoUrl:''},'an https logo no longer reported was removed');
 assert.deepEqual(mergeBranding({accentColour:'#7A1F3D',logoUrl:''},{status:'on'}),{accentColour:DEFAULT_ACCENT,logoUrl:''},'no colour reported: the default');
 const local={accentColour:'#0E1B2A',logoUrl:'http://localhost:3000/api/logo/w1/aaa.png'};
 assert.equal(mergeBranding(local,{status:'on',accentColour:'#0e1b2a'}),local,'an http logo cannot be judged and is kept');
 for(const answer of [null,undefined,{status:'off'},{status:'unknown'},{error:'x'}])assert.equal(mergeBranding(shown,answer as any),shown,JSON.stringify(answer));
 assert.deepEqual(mergeBranding(shown,{status:'on',accentColour:'url(x)',logoUrl:'javascript:alert(1)'}),{accentColour:DEFAULT_ACCENT,logoUrl:''},'unsafe values are never applied');
});

test('the chat: logo beside the assistant\'s messages, colour on its root, refresh off the reply path',()=>{
 const widget=readFileSync(new URL('../../src/components/widget/WidgetChat.jsx',import.meta.url),'utf8');
 assert.match(widget,/showsLogo\(message\) && <img src=\{logo\}[^>]*data-message-logo=""[^>]*onError=\{logoFailed\}/,'each assistant message has the logo with the fallback');
 assert.match(widget,/data-header-logo="" onError=\{logoFailed\}/,'the header uses the same logo and fallback');
 assert.match(widget,/className=\{cn\('kb-branded [^']*',theme\.edge&&'kb-pale'\)\} style=\{theme\.style\}/,'the theme variables are set on the chat root, with kb-pale for a pale fill');
 assert.doesNotMatch(widget,/ring-\[#0E1B2A\]/,'the question box ring follows the theme');
 // The refresh: one GET of the cached public configuration, gated on visibility and an open frame, at most once a minute.
 assert.ok(BRANDING_CHECK_MS>=60_000,'no more than once a minute');
 const refresh=widget.slice(widget.indexOf('// Branding refresh:'),widget.indexOf("document.removeEventListener('visibilitychange', check)"));
 assert.ok(refresh.length>200,'the refresh effect is present');
 assert.match(refresh,/document\.visibilityState === 'hidden'/);
 assert.match(refresh,/window\.innerWidth > 0 && window\.innerHeight > 0/,'a closed chat (no frame size) checks nothing');
 assert.match(refresh,/now\(\) - last < BRANDING_CHECK_MS/);
 assert.match(refresh,/fetch\('\/api\/widget-config\?key='/,'the cached answer, not fresh=1');
 assert.doesNotMatch(refresh,/fresh=1|functions\.invoke|getWidgetConfig/,'no function call and no uncached read');
 assert.match(refresh,/if \(testHarness \|\| switchedOff/);
 // The reply path (ask) is unchanged: it never reads the configuration or the branding.
 const ask=widget.slice(widget.indexOf('const ask = async'),widget.indexOf('const {voiceProvider,voiceReady}=config;'));
 assert.ok(ask.length>1000);
 assert.doesNotMatch(ask,/widget-config|setBranding|mergeBranding|getWidgetConfig/,'nothing is added to a reply or a message');
 const css=readFileSync(new URL('../../src/components/widget/branding.css',import.meta.url),'utf8');
 assert.match(css,/\.kb-branded :focus-visible\{outline-color:var\(--kb-focus/);
 assert.match(css,/\.kb-branded a:not\(\.bg-primary\)\{color:var\(--kb-link/);
 assert.match(css,/\.kb-pale \.bg-primary:not\(:focus-visible\)\{box-shadow:inset 0 0 0 1px var\(--kb-edge/);
});

const dir=mkdtempSync(join(tmpdir(),'engage-widget-branding-'));
const ORIGIN='https://branding-widget.example.invalid';
Object.assign(process.env,{NODE_ENV:'development',DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),LOCAL_DATA_DIR:dir,ENGAGE_LOCAL_TEST:'true',
 PUBLIC_ORIGIN:ORIGIN,ENGAGE_PROVIDER_STUB:'on',OPENAI_API_KEY:'sk-stub-not-a-key',PROVIDER_STUB_FIRST_MS:'5',PROVIDER_STUB_ANSWER_MS:'5',ANSWER_CACHE:'off',ANSWER_WARM:'off',
 ENGAGE_INTERNAL_SECRET:'b'.repeat(48)});
const store=await import('../../server/runtime/store.ts');
const {createApp}=await import('../../server/app.ts');
const {seedBridalWorkspace}=await import('../../scripts/e2e-booking-seed.ts');
const app=await createApp();
const server=app.listen(0,'0.0.0.0');await new Promise(resolve=>server.once('listening',resolve));
const API='http://127.0.0.1:'+(server.address() as any).port;
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await store.closeDatabase().catch(()=>{});rmSync(dir,{recursive:true,force:true});});
const widgetConfig=async(key:string)=>(await fetch(API+'/api/widget-config?key='+encodeURIComponent(key))).json() as Promise<any>;
const getWidgetConfig=async(key:string)=>{const response=await fetch(API+'/api/functions/getWidgetConfig',{method:'POST',headers:{'content-type':'application/json',origin:ORIGIN},body:JSON.stringify({key,hostOrigin:ORIGIN})});return {status:response.status,data:await response.json() as any};};

test('server: a newly saved colour and logo reach the open chat\'s refresh without a reload; getWidgetConfig sends only #rrggbb',async()=>{
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_widget_branding_0001'});
 const Workspace=store.entity('Workspace');
 await Workspace.update(workspace.id,{accent_colour:'#0E1B2A',logo_asset:null,logo_url:''});
 const opened=await getWidgetConfig(workspace.embed_key);
 assert.equal(opened.status,200,JSON.stringify(opened.data));
 let shown={accentColour:opened.data.config.accentColour,logoUrl:opened.data.config.logoUrl};
 assert.deepEqual(shown,{accentColour:'#0E1B2A',logoUrl:''});
 // Staff save a new colour and upload a logo (manageWorkspaceLogo stores logo_asset; the address carries the hash).
 const hash='c'.repeat(32);
 await Workspace.update(workspace.id,{accent_colour:'#7A1F3D',logo_asset:{hash,ext:'png'}});
 shown=mergeBranding(shown,await widgetConfig(workspace.embed_key));
 assert.deepEqual(shown,{accentColour:'#7A1F3D',logoUrl:ORIGIN+'/api/logo/'+workspace.id+'/'+hash+'.png'},'the next check shows the new branding');
 // The logo is removed and the colour cleared.
 await Workspace.update(workspace.id,{accent_colour:'',logo_asset:null});
 shown=mergeBranding(shown,await widgetConfig(workspace.embed_key));
 assert.deepEqual(shown,{accentColour:DEFAULT_ACCENT,logoUrl:''});
 // A colour saved outside the settings screen's own check (an import, an old record) never reaches the chat as is.
 await Workspace.update(workspace.id,{accent_colour:'red;background:url(x)'});
 const odd=await getWidgetConfig(workspace.embed_key);
 assert.equal(odd.data.config.accentColour,'#0E1B2A');
 await Workspace.update(workspace.id,{accent_colour:'#ffd400'});
 assert.equal((await getWidgetConfig(workspace.embed_key)).data.config.accentColour,'#ffd400');
});

test('pale fills get an edge of 3:1 or more, in the chat (against its background) and on the chat button (against a white page)',()=>{
 for(const pale of ['#FFFFFF','#FFD400','#F4F4F4','#E8F7FF']){
  const theme=widgetTheme(pale);
  assert.ok(contrast(theme.accent,BACKGROUND)<AA_NON_TEXT,pale+' is pale');
  assert.ok(theme.edge&&contrast(theme.edge,BACKGROUND)>=AA_NON_TEXT,pale+': chat edge '+theme.edge);
  assert.equal((theme.style as any)['--kb-edge'],theme.edge);
  assert.ok(theme.pageEdge&&contrast(theme.pageEdge,'#FFFFFF')>=AA_NON_TEXT,pale+': page edge '+theme.pageEdge);
 }
 for(const strong of ['#7A1F3D','#0E1B2A','#7F7F7F','#E0457B']){const theme=widgetTheme(strong);assert.equal(theme.edge,'',strong);assert.equal(theme.pageEdge,'',strong);assert.equal((theme.style as any)['--kb-edge'],undefined);}
});

test('the chat button: the installation code carries the same colour rule as the chat and applies it on draw and on every colour change',async()=>{
 const {buildSnippet}=await import('../../src/components/embed/buildSnippet.js');
 const vm=await import('node:vm');
 for(const proactive of [true,false]){
  const code=buildSnippet('https://engage.example.invalid','ek_branding_0001','#FFD400','',{proactive});
  const source=/var COLOURS = \((function brandColours\(value\)[\s\S]*?\n\})\);\r?\n/.exec(code)?.[1];
  assert.ok(source,'the rule is in the code');
  const copy=vm.runInNewContext('('+source+')');
  const steps=['00','33','55','77','88','99','AA','CC','EE','FF'];
  for(const r of steps)for(const g of steps)for(const b of steps){
   const colour='#'+r+g+b,chat=widgetTheme(colour),button=copy(colour);
   for(const key of ['accent','text','link','focus','edge','pageEdge','adjusted','fallback'])assert.equal(button[key],(chat as any)[key],key+' for '+colour);
   assert.ok(contrast(button.accent,button.text)>=AA_TEXT,'label on '+colour);
  }
  for(const bad of ['','red','#12345',undefined])assert.equal(copy(bad).accent,DEFAULT_ACCENT);
  assert.doesNotMatch(code,/color:white/,'the label colour is never fixed at white');
  assert.match(code,/background:' \+ tone\(\)\.accent \+ ';color:' \+ tone\(\)\.text \+ ';/,'drawn with the checked colours');
  assert.match(code,/box-shadow:' \+ edge\(tone\(\)\) \+ ';'/,'drawn with the pale edge when needed');
  assert.match(code,/liveColour=c;paint\(\);/,'a colour change every 20 seconds repaints with the same rule');
  assert.match(code,/button\.style\.background = t\.accent; button\.style\.color = t\.text; edge\(t\); button\.style\.boxShadow = \(ring \? '0 0 0 3px #FFFFFF,0 0 0 6px #0E1B2A,' : ''\) \+ SHADOW;/,'a repaint keeps a keyboard focus ring that is showing');
  assert.match(code,/function edge\(t\) \{ SHADOW = \(t\.pageEdge \? 'inset 0 0 0 1px ' \+ t\.pageEdge \+ ',' : ''\) \+ LIFT; return SHADOW; \}/,'the edge lives in SHADOW, so focus and blur (unchanged) keep it');
  if(proactive)assert.match(code,/colour: COLOURS\(BASE\)\.link,/,'proactive message buttons use the shade readable on white');
  new Function(code.replace(/^<script>/,'').replace(/<\/script>$/,''));
 }
});
