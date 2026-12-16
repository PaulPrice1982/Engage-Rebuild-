// v0.7 knowledge stream: instant replies the business writes itself, one at a time or as a CSV file of question and
// answer pairs.
//
// Adding one reply (manageInstantReplies 'add') is checked and saved straight away: it is live for visitors on the next
// turn, text and voice, through the answer-first path (answer-first.ts). It is stored like any instant reply the
// business wrote itself (status 'edited', source 'manual').
//
// Importing a CSV file runs as a background job (type 'instant_reply_import'), never on the request and never on the
// visitor reply path. The job reads the file, checks every row, merges duplicates and compares each row with the
// replies the business already has, and stores a preview on the job. Nothing changes for visitors until the business
// has looked at the preview and pressed Save ('import_save'), which re-checks the evidence rule and writes the replies
// in one update. A preview can be saved once.
//
// The CSV file: a header row with a Question column and an Answer column (also recognised: "Customer asks",
// "Example", "Reply", "Response"), and optionally an "Also asked as" column with other wordings separated by "|" or
// line breaks. Without a recognisable header the first two columns are read as question and answer.
//
// Checks on every row (the same rules as the Instant replies page):
//  - a question (3 to 300 characters) and an answer (2 to 1,200 characters);
//  - 6.1.1 (product owner, 16/12/2026): an imported reply is the business's own wording, so it counts as approved, as
//    for Conversation Web, and is used as written. A price, figure or claim word (free, guaranteed, same day...) that is
//    not in approved knowledge no longer holds a row back; the preview notes it on the row so the business can check it.
//    (Before 6.1.1 such a row was held back as "needs knowledge".)
//  - duplicates are merged: the same question twice becomes one row (the later answer is used, and the preview says
//    so), and a different question with exactly the same answer becomes another wording (alias) of the first;
//  - a question the business already has a reply for is shown as an update (or as unchanged), never as a second reply;
//  - at most 300 instant replies in all.
// Nothing here logs questions, answers or file content.
import {readFile} from 'node:fs/promises';
import {normaliseQuestion} from './answer-cache.ts';
import {instantReplies,setInstantReply,INSTANT_REPLY_LIMITS} from './instant-replies.ts';
import {parseCsv} from './knowledge-files.ts';
import {claimCheck} from './proposals.ts';
import {jobFilePath} from './jobs.ts';

export const IMPORT_LIMITS={bytes:1024*1024,rows:1000};
const clean=(value:any,max=100_000)=>String(value??'').replace(/\s+/g,' ').trim().slice(0,max);
const safe=(message:string)=>Object.assign(new Error(message),{safe:true});

export type ImportRow={line:number,question:string,answer:string,aliases:string[],status:'new'|'update'|'unchanged'|'needs_knowledge'|'invalid'|'merged'|'over_limit',message:string,merged_lines:number[]};

const QUESTION=/^(?:question|questions|customer (?:asks|says|question)|visitor (?:asks|says|question)|example|enquiry|query|q)\b/i;
const ANSWER=/^(?:answer|answers|reply|replies|response|suggested (?:reply|response)|a)\b/i;
const ALIASES=/^(?:also asked as|aliases|other wordings|alternative wordings|alternatives|variants)\b/i;

// Reads the CSV text into rows with their line numbers (header excluded). Blank rows are left out.
export function readInstantReplyCsv(text:string){
 const table=parseCsv(String(text||''));
 if(table.length>IMPORT_LIMITS.rows+1)throw safe('This file has more than '+IMPORT_LIMITS.rows.toLocaleString('en-GB')+' rows. Split it into smaller files.');
 let start=0,q=0,a=1,al=-1;
 for(let h=0;h<Math.min(table.length,5);h++){
  const cells=table[h].map(cell=>clean(cell,80));
  const qi=cells.findIndex(cell=>QUESTION.test(cell)),ai=cells.findIndex(cell=>ANSWER.test(cell));
  if(qi>=0&&ai>=0&&qi!==ai){start=h+1;q=qi;a=ai;al=cells.findIndex(cell=>ALIASES.test(cell));break;}
 }
 const rows:{line:number,question:string,answer:string,aliases:string[]}[]=[];
 for(let i=start;i<table.length;i++){
  const row=table[i];
  const question=clean(row[q]),answer=String(row[a]??'').replace(/\r\n?/g,'\n').replace(/[ \t]+/g,' ').replace(/\n{3,}/g,'\n\n').trim();
  const aliases=al>=0?String(row[al]??'').split(/\||\r?\n/).map(item=>clean(item,INSTANT_REPLY_LIMITS.question)).filter(Boolean):[];
  if(!question&&!answer&&!aliases.length)continue;
  rows.push({line:i+1,question,answer,aliases});
 }
 if(!rows.length)throw safe('No questions and answers were found. Use a CSV file with a Question column and an Answer column.');
 return rows;
}

