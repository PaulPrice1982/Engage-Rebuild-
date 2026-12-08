// RC2: what a release package may contain. scripts/package.mjs (backend) and scripts/package-static.mjs (website) copy
// through releaseFilter and finish with assertCleanRelease, so a package built from any working copy (CI or a local tag)
// never carries a .env file, a key or certificate file, a local database, the tests, or a credential-shaped value.
// .env.example is allowed: it holds names only (the supply-chain secret scan checks it).
import {lstat,readdir,readFile} from 'node:fs/promises';
import {basename,join,relative,sep} from 'node:path';
import {scanText} from './supply-chain-check.mjs';
const BLOCKED_NAME=/^(?:\.env(?:\..*)?|.*\.(?:pem|key|pfx|p12|crt|cer|jks|sqlite|sqlite3|db|bak|log)|id_rsa.*|node_modules|\.git|tests?|__tests__|fixtures|coverage|exports|local)$/i;
const BLOCKED_FILE=/(?:\.test\.[cm]?[jt]sx?|\.spec\.[cm]?[jt]sx?)$/i;
// Development-only helpers that have no place on a server.
const BLOCKED_PATH=new Set(['scripts/test-workflows.mjs','scripts/create-test-db.ts']);
export function allowedInRelease(path,root){
 const rel=relative(root,path).split(sep).join('/'),name=basename(path);
 if(rel==='.env.example')return true;
 return !BLOCKED_NAME.test(name)&&!BLOCKED_FILE.test(name)&&!BLOCKED_PATH.has(rel);
}
// A cp() filter: refuses links, skips anything not allowed.
export function releaseFilter(root){
 return async source=>{if((await lstat(source)).isSymbolicLink())throw Error('Unexpected link in the release: '+source);return allowedInRelease(source,root);};
}
const TEXT=/\.(?:[cm]?[jt]sx?|json|jsonc|md|txt|ya?ml|sql|ps1|psm1|sh|example|html|css|xml|config|ini|toml|svg|map)$/i;
// Walks the finished package: any blocked file, or any text file holding a credential-shaped value, stops the build.
export async function assertCleanRelease(dir){
 const problems=[];
 const walk=async folder=>{for(const entry of await readdir(folder,{withFileTypes:true})){const path=join(folder,entry.name),rel=relative(dir,path).split(sep).join('/');
  if(entry.isSymbolicLink()){problems.push(rel+' (link)');continue;}
  if(!allowedInRelease(path,dir)&&rel!=='.env.example'){problems.push(rel);continue;}
  if(entry.isDirectory()){await walk(path);continue;}
  if(TEXT.test(entry.name)&&scanText(await readFile(path,'utf8')).length)problems.push(rel+' (credential-shaped value)');}};
 await walk(dir);
 if(problems.length)throw Error('The release package holds files it must not: '+problems.slice(0,20).join(', ')+'. Nothing was published.');
 return true;
}
