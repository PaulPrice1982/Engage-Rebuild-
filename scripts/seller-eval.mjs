// v0.7 "Your best seller" evaluation: how close the assistant is to the business's best seller, Before and After the
// seller's style is published. Four measures: style match (the seller's own habits), no facts beyond approved knowledge,
// no repeated questions, and speed (time to first words; real only with ChatGPT Live).
//
//   node --import tsx scripts/seller-eval.mjs                         simulated replies (deterministic, no model call)
//   OPENAI_API_KEY=... node --import tsx scripts/seller-eval.mjs --live   real ChatGPT Live replies and timings
//   options: --cases evaluation/seller-cases.json   --file <xlsx|txt|docx|eml> (repeatable; replaces the training
//            conversations, one conversation in five is held back)   --seller <name or role>   --label <text>
//            --out <path> (default evaluation/reports/seller-<label>-<engine>-<YYYY-MM-DD>.json)
// The report holds scores, the compiled block and three anonymised sample replies; it never holds the API key or the
// uploaded files. A customer's own files stay on the machine that runs this (do not commit them).
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {dirname,basename,extname} from 'node:path';
import {extractSellerProfile,compileSellerBlock} from '../server/shared/seller-profile.ts';
import {readSellerFiles,holdOut,evalCases,liveAvailable} from '../server/shared/seller-import.ts';
import {runSellerEvaluation,simulatedTurn} from '../server/shared/seller-eval.ts';
import {liveTextTurn} from '../server/shared/live-text.ts';

export async function sellerEvaluation({casesPath='evaluation/seller-cases.json',files=[],seller='',live=false,env=process.env,now=()=>new Date()}={}){
 const spec=JSON.parse(readFileSync(casesPath,'utf8'));
 const sellerName=seller||spec.seller_label||'';
 let training,held,names=[],source;
 if(files.length){
  const decoded=files.map(path=>({name:basename(path),format:extname(path).slice(1).toLowerCase(),bytes:readFileSync(path)}));
  const read=await readSellerFiles(decoded,{sellerName:seller});
  if(read.error)throw new Error(read.error);
  const split=holdOut(read.conversations);training={conversations:split.training,writings:read.writings};held=split.held;names=read.names;
  source={files:files.map(path=>basename(path)),conversations:read.conversations.length,held_out:split.held.length,identified:read.identified};
 }else{
  const asText=list=>list.map((turns,i)=>'Conversation '+(i+1)+'\n'+turns.join('\n')).join('\n---\n');
  const train=await readSellerFiles([{name:'training.txt',format:'txt',bytes:Buffer.from(asText(spec.training))}],{sellerName});
  const kept=await readSellerFiles([{name:'held.txt',format:'txt',bytes:Buffer.from(asText(spec.held_out))}],{sellerName});
  if(train.error||kept.error)throw new Error(train.error||kept.error);
  training={conversations:train.conversations,writings:train.writings};held=kept.conversations;names=[...train.names,...kept.names];
  source={cases_file:casesPath,conversations:train.conversations.length,held_out:kept.conversations.length,identified:train.identified};
 }
 const {traits,counts}=extractSellerProfile(training,{names});
 const cases=evalCases(held,names);
 const useLive=live&&liveAvailable(env);
 if(live&&!useLive)throw new Error('ChatGPT Live is not available: set OPENAI_API_KEY (and leave the provider stub off) to measure real replies.');
 const result=await runSellerEvaluation({traits,cases,workspace:{...(spec.business||{})},knowledge:String(spec.knowledge||''),
  engine:useLive?'live':'simulated',apiKey:useLive?String(env.OPENAI_API_KEY):'',turn:useLive?liveTextTurn:simulatedTurn(),now});
 const compiled=compileSellerBlock(traits);
 return {...result,source,profile_counts:counts,traits:traits.map(t=>({key:t.key,enabled:t.enabled,summary:t.summary})),block:compiled.block,included:compiled.included,left_out:compiled.left_out};
}

const arg=(name,all=false)=>{const out=[];process.argv.forEach((value,i)=>{if(value==='--'+name&&process.argv[i+1])out.push(process.argv[i+1]);});return all?out:out[0];};
if(import.meta.url===`file://${process.argv[1]}`){
 const live=process.argv.includes('--live');
 try{
  const report=await sellerEvaluation({casesPath:arg('cases')||'evaluation/seller-cases.json',files:arg('file',true),seller:arg('seller')||'',live});
  const label=String(arg('label')||(arg('file')?basename(arg('file'),extname(arg('file'))):'synthetic')).replace(/[^a-z0-9-]+/gi,'-').toLowerCase();
  const out=arg('out')||'evaluation/reports/seller-'+label+'-'+report.engine+'-'+report.at.slice(0,10)+'.json';
  mkdirSync(dirname(out),{recursive:true});writeFileSync(out,JSON.stringify(report,null,1)+'\n');
  const row=(name,r)=>name.padEnd(8)+' style '+String(r.style).padStart(3)+'%  facts '+String(r.facts).padStart(3)+'%  no repeats '+String(r.repeats).padStart(3)+'%'+(report.engine==='live'?'  first words median '+r.speed.median_ms+' ms, p95 '+r.speed.p95_ms+' ms'+(r.speed.within_target?' (within target)':' (OUTSIDE target)'):'');
  console.log('Engine: '+(report.engine==='live'?'ChatGPT Live':'simulated (no model call)')+'; '+report.cases+' held-back cases; block '+report.block_chars+' characters');
  console.log(row('Before',report.before));console.log(row('After',report.after));console.log('Seller   style '+report.seller.style+'%');
  console.log('Report: '+out);
 }catch(error){console.error(error instanceof Error?error.message:String(error));process.exitCode=1;}
}
