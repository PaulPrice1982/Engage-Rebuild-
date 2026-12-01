import fs from 'node:fs';
import ts from 'typescript';
let serial=0;
export async function loadSource(path:string,deps:any){
 let source=fs.readFileSync(path,'utf8');
 for(const match of [...source.matchAll(/import\s+([^;]+?)\s+from\s+['"]([^'"]+)['"];?/g)]){
  if(!(match[2] in deps))continue;
  const key='__sourceFixture'+serial++;globalThis[key]=deps[match[2]];
  const binding=match[1].trim().startsWith('{')?match[1].replace(/\b(\w+)\s+as\s+(\w+)\b/g,'$1:$2'):'{default:'+match[1]+'}';
  source=source.replace(match[0],`const ${binding}=globalThis.${key};`);
 }
 const js=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext}}).outputText;
 return import('data:text/javascript;base64,'+Buffer.from(js+'\n// '+serial++).toString('base64'));
}
