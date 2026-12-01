import {pathToFileURL,fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {webcrypto} from 'node:crypto';
globalThis.crypto ||= webcrypto;
globalThis.Deno={env:{get:()=>undefined}};
const modules=new Map(); let serial=0,checks=0;
const stores=Object.fromEntries(['Workspace','Conversation','Message','BDConfigVersion','BDQuestion','LeadAnswer','LeadActivity','LeadRequest','CalendarConnection','Booking','KnowledgeSource'].map(name=>[name,[]]));
let user={email:'admin@a.test',role:'user'};
const matches=(row,query={})=>Object.entries(query).every(([key,value])=>{
  if(key==='$or')return value.some(item=>matches(row,item));
  if(value&&typeof value==='object'){
    if('$in'in value)return value.$in.includes(row[key]);
    if('$ne'in value)return row[key]!==value.$ne;
    return false;
  }return row[key]===value;
});
const entities=Object.fromEntries(Object.entries(stores).map(([name,rows])=>[name,{
  get:async id=>{const row=rows.find(item=>item.id===id);if(!row)throw Error('not found');return {...row};},
  filter:async(query,sort,limit)=>{let result=rows.filter(row=>matches(row,query));if(typeof sort==='string'){const key=sort.replace(/^-/,'');result.sort((a,b)=>(a[key]>b[key]?1:a[key]<b[key]?-1:0)*(sort.startsWith('-')?-1:1));}return result.slice(0,typeof limit==='number'?limit:1000).map(row=>({...row}));},
  create:async values=>{const row={...values,id:name+(++serial),created_date:new Date().toISOString()};rows.push(row);return {...row};},
  update:async(id,values)=>{const row=rows.find(item=>item.id===id);if(!row)throw Error('missing');Object.assign(row,values);return {...row};},
  deleteMany:async query=>{for(let index=rows.length-1;index>=0;index--)if(matches(rows[index],query))rows.splice(index,1);},
  bulkCreate:async values=>Promise.all(values.map(value=>entities[name].create(value))),
  updateMany:async(query,patch)=>{for(const row of rows)if(matches(row,query))Object.assign(row,patch.$set||patch);},
}]));
const service={entities};
globalThis.__bdClient={asServiceRole:service,auth:{me:async()=>user}};
globalThis.__bdProposal={intent:'booking_request',answers:[{key:'need',value:'Hybrid vessel',confidence:1},{key:'intended_use',value:'Coastal trips',confidence:1},{key:'buying_stage',value:'ready',confidence:1},{key:'timeframe',value:'soon',confidence:1}]};
async function load(file) {
 file=path.resolve(file);if(modules.has(file))return modules.get(file);
 let source=fs.readFileSync(file,'utf8');
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if((match[2].startsWith('npm:')||match[2].endsWith('/runtime/client.ts')))source=source.replace(match[0],'const createClientFromRequest=()=>globalThis.__bdClient;');
  else if(match[2].startsWith('node:'))continue;
  else if(match[2].endsWith('/pilot.ts'))source=source.replace(match[0],'const requestUser=async()=>globalThis.__bdClient.auth.me();');
  else if(match[2].endsWith('/runtime/store.ts'))source=source.replace(match[0],'const atomic=async(_key,fn)=>fn();');
  else if(match[2].endsWith('/ai.ts'))source=source.replace(match[0],'const generateEvidence=async()=>globalThis.__bdProposal;');
  else {
   const key='__bdModule'+serial++;globalThis[key]=await load(path.resolve(path.dirname(file),match[2]));
   source=source.replace(match[0],'const '+match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2')+'=globalThis['+JSON.stringify(key)+'];');
  }
 }
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 const mod=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));modules.set(file,mod);return mod;
}
async function call(fn,body) {const res=await fn(new Request('https://test.invalid',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}));return {status:res.status,data:await res.json()};}
const check=(value,label)=>{assert.ok(value,label);checks++;console.log('PASS '+label);};
const bd=await load('server/shared/bd.ts');
const setup=(await load('server/functions/manageBdSetup/entry.ts')).default;
const leads=(await load('server/functions/manageLeadRequest/entry.ts')).default;
const resume=(await load('server/functions/resumeConversation/entry.ts')).default;
const guards=await load('server/shared/guardrails.ts');
const a=await entities.Workspace.create({id:'ignored',owner_email:user.email,status:'active',customer_state:'active',embed_key:'public-key-a',allowed_origins:['https://a.test']});
const b=await entities.Workspace.create({owner_email:'admin@b.test',status:'active',customer_state:'active',embed_key:'public-key-b',allowed_origins:['https://b.test']});
await entities.BDConfigVersion.create({workspace_id:a.id,status:'draft',version:0,goal:'qualify_and_book'});
await entities.BDQuestion.bulkCreate(bd.defaultBank().map(q=>bd.rowFor(a,q,0,'draft',user.email)));
let result=await call(setup,{action:'get',workspaceId:a.id});
check(result.status===200 && result.data.draft.questions.length===14,'Draft bank loads without publication');
const questions=result.data.draft.questions;
const rowCount=()=>Object.values(stores).reduce((total,rows)=>total+rows.length,0);
let count=rowCount();
result=await call(setup,{action:'simulate',workspaceId:a.id,questions,meta:result.data.draft.meta,message:'I am ready to buy a hybrid vessel for coastal trips within three months. Can someone call me?'});
check(result.status===200 && result.data.requesting && !result.data.question,'Draft simulation sends explicit human requests straight to callback details');
check(rowCount()===count,'Draft simulation writes no entities');
questions[0].supporting_answer='Demonstrations are available on weekdays.';
result=await call(setup,{action:'saveDraft',workspaceId:a.id,questions,meta:result.data?.draft?.meta});
check(result.status===200,'Supporting answers are saved in the draft bank');
result=await call(setup,{action:'publish',workspaceId:a.id});
check(result.status===200 && result.data.version===1,'First publish produces a version');
check(result.data.published.questions[0].supporting_answer==='Demonstrations are available on weekdays.','Supporting answers remain in the published version');
check(result.data.published?.meta?.version===1,'Publish response retains the published configuration for the open editor');
const first=await bd.activeConfig(service,a.id,1);
const edited=questions.map(q=>q.key==='need'?{...q,wording:'What would you like to achieve?'}:q);
await call(setup,{action:'saveDraft',workspaceId:a.id,questions:edited,meta:{tone:'formal'}});
check((await bd.activeConfig(service,a.id,1)).questions[0].wording===first.questions[0].wording,'Draft edit cannot change live questions');
result=await call(setup,{action:'publish',workspaceId:a.id});
check(result.data.version===2,'Second publish produces the next version');
check(result.data.published?.meta?.version===2,'Repeated publish response keeps a renderable published configuration');
check((await bd.activeConfig(service,a.id,1)).questions[0].wording===first.questions[0].wording,'Existing session resolves its retired version');
result=await call(setup,{action:'rollback',workspaceId:a.id,version:1});
check(result.status===200 && result.data.version===3 && (await bd.activeConfig(service,a.id)).questions[0].wording===first.questions[0].wording,'Rollback restores original wording as a new version');
count=rowCount();
result=await call(setup,{action:'saveDraft',workspaceId:b.id,questions});
check(result.status===403 && rowCount()===count,'Another tenant cannot edit this customer');
user=null;
result=await call(setup,{action:'get',workspaceId:a.id});
check(result.status===401,'Anonymous user cannot read BD setup');
const approvedService=await entities.KnowledgeSource.create({workspace_id:a.id,status:'ready',approved:true});
const scopeGrant={approved_handoff_source_id:approvedService.id,approved_handoff_scope_key:'synthetic-passage',bd_handoff:'accepted'};
const session=await entities.Conversation.create({...scopeGrant,workspace_id:a.id,bd_version:1,session_digest:await guards.digestToken('session-a'),expires_at:new Date(Date.now()+3600000).toISOString()});
const session2=await entities.Conversation.create({...scopeGrant,workspace_id:a.id,bd_version:1,session_digest:await guards.digestToken('session-b'),expires_at:new Date(Date.now()+3600000).toISOString()});
await entities.LeadAnswer.create({workspace_id:a.id,conversation_id:session.id,question_key:'budget_range',value:'inferred private value',source:'inferred',confirmed:false,superseded:false});
const submitted={action:'submit',key:'public-key-a',hostOrigin:'https://a.test',conversationId:session.id,sessionToken:'session-a',source:'bd',confirmed:true,consent:true,name:'Visitor A',email:'same@example.test',phone:'+44 7700 900123',timezone:'Europe/London',details:'Callback please'};
result=await call(leads,{...submitted,confirmed:false});
check(result.status===400 && stores.LeadRequest.length===0,'Callback details must be reviewed before submission');
result=await call(leads,submitted);
check(result.status===200 && stores.LeadRequest.length===1,'Confirmed callback request persists');
const leadId=result.data.id;
check(!stores.LeadAnswer.find(row=>row.question_key==='budget_range').confirmed,'Form submission leaves inferred answers unconfirmed');
check(stores.LeadAnswer.some(row=>row.question_key==='phone' && row.evidence_message_ids.length===1),'Contact fields reference reviewed form evidence');
result=await call(leads,{...submitted,conversationId:session2.id,sessionToken:'session-b',name:'Visitor B'});
check(result.status===200 && result.data.id!==leadId && stores.LeadRequest.length===2,'Same unverified email cannot merge different visitor sessions');
result=await call(leads,{...submitted,name:'Visitor A corrected'});
check(result.data.id===leadId && stores.LeadRequest.length===2,'Retry in the same authenticated session updates its own request');
result=await call(resume,{key:'public-key-a',hostOrigin:'https://a.test',conversationId:session.id,sessionToken:'session-a'});
check(result.status===200 && result.data.bd.requestSaved && result.data.confirmation.includes('request'),'Refresh restores saved callback state from records');
result=await call(resume,{key:'public-key-a',hostOrigin:'https://a.test',conversationId:session.id,sessionToken:'wrong-token'});
check(result.status===403,'A different visitor token cannot resume the transcript');
result=await call(resume,{key:'public-key-b',hostOrigin:'https://b.test',conversationId:session.id,sessionToken:'session-a'});
check(result.status===403,'Another tenant key cannot resume the transcript');
user={email:a.owner_email,role:'user'};
result=await call(leads,{action:'update',workspaceId:a.id,leadId,callbackState:'confirmed'});
check(result.status===400,'Staff cannot mark a providerless request as booked');
check(bd.journeyFlags({bd_booking_requested:true},{handoff_interest:'yes'},'handoff_no').bookingRequested===false,'Visitor refusal cancels prior booking intent');
check(bd.applicableQuestions({behaviour:{goal:'answer_only'},questions},{}).length===0,'Answer-only mode asks no qualification questions');
check(bd.normaliseAnswer({answer_type:'timezone'},'Invented/Zone')===null,'Invented time zones are rejected');
check(bd.normaliseAnswer({answer_type:'number'},'unknown')===null,'Unknown number is not converted to zero');
check(bd.normaliseAnswer({answer_type:'multi_choice',choices:['a|First','b|Second']},'First, Second')==='a, b','Multiple choices normalize to permitted stable values');
check((await bd.activeConfig(service,a.id,-1))===null,'Sessions started before publication remain answer-only');
result=await call(setup,{action:'saveDraft',workspaceId:a.id,meta:{tone:'concise'}});
check(result.status===200 && result.data.draft.questions.length===14,'Metadata-only edits preserve the draft bank');
result=await call(setup,{action:'saveDraft',workspaceId:a.id,questions:[],meta:{goal:'qualify_and_book'}});
check(result.status===200 && result.data.draft.questions.length===0,'An intentionally empty draft is not silently reseeded');
result=await call(setup,{action:'publish',workspaceId:a.id});
check(result.status===400,'Empty qualification bank cannot be published');
const contradictory=questions.map(q=>q.key==='handoff_notes'?{...q,ask_when:['need:answered','need:unknown']}:q);
check(bd.validateBank(contradictory).errors.some(error=>error.includes('contradictory')),'Contradictory conditions block publication');
const leadHelpers=await load('server/shared/lead-workspace.ts');
const query=leadHelpers.leadFilters({ownerHost:' ADMIN@A.TEST ',service:'Specialist callback',dateFrom:'2026-10-25',dateTo:'2026-10-26'},[],[]);
check(query.owner_host==='admin@a.test'&&query.service_label==='Specialist callback','Owner and service filters normalize exact values');
check(query.created_date.$gte==='2026-10-25T00:00:00.000Z'&&query.created_date.$lt==='2026-10-27T00:00:00.000Z','Date filters include the entire final UTC date');
assert.throws(()=>leadHelpers.leadFilters({dateFrom:'2026-02-30'},[],[]));checks++;console.log('PASS Invalid calendar dates rejected');
assert.throws(()=>leadHelpers.leadFilters({dateFrom:'2026-10-27',dateTo:'2026-10-26'},[],[]));checks++;console.log('PASS Reversed date range rejected');
const requirements={questions:[{key:'phone',label:'Callback number',enabled:true,collect_in_form:true,required_mode:'required_booking',answer_type:'phone'}]};
check(!!leadHelpers.callbackFieldErrors(requirements,{name:'A',email:'a@example.test'}, {},bd.normaliseAnswer).phone,'Published phone requirement is enforced on the server');
check(!leadHelpers.callbackFieldErrors({questions:[]},{name:'A',email:'a@example.test'}, {},bd.normaliseAnswer).phone,'Unconfigured optional phone remains optional');
result=await call(leads,{action:'update',workspaceId:a.id,leadId,ownerHost:'outsider@example.test'});
check(result.status===400,'Unapproved callback owner rejected');
result=await call(leads,{action:'update',workspaceId:a.id,leadId,ownerHost:a.owner_email,ownerHostName:'Approved admin',stage:'follow_up',nextAction:'Staff follow-up'});
check(result.status===200,'Approved customer member can own a callback');
result=await call(leads,submitted);
check(result.status===200&&stores.LeadRequest.find(row=>row.id===leadId).stage==='follow_up','Visitor retry preserves the staff-managed lead stage');
result=await call(leads,{action:'detail',workspaceId:a.id,leadId});
check(result.status===200&&result.data.answers.some(answer=>answer.evidence?.some(item=>item.id&&item.content)),'Lead detail returns authorized evidence message links');
const originalConfig=await bd.activeConfig(service,a.id,1);
await bd.recordAnswers(service,{workspace:a,config:originalConfig,conversationId:session.id,messageId:'explicit-message',entries:[{key:'need',raw:'Explicit need',source:'visitor',confirmed:true}]});
await bd.recordAnswers(service,{workspace:a,config:originalConfig,conversationId:session.id,messageId:'ambiguous-message',entries:[{key:'need',raw:'Uncertain alternative',source:'inferred',confirmed:false}]});
check((await bd.knownAnswers(service,a.id,session.id)).map.need==='Explicit need','Unconfirmed inference cannot supersede an explicit answer');
result=await call(leads,{action:'list',workspaceId:a.id,dateFrom:'invalid'});
check(result.status===400,'Lead-list handler returns validation errors for invalid filters');
const oldUser=user;user={email:b.owner_email,role:'user'};
const defaults=await call(setup,{action:'get',workspaceId:b.id});check(defaults.data.draft.questions.length===332,'New tenant receives all 332 candidate questions');check(defaults.data.draft.questions.filter(q=>q.enabled).length===272,'Only general questions are enabled for a general business');check(!('question_bank_instructions' in defaults.data.draft.meta),'Legacy scope instructions are absent from enquiry settings');
const defaultPublished=await call(setup,{action:'publish',workspaceId:b.id});check(defaultPublished.status===200&&defaultPublished.data.published.questions.length===332,'Publication retains the complete collection beyond the old 200-row limit');user=oldUser;
const currentSettings=await call(setup,{action:'getSettings',workspaceId:a.id});
const updatedInstructions='Ask which part of their move they would like help with.';
const originalBehaviour=structuredClone(stores.Workspace.find(row=>row.id===a.id).assistant_behaviour);
result=await call(setup,{action:'saveSettings',workspaceId:a.id,version:currentSettings.data.version,meta:{bd_instructions:updatedInstructions,goal:'answer_only',service_label:'Moving enquiry'}});
check(result.status===200&&result.data.version>currentSettings.data.version&&result.data.meta.service_label==='Moving enquiry'&&!('bd_instructions' in result.data.meta)&&!(await bd.activeConfig(service,a.id)).meta.bd_instructions,'Saving handover settings ignores retired BDE text');
check(JSON.stringify(stores.Workspace.find(row=>row.id===a.id).assistant_behaviour)===JSON.stringify(originalBehaviour)&&result.data.meta.goal===undefined,'Enquiry settings cannot edit the assistant goal');
check((await call(setup,{action:'saveSettings',workspaceId:a.id,version:currentSettings.data.version,meta:{service_label:'Stale change'}})).status===409,'Stale enquiry editors cannot overwrite a newer save');
console.log(checks+' isolated workflow checks passed; no external services or production records used.');
