#!/usr/bin/env node
// DEV-06 (Master Requirements v1.0): release evidence pack, generated per release.
// Records the commit, the model catalogue and defaults, a version hash of every prompt-bearing file, the policy pack
// versions, the migrations, the test output (when a log is given), the open risks from the master requirements score
// and an empty sign-off table for Tom (architecture, security, engineering) and Tony (integrations, commercial,
// regulatory). Nothing secret is read: only tracked source files. A release is not approved until both sign-offs and
// every listed risk have an owner's decision written into the pack.
// Usage: node scripts/release-evidence.mjs [--version v0.7.0] [--out dist-release] [--test-log path/to/test-output.txt]
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,existsSync,readdirSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2),arg=name=>{const i=args.indexOf(name);return i>=0?args[i+1]:undefined;};
const git=(...a)=>{try{return execFileSync('git',a,{cwd:root,encoding:'utf8'}).trim();}catch{return '';}};
const read=rel=>readFileSync(join(root,rel),'utf8');
const sha=text=>createHash('sha256').update(text.replace(/\r\n/g,'\n')).digest('hex').slice(0,16);

// Files that hold model instructions. Their hash is the prompt version: any wording change gives a new version.
export const PROMPT_FILES=['server/shared/answer-prompt.ts','server/shared/persona.ts','server/shared/live-voice.ts','server/shared/live-brain.ts',
 'server/shared/small-talk.ts','server/shared/ask-detent.ts','server/shared/speech-prewarm.ts','server/shared/native-claims.ts',
 'server/shared/assistant-behaviour.mjs','server/shared/visitor-safety.ts','server/shared/policy-packs.ts'];

export function summariseTests(log){
 const count=name=>{const m=log.match(new RegExp('^#\\s*'+name+'\\s+(\\d+)','m'));return m?Number(m[1]):null;};
 return {tests:count('tests'),pass:count('pass'),fail:count('fail'),cancelled:count('cancelled'),skipped:count('skipped')};
}

export function buildEvidence({version,testLog,date=new Date()}={}){
 const commit=git('rev-parse','HEAD')||'unknown',branch=git('rev-parse','--abbrev-ref','HEAD')||'unknown',dirty=Boolean(git('status','--porcelain'));
 const ai=existsSync(join(root,'server/shared/ai.ts'))?read('server/shared/ai.ts'):'';
 const defaults=(ai.match(/export const AI_DEFAULTS=(\{[^\n]*\});/)||[])[1]||'not found';
 const catalogue=(ai.match(/answer_model:\[([^\]]*)\]/)||[])[1]||'not found';
 const live=existsSync(join(root,'server/shared/live-brain.ts'))?(read('server/shared/live-brain.ts').match(/LIVE_MODEL_DEFAULT='([^']+)'/)||[])[1]:'';
 const prompts=PROMPT_FILES.filter(rel=>existsSync(join(root,rel))).map(rel=>({file:rel,version:sha(read(rel))}));
 const packs=existsSync(join(root,'server/shared/policy-packs.ts'))?[...read('server/shared/policy-packs.ts').matchAll(/\{id:'([a-z-]+)',version:'([\d.]+)',[^\n]*?status:'(\w+)'/g)].map(m=>({id:m[1],version:m[2],status:m[3]})):[];
 const migrations=readdirSync(join(root,'database')).filter(f=>/^\d{3}-.*\.sql$/.test(f)).sort().map(f=>({file:'database/'+f,sha256:sha(read('database/'+f))}));
 let requirements=null;try{requirements=JSON.parse(read('docs/requirements/master-requirements.json'));}catch{/* score file missing */}
 const items=requirements?.requirements||[];
 const risks=items.filter(r=>r.priority==='P0'&&!(Number(r.score)>=3)).map(r=>({id:r.id,score:r.score,gap:r.gap,owner:r.owner,target:r.target}));
 const tests=testLog&&existsSync(testLog)?{log:testLog,...summariseTests(readFileSync(testLog,'utf8'))}:{log:null};
 return {format:'detent-release-evidence',version:version||requirements?.release||'unversioned',generated_at:date.toISOString(),commit,branch,dirty,
  models:{answer_catalogue:catalogue,defaults,live_default:live||'not found'},prompts,policy_packs:packs,migrations,tests,risks,
  signoffs:[{name:'Tom',scope:'Architecture, security and engineering',decision:'',date:''},{name:'Tony',scope:'Integrations, commercial and regulatory',decision:'',date:''}]};
}

const day=iso=>{const d=new Date(iso);return String(d.getUTCDate()).padStart(2,'0')+'/'+String(d.getUTCMonth()+1).padStart(2,'0')+'/'+d.getUTCFullYear();};
export function evidenceMarkdown(e){
 const t=e.tests;const testLine=t.log?`${t.tests??'?'} tests, ${t.pass??'?'} passed, ${t.fail??'?'} failed, ${t.cancelled??0} cancelled, ${t.skipped??0} skipped (log: ${t.log})`:'No test log supplied. Attach the CI test output before sign-off.';
 return [`# Release evidence: ${e.version}`,'',`Generated ${day(e.generated_at)} from commit \`${e.commit}\` on \`${e.branch}\`${e.dirty?' (working tree had uncommitted changes: not releasable)':''}.`,'',
  '## Models','',`- Answer models offered: ${e.models.answer_catalogue}`,`- Defaults: \`${e.models.defaults}\``,`- Live voice default: ${e.models.live_default}`,'',
  '## Prompt versions','','Each version is the first 16 characters of the SHA-256 of the file with line endings normalised.','','| File | Version |','|---|---|',...e.prompts.map(p=>`| ${p.file} | \`${p.version}\` |`),'',
  '## Sector policy packs (REG-01)','','| Pack | Version | Status |','|---|---|---|',...e.policy_packs.map(p=>`| ${p.id} | ${p.version} | ${p.status} |`),'',
  '## Migrations','','| File | Version |','|---|---|',...e.migrations.map(m=>`| ${m.file} | \`${m.sha256}\` |`),'',
  '## Tests','',testLine,'','Also attach: `pnpm test:workflows`, `pnpm lint`, `pnpm typecheck`, `pnpm build`, the supply-chain check output and the SBOM (DEV-04).','',
  '## Known risks (P0 requirements below score 3)','',e.risks.length?'| ID | Score | Gap | Owner | Target | Decision |\n|---|---|---|---|---|---|\n'+e.risks.map(r=>`| ${r.id} | ${r.score} | ${String(r.gap||'').replace(/\|/g,'/')} | ${r.owner} | ${r.target} | |`).join('\n'):'None recorded.','',
  '## Sign-off','','A release ships only when both rows are completed and every risk above has a decision.','','| Name | Scope | Decision | Date (DD/MM/YYYY) |','|---|---|---|---|',...e.signoffs.map(s=>`| ${s.name} | ${s.scope} | ${s.decision} | ${s.date} |`),''].join('\n');
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const evidence=buildEvidence({version:arg('--version'),testLog:arg('--test-log')});
 const out=resolve(root,arg('--out')||'dist-release');mkdirSync(out,{recursive:true});
 const name=evidence.version.replace(/[^\w.-]/g,'_')+'-evidence';
 writeFileSync(join(out,name+'.md'),evidenceMarkdown(evidence));writeFileSync(join(out,name+'.json'),JSON.stringify(evidence,null,2)+'\n');
 console.log('Release evidence written to '+join(out,name)+'.md and .json ('+evidence.prompts.length+' prompt files, '+evidence.risks.length+' open P0 risks).');
}
