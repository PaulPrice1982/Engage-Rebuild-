// Knowledge uploads of spreadsheets, CSV files and zip files, several at once, with example conversations refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {loadSource} from './helpers/load-source.ts';
import {zip,xlsx} from './helpers/zip-fixture.ts';
import {parseCsv,rowLines,rowChunks,looksLikeConversationText,looksLikeConversationRows,unpackZip,knowledgeFromFile,CONVERSATION_REFUSAL,UPLOAD_LIMITS} from '../../server/shared/knowledge-files.ts';

const CATALOGUE=[['Gown','Designer','Price','Sizes'],['Aurora','Maison Blanc','£1,450','6 to 20'],['Celeste','Rosa Clara','£1,890','8 to 18'],['Isla','Pronovias','£2,250','6 to 22']];
const SCRIPT_TEXT=['Bride: Hi, I am getting married next June and wondered how appointments work?','Consultant: Congratulations! Appointments last about an hour and you can bring two guests.','Bride: Lovely, do I need to bring anything with me?','Consultant: Just bring any photos of dresses you like and suitable underwear.','Bride: Can I book for a Saturday morning?','Consultant: Of course, I will check what we have free on Saturdays for you.'].join('\n');
const noExtract=async()=>{throw Error('Not expected.');};

test('CSV parsing keeps quoted commas, line breaks and doubled quotes',()=>{
 const rows=parseCsv('﻿Name,Notes\r\n"Aurora","Lace, with a ""cathedral"" train"\r\nIsla,"Two lines\nof notes"\n');
 assert.deepEqual(rows,[['Name','Notes'],['Aurora','Lace, with a "cathedral" train'],['Isla','Two lines\nof notes']]);
 assert.deepEqual(parseCsv('Name;Price\nAurora;£1.450,00\n'),[['Name','Price'],['Aurora','£1.450,00']],'a semicolon export is read with its own separator');
});

test('spreadsheet rows become one "Heading: value" line each and chunks never split a row',()=>{
 const lines=rowLines([['Bridal price list'],...CATALOGUE]);
 assert.equal(lines[0],'Bridal price list','a title row above the headings is kept as plain text');
 assert.equal(lines[1],'Gown: Aurora; Designer: Maison Blanc; Price: £1,450; Sizes: 6 to 20');
 const many=Array.from({length:200},(_v,i)=>'Gown: Style '+i+'; Designer: House '+i+'; Price: £'+(1000+i)+'; Sizes: 6 to 20');
 const chunks=rowChunks(many,{maxChars:300});
 assert.ok(chunks.length>10);
 assert.ok(chunks.every(chunk=>chunk.split('\n').every(line=>many.includes(line))),'every chunk holds whole rows only');
 assert.equal(chunks.join('\n'),many.join('\n'),'nothing is lost or repeated');
 const long='Gown: Long; Notes: '+'x'.repeat(500);
 assert.deepEqual(rowChunks([long],{maxChars:300}),[long],'a row longer than a chunk still stays whole');
});

test('example conversations are recognised, while FAQs and catalogues are not',()=>{
 assert.equal(looksLikeConversationText(SCRIPT_TEXT),true);
 const faq=Array.from({length:6},(_v,i)=>'Q: Do you offer service '+i+'?\nA: Yes, we offer service '+i+' at every appointment we hold.').join('\n');
 assert.equal(looksLikeConversationText(faq),false,'a Q and A list is an FAQ, which is knowledge');
 assert.equal(looksLikeConversationText(rowLines(CATALOGUE).join('\n')),false,'row-aware catalogue text is not a conversation');
 const keyValues=Array.from({length:6},(_v,i)=>'Price: £'+(100+i)+'\nDelivery: '+(i+2)+' weeks').join('\n');
 assert.equal(looksLikeConversationText(keyValues),false,'repeated short "Heading: value" facts are not a conversation');
 assert.equal(looksLikeConversationRows([['ID','Character','Dialogue'],['BR1','Bride','Hello there'],['BR1','Consultant','Welcome to the shop']]),true,'ID / Character / Dialogue columns');
 assert.equal(looksLikeConversationRows(CATALOGUE),false);
});

