// v0.7 ops: every frontend build carries /deployment.json, so the release label in the menu (ReleaseVersion.jsx)
// is correct in Vite dev, the local container and any preview, not only after Deploy-Static.ps1 has published it.
//   version  the canonical YYYY.MM.DDv0.N version: ENGAGE_RELEASE_VERSION when set and valid, otherwise the one
//            version tag on the commit being built (docs/COMMIT_VERSIONS.md).
//   label    shown when there is no version: "Local build <short commit>", or "Local build" without Git.
// The IIS static package (scripts/package-static.mjs) still writes its own deployment.json, and Deploy-Static.ps1
// still numbers it with scripts/release-version.mjs; this file changes nothing there.
import {execFileSync} from 'node:child_process';
import {versionPattern} from './commit-version.mjs';

const tryGit=(cwd,...args)=>{try{return execFileSync('git',args,{cwd,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();}catch{return '';}};
export function buildInfo({env=process.env,cwd=process.cwd(),git=(...args)=>tryGit(cwd,...args),now=new Date()}={}){
 const commit=String(env.GITHUB_SHA||git('rev-parse','HEAD')||'').trim();
 const requested=String(env.ENGAGE_RELEASE_VERSION||'').trim();
 const tagged=commit?git('tag','--points-at',commit).split('\n').map(tag=>tag.trim()).filter(tag=>versionPattern.test(tag)):[];
 const version=versionPattern.test(requested)?requested:tagged.length===1?tagged[0]:'';
 const short=/^[0-9a-f]{7,40}$/i.test(commit)?commit.slice(0,7).toLowerCase():'';
 return {commit:commit||'unknown',...(version?{commitVersion:version,version}:{}),label:version||('Local build'+(short?' '+short:'')),builtAt:now.toISOString()};
}
// Vite plugin: serves /deployment.json in dev and writes it into dist at build.
export function deploymentJson(options={}){
 return {
  name:'engage-deployment-json',
  configureServer(server){server.middlewares.use('/deployment.json',(_req,res)=>{res.setHeader('Content-Type','application/json');res.setHeader('Cache-Control','no-store');res.end(JSON.stringify(buildInfo(options)));});},
  generateBundle(){this.emitFile({type:'asset',fileName:'deployment.json',source:JSON.stringify(buildInfo(options))});},
 };
}
