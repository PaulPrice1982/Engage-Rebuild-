// Spec v3.1 QQ-01 to QQ-05 and FLOW-01 to FLOW-04: what the business does with the suggestions the shared conversation
// analysis (conversation-analysis.ts) produces.
//
// Suggested quick replies
//   list      server-side search, filter, sort and paging, with accurate counts per status (QQ-01).
//   accept    per-item outcomes; nothing is reported as accepted unless it was saved. Each accepted reply keeps its
//             aliases, the proposal it came from, the approved knowledge it quotes and the evidence fingerprint it was
//             checked against. A repeated request with the same idempotency key returns the first result (QQ-03).
//   supply    a missing fact the business types in becomes a knowledge draft with its provenance. The suggestion becomes
//             ready only once that draft is approved on the Knowledge page (QQ-02).
//   edit, dismiss, restore: each checks the revision the editor saw (QQ-04).
// Every proposed or edited answer passes the evidence check: figures and claim words (free, guaranteed, same day and
// similar) must already be in approved knowledge (QQ-05).
//
// Suggested flows
//   preview and simulate a proposal against the current draft without writing anything (FLOW-02).
//   apply     approved proposals go into the DRAFT Conversation Web only, at the next revision, clearing any earlier
//             approval. Publication keeps its own approval and blockers. Nothing here publishes (FLOW-03).
import {createHash} from 'node:crypto';
import {collectWarmQuestions} from './answer-warm.ts';
import {approvedWorkspaceSources,workspaceKnowledgeChunks} from './knowledge-review.ts';
import {normaliseQuestion,readEvidence} from './answer-cache.ts';
import {instantReplies,setInstantReply,unsupportedFigures,removedQuestion,withInstantRepliesLock,INSTANT_REPLY_LIMITS} from './instant-replies.ts';
import {applyChangeSet,UNCONFIRMED_CLAIM} from './transcript-import.ts';
import {validateGraph} from './conversation-web.ts';
import {simulate} from './conversation-web-authoring.ts';
import {createKnowledgeDraft} from './knowledge.ts';

const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const nowIso=()=>new Date().toISOString();
const clean=(value:any,max:number)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
export const PROPOSAL_STATUSES=['needs_answer','ready','accepted','dismissed','drafted','superseded'] as const;
const PAGE_MAX=100;

// ---------- inputs for the analysis job ----------
export function analysisSources(service:any,workspace:any){
 return {
  // Draft and live Conversation Web together: a question either one already covers is not proposed again.
  loadGraph:async()=>{
   const versions=rows(await service.entities.BDConfigVersion.filter({workspace_id:workspace.id,status:{$in:['draft','published']}},'-version',10));
   const nodes=versions.flatMap((v:any)=>v.conversation_web?.nodes||[]);
   return nodes.length?{nodes}:null;
  },
  loadWarm:async()=>{try{return await collectWarmQuestions(service,workspace);}catch{return [];}},
  loadKnowledge:async()=>{const sources=await approvedWorkspaceSources(service,workspace.id);return workspaceKnowledgeChunks(service,workspace.id,sources);},
 };
}

export async function approvedKnowledge(service:any,workspace:any){
 const sources=await approvedWorkspaceSources(service,workspace.id);
 const chunks=await workspaceKnowledgeChunks(service,workspace.id,sources);
 return {sources,chunks,text:chunks.map((c:any)=>String(c?.content||'')).join('\n'),sourceIds:new Set<string>(sources.map((s:any)=>s.id))};
}

// ---------- evidence check (QQ-05) ----------
export function claimCheck(answer:string,approvedText:string){
 const figures=unsupportedFigures(answer,approvedText);
 const claims:string[]=[];
 const pattern=new RegExp(UNCONFIRMED_CLAIM.source,'gi');
 const known=approvedText.toLowerCase();
 for(const match of String(answer||'').matchAll(pattern)){const word=match[0].toLowerCase();if(!known.includes(word)&&!claims.includes(word))claims.push(word);}
 return {ok:!figures.length&&!claims.length,figures,claims};
}
const checkMessage=(check:{figures:string[],claims:string[]})=>'This answer says '+[...check.figures,...check.claims.map(c=>'"'+c+'"')].join(', ')+
 ', which your approved knowledge does not. Add it to your knowledge and approve it first, or change the answer.';

