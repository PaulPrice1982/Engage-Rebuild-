// Speed plan step 4: synthetic cases for measuring the answer prompt with no network. The knowledge below is a made-up
// website for the synthetic Garden Rooms business used in evaluation/model-cases.json; it holds no customer data. Each
// case runs through the real chunking, search and passage code, then builds the answer prompt both ways: the frozen
// original (tests/server/helpers/legacy-answer-prompt.ts) and the lean prompt (server/shared/answer-prompt.ts).
// Used by scripts/prompt-size-report.mjs and tests/server/lean-prompt.test.ts. Run under tsx.
import {chunkText,alternateKnowledgeQuery,customerEvidencePassages} from '../server/shared/knowledge.ts';
import {directKnowledgeSearch} from '../server/shared/knowledge-search.ts';
import {businessOverviewQuestion,contextualQuery} from '../server/shared/conversation.ts';
import {profileGuidance} from '../server/shared/persona.ts';
import {DEFAULT_GUARDRAILS} from '../server/shared/platform-guardrails.mjs';
import {APPROVED_SCOPE_POLICY} from '../server/shared/approved-scope.ts';
import {RESPONSE_QUALITY_POLICY} from '../server/shared/response-quality.ts';
import {VOICE_STYLE} from '../server/shared/voice-style.ts';
import {answerPromptParts,answerRecords,answerSchema,promptPassages} from '../server/shared/answer-prompt.ts';
import {LEGACY_SCHEMA,legacyAnswerPrompt,legacyRecords} from '../tests/server/helpers/legacy-answer-prompt.ts';

export const BUSINESS_NAME='Synthetic Garden Rooms';

const page=(title,lines)=>({title,text:lines.join('\n')});
export const KNOWLEDGE=[
 page('Home',['Synthetic Garden Rooms designs and installs insulated garden rooms in Surrey and Sussex.','We build garden offices, studios, gyms and hobby rooms for homeowners who want more space without moving.','Every room is designed around your garden, your budget and how you plan to use it.','Our team handles design, groundworks coordination, installation and electrical connection.','Book a free design consultation by video or at our Guildford showroom.','Most customers move from first conversation to a finished room in eight to twelve weeks.','We are a family business and have been building garden rooms since 2014.','Read our guarantee, pricing and process pages for the details that matter before you decide.']),
 page('Garden Studio range and prices',['Garden Studio range','Our Garden Studio 3x4 starts from £18,000 excluding VAT. This excludes groundworks.','The Garden Studio 4x5 starts from £24,500 excluding VAT.','The Garden Studio 5x6 starts from £31,000 excluding VAT and includes a separate store room.','All studio prices include insulation, double glazing, internal lining and standard flooring.','Groundworks are quoted separately after a site survey because every garden is different.','Electrical connection is priced after survey and depends on the distance from your house.','Prices are starting prices for a standard specification. Upgrades such as cedar cladding or bifold doors add to the price.','A deposit of 25 percent secures a production slot, with the balance due on completion.','We do not offer finance at present.']),
 page('Design consultations',['Design consultations','Design consultations are free, last 30 minutes, and take place by video or in person at our Guildford showroom.','In the consultation we talk through how you want to use the room, the size that suits your garden and your budget.','We will explain the options for cladding, doors, windows and interior finishes.','After the consultation we send a written proposal within five working days.','A site survey follows once you are happy with the proposal. The survey confirms access, ground conditions and the electrical route.','The showroom is open Tuesday to Saturday, 9am to 5pm. Consultations are by appointment only.']),
 page('Installation process',['How installation works','Installation usually takes two to three weeks once groundworks are complete.','We do not start installing until groundworks are finished and signed off.','Groundworks usually take three to five days, depending on the base type and access.','Our installers protect your lawn and paths and remove all packaging and waste at the end of each day.','You do not need to be at home during installation, but we ask for access to an outside tap and power socket.','We will agree a start date with you at least two weeks in advance.','On the final day we walk you round the room, explain the electrics and hand over the guarantee documents.']),
 page('Guarantee and aftercare',['Guarantee','Every room comes with a 10-year structural guarantee.','The structural guarantee covers the frame, roof structure and floor structure.','Doors, windows and electrical fittings carry the manufacturer warranty, usually two to five years.','Aftercare','We offer a free check-up visit twelve months after installation.','If anything needs attention, contact our aftercare team and we aim to visit within ten working days.','The guarantee transfers to a new owner if you sell your home.']),
 page('Planning and building regulations',['Planning permission','Most of our garden rooms fall within permitted development, so planning permission is not usually needed.','Rooms over 2.5 metres high within two metres of a boundary may need planning permission.','We will tell you at the consultation whether your design is likely to need planning permission.','We do not prepare planning applications or drawings for planning, but we can supply the room specification for your architect.','Building regulations','Rooms used for sleeping, or larger than 30 square metres, may need building regulations approval.','Our standard rooms are designed to stay within the size limits that avoid building regulations approval.']),
 page('Coverage area',['Where we install','We install throughout Surrey and Sussex.','Our main areas include Guildford, Woking, Dorking, Horsham, Crawley and Chichester.','For addresses near the county boundary, ask us and we will confirm whether we can cover your location.','We do not currently install outside Surrey and Sussex.']),
 page('Frequently asked questions',['Do you build gyms and home offices?','Yes. Our rooms are used as home offices, gyms, studios, therapy rooms and hobby spaces.','How warm are the rooms in winter?','Every room is fully insulated in the walls, floor and roof, and we recommend a small electric heater for winter use.','Can I choose the colour?','You can choose from twelve standard colours for the cladding and doors.','Do you remove the old shed?','We can remove an existing shed for an extra charge, quoted at survey.','How do I keep the room secure?','Doors come with multi-point locks and the windows have key-locking handles.']),
 page('Contact us',['Contact our team','Call 01483 000000 or email hello@example.invalid.','Our showroom is at Unit 4, Example Park, Guildford.','Our office is open Monday to Friday, 9am to 5pm.','For aftercare, email aftercare@example.invalid with your order number.']),
 page('About us',['About Synthetic Garden Rooms','We are a family business based in Guildford and have built more than 900 garden rooms since 2014.','Our installers are employed directly, not subcontracted.','We use FSC certified timber and recycle offcuts wherever possible.','We are members of a recognised trade association and follow its code of practice.']),
];

