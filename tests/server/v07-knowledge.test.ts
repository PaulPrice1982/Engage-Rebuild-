// v0.7 knowledge stream: instant replies written by the business (one at a time, or a CSV with a preview), knowledge and
// conversation uploads in .xls and .csv as well as .xlsx, and Find suggestions that also reads uploaded conversations.
// Imports and analysis run as background jobs; the visitor reply path is unchanged and a reply added by hand answers
// the next visitor at once, on text and voice. Runs on the local SQLite engine; the chat checks use the shared chat
// fixture, which stubs only the provider boundary, and the load-test provider stub for typed Live turns. Synthetic data.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const dir=mkdtempSync(join(tmpdir(),'engage-v07-knowledge-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_JOB_LEASE_MS:'5000'});
const store=await import('../../server/runtime/store.ts');
const {readXls,isCompoundFile}=await import('../../server/shared/xls-lite.ts');
const {knowledgeFromFile,UPLOAD_FILE}=await import('../../server/shared/knowledge-files.ts');
const {uploadCheck,readUpload,noSourceMessage,sourceFields}=await import('../../server/shared/knowledge-ingest.ts');
const {workbookConversations}=await import('../../server/shared/workbook-scripts.ts');
const {readConversationFiles}=await import('../../server/shared/journey-import.ts');
const {formatOf}=await import('../../server/shared/transcript-import.ts');
const {readInstantReplyCsv,previewImport,applyImport,replyProblem}=await import('../../server/shared/instant-reply-import.ts');
const {instantReplies}=await import('../../server/shared/instant-replies.ts');
const jobs=await import('../../server/shared/jobs.ts');
const analysis=await import('../../server/shared/conversation-analysis.ts');
const proposals=await import('../../server/shared/proposals.ts');
const {loadSource}=await import('./helpers/load-source.ts');
const {indexKnowledge,activateSources}=await import('../../server/shared/knowledge.ts');
const service={entities:store.entities('test')};
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

const fixture=(name:string)=>readFileSync(join('tests','fixtures',name));
const KNOWLEDGE='Synthetic Bridal offers alterations in its own workroom. Gowns start at £1,450. A fitting takes about an hour.';
const owner={email:'owner@example.invalid',role:'user'};
const staff={email:'staff@detent.example.invalid',role:'admin'};

// ---------- .xls reading ----------
test('.xls: a real Excel 97-2003 workbook is read into rows, shared strings, numbers and quoted text intact',()=>{
 const bytes=fixture('knowledge-prices.xls');
 assert.equal(isCompoundFile(bytes),true);
 const [sheet]=readXls(bytes);
 assert.deepEqual(sheet.rows[0],['Product','Price','Sizes']);
 assert.deepEqual(sheet.rows[1],['Ivory lace gown','£1,450','8 to 18']);
 assert.equal(sheet.rows[2][1],'950','numbers are read as their value');
 assert.equal(sheet.rows[3][1],'Free with any gown, includes "cathedral" length');
 assert.throws(()=>readXls(Buffer.from('not a spreadsheet at all, just text that is long enough'.repeat(20))),/could not be read/);
 // A damaged file whose sector chain loops back on itself is refused instead of looping.
 const looped=Buffer.from(bytes);const fatSector=looped.readUInt32LE(0x4c);const fatAt=(fatSector+1)*512;
 for(let i=0;i<128;i++)looped.writeUInt32LE(i,fatAt+i*4);
 assert.throws(()=>readXls(looped));
});

