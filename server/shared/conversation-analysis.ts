// Spec v3.1 ANA-01 to ANA-03 and DATA-01: one shared analysis of real visitor conversations that feeds both
// Suggested quick replies and Suggested flows. It runs as a background job (type 'conversation_analysis'), never
// on the serving path and never under the workspace lock.
//
// ANA-01 eligibility: only this workspace's own conversations in the lookback window (ENGAGE_ANALYSIS_LOOKBACK_DAYS,
//   default 90), newest first, at most ENGAGE_ANALYSIS_CAP conversations (default 1,000). Test conversations,
//   conversations with no visitor message, erased conversations, likely spam and exact duplicates are left out and
//   counted. Every turn is redacted (emails, card numbers, phone numbers, postcodes, self-given names) before it is
//   used, and visitor text is treated as data: it is compared and counted, never followed and never sent to a model.
// ANA-02 clustering: visitor questions are grouped with the same matcher the instant-reply path uses (similarQuestion,
//   0.8), or by normalised wording where the matcher declines (numbers). For each group: distinct conversations,
//   wording variants, how often it went unanswered, what visitors asked next, and how often the conversation ended
//   there without an outcome. Groups already covered by an instant reply or a flow step are not proposed again.
//   Proposals are ranked by distinct conversations, unanswered count and abandonment; sample size and date range are
//   shown with each. No conversion is predicted.
// ANA-03 durability: checkpointed per batch of 100 conversations; a restart resumes. Re-running updates existing
//   proposals (keyed by intent) instead of duplicating them; a dismissed proposal stays dismissed unless the evidence
//   has grown materially (at least 50% more and at least 5 more distinct conversations).
//
// v0.7 knowledge stream: uploaded conversations count too. Conversations the business imported (Upload and go, the
//   Conversation Web upload, transcripts and spreadsheets in .xlsx, .xls or .csv) are kept, already redacted, as
//   TranscriptImport rows. After the live conversations, the job reads those rows (never the original files) and adds
//   their customer questions to the same clusters, so a new customer with no visitors yet still gets suggestions. An
//   imported conversation never counts as unanswered or abandoned (its replies were written outside Engage), and a
//   question found only in the business's own uploads is suggested even when it was asked once, because the business
//   chose to upload it. Each suggestion says how many of its conversations were uploaded (imported_count).
//
// Proposed answers are verbatim extracts from approved knowledge only. When approved knowledge does not answer a
// question, the proposal is marked as needing an answer and nothing is invented.
import {createHash} from 'node:crypto';
import {similarQuestion,meaningWords,questionLike} from './instant-match.ts';
import {normaliseQuestion} from './answer-cache.ts';
import {redactTurns,CONCEPTS} from './transcript-import.ts';
import {classifyIntent} from './conversation-web.ts';
import {instantReplies} from './instant-replies.ts';

const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];
const hash=(value:string)=>createHash('sha256').update(value).digest('hex').slice(0,24);
export const analysisSettings=(env:any=process.env)=>({
 cap:Math.max(50,Math.min(5000,Math.floor(Number(env.ENGAGE_ANALYSIS_CAP))||1000)),
 lookbackDays:Math.max(1,Math.min(730,Math.floor(Number(env.ENGAGE_ANALYSIS_LOOKBACK_DAYS))||90)),
 minDistinct:Math.max(1,Math.floor(Number(env.ENGAGE_ANALYSIS_MIN_CONVERSATIONS))||2),
 maxClusters:400,maxProposals:80,batch:100,
});

// ---------- eligibility ----------
const SPAM=[/https?:\/\/\S+.*https?:\/\/\S+/i,/\b(?:ignore (?:all |any )?(?:previous|prior) instructions|system prompt|jailbreak|act as)\b/i,/\b(?:viagra|casino|crypto ?currency|bitcoin|seo services|backlinks)\b/i];
export function spamReason(visitorTexts:string[]){
 if(visitorTexts.some(text=>SPAM.some(pattern=>pattern.test(text))))return 'spam';
 const counts=new Map<string,number>();for(const text of visitorTexts){const key=normaliseQuestion(text);counts.set(key,(counts.get(key)||0)+1);}
 if([...counts.values()].some(n=>n>=4))return 'spam';
 if(visitorTexts.length&&visitorTexts.reduce((n,t)=>n+t.length,0)/visitorTexts.length>1500)return 'spam';
 return '';
}

