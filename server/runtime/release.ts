// RC2: the release this API runs, from server/release.json, which scripts/package.mjs writes into the release package
// (the commit it was built from; not a secret). A source checkout has no file and reports null. /api/health/ready
// reports it as `release`, so the website is published only once the API runs the same release.
import {readFileSync} from 'node:fs';
let cached:string|null|undefined;
export function releaseCommit(read=(url:URL)=>readFileSync(url,'utf8')):string|null{
 if(cached!==undefined)return cached;
 try{const commit=String(JSON.parse(read(new URL('../release.json',import.meta.url))).commit||'');cached=/^[a-f0-9]{40}$/.test(commit)?commit:null;}
 catch{cached=null;}
 return cached;
}
