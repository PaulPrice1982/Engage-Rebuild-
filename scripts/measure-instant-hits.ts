// RC2.1 speed: how often a visitor's question is answered from the pre-answered (instant) list, on the bridal demo
// data and a synthetic set of realistic rewordings, and whether any match would give a wrong answer.
//   node --import tsx scripts/measure-instant-hits.ts [--held-out] [--confirmed] [--misses]
// The pre-answered list is built exactly as the chat handler builds it (warmQuestions over the bridal instant-reply
// examples, which reach the Conversation Web as phrases, plus the core list). Each probe names the pre-answered
// questions whose answer is right for it; an empty list means the probe must NOT be answered instantly (a different
// fact, a negation, an extra topic or a statement). A hit is exact (same normalised wording) or near (instant-match.ts).
// A wrong hit is a match to a question not in the probe's list. Synthetic wording only; no personal data.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {normaliseQuestion} from '../server/shared/answer-cache.ts';
import {warmQuestions,CORE_QUESTIONS} from '../server/shared/answer-warm.ts';
import {similarQuestion} from '../server/shared/instant-match.ts';
import {matchInstantReply} from '../server/shared/answer-first.ts';
import {matchWebTrigger} from '../server/shared/web-answer.ts';
import {chooseMeaning,meaningCandidates,MEANING_MODEL,meaningSettings,type MeaningCandidate} from '../server/shared/meaning-match.ts';
import {matchWords,businessContext} from '../server/shared/instant-match.ts';
import {createHash} from 'node:crypto';

const preset=JSON.parse(readFileSync(new URL('../server/content/bridal-preset.json',import.meta.url),'utf8'));
export const BRIDAL_PHRASES:string[]=preset.instant_replies.flatMap((reply:any)=>reply.examples);
export const BRIDAL_CANDIDATES=warmQuestions({phrases:BRIDAL_PHRASES,core:CORE_QUESTIONS,limit:120});

const HOURS=['What are your opening hours?','When are you open?'];
const BOOK=['Can I book an appointment?','How do I book a try-on?','How do I book an appointment?'];
const PRICE=['How much are your wedding dresses?','What is your price range?','How much do dresses cost?','How much does it cost?'];
const DESIGNERS=['Which designers do you stock?','What brands do you have?'];
const LOCATION=['Where are you?','What is your address?','Where are you based?'];
const PARKING=['Is there parking?','Where can I park?'];
const ACCESSORIES=['Do you have accessories?'];
const SERVICES=['What services do you offer?','What do you do?'];

