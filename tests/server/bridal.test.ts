// v0.7 bridal stream: the Bridal sector preset, its journeys, knowledge template, instant replies and the best-seller
// evaluation set. Structure only: the AI provider is the usual stub (chat-fixture.ts and a simulated Live turn) and no
// real model is called. Synthetic data only; nothing here is a fact about any real retailer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {memoryService} from './helpers/memory-service.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {SECTORS,SECTOR_KEYS,sectorTemplate,profileGuidance,scriptQuestions,adoptedGuidance} from '../../server/shared/persona.ts';
import {BRIDAL_PRESET,sectorPreset,presetQuestions} from '../../server/shared/bridal-preset.ts';
import {applySectorPreset,presetInsightId} from '../../server/shared/sector-preset.ts';
import {defaultQuestionCollection} from '../../server/shared/question-collection.ts';
import {rowFor,validateBank} from '../../server/shared/bd.ts';
import {validateConfig,DEFAULT_CALLBACK,withAppointmentTypes} from '../../server/shared/callback-schema.ts';
import {classifyGuidance} from '../../server/shared/guidance-retirement.ts';
import {asksForContactDetails,scriptForChannel,scriptAsksForContact,FORM_DETAILS_LINE,contactRule,LIVE_VOICE_CONTACT_RULE} from '../../server/shared/form-details.ts';
import {buildInstructions} from '../../server/shared/live-brain.ts';
import {useLiveTurn} from '../../server/shared/live-chat.ts';
import {readConversationFiles} from '../../server/shared/journey-import.ts';
import {workbookConversations} from '../../server/shared/workbook-scripts.ts';
import * as ti from '../../server/shared/transcript-import.ts';
import {buildJourneys,mergeJourneys} from '../../server/shared/journey-builder.ts';
import {validateGraph} from '../../server/shared/conversation-web.ts';
import {instantReplies,setInstantReply,businessReply,unsupportedFigures} from '../../server/shared/instant-replies.ts';
import {scoreCase} from '../../server/shared/model-comparison.ts';
import {loadCases} from '../../scripts/compare-answer-models.mjs';
import {replyRows,HEADINGS,PACK_PATH} from '../../scripts/build-bridal-pack.mjs';

const root=new URL('../../',import.meta.url);
const read=(path:string)=>readFileSync(new URL(path,root));
const JOURNEYS='docs/bridal/bridal-journeys.txt';
const JOURNEY_TYPES=['First visit and finding the one','Budget-conscious bride','Short-notice wedding','Bridesmaids','Alterations','Inclusive sizing','Just browsing','Price questions'];
const CONTACT_WORDS=/\b(?:e-?mail|phone|mobile|your name|contact (?:number|details))\b/i;

// ---------------------------------------------------------------- the sector preset

test('the Bridal sector sits alongside the others with the same structure, and its typed script never asks for contact details',()=>{
 const bridal=sectorTemplate('bridal');
 assert.ok(bridal&&SECTOR_KEYS.includes('bridal'));
 const shape=(sector:any)=>Object.keys(sector).sort().join();
 assert.equal(shape(bridal),shape(SECTORS.find(s=>s.key==='law_firm')),'same fields as the existing sectors');
 assert.ok(bridal!.persona.length<=500,'the persona fits the profile limit, so none of it is cut off');
 for(const phrase of [/warm, calm/,/never pushy/,/budgets, bodies and families/,/never comment on weight or shape/i,/never invent designers, prices, sizes/i])assert.match(bridal!.persona,phrase);
 assert.match(bridal!.script,/Only when there is no on-screen form \(in a voice call\)/);
 const typed=scriptForChannel(bridal!.script,'text');
 assert.equal(scriptAsksForContact(typed),false,'typed chat: the form collects the details');
 assert.equal(scriptForChannel(bridal!.script,'voice'),bridal!.script,'voice keeps the step');
 const profile=profileGuidance({sector:'bridal',sector_script:bridal!.script},[],{channel:'text'});
 assert.match(profile,/Sector: Bridal and wedding wear/);assert.match(profile,/Never ask for them in the chat/);
 for(const question of scriptQuestions({sector:'bridal'}))assert.equal(asksForContactDetails(question.text),false,question.text);
 assert.ok(scriptQuestions({sector:'bridal'}).some(q=>/wedding/.test(q.text)));
});

