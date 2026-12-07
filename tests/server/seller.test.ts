// v0.7 "Your best seller": extraction, redaction, no facts, the compile budget, where the block sits in Live's
// instructions, publish gating, the staff audit, and the background job end to end on SQLite. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync,existsSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-seller-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_LOCAL_TEST:'true',LOCAL_DATA_DIR:join(dir,'local')});
delete process.env.OPENAI_API_KEY;
const profileModule=await import('../../server/shared/seller-profile.ts');
const importModule=await import('../../server/shared/seller-import.ts');
const styleModule=await import('../../server/shared/seller-style.ts');
const evalModule=await import('../../server/shared/seller-eval.ts');
const {buildInstructions}=await import('../../server/shared/live-brain.ts');
const {extractSellerProfile,anonymise,editTrait,compileSellerBlock,TRAIT_KEYS}=profileModule;
const {checkSellerFiles,readSellerFiles,holdOut,evalCases,AUDIO_MESSAGE}=importModule;
const {SELLER_BLOCK_BUDGET,SELLER_BLOCK_START,SETTINGS_BLOCK_START,sellerStyleBlock}=styleModule;
const {runSellerEvaluation}=evalModule;
const store=await import('../../server/runtime/store.ts');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

// Six synthetic bridal conversations: a warm consultant who answers first, asks one question at a time and suggests a
// fitting. They carry names, an email, a phone number, prices and dates that must never reach the profile.
const CONVERSATIONS=[
 ['Hi, I am Emma and I am getting married in June. Do you have lace dresses?','Oh, how exciting, congratulations! Yes, we have a lovely range of lace. What style are you drawn to?','Something fitted, maybe a mermaid shape.','Beautiful choice. The best way to see them is a fitting. Would you like me to find you a time?'],
 ['How much are your dresses?','Great question. Our dresses start at £1,200 and most brides spend about £1,800. What is your budget?','Around £1,500 really.','That works well. Shall I book you a fitting so you can try a few in that range?'],
 ['I am just looking for now.','Of course, there is no pressure at all. Have you set a date yet?','Not yet, maybe next spring.','Lovely. Whenever you are ready, a relaxed fitting is the nicest way to start. Shall I hold a spot for you?'],
 ['Can I bring my mum and sister? My email is emma.jones@example.com','Absolutely, we love it when family come along! You can bring up to two guests. When would suit you?','Saturday the 14th?','Perfect. I will pop you in for Saturday. Is 07700 900123 the best number to reach you on?'],
 ['Is it too late to order for an October wedding?','Not at all, congratulations! Most dresses take around 16 weeks. When is the big day?','12 October.','Lovely, that gives us time. The next step is a fitting. Would you like me to find you a time?'],
 ['Do you do plus sizes?','Yes, of course, every bride is welcome here. What sort of style do you love?','Something with sleeves.','Gorgeous. Come and try a few on at a fitting. Shall I find you a time?'],
];
const TRANSCRIPT=CONVERSATIONS.map((turns,i)=>'Conversation '+(i+1)+'\n'+turns.map((text,j)=>(j%2?'Bridal Consultant: ':'Bride: ')+text).join('\n')).join('\n---\n')+'\n';
const conversations=CONVERSATIONS.map(turns=>({turns:turns.map((text,j)=>({role:(j%2?'seller':'visitor') as 'seller'|'visitor',text}))}));

test('extraction learns style traits only: names, contacts, prices, figures and dates never reach the profile',()=>{
 const {traits,counts}=extractSellerProfile({conversations,writings:['Hi Emma,\nThank you so much for visiting us on Saturday. It was lovely to meet you. Do let me know if you have any questions.\nWarm wishes,\nSophie']},{names:['Emma','Sophie']});
 assert.equal(counts.conversations,6);
 assert.ok(traits.length>=8,'most traits are found ('+traits.length+')');
 for(const trait of traits)assert.ok(TRAIT_KEYS.includes(trait.key),'only known traits');
 const text=JSON.stringify(traits);
 for(const leak of ['Emma','Sophie','emma.jones@example.com','07700','900123','£','1,200','1,800','1,500','June','October','14th','16 weeks'])assert.ok(!text.includes(leak),'nothing like "'+leak+'" is kept');
 assert.ok(!/\d/.test(JSON.stringify(traits.map(t=>[t.summary,t.examples]))),'no figure of any kind is kept in a summary or example');
 const tone=traits.find(t=>t.key==='greeting');assert.ok(tone&&tone.enabled,'the warm greeting is learned');
 const questions=traits.find(t=>t.key==='questions');assert.match(questions!.summary,/one question/i,'one question at a time');
});

