// Production export: zips this folder's source, in the same layout as the release zips Tom deploys
// (Engage-Rebuild/<files>), into exports/. Run it from the local copy with:  docker compose run --rm export
// It never includes local data or settings: no node_modules, build output, SQLite database, uploads, .env files or
// local/engage.env. It refuses to export if a file looks like it holds an OpenAI or Anthropic key.
// The zip is source only: Tom deploys it exactly as he deploys every release (build, test, IIS, SQL Server).
import {readdirSync,readFileSync,statSync,mkdirSync,writeFileSync} from 'node:fs';
import {join,relative,sep,resolve} from 'node:path';
import {deflateRawSync,crc32} from 'node:zlib';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

// Whole folders that are never source. Top-level only where marked, because demo-customer/dist is tracked source.
const SKIP_ANYWHERE=new Set(['node_modules','.git','.claude','.vite','.DS_Store','__MACOSX']);
const SKIP_AT_ROOT=new Set(['dist','release','var','exports','logs','coverage','evaluation/packets','evaluation/keys']);
const SKIP_FILE=[/^\.env$/,/^\.env\..+/,/\.sqlite(-.*)?$/,/\.log$/,/\.tsbuildinfo$/,/^\.DS_Store$/];
const KEEP_FILE=[/^\.env\.example$/];
const SECRET=/\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/g;
// Test fixtures use clearly fake keys (sk-synthetic-...); anything else shaped like a key stops the export.
const FAKE=/synthetic|example|placeholder|dummy|fake|test/i;
const TEXT=/\.(ts|tsx|js|jsx|mjs|cjs|json|jsonc|md|txt|yml|yaml|env|example|ps1|sql|html|css|config|xml|sh)$/i;

export function sourceFiles(root){
 const out=[];
 const walk=dir=>{
  for(const entry of readdirSync(dir,{withFileTypes:true})){
   const full=join(dir,entry.name),rel=relative(root,full).split(sep).join('/');
   if(SKIP_ANYWHERE.has(entry.name))continue;
   if(entry.isDirectory()){if(!SKIP_AT_ROOT.has(rel))walk(full);continue;}
   if(!entry.isFile())continue;
   if(rel==='local/engage.env')continue;
   if(SKIP_FILE.some(p=>p.test(entry.name))&&!KEEP_FILE.some(p=>p.test(entry.name)))continue;
   out.push(rel);
  }
 };
 walk(root);
 return out.sort();
}

export function findSecrets(root,files){
 return files.filter(rel=>TEXT.test(rel)&&(readFileSync(join(root,rel),'utf8').match(SECRET)||[]).some(key=>!FAKE.test(key)));
}

// A standard zip (deflate, UTF-8 names), readable by macOS, Windows and the product's own unpacker.
export function zipFiles(entries){
 const chunks=[],central=[];let offset=0;
 const dosTime=d=>((d.getHours()<<11)|(d.getMinutes()<<5)|Math.floor(d.getSeconds()/2))&0xffff;
 const dosDate=d=>(((d.getFullYear()-1980)<<9)|((d.getMonth()+1)<<5)|d.getDate())&0xffff;
 for(const {name,data,date=new Date()} of entries){
  const nameBytes=Buffer.from(name,'utf8'),packed=deflateRawSync(data,{level:9}),crc=crc32(data)>>>0;
  const local=Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);
  local.writeUInt16LE(dosTime(date),10);local.writeUInt16LE(dosDate(date),12);local.writeUInt32LE(crc,14);
  local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBytes.length,26);local.writeUInt16LE(0,28);
  const entry=Buffer.alloc(46);
  entry.writeUInt32LE(0x02014b50,0);entry.writeUInt16LE(20,4);entry.writeUInt16LE(20,6);entry.writeUInt16LE(0x0800,8);entry.writeUInt16LE(8,10);
  entry.writeUInt16LE(dosTime(date),12);entry.writeUInt16LE(dosDate(date),14);entry.writeUInt32LE(crc,16);
  entry.writeUInt32LE(packed.length,20);entry.writeUInt32LE(data.length,24);entry.writeUInt16LE(nameBytes.length,28);
  entry.writeUInt32LE(0,30);entry.writeUInt32LE(0,34);entry.writeUInt32LE(0,38);entry.writeUInt32LE(offset,42);
  chunks.push(local,nameBytes,packed);central.push(entry,nameBytes);
  offset+=local.length+nameBytes.length+packed.length;
 }
 const directory=Buffer.concat(central),end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10);
 end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...chunks,directory,end]);
}

export function exportProduction(root,{now=new Date(),folder='Engage-Rebuild'}={}){
 const files=sourceFiles(root);
 for(const required of ['package.json','pnpm-lock.yaml','server/index.ts','src/main.jsx'])
  if(!files.includes(required))throw Error('This folder is not a complete Detent Engage copy: '+required+' is missing.');
 const secrets=findSecrets(root,files);
 if(secrets.length)throw Error('Export stopped: these files look like they contain an API key. Remove the key, then export again:\n  '+secrets.join('\n  '));
 const entries=files.map(rel=>({name:folder+'/'+rel,data:readFileSync(join(root,rel)),date:statSync(join(root,rel)).mtime}));
 const zip=zipFiles(entries);
 const stamp=now.toISOString().slice(0,16).replace(/[-:]/g,'').replace('T','-');
 const out=join(root,'exports','detent-engage-'+stamp+'.zip');
 mkdirSync(join(root,'exports'),{recursive:true});
 writeFileSync(out,zip);
 return {file:out,files:files.length,bytes:zip.length,sha256:createHash('sha256').update(zip).digest('hex')};
}

if(import.meta.url===pathToFileURL(process.argv[1]||'').href){
 try{
  const result=exportProduction(resolve(process.argv[2]||'.'));
  console.log('Production export ready: exports/'+result.file.split(/[\\/]/).pop());
  console.log('  '+result.files+' files, '+(result.bytes/1048576).toFixed(1)+' MB, SHA-256 '+result.sha256);
  console.log('  Source only. No database, uploads, settings or keys are included.');
 }catch(error){console.error(error.message);process.exit(1);}
}
