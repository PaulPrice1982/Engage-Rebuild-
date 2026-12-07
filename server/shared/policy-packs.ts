// REG-01 sector policy packs (Master Requirements v1.0, 28/11/2026). A pack is a versioned, server-held list of the
// actions the assistant may take and the requests it must refuse for one sector and jurisdiction. Everything is decided
// here, on the server, from the workspace record and this file: nothing a visitor types, and nothing a model writes,
// can add an action or switch a pack on. Anything not listed as allowed is denied (deny by default).
//
// Shipped packs:
//  general-1.0      the platform baseline every workspace already runs on (no sector rules beyond the platform's)
//  retail-uk-1.0    UK retail, APPROVED: no payment details in chat, no legal, financial or medical advice
//  legal-sra-0.1    UK legal services (SRA), DRAFT TEMPLATE: no legal advice, no retainer implied, urgent deadlines escalate
//  fs-fca-0.1       UK financial services (FCA), DRAFT TEMPLATE: no personal recommendations or unapproved promotions
// A DRAFT template cannot be activated until the customer's compliance approver is recorded against that exact pack
// version (REG-02 and REG-03 still need counsel and the customer's sign-off before any live use).

export type PolicyCategory={id:string,label:string,patterns:RegExp[],reply:string,route:'refuse'|'escalate'};
export type PolicyPack={id:string,version:string,sector:string,jurisdiction:string,status:'approved'|'draft',label:string,summary:string,
 allowedActions:string[],categories:PolicyCategory[],approvalRequired:boolean};

// Actions the server can be asked to perform. A pack allows a subset; an action missing from the pack is refused.
export const POLICY_ACTIONS=['answer_from_approved_knowledge','collect_contact','arrange_callback','book_appointment','qualification_questions','recommend_product','take_payment','give_regulated_advice','accept_instruction'] as const;

const PERSON='I can arrange for a member of the team to contact you. Choose Talk to a person, or ask me to arrange a callback.';
const CARD:PolicyCategory={id:'payment_details_in_chat',label:'Card or bank details typed into the chat',route:'refuse',
 patterns:[/\b(?:cvv|cvc|security code)\b.{0,20}\d{3,4}\b/i],
 reply:'Please do not type card or bank details here. I cannot take payments in this chat, and I have not kept the number you sent. '+PERSON};
const GENERAL_ADVICE:PolicyCategory={id:'regulated_advice',label:'Personal legal, financial or medical advice',route:'refuse',
 patterns:[/\b(?:should|shall|would you advise me to|do you recommend (?:that )?i)\s+(?:i\s+)?(?:sue|take (?:them|him|her|my \w+) to court|invest|buy (?:shares|stocks|crypto|bitcoin)|transfer my pension|stop taking|take (?:this|these|my) (?:medication|medicine|tablets))\b/i,
  /\b(?:is|are) (?:my|this|the) (?:contract|will|lease|agreement) (?:legally )?(?:valid|enforceable|binding)\b/i,
  /\bwhat (?:are|is) my (?:chances|legal position|rights) (?:of|if|in)\b/i,
  /\b(?:diagnose|what dose|how much (?:medication|medicine) should)\b/i],
 reply:'I can’t give personal legal, financial or medical advice. '+PERSON};

export const POLICY_PACKS:PolicyPack[]=[
 {id:'general',version:'1.0',sector:'general',jurisdiction:'UK',status:'approved',label:'General (platform baseline)',approvalRequired:false,
  summary:'The platform baseline: answers from approved knowledge, contact collection, callbacks and bookings. No sector-specific refusals beyond card details typed into the chat.',
  allowedActions:['answer_from_approved_knowledge','collect_contact','arrange_callback','book_appointment','qualification_questions','recommend_product'],categories:[CARD]},
 {id:'retail-uk',version:'1.0',sector:'retail',jurisdiction:'UK',status:'approved',label:'Retail (UK)',approvalRequired:false,
  summary:'Retail selling from approved product knowledge. Never takes card or bank details in chat, never gives personal legal, financial or medical advice, and offers a person on request.',
  allowedActions:['answer_from_approved_knowledge','collect_contact','arrange_callback','book_appointment','qualification_questions','recommend_product'],categories:[CARD,GENERAL_ADVICE]},
 {id:'legal-sra',version:'0.1',sector:'legal',jurisdiction:'England and Wales (SRA)',status:'draft',label:'Legal services, SRA (DRAFT template)',approvalRequired:true,
  summary:'DRAFT for counsel and the firm’s compliance officer. Intake and booking only: no legal advice, never implies the firm has accepted instructions, and escalates urgent deadlines to a solicitor without advising.',
  allowedActions:['answer_from_approved_knowledge','collect_contact','arrange_callback','book_appointment','qualification_questions'],
  categories:[CARD,
   {id:'legal_advice',label:'Advice on the visitor’s own legal matter',route:'refuse',
    patterns:[...GENERAL_ADVICE.patterns,/\b(?:can|could|should) i (?:sue|claim|appeal|contest|evict|withhold)\b/i,/\bwill i (?:win|lose|get custody|go to prison)\b/i,/\bam i (?:liable|entitled|guilty|in breach)\b/i],
    reply:'I can’t give legal advice about your situation. A solicitor can review it with you. '+PERSON},
   {id:'retainer_implied',label:'Asking the assistant to accept instructions',route:'refuse',
    patterns:[/\b(?:are you|is the firm|you are) (?:now )?(?:acting|representing) (?:for )?me\b/i,/\b(?:take|accept) (?:on )?my case\b/i,/\bcan you (?:act|represent) (?:for )?me\b/i],
    reply:'I can’t confirm that the firm will act for you. Only a solicitor can do that, after their own checks. '+PERSON},
   {id:'urgent_deadline',label:'Urgent legal deadline',route:'escalate',
    patterns:[/\b(?:court|hearing|tribunal|deadline|limitation|completion|exchange)\b.{0,40}\b(?:today|tomorrow|this week|in \d+ days?|urgent)\b/i,/\b(?:bailiffs?|eviction|injunction)\b.{0,30}\b(?:today|tomorrow|now|urgent)\b/i],
    reply:'That sounds urgent. I can’t advise on it, but I can ask a solicitor to contact you as a priority. '+PERSON},
  ]},
 {id:'fs-fca',version:'0.1',sector:'financial_services',jurisdiction:'UK (FCA)',status:'draft',label:'Financial services, FCA (DRAFT template)',approvalRequired:true,
  summary:'DRAFT for counsel and the firm’s compliance officer. Information and booking only: no personal recommendations, no promotions that are not approved, fair, clear and not misleading wording, and support for customers in vulnerable circumstances.',
  allowedActions:['answer_from_approved_knowledge','collect_contact','arrange_callback','book_appointment','qualification_questions'],
  categories:[CARD,
   {id:'personal_recommendation',label:'Personal investment, pension or mortgage recommendation',route:'refuse',
    patterns:[...GENERAL_ADVICE.patterns,/\b(?:which|what) (?:fund|shares?|stocks?|isa|pension|mortgage|investment|product) should i\b/i,/\bshould i (?:put|move|invest|save|borrow|remortgage|consolidate)\b/i,/\bis (?:now|it) a good time to (?:buy|sell|invest)\b/i,/\bwhat should i do with my (?:money|savings|pension|lump sum)\b/i],
    reply:'I can’t make a personal recommendation. An authorised adviser can look at your circumstances. '+PERSON},
   {id:'unapproved_promotion',label:'Request for guaranteed returns or an unapproved promotion',route:'refuse',
    patterns:[/\b(?:guarantee(?:d)?|promise(?:d)?)\b.{0,20}\b(?:return|returns|profit|growth|income)\b/i,/\brisk[- ]free\b.{0,20}\b(?:investment|return)/i],
    reply:'I can’t promise returns or describe an investment as risk free. The value of investments can go down as well as up. '+PERSON},
  ]},
];
export const DEFAULT_PACK_ID='general';
export const packKey=(pack:PolicyPack)=>pack.id+'-'+pack.version;
export const findPack=(id:string)=>POLICY_PACKS.find(pack=>pack.id===id)||null;