// ---------- the business's view ----------
export function publicProposal(p:any){
 return {id:p.id,type:p.type,status:p.status,title:p.title||p.canonical_intent,canonical_intent:p.canonical_intent,aliases:p.aliases||[],category:p.category||'',
  excerpts:(p.excerpts||[]).slice(0,5),distinct_count:Number(p.distinct_count)||0,imported_count:Number(p.imported_count)||0,sample_count:Number(p.sample_count)||0,unanswered_count:Number(p.unanswered_count)||0,
  date_range:p.date_range||{},transitions:p.transitions||[],proposed_answer:p.proposed_answer||'',answer_origin:p.answer_origin||'',knowledge_refs:(p.knowledge_refs||[]).slice(0,5),
  missing_facts:p.missing_facts||[],supplied_facts:(p.supplied_facts||[]).map((f:any)=>({source_id:f.source_id,at:f.at,by:f.by,approved:!!f.approved})),
  ambiguities:p.ambiguities||[],graph_patch:p.type==='flow'?p.graph_patch||null:undefined,linked_reply_ids:p.linked_reply_ids||[],
  revision:Number(p.revision)||1,rank:Number(p.rank)||0,source:p.source||'analysis',renewal_reason:p.renewal_reason||'',
  accepted_reply:p.accepted_reply||null,draft_revision:p.draft_revision??null,reviewer:p.reviewer||'',reviewed_at:p.reviewed_at||'',last_seen_at:p.last_seen_at||'',first_seen_at:p.first_seen_at||'',
  // 2026.12.16 gaps: the gap this fills, how often, an example visitor question and the recommended fix.
  gap_kind:p.gap_kind||'',gap_count:Number(p.gap_count)||0,asked_count:Number(p.asked_count)||Number(p.distinct_count)||0,no_match_count:Number(p.no_match_count)||0,fallback_count:Number(p.fallback_count)||0,weak_count:Number(p.weak_count)||0,
  example_question:p.example_question||(p.excerpts||[])[0]||'',recommended_fix:p.recommended_fix||(p.type==='flow'?'flow':p.status==='needs_answer'?'knowledge':'instant_reply'),
  snoozed_until:snoozed(p)?p.snoozed_until:''};
}
// 2026.12.16 gaps: a snoozed suggestion is out of the open list until its date, then comes back by itself.
export const SNOOZE_DAYS=[7,30];
const snoozed=(p:any,at=Date.now())=>!!p?.snoozed_until&&Date.parse(p.snoozed_until)>at;

async function allProposals(service:any,workspaceId:string,type?:string){
 return rows(await service.entities.ConversationProposal.filter(type?{workspace_id:workspaceId,type}:{workspace_id:workspaceId},'-created_date',2000));
}

// A supplied answer waits for its knowledge draft to be approved. Checked whenever the list is read.
export async function revalidateSupplied(service:any,workspace:any,proposals:any[],approved?:{sourceIds:Set<string>,text:string}){
 const waiting=proposals.filter(p=>p.status==='needs_answer'&&(p.supplied_facts||[]).some((f:any)=>!f.approved));
 if(!waiting.length)return 0;
 const known=approved||await approvedKnowledge(service,workspace);let changed=0;
 for(const p of waiting){
  const facts=(p.supplied_facts||[]).map((f:any)=>({...f,approved:f.approved||known.sourceIds.has(f.source_id)}));
  const ready=facts.some((f:any)=>f.approved)&&claimCheck(p.proposed_answer||'',known.text).ok&&!!p.proposed_answer;
  if(!facts.some((f:any,i:number)=>f.approved!==!!p.supplied_facts[i].approved))continue;
  const refs=facts.filter((f:any)=>f.approved).map((f:any)=>({source_id:f.source_id,title:'Supplied by '+(f.by||'the business'),quote:String(p.proposed_answer||'').slice(0,800)}));
  const updated=await service.entities.ConversationProposal.update(p.id,{supplied_facts:facts,...(ready?{status:'ready',missing_facts:[],knowledge_refs:refs}:{}),revision:(Number(p.revision)||1)+1,
   audit:[...(p.audit||[]).slice(-30),{at:nowIso(),by:'knowledge-approval',action:ready?'answer_approved':'fact_approved'}]});
  Object.assign(p,updated||{});changed++;
 }
 return changed;
}