test('knowledge uploads accept .xls and .csv; each sheet becomes a source titled by file and sheet',async()=>{
 assert.equal(uploadCheck(new File([new Uint8Array(10)],'Prices.xls')),'');
 assert.equal(uploadCheck(new File([new Uint8Array(10)],'Prices.csv')),'');
 assert.match(uploadCheck(new File([new Uint8Array(10)],'Prices.numbers')),/\.xlsx or \.xls/);
 assert.ok(UPLOAD_FILE.test('a.xls')&&UPLOAD_FILE.test('a.csv'));
 const extract=async()=>{throw new Error('PDF reader should not be used for a spreadsheet');};
 const outcome=await knowledgeFromFile('Prices.xls',fixture('knowledge-prices.xls'),{extract});
 assert.equal(outcome.sources.length,1);
 assert.match(outcome.sources[0].title,/^Prices – prices$/);
 assert.match(outcome.sources[0].text,/Product: Ivory lace gown; Price: £1,450; Sizes: 8 to 18/);
 // Conversation scripts in an .xls are refused as knowledge, as they are in .xlsx.
 const scripts=await knowledgeFromFile('Scripts.xls',fixture('conversation-scripts.xls'),{extract});
 assert.equal(scripts.sources.length,0);assert.equal(scripts.refused.length,1);
});

