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

// Build six (chat colours): banner, banner text, background and text colours (server/shared/widget-colours.mjs).
const colours=await import('../../server/shared/widget-colours.mjs');
const {bannerColours,chatColours,colourProblems,nearestPassing,savedColours,CHAT_SURFACE,CHAT_MUTED_TEXT}=colours;

test('build six defaults: with no banner, background or text colour the chat is drawn exactly as in build five',()=>{
 const steps=['00','55','88','CC','FF'];
 for(const r of steps)for(const g of steps)for(const b of steps){
  const colour='#'+r+g+b;
  assert.deepEqual(widgetTheme(colour,{}).style,widgetTheme(colour).style,colour);
  assert.deepEqual(widgetTheme(colour,{accentColour:colour,logoUrl:'https://x.example/l.png',bannerColour:'',backgroundColour:'nope',textColour:undefined}).style,widgetTheme(colour).style,colour+' with invalid or empty colours');
 }
 // Build five's own keys, and nothing else.
 assert.deepEqual(Object.keys(widgetTheme('#7A1F3D').style).sort(),['--kb-accent','--kb-focus','--kb-link','--kb-on-accent','--primary','--primary-foreground','--ring'].sort());
 const plain=chatColours({});
 assert.equal(plain.custom,false);assert.equal(plain.banner,null);
 assert.equal(plain.background,BACKGROUND);assert.equal(plain.surface,CHAT_SURFACE);assert.equal(plain.text,DEFAULT_ACCENT);assert.equal(plain.mutedText,CHAT_MUTED_TEXT);
 assert.deepEqual(savedColours({banner_colour:'',background_colour:'red',text_colour:'#12345'}),{});
 assert.deepEqual(savedColours({banner_colour:'#1f7a4d',banner_text_colour:'#ffffff',background_colour:'#FFF8EC',text_colour:'#3a2a1a',accent_colour:'#000000'}),{bannerColour:'#1F7A4D',bannerTextColour:'#FFFFFF',backgroundColour:'#FFF8EC',textColour:'#3A2A1A'});
});

test('build six contrast: text, secondary text, links and the focus ring meet AA on any customer background, with the text colour kept when it passes',()=>{
 const steps=['00','33','66','99','CC','FF'];let checked=0;
 const texts=['#000000','#FFFFFF','#3A2A1A','#777777','#E0457B','#1F7A4D'];
 for(const r of steps)for(const g of steps)for(const b of steps)for(const textColour of texts){
  const backgroundColour='#'+r+g+b,theme=widgetTheme('#7A1F3D',{backgroundColour,textColour}),chat=theme.chat;checked++;
  const label=textColour+' on '+backgroundColour;
  for(const [name,hex] of [['text',chat.text],['secondary text',chat.mutedText],['link',theme.link]] as const){
   assert.ok(contrast(hex,chat.background)>=AA_TEXT,name+' on the background: '+label);
   assert.ok(contrast(hex,chat.surface)>=AA_TEXT,name+' on the assistant bubble: '+label);
  }
  assert.ok(contrast(theme.focus,chat.background)>=AA_NON_TEXT,'focus ring: '+label);
  assert.ok(contrast(chat.error,chat.background)>=AA_TEXT,'error line: '+label);
  assert.equal(theme.edge,contrast(theme.accent,chat.background)<AA_NON_TEXT?theme.focus:'','pale edge against the customer background: '+label);
  if(contrast(textColour,backgroundColour)>=AA_TEXT)assert.equal(chat.text,textColour,'a passing text colour is kept: '+label);
  else{assert.equal(chat.textAdjusted,true,label);assert.equal(colourProblems({background_colour:backgroundColour,text_colour:textColour})[0]?.suggestion,chat.text,'the console suggests the colour the chat would draw: '+label);}
  // The browser draws the checked colours: the HSL variables convert back exactly.
  for(const [name,hex] of [['--foreground',chat.text],['--background',chat.background],['--muted',chat.surface],['--muted-foreground',chat.mutedText]] as const){const [h,sat,l]=String((theme.style as any)[name]).replace(/%/g,'').split(' ').map(Number);assert.equal(fromHsl({h,s:sat/100,l:l/100}),hex,name+' '+label);}
 }
 assert.equal(checked,216*texts.length);
 // Links and the focus ring are recomputed on a dark background (build five checked them against #F9FAFB only).
 const dark=widgetTheme('#0E1B2A',{backgroundColour:'#101820',textColour:'#F5F5F5'});
 assert.notEqual(dark.link,'#0E1B2A','navy links are unreadable on a dark background');
 assert.ok(contrast(dark.link,'#101820')>=AA_TEXT&&contrast(dark.focus,'#101820')>=AA_NON_TEXT);
 assert.equal(dark.chat.text,'#F5F5F5');
 assert.equal((dark.style as any)['--kb-text'],'#F5F5F5');
});

