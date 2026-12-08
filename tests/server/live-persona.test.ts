// v0.7: the business's Assistant settings (instructions box, tone, sector persona and script) reach ChatGPT Live in typed
// chat and voice, below the safety, facts, policy, form and booking rules, within a fixed budget, with no extra database
// or model call per reply. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {buildInstructions} from '../../server/shared/live-brain.ts';
import {assistantSettingsBlock,personalityBlock,SETTINGS_BLOCK_START,SETTINGS_BLOCK_END,SETTINGS_BUDGET,PERSONALITY_MAX_CHARS} from '../../server/shared/seller-style.ts';
import {TYPED_CHAT_NOTE} from '../../server/shared/form-details.ts';
import {useLiveTurn} from '../../server/shared/live-chat.ts';
import {fixture,withNonGuidedOrigin} from './helpers/chat-fixture.ts';

const BRIDAL={id:'w-bridal',business_name:'Synthetic Bridal',sector:'retail',assistant_behaviour:{tone:'warm'},
 agent_instructions:'You are Rosie, the boutique\'s bridal stylist. Celebrate every bride. Never rush a decision.',
 sector_script:'1. Congratulate the bride and ask the wedding date.\n2. Ask what style she loves.\n3. Collect her name, email and phone number for the appointment.'};
const LAW={id:'w-law',business_name:'Synthetic Law',sector:'law_firm',assistant_behaviour:{tone:'formal'},agent_instructions:'Be precise and discreet. Refer to us as the firm.'};

test('two workspaces with different tone and instructions get different Live instructions, in text and voice',()=>{
 for(const channel of ['text','voice'] as const){
  const a=buildInstructions({workspace:BRIDAL,channel}),b=buildInstructions({workspace:LAW,channel});
  assert.notEqual(a,b);
  assert.ok(a.includes('Tone: warm.')&&a.includes('Rosie')&&a.includes('Congratulate the bride')&&a.includes('Persona (Retail and e-commerce)'),channel+': the bridal settings reach Live');
  assert.ok(b.includes('Tone: formal.')&&b.includes('precise and discreet')&&b.includes('Persona (Law firm)'),channel+': the law firm settings reach Live');
  assert.ok(!a.includes('discreet')&&!b.includes('Rosie'),channel+': nothing crosses between businesses');
 }
 // A changed instructions box changes the instructions on the next build (the memo is keyed by the settings).
 const before=buildInstructions({workspace:BRIDAL,channel:'text'}),after=buildInstructions({workspace:{...BRIDAL,agent_instructions:'You are Bea. Keep it brief.'},channel:'text'});
 assert.ok(before.includes('Rosie')&&after.includes('You are Bea')&&!after.includes('Rosie'));
 // A workspace with no settings gets no block at all.
 assert.equal(assistantSettingsBlock({business_name:'Plain'}),'');
});

test('the settings sit below the safety, facts, form and booking rules and say those rules win',()=>{
 const text=buildInstructions({workspace:BRIDAL,channel:'text',examples:['Visitor: hi\nYou: Hello'],core:'Appointments last ninety minutes.'});
 const at=text.indexOf(SETTINGS_BLOCK_START);
 for(const rule of ['FACTS:','HOLDING:','BOOKING:','CONTACT DETAILS (typed chat)','CORE KNOWLEDGE'])assert.ok(text.indexOf(rule)>-1&&text.indexOf(rule)<at,rule+' comes before the settings');
 assert.ok(text.indexOf('EXAMPLE CONVERSATIONS')>at,'examples come after');
 assert.match(text.slice(at,text.indexOf(SETTINGS_BLOCK_END)),/never adds a fact, price or promise, and every rule above \(facts, safety, policies, contact details, booking and the conversation flow\) wins/);
});

test('the form rule still holds: typed chat never asks for contact details from the script, voice does',()=>{
 const typed=buildInstructions({workspace:BRIDAL,channel:'text'}),voice=buildInstructions({workspace:BRIDAL,channel:'voice'});
 assert.ok(typed.includes('Collect her name, email and phone number for the appointment. '+TYPED_CHAT_NOTE),'the typed script step carries the form note');
 assert.ok(typed.includes('CONTACT DETAILS (typed chat): never ask the visitor for their name'),'the typed contact rule is unchanged');
 assert.ok(!voice.includes(TYPED_CHAT_NOTE)&&voice.includes('Collect her name, email and phone number for the appointment.')&&voice.includes('CONTACT DETAILS (voice call)'),'voice collects details by voice');
});

