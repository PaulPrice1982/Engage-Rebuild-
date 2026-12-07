// Spec v3.2 D2: uploaded conversations build step-by-step Conversation Web journeys. Synthetic conversations only; no
// customer spreadsheet is stored in the repository (workbooks are written in memory by the zip fixture).
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,readdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {xlsx} from './helpers/zip-fixture.ts';

const dir=mkdtempSync(join(tmpdir(),'engage-journeys-'));
Object.assign(process.env,{DB_ENGINE:'sqlite',SQLITE_PATH:join(dir,'engage.sqlite'),STORAGE_PATH:join(dir,'storage'),ENGAGE_JOB_LEASE_MS:'5000',ENGAGE_CAPABILITIES:'conversation_web_v1'});
const store=await import('../../server/runtime/store.ts');
const ti=await import('../../server/shared/transcript-import.ts');
const jb=await import('../../server/shared/journey-builder.ts');
const web=await import('../../server/shared/conversation-web.ts');
const {simulate}=await import('../../server/shared/conversation-web-authoring.ts');
const {workbookConversations}=await import('../../server/shared/workbook-scripts.ts');
const {readConversationFiles,runJourneyImport}=await import('../../server/shared/journey-import.ts');
const jobs=await import('../../server/shared/jobs.ts');
const {loadSource}=await import('./helpers/load-source.ts');
const access=await import('../../server/shared/access.ts');
const {routeRows,routeSteps}=await import('../../src/lib/conversationWebList.js');
const {flowLayout,describeConditions}=await import('../../src/lib/conversationFlow.js');
test.after(async()=>{await store.closeDatabase();rmSync(dir,{recursive:true,force:true});});

// One conversation as text. Each entry is [visitor, business reply].
const script=(pairs:[string,string][])=>pairs.flatMap(([visitor,reply])=>['Customer: '+visitor,...(reply?['Consultant: '+reply]:[])]).join('\n');
const FIVE:[string,string][]=[
 ['Hi, I would love some help finding a wedding dress.','Congratulations! When is your wedding date?'],
 ['It is on 12 June 2027.','Lovely. What would you like to spend on the dress?'],
 ['Around £1,200 if possible.','Thank you. What style are you looking for?'],
 ['Lace with long sleeves.','Beautiful. When would you like to come in?'],
 ['A Saturday morning please.','Perfect, the team will be in touch to arrange it.'],
];
const turnsOf=(texts:string[])=>ti.redactTurns(ti.parseConversations(texts,'txt').turns).turns;
const ordered=(journey:any)=>{const out=[journey.route.entry];for(let id=journey.route.entry;;){const next=journey.edges.filter((e:any)=>e.from===id&&!e.when).map((e:any)=>e.to)[0];if(!next||out.includes(next))return out;out.push(next);id=next;}};

test('a 5-turn sample yields 5 linked steps in conversation order',()=>{
 const [journey]=jb.buildJourneys(turnsOf([script(FIVE)]),{types:['Dress appointments']});
 assert.equal(journey.route.label,'Dress appointments');
 assert.equal(journey.nodes.length,5,'one step per visitor turn type');
 const path=ordered(journey);
 assert.equal(path.length,5,'arrows join every step to the next');
 assert.deepEqual(path.map((id:string)=>journey.nodes.find((n:any)=>n.id===id).journey.key),['opening','timeframe','budget','need','booking-time'],'steps are in the order the conversation happens');
 assert.deepEqual(journey.paths[0],path,'the conversation walks the journey in order');
 assert.equal(journey.edges.length,4);assert.ok(journey.edges.every((e:any)=>e.on==='visitor_input'));
 const first=journey.nodes[0];
 assert.ok(first.phrases.includes('Hi, I would love some help finding a wedding dress.'),'the step holds what visitors say');
 assert.deepEqual(first.follow_up_concepts,['purchase.timeframe'],'the step holds the detail the business asked for next');
 assert.equal(first.purpose,'Opens an enquiry about dress appointments.');
 const graph={routes:[journey.route],nodes:journey.nodes,edges:journey.edges};
 assert.deepEqual(web.validateGraph(graph).errors,[],'the journey is a valid Conversation Web');
 assert.deepEqual(routeSteps(graph,journey.route.entry),path,'the Conversation Web list counts the steps in the same order');
 // Laid out tidily: each step one column to the right of the one before, in one band, nothing loose.
 const layout=flowLayout(graph);
 const xs=path.map((id:string)=>layout.boxes.find((b:any)=>b.id===id).x);
 assert.ok(xs.every((x:number,i:number)=>i===0||x>xs[i-1]),'the Flow tab draws the steps left to right in order');
 assert.equal(layout.bands.length,1);assert.equal(layout.lines.length,4);
});

