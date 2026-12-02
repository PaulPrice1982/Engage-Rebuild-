#!/usr/bin/env node
// Measures an OpenAI API baseline for the responsiveness dashboard's ChatGPT comparison: how quickly an OpenAI model
// starts and finishes answering the same kind of question with NO knowledge lookup and NO checks. This approximates
// raw ChatGPT typed speed from a server; it is not ChatGPT itself, and it is labelled "OpenAI API baseline" on every
// dashboard. Voice references still need a stopwatch test of the ChatGPT app.
//
// Usage (needs OPENAI_API_KEY in the environment; nothing is stored):
//   node scripts/measure-openai-baseline.mjs [--model gpt-4.1-mini] [--runs 2] [questions.txt]
// questions.txt: one question per line. Without it, a short general list is used.
// Prints the median times to enter in Command Centre > Overview > Responsiveness > "Detent only: ChatGPT reference
// times", with Method "OpenAI API baseline".
import {readFileSync} from 'node:fs';

const args=process.argv.slice(2);
const option=(name,fallback)=>{const index=args.indexOf('--'+name);return index>=0?args.splice(index,2)[1]:fallback;};
const model=option('model','gpt-4.1-mini'),runs=Math.max(1,Math.min(5,Number(option('runs','2'))||2));
const file=args.find(arg=>!arg.startsWith('--'));
const QUESTIONS=['What services do you offer?','How much does a typical project cost?','Do you offer free consultations?','How long does delivery take?','What are your opening hours?','Can I book an appointment for next week?'];
const questions=file?readFileSync(file,'utf8').split(/\r?\n/).map(line=>line.trim()).filter(Boolean):QUESTIONS;
const key=process.env.OPENAI_API_KEY;
if(!key){console.error('Set OPENAI_API_KEY first. The key is read from the environment only and never printed.');process.exit(1);}

const median=values=>{const s=[...values].sort((a,b)=>a-b);return s.length?s[Math.floor((s.length-1)/2)]:null;};

async function timeOne(question){
 const started=performance.now();let first=null;
 const response=await fetch('https://api.openai.com/v1/responses',{method:'POST',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
  body:JSON.stringify({model,input:'Answer briefly, as a helpful website assistant for a small business: '+question,stream:true,store:false,max_output_tokens:300}),signal:AbortSignal.timeout(30_000)});
 if(!response.ok)throw new Error('OpenAI returned '+response.status);
 const reader=response.body.getReader(),decoder=new TextDecoder();let buffer='';
 for(;;){
  const {value,done}=await reader.read();if(done)break;
  buffer+=decoder.decode(value,{stream:true});
  if(first===null&&/"type":"response\.output_text\.delta"/.test(buffer))first=performance.now()-started;
 }
 return {first:Math.round(first??performance.now()-started),full:Math.round(performance.now()-started)};
}

const firsts=[],fulls=[];
for(let run=0;run<runs;run++)for(const question of questions){
 try{const {first,full}=await timeOne(question);firsts.push(first);fulls.push(full);process.stdout.write('.');}
 catch(error){process.stdout.write('x');console.error('\n'+question.slice(0,40)+': '+error.message);}
}
console.log('\n');
if(!firsts.length){console.error('No measurements succeeded.');process.exit(1);}
console.log('OpenAI API baseline, model '+model+', '+firsts.length+' answers measured from this machine and network.');
console.log('  Typed: first words (median)  '+median(firsts)+' ms  -> "Typed: first words on screen"');
console.log('  Typed: full reply (median)   '+median(fulls)+' ms  -> "Typed: full reply on screen"');
console.log('Measured on '+new Date().toISOString().slice(0,10)+'. Enter these with Method "OpenAI API baseline". Times exclude browser drawing, so the real ChatGPT app is usually a little slower.');