const SORTS:Record<string,(a:any,b:any)=>number>={
 rank:(a,b)=>(b.rank||0)-(a.rank||0),
 conversations:(a,b)=>(b.distinct_count||0)-(a.distinct_count||0),
 unanswered:(a,b)=>(b.unanswered_count||0)-(a.unanswered_count||0),
 recent:(a,b)=>String(b.last_seen_at||'').localeCompare(String(a.last_seen_at||'')),
 title:(a,b)=>String(a.title||'').localeCompare(String(b.title||'')),
};

export async function listProposals(service:any,workspace:any,{type,q='',status='open',sort='rank',page=1,pageSize=25}:{type:'quick_reply'|'flow',q?:string,status?:string,sort?:string,page?:number,pageSize?:number}){
 const all=await allProposals(service,workspace.id,type);
 if(type==='quick_reply')await revalidateSupplied(service,workspace,all);
 const counts:Record<string,number>={total:all.length,open:0,snoozed:0};
 for(const s of PROPOSAL_STATUSES)counts[s]=0;
 for(const p of all){if(snoozed(p)&&['ready','needs_answer'].includes(p.status)){counts.snoozed++;continue;}counts[p.status]=(counts[p.status]||0)+1;if(p.status==='ready'||p.status==='needs_answer')counts.open++;}
 const needle=clean(q,120).toLowerCase();
 const asleep=(p:any)=>snoozed(p)&&['ready','needs_answer'].includes(p.status);
 let filtered=all.filter(p=>status==='all'?true:status==='snoozed'?asleep(p):asleep(p)?false:status==='open'?['ready','needs_answer'].includes(p.status):p.status===status);
 if(needle)filtered=filtered.filter(p=>[p.title,p.canonical_intent,...(p.aliases||[]),p.proposed_answer].some((t:any)=>String(t||'').toLowerCase().includes(needle)));
 filtered.sort(SORTS[sort]||SORTS.rank);
 const size=Math.min(PAGE_MAX,Math.max(1,Math.floor(Number(pageSize))||25)),pages=Math.max(1,Math.ceil(filtered.length/size)),current=Math.min(pages,Math.max(1,Math.floor(Number(page))||1));
 return {items:filtered.slice((current-1)*size,current*size).map(publicProposal),matching:filtered.length,page:current,pages,pageSize:size,counts};
}

export async function lastAnalysis(service:any,workspaceId:string){
 const jobs=rows(await service.entities.BackgroundJob.filter({workspace_id:workspaceId,type:'conversation_analysis'},'-created_date',5));
 const active=jobs.find((j:any)=>['queued','processing','cancel_requested'].includes(j.status))||null;
 const finished=jobs.find((j:any)=>j.status==='completed')||null;
 return {active,finished};
}

// ---------- quick replies ----------
const fail=(outcome:string,message:string)=>({outcome,message});
async function readIdempotent(service:any,workspaceId:string,operation:string,key:string){
 if(!key)return null;
 const row=rows(await service.entities.IdempotencyRecord.filter({workspace_id:workspaceId,operation,key},'-created_date',1))[0];
 if(!row||row.status!=='completed'||Date.parse(row.expires_at)<Date.now())return null;
 try{return JSON.parse(row.response);}catch{return null;}
}
async function writeIdempotent(service:any,workspaceId:string,operation:string,key:string,response:any){
 if(!key)return;
 await service.entities.IdempotencyRecord.create({workspace_id:workspaceId,operation,key,status:'completed',response:JSON.stringify(response),http_status:200,expires_at:new Date(Date.now()+86_400_000).toISOString()});
}

