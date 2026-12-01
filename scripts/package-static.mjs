import { cp, copyFile, mkdir, readFile, writeFile, lstat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { commitVersion } from './commit-version.mjs';

// A separate package leaves the full IIS/API release configuration intact.
const app = resolve(import.meta.dirname, '..');
const output = resolve(app, 'release/static');
const index = await readFile(resolve(app, 'dist/index.html'), 'utf8');
if (!index.includes('<html')) throw new Error('Build the frontend before packaging.');
await mkdir(output, { recursive: true });
await cp(resolve(app, 'dist'), resolve(output, 'wwwroot'), {
  recursive: true,
  filter: async source => {
    if ((await lstat(source)).isSymbolicLink()) throw new Error(`Unexpected symlink: ${source}`);
    return true;
  },
});
await copyFile(resolve(app, 'deploy/static.web.config'), resolve(output, 'wwwroot/web.config'));
await copyFile(resolve(app, 'deploy/Deploy-Static.ps1'), resolve(output, 'Deploy-Static.ps1'));
await copyFile(resolve(app, 'scripts/check-local-iis.mjs'), resolve(output, 'check-local-iis.mjs'));
await copyFile(resolve(app, 'scripts/release-version.mjs'), resolve(output, 'release-version.mjs'));
const commit = process.env.GITHUB_SHA || 'local-preview';
const version = process.env.GITHUB_SHA ? commitVersion(commit) : undefined;
await writeFile(resolve(output, 'wwwroot/deployment.json'), JSON.stringify({ commit, commitVersion: version, builtAt: new Date().toISOString() }));
console.log(`Static IIS package: ${output}`);