// One reply's problem, or ''. Shared by the single add and the import, so both check the same way.
export function replyProblem(question:string,answer:string){
 if(clean(question).length<3)return 'Write the question visitors ask.';
 if(clean(question).length>INSTANT_REPLY_LIMITS.question)return 'Keep the question under '+INSTANT_REPLY_LIMITS.question+' characters.';
 if(!normaliseQuestion(question))return 'Write the question visitors ask.';
 if(String(answer||'').trim().length<2)return 'Write the reply you want visitors to receive.';
 if(String(answer||'').trim().length>INSTANT_REPLY_LIMITS.answer)return 'Keep the reply under '+INSTANT_REPLY_LIMITS.answer.toLocaleString('en-GB')+' characters.';
 return '';
}
// 6.1.1: shown on an imported row (and returned when a reply is added or edited) whose wording states something that is
// not in approved knowledge. Nothing is held back: the business wrote it, so it is used as written.
export function ownWordingNote(check:{figures:string[],claims:string[]}){
 return 'This reply says '+[...check.figures,...check.claims.map(c=>'"'+c+'"')].join(', ')+', which is not in your approved knowledge. It is used as written, because you wrote it, so check it is right.';
}
export function evidenceMessage(check:{figures:string[],claims:string[]}){
 return 'This reply says '+[...check.figures,...check.claims.map(c=>'"'+c+'"')].join(', ')+', which is not in your approved knowledge. Add it to your knowledge and approve it first, or take it out of the reply.';
}

// The preview: every row with what saving it would do. Pure; no I/O.
export function previewImport(input:{line:number,question:string,answer:string,aliases:string[]}[],{workspace,approvedText}:{workspace:any,approvedText:string}){
 const existing=instantReplies(workspace);
 const existingBy=new Map(existing.map(row=>[normaliseQuestion(row.question),row]));
 const rows:ImportRow[]=[];
 const byQuestion=new Map<string,ImportRow>(),byAnswer=new Map<string,ImportRow>();
 for(const item of input){
  const problem=replyProblem(item.question,item.answer);
  if(problem){rows.push({...item,question:clean(item.question,INSTANT_REPLY_LIMITS.question),answer:item.answer.slice(0,INSTANT_REPLY_LIMITS.answer),status:'invalid',message:problem,merged_lines:[]});continue;}
  const key=normaliseQuestion(item.question),answerKey=clean(item.answer).toLowerCase();
  const sameQuestion=byQuestion.get(key);
  if(sameQuestion){
   // The same question again: one reply, using the later answer.
   const changed=clean(sameQuestion.answer).toLowerCase()!==answerKey;
   sameQuestion.answer=item.answer;sameQuestion.merged_lines.push(item.line);
   for(const alias of item.aliases)if(!sameQuestion.aliases.includes(alias))sameQuestion.aliases.push(alias);
   rows.push({...item,status:'merged',message:'Same question as row '+sameQuestion.line+(changed?'. The answer on this row is used.':'.'),merged_lines:[]});
   continue;
  }
  const sameAnswer=byAnswer.get(answerKey);
  if(sameAnswer&&normaliseQuestion(sameAnswer.question)!==key){
   // A different wording with exactly the same answer: kept as another way of asking the first question.
   if(!sameAnswer.aliases.some(alias=>normaliseQuestion(alias)===key))sameAnswer.aliases.push(clean(item.question,INSTANT_REPLY_LIMITS.question));
   for(const alias of item.aliases)if(!sameAnswer.aliases.includes(alias))sameAnswer.aliases.push(alias);
   sameAnswer.merged_lines.push(item.line);byQuestion.set(key,sameAnswer);
   rows.push({...item,status:'merged',message:'Same answer as row '+sameAnswer.line+', so this question is added as another way of asking it.',merged_lines:[]});
   continue;
  }
  const row:ImportRow={...item,question:clean(item.question,INSTANT_REPLY_LIMITS.question),aliases:[...item.aliases],status:'new',message:'',merged_lines:[]};
  rows.push(row);byQuestion.set(key,row);byAnswer.set(answerKey,row);
 }
 // Evidence and comparison with the replies already saved, once duplicates are merged.
 let room=INSTANT_REPLY_LIMITS.entries-existing.length;
 for(const row of rows){
  if(row.status!=='new')continue;
  row.aliases=[...new Set(row.aliases.filter(alias=>normaliseQuestion(alias)&&normaliseQuestion(alias)!==normaliseQuestion(row.question)))].slice(0,10);
  const check=claimCheck(row.answer,approvedText);
  const note=check.ok?'':ownWordingNote(check);
  const current=existingBy.get(normaliseQuestion(row.question));
  if(current){
   const same=current.status!=='removed'&&clean(current.answer).toLowerCase()===clean(row.answer).toLowerCase();
   row.status=same?'unchanged':'update';
   row.message=same?'You already have this reply.':current.status==='removed'?'You had disabled this question. Saving answers it instantly again with this reply.':'Replaces your current reply to this question.';
   if(!same&&note)row.message+=' '+note;
   continue;
  }
  if(room<=0){row.status='over_limit';row.message='You can have up to '+INSTANT_REPLY_LIMITS.entries+' instant replies. Disable or remove some first.';continue;}
  room--;
  row.message=note;
 }
 const counts:Record<string,number>={rows:rows.length,new:0,update:0,unchanged:0,needs_knowledge:0,invalid:0,merged:0,over_limit:0};
 for(const row of rows)counts[row.status]=(counts[row.status]||0)+1;
 counts.to_save=counts.new+counts.update;
 return {rows,counts};
}

