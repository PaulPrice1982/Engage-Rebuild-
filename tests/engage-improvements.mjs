// Spec v3.1 MIG-01: Suggested behaviour updates are retired by default. These checks cover the old feature, which must
// still work in the 'off' rollback stage, so they run in that stage (changed because the default changed).
process.env.ENGAGE_GUIDANCE_RETIREMENT='off';
import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ts from 'typescript';
const cache=new Map();let count=0,checks=0;
async function load(path){
 if(cache.has(path))return cache.get(path);
 let source=fs.readFileSync(path,'utf8');if(path.includes('ai.ts'))source=source.replace("if(tenantAI(workspace).answer_provider!=='openai')return service.integrations.Core.InvokeLLM(request);","return service.integrations.Core.InvokeLLM(request);");
 if(path.endsWith('manageWebsite/entry.ts'))source=source.replace("import {fetchWebsite,websiteUrl} from '../../shared/website.ts';","const {fetchWebsite,websiteUrl}=globalThis.__website;");
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if((match[2].startsWith('npm:')||match[2].endsWith('/runtime/client.ts')))source=source.replace(match[0],'const createClientFromRequest=()=>globalThis.__client;');
  else if(match[2].endsWith('/shared/callback-config.ts'))source=source.replace(match[0],'const callbackSnapshot=async()=>({version:0,provider:"manual",fields:[]});');
  else if(match[2].endsWith('/runtime/store.ts'))source=source.replace(match[0],'const atomic=async(_key,fn)=>fn();');
  else if(match[2].startsWith('node:'))continue;
  else {const target=fileURLToPath(new URL(match[2],pathToFileURL(path)));const mod=await load(target),key='__improvement_'+count++;globalThis[key]=mod;source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');}
 }
 const result=await import('data:text/javascript;base64,'+Buffer.from(ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText).toString('base64'));
 cache.set(path,result);return result;
}
const check=(value,label)=>{assert.ok(value,label);checks++;};
const ws={id:'A',owner_email:'owner@a.example',business_name:'Firm A',embed_key:'public-key-A',status:'active',sector:'law_firm',sector_learning_opt_in:true,allowed_origins:['https://firm.example.com']};
let extraction={intent:'other',answers:[]},scopeDecision=null;
let user={email:ws.owner_email,role:'user'},pageText='Our legal consultation service costs £100. Contact the team for more information.',failPage=false,prompts=[];
const stores={BDConfigVersion:[],BDQuestion:[],CalendarConnection:[],Booking:[],LeadAnswer:[],LeadActivity:[],Workspace:[ws,{...ws,id:'B',owner_email:'b@example.com'},{...ws,id:'C',owner_email:'c@example.com'}],KnowledgeSource:[],KnowledgeChunk:[],AgentGuidance:[],LearningInsight:[],SectorInsight:[],Conversation:[],Message:[],LeadRequest:[],PilotGrant:[]};
function matches(row,q={}){return Object.entries(q).every(([key,value])=>value&&typeof value==='object'?(('$in'in value)?value.$in.includes(row[key]):('$nin'in value)?!value.$nin.includes(row[key]):('$ne'in value)?row[key]!==value.$ne:false):row[key]===value);}
let serial=0;const fixtureEpoch=Date.now()-1000;
const entities=Object.fromEntries(Object.entries(stores).map(([name,rows])=>[name,{
 get:async id=>{const row=rows.find(r=>r.id===id);if(!row)throw Error('not found');return {...row};},
 filter:async(q,sort,limit,skip=0)=>{if(sort&&typeof sort==='object'){skip=sort.skip??skip;limit=sort.limit;sort=sort.sort;}let result=rows.filter(r=>matches(r,q));if(typeof sort==='string'){const key=sort.replace(/^-/,'');result.sort((a,b)=>(a[key]>b[key]?1:a[key]<b[key]?-1:0)*(sort.startsWith('-')?-1:1));}return result.slice(skip,skip+(typeof limit==='number'?limit:1000)).map(r=>({...r}));},
 list:async()=>rows.map(r=>({...r})),count:async(q)=>rows.filter(r=>matches(r,q)).length,
 create:async value=>{const row={...value,id:name+(++serial),created_date:new Date(fixtureEpoch+serial).toISOString()};rows.push(row);return {...row};},
 update:async(id,value)=>{const row=rows.find(r=>r.id===id);if(!row)throw Error('missing');Object.assign(row,value);return {...row};},
 bulkCreate:async values=>Promise.all(values.map(v=>entities[name].create(v))),updateMany:async(q,patch)=>{for(const row of rows)if(matches(row,q))Object.assign(row,patch.$set||patch);},
 deleteMany:async q=>{for(let i=rows.length-1;i>=0;i--)if(matches(rows[i],q))rows.splice(i,1);},
 delete:async id=>{const i=rows.findIndex(r=>r.id===id);if(i>=0)rows.splice(i,1);}
}]));
const service={entities,integrations:{Core:{InvokeLLM:async options=>{
 prompts.push(options.prompt);
 if(options.response_json_schema?.properties?.approved)return {approved:true};
 if(options.response_json_schema?.properties?.intent)return extraction;
 if(options.response_json_schema?.properties?.question)return {question:'How soon are you looking to get started?'};
 if(options.response_json_schema?.properties?.question_id)return {question_id:'question_0'};
 if(options.response_json_schema?.properties?.insights)return {insights:[{title:'Clarify booking needs',summary:'Booking is a shared category.',guidance:'Ask which area the enquiry concerns before offering a booking request.',rationale:'Repeated booking questions.',evidence_indexes:[1]}]};
 if(scopeDecision)return typeof scopeDecision==='function'?scopeDecision(options):scopeDecision;
 const passage=JSON.parse(options.prompt.split('RECORDS (JSON): ')[1])[0]?.text||'';
 const price=passage.match(/£[\d,]+/)?.[0];
 const draft=price?(passage.includes('garden office')?'A Studio garden office is available from '+price+' including VAT.':'A legal consultation costs '+price+'.'):'The team provides this service.';
 return {domain:'related',service_excerpt_id:'passage_0',draft_answer:draft,supported:true,evidence:[{excerpt_id:'passage_0'}]};
}}}};
globalThis.__client={auth:{me:async()=>user},asServiceRole:service,entities};
globalThis.Deno={env:{get:()=>undefined}};
const website=await load('server/shared/website.ts');
globalThis.__website={websiteUrl:website.websiteUrl,fetchWebsite:async raw=>{
 const url=website.websiteUrl(raw);if(failPage)throw Error('Provider unavailable');
 return {url:url.href,html:'<title>Services</title><main>'+pageText+'\n[New service](/new-service)</main>'};
}};
const workflow=await load('server/shared/website-workflow.ts'),learning=await load('server/shared/learning.ts'),persona=await load('server/shared/persona.ts');
const manageWebsite=(await load('server/functions/manageWebsite/entry.ts')).default,manageSource=(await load('server/functions/manageKnowledgeSource/entry.ts')).default;
const manageLearning=(await load('server/functions/manageLearning/entry.ts')).default,manageSector=(await load('server/functions/manageSectorLearning/entry.ts')).default;
const chat=(await load('server/functions/chatWithAgent/entry.ts')).default,leads=(await load('server/functions/manageLeadRequest/entry.ts')).default;
const settings=(await load('server/functions/updateAgentSettings/entry.ts')).default;
async function call(fn,body,headers={}){const response=await fn(new Request('https://app.example',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}));return {status:response.status,data:await response.json()};}
const emptyLeads=await call(leads,{workspaceId:'A',action:'list'});
check(emptyLeads.status===200&&Array.isArray(emptyLeads.data.items)&&emptyLeads.data.items.length===0,'An authorised empty enquiries list is a successful response');
let r=await call(manageWebsite,{workspaceId:'A',action:'discover',url:'https://firm.example.com'});check(r.status===200&&r.data.pages.some(p=>p.url.endsWith('/new-service')),'Discovery exposes new same-origin pages');
const found=workflow.discoveredPages('<main>[Internal](http://127.0.0.1/x) [Other](https://other.example.com/x) [OK](/ok)</main>','https://firm.example.com');
check(found.some(p=>p.url.endsWith('/ok'))&&!found.some(p=>p.url.includes('127.0.0.1')||p.url.includes('other.example.com')),'Private and cross-origin discovery candidates rejected');
r=await call(manageWebsite,{workspaceId:'A',action:'import',url:'https://firm.example.com/services'});
check(r.status===200&&r.data.source.approved===false,'Import persists a draft');
let original=r.data.source;
await call(manageSource,{sourceId:original.id,action:'approve'});
r=await call(manageWebsite,{workspaceId:'A',action:'refresh',sourceId:original.id});
check(r.data.status==='unchanged'&&stores.KnowledgeSource.length===1,'Unchanged refresh creates no duplicate');
pageText='Our legal consultation service costs £150. Contact the team for more information.';
r=await call(manageWebsite,{workspaceId:'A',action:'refresh',sourceId:original.id});
let replacement=r.data.source;
check(r.data.status==='changed'&&!replacement.approved&&workflow.activeSources(stores.KnowledgeSource)[0].id===original.id,'Changed content stays a draft while old approved knowledge remains active');
r=await call(manageSource,{sourceId:replacement.id,action:'review'});
check(r.data.previousContent.includes('£100')&&r.data.content.includes('£150')&&!r.data.content.includes('<main>'),'Review compares readable old and replacement content');
user={email:'intruder@example.com',role:'user'};
check((await call(manageSource,{sourceId:replacement.id,action:'approve'})).status===403,'Another tenant cannot approve replacement');
check((await call(manageWebsite,{workspaceId:'A',action:'refresh',sourceId:original.id})).status===403,'Another tenant cannot refresh knowledge');
user={email:ws.owner_email,role:'user'};
await call(manageSource,{sourceId:replacement.id,action:'approve'});
check(workflow.activeSources(stores.KnowledgeSource).length===1&&workflow.activeSources(stores.KnowledgeSource)[0].id===replacement.id,'Approval replaces old knowledge with one active version');
failPage=true;r=await call(manageWebsite,{workspaceId:'A',action:'refresh',sourceId:replacement.id});
check(r.status===422&&workflow.activeSources(stores.KnowledgeSource)[0].id===replacement.id,'Provider failure preserves approved knowledge');
failPage=false;ws.auto_approve_sources=true;pageText='Our legal consultation service costs £175. Contact the team for more information.';
r=await call(manageWebsite,{workspaceId:'A',action:'refresh',sourceId:replacement.id});
check(r.data.source.approved&&workflow.activeSources(stores.KnowledgeSource).length===1,'Explicit auto approval safely replaces a refreshed source');ws.auto_approve_sources=false;
check(JSON.stringify(learning.clientTopics({visitorTexts:['Alicia SECRET-MATTER £999 asks about consultation booking and fees.']}))==='["pricing","booking"]','Only fixed safe categories leave a tenant');
check(learning.aggregateTopics([['booking']])[0].clients===1,'A single participating business can contribute a shared pattern');
 const mixedLearning=learning.aggregateTopics([[],['booking']]);check(mixedLearning.length===1&&mixedLearning[0].term==='booking'&&mixedLearning[0].clients===1,'An empty client adds no pattern while one participating business contributes its category');
