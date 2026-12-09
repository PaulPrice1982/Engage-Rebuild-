import test from 'node:test';
import assert from 'node:assert/strict';
import {speakabilityIssues} from '../../server/shared/speakability.ts';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import * as access from '../../server/shared/access.ts';
import * as guards from '../../server/shared/guardrails.ts';
import * as maintenance from '../../server/shared/daily-maintenance.ts';
import * as website from '../../server/shared/website-workflow.ts';
import {HELP_ARTICLES} from '../../server/content/help-library.ts';
import {chunkText,retrieveChunks} from '../../server/shared/knowledge.ts';

const codes=(text:string)=>speakabilityIssues(text).map(issue=>issue.code);

test('well-written spoken knowledge raises no warnings',()=>{
 for(const sentence of [
  'Our Garden Studio 3x4 starts from £18,000 excluding VAT.',
  'The Garden Room costs £12,000 including VAT. Delivery and groundworks are not included.',
  'Consultations are free and last about an hour. We cover the whole of Kent and East Sussex.',
  'Installation usually takes two to three days. Every building comes with a ten-year guarantee.',
  'Please call us on 01234 567890 between 9am and 5pm, Monday to Friday, in the UK.',
 ])assert.deepEqual(speakabilityIssues(sentence),[],sentence);
});

test('a price with no product before it is flagged',()=>{
 for(const text of ['It costs £500.','From £200 per day.','Prices start at £9,500 including VAT.'])assert.deepEqual(codes(text),['price_without_product'],text);
 const [issue]=speakabilityIssues('It costs £500.');
 assert.equal(issue.excerpt,'It costs £500.');
 assert.match(issue.advice,/Name the product or service in the same sentence as its price/);
});

test('a price in a table row is flagged once and not also as a sentence',()=>{
 assert.deepEqual(codes('Product | Price\nGarden Studio 3x4 | £18,000\nGarden Room\t£12,000'),['price_in_table','price_in_table']);
 assert.deepEqual(codes('Colour | Finish\nOak | Oiled'),[],'tables without prices are left alone');
});

test('long sentences, symbols, web addresses and capitals are flagged with specific advice',()=>{
 const long=Array.from({length:45},(_,i)=>'word'+i).join(' ')+'.';
 assert.deepEqual(codes(long),['long_sentence']);
 assert.deepEqual(codes(Array.from({length:40},(_,i)=>'word'+i).join(' ')+'.'),[],'exactly 40 words is allowed');
 const symbols=speakabilityIssues('Fully insulated w/ double glazing & oak cladding, e.g. cedar.');
 assert.deepEqual(symbols.map(issue=>issue.code),['hard_symbols']);
 for(const phrase of ['"with"','"and"','"for example"'])assert.ok(symbols[0].advice.includes(phrase),phrase);
 for(const text of ['About 12 m² of floor space.','Approx. twelve square metres.','Doors, windows etc. are included.','That is, i.e. the base.','We cover Kent/Sussex.'])assert.deepEqual(codes(text),['hard_symbols'],text);
 assert.deepEqual(codes('Open 24/7.'),[],'numbers either side of a slash are not words');
 const web=speakabilityIssues('See https://example.com/prices or www.example.co.uk.');
 assert.deepEqual(web.map(issue=>[issue.code,issue.excerpt]),[['web_address','https://example.com/prices'],['web_address','www.example.co.uk']]);
 const caps=speakabilityIssues('Our ACME range uses LED lights and prices exclude VAT in GBP.');
 assert.deepEqual(caps.map(issue=>[issue.code,issue.excerpt]),[['all_caps_abbreviation','ACME'],['all_caps_abbreviation','LED']]);
 assert.match(caps[0].advice,/Write "ACME" in full/);
});

test('warnings are bounded, de-duplicated and excerpts are short',()=>{
 const issues=speakabilityIssues(Array.from({length:60},(_,i)=>`Item ${i} costs £${i+1} & more, see www.example${i}.com.`).join('\n'));
 assert.equal(issues.length,20);
 assert.equal(speakabilityIssues('It costs £5.\nIt costs £5.').length,1);
 const [long]=speakabilityIssues('word '.repeat(200)+'.');
 assert.ok(long.excerpt.length<=120);
 assert.deepEqual(speakabilityIssues(''),[]);
 assert.deepEqual(speakabilityIssues(undefined as any),[]);
});

test('knowledge review returns speakability warnings beside the content without blocking approval',async()=>{
 const {service}=memoryService({
  Workspace:[{id:'A',owner_email:'owner@example.invalid'}],
  KnowledgeSource:[{id:'s',workspace_id:'A',status:'ready',title:'Prices',approved:false}],
  KnowledgeChunk:[{id:'c',workspace_id:'A',source_id:'s',position:0,content:'Our Garden Studio 3x4 starts from £18,000 excluding VAT. It costs £500 to deliver w/ a crane.'}],
 });
 const {default:handler}=await loadSource('server/functions/manageKnowledgeSource/entry.ts',{
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>({email:'owner@example.invalid',role:'user'})},
  '../../shared/access.ts':access,'../../shared/guardrails.ts':guards,
  '../../shared/daily-maintenance.ts':maintenance,'../../shared/website-workflow.ts':website,
 });
 const call=async(action:string)=>{const res=await handler(new Request('https://engage-dev.mialab.co.uk/api/functions/manageKnowledgeSource',{method:'POST',body:JSON.stringify({action,sourceId:'s'})}));return {status:res.status,data:await res.json()};};
 const review=await call('review');
 assert.equal(review.status,200);
 assert.deepEqual(review.data.speakability.map((issue:any)=>issue.code),['price_without_product','hard_symbols']);
 assert.equal(review.data.speakability[0].excerpt,'It costs £500 to deliver w/ a crane.');
 const approved=await call('approve');
 assert.equal(approved.status,200);
 assert.equal(approved.data.ok,true);
});

test('help explains the hard to read aloud list and is retrievable',()=>{
 const article=(key:string)=>HELP_ARTICLES.find((row:any)=>row.key===key);
 for(const key of ['knowledge-text','knowledge-review']){assert.match(article(key).body,/Hard to read aloud/);/* Changed 09/12/2026: knowledge-review was reviewed again for the screen action audit, so the date may be later. */assert.ok(article(key).reviewed_at>='2026-12-01');assert.doesNotMatch(article(key).body,/—/);}
 assert.match(article('knowledge-review').body,/never block Approve for agent/);
 const chunks=HELP_ARTICLES.flatMap((row:any)=>chunkText(row.body,{maxChars:1200}).map((part:any,index:number)=>({id:row.key+'-'+index,source_id:row.key,source_title:row.title,content:part.content||part.text||part,search_text:(row.title+' '+(part.content||part.text||part)).toLowerCase()})));
 assert.ok(retrieveChunks(chunks,'Why does Review say my knowledge is hard to read aloud?',8).some((row:any)=>['knowledge-review','knowledge-text'].includes(row.source_id)));
});