test('build six fallbacks: a failing saved combination is drawn with the nearest passing shade; a text colour alone keeps the standard background',()=>{
 const old=chatColours({backgroundColour:'#888888',textColour:'#777777'});
 assert.equal(old.textAdjusted,true);
 assert.ok(contrast(old.text,'#888888')>=AA_TEXT&&contrast(old.text,old.surface)>=AA_TEXT,old.text);
 assert.ok(Math.abs(toHsl(old.text).h-toHsl('#777777').h)<=2||['#000000','#FFFFFF'].includes(old.text),'same hue where a shade of it passes');
 const onlyText=widgetTheme('#7A1F3D',{textColour:'#3A2A1A'});
 assert.equal(onlyText.chat.text,'#3A2A1A');assert.equal(onlyText.chat.surface,CHAT_SURFACE);
 assert.equal((onlyText.style as any)['--background'],undefined,'the background variable is left alone');
 assert.equal(onlyText.link,widgetTheme('#7A1F3D').link,'links unchanged on the standard background');
 // nearestPassing: the colour itself when it passes, else the closest lightness that does.
 assert.equal(nearestPassing('#123456',()=>true),'#123456');
 const shade=nearestPassing('#E0457B',c=>contrast(c,'#FFFFFF')>=AA_TEXT);
 assert.ok(contrast(shade,'#FFFFFF')>=AA_TEXT&&toHsl(shade).l<toHsl('#E0457B').l);
});

test('build six banner: white or navy text at 4.5:1, a mid colour darkened like the accent, and a customer banner text colour kept only when it passes',()=>{
 assert.deepEqual(bannerColours(''),null);
 const green=bannerColours('#1F7A4D');
 assert.equal(green.fill,'#1F7A4D');assert.equal(green.text,'#FFFFFF');assert.equal(green.adjusted,false);
 const yellow=bannerColours('#FFD400');
 assert.equal(yellow.fill,'#FFD400');assert.equal(yellow.text,DEFAULT_ACCENT);
 const mid=bannerColours('#7F7F7F');
 assert.equal(mid.adjusted,true);assert.equal(mid.text,'#FFFFFF');assert.equal(mid.fill,widgetTheme('#7F7F7F').accent,'the same steps as the accent');
 const chosen=bannerColours('#1F7A4D','#FFF1C1');
 assert.equal(chosen.text,'#FFF1C1');assert.equal(chosen.fill,'#1F7A4D');
 const failing=bannerColours('#1F7A4D','#2A8A5A');
 assert.equal(failing.text,'#FFFFFF','a failing banner text colour falls back to the automatic one');assert.equal(failing.textFallback,true);
 const problems=colourProblems({banner_colour:'#1F7A4D',banner_text_colour:'#2A8A5A'});
 assert.equal(problems.length,1);assert.equal(problems[0].field,'banner_text_colour');
 assert.ok(contrast(problems[0].suggestion,'#1F7A4D')>=AA_TEXT,problems[0].suggestion);
 assert.match(problems[0].message,/needs at least 4\.5:1 \(WCAG AA\)/);
 const steps=['00','33','66','99','CC','FF'];
 for(const r of steps)for(const g of steps)for(const b of steps){const banner=bannerColours('#'+r+g+b);assert.ok(contrast(banner.fill,banner.text)>=AA_TEXT,'#'+r+g+b);}
 const theme=widgetTheme('#7A1F3D',{bannerColour:'#1F7A4D'});
 assert.equal((theme.style as any)['--kb-banner'],'#1F7A4D');assert.equal((theme.style as any)['--kb-on-banner'],'#FFFFFF');
 assert.equal((theme.style as any)['--foreground'],undefined,'a banner alone leaves the conversation colours as they are');
 assert.equal(colourProblems({}).length,0);
});

test('build six mergeBranding: banner, background and text colours follow a saved change, a reset and invalid values',()=>{
 const shown={accentColour:'#0E1B2A',logoUrl:''};
 const added=mergeBranding(shown,{status:'on',accentColour:'#0E1B2A',bannerColour:'#1f7a4d',backgroundColour:'#FFF8EC',textColour:'#3A2A1A'});
 assert.deepEqual(added,{accentColour:'#0E1B2A',logoUrl:'',bannerColour:'#1F7A4D',backgroundColour:'#FFF8EC',textColour:'#3A2A1A'});
 assert.equal(mergeBranding(added,{status:'on',accentColour:'#0E1B2A',bannerColour:'#1F7A4D',backgroundColour:'#fff8ec',textColour:'#3A2A1A'}),added,'unchanged: the same object');
 assert.deepEqual(mergeBranding(added,{status:'on',accentColour:'#0E1B2A',bannerColour:'#1F7A4D'}),{accentColour:'#0E1B2A',logoUrl:'',bannerColour:'#1F7A4D'},'background and text reset to the standard look');
 assert.deepEqual(mergeBranding(added,{status:'on',accentColour:'#0E1B2A',bannerColour:'url(x)',textColour:'red'}),{accentColour:'#0E1B2A',logoUrl:''},'invalid values are never applied');
 assert.equal(mergeBranding(added,{status:'off'}),added);
});