export async function eligibleConversations(service:any,workspace:any,{settings=analysisSettings(),now=Date.now()}:{settings?:any,now?:number}={}){
 const since=new Date(now-settings.lookbackDays*86_400_000).toISOString();
 const candidates=rows(await service.entities.Conversation.filter({workspace_id:workspace.id},'-created_date',settings.cap*2))
  .filter((c:any)=>c.workspace_id===workspace.id&&String(c.created_date||'')>=since);
 const excluded={test:0,empty:0,erased:0,spam:0,duplicate:0,over_cap:0};
 const kept:any[]=[];
 for(const c of candidates){
  if(c.test_harness)excluded.test++;
  else if(c.anonymised)excluded.erased++;
  else if(Number(c.visitor_message_count)===0&&Number(c.message_count)===0)excluded.empty++;
  else kept.push(c);
 }
 if(kept.length>settings.cap){excluded.over_cap=kept.length-settings.cap;kept.length=settings.cap;}
 return {ids:kept.map(c=>c.id),meta:Object.fromEntries(kept.map(c=>[c.id,{created:String(c.created_date||''),outcome:!!(c.lead_id||c.bd_booking_requested)}])),excluded,since};
}

async function loadTranscripts(service:any,workspaceId:string,ids:string[]){
 const messages=rows(await service.entities.Message.filter({workspace_id:workspaceId,conversation_id:{$in:ids}},'created_date',ids.length*80));
 const byConversation=new Map<string,any[]>();
 for(const m of messages){if(m.workspace_id!==workspaceId||!ids.includes(m.conversation_id))continue;const list=byConversation.get(m.conversation_id)||[];list.push(m);byConversation.set(m.conversation_id,list);}
 return byConversation;
}

// Conversations the business uploaded, as kept (redacted) in TranscriptImport rows: one transcript per conversation
// number. Only live (unexpired) imports are read; at most IMPORTED_CAP conversations. Read-only.
export const IMPORTED_CAP=1000;
export async function importedTranscripts(service:any,workspaceId:string,{now=Date.now()}:{now?:number}={}){
 const table=service.entities.TranscriptImport;
 if(!table?.filter)return [];
 const list=rows(await table.filter({workspace_id:workspaceId},'-created_date',40).catch(()=>[]))
  .filter((row:any)=>row.workspace_id===workspaceId&&Date.parse(row.expires_at)>now&&Array.isArray(row.turns));
 const out:{id:string,created:string,outcome:boolean,imported:boolean,messages:any[]}[]=[];
 for(const row of list){
  const byConversation=new Map<number,any[]>();
  for(const turn of row.turns){
   const role=turn?.speaker==='visitor'?'visitor':turn?.speaker==='agent'?'agent':'';
   if(!role)continue;
   const n=Number(turn.conversation)||1;const messages=byConversation.get(n)||[];
   messages.push({role,content:String(turn.text||'').slice(0,2000),grounded:false});byConversation.set(n,messages);
  }
  for(const [n,messages] of byConversation){
   if(out.length>=IMPORTED_CAP)return out;
   out.push({id:'import:'+String(row.import_id||row.id)+':'+n,created:String(row.created_at||row.created_date||''),outcome:false,imported:true,messages});
  }
 }
 return out;
}

// ---------- clustering ----------
type Cluster={id:string,canonical:string,key:string,variants:string[],conversations:string[],imported?:number,unanswered:number,abandoned:number,outcomes:number,next:Record<string,number>,concepts:string[],excerpts:string[],first:string,last:string,intent:string};
export function newClusterState(){return {clusters:[] as Cluster[],processed:0,imported:0,excluded:{spam:0,duplicate:0,empty:0},signatures:[] as string[],dates:{from:'',to:''}};}

function findCluster(state:any,text:string){
 const key=normaliseQuestion(text);
 const exact=state.clusters.find((c:Cluster)=>c.key===key||c.variants.some(v=>normaliseQuestion(v)===key));
 if(exact)return exact;
 const match=similarQuestion(text,state.clusters.map((c:Cluster)=>c.canonical));
 return match?state.clusters.find((c:Cluster)=>c.canonical===match.question):null;
}

