// Usage counts ("N hits this month") for the Instant replies, Knowledge and Conversation Web pages, and the dashboard's
// Most popular sources table. Computed on request from the agent replies already stored for one workspace and one
// Europe/London calendar month; nothing is estimated and no model is called.
//
// A hit is one agent reply (one visitor turn) in a real conversation in that month where the record was used to produce
// the answer. Each record counts at most once per turn.
//  - instant:   the reply was the answer-first instant reply (turn_trace.engine 'instant'), or Live said a reviewed reply
//               word for word without a lookup (turn_trace.answer_source 'instant', TDR testing 2026.12.09). A forced
//               spoken instant reply that was cancelled before it finished (turn_trace.instant_cancelled) is not counted.
//               The reply is identified by
//               turn_trace.instant_reply (a workspace-scoped digest of the reply's question, recorded from this release)
//               or, for earlier instant turns, by the Suggested quick reply it came from (turn_trace.proposal_id).
//  - knowledge: the source was evidence for the answer: turn_trace.evidence (source IDs; full path and instant path),
//               or, for typed Live replies recorded before source IDs were kept, Message.sources titles that name exactly
//               one of this workspace's sources. Earlier Live voice replies kept a running list of every source looked
//               up in the call, so they cannot be attributed to a turn and are not counted.
//  - flows:     the turn was answered on a Conversation Web route (turn_trace.route on the full path,
//               turn_trace.conversationWeb.route on the instant and Live paths).
// Left out: test conversations (test_harness), erased conversations (anonymised), and conversations whose visitor
// messages that month look like spam (the same rule the conversation analysis uses). Rehearsals and pre-answer warming
// write no messages, so they never appear.
import {normaliseQuestion,questionDigest} from './answer-cache.ts';
import {instantReplies,replyWordings} from './instant-replies.ts';
import {spamReason} from './conversation-analysis.ts';

export type UsageArea='instant'|'knowledge'|'flows';
export const USAGE_AREAS:UsageArea[]=['instant','knowledge','flows'];
export const USAGE_AREA_LABELS:Record<UsageArea,string>={instant:'Instant replies',flows:'Conversation Web',knowledge:'Knowledge'};
const MONTH=/^(\d{4})-(0[1-9]|1[0-2])$/;
const READ_CAP=50_000,PAGE=1000,IN_BATCH=500;
const rows=(value:any)=>Array.isArray(value)?value:value?.items||[];

// Same key as the front end's usageKey: lower case, trimmed, whitespace collapsed.
export const usageKey=(text:any)=>String(text||'').toLowerCase().replace(/\s+/g,' ').trim();

// The digest recorded on an instant turn for the reply that answered it. Content-free and scoped to the workspace.
export const instantReplyDigest=(workspaceId:string,question:string)=>questionDigest(String(workspaceId),normaliseQuestion(question));

export const validMonth=(month:any)=>{const m=MONTH.exec(String(month||''));return !!m&&Number(m[1])>=2000&&Number(m[1])<=2100;};

// The month the instant falls in on the Europe/London calendar, as 'YYYY-MM'.
export function londonMonth(at:Date=new Date()){
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit'}).formatToParts(at);
 return parts.find(p=>p.type==='year')!.value+'-'+parts.find(p=>p.type==='month')!.value;
}

// UTC instant of 00:00 Europe/London on the first day of the given month.
function londonMonthStart(year:number,month:number){
 const guess=Date.UTC(year,month-1,1);
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',hourCycle:'h23',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
  .formatToParts(new Date(guess)).map(p=>[p.type,p.value]));
 const local=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day),Number(parts.hour),Number(parts.minute));
 return new Date(guess-(local-guess));
}

// [from, to) as ISO strings for a 'YYYY-MM' Europe/London calendar month.
export function londonMonthRange(month:string){
 if(!validMonth(month))throw new Error('Choose a month as YYYY-MM.');
 const [year,mon]=month.split('-').map(Number);
 const from=londonMonthStart(year,mon),to=mon===12?londonMonthStart(year+1,1):londonMonthStart(year,mon+1);
 return {from:from.toISOString(),to:to.toISOString()};
}

// What one stored agent reply used, by area. Pure.
export function turnUses(message:any,{replyByDigest,replyByProposal,sourceByTitle}:{replyByDigest:Map<string,string>,replyByProposal:Map<string,string>,sourceByTitle:Map<string,string>}){
 const trace=message?.turn_trace;
 const out={instant:new Set<string>(),knowledge:new Set<string>(),flows:new Set<string>()};
 if(!trace||typeof trace!=='object')return out;
 if((trace.engine==='instant'||trace.answer_source==='instant')&&trace.instant_cancelled!==true){
  const question=(trace.instant_reply&&replyByDigest.get(String(trace.instant_reply)))||(trace.proposal_id&&replyByProposal.get(String(trace.proposal_id)))||'';
  if(question)out.instant.add(question);
 }
 const evidence=Array.isArray(trace.evidence)?trace.evidence:null;
 if(evidence)for(const id of evidence)if(typeof id==='string'&&id)out.knowledge.add(id);
 if(!evidence&&trace.engine==='live'&&trace.channel!=='voice')for(const title of Array.isArray(message.sources)?message.sources:[]){
  const id=sourceByTitle.get(String(title));if(id)out.knowledge.add(id);
 }
 const route=trace.conversationWeb?.route||trace.route;
 if(typeof route==='string'&&route)out.flows.add(route);
 return out;
}