test('an .xls knowledge upload is queued at once and read by the background job, never in the request',async()=>{
 const ws=await service.entities.Workspace.create({business_name:'Xls upload',owner_email:owner.email,status:'active'});
 // The request only checks type and size: a damaged .xls is still accepted (202) because nothing is parsed there.
 let queued:any[]=[];
 const {default:ingest}=await loadSource('server/functions/ingestDocument/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},'../../shared/pilot.ts':{requestUser:async()=>owner},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:ws})},'../../runtime/integrations.ts':{extractDocument:async()=>{throw new Error('not in the request');}}});
 const form=new FormData();form.set('workspaceId',ws.id);form.set('file',new File([Buffer.from('damaged')],'Broken.xls'));
 const response=await ingest(new Request('https://engage.example/api/functions/ingestDocument',{method:'POST',body:form}),{enqueue:async(input:any)=>{queued.push(input);return {job:{id:'j'},duplicate:false};}});
 assert.equal(response.status,202);assert.equal(queued[0].files[0].name,'Broken.xls');
 // The worker reads the real file and makes its sources live.
 const {job}=await jobs.enqueueUpload({workspace:ws,user:owner,files:[{name:'Prices.xls',bytes:fixture('knowledge-prices.xls')}]});
 const claimed=await jobs.claimNextJob({types:['knowledge_upload']});
 assert.equal(claimed.id,job.id);
 const done=await jobs.runUploadJob(claimed,{service,extract:async()=>({text:''}),readUpload,noSourceMessage,sourceFields,indexKnowledge,activateSources});
 assert.equal(done.status,'completed');
 const sources=await service.entities.KnowledgeSource.filter({workspace_id:ws.id});
 assert.equal(sources.length,1);assert.match(sources[0].title,/Prices/);
});

test('conversation uploads (Upload and go) accept .xls and .csv scripts with the same columns as .xlsx',async()=>{
 assert.equal(formatOf('Scripts.xls'),'xls');assert.equal(formatOf('Scripts.csv'),'csv');
 const xls=workbookConversations(fixture('conversation-scripts.xls'),'xls');
 assert.equal(xls.report.scripts,2);assert.match(xls.texts[0],/^Customer: Do you do alterations\?\nConsultant: Yes\./);
 const csv='ID,Character,Dialogue\nS1,Customer,How long does a fitting take?\nS1,Consultant,About an hour.\n';
 const read:any=await readConversationFiles([{name:'Scripts.csv',format:'csv',bytes:Buffer.from(csv)},{name:'Scripts.xls',format:'xls',bytes:fixture('conversation-scripts.xls')}]);
 assert.equal(read.texts.length,3);assert.deepEqual(read.kinds,['script','script','script']);
 const bad:any=await readConversationFiles([{name:'Notes.csv',format:'csv',bytes:Buffer.from('Just,some\nunrelated,cells\n')}]);
 assert.match(bad.error,/no sheet of conversation turns/);
});

// ---------- instant replies from a CSV ----------
test('CSV import: validation, duplicates merged, same answer kept as another wording, evidence and existing replies',()=>{
 const csv=['Question,Answer,Also asked as',
  'Do you offer alterations?,Yes. Alterations are done in our own workroom.,Can you alter my dress?',
  'How much is a gown?,"Gowns start at £1,450.",',
  '"Do you offer alterations?","Yes, alterations are done in our own workroom.",',
  'Can you take my dress in?,Yes. Alterations are done in our own workroom.,',
  'Is delivery free?,Delivery is free of charge.,',
  'Gowns from £999?,Our gowns start at £999.,',
  ',An answer with no question.,',
  'Where are you?,,',
  '',
  'How long is a fitting?,A fitting takes about an hour.,'].join('\n');
 const rows=readInstantReplyCsv(csv);
 assert.equal(rows.length,9,'blank rows are left out');assert.equal(rows[0].line,2,'line numbers count the header');
 const workspace={instant_replies:[{question:'How long is a fitting?',answer:'Allow an hour.',status:'edited',updated_at:'',updated_by:''}]};
 const {rows:preview,counts}=previewImport(rows,{workspace,approvedText:KNOWLEDGE});
 const at=(line:number)=>preview.find(r=>r.line===line)!;
 assert.equal(at(2).status,'new');
 assert.equal(at(4).status,'merged','the same question twice is one reply');
 assert.match(at(4).message,/Same question as row 2\. The answer on this row is used\./);
 assert.equal(at(2).answer,'Yes, alterations are done in our own workroom.','the later answer is used');
 assert.equal(at(5).status,'merged');assert.match(at(5).message,/another way of asking/);
 assert.ok(at(2).aliases.includes('Can you alter my dress?')&&at(2).aliases.includes('Can you take my dress in?'),'other wordings become aliases');
 assert.equal(at(3).status,'new','£1,450 is in approved knowledge');
 // Changed for 6.1.1 (product owner decision 16/12/2026, so the old expectation is wrong): an imported reply is the
 // business's own wording and counts as approved, as for Conversation Web. A claim or price not in approved knowledge
 // no longer holds the row back as needs_knowledge; the row is savable and its message says it is used as written.
 assert.equal(at(6).status,'new');assert.match(at(6).message,/"free of charge".*used as written/);
 assert.equal(at(7).status,'new');assert.match(at(7).message,/£999.*used as written/);
 assert.equal(at(8).status,'invalid');assert.equal(at(9).status,'invalid');
 assert.equal(at(11).status,'update');assert.match(at(11).message,/Replaces your current reply/);
 assert.equal(counts.to_save,5);
 // Saving applies only new and updated rows. 6.1.1: they are the business's own wording, so a price withdrawn from
 // knowledge since the preview no longer holds a row back (changed for the 16/12/2026 decision, as above).
 const applied=applyImport(workspace,preview,{approvedText:KNOWLEDGE.replace('Gowns start at £1,450.',''),actor:'owner@example.invalid',now:'2026-12-07T10:00:00.000Z'});
 assert.equal(applied.saved,5);assert.equal(applied.held.length,0,'owner-written rows are saved as written');
 const saved=instantReplies({instant_replies:applied.replies});
 assert.equal(saved.find(r=>r.question==='How long is a fitting?')!.answer,'A fitting takes about an hour.');
 assert.equal(saved.find(r=>r.question==='Do you offer alterations?')!.source,'import');
 // Without a header the first two columns are question and answer; limits are enforced.
 assert.equal(readInstantReplyCsv('Do you open on Sundays?,No.\n')[0].question,'Do you open on Sundays?');
 assert.throws(()=>readInstantReplyCsv('Question,Answer\n'),/No questions and answers were found/);
 assert.match(replyProblem('Hi','Yes'),/Write the question/);
 assert.match(replyProblem('Do you deliver?','x'.repeat(1300)),/under 1,200 characters/);
 const full={instant_replies:Array.from({length:300},(_v,i)=>({question:'Question number '+i+'?',answer:'Answer.',status:'edited',updated_at:'',updated_by:''}))};
 assert.equal(previewImport([{line:2,question:'A brand new question?',answer:'A fitting takes about an hour.',aliases:[]}],{workspace:full,approvedText:KNOWLEDGE}).rows[0].status,'over_limit');
});

async function instantHandler(workspace:any,user:any){
 const {default:handler}=await loadSource('server/functions/manageInstantReplies/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:await service.entities.Workspace.get(workspace.id)})},
  '../../shared/speech-prewarm.ts':{scheduleAnswerWarm:()=>{}},
 });
 return async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageInstantReplies',{method:'POST',body:JSON.stringify({workspaceId:workspace.id,...body})}));return {status:res.status,data:await res.json()};};
}
async function knowledgeWorkspace(name:string){
 const ws=await service.entities.Workspace.create({business_name:name,owner_email:owner.email,status:'active'});
 await service.entities.KnowledgeSource.create({workspace_id:ws.id,title:'About us',type:'text',content:KNOWLEDGE,status:'ready',approved:true});
 return ws;
}