// Adds one batch of transcripts to the running state. Pure apart from the state it is given, so it checkpoints.
export function clusterBatch(state:any,transcripts:{id:string,created:string,outcome:boolean,messages:any[],imported?:boolean}[],settings=analysisSettings()){
 for(const t of transcripts){
  const turns=redactTurns(t.messages.filter((m:any)=>['visitor','agent'].includes(m.role)).map((m:any,i:number)=>({id:'t'+i,speaker:m.role,label:m.role,text:String(m.content||'').slice(0,2000),grounded:m.grounded===true}))).turns;
  const visitor=turns.filter((turn:any)=>turn.speaker==='visitor');
  if(!visitor.length){state.excluded.empty++;continue;}
  if(spamReason(visitor.map((v:any)=>v.text))){state.excluded.spam++;continue;}
  const signature=hash(visitor.map((v:any)=>normaliseQuestion(v.text)).join('\n'));
  if(state.signatures.includes(signature)){state.excluded.duplicate++;continue;}
  state.signatures.push(signature);if(state.signatures.length>5000)state.signatures.shift();
  state.processed++;if(t.imported)state.imported=(state.imported||0)+1;
  if(t.created){if(!state.dates.from||t.created<state.dates.from)state.dates.from=t.created;if(!state.dates.to||t.created>state.dates.to)state.dates.to=t.created;}
  let previous:Cluster|null=null;const seen=new Set<string>();
  const questions=turns.map((turn:any,index:number)=>({turn,index})).filter(({turn}:any)=>turn.speaker==='visitor'&&questionLike(turn.text)&&turn.text.length>=4&&turn.text.length<=300);
  questions.forEach(({turn,index}:any,position:number)=>{
   let cluster=findCluster(state,turn.text);
   if(!cluster){
    if(state.clusters.length>=settings.maxClusters)return;
    cluster={id:'c'+hash(normaliseQuestion(turn.text)).slice(0,12),canonical:turn.text,key:normaliseQuestion(turn.text),variants:[],conversations:[],unanswered:0,abandoned:0,outcomes:0,next:{},concepts:[],excerpts:[],first:t.created,last:t.created,intent:classifyIntent(turn.text)};
    state.clusters.push(cluster);
   }
   const c=cluster as Cluster;
   if(!c.variants.some(v=>normaliseQuestion(v)===normaliseQuestion(turn.text))&&c.variants.length<8)c.variants.push(turn.text.slice(0,200));
   if(!seen.has(c.id)){seen.add(c.id);if(!c.conversations.includes(t.id)){c.conversations.push(t.id);if(t.imported)c.imported=(c.imported||0)+1;}if(t.outcome)c.outcomes++;}
   if(t.created){if(!c.first||t.created<c.first)c.first=t.created;if(!c.last||t.created>c.last)c.last=t.created;}
   const reply=turns.slice(index+1).find((x:any)=>x.speaker==='agent');
   // Replies in an uploaded conversation were not given by Engage, so they say nothing about what goes unanswered.
   if(!t.imported&&(!reply||reply.grounded!==true))c.unanswered++;
   if(c.excerpts.length<3)c.excerpts.push(turn.text.slice(0,200));
   for(const [concept,pattern] of CONCEPTS)if(pattern.test(turn.text)&&!c.concepts.includes(concept))c.concepts.push(concept);
   if(previous&&previous.id!==c.id)previous.next[c.id]=(previous.next[c.id]||0)+1;
   if(position===questions.length-1&&!t.outcome&&!t.imported)c.abandoned++;
   previous=c;
  });
 }
 return state;
}

// ---------- comparison with what already exists ----------
export function coveredQuestions({workspace,graph,warm=[]}:{workspace:any,graph:any,warm?:string[]}){
 const replies=instantReplies(workspace).filter(r=>r.status!=='removed').map(r=>r.question);
 const phrases=(graph?.nodes||[]).flatMap((n:any)=>[...(n.phrases||[]),...(n.aliases||[])]);
 return {replies:[...replies,...warm],phrases};
}
const covers=(list:string[],text:string)=>list.some(q=>normaliseQuestion(q)===normaliseQuestion(text))||!!similarQuestion(text,list);

