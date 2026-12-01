import {cp,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import path from 'node:path';
const release=path.resolve('release/engage');if(!release.startsWith(path.resolve('release')+path.sep))throw Error('Invalid output path');await rm(release,{recursive:true,force:true});await mkdir(release,{recursive:true});
for(const p of ['dist','server','database','scripts','deploy','docs','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','.env.example','README.md'])await cp(p,path.join(release,p),{recursive:true});
// The production entry point loads TypeScript, so tsx belongs to runtime dependencies.
console.log('Deployment files prepared in '+release+'. Install dependencies there with pnpm install --prod --frozen-lockfile.');