test('Add instant reply: checked and live at once; evidence rule, duplicates and staff audit',async()=>{
 const ws=await knowledgeWorkspace('Manual add');
 const call=await instantHandler(ws,owner);
 let r=await call({action:'add',question:'Do you do alterations?',answer:'Yes. Alterations are done in our own workroom.',aliases:['Can you alter my dress?','']});
 assert.equal(r.status,200);assert.match(r.data.message,/live/);
 const saved=instantReplies(await service.entities.Workspace.get(ws.id));
 assert.deepEqual({q:saved[0].question,status:saved[0].status,source:saved[0].source,aliases:saved[0].aliases},{q:'Do you do alterations?',status:'edited',source:'manual',aliases:['Can you alter my dress?']});
 assert.ok(r.data.items.some((i:any)=>i.question==='Do you do alterations?'&&i.source==='manual'),'the new reply is on the list straight away');
 r=await call({action:'add',question:'Do you do alterations?',answer:'Another answer.'});
 assert.equal(r.status,409,'a second reply to the same question is refused');
 r=await call({action:'add',question:'Is delivery free?',answer:'Delivery is free of charge.'});
 // Changed for 6.1.1 (product owner decision 16/12/2026, so the old 400 is wrong): the business's own wording counts as
 // approved, so a claim not in approved knowledge is saved and the message says it is used as written.
 assert.equal(r.status,200);assert.match(r.data.message,/not in your approved knowledge\. It is used as written/);
 r=await call({action:'add',question:'Hi',answer:'Yes.'});assert.equal(r.status,400);
 // An edit keeps the other wordings.
 r=await call({action:'edit',question:'Do you do alterations?',answer:'Yes, in our own workroom.'});
 assert.equal(r.status,200);
 assert.deepEqual(instantReplies(await service.entities.Workspace.get(ws.id))[0].aliases,['Can you alter my dress?']);
 const staffCall=await instantHandler(ws,staff);
 assert.equal((await staffCall({action:'add',question:'How long is a fitting?',answer:'A fitting takes about an hour.'})).status,200);
 const audit=await service.entities.StaffAuditEvent.filter({workspace_id:ws.id});
 assert.ok(audit.some((e:any)=>e.action==='instant_reply_add'&&e.actor===staff.email),'Detent staff adding a reply for a customer is audited');
});