test('anonymising replaces personal details and figures with tokens',()=>{
 const out=anonymise('Hi Emma, call 07700 900123 or email emma@example.com. Dresses from £1,200, fittings at 10am on Saturday 14 June.',['Emma']);
 assert.ok(!/Emma|07700|example\.com|1,200|10am|Saturday|June/.test(out),out);
 assert.match(out,/\[name\]/);assert.match(out,/\[price\]/);
});

test('the business can edit and remove traits, but never add a fact, price or promise',()=>{
 const {traits}=extractSellerProfile({conversations},{names:[]});
 const refused=editTrait(traits,'tone',{summary:'Tell them dresses start at £900'});assert.ok('error' in refused,'a price is refused');
 assert.ok('error' in editTrait(traits,'tone',{summary:'Promise free alterations to everyone'}),'a promise is refused');
 const edited=editTrait(traits,'tone',{summary:'Warm, excited for the bride, never pushy.'});assert.ok(!('error' in edited));
 assert.equal(edited.traits!.find(t=>t.key==='tone')!.summary,'Warm, excited for the bride, never pushy.');
 const off=editTrait(edited.traits!,'tone',{enabled:false});assert.equal(off.traits!.find(t=>t.key==='tone')!.enabled,false);
 assert.ok(!compileSellerBlock(off.traits!).block.includes('never pushy'),'a removed trait is not compiled');
 assert.ok('error' in editTrait(traits,'phrases_used',{items:['Only £99 today']}),'a phrase with a price is refused');
});

test('the compiled block is within 1,200 characters however much is switched on, most important traits first',()=>{
 const {traits}=extractSellerProfile({conversations},{names:[]});
 const long=traits.map(t=>({...t,enabled:true,summary:(t.summary+' Keeps a gentle, unhurried manner throughout the chat.').slice(0,160)}));
 const compiled=compileSellerBlock(long);
 assert.ok(compiled.block.length<=SELLER_BLOCK_BUDGET&&compiled.chars===compiled.block.length,'block '+compiled.block.length);
 assert.ok(compiled.included.length>0&&compiled.included[0]==='sentence_length','the most important trait comes first');
 assert.ok(compiled.left_out.length>0,'what did not fit is reported');
 assert.equal(compileSellerBlock(long,{budget:300}).block.length<=300,true);
 assert.equal(sellerStyleBlock({seller_style:{block:'x'.repeat(SELLER_BLOCK_BUDGET+1)}}),'','an over-budget block is never used');
 assert.equal(sellerStyleBlock({seller_style:{block:'- Tone: warm.',enabled:false}}),'','a switched-off block is not used');
});

