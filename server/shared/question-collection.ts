import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {presetQuestions} from './bridal-preset.ts';
const collection=JSON.parse(readFileSync(import.meta.url.startsWith('file:')?new URL('../content/enquiry-question-bank.json',import.meta.url):resolve('server/content/enquiry-question-bank.json'),'utf8'));
export const QUESTION_BANK_SCOPE=collection.scope;
export function sectorName(value=''){const sector=String(value).toLowerCase();return /law|legal|solicitor/.test(sector)?'Law firm':/hotel|hospitality/.test(sector)?'Hotel':/sport|leisure/.test(sector)?'Sports venue':/account/.test(sector)?'Accountancy':/financ|insurance|mortgage/.test(sector)?'Financial services':'All sectors';}
// v0.7 bridal stream: a sector with a preset (bridal-preset.ts) adds its own qualification questions, enabled.
export function defaultQuestionCollection(sector=''){const name=sectorName(sector);return [...structuredClone(collection.questions).map(question=>({...question,enabled:question.sector==='All sectors'||question.sector===name})),...presetQuestions(sector)];}
export function extractionQuestions(config,known,message,history){
 const enabled=config.questions.filter(q=>q.enabled!==false&&!q.collect_in_form),candidates=enabled.filter(q=>q.candidate&&!known[q.key]);
 const context=[message,...history.slice(-4).map(row=>row.content),...Object.values(known)].join(' ').toLowerCase(),words=new Set(context.match(/[a-z]{4,}/g)||[]);
 const ranked=candidates.map(question=>({question,score:[...new Set((question.wording+' '+question.ask_when_text+' '+question.topic).toLowerCase().match(/[a-z]{4,}/g)||[])].filter(word=>words.has(word)&&!['what','when','where','which','would','could','have','that','this','with','your','visitor','question','about','from','want','need','does','they','their'].includes(word)).length})).sort((a,b)=>b.score-a.score||a.question.order-b.question.order).slice(0,24).map(item=>item.question);
 // Keep known and previously asked entries available for extraction and corrections.
 const last=history.filter(row=>row.role==='agent').at(-1)?.content||'';
 return [...enabled.filter(q=>!q.candidate||known[q.key]||last.includes(q.wording)),...ranked].filter((q,index,rows)=>rows.findIndex(row=>row.key===q.key)===index);
}