test('the settings are within a fixed budget however long the instructions box is',()=>{
 const long={...BRIDAL,agent_instructions:'Be lovely. '.repeat(2000),sector_script:'1. Ask the date.\n'.repeat(500)};
 const block=assistantSettingsBlock(long,'text');
 assert.ok(block.length<=SETTINGS_BUDGET.total+SETTINGS_BLOCK_END.length+2,'settings block '+block.length);
 const grown=buildInstructions({workspace:{...long,seller_style:{block:'x'.repeat(1200)}},channel:'text'}).length-buildInstructions({workspace:{business_name:long.business_name},channel:'text'}).length;
 assert.ok(grown<=PERSONALITY_MAX_CHARS,'instructions grow by at most '+PERSONALITY_MAX_CHARS+' characters ('+grown+')');
 assert.equal(personalityBlock({business_name:'x',seller_style:{block:'y'.repeat(1201)}}),'','an over-budget cached block is left out');
});

test('Live voice and typed chat both build their instructions from the workspace record they already hold',()=>{
 const voice=readFileSync('server/runtime/live-voice.ts','utf8');
 assert.match(voice,/buildInstructions\(\{workspace,[^}]{0,300}channel:'voice'/,'the voice session passes the workspace');
 assert.match(readFileSync('server/shared/live-chat.ts','utf8'),/buildInstructions\(\{workspace,[^}]{0,300}channel:'text'/,'typed chat passes the workspace');
 assert.doesNotMatch(readFileSync('server/shared/seller-style.ts','utf8'),/entities|fetch\(|await /,'compiling the settings reads nothing and calls nothing');
});

// The whole typed turn, run twice: with and without Assistant settings and a published seller block. The settings
// reach Live's instructions; the number of database reads and model calls is the same.
test('no extra database read or model call on the reply path',(t)=>withNonGuidedOrigin(async()=>{
 const saved=process.env.OPENAI_API_KEY;process.env.OPENAI_API_KEY='test-key';
 try{
  const run=async(extra:any)=>{
   const ctx=await fixture({workspaceExtra:extra});
   let reads=0;for(const name of new Set([...Object.keys(ctx.tables),...readdirSync('server/schemas').map(f=>f.replace('.jsonc',''))])){let rows=ctx.tables[name]||[];Object.defineProperty(ctx.tables,name,{get(){reads++;return rows;},set(v){rows=v;},enumerable:true,configurable:true});}
   const seen:any[]=[];
   useLiveTurn(async(args:any)=>{seen.push(args.instructions);return {reply:'Lovely. When is the big day?',calls:[],lookups:[],timings:{first_text_ms:5,total_ms:6}};});
   const body=await (await ctx.post(ctx.chat,{message:'Hello, I am looking for a wedding dress'})).json();
   assert.equal(body.answer,'Lovely. When is the big day?');
   return {reads,calls:seen.length,instructions:seen[0]};
  };
  // Both have materialised assistant settings, so the only difference is what this change adds.
  // The first turn fills the short-lived caches (platform switch 2 s, actions 15 s, core pack); it is not compared.
  // The clock (Date only; timers run normally) is then held still for the compared turns, so no cache can expire
  // between them however loaded the machine is. Previously the 2-second platform-switch cache could lapse between
  // runs, adding a PilotSettings read to one side only, and each side took the fewer reads of two runs to hide it.
  await run({assistant_behaviour:{}});
  t.mock.timers.enable({apis:['Date'],now:Date.now()});
  const styledExtra={sector:'retail',assistant_behaviour:{tone:'warm'},agent_instructions:'You are Rosie. Celebrate every bride.',seller_style:{block:'- Greeting: Opens with "Oh, how exciting".',revision:1}};
  const plain=await run({assistant_behaviour:{}});
  const styled=await run(styledExtra);
  assert.ok(!plain.instructions.includes(SETTINGS_BLOCK_START));
  assert.ok(styled.instructions.includes('You are Rosie')&&styled.instructions.includes('Oh, how exciting'),'settings and seller style reach Live');
  assert.equal(styled.calls,1,'one model turn, as before');assert.equal(plain.calls,1);
  assert.equal(styled.reads,plain.reads,'the same number of database reads ('+plain.reads+')');
 }finally{useLiveTurn(null);if(saved===undefined)delete process.env.OPENAI_API_KEY;else process.env.OPENAI_API_KEY=saved;}
}));
