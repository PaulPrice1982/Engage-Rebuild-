// v0.7 "Your best seller": learn HOW the business's best salesperson sells, never WHAT they say is true.
//
// Input: conversations (chat or call transcripts, spreadsheets of scripts) and written messages (emails, letters) by
// the business's best salesperson. Output: a seller profile of style traits only (tone and register, greeting and
// sign-off habits, sentence length, answering before asking, question order and questions per turn, how they handle
// price, timing and "just looking" objections, how they move to a booking, phrases they use and avoid, empathy and
// humour). Each trait is a plain-English summary the business can edit or remove, with up to three short example lines.
//
// Facts are never taken. Every example line is anonymised first (names, emails, phones, postcodes, card numbers,
// prices, figures, product names and [PLACEHOLDERS] are replaced by tokens such as [name] and [price]); an example that
// still makes a promise (free, included, guaranteed, refund...) is dropped; summaries and phrases written by the business
// are refused if they contain a figure, a price or a promise. Prices, product facts and policies stay in approved
// knowledge, where the assistant's lookups find them.
//
// compileSellerBlock turns the enabled traits into the compact block the assistant is given (seller-style.ts), within
// SELLER_BLOCK_BUDGET characters, most important traits first. It runs once, at publish.
import {redactTurns,UNCONFIRMED_CLAIM} from './transcript-import.ts';
import {SELLER_BLOCK_BUDGET} from './seller-style.ts';

export type SellerTurn={role:'seller'|'visitor',text:string};
export type SellerConversation={turns:SellerTurn[]};
export type Trait={key:string,label:string,summary:string,examples:string[],enabled:boolean,edited?:boolean,items?:string[],data?:any};

// The traits, in the order they are shown and (PRIORITY) the order they are kept when the block is compiled.
export const TRAITS:[string,string][]=[
 ['tone','Tone and register'],['greeting','Greeting'],['sign_off','Sign-off'],['sentence_length','Sentence length'],
 ['answer_first','Answers before asking'],['questions','Questions: how many and in what order'],
 ['objection_price','When price is a worry'],['objection_timing','When the timing is not right'],['objection_looking','When they are just looking'],
 ['next_step','Moving to a booking'],['phrases_used','Words and phrases they use'],['phrases_avoided','Words and phrases they avoid'],
 ['empathy','Empathy'],['humour','Humour'],
];
export const TRAIT_KEYS=TRAITS.map(([key])=>key);
const LABEL=Object.fromEntries(TRAITS);
export const PRIORITY=['sentence_length','questions','answer_first','tone','greeting','next_step','phrases_avoided','objection_price','objection_timing','objection_looking','phrases_used','sign_off','empathy','humour'];
export const SUMMARY_MAX=160,EXAMPLE_MAX=160,EXAMPLES_PER_TRAIT=3,PHRASES_MAX=8;