export async function acceptQuickReplies(service:any,workspace:any,{ids,revisions={},actor,idempotencyKey=''}:{ids:string[],revisions?:Record<string,number>,actor:string,idempotencyKey?:string}){
 const key=clean(idempotencyKey,100);
 const previous=await readIdempotent(service,workspace.id,'accept_quick_replies',key);
 if(previous)return {...previous,repeated:true};
 const wanted=[...new Set((Array.isArray(ids)?ids:[]).map(String))].slice(0,100);
 const known=await approvedKnowledge(service,workspace);
 const evidence=await readEvidence(service,workspace.id);
 // The same locked save as every other instant-replies writer (withInstantRepliesLock): the reply list, the
 // suggestions and the idempotency record are read again under the workspace's instant-replies lock, so a colleague's
 // edit made at the same moment is kept and the same suggestion cannot be accepted twice.
 return withInstantRepliesLock(service,workspace,async(current:any)=>{
 const again=await readIdempotent(service,workspace.id,'accept_quick_replies',key);
 if(again)return {...again,repeated:true};
 const all=await allProposals(service,workspace.id,'quick_reply');const byId=new Map(all.map((p:any)=>[p.id,p]));
 let replies=instantReplies(current);const at=nowIso();
 const results:any[]=[];const accepted:any[]=[];const taken=new Set<string>();
 for(const id of wanted){
  const p:any=byId.get(id);
  const out=(r:any)=>results.push({id,title:p?.title||'',...r});
  if(!p){out(fail('not_found','This suggestion no longer exists. Refresh the list.'));continue;}
  if(Number.isInteger(revisions[id])&&revisions[id]!==(Number(p.revision)||1)){out(fail('conflict','This suggestion changed since you opened it. Refresh and check it again.'));continue;}
  if(p.status==='accepted'){out(fail('already_accepted','Already accepted.'));continue;}
  if(p.status==='dismissed'){out(fail('dismissed','This suggestion was dismissed. Restore it first.'));continue;}
  if(p.status!=='ready'||!clean(p.proposed_answer,INSTANT_REPLY_LIMITS.answer)){out(fail('needs_answer','This needs an answer from your approved knowledge first. Use Supply answer.'));continue;}
  const question=clean(p.canonical_intent||p.title,INSTANT_REPLY_LIMITS.question),norm=normaliseQuestion(question);
  if(!norm){out(fail('unsupported','This question could not be read.'));continue;}
  if(removedQuestion({instant_replies:replies},norm)){out(fail('disabled_question','You chose never to answer this question instantly. Restore it on the Instant replies list first.'));continue;}
  const existing=replies.find(r=>normaliseQuestion(r.question)===norm&&r.status!=='removed');
  if(taken.has(norm)||(existing&&existing.proposal_id!==p.id)){out(fail('duplicate','You already have an instant reply for this question.'));continue;}
  const check=claimCheck(p.proposed_answer,known.text);
  if(!check.ok){out({...fail('unsupported',checkMessage(check)),unsupported:[...check.figures,...check.claims]});continue;}
  if(replies.length>=INSTANT_REPLY_LIMITS.entries&&!existing){out(fail('limit','You have reached '+INSTANT_REPLY_LIMITS.entries+' instant replies. Remove some first.'));continue;}
  const refs=(p.knowledge_refs||[]).filter((r:any)=>known.sourceIds.has(r.source_id));
  if(!refs.length){out(fail('unsupported','The approved knowledge this answer came from has changed or been withdrawn. Run the analysis again.'));continue;}
  replies=setInstantReply({instant_replies:replies},question,{status:'confirmed',answer:p.proposed_answer,actor,now:at,aliases:(p.aliases||[]).map((a:any)=>clean(a,INSTANT_REPLY_LIMITS.question)).filter(Boolean),
   proposal_id:p.id,evidence:refs.map((r:any)=>({source_id:r.source_id,quote:String(r.quote||'').slice(0,300)})),fingerprint:evidence.fingerprint});
  taken.add(norm);accepted.push({p,question});out({outcome:'accepted',message:'Accepted. Visitors get this reply straight away.'});
 }
 let version=Number(current.instant_reply_version)||0;
 if(accepted.length){
  // One write for the reply list, then the proposals, under the instant-replies lock (a transaction on the SQL store),
  // so a failure part-way rolls back both and nothing is shown as accepted.
  version++;
  await service.entities.Workspace.update(workspace.id,{instant_replies:replies,instant_reply_version:version});
  for(const {p,question} of accepted)await service.entities.ConversationProposal.update(p.id,{status:'accepted',accepted_reply:{question,answer:p.proposed_answer,at},reviewer:actor,reviewed_at:at,
   evidence_fingerprint:evidence.fingerprint,idempotency_key:key,revision:(Number(p.revision)||1)+1,audit:[...(p.audit||[]).slice(-30),{at,by:actor,action:'accepted'}]});
 }
 const response={results,accepted:accepted.length,failed:results.length-accepted.length,instant_reply_version:version};
 await writeIdempotent(service,workspace.id,'accept_quick_replies',key,response);
 return response;
 });
}