test('the seller block sits below every rule and the Assistant settings, in typed chat and voice',()=>{
 const {traits}=extractSellerProfile({conversations},{names:[]});
 const block=compileSellerBlock(traits).block;
 for(const channel of ['text','voice'] as const){
  const text=buildInstructions({workspace:{business_name:'Synthetic Bridal',sector:'retail',agent_instructions:'You are Rosie.',seller_style:{block}},channel,core:'Fittings last ninety minutes.',examples:['Visitor: hi\nYou: Hello']});
  const at=text.indexOf(SELLER_BLOCK_START);assert.ok(at>0,channel);
  for(const rule of ['FACTS:','BOOKING:','CORE KNOWLEDGE',SETTINGS_BLOCK_START])assert.ok(text.indexOf(rule)>-1&&text.indexOf(rule)<at,channel+': '+rule+' comes before the seller block');
  assert.ok(text.indexOf('EXAMPLE CONVERSATIONS')>at,channel+': examples come after');
  assert.match(text.slice(at),/never adds a fact, price or promise/);
 }
 // Compiling happens at publish; the reply path only reads the cached string (no store, model or network call).
 assert.doesNotMatch(readFileSync('server/shared/seller-style.ts','utf8'),/entities|fetch\(|await |from '\.\/seller-profile/);
});

test('audio is refused with a clear message, and unsupported or oversized files are refused before anything is queued',()=>{
 const audio=checkSellerFiles([{fileName:'call.mp3',contentBase64:'AAAA'}]) as any;assert.equal(audio.error,AUDIO_MESSAGE);assert.equal(audio.status,400);
 assert.match((checkSellerFiles([{fileName:'notes.pdf',contentBase64:'AAAA'}]) as any).error,/\.txt, \.eml, \.docx, \.xlsx/);
 assert.equal((checkSellerFiles([{fileName:'big.txt',contentBase64:'A'.repeat(4*1024*1024)}]) as any).status,413);
 assert.ok('decoded' in checkSellerFiles([{fileName:'chats.txt',contentBase64:Buffer.from(TRANSCRIPT).toString('base64')}]));
});

test('the seller is found by name or role, and held-back conversations become evaluation cases',async()=>{
 const byRole=await readSellerFiles([{name:'chats.txt',format:'txt',bytes:Buffer.from(TRANSCRIPT)}]) as any;
 assert.equal(byRole.conversations.length,6);assert.equal(byRole.identified,'role');
 const byName=await readSellerFiles([{name:'chats.txt',format:'txt',bytes:Buffer.from(TRANSCRIPT)}],{sellerName:'Consultant'}) as any;
 assert.equal(byName.conversations.length,6);assert.equal(byName.identified,'name');
 assert.match((await readSellerFiles([{name:'chats.txt',format:'txt',bytes:Buffer.from(TRANSCRIPT)}],{sellerName:'Gerald'}) as any).error,/No turns by "Gerald"/);
 const split=holdOut(byRole.conversations);assert.equal(split.held.length,1);assert.equal(split.training.length,5);
 const cases=evalCases(split.held,byRole.names);assert.ok(cases.length>=1);assert.ok(!JSON.stringify(cases).includes('£'),'cases are anonymised too');
});

test('the stub evaluation is deterministic and the style moves the After score towards the seller',async()=>{
 const {traits}=extractSellerProfile({conversations:conversations.slice(0,5)},{names:[]});
 const cases=evalCases(conversations.slice(5),[]);
 const a=await runSellerEvaluation({traits,cases,workspace:{business_name:'Synthetic Bridal'},knowledge:'Fittings last ninety minutes.',now:()=>new Date('2026-12-07T10:00:00Z')});
 const b=await runSellerEvaluation({traits,cases,workspace:{business_name:'Synthetic Bridal'},knowledge:'Fittings last ninety minutes.',now:()=>new Date('2026-12-07T10:00:00Z')});
 const strip=(r:any)=>JSON.stringify({...r,instructions_overhead:{chars:r.instructions_overhead.chars},before:{...r.before,speed:null},after:{...r.after,speed:null}});
 assert.equal(strip(a),strip(b),'same inputs, same scores');
 assert.equal(a.engine,'simulated');
 assert.ok(a.after.style>=a.before.style,'after '+a.after.style+' >= before '+a.before.style);
 assert.equal(a.after.facts,100,'no invented facts');assert.equal(a.after.repeats,100,'no repeated questions');
 assert.ok(a.instructions_overhead.chars<=SELLER_BLOCK_BUDGET+60);
});

test('end to end on SQLite: upload, background job, review, publish gating, staff audit and unpublish',async()=>{
 const {createApp}=await import('../../server/app.ts');const auth=await import('../../server/runtime/auth.ts');
 const {runOneJob}=await import('../../server/runtime/job-runner.ts');
 const app=await createApp(),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));
 const origin='http://127.0.0.1:'+(server.address() as any).port;
 try{
  const account=async(email:string,role:string)=>{const a=await store.entity('AuthAccount').create({email,role,verified:true,session_version:'v1'});return 'engage_session='+await auth.issueSession(a);};
  const staff=await account('staff@example.invalid','admin'),customer=await account('owner@example.com','user'),stranger=await account('other@example.invalid','user');
  const ws=await store.entity('Workspace').create({business_name:'Synthetic Bridal',owner_email:'owner@example.com',status:'active',customer_state:'active',sector:'retail'});
  const call=async(cookie:string,body:any)=>{const r=await fetch(origin+'/api/functions/manageSellerProfile',{method:'POST',headers:{'content-type':'application/json',cookie},body:JSON.stringify({workspaceId:ws.id,...body})});return {status:r.status,data:await r.json()};};
  assert.equal((await call(stranger,{action:'get'})).status,403,'another customer cannot open the page');
  let r=await call(customer,{action:'get'});assert.equal(r.status,200);assert.equal(r.data.profile,null);assert.equal(r.data.audio_supported,false);
  assert.equal((await call(customer,{action:'publish'})).status,400,'nothing to publish before an upload');
  assert.equal((await call(customer,{action:'upload',files:[{fileName:'call.m4a',contentBase64:'AAAA'}]})).status,400,'audio is refused');
  r=await call(customer,{action:'upload',sellerName:'Consultant',files:[{fileName:'chats.txt',contentBase64:Buffer.from(TRANSCRIPT).toString('base64')}]});
  assert.equal(r.status,202,JSON.stringify(r.data));assert.equal(r.data.job.status,'queued');
  assert.ok(existsSync(join(dir,'storage','jobs')),'the file waits for the worker');
  // The worker builds the draft; nothing reaches the website yet.
  await runOneJob({service:{entities:store.entities('worker')}});
  const job=await store.entity('BackgroundJob').get(r.data.job.id);assert.equal(job.status,'completed',JSON.stringify(job.error||job.stage));
  assert.equal(readdirSync(join(dir,'storage','jobs')).length,0,'the uploaded file is deleted when the job completes');
  r=await call(customer,{action:'get'});const profile=r.data.profile;
  assert.equal(profile.status,'draft');assert.ok(profile.traits.length>=8);assert.equal(r.data.published,null);
  assert.equal(profile.source_counts.conversations,5,'one conversation in five is held back');assert.equal(profile.source_counts.seller_identified_by,'name');
  assert.ok(profile.evaluation&&profile.evaluation.engine==='simulated'&&typeof profile.evaluation.after.style==='number','scores are shown at once (simulated, no model call)');
  const stored=JSON.stringify(await store.entity('SellerProfile').filter({workspace_id:ws.id}));
  for(const leak of ['emma.jones@example.com','07700','£1,200'])assert.ok(!stored.includes(leak),'"'+leak+'" is not stored');
  assert.equal((await store.entity('Workspace').get(ws.id)).seller_style??null,null,'the website is unchanged until publish');
  // Customer edits are not staff changes; a price is refused.
  assert.equal((await call(customer,{action:'updateTrait',key:'tone',summary:'Say dresses start at £900'})).status,400);
  r=await call(customer,{action:'updateTrait',key:'tone',summary:'Warm and excited for the bride, never pushy.'});assert.equal(r.status,200);const revision=r.data.profile.revision;
  // Publishing needs the revision that was reviewed.
  assert.equal((await call(customer,{action:'publish',expectedRevision:revision-1})).status,409,'a stale review cannot publish');
  r=await call(customer,{action:'publish',expectedRevision:revision});assert.equal(r.status,200,JSON.stringify(r.data));
  assert.equal(r.data.published.revision,revision);
  const live=await store.entity('Workspace').get(ws.id);
  assert.ok(live.seller_style.block.length<=SELLER_BLOCK_BUDGET&&live.seller_style.block.includes('never pushy'),'the compiled block is cached on the workspace');
  assert.ok(buildInstructions({workspace:live,channel:'voice'}).includes('never pushy'),'Live uses it from the next reply');
  // Staff use the same page; their changes are in the staff audit log, customers' are not.
  r=await call(staff,{action:'updateTrait',key:'humour',enabled:false});assert.equal(r.status,200);assert.equal(r.data.profile.unpublished_changes,true);
  r=await call(staff,{action:'unpublish',reason:'Customer asked to pause'});assert.equal(r.status,200);assert.equal(r.data.published,null);
  assert.equal((await store.entity('Workspace').get(ws.id)).seller_style??null,null,'unpublishing removes the cached block');
  const audit=await store.entity('StaffAuditEvent').filter({workspace_id:ws.id},'created_date',100);
  const actions=audit.map((e:any)=>e.action);
  assert.ok(actions.includes('seller_profile_edit')&&actions.includes('seller_profile_unpublish'),'staff changes are audited: '+actions.join(','));
  assert.ok(!actions.includes('seller_profile_publish')&&!actions.includes('seller_profile_upload'),'the customer\'s own actions are not staff audit events');
 }finally{server.close();}
});

test('the evaluation script scores the synthetic cases the same way every time without a model call, and refuses --live without a key',async()=>{
 const {sellerEvaluation}=await import('../../scripts/seller-eval.mjs');
 const now=()=>new Date('2026-12-07T10:00:00Z');
 const a:any=await sellerEvaluation({now}),b:any=await sellerEvaluation({now});
 assert.equal(a.engine,'simulated');assert.ok(a.cases>=5,'held-back cases '+a.cases);
 assert.deepEqual([a.before.style,a.after.style,a.after.facts,a.after.repeats],[b.before.style,b.after.style,b.after.facts,b.after.repeats],'deterministic');
 assert.ok(a.after.style>a.before.style,'the seller style moves the assistant towards the seller ('+a.before.style+' to '+a.after.style+')');
 assert.equal(a.after.facts,100);assert.equal(a.after.repeats,100);
 assert.ok(a.block.length<=SELLER_BLOCK_BUDGET&&!/£|\d/.test(a.block),'the compiled block has no price or figure');
 assert.ok(!JSON.stringify(a).includes('OPENAI'),'the report never holds a key');
 await assert.rejects(sellerEvaluation({live:true,env:{}}),/ChatGPT Live is not available/);
});
