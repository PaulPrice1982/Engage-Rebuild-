import {meta} from './schema.ts';
// Identifiers are validated; every value is a bound SQL parameter.
export function compileFilter(query:any={},fieldTypes:any={}){
 const params:any[]=[];
 const bind=(value:any)=>{params.push(value);return '@p'+(params.length-1);};
 const field=(key:string)=>{if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key))throw new Error('Invalid filter field');const raw=meta.includes(key)?'['+key+']':"JSON_VALUE([data], '$."+key+"')";return fieldTypes[key]?.type==='number'?'TRY_CONVERT(float,'+raw+')':raw;};
 const value=(v:any)=>typeof v==='boolean'?String(v):v;
 const visit=(q:any,depth=0):string=>{if(depth>8||!q||typeof q!=='object'||Array.isArray(q))throw new Error('Invalid filter');return Object.entries(q).map(([key,v]:any)=>{
  if(key==='$and'||key==='$or'){if(!Array.isArray(v)||!v.length||v.length>100)throw new Error('Invalid logical filter');return '('+v.map(x=>visit(x,depth+1)).join(key==='$and'?' AND ':' OR ')+')';}
  const col=field(key),ops=v&&typeof v==='object'&&!Array.isArray(v)?v:{$eq:v};
  return '('+Object.entries(ops).filter(([op])=>op!=='$options').map(([op,val]:any)=>{
   if(op==='$in'||op==='$nin'){if(!Array.isArray(val)||val.length>500)throw new Error('Invalid membership filter');if(!val.length)return op==='$in'?'1=0':'1=1';const ps=val.map(x=>bind(value(x))).join(',');const expr=fieldTypes[key]?.type==='array'?"EXISTS (SELECT 1 FROM OPENJSON([data], '$."+key+"') WHERE [value] IN ("+ps+'))':col+' IN ('+ps+')';return op==='$nin'?(fieldTypes[key]?.type==='array'?'NOT ('+expr+')':'(NOT ('+expr+') OR '+col+' IS NULL)'):expr;}
   if(op==='$exists')return col+(val?' IS NOT NULL':' IS NULL');
   if(op==='$regex'){// Application searches supply escaped literal substrings, never arbitrary regular expressions.
    if(typeof val!=='string'||val.length>400)throw new Error('Invalid search');const literal=val.replace(/\\(.)/g,'$1');return col+" COLLATE Latin1_General_100_CI_AS LIKE "+bind('%'+literal.replace(/[~%_[]/g,'~$&')+'%')+" ESCAPE '~'";
   }
   const operator:any={$eq:'=',$ne:'<>',$gt:'>',$gte:'>=',$lt:'<',$lte:'<='};if(!operator[op])throw new Error('Unsupported filter operator');if(val===null)return col+(op==='$ne'?' IS NOT NULL':' IS NULL');const expr=col+' '+operator[op]+' '+bind(value(val));return op==='$ne'?'('+expr+' OR '+col+' IS NULL)':expr;
  }).join(' AND ')+')';
 }).join(' AND ')||'1=1';};
 return {text:visit(query),params,field};
}

export function compileOrder(sort:string,field:(key:string)=>string){const seen=new Set<string>();const terms:string[]=[];for(const raw of sort.split(',')){const part=raw.trim(),key=part.replace(/^-/,'');if(seen.has(key))continue;seen.add(key);terms.push(field(key)+(part.startsWith('-')?' DESC':' ASC'));}if(!seen.has('id'))terms.push('[id] ASC');return terms.join(',');}