async function ownProposal(service:any,workspace:any,id:string){
 const p=id?await service.entities.ConversationProposal.get(String(id)).catch(()=>null):null;
 return p&&p.workspace_id===workspace.id?p:null;
}

// 2026.12.16 gaps: Create instant reply on a suggestion opens the Add instant reply form; saving it there is the
// business accepting that suggestion with its own wording. Only an open quick-reply suggestion of this workspace is
// read (another workspace's id reads as nothing). Called under the instant-replies lock by manageInstantReplies 'add'.
export async function openQuickReplyProposal(service:any,workspace:any,id:string){
 const p=await ownProposal(service,workspace,clean(id,80));
 return p&&p.type==='quick_reply'&&['ready','needs_answer'].includes(p.status)?p:null;
}
export async function acceptWrittenReply(service:any,p:any,{question,answer,actor}:{question:string,answer:string,actor:string}){
 const at=nowIso();
 return service.entities.ConversationProposal.update(p.id,{status:'accepted',accepted_reply:{question,answer,at},reviewer:actor,reviewed_at:at,snoozed_until:'',
  revision:(Number(p.revision)||1)+1,audit:[...(p.audit||[]).slice(-30),{at,by:actor,action:'accepted',via:'add_instant_reply'}]});
}
const err=(status:number,error:string,extra:any={})=>({status,error,...extra});

export async function supplyAnswer(service:any,workspace:any,{id,answer,expectedRevision,actor}:{id:string,answer:string,expectedRevision?:number,actor:string}){
 const p=await ownProposal(service,workspace,id);
 if(!p||p.type!=='quick_reply')return err(404,'This suggestion no longer exists. Refresh the list.');
 if(Number.isInteger(expectedRevision)&&expectedRevision!==(Number(p.revision)||1))return err(409,'This suggestion changed since you opened it. Refresh and try again.');
 if(['accepted','dismissed'].includes(p.status))return err(400,'Only an open suggestion can be given an answer.');
 const text=String(answer||'').trim();
 if(text.length<2)return err(400,'Write the answer visitors should receive.');
 if(text.length>INSTANT_REPLY_LIMITS.answer)return err(400,'Keep the answer under '+INSTANT_REPLY_LIMITS.answer+' characters.');
 const at=nowIso();const question=clean(p.canonical_intent||p.title,300);
 // The draft holds the question and the business's answer, so once approved it is evidence for exactly this reply.
 const draft:any=await createKnowledgeDraft(service,workspace,{title:'Answer: '+question.slice(0,100),text:question+'\n'+text,
  provenance:{kind:'quick_reply_proposal',proposal_id:p.id,by:actor,at}});
 const source=draft?.source||draft;const sourceId=String(source?.id||draft?.sources?.[0]?.id||'');
 const updated=await service.entities.ConversationProposal.update(p.id,{proposed_answer:text,answer_origin:'business',status:'needs_answer',
  supplied_facts:[...(p.supplied_facts||[]),{source_id:sourceId,at,by:actor,approved:false}],
  missing_facts:[{question,reason:'Waiting for you to approve the answer you supplied on the Knowledge page.'}],
  revision:(Number(p.revision)||1)+1,audit:[...(p.audit||[]).slice(-30),{at,by:actor,action:'answer_supplied'}]});
 return {ok:true,proposal:publicProposal(updated),source_id:sourceId,message:'Added to your knowledge as a draft. Approve it on the Knowledge page and this suggestion becomes ready to accept.'};
}