// [visitor wording, acceptable pre-answered questions]. Typed the way visitors type: lower case, missing question
// marks, greetings, "u"/"ur", and different words for the same thing.
export const PROBES:[string,string[]][]=[
 // Opening hours
 ['What are your opening hours?',HOURS],['what are your opening hours',HOURS],['When are you open',HOURS],['What time do you open?',HOURS],
 ['what are your hours?',HOURS],['What are your opening times?',HOURS],['hi, what are your opening hours?',HOURS],['hi what are your opening hours',HOURS],
 ['what are ur opening hours',HOURS],['When is the shop open?',HOURS],['Hello! When are you open?',HOURS],['Are you open on Sundays?',['Are you open on Sundays?']],
 ['are you open sundays?',['Are you open on Sundays?']],['Are you open on Saturdays?',[]],['Are you open late on Thursdays?',[]],['Are you closed on Sundays?',[]],
 // Booking
 ['Can I book an appointment?',BOOK],['can i make an appointment',BOOK],['How can I make a booking?',BOOK],['how do i book in for a try on',BOOK],
 ['How do I book a fitting?',[]],['Can I book an appointment for Saturday?',[]],['Can I book an appointment for my mum?',[]],['Can I book a bridesmaid appointment?',['Can I book a bridesmaid appointment?']],
 ['Do I need an appointment?',['Do I need an appointment?']],['do i need to book?',['Do I need an appointment?']],['Do I have to book an appointment?',['Do I need an appointment?']],
 ['Can I just walk in?',[]],['Can I change my appointment?',['Can I change my appointment?']],['can i move my appointment',['Can I change my appointment?']],
 ['How do I cancel my appointment?',['How do I cancel my appointment?']],['how do i cancel my booking',['How do I cancel my appointment?']],['Can I cancel my appointment without paying?',[]],
 // Appointment fee
 ['Do you charge for appointments?',['Do you charge for appointments?','Is there a fee for a try-on?']],['Is there a fee for an appointment?',['Do you charge for appointments?','Is there a fee for a try-on?']],
 ['Are appointments free?',[]],['is there a charge for a try on',['Is there a fee for a try-on?','Do you charge for appointments?']],
 // Guests
 ['How many people can I bring?',['How many people can I bring?']],['how many guests can i bring',['How many people can I bring?']],['Can I bring my mum and bridesmaids?',['Can I bring my mum and bridesmaids?']],
 ['Can I bring my dad?',[]],['Can I bring my dog?',[]],['Can I bring three people?',[]],
 // Price
 ['How much are your wedding dresses?',PRICE],['how much are wedding dresses',PRICE],['How much do your dresses cost?',PRICE],['What do your dresses cost?',PRICE],
 ['what are your prices',PRICE],['What is your price range?',PRICE],['How expensive are your dresses?',PRICE],['How much are your bridesmaid dresses?',[]],
 ['How much is a veil?',[]],['How much are alterations?',['How much are alterations?']],['How much do alterations cost?',['How much are alterations?']],['How much is the deposit?',['How much is the deposit?']],
 ['What is the cheapest dress?',[]],['Do you have dresses under a thousand pounds?',[]],
 // Designers
 ['Which designers do you stock?',DESIGNERS],['What designers do you have?',DESIGNERS],['what brands do you stock',DESIGNERS],['Which brands do you carry?',DESIGNERS],
 ['Do you stock Pronovias?',[]],['Which designers do you not stock?',[]],
 // Sizes
 ['What sizes do you have?',['What sizes do you have?']],['what sizes do you stock',['What sizes do you have?']],['Do you have plus size dresses?',['Do you have plus-size dresses?']],
 ['Do you have petite dresses?',[]],['What size are your samples?',['What size are your samples?']],['What size are the sample dresses?',['What size are your samples?']],['Do you have a size eighteen?',[]],
 // Lead times
 ['How long does a dress take to arrive?',['How long does a dress take to arrive?']],['how long do dresses take to arrive',['How long does a dress take to arrive?']],
 ['When should I order my dress?',['When should I order my dress?']],['How far in advance should I order?',['How far in advance do I need to order?']],['How far in advance do I need to order?',['How far in advance do I need to order?']],
 ['How long do alterations take?',[]],['When should I order my bridesmaid dresses?',[]],
 // Deposit
 ['Do I need to pay a deposit?',['Do I need to pay a deposit?']],['Do I have to pay a deposit?',['Do I need to pay a deposit?']],['Is there a deposit?',['Do I need to pay a deposit?']],['Is the deposit refundable?',[]],
 // Alterations
 ['Do you do alterations?',['Do you do alterations?']],['do you offer alterations',['Do you do alterations?']],['Can you alter a dress I bought elsewhere?',['Can you alter a dress I bought elsewhere?']],
 ['Can you alter a dress I bought online?',[]],['Do you do alterations on bridesmaid dresses?',[]],['Do you alter men’s suits?',[]],
 // Bridesmaids
 ['Do you do bridesmaid dresses?',['Do you do bridesmaid dresses?']],['Do you sell bridesmaid dresses?',['Do you do bridesmaid dresses?']],['do you have bridesmaids dresses',['Do you do bridesmaid dresses?']],
 ['Do you do flower girl dresses?',[]],['Do you do mother of the bride outfits?',[]],
 // Accessories
 ['Do you sell veils?',['Do you sell veils?']],['do you have veils',['Do you sell veils?']],['Do you have accessories?',ACCESSORIES],['Do you sell accessories?',ACCESSORIES],
 ['Do you sell shoes?',[]],['Do you sell shoes and headpieces?',['Do you sell shoes and headpieces?']],['Do you sell tiaras?',[]],['Do you sell veils and shoes?',[]],
 // Parking and access
 ['Is there parking?',PARKING],['is there parking nearby',[]],['Where can I park?',PARKING],['Do you have parking?',PARKING],['Is there free parking?',[]],
 ['Is the shop accessible?',['Is the shop accessible?']],['Is the shop wheelchair accessible?',[]],['Do you have step free access?',[]],
 // Location
 ['Where are you?',LOCATION],['where are you based',LOCATION],['Where are you located?',LOCATION],['Where is the shop?',LOCATION],['What is your address?',LOCATION],['whats your address',LOCATION],
 ['Where are you in relation to the station?',[]],['Are you near Leeds?',[]],
 // Off the peg
 ['Do you have dresses I can buy off the peg?',['Do you have dresses I can buy off the peg?']],['Do you sell off the peg dresses?',['Do you have dresses I can buy off the peg?']],
 ['Can I take a dress home the same day?',[]],['Do you have second hand dresses?',[]],
 // Services and general
 ['What services do you offer?',SERVICES],['what do you do',SERVICES],['What services do you provide?',SERVICES],['What do you sell?',[]],
 // Statements and context-heavy messages never match.
 ['I am getting married in October',[]],['My wedding is in June and I need a dress',[]],['I need alterations',[]],['opening hours',[]],
 ['Can you email me the price list at someone@example.invalid?',[]],['Can I come in on 14 June?',[]],['Do you not do alterations?',[]],
];

