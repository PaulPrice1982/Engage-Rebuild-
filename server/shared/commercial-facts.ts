// P2-05 structured commercial evidence. Prices in approved knowledge become typed facts: product, amount, currency,
// price type, tax, charging basis, conditions, exclusions, eligibility, source and source version. Before an answer
// that states a price is shown or spoken, every amount in it must belong to the product being discussed and carry the
// fact's price type, tax treatment, charging basis and any exclusions or eligibility. An answer that does not is
// replaced by the approved wording of the fact itself, or by a question when the product is ambiguous. Nothing here
// relaxes the existing exact-value check: an amount that is not in approved evidence is still refused upstream.
const AMOUNT=/(£|€|\$)\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?|(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?\s?(pounds|gbp|euros?|eur|dollars|usd)\b/gi;
const CURRENCY:Record<string,string>={'£':'GBP','€':'EUR','$':'USD',pounds:'GBP',gbp:'GBP',euro:'EUR',euros:'EUR',eur:'EUR',dollars:'USD',usd:'USD'};
const PRICE_VERB=/\s+(?:(?:start|starts|starting|begin|begins|are priced|is priced|priced|cost|costs|is|are|from|at)\b|-|–|:)/i;
const SENTENCE=/[^.!?]+(?:[.!?]+(?=\s|$)|$)/g;

export function amountsIn(text:string){
 const out:{amount:number,currency:string,raw:string,index:number}[]=[];
 for(const m of String(text||'').matchAll(AMOUNT)){
  const symbol=m[1],whole=(m[2]||m[4]||'').replace(/,/g,''),pence=m[3]||m[5]||'',word=(m[6]||'').toLowerCase();
  out.push({amount:Number(whole+(pence?'.'+pence:'')),currency:CURRENCY[symbol||word]||'GBP',raw:m[0],index:m.index||0});
 }
 return out;
}

const taxOf=(text:string)=>/\b(?:exc(?:l(?:uding|\.|usive of)?)?|ex|plus|\+)\s*vat\b|\bvat (?:is )?(?:extra|not included|on top)\b|\bexcluding vat\b/i.test(text)?'exc':/\b(?:inc(?:l(?:uding|\.|usive of)?)?)\s*vat\b|\bvat included\b/i.test(text)?'inc':'unstated';
const BASES:[string,RegExp][]= [['per_hour',/\bper hour\b|\/\s?h(?:ou)?r\b|\ban hour\b|\bhourly\b/i],['per_day',/\bper day\b|\ba day\b|\bdaily\b/i],['per_week',/\bper week\b|\ba week\b|\bweekly\b/i],['per_month',/\bper month\b|\ba month\b|\bmonthly\b|\bpcm\b/i],['per_year',/\bper (?:year|annum)\b|\ba year\b|\bannual(?:ly)?\b|\bp\.?a\.?\b/i],['per_person',/\bper (?:person|head|guest|attendee)\b|\beach person\b/i],['per_session',/\bper (?:session|visit|lesson|class)\b/i],['per_unit',/\bper (?:square metre|m2|sq\.? ?m|metre|item|unit)\b/i]];
const basisOf=(text:string)=>BASES.find(([,re])=>re.test(text))?.[0]||'one_off';
const typeOf=(text:string,count:number)=>count>1&&/\b(?:between|to|–|-)\b/.test(text)?'range':/\b(?:from|starting (?:at|from)|starts? (?:at|from)|begins? (?:at|from)|minimum|at least)\b/i.test(text)?'from':'fixed';
const QUALIFIER=/\b(?:exclud|does not include|doesn['’]t include|not including|except|plus|subject to|only|applies|available to|for (?:new|existing|returning)|eligible|minimum|valid until|until|terms)\w*/i;

function productOf(sentence:string,amountIndex:number){
 const head=sentence.slice(0,amountIndex);
 const cut=head.search(PRICE_VERB);
 const phrase=(cut>0?head.slice(0,cut):head).replace(/^\s*(?:our|the|a|an|each|every|all)\s+/i,'').replace(/[,:;–-]+\s*$/,'').trim();
 return phrase.split(/\s+/).length<=8?phrase:'';
}

// Typed facts from approved passages. source carries id, title, version (approved revision) and updated time.
export function priceFacts(passages:{quote:string,sourceId?:string,sourceVersion?:string,updatedAt?:string}[]){
 const facts:any[]=[];
 for(const passage of passages||[]){
  const sentences=String(passage.quote||'').match(SENTENCE)||[];
  sentences.forEach((sentence,index)=>{
   const amounts=amountsIn(sentence);if(!amounts.length)return;
   const following=sentences.slice(index+1,index+3).filter(next=>!amountsIn(next).length&&QUALIFIER.test(next)).map(next=>next.trim());
   const context=[sentence,...following].join(' ');
   const conditions=[...(sentence.match(/\b(?:subject to|provided|when|if|valid until|until)\b[^.;]*/gi)||[]),...following.filter(next=>!/\bexclud|does not include|not including|except\b/i.test(next)&&!/\b(?:only|eligible|available to|for (?:new|existing|returning))\b/i.test(next))].map(text=>text.trim());
   const exclusions=[...(sentence.match(/\b(?:exclud\w*|does not include|not including|except)\b[^.;]*/gi)||[]).filter(text=>!/\bvat\b/i.test(text)),...following.filter(next=>/\bexclud|does not include|not including|except\b/i.test(next))].map(text=>text.trim());
   const eligibility=[...(sentence.match(/\b(?:only (?:for|available)|available to|for (?:new|existing|returning) [a-z]+|eligible)\b[^.;]*/gi)||[]),...following.filter(next=>/\b(?:only|eligible|available to|for (?:new|existing|returning))\b/i.test(next))].map(text=>text.trim());
   const product=productOf(sentence,amounts[0].index)||String((passage as any).title||'');
   // The same passage can be retrieved more than once; one fact per product, amounts and wording.
   const wording=[sentence.trim(),...following].join(' ');if(facts.some(fact=>fact.key===productKey(product)&&fact.wording===wording))return;
   facts.push({product,key:productKey(product),amounts:amounts.map(({amount,currency})=>({amount,currency})),price_type:typeOf(sentence,amounts.length),tax:taxOf(context),basis:basisOf(context),
    conditions,exclusions,eligibility,wording:[sentence.trim(),...following].join(' '),source_id:passage.sourceId||'',source_version:passage.sourceVersion||'',updated_at:passage.updatedAt||''});
  });
 }
 return facts;
}

// Spoken and written variants reduce to the same key: articles, plurals, "three by four" and "3 x 4" all normalise.
const NUMBER:Record<string,string>={one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9',ten:'10',eleven:'11',twelve:'12'};
export function productKey(text:string){
 return String(text||'').toLowerCase().replace(/[’']/g,'').replace(/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/g,word=>NUMBER[word])
  .replace(/(\d+)\s*(?:by|x|×)\s*(\d+)/g,'$1x$2').replace(/[^a-z0-9x\s]/g,' ').split(/\s+/).filter(word=>word&&!['the','a','an','our','your','please','price','prices','cost','costs','much','how','is','are','for','of','what','does','do'].includes(word))
  .map(word=>word.length>3&&word.endsWith('s')&&!word.endsWith('ss')?word.slice(0,-1):word).join(' ');
}
const distance=(a:string,b:string)=>{const row=Array.from({length:b.length+1},(_,i)=>i);for(let i=1;i<=a.length;i++){let prev=row[0];row[0]=i;for(let j=1;j<=b.length;j++){const temp=row[j];row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));prev=temp;}}return row[b.length];};
// A product word matches a spoken word exactly, or with one character wrong for words of five or more letters
// (recognition errors such as "studdio"). Digits and sizes must match exactly.
const wordMatch=(a:string,b:string)=>a===b||(!/\d/.test(a+b)&&Math.min(a.length,b.length)>=5&&distance(a,b)<=1);

// Which product a visitor means. match: one product; ambiguous: several products fit an incomplete name; none.
export function resolveProduct(mention:string,facts:any[]){
 const heard=productKey(mention).split(' ').filter(Boolean);
 const products=[...new Map(facts.filter(fact=>fact.key).map(fact=>[fact.key,fact])).values()];
 if(!heard.length||!products.length)return {status:'none',candidates:[]};
 const scored=products.map(fact=>{const words=fact.key.split(' ');const hits=words.filter((word:string)=>heard.some(h=>wordMatch(word,h))).length;
  const sizes=words.filter((word:string)=>/\d/.test(word)),heardSizes=heard.filter(word=>/\d/.test(word));
  const conflict=heardSizes.length>0&&sizes.length>0&&!heardSizes.some(size=>sizes.includes(size));
  return {fact,hits,complete:hits===words.length,conflict};}).filter(item=>item.hits>0&&!item.conflict);
 if(!scored.length)return {status:'none',candidates:[]};
 const complete=scored.filter(item=>item.complete);
 if(complete.length===1)return {status:'match',fact:complete[0].fact,candidates:[complete[0].fact]};
 const best=Math.max(...scored.map(item=>item.hits)),top=scored.filter(item=>item.hits===best);
 if(top.length===1&&!complete.length)return {status:'match',fact:top[0].fact,candidates:[top[0].fact]};
 return {status:'ambiguous',candidates:(complete.length?complete:top).map(item=>item.fact)};
}

const mentions=(text:string,fact:any)=>{const words=fact.key.split(' ').filter(Boolean),heard=productKey(text).split(' ');return words.length>0&&words.every((word:string)=>heard.some(h=>wordMatch(word,h)));};
const states=(text:string,phrases:string[])=>phrases.every(phrase=>{const key=productKey(phrase).split(' ').filter(word=>word.length>3);return !key.length||key.some(word=>productKey(text).split(' ').some(h=>wordMatch(word,h)));});

// Check every price in an answer. Returns the problems found; an empty list means the answer may be used.
export function checkPriceClaims(answer:string,facts:any[],{requested=null,maxAgeDays=0,now=Date.now()}:{requested?:any,maxAgeDays?:number,now?:number}={}){
 const problems:{code:string,amount?:number,product?:string}[]=[];
 for(const sentence of String(answer||'').match(SENTENCE)||[]){
  for(const claim of amountsIn(sentence)){
   const owners=facts.filter(fact=>fact.amounts.some((item:any)=>item.amount===claim.amount&&item.currency===claim.currency));
   if(!owners.length){problems.push({code:'unknown_amount',amount:claim.amount});continue;}
   const named=owners.filter(fact=>mentions(sentence,fact));
   const fact=named[0]||(requested&&owners.find(item=>item.key===requested.key))||(owners.length===1&&!facts.some(other=>other.key!==owners[0].key&&mentions(sentence,other))?owners[0]:null);
   if(!fact){problems.push({code:'wrong_product',amount:claim.amount});continue;}
   if(requested&&fact.key!==requested.key){problems.push({code:'wrong_product',amount:claim.amount,product:fact.product});continue;}
   if(maxAgeDays>0&&fact.updated_at&&now-Date.parse(fact.updated_at)>maxAgeDays*86_400_000)problems.push({code:'stale_price',amount:claim.amount});
   if(fact.price_type==='from'&&!/\b(?:from|starting|starts?|begins?|minimum|at least)\b/i.test(sentence))problems.push({code:'missing_price_type',amount:claim.amount});
   if(fact.tax!=='unstated'&&!/\bvat\b/i.test(sentence))problems.push({code:'missing_tax',amount:claim.amount});
   if(fact.basis!=='one_off'&&basisOf(sentence)!==fact.basis)problems.push({code:'missing_basis',amount:claim.amount});
   if(fact.exclusions.length&&!states(answer,fact.exclusions))problems.push({code:'missing_exclusion',amount:claim.amount});
   if(fact.eligibility.length&&!states(answer,fact.eligibility))problems.push({code:'missing_eligibility',amount:claim.amount});
  }
 }
 return problems;
}

// What to say instead of an answer that failed: the approved wording of the requested product's price, a question
// when several products fit, or nothing when the price cannot be safely stated.
export function commercialFallback(facts:any[],resolution:any,{maxAgeDays=0,now=Date.now()}:{maxAgeDays?:number,now?:number}={}){
 if(resolution?.status==='ambiguous'){
  const names=[...new Set(resolution.candidates.map((fact:any)=>fact.product))].slice(0,4) as string[];
  return {kind:'clarification',answer:'Which one do you mean: '+names.slice(0,-1).join(', ')+(names.length>1?' or ':'')+names.at(-1)+'?'};
 }
 const fact=resolution?.status==='match'?resolution.fact:null;
 if(fact&&!(maxAgeDays>0&&fact.updated_at&&now-Date.parse(fact.updated_at)>maxAgeDays*86_400_000))return {kind:'quotation',answer:fact.wording,fact};
 return {kind:'unavailable',answer:''};
}