export async function changeProposal(service:any,workspace:any,{id,action,expectedRevision,actor,answer,aliases,title,days}:{id:string,action:'edit'|'dismiss'|'restore'|'snooze'|'unsnooze',expectedRevision?:number,actor:string,answer?:string,aliases?:string[],title?:string,days?:number}){
 const p=await ownProposal(service,workspace,id);
 if(!p)return err(404,'This suggestion no longer exists. Refresh the list.');
 if(!Number.isInteger(expectedRevision)||expectedRevision!==(Number(p.revision)||1))return err(409,'This suggestion changed since you opened it. Refresh and try again.',{revision:Number(p.revision)||1});
 const at=nowIso();let patch:any;
 if(action==='snooze'){
  if(!['ready','needs_answer'].includes(p.status))return err(400,'Only an open suggestion can be snoozed.');
  const span=SNOOZE_DAYS.includes(Number(days))?Number(days):SNOOZE_DAYS[0];
  patch={snoozed_until:new Date(Date.now()+span*86_400_000).toISOString()};
 }else if(action==='unsnooze'){
  if(!snoozed(p))return err(400,'This suggestion is not snoozed.');
  patch={snoozed_until:''};
 }else if(action==='dismiss'){
  if(['accepted','drafted'].includes(p.status))return err(400,'This suggestion has already been used.');
  if(p.status==='dismissed')return err(400,'Already dismissed.');
  patch={status:'dismissed',prior_status:p.status,dismissed_count:Number(p.distinct_count)||0};
 }else if(action==='restore'){
  if(p.status!=='dismissed')return err(400,'Only a dismissed suggestion can be restored.');
  patch={status:p.prior_status&&p.prior_status!=='dismissed'?p.prior_status:(p.type==='flow'||p.proposed_answer)&&!(p.missing_facts||[]).length?'ready':'needs_answer'};
 }else{
  if(['accepted','drafted','dismissed'].includes(p.status))return err(400,'Only an open suggestion can be edited.');
  patch={};
  if(title!==undefined){const t=clean(title,200);if(t.length<2)return err(400,'Give the suggestion a title.');patch.title=t;}
  if(aliases!==undefined){if(!Array.isArray(aliases))return err(400,'Other wordings must be a list.');patch.aliases=[...new Set(aliases.map(a=>clean(a,300)).filter(Boolean))].slice(0,20);}
  if(answer!==undefined&&p.type==='quick_reply'){
   const text=String(answer||'').trim();
   if(text.length<2||text.length>INSTANT_REPLY_LIMITS.answer)return err(400,'Write an answer of up to '+INSTANT_REPLY_LIMITS.answer+' characters.');
   const known=await approvedKnowledge(service,workspace);const check=claimCheck(text,known.text);
   if(!check.ok)return err(400,checkMessage(check),{unsupported:[...check.figures,...check.claims]});
   // An edited answer must still be backed by approved knowledge it can cite.
   const refs=(p.knowledge_refs||[]).filter((r:any)=>known.sourceIds.has(r.source_id));
   if(!refs.length)return err(400,'This suggestion has no approved knowledge behind it yet. Use Supply answer instead.');
   patch.proposed_answer=text;patch.answer_origin='business_edit';patch.status='ready';patch.missing_facts=[];
  }
  if(!Object.keys(patch).length)return err(400,'Nothing to change.');
 }
 const updated=await service.entities.ConversationProposal.update(p.id,{...patch,revision:(Number(p.revision)||1)+1,audit:[...(p.audit||[]).slice(-30),{at,by:actor,action:{edit:'edited',dismiss:'dismissed',restore:'restored',snooze:'snoozed',unsnooze:'woken'}[action]}]});
 return {ok:true,proposal:publicProposal(updated),...(action==='snooze'?{message:'Snoozed until '+new Date(patch.snoozed_until).toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'Europe/London'})+'.'}:action==='unsnooze'?{message:'Back in your open suggestions.'}:{})};
}