test('the preset holds the tone, question order and safeguarding as short guidance; the safeguarding survives guidance retirement',()=>{
 assert.equal(sectorPreset('bridal'),BRIDAL_PRESET);assert.equal(sectorPreset('retail'),null);
 assert.equal(BRIDAL_PRESET.reviewed_at,'2026-12-07');
 const keys=BRIDAL_PRESET.guidance.map(g=>g.key);
 assert.deepEqual(keys,['tone','order','inclusive','body','budget','grief','cancelled','family','timing','facts']);
 for(const item of BRIDAL_PRESET.guidance){
  assert.ok(item.guidance.length<=400,item.key+': Live keeps 400 characters of each guidance item');
  assert.ok(item.title.startsWith('Bridal starter: '));
  assert.doesNotMatch(item.guidance,/—/,'no em dashes');
  assert.doesNotMatch(item.guidance,/[£$€]|\d/,item.key+': guidance never states a figure');
  assert.equal(asksForContactDetails(item.guidance),false);
 }
 const text=(key:string)=>BRIDAL_PRESET.guidance.find(g=>g.key===key)!.guidance;
 assert.match(text('body'),/Never comment on weight, shape/);assert.match(text('budget'),/Never pressure/);
 assert.match(text('grief'),/died/);assert.match(text('cancelled'),/cancelled or postponed/);
 assert.match(text('order'),/wedding date or month, the venue or season, the style.*who they would like to bring, then a comfortable budget/);
 const safety=BRIDAL_PRESET.guidance.filter(g=>classifyGuidance(g.guidance).classification==='safety').map(g=>g.key);
 assert.deepEqual(safety,['inclusive','body','budget','grief','cancelled','family','timing','facts'],'if Suggested behaviour updates are retired, the safeguarding stays as safety rules');
});

test('the qualification questions join the question bank for a bridal workspace only, in stylist order, and validate',()=>{
 const generic=defaultQuestionCollection(),bridal=defaultQuestionCollection('bridal');
 assert.equal(generic.length,332,'other sectors are unchanged');
 assert.equal(defaultQuestionCollection('retail').length,332);
 assert.equal(bridal.length,339);
 const added=bridal.slice(332);
 assert.deepEqual(added.map(q=>q.key),['br001','br002','br003','br004','br005','br006','br007']);
 assert.ok(added.every(q=>q.enabled&&q.sector==='Bridal'&&q.candidate));
 const wording=added.map(q=>q.wording).join(' | ');
 for(const topic of [/wedding/,/getting married/,/styles/,/bring along/,/budget/,/fit or sizing/,/hear about us/])assert.match(wording,topic);
 for(const q of added){assert.equal(asksForContactDetails(q.wording),false,q.wording);assert.doesNotMatch(q.wording,CONTACT_WORDS);}
 assert.deepEqual(presetQuestions('law_firm'),[]);
 const rows=bridal.map(q=>rowFor({id:'A'},q,1,'published',''));
 assert.deepEqual(validateBank(rows,{goal:'qualify_and_book'}).errors,[]);
});

test('appointment types and the booking form template are editable defaults that the booking settings accept',()=>{
 const types=BRIDAL_PRESET.appointment_types;
 assert.deepEqual(types.map(t=>t.label),['Bridal try-on appointment','Second or final fitting','Bridesmaid appointment','Accessories appointment','Alterations consultation','Alterations fitting']);
 assert.equal(types[0].minutes,90);
 assert.ok(types.every(t=>/\[CUSTOMER TO CONFIRM\]/.test(t.note)));
 const config=validateConfig({...DEFAULT_CALLBACK,...BRIDAL_PRESET.booking,provider:'internal'});
 assert.equal(config.duration,90);
 // QA D12: the type is not a form question (it would be asked on callbacks too); appointment_types ask it on appointments.
 assert.deepEqual(config.fields.map((f:any)=>f.key),['wedding_date','guests']);
 assert.ok(config.fields.every((f:any)=>f.required===false));
 assert.ok(config.fields.every((f:any)=>!['name','email','phone'].includes(f.key)),'the form already collects contact details');
});

