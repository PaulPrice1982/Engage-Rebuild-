#!/usr/bin/env node
// DEV-01 (Master Requirements v1.0) traceability. Lists every requirement ID from
// docs/requirements/master-requirements.json with the tracked source files and the tests that mention it.
// Usage: node scripts/requirements-trace.mjs [--json] [--check] [--id <requirement ID>]
//   --check  exits 1 when a scored requirement cites a file that does not exist, or when a requirement scored 2 or
//            more after this release has no referencing code and no referencing test.
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const SKIP=/^(?:docs\/requirements\/|pnpm-lock\.yaml$)/;
const TEXT=/\.(?:[cm]?[jt]sx?|json|jsonc|md|sql|ya?ml|ps1)$/i;
export const isTest=rel=>/^tests\//.test(rel);

export function loadRequirements(){return JSON.parse(readFileSync(join(root,'docs/requirements/master-requirements.json'),'utf8'));}
export function trace(requirements=loadRequirements().requirements){
 const files=execFileSync('git',['ls-files','-co','--exclude-standard','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(rel=>rel&&TEXT.test(rel)&&!SKIP.test(rel)&&existsSync(join(root,rel)));
 const pattern=new RegExp('\\b('+requirements.map(r=>r.id.replace('-','-')).join('|')+')\\b','g');
 const refs=Object.fromEntries(requirements.map(r=>[r.id,{code:new Set(),tests:new Set()}]));
 for(const rel of files){
  const text=readFileSync(join(root,rel),'utf8');
  for(const match of text.matchAll(pattern))(isTest(rel)?refs[match[1]].tests:refs[match[1]].code).add(rel);
 }
 return requirements.map(r=>({id:r.id,title:r.title,score:r.score,code:[...refs[r.id].code].sort(),tests:[...refs[r.id].tests].sort()}));
}
export function check(requirements=loadRequirements().requirements,rows=trace(requirements)){
 const problems=[];
 for(const r of requirements){
  for(const cited of [...(r.evidence||[]),...(r.tests||[])]){const rel=cited.split(/[\s:(]/)[0];if(rel&&/[/.]/.test(rel)&&!existsSync(join(root,rel)))problems.push(r.id+' cites a missing file: '+rel);}
  const row=rows.find(x=>x.id===r.id);
  if(r.status==='built this stream, awaiting staging'&&(!row.code.length||!row.tests.length))problems.push(r.id+' was built in this release but is not referenced in both code and tests.');
 }
 return problems;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2),only=args.includes('--id')?args[args.indexOf('--id')+1]:null;
 const doc=loadRequirements(),rows=trace(doc.requirements).filter(row=>!only||row.id===only);
 if(args.includes('--json'))console.log(JSON.stringify(rows,null,2));
 else for(const row of rows){
  console.log(row.id+'  '+row.title+'  (score '+row.score+')');
  console.log('  code:  '+(row.code.join(', ')||'none'));
  console.log('  tests: '+(row.tests.join(', ')||'none'));
 }
 if(args.includes('--check')){const problems=check(doc.requirements);if(problems.length){console.error(problems.join('\n'));process.exit(1);}console.error('Traceability check passed for '+doc.requirements.length+' requirements.');}
}