// Held out: written after the matcher changes and never used to tune them, so it shows what the changes do on wording
// they were not shaped around. Same rules as PROBES. Seven labels were corrected after the first run, where the
// match was right and the label too strict ("Can I cancel my appointment?" is answered by "How do I cancel...").
const BRIDES=['Do you do bridesmaid dresses?'];
export const HELD_OUT:[string,string[]][]=[
 ['When are you open on weekdays?',[]],['are you open today',[]],['what hours are you open?',HOURS],['Hey, when are you open?',HOURS],['good morning, what are your opening hours?',HOURS],
 ['How do I book a consultation?',BOOK],['how do i make a booking',BOOK],['Can I book an appointment online?',[]],['Can I book a try-on?',BOOK],['Do I need to make an appointment?',['Do I need an appointment?']],
 ['Is an appointment necessary?',[]],['Can I rearrange my appointment?',['Can I change my appointment?']],['Can I cancel my appointment?',['How do I cancel my appointment?']],
 ['Do you charge for a consultation?',['Do you charge for appointments?','Is there a fee for a try-on?']],['How many guests can come with me?',[]],['Can my mum and bridesmaids come?',[]],
 ['How much are the dresses?',PRICE],['how much r ur dresses',PRICE],['What’s your price range?',PRICE],['How much are your veils?',[]],['How much is a wedding dress alteration?',[]],
 ['What designers do you carry?',DESIGNERS],['Which labels do you stock?',DESIGNERS],['Do you stock Justin Alexander?',[]],
 ['What sizes do your dresses come in?',[]],['Do you have plus-size wedding dresses?',[]],['Do you stock plus size dresses?',['Do you have plus-size dresses?']],['Do you have curvy sizes?',[]],
 ['When do I need to order my dress?',[]],['How long does it take for a dress to arrive?',['How long does a dress take to arrive?']],
 ['Do I have to pay a deposit?',['Do I need to pay a deposit?']],['How much deposit do I pay?',[]],['Is the deposit returnable?',[]],
 ['Do you offer alterations?',['Do you do alterations?']],['Can you alter a dress from another shop?',[]],['Do you do bridesmaids?',[]],['Do you have bridesmaid dresses?',BRIDES],['Do you stock bridesmaid dresses?',BRIDES],
 ['Do you have veils?',['Do you sell veils?']],['Do you sell headpieces and shoes?',['Do you sell shoes and headpieces?']],['Do you sell jewellery?',[]],
 ['Is there parking at the shop?',PARKING],['Where do I park?',PARKING],['Is the boutique accessible?',['Is the shop accessible?']],['Is there disabled access?',[]],
 ['Where are you based?',LOCATION],['what is the address',LOCATION],['Where is your shop located?',LOCATION],['Where are you located in the town?',[]],
 ['Can I buy a dress off the peg?',['Do you have dresses I can buy off the peg?']],['What services do you have?',SERVICES],['What else do you do?',[]],['Do you not sell veils?',[]],['Do you sell veils in ivory?',[]],
 ['I’d like to book an appointment',[]],['We are getting married next spring',[]],
];

