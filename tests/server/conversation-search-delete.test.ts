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
import {PAGE_SIZE,SEARCH_LIMITS,anonymisedConversation} from '../../server/shared/conversation-manage.ts';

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

async function fixture({user={role:'user',email:'owner@example.com'} as any,tables=seed() as any}={}){
 const f=memoryService(tables),regexQueries:any[]=[],service=withSearch(f.service,regexQueries);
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
 return {...f,regexQueries,state,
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
