// Recommendation 9: flag knowledge that is hard to say aloud. The assistant may read approved knowledge word for
// word (for example the approved wording of a price), so text written for the eye (tables, symbols, web addresses,
// abbreviations and very long sentences) sounds wrong when spoken. These are advisory warnings shown when a customer
// reviews knowledge. They never block approval and never change the stored text.
import {amountsIn} from './commercial-facts.ts';

export type SpeakabilityIssue={code:string,excerpt:string,advice:string};

const MAX_ISSUES=20,MAX_TEXT=200_000,MAX_EXCERPT=120,LONG_SENTENCE_WORDS=40;
// Mirrors PRICE_VERB and productOf in commercial-facts.ts so a warning appears exactly where price extraction would
// not find a product name before the amount.
const PRICE_VERB=/\s+(?:(?:start|starts|starting|begin|begins|are priced|is priced|priced|cost|costs|is|are|from|at)\b|-|–|:)/i;
const SENTENCE=/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g;
// Words that can sit before a price without naming what is being sold.
const GENERIC=new Set(['it','this','that','they','these','those','its','price','prices','cost','costs','fee','fees','total','from','starting','starts','start','only','just','now','was','were','is','are','each','per','all','everything','which','and','or','but','then','also','plus','with','for','of','to','at','by','in','on','up','about','around','approx','approximately','roughly','typically','usually','normally','currently','is','will','be','we','you','our','your','the','a','an','charge','charges','pay','price:','prices:']);
const ALLOWED_CAPS=new Set(['VAT','UK','GBP','EUR','USD','NHS','FAQ']);
// Abbreviations that end in a full stop must not end a sentence.
const ABBREVIATION=/\b(e\.g|i\.e|etc|approx|incl|inc|excl|exc|vs|no)\./gi;
const PROTECTED='․';

const SYMBOLS:[RegExp,string][]= [
 [/&/,'Write "and" instead of "&".'],
 [/\bw\//i,'Write "with" instead of "w/".'],
 [/m²|\bm2\b|\bsq\.?\s?m\b/i,'Write "square metres" instead of "m²".'],
 [/\bapprox\./i,'Write "about" or "approximately" instead of "approx.".'],
 [/\be\.g\./i,'Write "for example" instead of "e.g.".'],
 [/\bi\.e\./i,'Write "that is" instead of "i.e.".'],
 [/\betc\./i,'Finish the list or write "and more" instead of "etc.".'],
 [/\b[a-z]{2,}\/[a-z]{2,}\b/i,'Write "or" or "and" instead of a slash between words.'],
];
const WEB=/\bhttps?:\/\/\S+|\bwww\.\S+/gi;

const excerptOf=(text:string)=>{const clean=String(text||'').replace(/\s+/g,' ').trim();return clean.length>MAX_EXCERPT?clean.slice(0,MAX_EXCERPT-1).trimEnd()+'…':clean;};

function productBefore(sentence:string,amountIndex:number){
 const head=sentence.slice(0,amountIndex);
 const cut=head.search(PRICE_VERB);
 const phrase=(cut>0?head.slice(0,cut):head).replace(/^\s*(?:our|the|a|an|each|every|all)\s+/i,'').replace(/[,:;–-]+\s*$/,'').trim();
 if(phrase.split(/\s+/).length>8)return '';
 // A phrase made only of pronouns and price words ("It costs", "From", "Prices start at") names nothing.
 const words=phrase.toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/).filter(Boolean);
 return words.some(word=>!GENERIC.has(word)&&(word.length>=3||/\d/.test(word)))?phrase:'';
}

function sentencesOf(line:string){
 const guarded=line.replace(ABBREVIATION,match=>match.replace(/\./g,PROTECTED));
 return (guarded.match(SENTENCE)||[]).map(sentence=>sentence.split(PROTECTED).join('.').trim()).filter(Boolean);
}

export function speakabilityIssues(text:string):SpeakabilityIssue[]{
 const issues:SpeakabilityIssue[]=[],seen=new Set<string>();
 const add=(code:string,excerpt:string,advice:string)=>{
  if(issues.length>=MAX_ISSUES)return;
  const short=excerptOf(excerpt),key=code+'|'+short.toLowerCase();
  if(!short||seen.has(key))return;seen.add(key);issues.push({code,excerpt:short,advice});
 };
 for(const line of String(text||'').slice(0,MAX_TEXT).split(/\r?\n/)){
  if(issues.length>=MAX_ISSUES)break;
  if(!line.trim())continue;
  // Table rows: a price in a cell has no sentence around it to say what it is for.
  if(/[|\t]/.test(line)&&amountsIn(line).length){
   add('price_in_table',line,'Write each price as a full sentence, for example "The Garden Studio 3x4 starts from £18,000 excluding VAT.", instead of a table row.');
   continue;
  }
  for(const web of line.match(WEB)||[])add('web_address',web.replace(/[.,;:!?)]+$/,''),'Describe where to find it instead of a web address, for example "on the Contact page of our website".');
  const spoken=line.replace(WEB,' ');
  for(const sentence of sentencesOf(spoken)){
   const amounts=amountsIn(sentence);
   if(amounts.length&&!productBefore(sentence,amounts[0].index))add('price_without_product',sentence,'Name the product or service in the same sentence as its price, just before the amount.');
   if(sentence.split(/\s+/).filter(word=>/[a-z0-9£€$]/i.test(word)).length>LONG_SENTENCE_WORDS)add('long_sentence',sentence,'Split this into shorter sentences so it is easy to follow when spoken.');
   const symbols=SYMBOLS.filter(([pattern])=>pattern.test(sentence)).map(([,advice])=>advice);
   if(symbols.length)add('hard_symbols',sentence,symbols.join(' '));
   for(const caps of new Set(sentence.match(/\b[A-Z]{3,}\b/g)||[])){
    if(!ALLOWED_CAPS.has(caps))add('all_caps_abbreviation',caps,`Write "${caps}" in full, or as it should be said aloud.`);
   }
  }
 }
 return issues;
}