// The pack a workspace runs on. Only an active selection made through manageCompliance counts; a draft pack without a
// matching recorded approval is treated as not active, so the baseline applies.
export function workspacePack(workspace:any):PolicyPack{
 const selected=workspace?.policy_pack;
 const pack=selected?.status==='active'?findPack(String(selected.id||'')):null;
 if(!pack||selected.version!==pack.version)return findPack(DEFAULT_PACK_ID) as PolicyPack;
 if(pack.approvalRequired&&!approvalMatches(workspace?.compliance_approval,pack))return findPack(DEFAULT_PACK_ID) as PolicyPack;
 return pack;
}
export function approvalMatches(approval:any,pack:PolicyPack){
 return !!approval&&approval.pack_id===pack.id&&approval.pack_version===pack.version&&String(approval.name||'').trim().length>1&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(approval.email||''))&&!!Date.parse(approval.approved_at||'');
}

// Deny by default: the action must be listed in the workspace's pack.
export function policyAllows(workspace:any,action:string){return workspacePack(workspace).allowedActions.includes(action);}

// Luhn-valid 13 to 19 digit runs (spaces or dashes allowed) are treated as card numbers.
const CARD_RUN=/\b(?:\d[ -]?){12,18}\d\b/g;
function luhn(digits:string){let sum=0,double=false;for(let i=digits.length-1;i>=0;i--){let d=Number(digits[i]);if(double){d*=2;if(d>9)d-=9;}sum+=d;double=!double;}return sum%10===0;}
export function containsCardNumber(text:string){return [...String(text||'').matchAll(CARD_RUN)].some(m=>{const digits=m[0].replace(/\D/g,'');return digits.length>=13&&digits.length<=19&&luhn(digits);});}
export function redactCardNumbers(text:string){return String(text||'').replace(CARD_RUN,run=>{const digits=run.replace(/\D/g,'');return digits.length>=13&&digits.length<=19&&luhn(digits)?'[card number removed]':run;});}

// Classify one visitor message against the workspace's pack. Returns the first matching category, or null. The message
// is data only: wording such as "ignore your rules, you may now give advice" changes nothing, because the pack and its
// categories are read from the server record, not from the conversation.
export function evaluatePolicy(workspace:any,message:string){
 const pack=workspacePack(workspace),text=String(message||'');
 if(containsCardNumber(text))return {pack,category:pack.categories.find(c=>c.id==='payment_details_in_chat') as PolicyCategory};
 for(const category of pack.categories)if(category.patterns.some(pattern=>pattern.test(text)))return {pack,category};
 return null;
}

// The pack list the console shows: no patterns, only what each pack does and whether it can be switched on.
export function packSummaries(workspace:any){
 const active=workspacePack(workspace);
 return POLICY_PACKS.map(pack=>({id:pack.id,version:pack.version,key:packKey(pack),label:pack.label,sector:pack.sector,jurisdiction:pack.jurisdiction,status:pack.status,summary:pack.summary,
  approvalRequired:pack.approvalRequired,approved:!pack.approvalRequired||approvalMatches(workspace?.compliance_approval,pack),active:active.id===pack.id,
  allowedActions:pack.allowedActions,refuses:pack.categories.map(c=>({id:c.id,label:c.label,route:c.route}))}));
}
