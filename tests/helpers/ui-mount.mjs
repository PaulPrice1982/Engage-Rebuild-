// Minimal hook runtime for rendering a console component to a plain tree in Node (same approach as customer-ui.mjs).
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
export const nodes=tree=>!tree||typeof tree!=='object'?[]:Array.isArray(tree)?tree.flatMap(nodes):[tree,...tree.children.flatMap(nodes)];
export const words=tree=>Array.isArray(tree)?tree.map(words).join(''):tree&&typeof tree==='object'?words(tree.children):typeof tree==='string'||typeof tree==='number'?String(tree):'';
export const flush=()=>new Promise(resolve=>setImmediate(resolve));
// The harness strips imports, so a component that imports the shared randomId helper (src/lib/randomId.js) gets the
// real helper evaluated in its own context: it then sees the crypto the test provides, or none at all.
const withRandomId=source=>/import \{\s*randomId\s*\}/.test(source)?fs.readFileSync('src/lib/randomId.js','utf8').replace(/\bexport (?=function)/,'')+'\n'+source:source;
// Build five: the same for the shared Shift-click range selection hook (src/hooks/useRangeSelection.js), so a list
// component runs the real hook against the harness's useState, useRef, useEffect and useCallback.
const withRangeSelection=source=>/import \{\s*useRangeSelection\s*\}/.test(source)?fs.readFileSync('src/hooks/useRangeSelection.js','utf8')+'\n'+source:source;
// Build five: the visitor chat's branding helpers (src/components/widget/branding.js) are inlined the same way, so the
// stripped import still finds them.
// Changed for build six: branding.js now imports its colour helpers from server/shared/widget-colours.mjs (shared with
// the API), so that module is inlined first and branding.js's import line and re-export list are dropped.
const inlineModule=file=>fs.readFileSync(file,'utf8').replace(/^import .*;\r?\n/gm,'').replace(/^export \{[^}]*\};\r?\n/gm,'').replace(/\bexport (?=const|function)/g,'');
// Build six: the ICO registration line is inlined the same way (src/lib/icoRegistration.js, no imports).
const withBranding=source=>(/from '@\/lib\/icoRegistration';/.test(source)?inlineModule('src/lib/icoRegistration.js')+'\n':'')+(/from '\.\/branding';/.test(source)?inlineModule('server/shared/widget-colours.mjs')+'\n'+inlineModule('src/components/widget/branding.js')+'\n'+source:source);
export function mount(file,name,globals){
 const slots=[];let cursor=0,effects=[];
 const changed=(old,deps)=>!old||!deps||deps.some((value,i)=>value!==old[i]);
 const hooks={
  useState(initial){const i=cursor++;if(!(i in slots))slots[i]=typeof initial==='function'?initial():initial;return [slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value;}];},
  useRef(initial){const i=cursor++;return slots[i]||=({current:initial});},
  useMemo(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps))slots[i]={deps,value:fn()};return slots[i].value;},
  useCallback(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps))slots[i]={deps,fn};return slots[i].fn;},
  useEffect(fn,deps){const i=cursor++;if(changed(slots[i]?.deps,deps)){slots[i]?.cleanup?.();const slot=slots[i]={deps};effects.push(()=>{slot.cleanup=fn();});}},
 };
 const source=withBranding(withRangeSelection(withRandomId(fs.readFileSync(file,'utf8')))).replace(/^import [\s\S]*?;\r?\n/gm,'').replace('export default ','').replace(/\bexport (?=const|function)/g,'');
// 15/12/2026 QA: native date fields are wrapped in DateWords (src/components/ui/date-words.jsx), which the stripped
// import leaves undefined; it is stubbed like every other child component unless a test passes its own.
 const context=vm.createContext({...hooks,window:{addEventListener(){},removeEventListener(){}},setInterval:()=>0,clearInterval(){},DateWords:'DateWords',...globals,React:{createElement:(type,props,...children)=>({type,props:props||{},children})}});
 vm.runInContext(ts.transpileModule(source,{compilerOptions:{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022}}).outputText+'\nthis.Component='+name,context);
 return {render(props){cursor=0;effects=[];const result=context.Component(props);effects.forEach(fn=>fn());return result;}};
}
export const byText=(tree,text)=>nodes(tree).find(n=>n.type==='Button'&&words(n.children).includes(text));