test('a workbook becomes one source per sheet titled "<file> – <sheet>", and a script sheet is refused',async()=>{
 const book=xlsx([
  {name:'Gowns',rows:CATALOGUE},
  {name:'Accessories',rows:[['Item','Price'],['Cathedral veil','£295'],['Pearl tiara','£180'],['Lace bolero','£220']]},
  {name:'Scripts',rows:[['ID','Character','Dialogue'],['BR1','Bride','Can I try dresses before booking a venue?'],['BR1','Consultant','Of course, appointments are free.']]},
  {name:'Empty',rows:[]},
 ]);
 const outcome=await knowledgeFromFile('Price list.xlsx',book,{extract:noExtract});
 assert.deepEqual(outcome.sources.map(s=>s.title),['Price list – Gowns','Price list – Accessories']);
 assert.ok(outcome.sources[0].chunks!.every(chunk=>chunk.split('\n').every(line=>line.startsWith('Gown: '))),'rows stay whole in the stored chunks');
 assert.deepEqual(outcome.refused,[{file:'Price list.xlsx (Scripts)',message:CONVERSATION_REFUSAL}]);
});

test('zip files are unpacked within the caps; nested zips and unsupported files are skipped',()=>{
 const inner=zip({'a.txt':'x'});
 const report=unpackZip(zip({'docs/':'','docs/Prices.csv':'Item,Price\nVeil,£295\n','__MACOSX/docs/._Prices.csv':'junk','.DS_Store':'junk','inner.zip':inner,'photo.jpg':'binary','notes.md':'# Notes'}));
 assert.deepEqual(report.files.map(f=>f.name).sort(),['Prices.csv','notes.md']);
 assert.deepEqual(report.skipped.map(s=>s.file).sort(),['inner.zip','photo.jpg']);
 assert.match(report.skipped.find(s=>s.file==='inner.zip')!.reason,/inside a zip/);
 const tooMany=Object.fromEntries(Array.from({length:UPLOAD_LIMITS.zipFiles+1},(_v,i)=>['file'+i+'.txt','text '+i]));
 assert.throws(()=>unpackZip(zip(tooMany)),/more than 50 files/);
 const small={...UPLOAD_LIMITS,zipFileBytes:1000,zipTotalBytes:1500};
 const big=unpackZip(zip({'big.txt':'a'.repeat(2000),'ok.txt':'fine'}),{limits:small});
 assert.deepEqual(big.files.map(f=>f.name),['ok.txt']);assert.match(big.skipped[0].reason,/larger than 20 MB/);
 assert.throws(()=>unpackZip(zip({'one.txt':'a'.repeat(900),'two.txt':'b'.repeat(900)}),{limits:small}),/more than 60 MB/);
 assert.throws(()=>unpackZip(Buffer.from('not a zip')),/could not be read/);
});

async function harness({workspace={id:'A',owner_email:'owner@example.invalid'},extracted='The bridal shop offers free appointments lasting about one hour, with two guests welcome.'}:{workspace?:any,extracted?:string}={}){
 const {service,tables}=memoryService({Workspace:[workspace,{id:'B',owner_email:'other@example.invalid'}],KnowledgeSource:[],KnowledgeChunk:[]});
 let user:any={email:'owner@example.invalid',role:'user'};const stored:string[]=[];
 const deps={
  '../../runtime/client.ts':{createClientFromRequest:()=>({asServiceRole:service})},
  '../../shared/pilot.ts':{requestUser:async()=>user},
  '../../runtime/integrations.ts':{extractDocument:async(file:File,{accept}:any={})=>{const text=file.name.includes('script')?SCRIPT_TEXT:extracted;if(accept&&!accept(text))return {text,file_uri:''};stored.push(file.name);return {text,file_uri:'local-private:'+file.name};}},
 };
 const {default:documentHandler}=await loadSource('server/functions/ingestDocument/entry.ts',deps);
 const {default:textHandler}=await loadSource('server/functions/ingestText/entry.ts',deps);
 const upload=async(name:string,bytes:Buffer|string,{workspaceId='A',title=''}={})=>{
  const form=new FormData();form.set('workspaceId',workspaceId);if(title)form.set('title',title);form.set('file',new File([typeof bytes==='string'?bytes:new Uint8Array(bytes)],name));
  const res=await documentHandler(new Request('https://engage.example/api/functions/ingestDocument',{method:'POST',body:form}));
  return {status:res.status,data:await res.json()};
 };
 const text=async(body:any)=>{const res=await textHandler(new Request('https://engage.example/api/functions/ingestText',{method:'POST',body:JSON.stringify({workspaceId:'A',...body})}));return {status:res.status,data:await res.json()};};
 return {tables,upload,text,stored,setUser:(next:any)=>{user=next;}};
}