test('build six: the chat draws the banner, background and text through its root, and the voice button is labelled and in the brand colours',()=>{
 const widget=readFileSync(new URL('../../src/components/widget/WidgetChat.jsx',import.meta.url),'utf8');
 assert.match(widget,/widgetTheme\(branding\.accentColour, branding\)/);
 assert.match(widget,/data-banner=\{theme\.banner\?theme\.banner\.fill:undefined\} data-chat-background=\{theme\.chat\.requestedBackground\|\|undefined\}/,'the banner and background attributes only when set');
 assert.match(widget,/kb-voice-start[^>]*>\s*<button type="button" ref=\{micButtonRef\} title="Start voice conversation" data-voice-button="" disabled=\{busy \|\| !voiceReady\} onClick=\{pressMic\}/,'the labelled voice button opens the same privacy notice flow');
 assert.match(widget,/min-h-\[44px\] w-full[^"]*bg-primary[^"]*text-primary-foreground/,'44px tall, full width, brand fill');
 const css=readFileSync(new URL('../../src/components/widget/branding.css',import.meta.url),'utf8');
 assert.match(css,/\[data-banner\] \.kb-head\{background-color:var\(--kb-banner\);color:var\(--kb-on-banner\)/);
 assert.match(css,/@media \(max-height:400px\)\{\.kb-voice-start\{display:none!important\}\.kb-voice-compact\{display:flex!important\}\}/,'short screens keep the folded footer');
});

test('server: the banner, background and text colours reach /api/widget-config and getWidgetConfig, only as #rrggbb',async()=>{
 const {workspace}=await seedBridalWorkspace({origin:ORIGIN,embedKey:'ek_widget_branding_0002'});
 const Workspace=store.entity('Workspace');
 let opened=await getWidgetConfig(workspace.embed_key);
 for(const key of ['bannerColour','bannerTextColour','backgroundColour','textColour'])assert.equal(opened.data.config[key],undefined,key+' not set');
 await Workspace.update(workspace.id,{banner_colour:'#1f7a4d',background_colour:'#FFF8EC',text_colour:'#3A2A1A',banner_text_colour:'javascript:x'});
 opened=await getWidgetConfig(workspace.embed_key);
 assert.equal(opened.data.config.bannerColour,'#1F7A4D');assert.equal(opened.data.config.backgroundColour,'#FFF8EC');assert.equal(opened.data.config.textColour,'#3A2A1A');assert.equal(opened.data.config.bannerTextColour,undefined);
 const shown=mergeBranding({accentColour:opened.data.config.accentColour,logoUrl:''},await widgetConfig(workspace.embed_key));
 assert.equal(shown.bannerColour,'#1F7A4D');assert.equal(shown.textColour,'#3A2A1A');
});

test('server: updateAgentSettings saves the chat colours as #rrggbb, resets them with an empty value and refuses a combination under 4.5:1',async()=>{
 const {memoryService}=await import('./helpers/memory-service.ts');
 const {loadSource}=await import('./helpers/load-source.ts');
 const {pathToFileURL}=await import('node:url');
 const path=await import('node:path');
 const f=memoryService({Workspace:[{id:'A',owner_email:'owner@example.com',status:'active',accent_colour:'#0E1B2A'}]});
 const file='server/functions/updateAgentSettings/entry.ts',deps:any={};
 for(const match of readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
  const ref=match[2];
  if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:f.service})};
  else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>({role:'user',email:'owner@example.com'}),revokePilotEmails:async()=>{}};
  else if(ref.endsWith('/shared/access.ts'))deps[ref]={authorizeWorkspace:async()=>({workspace:f.tables.Workspace[0]})};
  else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
 }
 const handler=(await loadSource(file,deps)).default;
 const call=async(settings:any)=>{const response=await handler(new Request('https://engage.example.invalid/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',settings})}));return {status:response.status,data:await response.json() as any};};
 const ok=await call({banner_colour:'#1f7a4d',background_colour:'#FFF8EC',text_colour:'#3A2A1A'});
 assert.equal(ok.status,200,JSON.stringify(ok.data));
 assert.equal(f.tables.Workspace[0].banner_colour,'#1F7A4D');assert.equal(f.tables.Workspace[0].text_colour,'#3A2A1A');
 const bad=await call({text_colour:'#F0F0F0'});
 assert.equal(bad.status,400);assert.match(bad.data.error,/4\.5:1/);assert.equal(bad.data.field,'text_colour');
 assert.ok(contrast(bad.data.suggestion,'#FFF8EC')>=AA_TEXT,'with a suggestion that passes');
 assert.equal(f.tables.Workspace[0].text_colour,'#3A2A1A','nothing saved');
 assert.equal((await call({banner_text_colour:'#2A8A5A'})).status,400,'banner text under 4.5:1 on the banner');
 assert.equal((await call({background_colour:'blue'})).status,400,'#rrggbb only');
 assert.equal((await call({background_colour:'',text_colour:''})).status,200);
 assert.equal(f.tables.Workspace[0].background_colour,'');assert.equal(f.tables.Workspace[0].text_colour,'');
 // An older failing combination never blocks saving something else.
 f.tables.Workspace[0].text_colour='#F0F0F0';f.tables.Workspace[0].background_colour='#FFFFFF';
 assert.equal((await call({agent_name:'Sam'})).status,200);
});