test('conversations of the same type merge into one journey and same-meaning steps merge',()=>{
 const reworded:[string,string][]=FIVE.map(([visitor,reply],i)=>[['Hello, I need a dress for my wedding.','It is 3 May 2028.','Up to £900.','Something simple in satin.','Any weekday afternoon.'][i],reply]);
 const journeys=jb.buildJourneys(turnsOf([script(FIVE),script(reworded),script(FIVE)]),{types:['Dresses','Dresses','Dresses']});
 assert.equal(journeys.length,1,'one journey per conversation type');
 const [journey]=journeys;
 assert.equal(journey.nodes.length,5,'turns of the same type merge into one step');
 assert.equal(journey.edges.length,4,'no duplicate arrows');
 const budget=journey.nodes.find((n:any)=>n.journey.key==='budget');
 assert.ok(budget.phrases.includes('Up to £900.')&&budget.phrases.includes('Around £1,200 if possible.'),'merged steps keep the examples of every conversation');
 assert.deepEqual(budget.journey,{type:'Dresses',key:'budget',conversations:3,of:3,variations:0});
 // A second upload of the same type merges into the journey already in the draft.
 const first=jb.mergeJourneys(null,journeys).graph;
 const again=jb.buildJourneys(turnsOf([script(reworded)]),{types:['dresses'],existing:first});
 const merged=jb.mergeJourneys(first,again);
 assert.equal(merged.graph.routes.length,1);assert.equal(merged.graph.nodes.length,5);assert.equal(merged.added[0].merged,true);
 // Different types are different journeys.
 const two=jb.buildJourneys(turnsOf([script(FIVE),script(FIVE)]),{types:['01 Timing','02 Budget']});
 assert.deepEqual(two.map((j:any)=>j.route.label),['Timing','Budget'],'a numbered group label is shown without its number');
});

test('a real branch is kept with its condition from what visitors said; the common way is the default',()=>{
 const price:[string,string][]=[FIVE[0],['How much do your dresses cost?','Prices vary by designer. When would you like to come in?'],FIVE[4]];
 const texts=[...Array(6).fill(script(FIVE)),...Array(4).fill(script(price))];
 const [journey]=jb.buildJourneys(turnsOf(texts),{types:Array(10).fill('Dresses')});
 const out=journey.edges.filter((e:any)=>e.from===journey.route.entry);
 assert.equal(out.length,2,'both ways after the opening are kept');
 const fallback=out.find((e:any)=>!e.when),branch=out.find((e:any)=>e.when);
 assert.equal(journey.nodes.find((n:any)=>n.id===fallback.to).journey.key,'timeframe');
 assert.deepEqual(branch.when,[{fact:'memory.visitor_asked',op:'eq',value:'pricing'}]);
 assert.ok(branch.priority>fallback.priority,'the branch is checked before the default way');
 assert.equal(describeConditions(branch.when),'If the visitor asks about prices','the condition reads in plain English on the Flow tab');
 const graph={routes:[journey.route],nodes:journey.nodes,edges:journey.edges};
 assert.deepEqual(web.validateGraph(graph).errors,[]);
 // At runtime (simulation uses the live rules) a price question takes the branch, anything else the default way.
 const pricing=simulate(graph,['Hi, I would love some help finding a wedding dress.','How much do your dresses cost?']).steps[1].node;
 assert.equal(pricing,branch.to,'a price question follows the price branch');
 const dated=simulate(graph,['Hi, I would love some help finding a wedding dress.','It is on 12 June 2027.']).steps[1].node;
 assert.equal(dated,fallback.to,'other replies follow the usual order');
});

test('rare variations (under 10%, configurable) become examples on the nearest step, not steps or branches',()=>{
 const sized:[string,string][]=[...FIVE.slice(0,2),['Around £1,200 if possible.','Thank you. What size are you usually?'],['I am a UK 14 by the way.','Thank you. What style are you looking for?'],...FIVE.slice(3)];
 const texts=[...Array(19).fill(script(FIVE)),script(sized)];
 const [journey]=jb.buildJourneys(turnsOf(texts),{types:Array(20).fill('Dresses')});
 assert.equal(journey.nodes.length,5,'a turn type seen in 1 of 20 conversations is not a step');
 assert.ok(!journey.nodes.some((n:any)=>n.journey.key==='size'));
 const budget=journey.nodes.find((n:any)=>n.journey.key==='budget');
 assert.ok(budget.phrases.includes('I am a UK 14 by the way.')&&budget.journey.variations===1,'its wording is kept as an example on the step before it');
 assert.equal(journey.edges.length,4,'no branch is made for it');
 const [loose]=jb.buildJourneys(turnsOf(texts),{types:Array(20).fill('Dresses'),rareShare:jb.rareShareFrom(1)});
 assert.equal(loose.nodes.length,6,'with a 1% threshold the variation becomes its own step');
 assert.equal(jb.rareShareFrom('abc'),0.1);assert.equal(jb.rareShareFrom(60),0.1);assert.equal(jb.rareShareFrom(25),0.25);
});