// ---------- flows ----------
export const activeReplyIds=(workspace:any)=>new Set<string>(instantReplies(workspace).filter(r=>r.proposal_id&&['confirmed','edited'].includes(r.status)).map(r=>r.proposal_id!));
// Applies one flow proposal to a graph: new steps are added (existing steps gain the extra wordings), only the first
// step becomes an entry route, and the observed moves become connections. Linked quick replies are recorded on the
// entry step so the runtime can enter the flow from an accepted reply's question or aliases.
export function patchGraph(graph:any,proposal:any,{sourceIds=new Set<string>(),activeReplyIds}:{sourceIds?:Set<string>,activeReplyIds?:Set<string>}={}){
 const patch=proposal?.graph_patch||{};const items=Array.isArray(patch.items)?patch.items:[];
 if(!items.length)return {graph,valid:false,errors:['This suggestion has no steps.'],added:{nodes:[],edges:[]}};
 const before=new Set<string>((graph?.nodes||[]).map((n:any)=>n.id));const routesBefore=new Set<string>((graph?.routes||[]).map((r:any)=>r.id));
 const applied=applyChangeSet(graph,items.map((i:any)=>({...i,phrases:i.phrases||[],example_responses:i.example_responses||[],follow_up_concepts:i.follow_up_concepts||[]})),{sourceIds});
 const next=applied.graph;next.edges=Array.isArray(next.edges)?next.edges:[];
 next.routes=(next.routes||[]).filter((r:any)=>routesBefore.has(r.id)||r.entry===patch.entry||before.has(r.entry));
 const ids=new Set<string>(next.nodes.map((n:any)=>n.id));const addedEdges:string[]=[];
 for(const edge of Array.isArray(patch.edges)?patch.edges:[]){
  if(!ids.has(edge.from)||!ids.has(edge.to)||next.edges.some((e:any)=>e.id===edge.id||(e.from===edge.from&&e.to===edge.to)))continue;
  next.edges.push({id:edge.id,from:edge.from,to:edge.to,priority:Number(edge.priority)||100,on:edge.on||'visitor_input'});addedEdges.push(edge.id);
 }
 const entry=next.nodes.find((n:any)=>n.id===patch.entry);
 if(entry){
  entry.aliases=[...new Set([...(entry.aliases||[]),...(proposal.aliases||[])].map((a:any)=>clean(a,300)).filter(Boolean))].slice(0,20);
  // Only quick replies that are live now are linked; publication is blocked if a linked reply is later removed (FLOW-02d).
  const linked=(proposal.linked_reply_ids||[]).filter((id:string)=>!activeReplyIds||activeReplyIds.has(id));
  entry.linked_reply_ids=[...new Set([...(entry.linked_reply_ids||[]),...linked])].slice(0,20);
  entry.proposal_id=proposal.id;
 }
 const check=validateGraph(next,{sourceIds});
 return {graph:next,valid:check.valid,errors:check.errors,added:{nodes:next.nodes.filter((n:any)=>!before.has(n.id)).map((n:any)=>n.id),edges:addedEdges},entry:patch.entry};
}

export function previewFlow(graph:any,proposal:any,known:{sourceIds:Set<string>,activeReplyIds?:Set<string>}){
 const result=patchGraph(graph,proposal,known);
 return {valid:result.valid,errors:result.errors,added:result.added,entry:result.entry,graph:result.graph,ambiguities:proposal.ambiguities||[],missing_facts:proposal.missing_facts||[]};
}