// The worker side of an 'instant_reply_import' job. Reads the saved file, builds the preview and stores it as the job
// result. Writes nothing else.
export async function runInstantReplyImport(service:any,workspace:any,job:any,context:any,{read=(j:any)=>readFile(jobFilePath(j,0)),approvedText}:{read?:(job:any)=>Promise<Buffer>,approvedText?:(service:any,workspace:any)=>Promise<string>}={}){
 await context.step('reading',{done:0,total:3});
 const bytes=await read(job).catch(()=>null);
 if(!bytes)throw safe('This file could not be processed. Upload it again.');
 if(bytes.length>IMPORT_LIMITS.bytes)throw safe('Upload a CSV file smaller than 1 MB.');
 const input=readInstantReplyCsv(bytes.toString('utf8'));
 await context.step('checking',{done:1,total:3});
 const text=approvedText?await approvedText(service,workspace):await defaultApprovedText(service,workspace);
 const preview=previewImport(input,{workspace,approvedText:text});
 return {file_name:String(job.files?.[0]?.name||'replies.csv').slice(0,120),...preview,counts:{...preview.counts},saved_at:''};
}
async function defaultApprovedText(service:any,workspace:any){
 const {approvedKnowledge}=await import('./proposals.ts');
 return (await approvedKnowledge(service,workspace)).text;
}

// Applies a preview to the workspace's reply list. 6.1.1: the rows are the business's own wording, so they are saved as
// written whatever approved knowledge holds (approvedText is no longer used here). Returns the new list and per-row outcomes.
export function applyImport(workspace:any,rows:ImportRow[],{actor,now}:{approvedText?:string,actor:string,now:string}){
 let replies=instantReplies(workspace);let saved=0;const held:{line:number,message:string}[]=[];
 for(const row of rows){
  if(!['new','update'].includes(row.status))continue;
  if(replyProblem(row.question,row.answer)){held.push({line:row.line,message:replyProblem(row.question,row.answer)});continue;}
  const exists=replies.some(r=>normaliseQuestion(r.question)===normaliseQuestion(row.question));
  if(!exists&&replies.length>=INSTANT_REPLY_LIMITS.entries){held.push({line:row.line,message:'You can have up to '+INSTANT_REPLY_LIMITS.entries+' instant replies.'});continue;}
  replies=setInstantReply({instant_replies:replies},row.question,{status:'edited',answer:row.answer,actor,now,aliases:(row.aliases||[]).slice(0,10),source:'import'});
  saved++;
 }
 return {replies,saved,held};
}
