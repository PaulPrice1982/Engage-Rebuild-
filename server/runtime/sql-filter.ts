import {meta} from './schema.ts';
// Identifiers are validated; every value is a bound SQL parameter.
// dialect 'sqlite' is the local container copy (DB_ENGINE=sqlite); production is SQL Server ('mssql').
// v0.7 scale: `indexed` names the fields that have an indexed [idx_<field>] lookup column on SQL Server (the persisted
// CONVERT(nvarchar(254), JSON_VALUE(...)) columns of database/001 and 022). An equality or membership test on such a
// field also tests that column, so SQL Server seeks the index instead of reading JSON from every row of the table
// (every customer's rows). The original JSON test stays as well, so a value longer than the column is still exact.
export function compileFilter(query:any={},fieldTypes:any={},dialect:'mssql'|'sqlite'='mssql',indexed?:Set<string>){
 const lite=dialect==='sqlite';
 const params:any[]=[];
 const bind=(value:any)=>{params.push(value);return '@p'+(params.length-1);};
 const field=(key:string)=>{if(!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key))throw new Error('Invalid filter field');if(lite){if(meta.includes(key))return '['+key+']';const path="'$."+key+"'",type='json_type([data],'+path+')',extract='json_extract([data],'+path+')';
  // Mirrors SQL Server: JSON_VALUE gives text (booleans as 'true'/'false', objects and arrays as NULL); TRY_CONVERT gives a number or NULL.
  return fieldTypes[key]?.type==='number'?'(CASE WHEN '+type+" IN ('integer','real') THEN "+extract+' END)':'(CASE '+type+" WHEN 'true' THEN 'true' WHEN 'false' THEN 'false' WHEN 'object' THEN NULL WHEN 'array' THEN NULL WHEN 'null' THEN NULL ELSE CAST("+extract+' AS TEXT) END)';}
  const raw=meta.includes(key)?'['+key+']':"JSON_VALUE([data], '$."+key+"')";return fieldTypes[key]?.type==='number'?'TRY_CONVERT(float,'+raw+')':raw;};
 // SQL Server converts a number to compare it with JSON text; SQLite does not, so a number is bound as text unless the field is numeric.
 const typed=(key:string,v:any)=>typeof v==='boolean'||(lite&&typeof v==='number'&&fieldTypes[key]?.type!=='number')?String(v):v;
 const visit=(q:any,depth=0):string=>{if(depth>8||!q||typeof q!=='object'||Array.isArray(q))throw new Error('Invalid filter');return Object.entries(q).map(([key,v]:any)=>{
  if(key==='$and'||key==='$or'){if(!Array.isArray(v)||!v.length||v.length>100)throw new Error('Invalid logical filter');return '('+v.map(x=>visit(x,depth+1)).join(key==='$and'?' AND ':' OR ')+')';}
  const col=field(key),ops=v&&typeof v==='object'&&!Array.isArray(v)?v:{$eq:v};
  return '('+Object.entries(ops).filter(([op])=>op!=='$options').map(([op,val]:any)=>{
   // v0.7 scale START: index seek on SQL Server for an indexed lookup field (see above).
   const seek=!lite&&indexed?.has(key)&&!meta.includes(key)&&fieldTypes[key]?.type!=='array'&&fieldTypes[key]?.type!=='number';
   if(seek&&op==='$eq'&&typeof val==='string'){const p=bind(val);return '([idx_'+key+']=CONVERT(nvarchar(254),'+p+') AND '+col+'='+p+')';}
   if(seek&&op==='$in'&&Array.isArray(val)&&val.length&&val.length<=500&&val.every((x:any)=>typeof x==='string')){const ps=val.map((x:any)=>bind(x));return '([idx_'+key+'] IN ('+ps.map((p:string)=>'CONVERT(nvarchar(254),'+p+')').join(',')+') AND '+col+' IN ('+ps.join(',')+'))';}
   // v0.7 scale END
   if(op==='$in'||op==='$nin'){if(!Array.isArray(val)||val.length>500)throw new Error('Invalid membership filter');if(!val.length)return op==='$in'?'1=0':'1=1';const ps=val.map(x=>bind(fieldTypes[key]?.type==='array'&&lite?x:typed(key,x))).join(',');const expr=fieldTypes[key]?.type==='array'?(lite?"EXISTS (SELECT 1 FROM json_each([data], '$."+key+"') WHERE [value] IN (":"EXISTS (SELECT 1 FROM OPENJSON([data], '$."+key+"') WHERE [value] IN (")+ps+'))':col+' IN ('+ps+')';return op==='$nin'?(fieldTypes[key]?.type==='array'?'NOT ('+expr+')':'(NOT ('+expr+') OR '+col+' IS NULL)'):expr;}
   if(op==='$exists')return col+(val?' IS NOT NULL':' IS NULL');
   if(op==='$regex'){// Application searches supply escaped literal substrings, never arbitrary regular expressions.
    if(typeof val!=='string'||val.length>400)throw new Error('Invalid search');const literal=val.replace(/\\(.)/g,'$1');if(lite)return col+' LIKE '+bind('%'+literal.replace(/[~%_]/g,'~$&')+'%')+" ESCAPE '~'";return col+" COLLATE Latin1_General_100_CI_AS LIKE "+bind('%'+literal.replace(/[~%_[]/g,'~$&')+'%')+" ESCAPE '~'";
   }
   const operator:any={$eq:'=',$ne:'<>',$gt:'>',$gte:'>=',$lt:'<',$lte:'<='};if(!operator[op])throw new Error('Unsupported filter operator');if(val===null)return col+(op==='$ne'?' IS NOT NULL':' IS NULL');const expr=col+' '+operator[op]+' '+bind(typed(key,val));return op==='$ne'?'('+expr+' OR '+col+' IS NULL)':expr;
  }).join(' AND ')+')';
 }).join(' AND ')||'1=1';};
 return {text:visit(query),params,field};
}

export function compileOrder(sort:string,field:(key:string)=>string){const seen=new Set<string>();const terms:string[]=[];for(const raw of sort.split(',')){const part=raw.trim(),key=part.replace(/^-/,'');if(seen.has(key))continue;seen.add(key);terms.push(field(key)+(part.startsWith('-')?' DESC':' ASC'));}if(!seen.has('id'))terms.push('[id] ASC');return terms.join(',');}