export function simulateFlow(graph:any,proposal:any,known:{sourceIds:Set<string>,sources:any[],chunks:any[],activeReplyIds?:Set<string>},messages?:string[]){
 const result=patchGraph(graph,proposal,known);
 const steps=(proposal.graph_patch?.items||[]).map((i:any)=>String(i.phrases?.[0]||i.label||''));
 const said=Array.isArray(messages)&&messages.length?messages.map(m=>String(m||'').slice(0,1200)).slice(0,20):steps;
 const run=simulate(result.graph,said,{sources:known.sources,chunks:known.chunks});
 const nodes=new Set((proposal.graph_patch?.items||[]).map((i:any)=>i.node));
 return {...run,valid:result.valid,errors:result.errors,reached:run.steps.filter((s:any)=>nodes.has(s.node)).length,expected:steps.length,writes:false};
}

// Approve into the draft. The caller holds the Conversation Web draft lock and has checked the revision.
export async function applyFlowProposals(service:any,workspace:any,{record,graph,revision,ids,actor,known,saveDraftGraph}:{record:any,graph:any,revision:number,ids:string[],actor:string,known:{sourceIds:Set<string>,activeReplyIds?:Set<string>},saveDraftGraph:(service:any,record:any,graph:any,revision:number)=>Promise<any>}){
 const wanted=[...new Set((Array.isArray(ids)?ids:[]).map(String))].slice(0,20);
 const all=await allProposals(service,workspace.id,'flow');const byId=new Map(all.map((p:any)=>[p.id,p]));
 let working=graph;const results:any[]=[];const drafted:any[]=[];
 for(const id of wanted){
  const p:any=byId.get(id);const out=(r:any)=>results.push({id,title:p?.title||'',...r});
  if(!p){out(fail('not_found','This suggestion no longer exists. Refresh the list.'));continue;}
  if(p.status==='drafted'){out(fail('already_drafted','Already in your draft.'));continue;}
  if(p.status==='dismissed'){out(fail('dismissed','This suggestion was dismissed. Restore it first.'));continue;}
  if(p.status!=='ready'){out(fail('needs_answer','This suggestion is not ready.'));continue;}
  const result=patchGraph(working,p,known);
  if(!result.valid){out({...fail('invalid','Adding this would make your draft invalid.'),errors:result.errors.slice(0,5)});continue;}
  if(!result.added.nodes.length&&!result.added.edges.length){out(fail('duplicate','Your draft already has these steps.'));continue;}
  working=result.graph;drafted.push(p);out({outcome:'drafted',message:'Added to your draft. Review it, then publish when ready.',added:result.added});
 }
 if(!drafted.length)return {results,drafted:0,revision,graph};
 const at=nowIso(),next=revision+1;
 await saveDraftGraph(service,record,working,next);
 await service.entities.BDConfigVersion.update(record.id,{conversation_web_edited_by:actor,conversation_web_approval:null});
 for(const p of drafted)await service.entities.ConversationProposal.update(p.id,{status:'drafted',draft_revision:next,base_revision:revision,reviewer:actor,reviewed_at:at,
  revision:(Number(p.revision)||1)+1,audit:[...(p.audit||[]).slice(-30),{at,by:actor,action:'drafted'}]});
 return {results,drafted:drafted.length,revision:next,graph:working};
}

// The editor's own save, when it was opened from proposals: those proposals are marked as drafted at that revision.
export async function markDrafted(service:any,workspace:any,ids:any,{revision,actor}:{revision:number,actor:string}){
 if(!Array.isArray(ids)||!ids.length)return 0;let n=0;const at=nowIso();
 for(const id of ids.slice(0,20)){
  const p=await ownProposal(service,workspace,String(id));
  if(!p||p.type!=='flow'||!['ready'].includes(p.status))continue;
  await service.entities.ConversationProposal.update(p.id,{status:'drafted',draft_revision:revision,reviewer:actor,reviewed_at:at,revision:(Number(p.revision)||1)+1,audit:[...(p.audit||[]).slice(-30),{at,by:actor,action:'drafted_in_editor'}]});n++;
 }
 return n;
}

export const proposalDigest=(value:any)=>createHash('sha256').update(JSON.stringify(value??null)).digest('hex').slice(0,16);
