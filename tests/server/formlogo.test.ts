// v0.7 stream "formlogo": spec v3.2 D3 (the assistant never asks for details the on-screen form collects) and E2
// (logo upload). Synthetic data only; the Live connection is simulated (no network).
import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import {mkdtemp,rm,readdir} from 'node:fs/promises';
import {SECTORS,PREVIOUS_SECTOR_SCRIPTS,profileGuidance} from '../../server/shared/persona.ts';
import {FORM_DETAILS_LINE,asksForContactDetails,formReply,typedName,scriptForChannel,scriptAsksForContact,contactRule,formOnScreen,TYPED_CHAT_NOTE,LIVE_VOICE_CONTACT_RULE} from '../../server/shared/form-details.ts';
import {buildInstructions} from '../../server/shared/live-brain.ts';
import {liveTools,liveBd,useLiveTurn} from '../../server/shared/live-chat.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {loadSource} from './helpers/load-source.ts';
import * as errors from '../../server/runtime/errors.ts';
import * as form from '../../server/shared/voice-form.ts';
import * as scope from '../../server/shared/approved-scope.ts';
import * as team from '../../server/shared/team-handover.ts';
import {DEFAULT_CALLBACK} from '../../server/shared/callback-schema.ts';
import {findWorkspaceByKey,authorizeWorkspace} from '../../server/shared/access.ts';
import {validVoiceSession} from '../../server/shared/voice.ts';
import {digestToken} from '../../server/shared/guardrails.ts';
import {handoffQualification} from '../../server/shared/handoff.ts';
import {CANCEL_BOOKING_REQUEST,RESEND_CONFIRMATION_REQUEST} from '../../server/shared/callback-service.ts';
import {prepareLogo,sanitiseSvg,sniffType,rasterSize,LOGO_MESSAGES,LogoError,storeLogo,readLogo,removeLogos,logoResponse,LOGO_MAX_BYTES} from '../../server/shared/workspace-logo.ts';
import {effectiveLogoUrl,logoPath} from '../../server/shared/logo-url.mjs';

// ---------------------------------------------------------------- D3

const CONTACT_QUESTION=/\b(?:your|the best)\s+(?:full\s+)?(?:name|e-?mail|phone|number|contact)/i;

test('D3 every sector script asks for contact details only when there is no on-screen form',()=>{
 for(const sector of SECTORS){
  for(const script of [sector.script,...(PREVIOUS_SECTOR_SCRIPTS[sector.key]||[])]){
   const typed=scriptForChannel(script,'text'),spoken=scriptForChannel(script,'voice');
   assert.equal(scriptAsksForContact(typed),false,sector.key+': a typed chat never has an unconditional contact step');
   assert.equal(spoken,script,sector.key+': a voice call keeps the script as written, so details are still collected by voice');
   for(const line of typed.split('\n'))if(/\b(?:name|contact details|email|phone)\b/i.test(line)&&/\b(?:collect|ask for)\b/i.test(line))assert.ok(line.includes(TYPED_CHAT_NOTE),sector.key+': '+line);
  }
  if(sector.key!=='retail')assert.match(sector.script,/Only when there is no on-screen form \(in a voice call\)/,sector.key+': the template itself is conditional');
  const typedProfile=profileGuidance({sector:sector.key,sector_script:sector.script},[],{channel:'text'});
  const spokenProfile=profileGuidance({sector:sector.key,sector_script:sector.script},[],{channel:'voice'});
  assert.match(typedProfile,/Never ask for them in the chat/);
  assert.doesNotMatch(spokenProfile,/Never ask for them in the chat/);
 }
});

