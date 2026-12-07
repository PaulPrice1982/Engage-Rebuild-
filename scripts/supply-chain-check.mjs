#!/usr/bin/env node
// DEV-04 (Master Requirements v1.0): supply-chain checks for every build.
//   secrets      tracked files must not contain a key-shaped string (offline, always runs, blocks)
//   licences     production dependency licences from `pnpm licenses ls --json --prod` (offline, blocks on a denied licence)
//   audit        `pnpm audit --prod --json` (needs the registry; blocks on critical, reports high; skipped with a clear
//                message when offline unless SUPPLY_CHAIN_REQUIRE_AUDIT=1, which CI sets so a skip there fails)
//   sbom         CycloneDX SBOM from pnpm's own `pnpm sbom` (lockfile only, offline) written to --out
// Usage: node scripts/supply-chain-check.mjs [--only secrets,licences,audit,sbom] [--out dist-sbom/engage-sbom.cdx.json]
// Exit code 1 when any blocking check fails. Output never prints a matched secret, only the file and line.
import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,writeFileSync,mkdirSync,existsSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2),arg=name=>{const i=args.indexOf(name);return i>=0?args[i+1]:undefined;};
const only=new Set((arg('--only')||'secrets,licences,audit,sbom').split(',').map(v=>v.trim()));
const out=resolve(root,arg('--out')||'dist-sbom/engage-sbom.cdx.json');

// Secret shapes. Test fixtures use clearly fake keys (sk-synthetic-...), the same allowance as export-production.mjs.
export const SECRET_PATTERNS=[
 {name:'OpenAI or Anthropic key',re:/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/g},
 {name:'AWS access key',re:/\bAKIA[0-9A-Z]{16}\b/g},
 {name:'GitHub token',re:/\bgh[pousr]_[A-Za-z0-9]{36,}\b/g},
 {name:'Slack token',re:/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g},
 {name:'Stripe live key',re:/\b[rs]k_live_[A-Za-z0-9]{16,}\b/g},
 {name:'Google API key',re:/\bAIza[0-9A-Za-z_-]{35}\b/g},
 {name:'Private key block',re:/-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g},
];
export const FAKE=/synthetic|example|placeholder|dummy|fake|test|redacted|x{6,}/i;
const TEXT=/\.(?:[cm]?[jt]sx?|json|jsonc|md|txt|ya?ml|sql|ps1|psm1|sh|env|example|html|css|xml|config|ini|toml)$/i;