test('Import replies: the request only queues the file; the job builds the preview; Save applies it once',async()=>{
 const ws=await knowledgeWorkspace('CSV import');
 const call=await instantHandler(ws,owner);
 const csv='Question,Answer\nDo you do alterations?,Yes. Alterations are done in our own workroom.\nHow much is a gown?,"Gowns start at £1,450."\nHow much is a gown?,"Gowns start at £1,450."\nIs parking free?,Parking is free of charge.\n';
 assert.equal((await call({action:'import',fileName:'replies.xlsx',contentBase64:Buffer.from(csv).toString('base64')})).status,400);
 const started=performance.now();
 let r=await call({action:'import',fileName:'replies.csv',contentBase64:Buffer.from(csv).toString('base64'),requestId:'imp-1'});
 assert.equal(r.status,202);assert.equal(r.data.job.status,'queued');assert.ok(performance.now()-started<2000);
 assert.equal(instantReplies(await service.entities.Workspace.get(ws.id)).length,0,'nothing changes for visitors when a file is uploaded');
 assert.equal((await call({action:'import_save',jobId:r.data.job.id})).status,409,'there is nothing to save until the preview is ready');
 const {runOneJob}=await import('../../server/runtime/job-runner.ts');
 const finished=await runOneJob({service});
 assert.equal(finished.status,'completed');
 r=await call({action:'import_status',jobId:r.data.job.id});
 const result=r.data.job.result;
 // Changed for 6.1.1 (product owner decision 16/12/2026): "Parking is free of charge." is the business's own wording,
 // so it is a new savable row rather than needs_knowledge.
 assert.equal(result.counts.new,3);assert.equal(result.counts.merged,1);assert.equal(result.counts.needs_knowledge,0);
 assert.equal(instantReplies(await service.entities.Workspace.get(ws.id)).length,0,'the preview saves nothing');
 const skip=result.rows.find((row:any)=>row.question==='How much is a gown?').line;
 r=await call({action:'import_save',jobId:r.data.job.id,skipLines:[skip]});
 assert.equal(r.status,200);assert.equal(r.data.saved,2,'a row the business unticked is not saved');
 assert.deepEqual(instantReplies(await service.entities.Workspace.get(ws.id)).map(x=>x.question),['Is parking free?','Do you do alterations?']);
 assert.equal((await call({action:'import_save',jobId:finished.id})).status,409,'a preview is saved once');
 const other=await knowledgeWorkspace('Another customer');
 assert.equal((await (await instantHandler(other,owner))({action:'import_status',jobId:finished.id})).status,404,'another customer cannot read the import');
});

// ---------- Find suggestions from uploaded conversations ----------
test('Find suggestions: uploaded transcripts and spreadsheets feed the shared analysis, with no visitor conversations yet',async()=>{
 const ws=await knowledgeWorkspace('Uploads only');
 const turns=(n:number,list:[string,string][])=>list.map(([speaker,text],i)=>({id:'c'+n+'t'+i,speaker,label:speaker==='visitor'?'Customer':'Consultant',text,conversation:n}));
 await service.entities.TranscriptImport.create({workspace_id:ws.id,import_id:'import-aaaaaaaaaaaa-1',revision:1,status:'merged',checksum:'a'.repeat(64),created_at:new Date().toISOString(),expires_at:new Date(Date.now()+86_400_000).toISOString(),
  proposal:{items:[]},turns:[...turns(1,[['visitor','Do you offer alterations?'],['agent','Yes, we do.'],['visitor','Do you sell shoes?'],['agent','I will check.']]),...turns(2,[['visitor','Can you do alterations?'],['agent','Yes.']])]});
 // An expired import is not read.
 await service.entities.TranscriptImport.create({workspace_id:ws.id,import_id:'import-bbbbbbbbbbbb-1',revision:1,status:'merged',checksum:'b'.repeat(64),created_at:'2026-01-01T00:00:00.000Z',expires_at:'2026-01-31T00:00:00.000Z',
  proposal:{items:[]},turns:turns(1,[['visitor','Do you have a car park?'],['agent','Yes.']])});
 const steps:any[]=[];let checkpoint:any={};
 const context={payload:{run:new Date().toISOString()},get checkpoint(){return checkpoint;},cancelled:()=>false,step:async(stage:string,{checkpoint:cp}:any={})=>{steps.push(stage);if(cp)checkpoint=JSON.parse(JSON.stringify(cp));}};
 const report:any=await analysis.runConversationAnalysis(service,ws,context,proposals.analysisSources(service,ws));
 assert.equal(report.imported_conversations,2);assert.ok(steps.includes('reading uploaded conversations'));
 const list=await proposals.listProposals(service,ws,{type:'quick_reply',status:'all'});
 const alterations=list.items.find((p:any)=>/alterations/i.test(p.canonical_intent));
 assert.ok(alterations,'a question from uploaded conversations becomes an instant reply suggestion');
 assert.equal(alterations.imported_count,2);assert.equal(alterations.status,'ready');assert.equal(alterations.unanswered_count,0,'uploaded replies never count as unanswered');
 const shoes=list.items.find((p:any)=>/shoes/i.test(p.canonical_intent));
 assert.ok(shoes,'a question asked once in the business’s own upload is still suggested');
 assert.equal(shoes.status,'needs_answer','knowledge does not answer it, so it is a knowledge suggestion');
 const gaps=await proposals.listProposals(service,ws,{type:'quick_reply',status:'needs_answer'});
 assert.ok(gaps.items.some((p:any)=>/shoes/i.test(p.canonical_intent)),'the Knowledge page lists it under Find suggestions');
 assert.ok(!list.items.some((p:any)=>/car park/i.test(p.canonical_intent)),'an expired upload is not read');
 // Live conversations still need two separate visitors before a properly answered question is suggested.
 // Changed 2026.12.16 (gaps, build 6.1): this check used an unanswered reply ("Let me check.", not grounded). The
 // required behaviour is now that a question nothing answered is a gap worth suggesting even when one visitor asked
 // it, so the two-visitor rule is checked with a grounded reply, and the unanswered one is checked to be suggested.
 const state=analysis.clusterBatch(analysis.newClusterState(),[{id:'x',created:'',outcome:false,messages:[{role:'visitor',content:'Do you open late on Thursdays?'},{role:'agent',content:'Yes, until 8pm on Thursdays.',grounded:true}]}]);
 assert.equal(analysis.buildProposals(state,{covered:{replies:[],phrases:[]},knowledge:[],run:'r'}).quick.length,0);
 const unanswered=analysis.clusterBatch(analysis.newClusterState(),[{id:'y',created:'',outcome:false,messages:[{role:'visitor',content:'Do you open late on Thursdays?'},{role:'agent',content:'Let me check.'}]}]);
 const gap=analysis.buildProposals(unanswered,{covered:{replies:[],phrases:[]},knowledge:[],run:'r'}).quick;
 assert.equal(gap.length,1);assert.equal(gap[0].gap_kind,'fallback');assert.equal(gap[0].recommended_fix,'knowledge');
});