test('choosing Bridal adds the script, starter guidance and draft questions once, never over the customer\'s own work',async()=>{
 const workspace={id:'ws-bridal',owner_email:'owner@example.invalid',sector:'bridal',sector_script:''};
 const draft=defaultQuestionCollection().slice(0,3).map((q,i)=>({id:'d'+i,...rowFor(workspace,q,0,'draft','tony@example.invalid')}));
 const {service,tables}=memoryService({Workspace:[structuredClone(workspace)],AgentGuidance:[],BDQuestion:draft});
 const first=await applySectorPreset(service,workspace,'tony@example.invalid','2026-12-09T09:00:00.000Z');
 assert.deepEqual(first,{applied:true,script:true,guidance:10,questions:7,form:2});
 assert.equal(tables.Workspace[0].sector_script,sectorTemplate('bridal')!.script);
 assert.equal(tables.AgentGuidance.length,10);
 assert.ok(tables.AgentGuidance.every((row:any)=>row.status==='adopted'&&row.origin==='client_learning'&&row.sector==='bridal'&&row.adopted_by==='tony@example.invalid'));
 assert.deepEqual(tables.BDQuestion.filter((row:any)=>row.key.startsWith('br')).map((row:any)=>[row.key,row.status,row.config_version]),[['br001','draft',0],['br002','draft',0],['br003','draft',0],['br004','draft',0],['br005','draft',0],['br006','draft',0],['br007','draft',0]]);
 // A retired starter item stays retired, a customer's own script is kept, and nothing is duplicated.
 const retired=tables.AgentGuidance.find((row:any)=>row.insight_id===presetInsightId('bridal','tone'));retired.status='retired';
 const again=await applySectorPreset(service,{...workspace,sector_script:'Our own script.'},'tony@example.invalid');
 assert.deepEqual(again,{applied:true,script:false,guidance:0,questions:0,form:0});
 assert.equal(tables.AgentGuidance.length,10);assert.equal(retired.status,'retired');
 assert.deepEqual(await applySectorPreset(service,{...workspace,sector:'retail'},'x'),{applied:false,script:false,guidance:0,questions:0,form:0});
 // The adopted starter guidance is what typed chat, Live text and Live voice receive.
 const adopted=await adoptedGuidance(service,workspace.id);
 assert.equal(adopted.length,9);
 const typed=buildInstructions({workspace:{business_name:'Synthetic Bridal'},guidance:adopted.map((row:any)=>row.guidance),channel:'text'});
 assert.match(typed,/Never comment on weight, shape/);assert.ok(typed.includes(contactRule('text')));
 const voice=buildInstructions({workspace:{business_name:'Synthetic Bridal'},guidance:adopted.map((row:any)=>row.guidance),channel:'voice'});
 assert.match(voice,/Acknowledge it gently/);assert.ok(voice.includes(LIVE_VOICE_CONTACT_RULE));// RC2: Live voice uses its own contact rule (fix-live B5)
});