test('D3 contact questions are recognised in the assistant wording and removed, the form line is said once',()=>{
 for(const ask of ['Could I take your name and the best phone number?','What is your email address?','What\'s your name?','Can you share your phone number please?','Please give me your best contact number.','I\'ll just need your name and email.','Who am I speaking to?'])
  assert.equal(asksForContactDetails(ask),true,ask);
 for(const fine of [FORM_DETAILS_LINE,'What would you mainly like the garden room for?','Our phone lines open at 9am.','When is the big day?'])assert.equal(asksForContactDetails(fine),false,fine);
 assert.equal(formReply('Lovely. Could I take your name and the best phone number?'),'Lovely. '+FORM_DETAILS_LINE);
 assert.equal(formReply('Great. '+FORM_DETAILS_LINE),'Great. '+FORM_DETAILS_LINE,'never twice');
 assert.equal(formReply('Thanks! What is your email?',{announce:false,alreadySaid:true}),'Thanks!');
 assert.equal(typedName('Hi, my name is Jane Example and my email is jane@example.invalid'),'Jane Example');
 assert.equal(typedName('I am looking for a dress'),'');
 assert.equal(formOnScreen({channel:'text',method:'callback_request'}),true);
 assert.equal(formOnScreen({channel:'voice',method:'callback_request'}),false);
});

test('D3 Live instructions: neither typed chat nor a voice call asks for contact details (auditor B5: voice points to the form)',()=>{
 const text=buildInstructions({workspace:{business_name:'Synthetic'},channel:'text'}),voice=buildInstructions({workspace:{business_name:'Synthetic'},channel:'voice'});
 assert.ok(text.includes(contactRule('text'))&&text.includes(FORM_DETAILS_LINE));
 assert.ok(voice.includes(LIVE_VOICE_CONTACT_RULE)&&!voice.includes(contactRule('voice')));
 const make=(channel:'text'|'voice')=>liveTools({service:{},workspace:{id:'w'},conversation:{id:'c'},engagement:{meta:{booking_mode:'callback_request'},questions:[]},calendarLive:false,search:async()=>[],channel,visitor:()=>({id:'m',text:'',at:1})});
 return (async()=>{
  const typed=make('text'),spoken=make('voice');
  const a:any=await typed.run('booking_options',{}),b:any=await spoken.run('booking_options',{});
  assert.ok(a.tell_visitor.includes(FORM_DETAILS_LINE)&&/Do not ask/.test(a.tell_visitor));
  assert.match(b.tell_visitor,/Do not ask for their name, email address, phone number or anything else the form asks/);
  // The form stays on screen in later turns and carries what has been said.
  spoken.bd=null;spoken.volunteer({id:'m2',text:'It is jane@example.invalid',at:2});
  assert.deepEqual(liveBd(spoken).prefill,{email:'jane@example.invalid'});
 })();
});

const withLive=async(work:()=>Promise<void>)=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{await work();}finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
});

for(const sector of SECTORS){
 test('D3 acceptance ('+sector.label+'): a typed conversation reaching booking shows the form and never asks for name, email or phone',()=>withLive(async()=>{
  const ctx=await fixture({workspaceExtra:{sector:sector.key,sector_script:sector.script}});
  const seen:any[]=[];
  // The simulated model follows the script literally and asks for the details: Engage must not let that through.
  useLiveTurn(async(args:any)=>{seen.push(args);const told:any=await args.tools('booking_options',{});seen.push(told);
   return {reply:'Lovely, I can arrange that. Could I take your name and the best phone number?',calls:[{name:'booking_options'}],lookups:[],timings:{first_text_ms:1,total_ms:2}};});
  const first=await (await ctx.post(ctx.chat,{message:'I would like to book an appointment please'})).json();
  assert.ok(seen[0].instructions.includes(contactRule('text')),'the typed-chat rule is in the instructions');
  assert.ok(seen[1].tell_visitor.includes(FORM_DETAILS_LINE));
  assert.equal(first.bd?.detailsRequired,true,'the form is shown');
  assert.equal(asksForContactDetails(first.answer),false,first.answer);
  assert.doesNotMatch(first.answer,CONTACT_QUESTION);
  assert.equal(first.answer.split(FORM_DETAILS_LINE).length,2,'the form line is said once');
  // The visitor types their details anyway: they go into the form to check and are not asked for again.
  useLiveTurn(async()=>({reply:'Thank you, Jane! And what is your email address?',calls:[],lookups:[],timings:{first_text_ms:1,total_ms:2}}));
  const second=await (await ctx.post(ctx.chat,{message:'My name is Jane Example, jane@example.invalid, 07700 900123',conversationId:first.conversationId,sessionToken:first.sessionToken})).json();
  assert.equal(asksForContactDetails(second.answer),false,second.answer);
  assert.ok(!second.answer.includes(FORM_DETAILS_LINE),'not said a second time');
  assert.equal(second.bd?.detailsRequired,true,'the form stays on screen');
  assert.deepEqual(second.bd.prefill,{name:'Jane Example',email:'jane@example.invalid',phone:'07700 900123'});
  const agentMessages=ctx.tables.Message.filter((m:any)=>m.role==='agent').map((m:any)=>m.content);
  assert.ok(agentMessages.every((text:string)=>!asksForContactDetails(text)),'no stored assistant message asks for contact details');
 }));
}