// ---------- the visitor reply path ----------
test('a reply added by hand answers the next visitor at once on Live text and voice, before any model call',async(t)=>{
 Object.assign(process.env,{ENGAGE_PROVIDER_STUB:'on',PROVIDER_STUB_FIRST_MS:'0',PROVIDER_STUB_ANSWER_MS:'0'});
 t.after(()=>{for(const key of ['ENGAGE_PROVIDER_STUB','PROVIDER_STUB_FIRST_MS','PROVIDER_STUB_ANSWER_MS'])delete process.env[key];});
 const {fixture:chatFixture}=await import('./helpers/chat-fixture.ts');
 const {clearAnswerFirstCache,liveApprovedAnswers}=await import('../../server/shared/answer-first.ts');
 const {liveEngineEnabled}=await import('../../server/shared/live-switch.ts');
 assert.equal(liveEngineEnabled(),true,'typed turns go to the Live engine, here the provider stub');
 clearAnswerFirstCache();
 const QUESTION='Do you do alterations?',ANSWER='Yes. Alterations are done in our own workroom.';
 const ctx=await chatFixture({seed:{KnowledgeChunk:[{id:'chunk-k',workspace_id:'ws-synthetic',source_id:'source-1',content:KNOWLEDGE,position:0}]}});
 // The business adds the reply through the real handler, against the same data the chat reads.
 const memoryHandler=await instantHandlerOn(ctx.service,ctx.tables.Workspace[0]);
 const added=await memoryHandler({action:'add',question:QUESTION,answer:ANSWER,aliases:['Can you alter my dress?']});
 assert.equal(added.status,200);
 const ask=async(message:string,extra:any={})=>{const early:any[]=[];const response=await ctx.post(ctx.chat,{message,visitorId:'visitor-1',...extra},{onAnswerReady:(e:any)=>early.push(e)});return {data:await response.json(),early};};
 const text=await ask(QUESTION);
 assert.equal(text.data.responseClass,'instant');assert.equal(text.data.answer,ANSWER);assert.equal(ctx.prompts.length,0,'no model call');
 assert.equal(text.early[0]?.text,ANSWER,'released before the turn is recorded');
 assert.ok(ctx.tables.Message.find((m:any)=>m.role==='agent').turn_trace.timings.answer_ready_ms<1000);
 const voice=await ask('Can you alter my dress?',{inputMode:'voice'});
 assert.equal(voice.data.responseClass,'instant','another wording, spoken, is answered instantly too');assert.equal(voice.data.answer,ANSWER);
 // ChatGPT Live voice sessions are given the reply as an approved answer.
 const approved=await liveApprovedAnswers({knowledgeSourceRevision:async()=>'r',entities:{KnowledgeSource:{filter:async()=>[{id:'source-1',workspace_id:'ws-synthetic',approved:true,status:'ready',content:KNOWLEDGE}]},KnowledgeChunk:{filter:async()=>[]}}},ctx.tables.Workspace[0]);
 assert.deepEqual(approved,[{question:QUESTION,answer:ANSWER}]);
 // Any other question still takes the full Live path (the provider stub), so nothing else changed on the reply path.
 const other=await ask('What colours do your gowns come in?');
 assert.notEqual(other.data.responseClass,'instant');
});