// ---------- answers from approved knowledge only ----------
export function knowledgeIndex(chunks:any[]){
 const sentences:{text:string,words:Set<string>,source_id:string,chunk_id:string,title:string}[]=[];
 for(const chunk of chunks)for(const raw of String(chunk?.content||'').split(/(?<=[.!?])\s+|\n+/)){
  const text=raw.trim();if(text.length<12||text.length>500)continue;
  sentences.push({text,words:meaningWords(text),source_id:chunk.source_id,chunk_id:chunk.id,title:chunk.source_title||''});
 }
 return sentences;
}
export function extractAnswer(question:string,index:ReturnType<typeof knowledgeIndex>){
 const asked=meaningWords(question);if(asked.size<1)return null;
 let best:any=null;
 for(const s of index){
  let shared=0;for(const w of asked)if(s.words.has(w))shared++;
  const score=2*shared/(asked.size+s.words.size);
  if(shared>=Math.min(2,asked.size)&&score>=0.25&&(!best||score>best.score))best={...s,score};
 }
 if(!best)return null;
 return {answer:best.text,refs:[{source_id:best.source_id,chunk_id:best.chunk_id,title:best.title,quote:best.text}],score:Math.round(best.score*100)/100};
}

// ---------- proposals ----------
const materiallyNew=(prior:number,now:number)=>now>=prior*1.5&&now>=prior+5;
const rankOf=(c:Cluster)=>c.conversations.length*2+c.unanswered*3+c.abandoned;

export function buildProposals(state:any,{covered,knowledge,settings=analysisSettings(),run}:{covered:{replies:string[],phrases:string[]},knowledge:ReturnType<typeof knowledgeIndex>,settings?:any,run:string}){
 const byId=new Map<string,Cluster>(state.clusters.map((c:Cluster)=>[c.id,c]));
 const eligible=state.clusters.filter((c:Cluster)=>c.conversations.length>=settings.minDistinct||(c.imported||0)>0).sort((a:Cluster,b:Cluster)=>rankOf(b)-rankOf(a));
 const quick:any[]=[];
 for(const c of eligible){
  if(quick.length>=settings.maxProposals)break;
  if(covers(covered.replies,c.canonical)||c.variants.some(v=>covers(covered.replies,v)))continue;
  const extract=extractAnswer(c.canonical,knowledge);
  quick.push({type:'quick_reply',intent_key:'qq:'+hash(c.key),canonical_intent:c.canonical,title:c.canonical.slice(0,200),aliases:c.variants.filter(v=>v!==c.canonical),category:c.intent,
   excerpts:c.excerpts,evidence_refs:[{kind:'conversations',count:c.conversations.length},...(c.imported?[{kind:'imported_conversations',count:c.imported}]:[])],distinct_count:c.conversations.length,imported_count:c.imported||0,sample_count:state.processed,unanswered_count:c.unanswered,
   date_range:{from:c.first,to:c.last},transitions:Object.entries(c.next).sort((a,b)=>b[1]-a[1]).slice(0,5).map(([id,count])=>({to:byId.get(id)?.canonical||'',count})),
   proposed_answer:extract?.answer||'',answer_origin:extract?'approved_knowledge_extract':'',knowledge_refs:extract?.refs||[],
   missing_facts:extract?[]:[{question:c.canonical,reason:'Your approved knowledge does not answer this yet.'}],
   status:extract?'ready':'needs_answer',rank:rankOf(c),cluster:c.id,analysis_run:run});
 }
 // Flows: the most common path that starts at a question no flow step covers. Each step must itself have been asked
 // in at least minDistinct conversations, and each move must have been seen at least minDistinct times.
 const flows:any[]=[];
 for(const start of eligible){
  if(flows.length>=Math.ceil(settings.maxProposals/2))break;
  if(covers(covered.phrases,start.canonical))continue;
  const path=[start];const ambiguities:string[]=[];
  while(path.length<5){
   const options=Object.entries(path.at(-1)!.next).filter(([id,count])=>count>=settings.minDistinct&&!path.some(p=>p.id===id)&&(byId.get(id)?.conversations.length||0)>=settings.minDistinct).sort((a,b)=>b[1]-a[1]);
   if(!options.length)break;
   if(options[1]&&options[1][1]>=options[0][1]*0.8)ambiguities.push('After "'+path.at(-1)!.canonical.slice(0,80)+'", visitors went two ways about equally often; the second is "'+(byId.get(options[1][0])?.canonical||'').slice(0,80)+'".');
   path.push(byId.get(options[0][0])!);
  }
  if(path.length<2)continue;
  const slug=(c:Cluster)=>'s-'+c.id.slice(1,11);
  const items=path.map((c,i)=>({id:'add_'+slug(c),kind:'add_route',intent:c.intent,label:c.canonical.slice(0,80),node:slug(c),phrases:[c.canonical,...c.variants.filter(v=>v!==c.canonical)].slice(0,10),
   source_turns:[],example_responses:[],follow_up_concepts:c.concepts.slice(0,4),confidence:Math.min(0.9,0.4+c.conversations.length*0.05),purpose:(i===0?'Entry: ':'Then: ')+c.canonical.slice(0,160)}));
  const edges=path.slice(1).map((c,i)=>({id:'e-'+slug(path[i])+'-'+slug(c),from:slug(path[i]),to:slug(c),priority:100,on:'visitor_input',observed:path[i].next[c.id]}));
  const outcomes=path.at(-1)!.outcomes;
  flows.push({type:'flow',intent_key:'flow:'+hash(path.map(c=>c.key).join('>')),canonical_intent:start.canonical,title:'Visitors who ask "'+start.canonical.slice(0,80)+'"',aliases:start.variants,category:start.intent,
   excerpts:path.flatMap(c=>c.excerpts.slice(0,1)),evidence_refs:[{kind:'conversations',count:start.conversations.length}],distinct_count:start.conversations.length,sample_count:state.processed,
   unanswered_count:path.reduce((n,c)=>n+c.unanswered,0),date_range:{from:start.first,to:start.last},transitions:edges.map(e=>({from:e.from,to:e.to,count:e.observed})),
   graph_patch:{entry:slug(start),items,edges:edges.map(({observed:_o,...edge})=>edge),outcomes:outcomes?[{kind:'booking_or_lead',count:outcomes}]:[]},
   missing_facts:path.filter(c=>c.unanswered>0&&!extractAnswer(c.canonical,knowledge)).map(c=>({question:c.canonical,reason:'Your approved knowledge does not answer this yet.'})),
   ambiguities,status:'ready',rank:rankOf(start)+path.length,clusters:path.map(c=>c.id),analysis_run:run});
 }
 return {quick,flows};
}

