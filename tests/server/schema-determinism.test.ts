import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,symlinkSync,cpSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// scripts/generate-schema.mjs must write byte-identical SQL on Windows, macOS and Linux, whatever the locale and
// whatever order the filesystem lists server/schemas in, and that output must be the committed database/001-initial.sql.
const root=resolve('.'),committed=readFileSync(join(root,'database/001-initial.sql'));
const hook=pathToFileURL(join(root,'tests/helpers/readdir-order.mjs')).href;
function generate(env:Record<string,string>){
 const dir=mkdtempSync(join(tmpdir(),'engage-schema-'));
 try{
  mkdirSync(join(dir,'server'));
  // A copy, not a link, so a Windows run without symlink rights still works.
  cpSync(join(root,'server/schemas'),join(dir,'server/schemas'),{recursive:true});
  execFileSync(process.execPath,['--import',hook,join(root,'scripts/generate-schema.mjs')],{cwd:dir,env:{...process.env,...env},stdio:'pipe'});
  return readFileSync(join(dir,'database/001-initial.sql'));
 }finally{rmSync(dir,{recursive:true,force:true});}
}
const runs:[string,Record<string,string>][]=[
 ['filesystem order, C locale',{LANG:'C',LC_ALL:'C'}],
 ['reversed order, en_GB',{LANG:'en_GB.UTF-8',LC_ALL:'en_GB.UTF-8',SCHEMA_READDIR_ORDER:'reverse'}],
 ['NTFS case-insensitive order, tr_TR',{LANG:'tr_TR.UTF-8',LC_ALL:'tr_TR.UTF-8',SCHEMA_READDIR_ORDER:'ntfs'}],
 ['shuffled order, de_DE',{LANG:'de_DE.UTF-8',LC_ALL:'de_DE.UTF-8',SCHEMA_READDIR_ORDER:'shuffle',SCHEMA_READDIR_SEED:'11'}],
 ['shuffled order, sv_SE',{LANG:'sv_SE.UTF-8',LC_ALL:'sv_SE.UTF-8',SCHEMA_READDIR_ORDER:'shuffle',SCHEMA_READDIR_SEED:'29'}],
];
for(const [label,env] of runs)test('schema generator is byte-identical to the committed 001: '+label,()=>{
 const out=generate(env);
 assert.ok(out.equals(committed),'Generated database/001-initial.sql differs from the committed file ('+label+')');
});
test('committed 001 uses CRLF only, with no bare LF or CR',()=>{
 const text=committed.toString('latin1');
 assert.equal(text.replaceAll('\r\n','').match(/[\r\n]/),null);
});