async function instantHandlerOn(memory:any,workspace:any){
 const {default:handler}=await loadSource('server/functions/manageInstantReplies/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:memory})},
  '../../shared/pilot.ts':{requestUser:async()=>owner},
  '../../shared/access.ts':{authorizeWorkspace:async()=>({workspace:await memory.entities.Workspace.get(workspace.id)})},
  '../../shared/speech-prewarm.ts':{scheduleAnswerWarm:()=>{}},
 });
 return async(body:any)=>{const res=await handler(new Request('https://engage.example/api/functions/manageInstantReplies',{method:'POST',body:JSON.stringify({workspaceId:workspace.id,...body})}));return {status:res.status,data:await res.json()};};
}

test('quality guard: the visitor reply path never imports the import, spreadsheet or analysis code',()=>{
 for(const file of ['server/functions/chatWithAgent/entry.ts','server/shared/live-chat.ts','server/shared/answer-first.ts','server/runtime/live-voice.ts']){
  const source=readFileSync(file,'utf8');
  for(const module of ['instant-reply-import','xls-lite','xlsx-lite','workbook-scripts','conversation-analysis','journey-import'])
   assert.ok(!source.includes(module+'.ts'),file+' must not load '+module+' (imports and analysis run in background jobs only)');
 }
});

// First look (08/12): the Download CSV template link on Import replies serves public/templates/instant-replies-template.csv.
// It must be read by the real importer exactly as written: the header is recognised, every example row is a new reply
// with its "Also asked as" wordings, and no row needs knowledge the business has not approved (no prices or claims).
test('the instant replies CSV template parses with the real importer and every example row can be saved',()=>{
 const csv=readFileSync(new URL('../../public/templates/instant-replies-template.csv',import.meta.url),'utf8');
 assert.match(csv.split(/\r?\n/)[0],/^Question,Answer,Also asked as$/);
 const rows=readInstantReplyCsv(csv);
 assert.equal(rows.length,3);
 assert.deepEqual(rows.map(row=>row.line),[2,3,4]);
 for(const row of rows){
  assert.equal(replyProblem(row.question,row.answer),'',row.question);
  assert.ok(row.aliases.length>=1,row.question+' has other wordings');
 }
 assert.equal(rows[0].question,'Do I need to book an appointment?');
 assert.deepEqual(rows[0].aliases,['Can I just walk in?','Do you take walk-ins?']);
 const {rows:preview,counts}=previewImport(rows,{workspace:{instant_replies:[]},approvedText:''});
 assert.deepEqual(preview.map(row=>row.status),['new','new','new']);
 assert.equal(counts.to_save,3);
 const {replies,saved,held}=applyImport({instant_replies:[]},preview,{approvedText:'',actor:'owner@example.test',now:'2026-12-08T10:00:00.000Z'});
 assert.equal(saved,3);assert.deepEqual(held,[]);
 assert.ok(replies.every(reply=>reply.status==='edited'&&reply.source==='import'));
});