// ---------- Anonymising ----------
const TOKENS=new Set(['name','email','phone','card','postcode','price','number','product','day','month','detail']);
const DAYS=/^(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?$/i;
const MONTHS=/^(?:january|february|march|april|may|june|july|august|september|october|november|december)$/i;
// Capitalised words that are not names or products.
const KEEP=new Set(['I','I\'m','I\'ll','I\'ve','I\'d','OK','Ok','UK','Mr','Mrs','Ms','Miss','Dr','English','British','Christmas','Easter','God','Hi','Hello','Hey','Dear']);
const escape=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
export function anonymise(text:string,names:string[]=[]){
 let out=String(text||'').replace(/\s+/g,' ').trim();
 // Placeholders a generated script left for facts ([PRICE], [Product]) are gaps, never words to reuse.
 out=out.replace(/\[([^\]\n]{2,60})\]/g,(match,inner)=>TOKENS.has(String(inner).toLowerCase())?'['+String(inner).toLowerCase()+']':'[detail]');
 // The shared transcript redaction: emails, card numbers, phones, postcodes, "my name is ...".
 out=redactTurns([{id:'s',label:'',speaker:'agent',text:out}]).turns[0].text;
 for(const name of names.map(n=>String(n||'').trim()).filter(n=>n.length>=2))out=out.replace(new RegExp('\\b'+escape(name)+'\\b','gi'),'[name]');
 // Prices and figures: £1,200 / 1,200 pounds / 1.5k / 20% / 12 June / 10am all become tokens.
 out=out.replace(/[£$€]\s?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m)\b)?/gi,'[price]').replace(/\b\d[\d,]*(?:\.\d+)?\s?(?:pounds?|quid|grand|gbp|k|percent|%)(?=\W|$)/gi,'[price]');
 out=out.replace(/\b\d+(?:[:.\/-]\d+)*(?:\s?(?:am|pm)|st|nd|rd|th)?\b/gi,'[number]');
 // Greeting names ("Hi Sarah", "Thanks, Tom") and capitalised words mid-sentence (names, products, places).
 out=out.replace(/\b(hi|hello|hey|dear|thanks|thank you|morning|afternoon|evening|lovely|congratulations)(,?\s+)([A-Z][a-z]+)\b/gi,(match,greet,gap,word)=>KEEP.has(word)||!/^[A-Z]/.test(word)?match:greet+gap+'[name]');// the i flag lets [A-Z] match lower case: only a capitalised word is a name
 out=out.replace(/(?<=[A-Za-z0-9,;:'’)\]]\s+)[A-Z][A-Za-z'’-]+/g,word=>KEEP.has(word)?word:DAYS.test(word)?'[day]':MONTHS.test(word)?'[month]':'[name]');
 return out.replace(/\[name\](?:\s+\[name\])+/g,'[name]').replace(/\s+/g,' ').trim();
}
// A line or phrase that still states a fact or a promise.
const POLICY=/\b(?:refund|refunds|warranty|guarantee|deposit|discount|vat|delivery|free|included|includes|promise|policy|policies|in stock|available today)\b/i;
export const factLike=(text:string)=>/[£$€\d]|\[(?:price|number|detail)\]/i.test(text)||UNCONFIRMED_CLAIM.test(text)||POLICY.test(text);
// Example lines: anonymised, short, and never a promise or a figure the assistant could repeat.
function exampleLine(text:string){
 const line=String(text||'').trim();
 if(!line||UNCONFIRMED_CLAIM.test(line)||POLICY.test(line)||/\[(?:price|detail)\]/.test(line))return '';
 const clipped=line.length>EXAMPLE_MAX?line.slice(0,EXAMPLE_MAX).replace(/\s+\S*$/,'')+'…':line;
 return clipped;
}