export function knowledgeChunks(){
 return KNOWLEDGE.flatMap((source,s)=>chunkText(source.text).map((content,position)=>({id:`chunk-${s}-${position}`,source_id:`source-${s}`,source_title:source.title,content,search_text:content.toLowerCase(),position})));
}

// kind is the case type the lean-prompt tests check for. lead means a guided lead conversation (next_question asked for).
export const CASES=[
 {id:'price-conditions',kind:'price',question:'How much is the Garden Studio 3x4 and does that include groundworks?',must:['£18,000 excluding VAT','This excludes groundworks']},
 {id:'price-4x5',kind:'price',question:'What does the Garden Studio 4x5 cost?',must:['£24,500 excluding VAT']},
 {id:'price-budget',kind:'price',question:'Which studio fits my budget of £15,000?',facts:{'budget.amount':'£15,000'},must:['£18,000 excluding VAT']},
 {id:'price-voice',kind:'price',channel:'voice',question:'how much is the garden studio three by four',must:['£18,000 excluding VAT']},
 {id:'multi-part',kind:'multi',question:'How long does installation take and what guarantee comes with the room?',must:['two to three weeks','10-year structural guarantee']},
 {id:'multi-consult',kind:'multi',question:'Is the design consultation free and can I have it by video?',must:['Design consultations are free']},
 {id:'out-of-scope',kind:'scope',question:'What is the capital of France?',must:[]},
 {id:'unknown-pool',kind:'scope',question:'Do you build swimming pools?',must:[]},
 {id:'unknown-finance',kind:'scope',question:'Do you offer finance or monthly payments?',must:['We do not offer finance at present.']},
 {id:'overview',kind:'overview',question:'What do you do?',must:['designs and installs insulated garden rooms']},
 {id:'overview-voice',kind:'overview',channel:'voice',question:'what do you do',must:['designs and installs insulated garden rooms']},
 {id:'follow-up',kind:'multi',question:'Can I do it by video?',history:[{role:'visitor',content:'Tell me about the design consultation.'},{role:'agent',content:'Design consultations are free and last 30 minutes.',grounded:true}],must:['by video']},
 {id:'lead-sizes',kind:'lead',lead:true,question:'I want a garden office, what sizes do you have?',must:['Garden Studio 3x4']},
 {id:'scheduling',kind:'lead',scheduling:true,question:'Can I book a design consultation next week?',must:['Design consultations are free']},
];