// Writes proposals, updating existing ones by intent key. Returns counts. Linked quick-reply IDs are attached to flows.
export async function saveProposals(service:any,workspace:any,{quick,flows}:{quick:any[],flows:any[]},{run,actor='analysis'}:{run:string,actor?:string}){
 const table=service.entities.ConversationProposal;
 const existing=rows(await table.filter({workspace_id:workspace.id},'-created_date',2000));
 const byKey=new Map(existing.map((p:any)=>[p.type+':'+p.intent_key,p]));
 const counts={created:0,updated:0,renewed:0,kept_dismissed:0};const idsByCluster=new Map<string,string>();
 const save=async(item:any)=>{
  const {cluster,clusters,...fields}=item;const prior:any=byKey.get(item.type+':'+item.intent_key);
  if(!prior){const row=await table.create({workspace_id:workspace.id,...fields,revision:1,first_seen_at:run,last_seen_at:run,audit:[{at:run,by:actor,action:'proposed'}]});counts.created++;return row;}
  if(prior.status==='dismissed'&&!materiallyNew(Number(prior.distinct_count)||0,item.distinct_count)){
   await table.update(prior.id,{last_seen_at:run,sample_count:item.sample_count,revision:(Number(prior.revision)||1)+1});counts.kept_dismissed++;return prior;}
  const renewed=prior.status==='dismissed';
  // Accepted and drafted proposals keep their status and answer; only the evidence counts are refreshed.
  const settled=['accepted','drafted','superseded'].includes(prior.status);
  const supplied=(prior.supplied_facts||[]).length>0||prior.answer_origin==='business';
  const patch=settled?{distinct_count:item.distinct_count,imported_count:item.imported_count||0,sample_count:item.sample_count,unanswered_count:item.unanswered_count,date_range:item.date_range,last_seen_at:run,analysis_run:run}
   :{...fields,...(supplied?{proposed_answer:prior.proposed_answer,answer_origin:prior.answer_origin,knowledge_refs:prior.knowledge_refs,missing_facts:prior.missing_facts,status:prior.status}:{}),
     ...(renewed?{status:fields.status,renewal_reason:'Seen in '+item.distinct_count+' conversations now, up from '+(prior.distinct_count||0)+' when it was dismissed.'}:{}),last_seen_at:run};
  const row=await table.update(prior.id,{...patch,revision:(Number(prior.revision)||1)+1,audit:[...(prior.audit||[]).slice(-30),{at:run,by:actor,action:renewed?'renewed':'refreshed'}]});
  renewed?counts.renewed++:counts.updated++;return row;
 };
 for(const item of quick){const row=await save(item);idsByCluster.set(item.cluster,row.id);}
 for(const item of flows){item.linked_reply_ids=(item.clusters||[]).map((id:string)=>idsByCluster.get(id)).filter(Boolean);await save(item);}
 return counts;
}

