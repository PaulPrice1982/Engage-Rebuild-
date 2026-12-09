import fs from 'node:fs';
import nodePath from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import ts from 'typescript';
let serial=0;
export async function loadSource(location:string|URL,deps:any){
 // Callers pass either a repository-relative path or a file URL; relative imports resolve against either.
 const path=location instanceof URL?fileURLToPath(location):location;
 let source=fs.readFileSync(path,'utf8');
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if(!(match[2] in deps))continue;
  const key='__sourceFixture'+serial++;globalThis[key]=deps[match[2]];
  const binding=match[1].trim().startsWith('{')?match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2'):'{default:'+match[1]+'}';
  source=source.replace(match[0],`const ${binding}=globalThis.${key};`);
 }
 // Relative imports a test does not stub load the real module. A data: URL cannot resolve a relative
 // specifier, so unlisted shared modules previously failed to load at all.
 source=source.replace(/(import\s+[^;]+?\s+from\s+['"])(\.{1,2}\/[^'"]+)(['"])/g,(_m,head,spec,tail)=>head+pathToFileURL(nodePath.resolve(nodePath.dirname(path),spec)).href+tail);
 // The same for a dynamic import of a literal relative path (a module loaded only when a turn needs it, such as the
 // shop tools), which otherwise fails to resolve from the data: URL.
 source=source.replace(/(\bimport\(\s*['"])(\.{1,2}\/[^'"]+)(['"]\s*\))/g,(_m,head,spec,tail)=>head+pathToFileURL(nodePath.resolve(nodePath.dirname(path),spec)).href+tail);
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 return import('data:text/javascript;base64,'+Buffer.from(js+'\n// '+serial++).toString('base64'));
}
