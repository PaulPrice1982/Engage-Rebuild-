// A small, dependency-free reader for .xlsx workbooks, enough to import conversation scripts kept in a spreadsheet.
// An .xlsx file is a zip of XML parts; this reads the zip's central directory, inflates the parts it needs with Node's
// zlib, and returns each sheet's rows as plain strings. Formulas are read as their saved values; formatting, merged
// cells and images are ignored. Sizes are capped so a hostile file cannot exhaust memory.
import {inflateRawSync} from 'node:zlib';

// v0.7 security review: totalBytes caps everything inflated from one file (many directory entries can point at the
// same compressed data, so a per-part cap alone let a 25 KB file inflate to gigabytes), and sheets caps worksheet parts.
export const XLSX_LIMITS={entries:2000,partBytes:20*1024*1024,totalBytes:60*1024*1024,sheets:100,rows:20000,columns:60};
const tooLarge=()=>Object.assign(Error('The file is too large to import once unpacked.'),{status:413});

function unzip(bytes:Buffer,wanted:(name:string)=>boolean,keep=true){
 let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65_557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0)throw Object.assign(Error('The spreadsheet could not be read. Save it as .xlsx and try again.'),{status:400});
 const count=bytes.readUInt16LE(end+10),offset=bytes.readUInt32LE(end+16);
 if(count>XLSX_LIMITS.entries)throw Object.assign(Error('The spreadsheet has too many parts.'),{status:413});
 const parts=new Map<string,string>();let pointer=offset,total=0,sheets=0;
 for(let n=0;n<count;n++){
  if(bytes.readUInt32LE(pointer)!==0x02014b50)throw Object.assign(Error('The spreadsheet could not be read.'),{status:400});
  const method=bytes.readUInt16LE(pointer+10),compressed=bytes.readUInt32LE(pointer+20),size=bytes.readUInt32LE(pointer+24);
  const nameLength=bytes.readUInt16LE(pointer+28),extra=bytes.readUInt16LE(pointer+30),comment=bytes.readUInt16LE(pointer+32),local=bytes.readUInt32LE(pointer+42);
  const name=bytes.toString('utf8',pointer+46,pointer+46+nameLength);
  pointer+=46+nameLength+extra+comment;
  if(!wanted(name)||parts.has(name))continue;
  if(/^xl\/worksheets\//.test(name)&&++sheets>XLSX_LIMITS.sheets)throw Object.assign(Error('The spreadsheet has too many sheets.'),{status:413});
  if(size>XLSX_LIMITS.partBytes)throw Object.assign(Error('The spreadsheet is too large to import.'),{status:413});
  const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);
  const data=bytes.subarray(start,start+compressed);
  let raw:Buffer|null=null;
  try{raw=method===0?data:method===8?inflateRawSync(data,{maxOutputLength:Math.min(XLSX_LIMITS.partBytes,XLSX_LIMITS.totalBytes-total)}):null;}catch{throw tooLarge();}
  if(raw){total+=raw.length;if(total>XLSX_LIMITS.totalBytes)throw tooLarge();parts.set(name,keep?raw.toString('utf8'):'');}
 }
 return parts;
}

// Inflates every part of a zip-based document (.docx) under the same caps, without keeping it, so a compression bomb is
// refused before a library that has no inflation limit (mammoth) opens it.
export function checkZipLimits(bytes:Buffer){unzip(bytes,()=>true,false);}

const decode=(text:string)=>text.replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(_m,n)=>String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi,(_m,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&amp;/g,'&');
// Tags may carry a namespace prefix (<x:row>), which some tools write; every pattern accepts one.
const texts=(xml:string)=>[...xml.matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m=>decode(m[1])).join('');
const column=(ref:string)=>{let n=0;for(const ch of ref.replace(/\d+/g,''))n=n*26+(ch.charCodeAt(0)-64);return n-1;};

// Returns [{name, rows}] in workbook order; each row is an array of cell strings ('' for empty cells).
export function readWorkbook(bytes:Buffer){
 const parts=unzip(bytes,name=>/^xl\/(?:workbook\.xml|sharedStrings\.xml|_rels\/workbook\.xml\.rels|worksheets\/sheet\d+\.xml)$/.test(name));
 const shared=[...(parts.get('xl/sharedStrings.xml')||'').matchAll(/<(?:\w+:)?si>([\s\S]*?)<\/(?:\w+:)?si>/g)].map(m=>texts(m[1]));
 const rels=new Map([...(parts.get('xl/_rels/workbook.xml.rels')||'').matchAll(/<Relationship\b[^>]*>/g)].map(m=>[/Id="([^"]+)"/.exec(m[0])?.[1]||'',(/Target="([^"]+)"/.exec(m[0])?.[1]||'').replace(/^\/?(?:xl\/)?/,'xl/')]));
 const sheets=[...(parts.get('xl/workbook.xml')||'').matchAll(/<(?:\w+:)?sheet\b[^>]*>/g)].map(m=>({name:decode(/\sname="([^"]*)"/.exec(m[0])?.[1]||''),path:rels.get(/r:id="([^"]+)"/.exec(m[0])?.[1]||'')||''}));
 return sheets.map(sheet=>{
  const xml=parts.get(sheet.path)||'',rows:string[][]=[];
  for(const row of xml.matchAll(/<(?:\w+:)?row\b[^>]*>([\s\S]*?)<\/(?:\w+:)?row>/g)){
   if(rows.length>=XLSX_LIMITS.rows)break;
   const cells:string[]=[];
   for(const cell of row[1].matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)){
    const attrs=cell[1],body=cell[2]||'',ref=/r="([A-Z]+\d+)"/.exec(attrs)?.[1],type=/t="([^"]+)"/.exec(attrs)?.[1]||'';
    const index=ref?column(ref):cells.length;if(index>=XLSX_LIMITS.columns)continue;
    const value=/<(?:\w+:)?v>([\s\S]*?)<\/(?:\w+:)?v>/.exec(body)?.[1];
    const text=type==='s'?shared[Number(value)]??'':type==='inlineStr'?texts(body):value!==undefined?decode(value):'';
    while(cells.length<index)cells.push('');cells[index]=text;
   }
   rows.push(cells);
  }
  return {name:sheet.name,rows};
 });
}

// Finds the header row (the first row containing all of the wanted headings) and returns objects keyed by heading.
export function table(rows:string[][],match:Record<string,RegExp>){
 for(let h=0;h<Math.min(rows.length,30);h++){
  const headers=rows[h].map(cell=>String(cell||'').trim());
  const index:Record<string,number>={};
  for(const [key,pattern] of Object.entries(match)){const i=headers.findIndex(cell=>pattern.test(cell));if(i>=0)index[key]=i;}
  if(Object.keys(index).length===Object.keys(match).length)return rows.slice(h+1).map(row=>Object.fromEntries(Object.entries(index).map(([key,i])=>[key,String(row[i]??'').trim()])));
 }
 return null;
}
