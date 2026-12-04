// Production export from the local copy: source only, never local data or keys, and a zip the product itself can read.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {exportProduction,sourceFiles} from '../../scripts/export-production.mjs';
import {unpackZip} from '../../server/shared/knowledge-files.ts';

const folder=()=>{
 const root=mkdtempSync(join(tmpdir(),'engage-export-'));
 const put=(rel:string,text:string)=>{mkdirSync(join(root,rel,'..'),{recursive:true});writeFileSync(join(root,rel),text);};
 for(const rel of ['package.json','pnpm-lock.yaml','server/index.ts','src/main.jsx','.env.example','demo-customer/dist/index.html','tests/key.test.ts'])put(rel,'source '+rel);
 put('tests/key.test.ts',"const key='sk-synthetic-openai-key-for-tests-only';");
 for(const rel of ['node_modules/x/index.js','dist/index.html','var/engage.sqlite','.env','.env.local','local/engage.env','exports/old.zip','data.sqlite-wal','server/app.log','.git/config','.claude/worktrees/a/file.ts','release/engage/x.ts'])put(rel,'local only');
 return {root,put};
};

test('the export holds source only and the product can unpack it',()=>{
 const {root}=folder();
 try{
  assert.deepEqual(sourceFiles(root),['.env.example','demo-customer/dist/index.html','package.json','pnpm-lock.yaml','server/index.ts','src/main.jsx','tests/key.test.ts']);
  const result=exportProduction(root,{now:new Date('2026-12-04T09:30:00Z')});
  assert.match(result.file,/detent-engage-20261204-0930\.zip$/);
  assert.equal(result.files,7);
  const bytes=readFileSync(result.file);
  // The end-of-directory record lists every file; the product's own unpacker reads the HTML one back intact.
  assert.equal(bytes.readUInt16LE(bytes.length-12),7);
  const unpacked=unpackZip(bytes);
  assert.deepEqual(unpacked.files.map((f:any)=>Buffer.from(f.bytes).toString()),['source demo-customer/dist/index.html']);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the export stops when a file holds a real-looking key',()=>{
 const {root,put}=folder();
 try{
  put('server/config.ts',"export const key='sk-proj-"+'A'.repeat(40)+"';");
  assert.throws(()=>exportProduction(root),/server\/config\.ts/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('the export refuses an incomplete folder',()=>{
 const root=mkdtempSync(join(tmpdir(),'engage-export-'));
 try{assert.throws(()=>exportProduction(root),/not a complete Detent Engage copy/);}finally{rmSync(root,{recursive:true,force:true});}
});