for(const id of ['A','B','C'])stores.Message.push({id:'question-'+id,workspace_id:id,conversation_id:'thread-'+id,role:'visitor',content:'SECRET-'+id+' confidential matter fees and consultation booking',created_date:new Date().toISOString()});
user={email:'admin@example.com',role:'admin',staff_role:'owner'};
r=await call(manageSector,{action:'generate',sector:'law_firm'});
check(r.status===200&&r.data.items.length===1,'Sector draft generated from participating businesses');
check(!prompts.at(-1).includes('SECRET-')&&!prompts.at(-1).includes('confidential matter')&&prompts.at(-1).includes('booking'),'Raw visitor text and private matter details never reach sector model');
let sector=r.data.items[0];await call(manageSector,{action:'publish',insightId:sector.id});
user={email:ws.owner_email,role:'user'};
check((await persona.adoptedGuidance(service,'A')).some(g=>g.insight_id===sector.id),'Published shared guidance automatically reaches participating customers');
r=await call(manageLearning,{workspaceId:'A',action:'adopt_sector',insightId:sector.id});const adopted=r.data.guidance;
check(r.status===200&&(await persona.adoptedGuidance(service,'A')).some(g=>g.id===adopted.id),'Explicitly adopted sector guidance is effective');
await call(manageLearning,{workspaceId:'A',action:'retire',guidanceId:adopted.id});
check(stores.SectorInsight.find(s=>s.id===sector.id).status==='published','Retiring one client adoption never changes global publication');
await call(manageLearning,{workspaceId:'A',action:'restore',guidanceId:adopted.id});ws.sector_learning_opt_in=false;
check(!(await persona.adoptedGuidance(service,'A')).some(g=>g.id===adopted.id),'Opting out removes sector guidance from conversations');
ws.sector_learning_opt_in=true;stores.SectorInsight.find(s=>s.id===sector.id).status='retired';
check(!(await persona.adoptedGuidance(service,'A')).some(g=>g.id===adopted.id),'Retired global guidance stops being applied');
r=await call(manageLearning,{workspaceId:'A',action:'analyse'});
check(r.status===200&&prompts.at(-1).includes('SECRET-A')&&!prompts.at(-1).includes('SECRET-B'),'Client analysis sees its own private evidence only');
const insight=r.data.insights[0];r=await call(manageLearning,{workspaceId:'A',action:'adopt',insightId:insight.id});
check(r.status===200&&persona.profileGuidance(ws,await persona.adoptedGuidance(service,'A')).includes(insight.guidance),'Approved client improvement reaches effective instructions');
r=await call(settings,{workspaceId:'A',settings:{agent_instructions:'Be calm and ask about timescale.',sector_script:'What timescale do you have in mind?',owner_email:'attacker@example.com'}});
check(r.status===200&&stores.Workspace[0].agent_instructions.includes('Be calm')&&stores.Workspace[0].owner_email==='owner@a.example','Persona/script persist without changing ownership');
r=await call(chat,{key:ws.embed_key,message:'What is your consultation fee?',hostOrigin:'https://firm.example.com'});
check(r.status===200&&r.data.answer.includes('£175')&&r.data.answer.includes('What timescale do you have in mind?'),'Actual answer combines approved facts and client-script follow-up');
check(prompts.at(-1).includes('Be calm')&&prompts.at(-1).includes(insight.guidance),'Real conversation receives client personality and adopted learning');
r=await call(chat,{key:ws.embed_key,message:'Please call me about your legal consultation service.',hostOrigin:'https://firm.example.com'});
const session={key:ws.embed_key,conversationId:r.data.conversationId,sessionToken:r.data.sessionToken,hostOrigin:'https://firm.example.com'};
let leadBody={action:'submit',...session,name:'Test visitor',email:'visitor@example.com',details:'Please contact me.',requestType:'booking',consent:false};
check((await call(leads,leadBody)).status===400&&stores.LeadRequest.length===0,'No lead saved without explicit visitor consent');
check((await call(leads,{...leadBody,consent:true,sessionToken:'wrong'})).status===403,'A stolen conversation ID cannot submit or read a lead');
r=await call(leads,{...leadBody,consent:true});
check(r.status===200&&stores.LeadRequest[0].request_type==='booking'&&/confirm/i.test(r.data.message)&&stores.LeadRequest[0].callback_state==='requested','Consented booking request persists without falsely confirming appointment');
user={email:'intruder@example.com',role:'user'};
check((await call(leads,{action:'list',workspaceId:'A'})).status===403,'Other clients cannot read lead details');
check((await call(leads,{action:'update',workspaceId:'A',leadId:stores.LeadRequest[0].id,status:'closed'})).status===403,'Other clients cannot update follow-up status');
user={email:ws.owner_email,role:'user'};
const savedLeads=await call(leads,{action:'list',workspaceId:'A'});
check(savedLeads.status===200&&savedLeads.data.items.some(item=>item.id===stores.LeadRequest[0].id),'An authorised owner can load saved enquiries');
check((await call(leads,{action:'update',workspaceId:'A',leadId:stores.LeadRequest[0].id,stage:'follow_up'})).status===200,'Client can track follow-up status');
check((await call(manageSector,{action:'generate',sector:'law_firm'})).status===403,'Sector publication and generation require platform admin');
for(const name of ['LeadRequest','AgentGuidance','LearningInsight','SectorInsight']){
 const schema=JSON.parse(fs.readFileSync('server/schemas/'+name+'.jsonc','utf8'));
 check(['read','create','update','delete'].every(action=>schema.rls[action]?.user_condition?.role==='admin'),'Direct '+name+' access restricted; tenant access through authorised functions');
}