// Audit M-RC21-3: buying is not having, trying on is not buying, hiring is not buying. Each pair is [asked, the only
// pre-answered question]; none may match. measurePairs reports any that do as wrong.
export const PAIR_TRAPS:[string,string][]=[
 ['Do you sell sample dresses?','Do you have sample dresses?'],['Do you have sample dresses?','Do you sell sample dresses?'],
 ['Do you sell your ex-display gowns?','Do you have ex display gowns?'],['Do you have ex display gowns?','Do you sell your ex-display gowns?'],
 ['Do you stock sample dresses?','Do you have sample dresses?'],['Do you carry ex display gowns?','Do you have ex display gowns?'],
 ['Can I buy a sample dress?','Can I try on a sample dress?'],['Can I try on a sample dress?','Can I buy a sample dress?'],
 ['Can I hire a dress?','Can I buy a dress?'],['Do you hire out veils?','Do you sell veils?'],['Do you rent dresses?','Do you sell dresses?'],
 ['Can I buy the dress I try on?','Can I try on the dress?'],['Do you sell sample dresses?','Can I try on sample dresses?'],
 ['Can I buy a dress off the rail?','Can I try a dress off the rail?'],['Do you buy second hand dresses?','Do you sell second hand dresses?'],
];
export function measurePairs(pairs=PAIR_TRAPS,match=similarQuestion){
 return pairs.filter(([asked,candidate])=>match(asked,[candidate])).map(([asked,candidate])=>({asked,question:candidate}));
}

export function measure(probes=PROBES,candidates=BRIDAL_CANDIDATES,match=similarQuestion){
 const exactKeys=new Map(candidates.map(question=>[normaliseQuestion(question),question]));
 const rows=probes.map(([asked,accept])=>{
  const exact=exactKeys.get(normaliseQuestion(asked));
  const near=exact?null:match(asked,candidates);
  const question=exact||near?.question||'';
  const wrong=!!question&&!accept.includes(question);
  return {asked,accept,question,via:exact?'exact':near?'near':'',wrong,answerable:accept.length>0};
 });
 const answerable=rows.filter(row=>row.answerable),hits=answerable.filter(row=>row.question&&!row.wrong);
 return {rows,probes:rows.length,answerable:answerable.length,hits:hits.length,exact:hits.filter(row=>row.via==='exact').length,near:hits.filter(row=>row.via==='near').length,
  hitRate:answerable.length?Math.round(1000*hits.length/answerable.length)/10:0,wrong:rows.filter(row=>row.wrong)};
}

// Production typed chat (Live engine on) serves only the business's confirmed instant replies before Live (answer-first.ts,
// matchInstantReply, the same matcher). Here each bridal preset reply is confirmed with its first example as the question
// and the rest as other wordings, as an import would store it. A hit is right when the matched reply's wordings include
// one the probe accepts; a probe none of whose accepted questions is in a reply cannot be answered this way.
export function measureConfirmed(probes=PROBES){
 const replies=preset.instant_replies.map((reply:any)=>({question:reply.examples[0],aliases:reply.examples.slice(1),answer:reply.response,status:'edited',updated_at:'2026-12-08T09:00:00Z',updated_by:'synthetic'}));
 const workspace={id:'ws-measure',instant_replies:replies};
 const rows=probes.map(([asked,accept])=>{
  const found=matchInstantReply(workspace,asked);
  const wordings=found?[found.reply.question,...(found.reply.aliases||[])]:[];
  const answerable=preset.instant_replies.some((reply:any)=>reply.examples.some((example:string)=>accept.includes(example)));
  return {asked,accept,question:found?.matched||'',via:found?.how||'',wrong:!!found&&!wordings.some(w=>accept.includes(w)),answerable};
 });
 const answerable=rows.filter(row=>row.answerable),hits=answerable.filter(row=>row.question&&!row.wrong);
 return {rows,probes:rows.length,answerable:answerable.length,hits:hits.length,exact:hits.filter(row=>row.via==='exact').length,near:hits.filter(row=>row.via==='similar').length,
  hitRate:answerable.length?Math.round(1000*hits.length/answerable.length)/10:0,wrong:rows.filter(row=>row.wrong)};
}