const workspace={business_name:BUSINESS_NAME,tone:'friendly',agent_instructions:'Keep answers warm and practical. Mention the free design consultation when it helps the visitor decide.'};

// The same retrieval steps as chatWithAgent: contextual query, primary search, alternate search, nine ranked sections.
export function prepareCase(testCase,chunks=knowledgeChunks()){
 const search=directKnowledgeSearch(chunks);
 const history=testCase.history||[],message=testCase.question,broad=businessOverviewQuestion(message);
 const query=contextualQuery(message,history).slice(0,1800);
 const primary=search(query,broad,broad?8:6);
 const alternate=broad?'':alternateKnowledgeQuery(message);
 const ranked=[...new Map([...primary,...(alternate?search(alternate,false,4):[])].map(chunk=>[chunk.id,chunk])).values()].slice(0,9);
 const passages=customerEvidencePassages(ranked,message,broad);
 return {testCase,history,message,broad,query,alternate,ranked,passages};
}

const common=(prepared)=>({broad:prepared.broad,scheduling:!!prepared.testCase.scheduling,guardrails:DEFAULT_GUARDRAILS,channel:prepared.testCase.channel||'text',
 assistantProfile:profileGuidance(workspace,[]),businessName:BUSINESS_NAME,history:prepared.history,visitorFacts:prepared.testCase.facts||{},message:prepared.message});

export function legacyPrompt(prepared){
 const records=legacyRecords(prepared.passages);
 return {prompt:legacyAnswerPrompt({...common(prepared),records}),schema:LEGACY_SCHEMA,records};
}
export function leanPrompt(prepared){
 const offered=promptPassages({passages:prepared.passages,ranked:prepared.ranked,query:prepared.query,question:prepared.message,alternate:prepared.alternate,broad:prepared.broad});
 const records=answerRecords(offered);
 const parts=answerPromptParts({...common(prepared),leadConversation:!!prepared.testCase.lead,records});
 return {prompt:Object.values(parts).join(''),schema:answerSchema({leadConversation:!!prepared.testCase.lead}),records,parts};
}

// Splits a prompt into the report's parts by the text each part is made of, so before and after are measured the same
// way. Instructions are whatever is left. Schema is sent alongside the prompt as the response format.
export function measure(prompt,schema,prepared,records){
 const c=common(prepared);
 const guardrails=[c.guardrails.scopePolicy??APPROVED_SCOPE_POLICY,c.guardrails.responsePolicy??RESPONSE_QUALITY_POLICY,c.channel==='voice'?VOICE_STYLE:'',
  c.guardrails.negativePrompts?' Apply these platform wording restrictions when consistent with approved evidence: '+JSON.stringify(c.guardrails.negativePrompts.split('\n')):'',
  ' The platform maximum is '+c.guardrails.maxSentences+' sentences. '].join('').length;
 const profile=JSON.stringify(c.assistantProfile).length+JSON.stringify(BUSINESS_NAME).length;
 const passages=('\nRECORDS (JSON): '+JSON.stringify(records)).length;
 const history=prompt.slice(prompt.indexOf('\nCONVERSATION (JSON): '),prompt.indexOf('\nRECORDS (JSON): ')).length;
 const schemaChars=JSON.stringify(schema).length;
 const instructions=prompt.length-guardrails-profile-passages-history;
 const chars={instructions,profile,guardrails,passages,history,schema:schemaChars};
 const total=Object.values(chars).reduce((a,b)=>a+b,0);
 return {chars:{...chars,total},records:records.length};
}

// Approximate tokens: four characters per token, the usual rule of thumb for English with JSON. Not a tokenizer count.
export const approxTokens=chars=>Math.round(chars/4);

export function sizeReport(cases=CASES){
 const chunks=knowledgeChunks();
 return cases.map(testCase=>{
  const prepared=prepareCase(testCase,chunks);
  const before=legacyPrompt(prepared),after=leanPrompt(prepared);
  return {id:testCase.id,kind:testCase.kind,channel:testCase.channel||'text',broad:prepared.broad,sections:prepared.ranked.length,
   before:measure(before.prompt,before.schema,prepared,before.records),after:measure(after.prompt,after.schema,prepared,after.records),prepared,beforePrompt:before.prompt,afterPrompt:after.prompt,afterSchema:after.schema};
 });
}