// ---------- Measuring ----------
export const sentences=(text:string)=>String(text||'').split(/(?<=[.!?…])\s+/).map(s=>s.trim()).filter(s=>/[a-z]/i.test(s));
const wordCount=(text:string)=>(String(text||'').match(/[A-Za-z'’\[\]]+/g)||[]).length;
export const questionCount=(text:string)=>sentences(text).filter(s=>/\?\s*$/.test(s)).length;
export const isQuestion=(text:string)=>/\?\s*$/.test(String(text||'').trim())||/^(?:how|what|when|where|which|who|why|can|could|do|does|did|is|are|will|would|should|have|has)\b/i.test(String(text||'').trim());
// Word counts in a summary are written out: a figure in a summary would read as a fact (factLike) and be left out.
const NUMBER_WORDS=['no','one','two','three','four','five','six','seven','eight','nine','ten','eleven','twelve','thirteen','fourteen','fifteen','sixteen','seventeen','eighteen','nineteen','twenty'];
const inWords=(n:number)=>n<=20?NUMBER_WORDS[Math.max(0,n)]:n<=25?'twenty or so':'more than twenty-five';
const avg=(values:number[])=>values.length?values.reduce((a,b)=>a+b,0)/values.length:0;
const round1=(n:number)=>Math.round(n*10)/10;
const share=(count:number,total:number)=>total?count/total:0;
const level=(rate:number,[low,high]:[number,number])=>rate>=high?'high':rate>=low?'medium':'low';
const pick=<T,>(list:T[],n:number)=>[...new Set(list)].slice(0,n);

// What the seller asks about, so their question order can be described (style of the process, not facts).
export const ASK_TOPICS:[string,string,RegExp][]=[
 ['occasion','what the occasion or need is',/\b(?:what (?:are you|is it) (?:looking|for)|looking for|what brings you|how can (?:i|we) help|what (?:kind|sort|type) of|tell me (?:a bit )?about)\b/i],
 ['timeframe','when they need it',/\b(?:when|what date|how soon|timescale|timeline|big day)\b/i],
 ['budget','their budget',/\b(?:budget|spend|spending|price range|comfortable paying|afford)\b/i],
 ['preferences','what they like',/\b(?:style|shape|colour|color|like|love|prefer|have in mind|feel)\b/i],
 ['experience','what they have tried so far',/\b(?:tried|been (?:anywhere|elsewhere)|first time|so far|already)\b/i],
 ['people','who is involved',/\b(?:who|bring|coming with|with you)\b/i],
 ['visit','when they could visit or talk',/\b(?:come in|visit|pop in|appointment|book|diary|call you|available)\b/i],
 ['contact','their contact details',/\b(?:name|email|e-mail|phone|number|best way to reach)\b/i],
];
const askTopic=(question:string)=>ASK_TOPICS.find(([,,pattern])=>pattern.test(question))?.[0]||'';

const PRICE_WORRY=/\b(?:expensive|too much|pricey|cost|costs|price|budget|afford|cheaper|over my|out of my|money)\b/i;
const TIMING_WORRY=/\b(?:not (?:ready|sure when|yet)|next (?:year|month)|later|no rush|think about it|postpone|too early|too soon|maybe (?:later|next))\b/i;
const JUST_LOOKING=/\b(?:just (?:looking|browsing|having a look|seeing)|browsing|only looking|having a nose)\b/i;
const ACKNOWLEDGE=/\b(?:understand|completely|totally|of course|no problem|fair enough|makes sense|absolutely|i know|that's fine|no worries)\b/i;
const NO_PRESSURE=/\b(?:no pressure|no obligation|take your time|no rush|whenever you'?re ready|in your own time|no commitment)\b/i;
const VALUE=/\b(?:worth|quality|value|invest|made|craft|last|difference|special)\b/i;
const OPTIONS=/\b(?:options?|range|alternatives?|different|choice|choices|something to suit)\b/i;
const BOOKING=/\b(?:book|booking|appointment|come in|pop in|visit|see us|diary|call you|arrange a (?:time|call)|consultation|fitting)\b/i;
const EMPATHY=/\b(?:congratulations|sorry to hear|i understand|completely understand|exciting|how lovely|that'?s lovely|amazing news|wonderful|totally get|i know how|so pleased|thrilled)\b/i;
const HUMOUR=/\b(?:haha|ha ha|lol|joke|joking|cheeky|ha!)|:\)|;\)|😊|😄|😂/i;
const INFORMAL=/\b(?:hi|hey|lovely|brilliant|awesome|amazing|gorgeous|cheers|no worries|fab|super|great)\b/i;
const CONTRACTION=/\b\w+['’](?:s|re|ll|ve|d|m|t)\b/gi;
const GREETING=/^(?:hi|hello|hey|good (?:morning|afternoon|evening)|morning|afternoon|thanks for|thank you for|welcome|ah|oh)\b[^.!?]*[.!?]?/i;
const SIGN_OFF=/(?:speak soon|have a (?:lovely|great|good|nice) (?:day|weekend|evening|week)|any (?:other )?questions[^.!?]*|look(?:ing)? forward[^.!?]*|see you (?:soon|then|there)|take care|best wishes|kind regards|many thanks|thanks again|all the best)[.!?]?/i;
// Generic assistant wording a natural salesperson rarely uses. Those the seller never used are proposed as avoided.
export const AVOID_CANDIDATES=['I\'d be happy to assist','Certainly!','Kindly','Please be advised','Dear customer','valued customer','Unfortunately','Act now','Limited time only','Don\'t miss out','To be honest','As per','Is there anything else I can help you with','I apologise for any inconvenience','Great question'];
// Style words and phrases worth keeping when the seller uses them often.
const STYLE_PHRASES=['of course','absolutely','lovely','brilliant','no problem','no worries','no pressure','take your time','happy to help','perfect','wonderful','amazing','that sounds','how exciting','congratulations','I\'d love to','we\'d love to','let\'s','shall we','would you like','what would you','fair enough','totally','completely understand','great choice','good idea','thank you','thanks so much'];

function topPhrases(lines:string[],min=2){
 const counts=new Map<string,number>();
 for(const line of lines){const low=line.toLowerCase();for(const phrase of STYLE_PHRASES)if(low.includes(phrase.toLowerCase()))counts.set(phrase,(counts.get(phrase)||0)+1);}
 // Frequent two-word sentence openers ("Lovely, I'll", "Of course") as well.
 for(const line of lines)for(const s of sentences(line)){const opener=s.split(/\s+/).slice(0,2).join(' ').replace(/[,.!?;:]+$/,'');if(opener.split(' ').length===2&&!factLike(opener)&&!/\[/.test(opener)&&!/^(?:what|when|where|which|who|how|why|do|does|is|are|can|could|would|will|have|has|shall|should|may)\b/i.test(opener))counts.set(opener,(counts.get(opener)||0)+0.5);}
 const seen=new Set<string>();
 return [...counts].filter(([phrase,n])=>n>=min&&!factLike(phrase)&&!/\[/.test(phrase)).sort((a,b)=>b[1]-a[1]).map(([phrase])=>phrase).filter(phrase=>!seen.has(phrase.toLowerCase())&&!!seen.add(phrase.toLowerCase())).slice(0,PHRASES_MAX);
}
const quote=(text:string)=>'"'+text.replace(/"/g,'\'')+'"';
const topOf=(list:string[])=>{const counts=new Map<string,number>();for(const item of list)counts.set(item,(counts.get(item)||0)+1);return [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0]||'';};
const capital=(text:string)=>text?text[0].toUpperCase()+text.slice(1):text;

// Seller replies to visitor turns that match a pattern, and how they handle them.
function objection(pairs:{visitor:string,seller:string}[],pattern:RegExp,topic:string){
 const found=pairs.filter(p=>pattern.test(p.visitor)&&p.seller);
 if(!found.length)return {summary:'Not enough examples yet. Upload conversations where a visitor raises '+topic+'.',examples:[],enabled:false,data:{seen:0}};
 const tally={acknowledge:0,no_pressure:0,value:0,options:0,question:0,booking:0};
 for(const p of found){if(ACKNOWLEDGE.test(p.seller)||EMPATHY.test(p.seller))tally.acknowledge++;if(NO_PRESSURE.test(p.seller))tally.no_pressure++;if(VALUE.test(p.seller))tally.value++;if(OPTIONS.test(p.seller))tally.options++;if(questionCount(p.seller))tally.question++;if(BOOKING.test(p.seller))tally.booking++;}
 const often=(n:number)=>n/found.length>=0.34;
 const steps=[often(tally.acknowledge)&&'acknowledges it first',often(tally.no_pressure)&&'takes the pressure off',often(tally.value)&&'explains what makes it worthwhile (facts only from approved knowledge)',
  often(tally.options)&&'offers options',often(tally.question)&&'asks a question to understand',often(tally.booking)&&'suggests a visit or a call'].filter(Boolean) as string[];
 const summary=capital(steps.length?(steps.length>1?steps.slice(0,-1).join(', ')+' and '+steps.at(-1):steps[0]):'answers calmly and moves on')+'.';
 return {summary:summary.slice(0,SUMMARY_MAX),examples:pick(found.map(p=>exampleLine(sentences(p.seller).slice(0,2).join(' '))).filter(Boolean),EXAMPLES_PER_TRAIT),enabled:true,data:{seen:found.length,...tally}};
}

// Builds the draft profile. conversations: turns already marked seller or visitor. writings: emails and letters the
// seller wrote. names: speaker labels and names known from the upload, removed from every example.
export function extractSellerProfile({conversations=[],writings=[]}:{conversations?:SellerConversation[],writings?:string[]},{names=[] as string[]}={}){
 const clean=(text:string)=>anonymise(text,names);
 const convs=conversations.map(c=>({turns:c.turns.filter(t=>t.text&&t.text.trim()).map(t=>({role:t.role,text:clean(t.text)}))})).filter(c=>c.turns.some(t=>t.role==='seller'));
 const mail=writings.map(clean).filter(Boolean);
 const sellerTurns=[...convs.flatMap(c=>c.turns.filter(t=>t.role==='seller').map(t=>t.text)),...mail.map(text=>sentences(text).slice(0,8).join(' '))];
 const pairs=convs.flatMap(c=>c.turns.map((t,i)=>t.role==='visitor'&&c.turns[i+1]?.role==='seller'?{visitor:t.text,seller:c.turns[i+1].text,index:i}:null).filter(Boolean) as any[]);
 const allSentences=sellerTurns.flatMap(sentences);
 const traits:Trait[]=[];
 const add=(key:string,trait:{summary:string,examples?:string[],enabled?:boolean,items?:string[],data?:any})=>traits.push({key,label:LABEL[key],summary:trait.summary.slice(0,SUMMARY_MAX),examples:(trait.examples||[]).filter(Boolean).slice(0,EXAMPLES_PER_TRAIT),enabled:trait.enabled!==false,...(trait.items?{items:trait.items}:{}),data:trait.data||{}});
 // Tone and register.
 const turns=Math.max(1,sellerTurns.length);
 const contractions=share(sellerTurns.reduce((n,t)=>n+(t.match(CONTRACTION)||[]).length,0),turns),exclaim=share(sellerTurns.filter(t=>t.includes('!')).length,turns),informal=share(sellerTurns.filter(t=>INFORMAL.test(t)).length,turns);
 const register=informal>=0.3||exclaim>=0.4?'Warm and informal':contractions>=0.3?'Friendly and professional':'Polite and formal';
 add('tone',{summary:register+'. '+(contractions>=0.3?'Uses everyday contractions (I\'ll, you\'re). ':'Writes words out in full. ')+(exclaim>=0.25?'The odd exclamation mark for warmth.':'Few exclamation marks.'),
  examples:pick(sellerTurns.map(t=>sentences(t)[0]||'').filter(s=>INFORMAL.test(s)||s.includes('!')).map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{contractions:round1(contractions),exclamation_share:round1(exclaim),informal_share:round1(informal)}});
 // Greeting: the first seller turn of each conversation and the first line of each email.
 const firsts=[...convs.map(c=>c.turns.find(t=>t.role==='seller')?.text||''),...mail].filter(Boolean);
 const openers=firsts.map(t=>(sentences(t)[0]||'').match(GREETING)?.[0]||'').filter(Boolean);
 const usesName=share(firsts.filter(t=>/\[name\]/.test(sentences(t)[0]||'')).length,firsts.length);
 const opener=topOf(openers.map(o=>o.split(/\s+/).slice(0,3).join(' ').replace(/[,.!?]+$/,'')));
 add('greeting',{summary:openers.length?('Usually opens with '+quote(opener)+(usesName>=0.3?' and the visitor\'s name when they have given it':'')+', then responds to what the visitor said.'):'Goes straight to what the visitor said, with no set greeting.',
  examples:pick(openers.map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{openers:openers.length,uses_name:round1(usesName)}});
 // Sign-off: the last seller turn of each conversation and the close of each email.
 const lasts=[...convs.map(c=>[...c.turns].reverse().find(t=>t.role==='seller')?.text||''),...mail.map(m=>sentences(m).slice(-3).join(' '))].filter(Boolean);
 const closes=lasts.map(t=>t.match(SIGN_OFF)?.[0]||'').filter(Boolean);
 add('sign_off',{summary:closes.length?'Closes with '+quote(capital(topOf(closes.map(c=>c.toLowerCase().replace(/[.!?]+$/,'')))))+' once the next step is agreed.':'No set sign-off: ends on the next step that was agreed.',
  examples:pick(closes.map(c=>exampleLine(capital(c))).filter(Boolean),EXAMPLES_PER_TRAIT),data:{closes:closes.length}});
 // Sentence length.
 const perSentence=avg(allSentences.map(wordCount)),perTurn=avg(sellerTurns.map(t=>sentences(t).length));
 const size=perSentence<=11?'Short':perSentence<=18?'Medium-length':'Long';
 add('sentence_length',{summary:size+' sentences, about '+inWords(Math.round(perSentence))+' words each, '+(perTurn<=2.4?'one or two':perTurn<=3.6?'two or three':'three or four')+' sentences a reply.',
  examples:pick(allSentences.filter(s=>Math.abs(wordCount(s)-perSentence)<=3).map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{words_per_sentence:round1(perSentence),sentences_per_reply:round1(perTurn)}});
 // Answers before asking.
 const asked=pairs.filter(p=>isQuestion(p.visitor));
 const answeredFirst=asked.filter(p=>{const first=sentences(p.seller)[0]||'';return first&&!/\?\s*$/.test(first);});
 const answerFirst=share(answeredFirst.length,asked.length);
 add('answer_first',{summary:!asked.length?'Not enough examples yet of visitors asking a question.':answerFirst>=0.6?'Answers the visitor\'s question first, then asks one of their own.':'Often asks a question back first to understand what the visitor needs.',
  enabled:asked.length>0,examples:pick(answeredFirst.map(p=>exampleLine(sentences(p.seller).slice(0,2).join(' '))).filter(Boolean),EXAMPLES_PER_TRAIT),data:{asked:asked.length,answer_first:round1(answerFirst)}});
 // Questions per reply and the order of topics.
 const counts=sellerTurns.map(questionCount),perReply=avg(counts),sorted=[...counts].sort((a,b)=>a-b),usual=sorted[Math.floor(sorted.length*0.75)]||1;
 const positions=new Map<string,number[]>();
 for(const c of convs){const seen:string[]=[];for(const t of c.turns.filter(t=>t.role==='seller'))for(const q of sentences(t.text).filter(s=>/\?\s*$/.test(s))){const topic=askTopic(q);if(topic&&!seen.includes(topic))seen.push(topic);}
  seen.forEach((topic,i)=>positions.set(topic,[...(positions.get(topic)||[]),i/(Math.max(1,seen.length-1))]));}
 const order=[...positions].filter(([,list])=>list.length>=Math.max(1,Math.ceil(convs.length*0.2))).sort((a,b)=>avg(a[1])-avg(b[1])).map(([topic])=>topic).slice(0,4);
 const words=order.map(topic=>ASK_TOPICS.find(([key])=>key===topic)![1]);
 const most=Math.max(1,Math.min(3,Math.round(usual)));
 add('questions',{summary:(most===1?'Asks one question at a time':'Asks at most '+most+' questions at a time')+(words.length>=2?', usually in this order: '+words.slice(0,-1).join(', ')+', then '+words.at(-1):'')+'.',
  examples:pick(allSentences.filter(s=>/\?\s*$/.test(s)).map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{per_reply:round1(perReply),most,order}});
 // Objections.
 add('objection_price',objection(pairs,PRICE_WORRY,'price'));
 add('objection_timing',objection(pairs,TIMING_WORRY,'timing'));
 add('objection_looking',objection(pairs,JUST_LOOKING,'that they are just looking'));
 // Moving to a booking.
 const bookingTurns=convs.map(c=>{const sellerOnly=c.turns.filter(t=>t.role==='seller');const index=sellerOnly.findIndex(t=>BOOKING.test(t.text));return index<0?null:{at:sellerOnly.length>1?index/(sellerOnly.length-1):0,text:sellerOnly[index].text};}).filter(Boolean) as {at:number,text:string}[];
 const bookingLines=bookingTurns.map(b=>sentences(b.text).find(s=>BOOKING.test(s))||'').filter(Boolean);
 const asQuestion=share(bookingLines.filter(s=>/\?\s*$/.test(s)).length,bookingLines.length),when=avg(bookingTurns.map(b=>b.at));
 add('next_step',{summary:!bookingTurns.length?'Not enough examples yet of suggesting a visit or call.':'Suggests a visit or call '+(when<0.35?'early on':when<0.7?'once the main details are known':'near the end')+', '+(asQuestion>=0.5?'as an invitation, not a push.':'as a clear next step.'),
  enabled:bookingTurns.length>0,examples:pick(bookingLines.map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{seen:bookingTurns.length,position:round1(when),as_question:round1(asQuestion)}});
 // Words and phrases used and avoided.
 const used=topPhrases(sellerTurns);
 add('phrases_used',{summary:used.length?'Often says: '+used.map(quote).join(', ')+'.':'No phrases stand out yet.',items:used,enabled:used.length>0});
 const lowAll=sellerTurns.join(' ').toLowerCase();
 const avoided=AVOID_CANDIDATES.filter(phrase=>!lowAll.includes(phrase.toLowerCase().replace(/[!.]$/,''))).slice(0,PHRASES_MAX);
 add('phrases_avoided',{summary:'Never says: '+avoided.map(quote).join(', ')+'.',items:avoided});
 // Empathy and humour.
 const empathy=share(sellerTurns.filter(t=>EMPATHY.test(t)||ACKNOWLEDGE.test(t)).length,turns),empathyLevel=level(empathy,[0.15,0.35]);
 add('empathy',{summary:empathyLevel==='high'?'High: picks up on feelings and milestones and says so warmly.':empathyLevel==='medium'?'Medium: acknowledges feelings briefly, then helps.':'Low: kind but practical, straight to helping.',
  examples:pick(sellerTurns.flatMap(sentences).filter(s=>EMPATHY.test(s)).map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{share:round1(empathy)}});
 const humour=share(sellerTurns.filter(t=>HUMOUR.test(t)).length,turns),humourLevel=level(humour,[0.05,0.15]);
 add('humour',{summary:humourLevel==='high'?'Light-hearted: a gentle joke now and then.':humourLevel==='medium'?'Occasional light humour, never at the visitor\'s expense.':'Rarely jokes; keeps it warm and sincere.',
  examples:pick(sellerTurns.flatMap(sentences).filter(s=>HUMOUR.test(s)).map(exampleLine).filter(Boolean),EXAMPLES_PER_TRAIT),data:{share:round1(humour)}});
 traits.sort((a,b)=>TRAIT_KEYS.indexOf(a.key)-TRAIT_KEYS.indexOf(b.key));
 return {traits,counts:{conversations:convs.length,emails:mail.length,seller_turns:sellerTurns.length,visitor_turns:convs.reduce((n,c)=>n+c.turns.filter(t=>t.role==='visitor').length,0)}};
}

// ---------- Editing ----------
// A summary or phrase the business writes is style only: no figure, price or promise.
export function checkStyleText(text:string){
 const value=String(text??'').replace(/\s+/g,' ').trim();
 if(!value)return {error:'Describe the style in a few words, or switch the trait off.'};
 if(value.length>SUMMARY_MAX)return {error:'Keep each trait to '+SUMMARY_MAX+' characters.'};
 if(factLike(value))return {error:'Keep facts out of your best seller\'s style: no prices, figures, offers or promises. Those belong in approved knowledge.'};
 return {value};
}
export function editTrait(traits:Trait[],key:string,change:{summary?:string,enabled?:boolean,removeExample?:number,items?:string[]}){
 const index=traits.findIndex(t=>t.key===key);
 if(index<0)return {error:'That trait is not in this profile.'};
 const trait={...traits[index],examples:[...traits[index].examples]};
 if(change.summary!==undefined){const checked=checkStyleText(change.summary);if(checked.error)return checked;trait.summary=checked.value!;trait.edited=true;}
 if(Array.isArray(change.items)){
  const items=[...new Set(change.items.map(item=>String(item||'').replace(/\s+/g,' ').trim()).filter(Boolean))].slice(0,PHRASES_MAX);
  if(items.some(item=>item.length>60||factLike(item)))return {error:'Phrases must be short and contain no prices, figures, offers or promises.'};
  trait.items=items;trait.summary=(key==='phrases_avoided'?'Never says: ':'Often says: ')+items.map(quote).join(', ')+'.';trait.edited=true;
  if(!items.length)trait.enabled=false;
 }
 if(Number.isInteger(change.removeExample))trait.examples.splice(Number(change.removeExample),1);
 if(typeof change.enabled==='boolean')trait.enabled=change.enabled;
 const next=[...traits];next[index]=trait;
 return {traits:next};
}

// ---------- Compiling (once, at publish) ----------
const HEADER='How to phrase replies, learned from this business\'s best salesperson. Style only: it never adds a fact, price or promise, and every rule above (facts, safety, policies, the form, booking and the conversation flow) wins. The flow decides what to ask; this decides how. Placeholders such as [name] in examples are not words to say.';
export function compileSellerBlock(traits:Trait[],{budget=SELLER_BLOCK_BUDGET}:{budget?:number}={}){
 const enabled=(traits||[]).filter(t=>t.enabled&&t.summary&&!factLike(t.summary.replace(/"[^"]*"/g,'')));
 const lines:string[]=[HEADER],included:string[]=[],left_out:string[]=[];let used=HEADER.length;
 for(const key of PRIORITY){
  const trait=enabled.find(t=>t.key===key);if(!trait)continue;
  const sample=(trait.examples||[]).find(e=>e.length<=90&&!factLike(e.replace(/\[(?:name|day|month|product)\]/g,'')));
  const example=['greeting','next_step'].includes(key)&&sample?' e.g. '+quote(sample):'';
  let line='- '+trait.label+': '+trait.summary;
  if(used+1+line.length+example.length<=budget)line+=example;
  if(used+1+line.length>budget){left_out.push(key);continue;}
  lines.push(line);used+=1+line.length;included.push(key);
 }
 const block=lines.join('\n');
 return {block:included.length?block:'',chars:included.length?block.length:0,included,left_out,budget};
}

// The view the console sees: traits in display order, counts and what the compiled block would contain.
export function publicProfile(row:any){
 if(!row)return null;
 const traits=Array.isArray(row.traits)?row.traits:[];
 const preview=compileSellerBlock(traits);
 return {id:row.id,status:row.status||'draft',revision:Number(row.revision)||0,traits:traits.map((t:Trait)=>({key:t.key,label:t.label,summary:t.summary,examples:t.examples||[],enabled:!!t.enabled,edited:!!t.edited,...(t.items?{items:t.items}:{})})),
  source_counts:row.source_counts||{},seller_name:row.seller_name||'',updated_at:row.updated_date||'',updated_by:row.updated_by||'',
  published_revision:Number(row.published_revision)||0,published_at:row.published_at||'',published_by:row.published_by||'',
  unpublished_changes:!!row.published_revision&&Number(row.published_revision)!==Number(row.revision),
  compiled:{chars:preview.chars,budget:preview.budget,included:preview.included,left_out:preview.left_out},
  evaluation:row.evaluation||null,eval_cases:(row.eval_cases||[]).length};
}