// The conversational (one question at a time) form: voice calls only.
async function conversationFixture(){
 const workspace={id:'A',embed_key:'public-synthetic-key',status:'active',owner_email:'owner@example.invalid',access_version:'one'},config={...DEFAULT_CALLBACK,provider:'manual',fields:[]};
 const conversation:any={id:'thread',workspace_id:'A',access_version:'one',expires_at:new Date(Date.now()+86400000).toISOString(),session_digest:await digestToken('synthetic-secret'),callback_config:config,bd_state:'details_required',bd_handoff:'accepted',approved_handoff_source_id:'service-source',approved_handoff_scope_key:'service-passage',approved_handoff_subject_message_id:'',guided_request_type:'callback',message_count:0};
 const tables:any={Workspace:[workspace],Conversation:[conversation],KnowledgeSource:[{id:'service-source',workspace_id:'A',status:'ready',approved:true}],Message:[]};let serial=0;
 const matches=(row:any,q:any)=>Object.entries(q).every(([key,value]:any)=>value&&typeof value==='object'?Object.entries(value).every(([op,v]:any)=>op==='$gte'?row[key]>=v:op==='$ne'?row[key]!==v:false):row[key]===value);
 const entity=(name:string)=>({get:async(id:string)=>{const row=tables[name]?.find((r:any)=>r.id===id);if(!row)throw Error('not found');return structuredClone(row);},filter:async(q:any)=>(tables[name]||[]).filter((row:any)=>matches(row,q)).map((row:any)=>structuredClone(row)),
  create:async(values:any)=>{const row={...structuredClone(values),id:'row'+ ++serial,created_date:new Date().toISOString()};(tables[name]??=[]).push(row);return structuredClone(row);},update:async(id:string,values:any)=>{const row=tables[name].find((r:any)=>r.id===id);Object.assign(row,structuredClone(values));return structuredClone(row);}});
 const client={asServiceRole:{entities:new Proxy({},{get:(_,key:string)=>entity(key)})}};
 const deps:any={'../../shared/approved-scope.ts':scope,'../../shared/team-handover.ts':team,'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{entity,atomic:async(_key:string,fn:any)=>fn()},'../../runtime/errors.ts':errors,
  '../../shared/access.ts':{findWorkspaceByKey},'../../shared/guardrails.ts':{widgetAccess:async()=>true},'../../shared/voice.ts':{validVoiceSession},
  '../../shared/bd.ts':{knownAnswers:async()=>({map:{need:'A garden office'}})},'../../shared/handoff.ts':{handoffConfig:async()=>({meta:{},behaviour:{goal:'qualify_and_book'},questions:[{key:'need',topic:'Intent',required_mode:'required_qualification'}]}),handoffQualification},
  '../../shared/ai.ts':{generateEvidence:async()=>null},'../../shared/knowledge-review.ts':{knowledgeReviewTurn:async()=>null},'../../shared/voice-form.ts':form,
  '../../shared/callback-service.ts':{CANCEL_BOOKING_REQUEST,RESEND_CONFIRMATION_REQUEST,visitorBooking:async()=>null,cancelVisitorBooking:async()=>null,resendVisitorConfirmation:async()=>null,offerSlots:async()=>({slots:[]})},'../../shared/callback-config.ts':{callbackSnapshot:async()=>config},
  '../chatWithAgent/entry.ts':{default:async()=>Response.json({answer:FORM_DETAILS_LINE,answerStatus:'handoff',conversationId:conversation.id,sessionToken:'synthetic-secret',bd:{state:'details_required',detailsRequired:true,qualifiedForHandoff:true}})},
  '../manageCallbacks/entry.ts':{default:async()=>Response.json({})},'../manageLeadRequest/entry.ts':{default:async()=>Response.json({})}};
 const {conversationTurn}=await loadSource('server/functions/converseWithAgent/entry.ts',deps);
 const call=async(message:string,inputMode:string)=>{const response=await conversationTurn(new Request('https://engage-dev.mialab.co.uk/api/functions/converseWithAgent',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:workspace.embed_key,hostOrigin:'https://demo.example.invalid',conversationId:conversation.id,sessionToken:'synthetic-secret',message,turnId:crypto.randomUUID(),inputMode})}));return {status:response.status,data:await response.json()};};
 return {conversation,call};
}
test('D3 the conversational form is used only in voice calls, when the visitor asks for it (RC2.1); a typed turn gets the on-screen form',async()=>{
 const old=process.env.PUBLIC_ORIGIN;process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';
 try{
  const typed=await conversationFixture();
  const text=await typed.call('Yes please, I would like a callback','text');
  assert.equal(text.status,200);assert.equal(typed.conversation.voice_form,undefined,'no conversational form in text');
  assert.equal(text.data.answer,FORM_DETAILS_LINE);assert.equal(text.data.bd.detailsRequired,true);assert.equal(text.data.bd.voiceForm,undefined);
  // RC2.1 (form rule on the older voice path): this test said a voice call always collects by voice, which the form
  // rule now forbids. A call points to the on-screen form; the spoken form starts only when the visitor asks for it.
  const spoken=await conversationFixture();
  const voice=await spoken.call('Yes please, I would like a callback','voice');
  assert.equal(voice.status,200);assert.equal(spoken.conversation.voice_form,undefined,'a call does not ask for the form\'s details aloud');
  assert.equal(voice.data.bd.detailsRequired,true);assert.equal(voice.data.bd.voiceForm,undefined);assert.match(voice.data.answer,/form below/);
  const aloud=await conversationFixture();
  const chosen=await aloud.call('Can I just tell you my details?','voice');
  assert.equal(chosen.status,200);assert.ok(aloud.conversation.voice_form,'a visitor who asks to give details aloud is asked one question at a time');
  assert.equal(chosen.data.bd.voiceForm.active,true);
 }finally{if(old===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=old;}
});

// ---------------------------------------------------------------- E2

const png=(width:number,height:number,extra=0)=>{const b=Buffer.alloc(33+extra);Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]).copy(b,0);b.writeUInt32BE(13,8);b.write('IHDR',12,'latin1');b.writeUInt32BE(width,16);b.writeUInt32BE(height,20);return b;};
const jpeg=(width:number,height:number)=>Buffer.from([0xff,0xd8,0xff,0xe0,0x00,0x04,0x00,0x00,0xff,0xc0,0x00,0x11,0x08,height>>8,height&255,width>>8,width&255,0x03,0,0,0,0,0,0,0,0,0,0,0,0]);
const webp=(width:number,height:number)=>{const b=Buffer.alloc(30);b.write('RIFF',0,'latin1');b.writeUInt32LE(22,4);b.write('WEBP',8,'latin1');b.write('VP8X',12,'latin1');b.writeUInt32LE(10,16);b.writeUIntLE(width-1,24,3);b.writeUIntLE(height-1,27,3);return b;};
const refused=(fn:()=>unknown,message:string)=>assert.throws(fn,(error:any)=>error instanceof LogoError&&error.message===message);