test('no fact is taken from conversations; steps that need a missing fact are marked',()=>{
 const priced:[string,string][]=[['Hi, how much is a dress?','Our dresses start from £999 and alterations are complimentary. When is the wedding?'],['Next June.','We open [OPENING HOURS]. When would you like to come in?'],['Saturday.','Lovely.']];
 const [journey]=jb.buildJourneys(turnsOf([script(priced)]),{types:['Prices']});
 assert.ok(journey.nodes.every((n:any)=>!n.variants&&!n.examples),'business wording never becomes a response or an example');
 const text=JSON.stringify(journey.nodes);
 assert.ok(!text.includes('999')&&!text.includes('complimentary'),'figures and promises from the conversations are not copied');
 assert.deepEqual(journey.nodes[0].needs_facts,['A price or figure that is not in your approved knowledge']);
 assert.deepEqual(journey.nodes[1].needs_facts,['A fact the business must supply: [OPENING HOURS]']);
 const [approved]=jb.buildJourneys(turnsOf([script(priced)]),{types:['Prices'],approvedText:'Dresses start from £999.'});
 assert.deepEqual(approved.nodes[0].needs_facts,['A promise to confirm ("complimentary")'],'a figure in approved knowledge is not marked; the promise still is');
});

test('conversation types come from a spreadsheet index sheet or a Type: line; personal details are removed',async()=>{
 const rows=(id:string,pairs:[string,string][])=>pairs.flatMap(([visitor,reply],i)=>[[id,String(i*2+1),'Bride',visitor],...(reply?[[id,String(i*2+2),'Bridal Consultant',reply]]:[])]);
 const book=xlsx([
  {name:'Scenario index',rows:[['ID','Scenario group','Scenario'],['BR001','01 Timing and readiness','A'],['BR002','01 Timing and readiness','B'],['BR003','02 Budget','C']]},
  {name:'Conversation scripts',rows:[['ID','Turn','Character','Dialogue / scene direction'],['BR001','0','Scene','A bride arrives.'],...rows('BR001',FIVE),...rows('BR002',FIVE),...rows('BR003',FIVE.slice(0,3))]},
 ]);
 const read=workbookConversations(book);
 assert.deepEqual(read.types,['01 Timing and readiness','01 Timing and readiness','02 Budget']);
 assert.deepEqual(read.kinds,['script','script','script']);
 const text=await readConversationFiles([{name:'scripts.txt',format:'txt',bytes:Buffer.from('Type: Booking enquiry\n'+script(FIVE)+'\n---\n'+script(FIVE))}]);
 assert.ok(!('error' in text));
 if(!('error' in text)){assert.deepEqual(text.types,['Booking enquiry','']);assert.ok(!text.texts[0].includes('Type:'),'the type line is not read as a speaker');}
 const journeys=jb.buildJourneys(turnsOf([script([['Hi, my name is Jo Bloggs and my email is jo@example.invalid','Thanks. When is the wedding?'],['Next June','Lovely.']])]));
 assert.equal(journeys[0].route.label,'Enquiries about what is offered','without a type, conversations are grouped by what the visitor first asks');
 assert.ok(!JSON.stringify(journeys).includes('jo@example.invalid')&&!JSON.stringify(journeys).includes('Jo Bloggs'));
});

test('a journey that does not fit the Conversation Web limits is left out and reported',()=>{
 const full={routes:Array.from({length:40},(_v,i)=>({id:'r'+i,label:'R'+i,entry:'n'+i})),nodes:Array.from({length:40},(_v,i)=>({id:'n'+i,purpose:'P'})),edges:[]};
 const result=jb.mergeJourneys(full,jb.buildJourneys(turnsOf([script(FIVE)]),{types:['New']}));
 assert.equal(result.added.length,0);assert.match(result.skipped[0].reason,/full/);
 assert.equal(result.graph.routes.length,40,'the draft is unchanged');
});