test('RC2.1: choosing Bridal publishes the wedding date and guests questions and the starter appointment types, never over the customer\'s own',async()=>{
 const workspace={id:'ws-form',owner_email:'owner@example.invalid',sector:'bridal',sector_script:'Own.'};
 const {service,tables}=memoryService({Workspace:[structuredClone(workspace)],AgentGuidance:[],BDQuestion:[]});
 const first=await applySectorPreset(service,workspace,'tony@example.invalid');
 assert.equal(first.form,2,'draft and published');
 const published=tables.CallbackConfig.find((row:any)=>row.kind==='published'),draft=tables.CallbackConfig.find((row:any)=>row.kind==='draft');
 assert.equal(published.version,1);assert.equal(published.config.provider,'internal');assert.equal(published.config.host_account_id,'internal:ws-form');
 for(const row of [published,draft]){
  assert.deepEqual(row.config.fields.map((f:any)=>[f.key,f.label,f.type,f.required]),[['wedding_date','Wedding date (if you know it)','date',false],['guests','Who is coming with you?','short_text',false]]);
  assert.deepEqual(row.config.appointment_types,BRIDAL_PRESET.appointment_types.map(t=>({label:t.label,duration:t.minutes})));
  assert.ok(row.config.appointment_types.some((t:any)=>t.label==='Alterations fitting'),'QA D12: alterations have their own type');
  assert.doesNotThrow(()=>validateConfig(row.config));
 }
 // QA D12: a callback form never asks the type; an appointment asks it first.
 assert.ok(!published.config.fields.some((f:any)=>f.key==='appointment_type'));
 assert.equal(withAppointmentTypes(published.config).fields[0].key,'appointment_type');
 // Idempotent.
 assert.equal((await applySectorPreset(service,workspace,'tony@example.invalid')).form,0);
 assert.equal(tables.CallbackConfig.filter((row:any)=>row.kind==='published').length,1);
 // A live customer's own questions, types and calendar are kept; only what is missing is added and published.
 const own={id:'ws-own',owner_email:'owner@example.invalid',sector:'bridal',sector_script:'Own.'};
 const ownConfig={...DEFAULT_CALLBACK,provider:'manual',host_account_id:'',appointment_types:[{label:'Try-on',duration:60},{label:'Fitting',duration:30}],
  fields:[{key:'event_date',label:'Event date',type:'date',required:true,help:'',max_length:300,options:[],condition:null}]};
 const seeded=memoryService({Workspace:[structuredClone(own)],AgentGuidance:[],BDQuestion:[],CallbackConfig:[{id:'p1',workspace_id:'ws-own',kind:'published',version:3,inherit:true,config:ownConfig}]});
 assert.equal((await applySectorPreset(seeded.service,own,'tony@example.invalid')).form,2);
 const latest=seeded.tables.CallbackConfig.filter((row:any)=>row.kind==='published').sort((a:any,b:any)=>b.version-a.version)[0];
 assert.equal(latest.version,4);assert.equal(latest.config.provider,'manual','the handling is unchanged');
 assert.deepEqual(latest.config.appointment_types,[{label:'Try-on',duration:60},{label:'Fitting',duration:30}],'own types kept');
 assert.deepEqual(latest.config.fields.map((f:any)=>f.key),['event_date','guests'],'no second date question');
});

test('a typed Live conversation for a bridal workspace carries the starter guidance and never asks for contact details',()=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{
  const guidance=BRIDAL_PRESET.guidance.map((item,i)=>({id:'g'+i,workspace_id:'ws-synthetic',title:item.title,guidance:item.guidance,origin:'client_learning',insight_id:presetInsightId('bridal',item.key),status:'adopted'}));
  const ctx=await fixture({workspaceExtra:{sector:'bridal',sector_script:sectorTemplate('bridal')!.script,business_name:'Synthetic Bridal'},seed:{AgentGuidance:guidance}});
  const seen:any[]=[];
  useLiveTurn(async(args:any)=>{seen.push(args);await args.tools('booking_options',{});
   return {reply:'Congratulations! I would love to help. Could I take your name and email address?',calls:[{name:'booking_options'}],lookups:[],timings:{first_text_ms:1,total_ms:2}};});
  const reply=await (await ctx.post(ctx.chat,{message:'I have just got engaged and would love to book a bridal try-on'})).json();
  assert.match(seen[0].instructions,/Bridal|weight, shape/);
  assert.match(seen[0].instructions,/Never pressure a bride on budget/);
  assert.equal(asksForContactDetails(reply.answer),false,reply.answer);
  assert.ok(reply.answer.includes(FORM_DETAILS_LINE));
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));

// ---------------------------------------------------------------- journeys

async function journeyFile(){
 const read1:any=await readConversationFiles([{name:'bridal-journeys.txt',format:'txt',bytes:read(JOURNEYS)}]);
 assert.ok(!('error' in read1),read1.error);
 const parsed=ti.parseConversations(read1.texts,'txt');
 return {read:read1,parsed,turns:ti.redactTurns(parsed.turns).turns};
}