test('E2 file rules: PNG, JPEG, SVG or WebP up to 1 MB, raster at most 256 by 256, type checked against the bytes',()=>{
 assert.equal(sniffType(png(1,1)),'image/png');assert.equal(sniffType(jpeg(1,1)),'image/jpeg');assert.equal(sniffType(webp(1,1)),'image/webp');assert.equal(sniffType(Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>')),'image/svg+xml');
 assert.deepEqual(rasterSize(jpeg(200,100),'image/jpeg'),{width:200,height:100});assert.deepEqual(rasterSize(webp(256,128),'image/webp'),{width:256,height:128});
 const ok=prepareLogo({contentType:'image/png',bytes:png(256,256)});
 assert.equal(ok.asset.type,'image/png');assert.equal(ok.asset.ext,'png');assert.equal(ok.asset.width,256);assert.match(ok.asset.hash,/^[a-f0-9]{32}$/);
 refused(()=>prepareLogo({contentType:'image/png',bytes:png(512,512)}),LOGO_MESSAGES.tooLarge);
 refused(()=>prepareLogo({contentType:'image/png',bytes:png(256,256,LOGO_MAX_BYTES)}),LOGO_MESSAGES.size);
 refused(()=>prepareLogo({contentType:'image/gif',bytes:Buffer.from('GIF89a')}),LOGO_MESSAGES.type);
 refused(()=>prepareLogo({contentType:'image/png',bytes:jpeg(10,10)}),LOGO_MESSAGES.mismatch);
 refused(()=>prepareLogo({contentType:'image/png',bytes:Buffer.from('not an image')}),LOGO_MESSAGES.type);
 for(const message of Object.values(LOGO_MESSAGES))assert.doesNotMatch(message,/—/,'no em dashes');
});

test('E2 SVG is sanitised: scripts and event handlers removed; external references and embedded content refused',()=>{
 const cleaned=sanitiseSvg('<?xml version="1.0"?><!-- c --><svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><metadata><rdf:RDF/></metadata><g><circle cx="5" cy="5" r="4" fill="#123456" onclick="x()"/></g></svg>');
 assert.doesNotMatch(cleaned,/script|onload|onclick|alert|metadata/i);
 assert.match(cleaned,/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 10 10"><g><circle cx="5" cy="5" r="4" fill="#123456"\/><\/g><\/svg>$/);
 const stored=prepareLogo({contentType:'image/svg+xml',bytes:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script type="text/javascript">steal()</script><rect width="1" height="1"/></svg>')});
 assert.doesNotMatch(stored.bytes.toString(),/script|steal/);
 for(const hostile of [
  '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://tracker.example.invalid/x.png"/></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><use xlink:href="https://evil.example.invalid/sprite.svg#a"/></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><iframe src="https://evil.example.invalid"/></foreignObject></svg>',
  '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><rect/></a></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.example.invalid/a.css);</style></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://evil.example.invalid/p)"/></svg>',
  '<svg xmlns="http://www.w3.org/2000/svg"><rect fill="url(&#x6A;avascript:x)"/></svg>',
 ])refused(()=>prepareLogo({contentType:'image/svg+xml',bytes:Buffer.from(hostile)}),LOGO_MESSAGES.svg);
 assert.match(sanitiseSvg('<svg xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/></svg>'),/url\(#g\)/,'internal references are kept');
});

test('E2 uploaded logo takes priority over the Logo URL; the address carries the content hash',()=>{
 const asset={hash:'a'.repeat(32),ext:'png'};
 assert.equal(effectiveLogoUrl({id:'ws1',logo_asset:asset,logo_url:'https://cdn.example.invalid/logo.png'},'https://engage.example.invalid'),'https://engage.example.invalid/api/logo/ws1/'+'a'.repeat(32)+'.png');
 assert.equal(effectiveLogoUrl({id:'ws1',logo_url:'https://cdn.example.invalid/logo.png'}),'https://cdn.example.invalid/logo.png','URL fallback still works');
 assert.equal(effectiveLogoUrl({id:'ws1',logo_url:'http://cdn.example.invalid/logo.png'}),'','plain http is not used');
 assert.equal(effectiveLogoUrl({id:'ws1',logo_asset:null}),'','no logo returns to the default');
 assert.equal(logoPath({id:'../x',logo_asset:asset}),'','unsafe ids never form a path');
 const first=prepareLogo({contentType:'image/png',bytes:png(100,100)}),second=prepareLogo({contentType:'image/png',bytes:png(120,100)});
 assert.notEqual(first.asset.hash,second.asset.hash,'the address changes when the logo changes');
});

test('E2 storage and serving: per workspace, long cache headers, older addresses redirect, removed logos 404, no cross-tenant reads',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'formlogo-'));const old=process.env.STORAGE_PATH;process.env.STORAGE_PATH=dir;
 try{
  const a=prepareLogo({contentType:'image/png',bytes:png(64,64)}),b=prepareLogo({contentType:'image/png',bytes:png(32,32)});
  await storeLogo('wsA',a);await storeLogo('wsB',b);
  const workspaces:any={wsA:{id:'wsA',logo_asset:a.asset},wsB:{id:'wsB',logo_asset:b.asset}};
  const getWorkspace=async(id:string)=>{if(!workspaces[id])throw Error('Missing');return workspaces[id];};
  const served:any=await logoResponse({workspaceId:'wsA',file:a.asset.hash+'.png',getWorkspace});
  assert.equal(served.status,200);assert.ok(served.bytes.equals(a.bytes));
  assert.equal(served.headers['Cache-Control'],'public, max-age=31536000, immutable');assert.equal(served.headers['Content-Type'],'image/png');
  assert.match(served.headers['Content-Security-Policy'],/default-src 'none'/);
  // Workspace A's address cannot be used to read B's file, even with B's hash.
  const cross:any=await logoResponse({workspaceId:'wsA',file:b.asset.hash+'.png',getWorkspace});
  assert.equal(cross.status,302);assert.equal(cross.location,logoPath(workspaces.wsA));
  assert.equal(await readLogo('wsA',b.asset.hash,'png'),null,'B\'s file is not in A\'s folder');
  for(const file of ['../../etc/passwd','x.png',a.asset.hash+'.exe'])assert.equal((await logoResponse({workspaceId:'wsA',file,getWorkspace})).status,404,file);
  assert.equal((await logoResponse({workspaceId:'../wsB',file:b.asset.hash+'.png',getWorkspace})).status,404);
  // A new logo: the old address redirects to the new one; old files are tidied.
  const c=prepareLogo({contentType:'image/png',bytes:png(48,48)});await storeLogo('wsA',c);workspaces.wsA={id:'wsA',logo_asset:c.asset};await removeLogos('wsA',{hash:c.asset.hash,ext:'png'});
  assert.deepEqual(await readdir(path.join(dir,'logos','wsA')),[c.asset.hash+'.png']);
  const moved:any=await logoResponse({workspaceId:'wsA',file:a.asset.hash+'.png',getWorkspace});
  assert.equal(moved.status,302);assert.ok(moved.location.endsWith(c.asset.hash+'.png'));assert.equal(moved.headers['Cache-Control'],'no-store');
  // Remove logo: the default returns and the old address no longer serves anything.
  workspaces.wsA={id:'wsA',logo_asset:null};await removeLogos('wsA');
  assert.equal((await logoResponse({workspaceId:'wsA',file:c.asset.hash+'.png',getWorkspace})).status,404);
  assert.ok((await readLogo('wsB',b.asset.hash,'png'))?.equals(b.bytes),'B is untouched by A\'s changes');
 }finally{if(old===undefined)delete process.env.STORAGE_PATH;else process.env.STORAGE_PATH=old;await rm(dir,{recursive:true,force:true});}
});

test('E2 manageWorkspaceLogo: upload, clear refusals, remove, audit, and one workspace can never change another\'s logo',async()=>{
 const tables:any={Workspace:[{id:'wsA',owner_email:'a@example.invalid',status:'active'},{id:'wsB',owner_email:'b@example.invalid',status:'active',logo_asset:{hash:'b'.repeat(32),ext:'png',type:'image/png'}}],StaffAuditEvent:[]};
 const entity=(name:string)=>({get:async(id:string)=>{const row=tables[name].find((r:any)=>r.id===id);if(!row)throw Error('Missing');return structuredClone(row);},list:async()=>structuredClone(tables[name].slice(-1)),
  create:async(values:any)=>{const row={id:name+tables[name].length,...structuredClone(values)};tables[name].push(row);return row;},update:async(id:string,patch:any)=>{const row=tables[name].find((r:any)=>r.id===id);Object.assign(row,structuredClone(patch));return structuredClone(row);}});
 const service={entities:new Proxy({},{get:(_,key:string)=>entity(key)})};
 let user:any={email:'a@example.invalid',role:'user'};
 const writes:any[]=[];const store={storeLogo:async(id:string,prepared:any)=>{writes.push(['store',id,prepared.asset.hash]);},removeLogos:async(id:string,keep:any)=>{writes.push(['remove',id,keep?.hash||null]);}};
 const {default:handler}=await loadSource('server/functions/manageWorkspaceLogo/entry.ts',{'../../shared/pilot.ts':{requestUser:async()=>user},'../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/access.ts':{authorizeWorkspace}});
 const call=async(body:any)=>{const response=await handler(new Request('https://engage.example.invalid/api/functions/manageWorkspaceLogo',{method:'POST',body:JSON.stringify(body)}),{store});return {status:response.status,data:await response.json()};};
 const image=png(256,256);
 const uploaded=await call({workspaceId:'wsA',action:'upload',contentType:'image/png',data:image.toString('base64')});
 assert.equal(uploaded.status,200);assert.match(uploaded.data.logo.url,/\/api\/logo\/wsA\/[a-f0-9]{32}\.png$/);
 assert.equal(tables.Workspace[0].logo_asset.width,256);assert.deepEqual(writes[0].slice(0,2),['store','wsA']);
 assert.equal(tables.StaffAuditEvent.at(-1).action,'logo.upload');
 assert.deepEqual((await call({workspaceId:'wsA',action:'upload',contentType:'image/png',data:Buffer.alloc(LOGO_MAX_BYTES+10).toString('base64')})).data,{error:LOGO_MESSAGES.size});
 assert.deepEqual((await call({workspaceId:'wsA',action:'upload',contentType:'image/gif',data:Buffer.from('GIF89a').toString('base64')})).data,{error:LOGO_MESSAGES.type});
 const svg=await call({workspaceId:'wsA',action:'upload',contentType:'image/svg+xml',data:Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><image href="https://x.example.invalid/a.png"/></svg>').toString('base64')});
 assert.equal(svg.status,400);assert.equal(svg.data.error,LOGO_MESSAGES.svg);
 // Workspace A's owner cannot upload to or remove workspace B's logo.
 const before=structuredClone(tables.Workspace[1]),writeCount=writes.length;
 assert.equal((await call({workspaceId:'wsB',action:'upload',contentType:'image/png',data:image.toString('base64')})).status,403);
 assert.equal((await call({workspaceId:'wsB',action:'remove'})).status,403);
 assert.deepEqual(tables.Workspace[1],before);assert.equal(writes.length,writeCount,'nothing was written to B\'s storage');
 user=null;assert.equal((await call({workspaceId:'wsA',action:'remove'})).status,401);
 user={email:'a@example.invalid',role:'user'};
 const removed=await call({workspaceId:'wsA',action:'remove'});
 assert.equal(removed.status,200);assert.equal(tables.Workspace[0].logo_asset,null);assert.deepEqual(writes.at(-1),['remove','wsA',null]);
 assert.equal(tables.StaffAuditEvent.at(-1).action,'logo.remove');
});