// End to end on the local database: the upload answers at once with a queued job; the worker builds the journeys into
// the draft only; the list shows them as Not published; the published version and the files are not kept.
test('the upload is a background job that adds draft journeys shown as Not published',async()=>{
 const service={entities:store.entities('test')};
 const ws=await service.entities.Workspace.create({name:'Shop',business_name:'Shop',owner_email:'owner@example.invalid',status:'active',embed_key:'kj',capabilities:['conversation_web_v1']});
 await service.entities.BDConfigVersion.create({workspace_id:ws.id,version:1,status:'published',conversation_web:{routes:[],nodes:[],edges:[]}});
 let user:any={email:'owner@example.invalid',role:'user'};
 const client={asServiceRole:service,auth:{me:async()=>user}};
 const {default:handler}=await loadSource('server/functions/importConversationTranscript/entry.ts',{'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':access});
 const call=async(body:any)=>{const response=await handler(new Request('https://api.example.invalid/api/functions/importConversationTranscript',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:ws.id,...body})}));return {status:response.status,data:await response.json()};};
 const texts=[...Array(3).fill(script(FIVE))].map(t=>'Type: Dress appointments\n'+t).join('\n---\n');
 assert.equal((await call({action:'buildJourneys',files:[{fileName:'notes.pdf',contentBase64:'eA=='}]})).status,400,'unsupported files are refused at once');
 const started=performance.now();
 const queued=await call({action:'buildJourneys',files:[{fileName:'scripts.txt',contentBase64:Buffer.from(texts).toString('base64')}],rarePercent:20});
 assert.ok(performance.now()-started<2000,'the upload is answered at once');
 assert.equal(queued.status,202);assert.equal(queued.data.job.status,'queued');assert.equal(queued.data.job.type,'journey_import');
 let draft=(await service.entities.BDConfigVersion.filter({workspace_id:ws.id,status:'draft'}))[0];
 assert.ok(!draft?.conversation_web?.routes?.length,'nothing is built in the request');
 const claimed=await jobs.claimNextJob({owner:'w1',types:['journey_import']});
 assert.equal(claimed.payload.rare_percent,20,'the rare variation threshold travels with the job');
 const finished=await jobs.runCheckpointedJob(claimed,{service,owner:'w1',work:(workspace:any,context:any)=>runJourneyImport(service,workspace,claimed,context)});
 assert.equal(finished.status,'completed',finished.error);
 assert.equal(finished.result.journeys[0].label,'Dress appointments');assert.equal(finished.result.journeys[0].steps,5);
 draft=(await service.entities.BDConfigVersion.filter({workspace_id:ws.id,status:'draft'}))[0];
 const live=(await service.entities.BDConfigVersion.filter({workspace_id:ws.id,status:'published'}))[0];
 assert.deepEqual(live.conversation_web,{routes:[],nodes:[],edges:[]},'nothing goes live');
 assert.equal(draft.conversation_web_revision,1);assert.equal(draft.conversation_web_approval,null,'an earlier approval no longer counts');
 const rows=routeRows(draft.conversation_web,live.conversation_web);
 assert.deepEqual(rows.map((r:any)=>[r.label,r.status,r.steps]),[['Dress appointments','Not published',5]],'the Conversation Web list shows the journey as Not published');
 assert.deepEqual(web.validateGraph(draft.conversation_web).errors,[]);
 const imports=await service.entities.TranscriptImport.filter({workspace_id:ws.id});
 assert.equal(imports.length,1);assert.equal(imports[0].status,'merged');assert.ok(imports[0].proposal.items.some((i:any)=>i.kind==='add_journey'));
 assert.ok(!existsSync(join(dir,'storage','jobs',claimed.payload.dir)),'the uploaded files are deleted once the journeys are built');
 // Detent staff uploading for a customer is recorded in the staff audit log; the job still runs in the background.
 user={email:'staff@detent.invalid',role:'admin'};
 const staff=await call({action:'buildJourneys',files:[{fileName:'more.txt',contentBase64:Buffer.from(texts+'\n').toString('base64')}]});
 assert.equal(staff.status,202);
 const audit=await service.entities.StaffAuditEvent.filter({workspace_id:ws.id});
 assert.equal(audit.length,1);assert.equal(audit[0].action,'conversation_journeys_upload');assert.equal(audit[0].actor,'staff@detent.invalid');
 assert.ok(!audit[0].detail.includes('Customer:'),'no conversation text is written to the audit log');
 assert.ok(readdirSync(join(dir,'storage','jobs')).length>=1);
});

test('a plain reply means something only in context, so it is a step after the step before it',()=>{
 const yes:[string,string][]=[FIVE[0],FIVE[1],['Around £1,200 if possible.','Would you like us to show you only dresses within that?'],['Yes please, that would help.','Lovely. What style are you looking for?'],FIVE[3]];
 const [journey]=jb.buildJourneys(turnsOf([script(yes)]),{types:['Dresses']});
 const reply=journey.nodes.find((n:any)=>n.journey.key==='reply-budget');
 assert.ok(reply,'the reply is its own step');
 assert.match(reply.purpose,/^Answers a follow-up question after saying what they want to spend/);
 assert.deepEqual(ordered(journey).map((id:string)=>journey.nodes.find((n:any)=>n.id===id).journey.key),['opening','timeframe','budget','reply-budget','need']);
});
