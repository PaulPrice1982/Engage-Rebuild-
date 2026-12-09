// Command Centre > Conversations, 09/12/2026 (product owner: "Conversations has no search or delete, and shows at most
// 50"). This gate holds search, paging and delete through the real functions (getWorkspaceData, manageConversations)
// on the in-memory store, with the same fixture pattern as screen-actions.test.ts.
//
// The in-memory store has no $regex. The real store turns { content: { $regex } } into a case-insensitive LIKE on the
// literal text (server/runtime/sql-filter.ts); withSearch below does the same for this test, and records every such
// query so the test can check each one is limited to one workspace.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadSource} from './helpers/load-source.ts';
import {memoryService} from './helpers/memory-service.ts';
import {fixture as chatFixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';
import {PAGE_SIZE,SEARCH_LIMITS,EVIDENCE_LIMIT,anonymisedConversation,deleteConversation} from '../../server/shared/conversation-manage.ts';
import {classifyUsage,computeDays,totalDays} from '../../server/shared/billing.ts';

const DAY=86400000;
const ago=(days:number,ms=0)=>new Date(Date.now()-days*DAY-ms).toISOString();

function withSearch(service:any,regexQueries:any[]){
 return {entities:new Proxy({},{get(_target,name:string){
  const entity=service.entities[name];
  return {...entity,
   // The staff audit chain reads its head with list(); the in-memory entity has filter only.
   list:async(sort='-created_date',limit=20)=>entity.filter({},sort,limit),
   filter:async(query:any,sort?:any,limit=100,skip=0)=>{
    const found=Object.entries(query||{}).find(([,value]:any)=>value&&typeof value==='object'&&!Array.isArray(value)&&'$regex' in value);
    if(!found)return entity.filter(query,sort,limit,skip);
    regexQueries.push({entity:name,query});
    const [key,{$regex}]=found as any,literal=String($regex).replace(/\\(.)/g,'$1').toLowerCase(),rest={...query};delete rest[key];
    return (await entity.filter(rest,sort,1_000_000,0)).filter((row:any)=>String(row[key]??'').toLowerCase().includes(literal)).slice(skip,skip+limit);
   }};
 }})};
}

function seed(){
 return {
  Workspace:[
   {id:'A',owner_email:'owner@example.com',admin_emails:['admin@example.com'],member_emails:['member@example.com'],status:'active',conversation_retention_days:7},
   {id:'B',owner_email:'other@example.com',status:'active'},
  ],
  Conversation:[
   {id:'c-a1',workspace_id:'A',preview:'Do you have the Aurora gown?',visitor_id:'browser-1',page_url:'https://shop.example/gowns',lead_id:'lead-a1',created_date:ago(1,5000),updated_date:ago(1),memory_digest:'digest-1'},
   {id:'c-a2',workspace_id:'A',preview:'Opening hours',visitor_id:'browser-2',created_date:ago(2,5000),updated_date:ago(2)},
   {id:'c-old',workspace_id:'A',preview:'Aurora again',created_date:ago(10,5000),updated_date:ago(10)},
   {id:'c-anon',workspace_id:'A',anonymised:true,message_count:3,created_date:ago(1),updated_date:ago(1)},
   {id:'c-b1',workspace_id:'B',preview:'Hello',created_date:ago(1),updated_date:ago(1)},
  ],
  Message:[
   {id:'m1',workspace_id:'A',conversation_id:'c-a1',role:'visitor',content:'Do you have the Aurora gown in ivory?',created_date:ago(1,4000)},
   {id:'m2',workspace_id:'A',conversation_id:'c-a1',role:'agent',content:'Yes, the Aurora gown comes in ivory.',grounded:true,created_date:ago(1,3000)},
   {id:'m3',workspace_id:'A',conversation_id:'c-a2',role:'visitor',content:'When are you OPEN on Sunday?',created_date:ago(2,4000)},
   {id:'m-old',workspace_id:'A',conversation_id:'c-old',role:'visitor',content:'Aurora please',created_date:ago(10,4000)},
   {id:'m-b1',workspace_id:'B',conversation_id:'c-b1',role:'visitor',content:'Is the Aurora gown in stock? I am Emily Carter.',created_date:ago(1,4000)},
  ],
  LeadRequest:[
   {id:'lead-a1',workspace_id:'A',conversation_id:'c-a1',name:'Emily Carter',email:'emily@example.com',phone:'07700 900123',details:'Aurora gown fitting',stage:'new',updated_date:ago(1)},
   {id:'lead-b1',workspace_id:'B',conversation_id:'c-b1',name:'Grace Lee',email:'grace@example.com',updated_date:ago(1)},
  ],
  LeadAnswer:[{id:'answer-a1',workspace_id:'A',lead_id:'lead-a1',conversation_id:'c-a1',value:'Ivory'}],
  Booking:[
   {id:'booking-a1',workspace_id:'A',lead_id:'lead-a1',conversation_id:'c-a1',visitor_name:'Emily Carter',state:'confirmed',updated_date:ago(1)},
   {id:'booking-a2',workspace_id:'A',conversation_id:'c-a2',visitor_name:'Priya Shah',visitor_phone:'+44 7700 900456',updated_date:ago(2)},
  ],
  CallbackRequest:[{id:'cb-a1',workspace_id:'A',conversation_id:'c-a1',contact_id:'contact-a1',status:'pending'}],
  Contact:[{id:'contact-a1',workspace_id:'A',name:'Emily Carter',email:'emily@example.com'}],
  ConversationArchive:[{id:'arch-a1',workspace_id:'A',conversation_id:'c-a1',ciphertext:'x.y.z',expires_at:ago(-80)}],
  DetentActionRun:[{id:'run-a1',workspace_id:'A',conversation_id:'c-a1',say:'Your fitting is booked.'}],
  AgentUsage:[{id:'usage-a1',workspace_id:'A',conversation_id:'c-a1',operation:'chat',total_tokens:10}],
  ConversationAuditEvent:[{id:'audit-a1',workspace_id:'A',conversation_id:'c-a1',kind:'consent',action:'lead_saved'}],
  LearningInsight:[{id:'insight-a1',workspace_id:'A',title:'Ivory stock',evidence:['Do you have the Aurora gown in ivory?','Do you do alterations?'],created_date:ago(1)}],
 };
}

async function fixture({user={role:'user',email:'owner@example.com'} as any,tables=seed() as any,wrap=(service:any)=>service}={}){
 const f=memoryService(tables),regexQueries:any[]=[],service=wrap(withSearch(f.service,regexQueries));
 const load=async(name:string)=>{
  const file='server/functions/'+name+'/entry.ts',deps:any={};
  for(const match of fs.readFileSync(file,'utf8').matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"]/g)){
   const ref=match[2];
   if(ref.endsWith('/runtime/client.ts'))deps[ref]={createClientFromRequest:()=>({asServiceRole:service})};
   else if(ref.endsWith('/shared/pilot.ts'))deps[ref]={requestUser:async()=>state.user};
   else deps[ref]=await import(pathToFileURL(path.resolve(path.dirname(file),ref)).href);
  }
  return (await loadSource(file,deps)).default;
 };
 const state={user};
 const handlers={data:await load('getWorkspaceData'),manage:await load('manageConversations')};
 const send=async(handler:any,body:any)=>{const response=await handler(new Request('https://engage-dev.mialab.co.uk/api/test',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:response.status,data:await response.json()};};
 return {...f,regexQueries,state,load,send,
  list:(body:any={})=>send(handlers.data,{action:'conversations',...body}),
  messages:(conversationId:string,body:any={})=>send(handlers.data,{action:'messages',conversationId,...body}),
  remove:(conversationId:string,body:any={})=>send(handlers.manage,{action:'delete',conversationId,confirm:true,...body})};
}
const ids=(items:any[])=>items.map((row:any)=>row.id);

test('Search finds a conversation by message text, case-insensitively, and says where it matched',async()=>{
 const f=await fixture();
 const gown=await f.list({query:'aurora GOWN'});
 assert.equal(gown.status,200,JSON.stringify(gown.data));
 assert.deepEqual(ids(gown.data.items),['c-a1']);
 assert.ok(gown.data.items[0].matched.includes('Message text'));
 const sunday=await f.list({query:'open on sunday'});
 assert.deepEqual(ids(sunday.data.items),['c-a2'],'upper case in the message still matches');
 const topic=await f.list({query:'opening'});
 assert.deepEqual(ids(topic.data.items),['c-a2']);
 assert.ok(topic.data.items[0].matched.includes('Topics or first message'));
 const none=await f.list({query:'wedding cake'});
 assert.equal(none.status,200);assert.deepEqual(none.data.items,[]);assert.equal(none.data.total,0);
 assert.equal((await f.list({query:'a'})).status,400,'a one-character search is refused');
 assert.match((await f.list({query:'a'})).data.error,/at least 2 characters/);
});

test('Search finds a conversation by the visitor’s name, email address or phone number where they are stored',async()=>{
 const f=await fixture();
 for(const query of ['emily carter','EMILY@example.com','07700900123','07700 900 123']){
  const result=await f.list({query});
  assert.deepEqual(ids(result.data.items),['c-a1'],query);
  assert.ok(result.data.items[0].matched.includes('Visitor details'),query);
 }
 // A booking's phone typed with +44 still matches the national form.
 assert.deepEqual(ids((await f.list({query:'07700 900456'})).data.items),['c-a2']);
 assert.deepEqual(ids((await f.list({query:'priya'})).data.items),['c-a2']);
});

test('Search never returns or reads another workspace’s conversations',async()=>{
 const f=await fixture();
 // Grace Lee is a lead in workspace B only; "Emily Carter" appears in a B message but must not bring back B's chat.
 assert.deepEqual(ids((await f.list({query:'grace'})).data.items),[]);
 const emily=await f.list({query:'Emily Carter'});
 assert.ok(!ids(emily.data.items).includes('c-b1'));
 const aurora=await f.list({query:'aurora'});
 assert.ok(!ids(aurora.data.items).includes('c-b1'));
 assert.ok(f.regexQueries.length>0);
 for(const call of f.regexQueries)assert.equal(call.query.workspace_id,'A','every text search is limited to the signed-in workspace');
 // The owner of B sees B's conversation and nothing from A.
 f.state.user={role:'user',email:'other@example.com'};
 const fromB=await f.list({query:'aurora',workspaceId:'B'});
 assert.deepEqual(ids(fromB.data.items),['c-b1']);
 // And A's owner cannot search B by naming it.
 f.state.user={role:'user',email:'owner@example.com'};
 assert.equal((await f.list({query:'aurora',workspaceId:'B'})).status,403);
});

test('Search and the list respect the history window and leave anonymised conversations out',async()=>{
 const f=await fixture();
 const aurora=await f.list({query:'aurora'});
 assert.ok(!ids(aurora.data.items).includes('c-old'),'a conversation older than the 7-day window is not found');
 const all=await f.list();
 assert.deepEqual(ids(all.data.items),['c-a1','c-a2'],'the list holds only conversations inside the window, newest first');
 assert.equal(all.data.nextCursor,null);
});

function many(count:number,{ties=0}={}){
 const tables:any=seed();
 tables.Workspace.push({id:'P',owner_email:'owner@example.com',status:'active'});
 // Rows 40 to 40+ties share one timestamp, across the first page boundary.
 tables.Conversation=Array.from({length:count},(_,i)=>{const at=i>=40&&i<40+ties?ago(0,40*60000):ago(0,i*60000);
  return {id:'p-'+String(i).padStart(4,'0'),workspace_id:'P',preview:i%2?'Gown question '+i:'Opening hours '+i,updated_date:at,created_date:at};});
 tables.Message=[];
 return tables;
}

test('Paging: Load more returns the next 50 until every conversation in the window has been reached',async()=>{
 const f=await fixture({tables:many(123,{ties:25})});
 const seen:string[]=[];let cursor:any=null,pages=0;
 do{
  const page=await f.list({workspaceId:'P',...(cursor?{cursor}:{})});
  assert.equal(page.status,200,JSON.stringify(page.data));
  assert.ok(page.data.items.length<=PAGE_SIZE);
  seen.push(...ids(page.data.items));cursor=page.data.nextCursor;pages++;
 }while(cursor&&pages<10);
 assert.equal(pages,3);
 assert.equal(seen.length,123);
 assert.equal(new Set(seen).size,123,'no conversation is shown twice, even with 25 sharing one timestamp across the page edge');
 assert.equal((await f.list({workspaceId:'P',cursor:'not-a-cursor'})).status,400);
});

test('Paging: deleting a conversation on page one does not make page two skip one',async()=>{
 const f=await fixture({tables:many(70)});
 const first=await f.list({workspaceId:'P'});
 assert.equal(first.data.items.length,50);
 const gone=await f.remove(first.data.items[3].id,{workspaceId:'P'});
 assert.equal(gone.status,200,JSON.stringify(gone.data));
 const second=await f.list({workspaceId:'P',cursor:first.data.nextCursor});
 assert.equal(second.data.items.length,20,'the 20 older conversations all follow');
 assert.equal(second.data.nextCursor,null);
});

test('Paging: search results also load 50 at a time',async()=>{
 const f=await fixture({tables:many(130)});
 const first=await f.list({workspaceId:'P',query:'gown question'});
 assert.equal(first.data.total,65);
 assert.equal(first.data.items.length,50);
 const second=await f.list({workspaceId:'P',query:'gown question',cursor:first.data.nextCursor});
 assert.equal(second.data.items.length,15);
 assert.equal(second.data.nextCursor,null);
 assert.equal(new Set([...ids(first.data.items),...ids(second.data.items)]).size,65);
 assert.ok(SEARCH_LIMITS.conversations>=PAGE_SIZE*2,'search reads well beyond one page');
});

test('Delete removes the transcript and keeps the lead, booking and billing record, as normal retention does',async()=>{
 const f=await fixture();
 const before=structuredClone(f.tables);
 const result=await f.remove('c-a1');
 assert.equal(result.status,200,JSON.stringify(result.data));
 assert.match(result.data.notice,/still in Leads, without the transcript/);
 // Removed: messages, the archive copy, Detent Action runs and the quoted learning evidence.
 assert.equal(f.tables.Message.filter((row:any)=>row.conversation_id==='c-a1').length,0);
 assert.equal(f.tables.ConversationArchive.length,0);
 assert.equal(f.tables.DetentActionRun.length,0);
 assert.deepEqual(f.tables.LearningInsight[0].evidence,['Do you do alterations?'],'only this conversation’s quote leaves the suggestion');
 // The conversation becomes the counts-only record retention leaves: no words, page, browser or memory key.
 const stub=f.tables.Conversation.find((row:any)=>row.id==='c-a1');
 assert.equal(stub.anonymised,true);
 for(const field of ['preview','visitor_id','page_url','memory_digest','lead_id'])assert.equal(stub[field],undefined,field);
 assert.equal(stub.message_count,2);
 assert.equal(stub.last_activity_at,before.Conversation[0].updated_date);
 assert.ok(stub.deleted_by_business_at);
 const {deleted_by_business_at:_marked,id:_id,created_date:_created,updated_date:_updated,...shape}=stub;
 assert.deepEqual(shape,anonymisedConversation({...before.Conversation[0]},before.Message.filter((row:any)=>row.conversation_id==='c-a1'),before.AgentUsage,new Date(stub.expires_at)),
  'the same record shared/retention.ts leaves when the history window ends');
 // Kept: the lead and its answers, the booking, the callback, the contact, usage for billing and the complaint audit.
 for(const name of ['LeadRequest','LeadAnswer','Booking','CallbackRequest','Contact','AgentUsage','ConversationAuditEvent'])assert.deepEqual(f.tables[name],before[name],name+' is kept unchanged');
 // Other conversations are untouched.
 assert.equal(f.tables.Message.filter((row:any)=>row.conversation_id!=='c-a1').length,before.Message.length-2);
 // Gone from the list, from search and from the transcript view; a second delete finds nothing.
 assert.deepEqual(ids((await f.list()).data.items),['c-a2']);
 assert.deepEqual((await f.list({query:'aurora'})).data.items,[]);
 assert.deepEqual((await f.messages('c-a1')).data.items,[]);
 assert.equal((await f.remove('c-a1')).status,404);
});

test('Delete is recorded in the staff audit log with ids and counts only',async()=>{
 const f=await fixture();
 assert.equal((await f.remove('c-a1')).status,200);
 const events=f.tables.StaffAuditEvent||[];
 assert.equal(events.length,1);
 const event=events[0];
 assert.equal(event.action,'conversation.deleted');
 assert.equal(event.workspace_id,'A');
 assert.equal(event.actor,'owner@example.com');
 assert.ok(event.hash,'the event is part of the hash chain');
 const detail=JSON.parse(event.detail);
 assert.equal(detail.before.conversation_id,'c-a1');
 assert.equal(detail.after.removed.messages,2);
 assert.equal(detail.after.kept.leads,1);
 assert.equal(detail.after.kept.bookings,1);
 const text=JSON.stringify(event);
 for(const secret of ['Emily','emily@example.com','07700','Aurora','ivory'])assert.ok(!text.includes(secret),'the audit holds no visitor detail or message text: '+secret);
});

test('Delete is refused for other workspaces, people who are not the owner or an admin, and without confirmation',async()=>{
 const f=await fixture();
 const untouched=()=>{assert.equal(f.tables.Message.filter((row:any)=>row.conversation_id==='c-a1').length,2);assert.equal(f.tables.Message.filter((row:any)=>row.conversation_id==='c-b1').length,1);assert.equal((f.tables.StaffAuditEvent||[]).length,0);};
 assert.equal((await f.remove('c-b1')).status,404,'another workspace’s conversation is not found from this one');
 assert.equal((await f.remove('c-a1',{workspaceId:'B'})).status,403,'the owner of A has no access to B');
 assert.equal((await f.remove('c-anon')).status,404,'an anonymised conversation has nothing left to delete');
 assert.equal((await f.remove('c-a1',{confirm:false})).status,400);
 f.state.user={role:'user',email:'member@example.com'};
 assert.equal((await f.remove('c-a1')).status,403,'a team member who is not an admin');
 f.state.user={id:'pilot:1',role:'user',email:'owner@example.com',pilot_workspace_id:'A',pilot_role:'agent_user'};
 assert.equal((await f.remove('c-a1')).status,403,'a pilot user without the customer admin role');
 f.state.user={role:'admin',email:'staff@detent.example'};
 assert.equal((await f.list()).status,200,'Detent staff can still read the list');
 const staff=await f.remove('c-a1');
 assert.equal(staff.status,403,'Detent staff use the subject request, not this screen');
 assert.match(staff.data.error,/owner or an admin/);
 untouched();
 f.state.user={role:'user',email:'admin@example.com'};
 assert.equal((await f.remove('c-a1')).status,200,'a workspace admin can delete');
});

test('Delete is refused while the account is on a legal hold',async()=>{
 const tables:any=seed();tables.Workspace[0].legal_hold=true;
 const f=await fixture({tables});
 const result=await f.remove('c-a1');
 assert.equal(result.status,409);
 assert.match(result.data.error,/legal hold/);
 assert.equal(f.tables.Message.filter((row:any)=>row.conversation_id==='c-a1').length,2);
 assert.equal(f.tables.ConversationArchive.length,1);
});

// Delivery audit, 09/12/2026: the search cursor was an offset, so deleting a result on page one made Load more skip one.
test('Paging: deleting a search result on page one does not make the next search page skip one',async()=>{
 const f=await fixture({tables:many(130)});
 const first=await f.list({workspaceId:'P',query:'gown question'});
 assert.equal(first.data.items.length,50);
 assert.equal((await f.remove(first.data.items[0].id,{workspaceId:'P'})).status,200);
 assert.equal((await f.remove(first.data.items[10].id,{workspaceId:'P'})).status,200);
 const second=await f.list({workspaceId:'P',query:'gown question',cursor:first.data.nextCursor});
 assert.equal(second.data.items.length,15,'all 15 older matches follow, none skipped');
 assert.equal(second.data.nextCursor,null);
 assert.equal(new Set([...ids(first.data.items),...ids(second.data.items)]).size,65);
 assert.equal((await f.list({workspaceId:'P',query:'gown question',cursor:'bad'})).status,400);
});

test('Help: search and delete have their own customer article, and the Conversations article points to it',()=>{
 const articles=JSON.parse(fs.readFileSync('server/content/engage-help.json','utf8'));
 const article=articles.find((a:any)=>a.key==='conversations-search-delete');
 assert.ok(article,'the article exists');
 // Test corrected in build two: "appended at the end" stopped holding once later guides (Ask Detent, catalogue, cards)
 // were appended after it, so it already failed on build one. It still checks the article was appended, not inserted.
 assert.equal(articles[articles.findIndex((a:any)=>a.key==='conversation-topics')+1]?.key,'conversations-search-delete','it is appended after the guides that existed before it');
 assert.equal(article.title,'Search for or delete a conversation');
 assert.equal(article.category,'Conversations');
 assert.equal(article.reviewed_at,'2026-12-09');
 for(const text of ['Load more','Search conversations','Delete this conversation? This cannot be undone.','stay in Leads and Calendar, but without the transcript','owner or an admin'])assert.ok(article.body.includes(text),text);
 assert.doesNotMatch(article.body,/Detent staff|super admin|subject request|staff console|\u2014/i,'no staff-only wording and no em dash');
 const main=articles.find((a:any)=>a.key==='conversations');
 assert.match(main.body,/see Search for or delete a conversation/);
 assert.doesNotMatch(main.body,/Load more|Delete conversation/,'the search and delete paragraphs moved out of the Conversations article');
 const raw=fs.readFileSync('server/content/engage-help.json','utf8');
 assert.equal(raw,JSON.stringify(articles,null,2).split('\n').join('\r\n')+'\r\n','the help file keeps its CRLF format');
});

// ---------- Code audit of ba2f4f4 (09/12/2026): each fix below has a test, and each test fails with its guard removed ----------

// HIGH: deleting must not change what the business is charged. Prices: 43p a reply, £1.71 a minute, £3.00 cap a
// conversation, 30-minute resume gap. c-night runs across midnight (12 replies, 23:50 to 00:12, capped once); c-resume
// has 10 replies, 45 minutes of silence, then 10 more (two capped segments).
const PRICES={currency:'GBP',reply:0.43,minute:1.71,cap:3};
const priced={pricingFor:()=>PRICES,gapFor:()=>30};
function billingTables(){
 const tables:any=seed();
 const at=(start:string,minutes:number)=>new Date(Date.parse(start)+minutes*60000).toISOString();
 const chat=(id:string,start:string,minutes:number[])=>{
  tables.Conversation.push({id,workspace_id:'A',preview:'Question',created_date:start,updated_date:at(start,minutes.at(-1)!)});
  minutes.forEach((minute,i)=>{
   tables.Message.push({id:id+'-v'+i,workspace_id:'A',conversation_id:id,role:'visitor',content:'Question '+i,created_date:at(start,minute-0.5)});
   tables.Message.push({id:id+'-r'+i,workspace_id:'A',conversation_id:id,role:'agent',content:'Answer '+i,grounded:true,created_date:at(start,minute)});
  });
  // A handover notice is never billed, before or after.
  tables.Message.push({id:id+'-notice',workspace_id:'A',conversation_id:id,role:'agent',author_kind:'handover_notice',content:'A person will reply.',created_date:at(start,minutes.at(-1)!+0.1)});
 };
 chat('c-night','2026-11-30T23:50:00.000Z',Array.from({length:12},(_,i)=>i*2));
 chat('c-resume','2026-12-01T10:00:00.000Z',[...Array.from({length:10},(_,i)=>i),...Array.from({length:10},(_,i)=>9+45+i)]);
 // c-long: 4 replies late on 28/11, then 6 on 03/12. Used with a 5-day resume gap, so it is one segment.
 chat('c-long','2026-11-28T23:00:00.000Z',[0,10,20,30,4*1440+600,4*1440+601,4*1440+602,4*1440+603,4*1440+604,4*1440+605]);
 return tables;
}
const plain=(days:Map<string,any>)=>[...days.values()].sort((a,b)=>a.date<b.date?-1:1).map(day=>({...day,conversation_values:[...day.conversation_values].sort((a:any,b:any)=>a.started_at<b.started_at?-1:1)}));
const charges=(tables:any,from:string,to:string)=>{
 const range={start:new Date(from+'T00:00:00.000Z').toISOString(),end:new Date(Date.parse(to+'T00:00:00.000Z')+86400000).toISOString()};
 const days=classifyUsage({conversations:tables.Conversation.filter((row:any)=>row.workspace_id==='A'),messages:tables.Message.filter((row:any)=>row.workspace_id==='A'),usage:tables.AgentUsage||[]},'Europe/London',{range,...priced});
 return {days:plain(days),total:totalDays(days.values())};
};

test('Billing: charges for a range are identical before and after a delete, across midnight and after a resume',async()=>{
 const f=await fixture({tables:billingTables()});
 const ranges=[['2026-11-30','2026-11-30'],['2026-12-01','2026-12-01'],['2026-11-30','2026-12-01'],['2026-11-29','2026-12-02']];
 const before=ranges.map(([from,to])=>charges(f.tables,from,to));
 const stored=await Promise.all(ranges.map(async([from,to])=>plain((await computeDays(f.service,'A',from,to,'Europe/London',priced)).days)));
 // The hand count: c-night has 12 replies (£5.16) capped at £3.00, split over two days; c-resume has two segments of
 // 10 replies (£4.30 each), each capped at £3.00. £9.00 in all, three capped segments.
 const whole=before[2].total;
 assert.ok(Math.abs(whole.capped_value-9)<1e-9,'£9.00 in all: '+whole.capped_value);
 assert.equal(whole.capped_conversations,3);
 assert.equal(whole.raw_replies,32,'12 + 20 replies; handover notices are not billed');
 // computeDays reads one day either side of the range. With a 5-day gap c-long is one segment that started before
 // that window: before the delete only its 6 replies on 03/12 are walked, 6 x 43p = £2.58 charged.
 const longGap={pricingFor:()=>PRICES,gapFor:()=>5*1440};
 const longBefore=plain((await computeDays(f.service,'A','2026-12-03','2026-12-03','Europe/London',longGap)).days);
 assert.ok(Math.abs(longBefore[0].capped_value-2.58)<1e-9,'£2.58 on 03/12: '+longBefore[0].capped_value);
 assert.ok(before[0].total.raw_replies>0&&before[1].total.raw_replies>0,'c-night has billed replies on both sides of midnight');
 for(const id of ['c-night','c-resume','c-long'])assert.equal((await f.remove(id)).status,200);
 assert.equal(f.tables.Message.filter((row:any)=>['c-night','c-resume'].includes(row.conversation_id)).length,0,'the transcripts are gone');
 const stub=f.tables.Conversation.find((row:any)=>row.id==='c-resume');
 assert.equal(stub.billable_reply_at.length,20,'each billable reply’s time is kept, and no text');
 ranges.forEach(([from,to],i)=>assert.deepEqual(charges(f.tables,from,to),before[i],'classifyUsage '+from+' to '+to));
 // computeDays (what the charges page and the daily summaries use) also returns the same days after the delete.
 for(const [i,[from,to]] of ranges.entries())assert.deepEqual(plain((await computeDays(f.service,'A',from,to,'Europe/London',priced)).days),stored[i],'computeDays '+from+' to '+to);
 // c-long started before the window: its counts-only record is still read, and only its reply times inside the window
 // are walked, so 03/12 is still £2.58 (not £1.28 after the four earlier replies, and not nothing).
 assert.deepEqual(plain((await computeDays(f.service,'A','2026-12-03','2026-12-03','Europe/London',longGap)).days),longBefore,'computeDays with a long gap');
 // Normal retention builds the same counts-only record (one shared builder), so it keeps the reply times too.
 const retention=fs.readFileSync('server/shared/retention.ts','utf8');
 assert.match(retention,/anonymisedConversation\(/);
});

// MEDIUM: records tied to the conversation that hold its content go; kept business records lose the transcript-based
// brief; pipeline opens lose the browser key.
function linkedTables(){
 const tables:any=seed();
 const brief={kind:'callback',urgent:null,brief:{text:'Emily asked about the Aurora gown in ivory.',version:2},brief_versions:[{text:'Emily asked about the Aurora gown.',version:1}]};
 Object.assign(tables.LeadRequest[0],{handover:structuredClone(brief)});
 Object.assign(tables.CallbackRequest[0],{handover:structuredClone(brief),phone:'07700 900123'});
 for(const name of ['LiveHandover','ContentSend','CommerceBasket'])tables[name]=[
  {id:name+'-a1',workspace_id:'A',conversation_id:'c-a1',note:'about the Aurora gown'},
  {id:name+'-a2',workspace_id:'A',conversation_id:'c-a2'},
  {id:name+'-b',workspace_id:'B',conversation_id:'c-a1'},
 ];
 tables.CommerceOrder=[{id:'order-a1',workspace_id:'A',conversation_id:'c-a1',total:120}];
 tables.PipelineEvent=[
  {id:'open-1',workspace_id:'A',kind:'open',visitor_key:'browser-1',day:'2026-12-08',page_url:'https://shop.example/gowns'},
  {id:'open-2',workspace_id:'A',kind:'open',visitor_key:'browser-2',day:'2026-12-08'},
  {id:'open-b',workspace_id:'B',kind:'open',visitor_key:'browser-1',day:'2026-12-08'},
 ];
 return tables;
}

test('Delete removes live handovers, content sends and baskets, the handover brief and the pipeline browser key, and nothing else',async()=>{
 const f=await fixture({tables:linkedTables()});
 const before=structuredClone(f.tables);
 const result=await f.remove('c-a1');
 assert.equal(result.status,200,JSON.stringify(result.data));
 for(const name of ['LiveHandover','ContentSend','CommerceBasket']){
  assert.deepEqual(f.tables[name].map((row:any)=>row.id),[name+'-a2',name+'-b'],name+': only this conversation’s row in this workspace goes');
  assert.equal(result.data.removed[name],1,name);
 }
 const lead=f.tables.LeadRequest.find((row:any)=>row.id==='lead-a1'),oldLead=before.LeadRequest.find((row:any)=>row.id==='lead-a1');
 assert.equal(lead.handover.brief,null);assert.deepEqual(lead.handover.brief_versions,[]);
 assert.equal(lead.handover.kind,'callback','the rest of the handover record stays');
 for(const field of ['name','email','phone','details','stage','conversation_id'])assert.deepEqual(lead[field],oldLead[field],'the lead keeps '+field);
 const callback=f.tables.CallbackRequest[0];
 assert.equal(callback.handover.brief,null);assert.deepEqual(callback.handover.brief_versions,[]);
 assert.equal(callback.phone,'07700 900123');assert.equal(callback.contact_id,'contact-a1');assert.equal(callback.status,'pending');
 assert.equal(result.data.removed.handover_briefs,2);
 assert.deepEqual(f.tables.LeadAnswer,before.LeadAnswer,'the lead’s structured answers are kept');
 for(const name of ['Booking','Contact','CommerceOrder','AgentUsage','ConversationAuditEvent'])assert.deepEqual(f.tables[name],before[name],name+' is kept');
 const open=(id:string)=>f.tables.PipelineEvent.find((row:any)=>row.id===id);
 assert.equal(open('open-1').visitor_key,'','the open keeps its day and page for the funnel, without the browser key');
 assert.equal(open('open-1').day,'2026-12-08');assert.equal(open('open-1').page_url,'https://shop.example/gowns');
 assert.equal(open('open-2').visitor_key,'browser-2','another visitor is untouched');
 assert.equal(open('open-b').visitor_key,'browser-1','another workspace is untouched');
 assert.equal(result.data.removed.pipeline_visitor_keys,1);
 // The help article and the retention document list exactly these.
 const article=JSON.parse(fs.readFileSync('server/content/engage-help.json','utf8')).find((a:any)=>a.key==='conversations-search-delete').body;
 for(const text of ['live chat handover','content sent','shop basket','handover summary','browser identifier','shop orders','each billed reply'])assert.ok(article.toLowerCase().includes(text),'help: '+text);
 const doc=fs.readFileSync('docs/DATA_RETENTION_AND_TELEMETRY.md','utf8');
 const section=doc.slice(doc.indexOf('### A business deletes one conversation'),doc.indexOf('### Whole-customer erasure'));
 for(const text of ['LiveHandover','ContentSend','CommerceBasket','brief_versions','PipelineEvent','billable_reply_at','CommerceOrder'])assert.ok(section.includes(text),'doc: '+text);
});

test('Delete removes a long question quoted as learning evidence, in full or cut to 240 characters',async()=>{
 const tables:any=seed();
 const long='Hello, my name is Emily Carter and   I am getting married next spring. '+'I would like to know about alterations, fittings and how long each one takes. '.repeat(4);
 assert.ok(long.length>EVIDENCE_LIMIT);
 tables.Message.push({id:'m-long',workspace_id:'A',conversation_id:'c-a2',role:'visitor',content:long,created_date:ago(2,3000)});
 const cut=long.replace(/\s+/g,' ').trim().slice(0,240);// shared/learning.ts quotes it like this
 tables.LearningInsight=[
  {id:'insight-cut',workspace_id:'A',title:'Alterations',evidence:[cut,'Do you do alterations?'],created_date:ago(1)},
  {id:'insight-full',workspace_id:'A',title:'Weddings',evidence:[long],created_date:ago(1)},
  {id:'insight-b',workspace_id:'B',title:'Other',evidence:[cut],created_date:ago(1)},
 ];
 const f=await fixture({tables});
 assert.equal((await f.remove('c-a2')).status,200);
 const evidence=(id:string)=>f.tables.LearningInsight.find((row:any)=>row.id===id).evidence;
 assert.deepEqual(evidence('insight-cut'),['Do you do alterations?'],'the 240-character quote that names Emily Carter is removed');
 assert.deepEqual(evidence('insight-full'),[]);
 assert.deepEqual(evidence('insight-b'),[cut],'another workspace’s suggestions are not touched');
});

test('Paging: 60 search matches, delete the first, and the next page shows the other 10 with no gap',async()=>{
 const f=await fixture({tables:many(120)});
 const first=await f.list({workspaceId:'P',query:'gown question'});
 assert.equal(first.data.total,60);
 assert.equal(first.data.items.length,50);
 assert.equal((await f.remove(first.data.items[0].id,{workspaceId:'P'})).status,200);
 const second=await f.list({workspaceId:'P',query:'gown question',cursor:first.data.nextCursor});
 assert.equal(second.data.items.length,10,'match 51 is not skipped');
 const fresh=await f.list({workspaceId:'P',query:'gown question'});
 const all=[...ids(fresh.data.items),...ids((await f.list({workspaceId:'P',query:'gown question',cursor:fresh.data.nextCursor})).data.items)];
 assert.equal(all.length,59);
 assert.deepEqual([...ids(first.data.items).slice(1),...ids(second.data.items)],all,'page two starts right after page one’s last row');
});

test('Search escapes the text it sends to the store, so a backslash or bracket is matched as typed',async()=>{
 const tables:any=seed();
 tables.Message.push({id:'m-path',workspace_id:'A',conversation_id:'c-a2',role:'visitor',content:'My file is C:\\Users\\bride (v2).pdf',created_date:ago(2,2000)});
 const f=await fixture({tables});
 const found=await f.list({query:'C:\\Users\\bride (v2)'});
 assert.deepEqual(ids(found.data.items),['c-a2']);
 const sent=f.regexQueries.find((call:any)=>call.entity==='Message').query.content.$regex;
 assert.equal(sent,'C:\\\\Users\\\\bride \\(v2\\)','the store receives the escaped text');
});

test('Delete: a user who passes the workspace check but is not the owner or an admin reaches the owner-or-admin refusal',async()=>{
 const f=await fixture();
 for(const user of [{role:'admin',email:'staff@detent.example'},{id:'pilot:1',role:'user',email:'owner@example.com',pilot_workspace_id:'A',pilot_role:'agent_user'}]){
  f.state.user=user;
  assert.equal((await f.list()).status,200,'the workspace check lets '+user.email+' read the list');
  const refused=await f.remove('c-a1');
  assert.equal(refused.status,403);
  assert.equal(refused.data.error,'Only the business owner or an admin can delete conversations.');
 }
 assert.equal(f.tables.Message.filter((row:any)=>row.conversation_id==='c-a1').length,2);
});

test('Delete: when the audit write fails, the transaction rolls everything back',async()=>{
 const failing=(service:any)=>({entities:new Proxy({},{get(_t,name:string){
  const entity=service.entities[name];
  return name==='StaffAuditEvent'?{...entity,create:async()=>{throw new Error('audit store unavailable');}}:entity;
 }})});
 const f=await fixture({tables:linkedTables(),wrap:failing});
 const before=structuredClone(f.tables);
 let response:any=null;
 // As server/app.ts execute: the call runs in the workspace transaction, and a 500 throws so the transaction rolls back.
 await assert.rejects(f.lock('workspace:A',async()=>{response=await f.remove('c-a1');if(response.status>=500)throw new Error('rolled back');return response;}),/rolled back/);
 assert.equal(response.status,500);
 assert.match(response.data.error,/Nothing was changed/);
 assert.deepEqual(f.tables,before,'messages, linked rows, briefs, pipeline keys and the conversation are all as they were');
});

test('Search and the list check every row they read against the workspace and the window, even if the store returns more',async()=>{
 // A store that ignores the workspace and date filters (as a wrong index or query plan would) returns every row.
 const careless=(service:any)=>({entities:new Proxy({},{get(_t,name:string){
  const entity=service.entities[name];
  if(name!=='Conversation'&&name!=='Message')return entity;
  return {...entity,filter:async(query:any,sort?:any,limit=100,skip=0)=>{
   const {workspace_id:_w,updated_date:_u,anonymised:_a,...rest}=query||{};
   return entity.filter(rest,sort,limit,skip);
  }};
 }})});
 const f=await fixture({wrap:careless});
 const listed=ids((await f.list()).data.items);
 assert.deepEqual(listed,['c-a1','c-a2'],'no conversation from workspace B, outside the window or anonymised');
 const found=ids((await f.list({query:'aurora'})).data.items);
 assert.deepEqual(found,['c-a1'],'B’s Aurora chat and the old one are not returned');
});

// ---------- Re-audit of 8bdb8bb (09/12/2026) ----------

// A reply still being prepared when the business deletes the conversation must not write its turn, count or the facts
// it heard onto the counts-only record (chatWithAgent supersede path and every commit after answer generation).
test('Delete: a reply that finishes after the conversation was deleted writes nothing onto the counts-only record',()=>withNonGuidedOrigin(async()=>{
 let deleteNow:any=null,atDeletion:any=null;
 const ctx:any=await chatFixture({beforeAnswer:async()=>{if(deleteNow){const work=deleteNow;deleteNow=null;await work();}}});
 const first=await ctx.post(ctx.chat,{message:'Do you build garden offices?'});
 assert.equal(first.status,200);
 const opened=await first.json();
 const id=opened.conversationId;
 // The next message is admitted, then the business deletes the conversation while the answer is being written.
 deleteNow=async()=>{const workspace=ctx.tables.Workspace[0];assert.equal((await deleteConversation(ctx.service,workspace,id)).status,'deleted');atDeletion=structuredClone(ctx.tables.Conversation.find((row:any)=>row.id===id));};
 const second=await ctx.post(ctx.chat,{message:'My email is emily@example.com and I want one for my office',conversationId:id,sessionToken:opened.sessionToken});
 assert.equal(deleteNow,null,'the delete ran during the reply');
 assert.equal(second.status,409);
 const stub=ctx.tables.Conversation.find((row:any)=>row.id===id);
 assert.equal(stub.anonymised,true);
 for(const field of ['chat_turns','conversation_state','preview','input_revision','bd_state','bd_pending_question'])assert.equal(stub[field],undefined,field+' is not written back');
 assert.deepEqual(stub,atDeletion,'the record is exactly as the deletion left it');
 assert.equal(ctx.tables.Message.filter((row:any)=>row.conversation_id===id).length,0,'no reply or question is left behind');
 assert.ok(!JSON.stringify(stub).includes('emily@example.com'));
}));

test('Billing: computeDays reports truncation when the earlier counts-only records hit their read cap',async()=>{
 const stubs=(count:number)=>Array.from({length:count},(_,i)=>({id:'old-'+i,workspace_id:'A',anonymised:true,created_date:'2026-11-01T10:00:00.000Z',last_activity_at:'2026-12-02T10:00:00.000Z',billable_reply_at:[]}));
 const few=memoryService({Conversation:stubs(10)});
 assert.equal((await computeDays(few.service,'A','2026-12-03','2026-12-03','Europe/London',priced)).truncated,false);
 // 5,000 is the cap for counts-only records that started before the window: reaching it means some may be missing.
 const capped=memoryService({Conversation:stubs(5000)});
 assert.equal((await computeDays(capped.service,'A','2026-12-03','2026-12-03','Europe/London',priced)).truncated,true);
});

test('Help: a broad search promises nothing about older conversations, and the deletion is in Detent’s audit log',()=>{
 const article=JSON.parse(fs.readFileSync('server/content/engage-help.json','utf8')).find((a:any)=>a.key==='conversations-search-delete').body;
 assert.ok(article.includes('A very broad search only looks through your most recent conversations and says so.'));
 assert.doesNotMatch(article,/to find older conversations/);
 assert.ok(article.includes('The deletion is recorded in Detent’s audit log'));
 assert.doesNotMatch(article,/your account’s audit log/);
 const panel=fs.readFileSync('src/components/conversations/ConversationsPanel.jsx','utf8');
 assert.ok(panel.includes('Only your most recent conversations were searched.'));
 assert.doesNotMatch(panel,/to find older conversations/);
});

// ---------- Browser QA of the feature branches (09/12/2026) ----------

test('Lead detail says the transcript was deleted, rather than that no messages are attached',async()=>{
 const f:any=await fixture();
 const leads=await f.load('manageLeadRequest');
 const detail=async()=>(await f.send(leads,{action:'detail',leadId:'lead-a1'})).data;
 const before=await detail();
 assert.ok(before.messages.length>0);
 assert.equal(before.transcriptDeleted,false);
 assert.equal((await f.remove('c-a1')).status,200);
 const after=await detail();
 assert.equal(after.messages.length,0);
 assert.equal(after.transcriptDeleted,true,'the page is told the transcript was deleted by the business');
 assert.equal(after.transcriptExpired,false);
 assert.equal(after.lead.email,'emily@example.com','the lead itself is unchanged');
 const page=fs.readFileSync('src/components/leads/LeadDetail.jsx','utf8');
 assert.ok(page.includes('The transcript was deleted on the Conversations page.'));
});

test('Transcript order is stable when two messages share one millisecond: the visitor first, then by id',async()=>{
 const tables:any=seed();
 const at=ago(1,1000);
 tables.Message=tables.Message.filter((row:any)=>row.conversation_id!=='c-a2');
 tables.Message.push(
  {id:'a-reply',workspace_id:'A',conversation_id:'c-a2',role:'agent',content:'We open at ten.',created_date:at},
  {id:'z-question',workspace_id:'A',conversation_id:'c-a2',role:'visitor',content:'When do you open?',created_date:at},
  {id:'b-question',workspace_id:'A',conversation_id:'c-a2',role:'agent',content:'Anything else?',created_date:at},
  {id:'m-earlier',workspace_id:'A',conversation_id:'c-a2',role:'agent',content:'Hello.',created_date:ago(1,2000)},
 );
 const f=await fixture({tables});
 for(let i=0;i<3;i++)assert.deepEqual(ids((await f.messages('c-a2')).data.items),['m-earlier','z-question','a-reply','b-question']);
});

test('QA: the Conversations page fits a phone, the dialog returns focus, and the handover badge is not inside a paragraph',()=>{
 const panel=fs.readFileSync('src/components/conversations/ConversationsPanel.jsx','utf8');
 assert.match(panel,/grid grid-cols-1 gap-6 lg:grid-cols-\[300px_minmax\(0,1fr\)\]/,'one shrinkable column on a phone');
 assert.match(panel,/<div className="min-w-0">\r?\n\s*<h2 ref=\{listHeading\}/,'the list column may shrink below its content');
 assert.match(panel,/<div className="min-w-0 rounded-sm border border-border">/,'the transcript column may shrink below its content');
 assert.match(panel,/<Input className="min-w-0 flex-1"/,'the search box gives way to the search button');
 assert.match(panel,/onCloseAutoFocus=\{focusAfterDialog\}/);
 assert.match(panel,/<Button ref=\{deleteOpener\}/);
 const handover=fs.readFileSync('src/components/handover/HandoverPanel.jsx','utf8');
 assert.doesNotMatch(handover,/<p[^>]*>(?:(?!<\/p>).)*<Badge/s,'a Badge (a div) is never inside a <p>');
});
