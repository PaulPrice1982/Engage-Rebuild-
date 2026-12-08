import {cp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
const release=path.resolve('release/engage');if(!release.startsWith(path.resolve('release')+path.sep))throw Error('Invalid output path');await rm(release,{recursive:true,force:true});await mkdir(release,{recursive:true});
// RC2: copied through the release guard: no .env, keys, local databases, tests or test helpers (scripts/release-guard.mjs).
const {releaseFilter,assertCleanRelease}=await import('./release-guard.mjs');
for(const p of ['dist','server','database','scripts','deploy','docs','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','.env.example','README.md'])await cp(p,path.join(release,p),{recursive:true,filter:releaseFilter(path.resolve('.'))});
// The production entry point loads TypeScript, so tsx belongs to runtime dependencies.
// RC2: the release marker. The API reports this commit as `release` on /api/health/ready, so the website is published
// only once the API runs this same release (.github/workflows/build.yml, deploy/Update-Application-Backends.ps1).
// GITHUB_SHA in CI; a local package records the checked-out commit.
const {execFileSync}=await import('node:child_process');
const commit=process.env.GITHUB_SHA||execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
if(!/^[a-f0-9]{40}$/.test(commit))throw Error('Cannot record the release commit.');
await writeFile(path.join(release,'server','release.json'),JSON.stringify({commit})+'\n');
await assertCleanRelease(release);
console.log('Deployment files prepared in '+release+'. Install dependencies there with pnpm install --prod --frozen-lockfile.');
