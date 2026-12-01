// CH14 transcript import storage: imports live in their own tenant-scoped table, meet a strict contract before
// they are written, expire and are deleted, and interim imports held on the draft configuration move across
// without loss. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import {memoryService} from './helpers/memory-service.ts';
import {listImports,saveImport,deleteImport,importProblems,IMPORT_LIMIT,expiry} from '../../server/shared/transcript-store.ts';
import {applyRetention} from '../../server/shared/retention.ts';
import {schemas} from '../../server/runtime/schema.ts';

const workspace={id:'ws-a',owner_email:'owner@example.invalid',status:'active'};
const job=(n:number,extra:any={})=>({id:'import-'+'a'.repeat(11)+(n%10)+'-'+(Math.floor(n/10)+1),revision:Math.floor(n/10)+1,status:'proposed',file_name:'call-'+n+'.txt',format:'txt',purpose:'workflow_design',
 checksum:String(n%10).repeat(64),created_at:new Date().toISOString(),created_by:'owner@example.invalid',expires_at:expiry(),flags:[],redaction:{counts:{}},turns:[{id:'t1',speaker:'visitor',text:'Hello'}],proposal:{items:[]},merged_items:[],...extra});
const setup=(seed:any={})=>memoryService({Workspace:[workspace,{id:'ws-b',owner_email:'b@example.invalid',status:'active'}],...seed});

test('imports are stored one row per import in the TranscriptImport table, scoped to the workspace',async()=>{
 const {service,tables}=setup();
 const {record}=await listImports(service,workspace);
 await saveImport(service,record,job(1));
 assert.equal(tables.TranscriptImport.length,1);
 assert.equal(tables.TranscriptImport[0].workspace_id,'ws-a');assert.equal(tables.TranscriptImport[0].import_id,job(1).id);
 assert.equal(JSON.stringify(tables.BDConfigVersion).includes('call-1.txt'),false,'Nothing is written to the configuration record');
 const other=await listImports(service,{id:'ws-b',owner_email:'b@example.invalid'});
 assert.equal(other.imports.length,0,'Another customer sees nothing');
 const mine=(await listImports(service,workspace)).imports;
 assert.deepEqual(mine.map(item=>item.id),[job(1).id]);
 assert.equal(mine[0].file_name,'call-1.txt');assert.equal('workspace_id' in mine[0],false);
 await saveImport(service,record,{...mine[0],status:'merged',merged_items:['p1']});
 assert.equal(tables.TranscriptImport.length,1,'Saving again updates the same row');
 assert.deepEqual((await listImports(service,workspace)).imports[0].merged_items,['p1']);
 await deleteImport(service,record,job(1).id);
 assert.equal(tables.TranscriptImport.length,0);
 assert.equal(typeof schemas.TranscriptImport.properties.workspace_id,'object','Tenant erasure covers the table because it declares workspace_id');
});

test('an import that breaks the storage contract is refused and nothing is written',async()=>{
 const {service,tables}=setup();
 const {record}=await listImports(service,workspace);
 for(const bad of [{id:'../x'},{revision:0},{checksum:'abc'},{status:'live'},{turns:'text'},{proposal:{items:'x'}},{merged_items:'p1'},{expires_at:'soon'}])
  await assert.rejects(saveImport(service,record,job(2,bad)),/storage contract/,JSON.stringify(bad));
 assert.equal((tables.TranscriptImport||[]).length,0);
 assert.deepEqual(importProblems(job(2)),[]);
});

test('expired imports are deleted, not just hidden, and only the newest ten are kept',async()=>{
 const {service,tables}=setup();
 const {record}=await listImports(service,workspace);
 for(let n=0;n<IMPORT_LIMIT+2;n++)await saveImport(service,record,job(n));
 assert.equal(tables.TranscriptImport.length,IMPORT_LIMIT);
 tables.TranscriptImport[0].expires_at=new Date(Date.now()-1000).toISOString();
 const {imports}=await listImports(service,workspace);
 assert.equal(imports.length,IMPORT_LIMIT-1);assert.equal(tables.TranscriptImport.length,IMPORT_LIMIT-1,'The expired row is removed');
});

test('interim imports on the draft configuration move to the table and are cleared only after the copy',async()=>{
 const legacy=[job(3),job(4,{expires_at:new Date(Date.now()-1000).toISOString()}),job(5,{status:'broken'})];
 const {service,tables}=setup({BDConfigVersion:[{id:'draft-1',workspace_id:'ws-a',status:'draft',version:0,transcript_imports:legacy,conversation_web:{routes:[],nodes:[],edges:[]},conversation_web_revision:3}]});
 const failing={entities:new Proxy({},{get:(_,name:string)=>name==='TranscriptImport'?{...service.entities.TranscriptImport,create:async()=>{throw Error('table unavailable');}}:service.entities[name]})};
 await assert.rejects(listImports(failing,workspace),/table unavailable/);
 assert.equal(tables.BDConfigVersion[0].transcript_imports.length,3,'A failed copy leaves the interim imports in place');
 const {imports,record}=await listImports(service,workspace);
 assert.deepEqual(imports.map(item=>item.id),[job(3).id],'Live, valid imports move; expired ones are not carried forward');
 assert.deepEqual(tables.BDConfigVersion[0].transcript_imports,[]);
 assert.equal(tables.BDConfigVersion[0].conversation_web_revision,3,'The draft Conversation Web is untouched');
 assert.deepEqual(record.transcript_imports,[]);
 await listImports(service,workspace);
 assert.equal(tables.TranscriptImport.length,1,'Moving twice does not duplicate');
});

test('retention deletes expired transcript imports for every workspace not on legal hold',async()=>{
 const past=new Date(Date.now()-86_400_000).toISOString();
 const {service,tables,lock}=memoryService({Workspace:[{id:'ws-a',status:'active'},{id:'ws-held',status:'active',legal_hold:true}],
  TranscriptImport:[{id:'r1',workspace_id:'ws-a',import_id:'i1',expires_at:past},{id:'r2',workspace_id:'ws-a',import_id:'i2',expires_at:expiry()},{id:'r3',workspace_id:'ws-held',import_id:'i3',expires_at:past}]});
 await applyRetention({service,lock,processTranscripts:true,tenantEntities:[],beforePurge:async()=>{},eraseFiles:async()=>{}});
 assert.deepEqual(tables.TranscriptImport.map((row:any)=>row.id).sort(),['r2','r3']);
});