// Dev's conversational handoff qualifies anonymous prospects before offering a
// form. This never creates a booking or contact merely from a spoken answer.
const savedOrigin=process.env.PUBLIC_ORIGIN;
try{
 process.env.PUBLIC_ORIGIN='https://engage-dev.mialab.co.uk';user=null;
 const demo={...ws,id:'GUIDED',sector:'',sector_script:'',agent_instructions:'',embed_key:'guided-key',allowed_origins:['https://guided.example.invalid']};stores.Workspace.push(demo);
 const legacy=await load('server/shared/bd.ts');await entities.BDConfigVersion.create({workspace_id:demo.id,version:1,status:'published',goal:'qualify_and_book',bd_instructions:'LEGACY_BDE_SENTINEL',question_bank_instructions:'LEGACY_SCOPE_SENTINEL'});for(const question of legacy.defaultBank().filter(q=>['need','buying_stage','timeframe','product','handoff_interest'].includes(q.key)||q.collect_in_form))await entities.BDQuestion.create(legacy.rowFor(demo,question,1,'published',''));
 const src=await entities.KnowledgeSource.create({workspace_id:demo.id,type:'text',title:'Approved garden rooms',status:'ready',approved:true});
 await entities.KnowledgeChunk.create({workspace_id:demo.id,source_id:src.id,source_title:src.title,content:'The Studio garden office starts at £18,500 including VAT. It is suitable for working from home.'});
 const savedRequests=stores.LeadRequest.length,savedBookings=stores.Booking.length;
 let thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0],inputMode:'voice'};
 const turn=async(message,proposal)=>{extraction=proposal;const result=await call(chat,{...thread,message});check(result.status===200,'Guided turn returns a valid answer');thread={...thread,conversationId:result.data.conversationId,sessionToken:result.data.sessionToken};return result.data;};
 let guided=await turn('How much is the Studio garden office?',{intent:'product_question',answers:[]});
 check(guided.grounded&&!guided.bd.question&&!guided.bd.detailsRequired,'A simple product question receives the approved answer without qualification');
 check(!('score' in guided.bd)&&!('reasons' in guided.bd),'Visitor replies do not expose scoring details');
 guided=await turn('I need a garden office for working from home.',{intent:'need_stated',next_question_key:'buying_stage',answers:[{key:'need',value:'A garden office for working from home',confidence:1}]});
 check(guided.bd.question.key==='buying_stage'&&!guided.bd.detailsRequired,'Need and fit are established before buying intent');
 guided=await turn('I am just exploring.',{intent:'other',answers:[{key:'buying_stage',value:'exploring',confidence:1}]});
 check(!guided.bd.qualifiedForHandoff&&guided.bd.question?.key!=='handoff_interest','A browsing visitor is not treated as a qualified handoff');
 guided=await turn('I am ready to buy within three months.',{intent:'need_stated',discussion_useful:true,answers:[{key:'buying_stage',value:'ready',confidence:1},{key:'timeframe',value:'soon',confidence:1}]});
 check(guided.bd.qualifiedForHandoff&&guided.bd.question.key==='handoff_interest'&&!guided.bd.detailsRequired,'A relevant ready buyer gets an offer, not an automatic request');
 guided=await turn('No thanks, not now.',{intent:'handoff_no',answers:[]});
 check(guided.bd.declined&&!guided.bd.detailsRequired&&!guided.bd.question,'A declined handoff is respected');
 guided=await turn('What is the Studio garden office price?',{intent:'product_question',answers:[]});
 check(guided.bd.declined&&!guided.bd.question,'Decline stays effective on later business questions');
 guided=await turn('Actually, please call me about the garden office.',{intent:'booking_request',answers:[]});
 check(guided.bd.qualifiedForHandoff&&guided.bd.detailsRequired&&guided.bd.requestType==='callback','A qualified explicit callback request opens only the callback form');
 thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0],inputMode:'voice'};
 guided=await turn('I want to book a site survey for a garden office.',{intent:'booking_request',answers:[{key:'need',value:'A garden office',confidence:1}]});
 check(guided.bd.detailsRequired,'Explicit appointment requests bypass scoring before collecting contacts');
 guided=await turn('I am ready to buy within three months.',{intent:'need_stated',answers:[{key:'buying_stage',value:'ready',confidence:1},{key:'timeframe',value:'soon',confidence:1}]});
 check(guided.bd.detailsRequired&&guided.bd.requestType==='appointment'&&!guided.bd.calendar.live,'An appointment request uses a request form without pretending a calendar booking exists');
 thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0],inputMode:'voice'};
 await entities.KnowledgeSource.create({workspace_id:demo.id,status:'ready',approved:true,title:'General contact',content:'Please call me or email to arrange a catch up at a time convenient to you.'});
 scopeDecision={domain:'related',service_excerpt_id:'passage_0',supported:true,evidence:[{excerpt_id:'passage_0'}]};
 const beforeContactOnly=prompts.length;
 guided=await turn('Please call me.',{intent:'booking_request',answers:[{key:'need',value:'Invented need',confidence:0.3}]});
 check(!guided.bd?.detailsRequired&&!guided.grounded&&guided.answerStatus==='clarification'&&prompts.length===beforeContactOnly,'A subjectless callback cannot use a matching general contact page');
 thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0],inputMode:'voice'};
 guided=await turn('Can someone call me back tomorrow at 9am?',{intent:'booking_request',answers:[]});
 check(!guided.bd?.detailsRequired&&guided.answerStatus==='clarification'&&prompts.length===beforeContactOnly,'A preferred time does not identify the service');
 scopeDecision=null;
 guided=await turn('The Studio garden office.',{intent:'other',answers:[]});
 check(guided.bd?.detailsRequired,'A callback can start after the visitor names an evidenced service');
 scopeDecision={domain:'outside',service_excerpt_id:'passage_0',supported:true,evidence:[{excerpt_id:'passage_0'}]};
 guided=await turn('Book me a call about buying a motorbike instead of a garden office.',{intent:'booking_request',answers:[]});
 check(!guided.grounded&&guided.answerStatus==='out_of_scope'&&!guided.bd?.detailsRequired,'An unrelated topic cannot reuse contextual evidence, even with an apparent match');
 check((await call(leads,{...thread,action:'submit',confirmed:true,consent:true})).status===403,'A previous approved callback cannot be submitted after a topic switch');
 scopeDecision={domain:'related',service_excerpt_id:'invented-passage',supported:false,evidence:[]};
 guided=await turn('Please call me about the garden office installation.',{intent:'booking_request',answers:[]});
 check(!guided.grounded&&!guided.bd?.detailsRequired,'A model cannot grant a callback with an unknown passage identifier');
 scopeDecision=null;
 const clarificationDemo={...demo,id:'CLARIFICATION',embed_key:'clarification-key'};stores.Workspace.push(clarificationDemo);
 await entities.KnowledgeSource.create({workspace_id:clarificationDemo.id,status:'ready',approved:true,title:'Approved bridal consultations',content:'Book a bridal appointment to try on wedding dresses at the boutique.'});
 scopeDecision=options=>{
  const records=JSON.parse(options.prompt.split('RECORDS (JSON): ')[1]);
  const approved=records.find(item=>item.text.includes('Book a bridal appointment'));
  return {domain:'related',service_excerpt_id:approved?.excerpt_id,supported:true,evidence:[{excerpt_id:approved?.excerpt_id}],draft_answer:'Please use the booking page on the website.'};
 };
 for(const message of ['How do I book a bridal appointment online?','Can I schedule a bridal appointment here? I do not want to call the shop.']){
  thread={key:clarificationDemo.embed_key,hostOrigin:clarificationDemo.allowed_origins[0]};
  guided=await turn(message,{intent:'other',answers:[]});
  check(guided.bd?.detailsRequired&&guided.bd.requestType==='appointment'&&!/website|call the shop/i.test(guided.answer),'An online scheduling request opens appointment details and drops a generated external redirect');
 }
 thread={key:clarificationDemo.embed_key,hostOrigin:clarificationDemo.allowed_origins[0]};
 guided=await turn('Can you arrange a callback to discuss bridal appointments?',{intent:'other',answers:[]});
 check(guided.bd?.detailsRequired&&guided.bd.requestType==='callback','An appointment mentioned as the topic of a callback does not change the requested callback into an appointment');
 thread={key:clarificationDemo.embed_key,hostOrigin:clarificationDemo.allowed_origins[0]};
 guided=await turn('What happens at a bridal appointment?',{intent:'product_question',answers:[]});
 check(!guided.bd?.detailsRequired,'An informational appointment question does not collect booking details');
 const {bridalDemoKey}=await load(fileURLToPath(new URL('../server/shared/speech-engine.ts',import.meta.url)));
 const bridalWorkspace={...clarificationDemo,id:'BRIDAL-OFFER',embed_key:bridalDemoKey};
 stores.Workspace.push(bridalWorkspace);
 for(const inputMode of ['voice','text']){
  thread={key:bridalDemoKey,hostOrigin:bridalWorkspace.allowed_origins[0],inputMode};
  const offer=await turn('Can you help me?',{intent:'other',answers:[]});
  check(offer.answer==='Would you like me to schedule an appointment?'&&!offer.bd?.detailsRequired,'An unclear Bridal turn offers an appointment without starting a booking');
  const reply=await turn(inputMode==='voice'?'Yes please':'No thanks',{intent:'other',answers:[]});
  check(!reply.bd?.detailsRequired&&(inputMode==='voice'?reply.answerStatus==='clarification':reply.answer==='Understood.'),'Acceptance needs verified service scope and a decline ends the offer');
 }
 const startClarification=async(message)=>{
  thread={key:clarificationDemo.embed_key,hostOrigin:clarificationDemo.allowed_origins[0]};
  scopeDecision={domain:'uncertain',request_understood:false,needs_clarification:true,clarification_kind:'request'};
  const unclear=await turn(message,{intent:'other',answers:[]});
  check(unclear.answerStatus==='clarification'&&!unclear.bd?.detailsRequired,'An ambiguous service pauses request routing');
 };
 await startClarification('I would like to book a quartessional appointment.');
 let stillUnclear=await turn('The one at the boutique.',{intent:'other',answers:[]});
 check(stillUnclear.answerStatus==='clarification','The visitor can clarify the service over several turns');
 scopeDecision=null;
 guided=await turn('I mean a bridal consultation to try on wedding dresses.',{intent:'other',answers:[]});
 check(guided.bd?.detailsRequired&&guided.bd.requestType==='appointment','Clarifying the service resumes the original appointment without asking the visitor to repeat the request');
 await startClarification('Can you tell me about a quartessional appointment?');
 scopeDecision=null;
 guided=await turn('I mean a bridal consultation to try on wedding dresses.',{intent:'other',answers:[]});
 check(!guided.bd?.detailsRequired,'An informational clarification does not start a request');
 await startClarification('I would like to book a quartessional appointment.');
 scopeDecision=null;
 guided=await turn('Never mind, do not book a bridal appointment.',{intent:'booking_request',answers:[]});
 check(!guided.bd?.detailsRequired,'Withdrawing an unclear appointment request does not open a form');
 await startClarification('I would like to book a quartessional appointment.');
 scopeDecision={domain:'related',service_excerpt_id:'invented-passage',supported:false,evidence:[]};
 guided=await turn('A bridal consultation.',{intent:'other',answers:[]});
 check(!guided.bd?.detailsRequired,'A clarification cannot resume an appointment without verified service evidence');
 scopeDecision=null;
 const archiveDemo={...demo,id:'PAGED',embed_key:'paged-key',agent_instructions:'Use the phrase boutique team when describing the staff.'};
 stores.Workspace.push(archiveDemo);
 for(let i=0;i<500;i++)stores.KnowledgeSource.push({id:'page-'+String(i).padStart(3,'0'),workspace_id:archiveDemo.id,status:'ready',approved:true,title:'Unrelated fabric notes',content:'Organza details'});
 await entities.KnowledgeSource.create({workspace_id:archiveDemo.id,status:'ready',approved:true,title:'Boutique visiting details',content:'The boutique has step-free access and is on Manor Lane.'});
 thread={key:archiveDemo.embed_key,hostOrigin:archiveDemo.allowed_origins[0]};
 const largeKnowledgeResult=await turn('Is there step-free access at the boutique on Manor Lane?',{intent:'product_question',answers:[]});
 check(largeKnowledgeResult.grounded&&largeKnowledgeResult.sources.includes('Boutique visiting details'),'An approved source after the first 500 still contributes verified evidence');
 check(prompts.some(prompt=>prompt.includes('Tenant profile (JSON)')&&prompt.includes(archiveDemo.agent_instructions)),'The main reply model receives the connected customer instructions');
 check(prompts.some(prompt=>prompt.includes('Tenant profile (JSON)')&&prompt.includes('Conversation examples teach these moves')&&prompt.includes('keep the details that still apply')),'Dev answering uses the reviewed conversation patterns');
 const fresh={...demo,id:'FRESH',embed_key:'fresh-key'};stores.Workspace.push(fresh);
 const freshReply=await call(chat,{key:fresh.embed_key,hostOrigin:fresh.allowed_origins[0],message:'Book me a call about cryptocurrency.'});
 check(!freshReply.data.grounded&&!freshReply.data.bd?.detailsRequired,'A new workspace without approved knowledge cannot offer an unrelated call');
 check(stores.LeadRequest.length===savedRequests&&stores.Booking.length===savedBookings,'Qualification and offers create no requests, appointments or notifications');
 const denied=await call(chat,{...thread,key:'public-key-A',message:'Yes please'});check(denied.status===403,'Guided conversations cannot be resumed through another tenant key');

 const traceRequest={key:demo.embed_key,hostOrigin:demo.allowed_origins[0],message:'I need a garden office for working from home.',testHarness:true};
 const traceOrigin={origin:process.env.PUBLIC_ORIGIN};
 extraction={intent:'need_stated',next_question_key:'buying_stage',answers:[{key:'need',value:'A garden office for working from home',confidence:1}]};
 const publicTrace=await call(chat,traceRequest,traceOrigin);
 check(!publicTrace.data.testTrace,'A public visitor cannot request BD trace details');
 user={email:demo.owner_email,role:'user'};
 const tested=await call(chat,traceRequest,traceOrigin);
 const trace=tested.data.testTrace;
 check(trace?.bd?.version===1&&trace.bd.question===tested.data.bd.question.wording,'The admin trace identifies the enquiry version and the exact follow-up');
 check(!prompts.some(prompt=>/LEGACY_(?:BDE|SCOPE)_SENTINEL/.test(prompt)),'Retired BDE instructions never reach the model');
 check(stores.Message.some(row=>row.id===tested.data.messageId&&row.test_trace?.bd?.question===trace.bd.question),'Saved test audit matches the trace returned to the console');
 check(trace.replyMode==='summary'&&trace.knowledgeUsed[0].excerpt!==tested.data.answer,'The test audit retains exact evidence separately from the checked reply');
 user=null;

 await entities.KnowledgeSource.create({workspace_id:demo.id,status:'ready',approved:true,title:'Garden office support',content:'For garden office enquiries, email the team at support@example.invalid.'});
 scopeDecision=options=>{
  const records=JSON.parse(options.prompt.split('RECORDS (JSON): ')[1]);
  return {domain:'related',supported:false,draft_answer:'',evidence:[],service_excerpt_id:records.find(item=>item.text.includes('£18,500'))?.excerpt_id,contact_excerpt_id:records.find(item=>item.text.includes('support@example.invalid'))?.excerpt_id};
 };
 thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0]};
 const missingWarranty=await turn('How long is the warranty on the Studio garden office?',{intent:'product_question',answers:[]});
 check(!missingWarranty.grounded&&missingWarranty.answer.includes('support@example.invalid')&&missingWarranty.bd?.question?.key==='handoff_interest'&&!missingWarranty.bd.detailsRequired,'An unknown detail about a verified service can show an approved contact route and offer one handoff');
 scopeDecision=null;

 // Historical question-bank supporting answers are not a factual source.
 await entities.BDConfigVersion.create({workspace_id:demo.id,version:99,status:'published',goal:'answer_only'});
 const secondary=await entities.BDQuestion.create({workspace_id:demo.id,config_version:99,status:'published',key:'demonstration',label:'Demonstrations',wording:'When are demonstrations available?',answer_type:'text',enabled:true,supporting_answer:'Demonstrations are available on weekdays.'});
 await entities.KnowledgeSource.update(src.id,{approved:false});
 thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0]};
 const secondaryReply=await turn('When are demonstrations available?',{intent:'product_question',answers:[]});
 check(!secondaryReply.grounded&&!secondaryReply.answer.includes('Demonstrations are available on weekdays.')&&!secondaryReply.sources.some(source=>source.includes('Enquiry bank')),'Historical qualification answers cannot supply business facts without approved Knowledge');
 await entities.BDQuestion.update(secondary.id,{enabled:false});thread={key:demo.embed_key,hostOrigin:demo.allowed_origins[0]};
 const disabledReply=await turn('When are demonstrations available?',{intent:'product_question',answers:[]});
 check(!disabledReply.grounded&&!disabledReply.answer.includes('Demonstrations are available on weekdays.'),'Disabled question answers cannot supply business facts');
}finally{if(savedOrigin===undefined)delete process.env.PUBLIC_ORIGIN;else process.env.PUBLIC_ORIGIN=savedOrigin;}

console.log(checks+' Engage website, persona, learning, privacy and conversion checks passed.');