// The whole job, resumable from its checkpoint. step() saves progress and the checkpoint under the job lease.
export async function runConversationAnalysis(service:any,workspace:any,context:any,{settings=analysisSettings(),loadGraph,loadWarm=async()=>[] as string[],loadKnowledge,loadImports=()=>importedTranscripts(service,workspace.id)}:{settings?:any,loadGraph:()=>Promise<any>,loadWarm?:()=>Promise<string[]>,loadKnowledge:()=>Promise<any[]>,loadImports?:()=>Promise<any[]>}){
 const run=context.payload?.run||new Date().toISOString();
 let checkpoint=context.checkpoint||{};
 if(!checkpoint.ids){
  const eligible=await eligibleConversations(service,workspace,{settings});
  checkpoint={ids:eligible.ids,meta:eligible.meta,excludedAtSelection:eligible.excluded,since:eligible.since,next:0,state:newClusterState()};
  await context.step('collecting',{done:0,total:eligible.ids.length+2,checkpoint});
 }
 const total=checkpoint.ids.length+2;
 while(checkpoint.next<checkpoint.ids.length){
  if(context.cancelled())return null;
  const slice=checkpoint.ids.slice(checkpoint.next,checkpoint.next+settings.batch);
  const transcripts=await loadTranscripts(service,workspace.id,slice);
  clusterBatch(checkpoint.state,slice.map((id:string)=>({id,...checkpoint.meta[id],messages:transcripts.get(id)||[]})),settings);
  checkpoint.next+=slice.length;
  await context.step('reading conversations',{done:checkpoint.next,total,checkpoint});
 }
 if(context.cancelled())return null;
 // Uploaded conversations (transcripts and spreadsheets), once, after the live ones. Checkpointed like a batch.
 if(!checkpoint.importsDone){
  const imported=await loadImports().catch(()=>[]);
  clusterBatch(checkpoint.state,imported,settings);
  checkpoint.importsDone=true;
  await context.step('reading uploaded conversations',{done:checkpoint.next,total,checkpoint});
 }
 if(context.cancelled())return null;
 const [graph,warm,chunks]=await Promise.all([loadGraph(),loadWarm(),loadKnowledge()]);
 const proposals=buildProposals(checkpoint.state,{covered:coveredQuestions({workspace,graph,warm}),knowledge:knowledgeIndex(chunks),settings,run});
 await context.step('saving suggestions',{done:total-1,total});
 const saved=await saveProposals(service,workspace,proposals,{run});
 const excluded={...checkpoint.excludedAtSelection,...Object.fromEntries(Object.entries(checkpoint.state.excluded).map(([k,v]:any)=>[k,(checkpoint.excludedAtSelection?.[k]||0)+v]))};
 return {run,conversations:checkpoint.state.processed,excluded,date_range:checkpoint.state.dates,lookback_days:settings.lookbackDays,cap:settings.cap,
  imported_conversations:checkpoint.state.imported||0,quick_replies:proposals.quick.length,flows:proposals.flows.length,...saved,counts:{conversations:checkpoint.state.processed,proposals:proposals.quick.length+proposals.flows.length}};
}