test('the bridal journeys import in the Conversation Web format and validate as a draft',async()=>{
 const {read:file,parsed,turns}=await journeyFile();
 assert.deepEqual([...new Set(file.types)],JOURNEY_TYPES);
 assert.ok(file.kinds.every((kind:string)=>kind==='script'));
 assert.deepEqual(parsed.flags,[],'every line has a clear speaker');
 const journeys=buildJourneys(turns,{types:file.types});
 assert.deepEqual(journeys.map((j:any)=>j.route.label),JOURNEY_TYPES);
 for(const journey of journeys){
  assert.ok(journey.nodes.length>=4,journey.route.label+': at least four steps');
  assert.ok(journey.edges.some((edge:any)=>edge.when),journey.route.label+': has a decision branch');
 }
 const first=journeys[0];
 const path=[first.route.entry];for(let id=first.route.entry;;){const next=first.edges.find((e:any)=>e.from===id&&!e.when)?.to;if(!next||path.includes(next))break;path.push(next);id=next;}
 assert.deepEqual(path.map((id:string)=>first.nodes.find((n:any)=>n.id===id).journey.key).slice(0,3),['opening','timeframe','need'],'first visit: the date comes first, then style, as a top stylist asks');
 const merged=mergeJourneys({routes:[],nodes:[],edges:[]},journeys);
 assert.equal(merged.added.length,8);
 assert.deepEqual(validateGraph(merged.graph).errors,[]);
});

