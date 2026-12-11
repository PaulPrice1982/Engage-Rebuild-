// Test-only preload for tests/server/schema-determinism.test.ts: reorders fs/promises readdir results the way other
// filesystems can (SCHEMA_READDIR_ORDER=reverse, shuffle or ntfs) so the test proves scripts/generate-schema.mjs does
// not depend on directory order. Never loaded by the product.
import fsp from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
const mode=process.env.SCHEMA_READDIR_ORDER,original=fsp.readdir;
let seed=Number(process.env.SCHEMA_READDIR_SEED||7);
const random=()=>(seed=(seed*1103515245+12345)%2147483648)/2147483648;
fsp.readdir=async(...args)=>{
 const list=await original(...args);
 if(mode==='reverse')return [...list].reverse();
 if(mode==='ntfs')return [...list].sort((a,b)=>{const x=String(a).toUpperCase(),y=String(b).toUpperCase();return x<y?-1:x>y?1:0;});
 if(mode==='shuffle'){const out=[...list];for(let i=out.length-1;i>0;i--){const j=Math.floor(random()*(i+1));[out[i],out[j]]=[out[j],out[i]];}return out;}
 return list;
};
syncBuiltinESMExports();