test('a CSV upload is parsed on the server into row-aware chunks that still need approval',async()=>{
 const {tables,upload}=await harness();
 const csv='Gown,Designer,Price\n"Aurora","Maison Blanc","£1,450"\nCeleste,Rosa Clara,"£1,890"\n';
 const r=await upload('Gowns.csv',csv);
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.equal(tables.KnowledgeSource.length,1);
 const source=tables.KnowledgeSource[0];
 assert.equal(source.title,'Gowns.csv');assert.equal(source.approved,false,'approval behaviour is unchanged');assert.equal(source.status,'ready');
 assert.deepEqual(tables.KnowledgeChunk.map((c:any)=>c.content),['Gown: Aurora; Designer: Maison Blanc; Price: £1,450\nGown: Celeste; Designer: Rosa Clara; Price: £1,890']);
});

test('a zip upload adds each supported file as its own source and reports what it skipped',async()=>{
 const {tables,upload,stored}=await harness();
 const archive=zip({
  'Prices.xlsx':xlsx([{name:'Gowns',rows:CATALOGUE}]),
  'Guide.pdf':'%PDF synthetic',
  'script.docx':'synthetic',
  'FAQ.md':'# Appointments\nAppointments are free and last about an hour. Please bring up to two guests.',
  'nested.zip':zip({'x.txt':'y'}),
 });
 const r=await upload('Shop documents.zip',archive);
 assert.equal(r.status,200,JSON.stringify(r.data));
 assert.deepEqual(tables.KnowledgeSource.map((s:any)=>s.title).sort(),['FAQ.md','Guide.pdf','Prices – Gowns']);
 assert.ok(tables.KnowledgeSource.every((s:any)=>s.approved===false));
 assert.deepEqual(r.data.refused,[{file:'script.docx',message:CONVERSATION_REFUSAL}]);
 assert.deepEqual(r.data.skipped.map((s:any)=>s.file),['nested.zip']);
 assert.deepEqual(stored,['Guide.pdf'],'a refused document is never kept in private storage');
});

test('a conversation script is refused with a pointer to Conversation flows, as a file or as pasted text',async()=>{
 const {tables,upload,text}=await harness();
 let r=await upload('Bridal script.txt',SCRIPT_TEXT);
 assert.equal(r.status,400);assert.equal(r.data.error,CONVERSATION_REFUSAL);
 r=await upload('Scripts.xlsx',xlsx([{name:'Scripts',rows:[['ID','Character','Dialogue'],['BR1','Bride','Hello, I am getting married'],['BR1','Consultant','Congratulations, how can I help?']]}]));
 assert.equal(r.status,400);assert.equal(r.data.error,CONVERSATION_REFUSAL);
 r=await upload('script.pdf','%PDF');
 assert.equal(r.status,400);assert.equal(r.data.error,CONVERSATION_REFUSAL);
 r=await text({title:'Example chat',content:SCRIPT_TEXT,type:'document',fileName:'chat.txt'});
 assert.equal(r.status,400);assert.equal(r.data.error,CONVERSATION_REFUSAL);
 assert.equal(tables.KnowledgeSource.length,0,'nothing became knowledge');
 r=await text({title:'Appointments',content:'Appointments are free and last about an hour. You can bring up to two guests with you.'});
 assert.equal(r.status,200,'ordinary pasted text still imports');
});

test('uploads are limited to the caller’s own workspace and to supported, reasonably sized files',async()=>{
 const {tables,upload,setUser}=await harness();
 assert.equal((await upload('Gowns.csv','Gown,Price\nAurora,£1450\nIsla,£2250\n',{workspaceId:'B'})).status,403);
 setUser({email:'intruder@example.invalid',role:'user'});
 assert.equal((await upload('Gowns.csv','Gown,Price\nAurora,£1450\nIsla,£2250\n')).status,403);
 setUser({email:'owner@example.invalid',role:'user'});
 assert.equal((await upload('tool.exe','MZ')).status,400);
 const r=await upload('Large.pdf',Buffer.alloc(UPLOAD_LIMITS.documentBytes+1));
 assert.equal(r.status,400);assert.match(r.data.error,/smaller than 10 MB/);
 assert.equal(tables.KnowledgeSource.length,0);
});