async function readAll(entity:any,filter:any){
 const out:any[]=[];
 for(let skip=0;skip<READ_CAP;skip+=PAGE){const batch=rows(await entity.filter(filter,'id',PAGE,skip));out.push(...batch);if(batch.length<PAGE)return {rows:out,truncated:false};}
 return {rows:out,truncated:true};
}

async function readByIds(entity:any,workspaceId:string,ids:string[]){
 const out:any[]=[];
 for(let i=0;i<ids.length;i+=IN_BATCH){const part=ids.slice(i,i+IN_BATCH);out.push(...rows(await entity.filter({workspace_id:workspaceId,id:{$in:part}},'id',part.length)));}
 return out.filter(row=>row?.workspace_id===workspaceId);
}

// Route labels from this workspace's Conversation Web versions, newest first (a draft or older label fills a gap).
async function routeLabels(service:any,workspaceId:string){
 const versions=rows(await service.entities.BDConfigVersion.filter({workspace_id:workspaceId},'-version',50).catch(()=>[]));
 const labels=new Map<string,string>();
 for(const version of versions){if(version?.workspace_id!==workspaceId)continue;for(const route of version?.conversation_web?.routes||[])if(route?.id&&!labels.has(route.id))labels.set(String(route.id),String(route.label||route.id));}
 return labels;
}

// Counts for one workspace and month. Returns per-area maps keyed as the list pages expect, plus labels.
export async function usageHits(service:any,workspace:any,month:string){
 const {from,to}=londonMonthRange(month);
 const workspaceId=String(workspace.id);
 const messages=await readAll(service.entities.Message,{workspace_id:workspaceId,created_date:{$gte:from,$lt:to}});
 const byConversation=new Map<string,any[]>();
 for(const m of messages.rows){
  if(m?.workspace_id!==workspaceId||!m.conversation_id||m.created_date<from||m.created_date>=to)continue;
  const list=byConversation.get(m.conversation_id)||[];list.push(m);byConversation.set(m.conversation_id,list);
 }
 const conversations=await readByIds(service.entities.Conversation,workspaceId,[...byConversation.keys()]);
 const real=new Set<string>();
 for(const c of conversations){
  if(c.test_harness===true||c.anonymised)continue;
  const visitor=(byConversation.get(c.id)||[]).filter(m=>m.role==='visitor').map(m=>String(m.content||''));
  if(spamReason(visitor))continue;
  real.add(c.id);
 }
 const replies=instantReplies(workspace).filter(r=>r.status==='confirmed'||r.status==='edited');
 // 6.1.1: a reply whose question was changed on Edit keeps the uses recorded under its earlier wordings. A reply's
 // current question always wins over another reply's earlier wording.
 const replyByDigest=new Map([...replies.flatMap(r=>replyWordings(r).slice(1).map(q=>[instantReplyDigest(workspaceId,q),r.question] as [string,string])),
  ...replies.map(r=>[instantReplyDigest(workspaceId,r.question),r.question] as [string,string])]);
 const replyByProposal=new Map(replies.filter(r=>r.proposal_id).map(r=>[String(r.proposal_id),r.question]));
 const sources=(await readAll(service.entities.KnowledgeSource,{workspace_id:workspaceId})).rows.filter(s=>s?.workspace_id===workspaceId);
 const titleCount=new Map<string,number>();for(const s of sources)titleCount.set(String(s.title||''),(titleCount.get(String(s.title||''))||0)+1);
 const sourceByTitle=new Map(sources.filter(s=>s.title&&titleCount.get(String(s.title))===1).map(s=>[String(s.title),String(s.id)]));
 const hits:Record<UsageArea,Map<string,number>>={instant:new Map(),knowledge:new Map(),flows:new Map()};
 for(const [conversationId,list] of byConversation){
  if(!real.has(conversationId))continue;
  for(const m of list){
   if(m.role!=='agent')continue;
   const used=turnUses(m,{replyByDigest,replyByProposal,sourceByTitle});
   for(const area of USAGE_AREAS)for(const key of used[area])hits[area].set(key,(hits[area].get(key)||0)+1);
  }
 }
 // Instant hits are keyed by the reply's question; the list page matches on usageKey(question).
 const instant=new Map<string,number>();for(const [question,n] of hits.instant)instant.set(usageKey(question),(instant.get(usageKey(question))||0)+n);
 const known=new Set(sources.map(s=>String(s.id)));
 const knowledge=new Map([...hits.knowledge].filter(([id])=>known.has(id)));
 const labels={instant:new Map([...hits.instant.keys()].map(q=>[usageKey(q),q])),knowledge:new Map(sources.map(s=>[String(s.id),String(s.title||'Untitled source')])),flows:await routeLabels(service,workspaceId)};
 return {month,from,to,truncated:messages.truncated,hits:{instant,knowledge,flows:hits.flows},labels};
}

// The dashboard's top sources across the three areas.
export function topSources(result:any,limit=10){
 const out:any[]=[];
 for(const area of USAGE_AREAS)for(const [key,hits] of result.hits[area] as Map<string,number>)if(hits>0)out.push({area,key,hits,label:result.labels[area].get(key)||key});
 return out.sort((a,b)=>b.hits-a.hits||String(a.label).localeCompare(String(b.label))||a.area.localeCompare(b.area)).slice(0,limit);
}