export function scanText(text){
 const hits=[];const lines=text.split(/\r?\n/);
 lines.forEach((line,index)=>{for(const {name,re} of SECRET_PATTERNS){for(const match of line.matchAll(re)){if(!FAKE.test(match[0])&&!FAKE.test(line))hits.push({line:index+1,kind:name});}}});
 return hits;
}
function secrets(){
 const files=execFileSync('git',['ls-files','-z'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean).filter(rel=>TEXT.test(rel)&&!rel.endsWith('pnpm-lock.yaml'));
 const found=[];
 for(const rel of files){let text;try{text=readFileSync(join(root,rel),'utf8');}catch{continue;}for(const hit of scanText(text))found.push(rel+':'+hit.line+' ('+hit.kind+')');}
 return found.length?{ok:false,detail:'Possible credentials in tracked files (values not shown):\n  '+found.join('\n  ')}:{ok:true,detail:files.length+' tracked text files scanned, no credentials found.'};
}

// Licence policy for production dependencies. Denied: strong copyleft or source-available licences that would
// impose obligations on customer deployments. Review: licences with use restrictions that need Tony's sign-off.
export const DENIED=/\b(?:AGPL|SSPL|BUSL|Commons-Clause|CC-BY-NC)\b/i;
export const REVIEW=/\b(?:Hippocratic|GPL|LGPL|MPL|EPL|CDDL|UNKNOWN|UNLICENSED)\b/i;
export function classifyLicence(licence){
 const text=String(licence||'UNKNOWN');
 // An OR expression is acceptable when any branch is permissive (for example "MIT OR GPL-3.0-or-later").
 const branches=text.replace(/[()]/g,'').split(/\s+OR\s+/i);
 if(branches.some(branch=>!DENIED.test(branch)&&!REVIEW.test(branch)))return 'allowed';
 if(branches.every(branch=>DENIED.test(branch)))return 'denied';
 return 'review';
}
function licences(){
 const run=spawnSync('pnpm',['licenses','ls','--json','--prod'],{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024});
 if(run.status!==0)return {ok:false,detail:'pnpm licenses failed: '+String(run.stderr||'').trim().split('\n')[0]};
 const data=JSON.parse(run.stdout||'{}');const denied=[],review=[];let count=0;
 for(const [licence,packages] of Object.entries(data)){for(const pkg of packages){count++;const verdict=classifyLicence(licence);const label=pkg.name+'@'+(pkg.versions||[pkg.version]).join(',')+' ('+licence+')';if(verdict==='denied')denied.push(label);else if(verdict==='review')review.push(label);}}
 const notes=review.length?'\n  Needs licence review (not blocking): '+review.join('; '):'';
 return denied.length?{ok:false,detail:'Denied licences in production dependencies:\n  '+denied.join('\n  ')+notes}:{ok:true,detail:count+' production packages checked, no denied licence.'+notes};
}

function audit(){
 const run=spawnSync('pnpm',['audit','--prod','--json'],{cwd:root,encoding:'utf8',maxBuffer:64*1024*1024,timeout:120_000});
 let data=null;try{data=JSON.parse(run.stdout||'');}catch{/* not JSON: registry unreachable */}
 if(!data?.metadata){
  const reason=(String(run.stderr||run.stdout||run.error?.message||'no response').trim().split('\n')[0]).slice(0,200);
  if(process.env.SUPPLY_CHAIN_REQUIRE_AUDIT==='1')return {ok:false,detail:'Dependency audit could not reach the registry and is required here: '+reason};
  return {ok:true,skipped:true,detail:'SKIPPED: dependency audit needs the npm registry, which is not reachable ('+reason+'). CI runs it with SUPPLY_CHAIN_REQUIRE_AUDIT=1.'};
 }
 const v=data.metadata.vulnerabilities||{};const advisories=Object.values(data.advisories||{});
 const list=severity=>advisories.filter(a=>a.severity===severity).map(a=>a.module_name+' ('+(a.github_advisory_id||a.id)+')');
 const summary='critical '+(v.critical||0)+', high '+(v.high||0)+', moderate '+(v.moderate||0)+', low '+(v.low||0);
 const high=list('high');
 if(v.critical)return {ok:false,detail:'Critical production vulnerabilities ('+summary+'): '+list('critical').join('; ')};
 return {ok:true,detail:'Production dependencies: '+summary+'.'+(high.length?' High findings to fix (not blocking): '+[...new Set(high)].join('; '):'')};
}

function sbom(){
 const run=spawnSync('pnpm',['sbom','--sbom-format','cyclonedx','--lockfile-only','--prod'],{cwd:root,encoding:'utf8',maxBuffer:128*1024*1024});
 if(run.status!==0||!run.stdout.trim().startsWith('{'))return {ok:false,detail:'pnpm sbom failed: '+String(run.stderr||'').trim().split('\n')[0]};
 const doc=JSON.parse(run.stdout);
 if(doc.bomFormat!=='CycloneDX')return {ok:false,detail:'pnpm sbom did not return a CycloneDX document.'};
 mkdirSync(dirname(out),{recursive:true});writeFileSync(out,JSON.stringify(doc,null,2)+'\n');
 return {ok:true,detail:'CycloneDX '+doc.specVersion+' SBOM with '+(doc.components||[]).length+' components written to '+out.replace(root+'/','')+'.'};
}

const checks={secrets,licences,audit,sbom};
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 let failed=false;
 if(!existsSync(join(root,'pnpm-lock.yaml')))console.log('No pnpm-lock.yaml found.');
 for(const [name,check] of Object.entries(checks)){
  if(!only.has(name))continue;
  let result;try{result=check();}catch(error){result={ok:false,detail:String(error?.message||error).split('\n')[0]};}
  console.log((result.skipped?'SKIP':result.ok?'PASS':'FAIL')+'  '+name+': '+result.detail);
  if(!result.ok)failed=true;
 }
 process.exit(failed?1:0);
}