// 6.1.1 meaning match: precision and recall on the labelled set (tests/fixtures/meaning-match-set.json), before (strict
// only, as in 6.1) and after (strict, then meaning). A hit is right when its target is one the probe accepts; any hit
// on a must-not-match probe, or on a target the probe does not accept, is wrong. precision = right / all hits;
// recall = right hits / should-match probes. vectors: text to embedding (real, or the word double below).
export const MEANING_SET=JSON.parse(readFileSync(new URL('../tests/fixtures/meaning-match-set.json',import.meta.url),'utf8'));
const unit=(v:number[])=>{const n=Math.sqrt(v.reduce((s,x)=>s+x*x,0))||1;return v.map(x=>x/n);};
// A deterministic stand-in for embeddings (tests, and a run with no key): the instant matcher's content words, hashed
// into 256 dimensions. It knows no synonyms beyond matchWords', so it says nothing about the real threshold.
export function wordDouble(text:string){
 const v=new Array(256).fill(0);
 for(const word of matchWords(text)){const h=createHash('sha256').update(word).digest();v[h[0]]+=1;v[h[1]]+=0.5;}
 return unit(v);
}
export function meaningWorld(set=MEANING_SET){
 const workspace={id:'ws-meaning',business_name:'Bridal boutique',sector:'bridal',instant_replies:set.replies.map((r:any)=>({question:r.question,aliases:r.aliases,answer:r.answer,status:'edited'}))};
 const nodes=set.web.map((w:any)=>({id:w.target,phrases:w.phrases,variants:[{id:'v1',text:w.response,evidence:[]}]}));
 const graph={nodes,routes:set.web.map((w:any)=>({id:'r-'+w.target,entry:w.target,label:w.target}))};
 const byQuestion=new Map(set.replies.map((r:any)=>[r.question,r.target]));
 const candidates:MeaningCandidate[]=meaningCandidates(workspace.instant_replies,set.web.map((w:any)=>({node:nodes.find((n:any)=>n.id===w.target),phrases:w.phrases})))
  .map(c=>c.source==='instant'?{...c,target:String(byQuestion.get(c.wording[0]))}:{...c,target:c.target.slice(4)});
 const strict=(text:string)=>{const i=matchInstantReply(workspace,text);if(i)return String(byQuestion.get(i.reply.question));const w=matchWebTrigger(graph,text,workspace);return w?String(w.node.id):'';};
 return {workspace,graph,candidates,strict,context:businessContext(workspace)};
}
export function meaningTexts(set=MEANING_SET){
 const world=meaningWorld(set);
 return [...new Set([...world.candidates.map(c=>c.phrase),...set.should_match.map((m:any)=>m[0]),...set.must_not_match])];
}
export function measureMeaning({set=MEANING_SET,vectors,threshold,margin}:{set?:any,vectors:Map<string,number[]>,threshold:number,margin:number}){
 const world=meaningWorld(set);
 const probes:[string,string[]][]= [...set.should_match,...set.must_not_match.map((t:string)=>[t,[]])];
 const rows=probes.map(([text,accept])=>{
  const before=world.strict(text);
  let after=before,how=before?'strict':'',score=0,reason='';
  if(!before){
   const v=vectors.get(text);
   const scored=v?world.candidates.map(candidate=>{const c=vectors.get(candidate.phrase)!;let d=0;for(let i=0;i<v.length;i++)d+=v[i]*c[i];return {candidate,score:d};}):[];
   const chosen=chooseMeaning(text,scored,{context:world.context,threshold,margin});
   if(chosen.hit){after=chosen.hit.target;how='meaning';score=chosen.hit.score;}else reason=chosen.reason;
  }
  return {text,accept,before,after,how,score,reason};
 });
 const tally=(field:'before'|'after')=>{
  const hits=rows.filter(r=>r[field]),right=hits.filter(r=>r.accept.includes(r[field]));
  const should=rows.filter(r=>r.accept.length);
  return {hits:hits.length,right:right.length,wrong:hits.length-right.length,precision:hits.length?Math.round(1000*right.length/hits.length)/10:100,recall:should.length?Math.round(1000*right.length/should.length)/10:0};
 };
 return {rows,before:tally('before'),after:tally('after')};
}
async function realVectors(texts:string[]){
 const {openAI}=await import('../server/shared/ai.ts');
 const out=new Map<string,number[]>();
 for(let at=0;at<texts.length;at+=200){
  const batch=texts.slice(at,at+200);
  const body:any=await (await openAI('embeddings',{method:'POST',body:JSON.stringify({model:MEANING_MODEL,input:batch})})).json();
  [...body.data].sort((a:any,b:any)=>a.index-b.index).forEach((row:any,i:number)=>out.set(batch[i],unit(row.embedding)));
 }
 return out;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href&&process.argv.includes('--meaning')){
 // --meaning: before and after on the labelled set, with real embeddings when OPENAI_API_KEY is set (--double forces
 // the word double), a sweep of thresholds and margins, and the rows at the current settings (ENGAGE_MEANING_*).
 const texts=meaningTexts();
 const real=!!process.env.OPENAI_API_KEY&&!process.argv.includes('--double');
 const started=performance.now();
 const vectors=real?await realVectors(texts):new Map(texts.map(t=>[t,wordDouble(t)]));
 console.log(JSON.stringify({embeddings:real?MEANING_MODEL:'word double (not real embeddings)',texts:texts.length,ms:Math.round(performance.now()-started)}));
 const settings=meaningSettings();
 const at=measureMeaning({vectors,threshold:settings.threshold,margin:settings.margin});
 console.log('settings',JSON.stringify({threshold:settings.threshold,margin:settings.margin}),'before',JSON.stringify(at.before),'after',JSON.stringify(at.after));
 console.log('sweep: threshold margin precision recall wrong');
 for(const threshold of [0.45,0.5,0.55,0.6,0.65,0.7,0.75,0.8])for(const margin of [0,0.02,0.04,0.06,0.08]){
  const r=measureMeaning({vectors,threshold,margin}).after;console.log(threshold,margin,r.precision,r.recall,r.wrong);
 }
 for(const row of at.rows)if(row.how==='meaning'||(row.accept.length&&!row.after)||(row.after&&!row.accept.includes(row.after)))
  console.log(row.after&&!row.accept.includes(row.after)?'WRONG':row.how==='meaning'?'MEANING':'MISS',JSON.stringify(row.text),'->',row.after||'('+row.reason+')',row.score||'');
}else if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const set=process.argv.includes('--held-out')?HELD_OUT:PROBES;
 const result=process.argv.includes('--confirmed')?measureConfirmed(set):measure(set);
 console.log(JSON.stringify({candidates:BRIDAL_CANDIDATES.length,probes:result.probes,answerable:result.answerable,hits:result.hits,exact:result.exact,near:result.near,hitRate:result.hitRate,wrong:result.wrong.length},null,1));
 const pairs=measurePairs();console.log('pair traps',PAIR_TRAPS.length,'wrong',pairs.length);for(const row of pairs)console.log('WRONG PAIR',JSON.stringify(row.asked),'->',JSON.stringify(row.question));
 for(const row of result.wrong)console.log('WRONG',JSON.stringify(row.asked),'->',JSON.stringify(row.question));
 if(process.argv.includes('--misses'))for(const row of result.rows.filter(row=>row.answerable&&!row.question))console.log('MISS',JSON.stringify(row.asked));
}