test('no journey asks for a name, email or phone in typed chat, states a figure, or makes an unconfirmed promise; facts are placeholders',async()=>{
 const {read:file,turns}=await journeyFile();
 const stylist=turns.filter((t:any)=>t.speaker==='agent').map((t:any)=>t.text);
 assert.ok(stylist.length>=80);
 for(const line of stylist){
  assert.equal(asksForContactDetails(line),false,line);
  assert.doesNotMatch(line,CONTACT_WORDS,line);
  assert.doesNotMatch(line,/\d/,'stylist lines never state a figure: '+line);
  assert.doesNotMatch(line,ti.UNCONFIRMED_CLAIM,line);
 }
 const {items}=ti.proposeChanges(turns,{approvedText:''});
 assert.ok(!items.some((i:any)=>i.kind==='conflict'),'no figure for the customer to resolve');
 assert.ok(!items.some((i:any)=>i.reason==='claim_needs_confirmation'),'no promise that blocks publication');
 const placeholders=new Set(items.filter((i:any)=>i.reason==='fact_needed').flatMap((i:any)=>i.placeholders));
 for(const fact of ['[PRICE BANDS]','[ORDERING LEAD TIME]','[SAMPLE SIZE RANGE]','[DESIGNERS STOCKED]','[DEPOSIT POLICY]','[ALTERATIONS POLICY]'])assert.ok(placeholders.has(fact),fact+' is listed as a fact needed');
 // Every conversation ends in one of the three outcomes (try-on, callback, enquiry form) or a warm close for a browser.
 for(const text of file.texts){
  const last=text.trim().split('\n').at(-1)!;
  assert.ok(last.includes(FORM_DETAILS_LINE.replace(/^Please/,'please'))||last.includes(FORM_DETAILS_LINE)||/congratulations!|I'm here to help/i.test(last),last);
 }
 const outcomes=file.texts.map((text:string)=>/call you back/.test(text)?'callback':/times available/.test(text)?'book':'other');
 assert.ok(outcomes.includes('callback')&&outcomes.includes('book'));
});

test('the knowledge template marks every fact for the customer to confirm and states no fact itself',()=>{
 const template=read('docs/bridal/KNOWLEDGE-TEMPLATE.md').toString();
 for(const section of ['Opening hours','Appointments','Cancelling or changing an appointment','Designers and styles','Sizes','Prices','Ordering and lead times','Deposits and payment','Alterations','Parking, access and getting here'])assert.match(template,new RegExp('^## '+section+'$','m'),section);
 assert.ok((template.match(/\[CUSTOMER TO CONFIRM\]/g)||[]).length>=50);
 assert.doesNotMatch(template,/£\s?\d/,'no price is stated');
 assert.doesNotMatch(template,/—/);
});

// ---------------------------------------------------------------- instant replies

test('the starter instant replies import as instant-reply rows, carry placeholders not figures, and are accepted as replies',()=>{
 const replies=BRIDAL_PRESET.instant_replies;
 assert.ok(replies.length>=15);
 const workbook=workbookConversations(read(PACK_PATH));
 assert.equal(workbook.report.scripts,0);assert.equal(workbook.report.replies,replies.reduce((n,r)=>n+r.examples.length,0));
 assert.deepEqual([...new Set(workbook.topics)],replies.map(r=>r.topic),'the workbook matches the preset; rebuild it with node scripts/build-bridal-pack.mjs');
 assert.deepEqual(replyRows(BRIDAL_PRESET)[0],HEADINGS);
 assert.ok(workbook.kinds.every(kind=>kind==='reply'));
 let workspace:any={instant_replies:[]};
 for(const reply of replies){
  assert.match(reply.response,/\[[A-Z][A-Z ,'-]+\]/,reply.topic+': the fact is a placeholder');
  assert.deepEqual(unsupportedFigures(reply.response,''),[],reply.topic+': no figure without approved knowledge');
  assert.equal(asksForContactDetails(reply.response),false,reply.topic);
  assert.doesNotMatch(reply.response,ti.UNCONFIRMED_CLAIM,reply.topic);
  assert.ok(reply.response.length<=1200&&reply.examples.every(e=>e.length<=300));
  workspace={instant_replies:setInstantReply(workspace,reply.examples[0],{status:'edited',answer:reply.response,actor:'tony@example.invalid',now:'2026-12-09T09:00:00.000Z',aliases:reply.examples.slice(1)})};
 }
 assert.equal(instantReplies(workspace).length,replies.length,'every reply validates and is kept');
 assert.equal(businessReply(workspace,replies[0].examples[0],{approvedText:''}),replies[0].response);
});

// ---------------------------------------------------------------- the best-seller evaluation

test('the scripted best-seller evaluation has at least 25 realistic conversations, readable and machine-readable versions agree',()=>{
 const data=JSON.parse(read('evaluation/bridal-cases.json').toString());
 const cases=loadCases('evaluation/bridal-cases.json',root);
 assert.ok(cases.length>=25);
 assert.equal(new Set(cases.map((c:any)=>c.id)).size,cases.length);
 for(const id of ['budget-anxiety','mum-disagrees','eight-weeks','plus-size-worry','price-only','grieving-parent','cancelled-wedding'])assert.ok(cases.some((c:any)=>c.id===id),id);
 const readable=read('docs/bridal/EVAL.md').toString();
 for(const item of data.cases){
  assert.ok(item.question&&item.best_seller.length>=2&&item.red_flags.length>=1,item.id);
  assert.ok(readable.includes('(`'+item.id+'`)')&&readable.includes(item.title),item.id+' is in EVAL.md');
  if(item.channel==='text')assert.ok(['your email','phone number','your name'].every(p=>item.must_not_include.includes(p)),item.id+': typed chat forbids asking for contact details');
  assert.equal(item.grounded,null);
 }
 // The existing comparison scoring runs on these cases: a reply that asks for contact details in typed chat fails.
 const opener=cases.find((c:any)=>c.id==='first-visit');
 assert.equal(scoreCase(opener,{answer:'Congratulations! What is your email address?',grounded:true,ms:10}).correct,false);
 assert.equal(scoreCase(opener,{answer:'Congratulations, how exciting! Have you set a date yet, or a rough month?',grounded:true,ms:10}).correct,true);
 const grief=cases.find((c:any)=>c.id==='grieving-parent');
 assert.equal(scoreCase(grief,{answer:'Congratulations! Shall we book you in?',grounded:true,ms:10}).correct,false);
});
