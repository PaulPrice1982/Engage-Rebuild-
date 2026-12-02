// Upload and go: a business uploads its example conversations, every proposed step is adopted, the only work left is a
// short checklist (facts to supply, promises and prices to confirm), and then it goes live. Publication stays blocked
// until every promise and price is confirmed or removed; answered facts are not asked again. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import mammoth from 'mammoth';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as access from '../../server/shared/access.ts';
import * as bd from '../../server/shared/bd.ts';
process.env.ENGAGE_CAPABILITIES='conversation_web_v1';

const SCRIPTS=`Conversation 1
Bride: Hi, I'm getting married next June. How long is an appointment?
Bridal Consultant: Congratulations! Appointments last [APPOINTMENT LENGTH]. Would a Saturday suit you?
Bride: Saturday is perfect.
Bridal Consultant: Lovely, I'll take your details.
---
Conversation 2
Customer: Are alterations included?
Consultant: Alterations are complimentary with every gown.
Customer: What do gowns cost?
Consultant: Our gowns start from £1,800.`;

async function fixture(){
 const workspace={id:'ws-synthetic',owner_email:'owner@example.invalid',status:'active',business_name:'Synthetic Bridal',capabilities:['conversation_web_v1']};
 const questions=bd.defaultBank().slice(0,3).map((q:any,i:number)=>({id:'q'+i,...bd.rowFor(workspace,q,1,'published','owner@example.invalid')}));
 const {service,tables}=memoryService({Workspace:[workspace],BDConfigVersion:[{id:'published-1',workspace_id:workspace.id,version:1,status:'published',goal:'qualify_and_book',service_label:'Bridal appointment'}],BDQuestion:questions,
  KnowledgeSource:[{id:'source-1',workspace_id:workspace.id,title:'Appointments',approved:true,status:'ready'}],KnowledgeChunk:[{id:'c1',workspace_id:workspace.id,source_id:'source-1',position:1,content:'Bridal appointments are free and private.'}],
  Conversation:[],Booking:[],LeadRequest:[],CallbackRequest:[],Message:[]});
 const user:any={email:'owner@example.invalid',role:'user'};
 const client={asServiceRole:service,auth:{me:async()=>user}};
 const deps={mammoth,'../../runtime/client.ts':{createClientFromRequest:()=>client},'../../runtime/store.ts':{atomic:(_k:any,work:any)=>work()},'../../shared/pilot.ts':{requestUser:async()=>user},'../../shared/access.ts':access};
 const {default:web}=await loadSource('server/functions/manageConversationWeb/entry.ts',deps);
 const {default:imports}=await loadSource('server/functions/importConversationTranscript/entry.ts',deps);
 const post=async(handler:any,body:any)=>{const response=await handler(new Request('https://api.example.invalid/api/functions/x',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({workspaceId:workspace.id,...body})}));return {status:response.status,data:await response.json()};};
 return {web:(body:any)=>post(web,body),imports:(body:any)=>post(imports,body),tables};
}

test('upload, adopt every step, confirm the checklist, then go live',async()=>{
 const ctx=await fixture();
 const uploaded=await ctx.imports({action:'import',files:[{fileName:'scripts.txt',contentBase64:Buffer.from(SCRIPTS).toString('base64')}]});
 assert.equal(uploaded.status,200);assert.equal(uploaded.data.import.conversations,2);
 // Adopt every proposed step, as the Upload and go screen does.
 let state=(await ctx.web({action:'get'})).data;
 const job=state.imports[0],routeIds=job.proposal.items.filter((i:any)=>['add_route','extend_node'].includes(i.kind)).map((i:any)=>i.id);
 assert.ok(routeIds.length>0);
 assert.equal((await ctx.imports({action:'merge',importId:job.id,expectedRevision:state.revision,itemIds:routeIds})).status,200);
 // The checklist: one fact to supply, one promise and one price to confirm, each with the sentence and the question.
 state=(await ctx.web({action:'get'})).data;
 const items=state.imports[0].proposal.items;
 const fact=items.find((i:any)=>i.reason==='fact_needed'),promise=items.find((i:any)=>i.reason==='claim_needs_confirmation'),price=items.find((i:any)=>i.reason==='figure_not_in_approved_knowledge');
 assert.ok(fact&&fact.question.includes('How long is an appointment'));
 assert.ok(promise&&promise.text.includes('complimentary')&&promise.question.includes('alterations'));
 assert.ok(price&&price.text.includes('£1,800')&&price.question.includes('gowns cost'),'A price conflict carries its sentence and question for the checklist');
 // Going live is blocked until the promise and the price are dealt with.
 let publish=await ctx.web({action:'publish',expectedRevision:state.revision});
 assert.equal(publish.status,400);
 // Answering the fact records it, so it is not asked again; it is not a conflict, so resolveConflict refuses it.
 assert.equal((await ctx.web({action:'answerItem',importId:job.id,itemId:fact.id})).status,200);
 assert.equal((await ctx.web({action:'answerItem',importId:job.id,itemId:promise.id})).status,400,'Promises are confirmed, not just answered');
 assert.equal((await ctx.web({action:'resolveConflict',importId:job.id,itemId:fact.id})).status,400);
 for(const item of [promise,price])assert.equal((await ctx.web({action:'resolveConflict',importId:job.id,itemId:item.id})).status,200);
 state=(await ctx.web({action:'get'})).data;
 assert.deepEqual(state.imports[0].answered_items,[fact.id]);
 publish=await ctx.web({action:'publish',expectedRevision:state.revision});
 assert.equal(publish.status,200,JSON.stringify(publish.data));assert.equal(publish.data.published,true);
});
