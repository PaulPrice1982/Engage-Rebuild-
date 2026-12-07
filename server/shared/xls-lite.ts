// A small, dependency-free reader for legacy Excel workbooks (.xls, Excel 97 to 2003, "BIFF8"), the companion of
// xlsx-lite.ts. An .xls file is an OLE2 compound file holding a "Workbook" stream of binary records; this reads the
// compound file's sector tables, pulls out that stream, and returns each worksheet's rows as plain strings, in the same
// shape readWorkbook returns for .xlsx. Shared strings, labels, numbers (including RK and MULRK), saved formula results
// and true/false cells are read; formatting, charts, images and macros are ignored. Password-protected workbooks and the
// older Excel 5/95 format are refused with a plain message. Sizes and sector chains are capped, so a damaged or hostile
// file cannot loop or exhaust memory. It is only ever called from background jobs (knowledge uploads, journey imports),
// never on the visitor reply path. Nothing here logs file content.
import {XLSX_LIMITS} from './xlsx-lite.ts';

const SIGNATURE='d0cf11e0a1b11ae1';
const END=0xfffffffe,FREE=0xffffffff;
const fail=(message:string,status=400)=>Object.assign(new Error(message),{status,safe:true});
const unreadable=()=>fail('The spreadsheet could not be read. Save it again as .xls or .xlsx and try again.');

// ---------- OLE2 compound file ----------
function compoundStreams(bytes:Buffer){
 if(bytes.length<512||bytes.subarray(0,8).toString('hex')!==SIGNATURE)throw unreadable();
 const sectorSize=1<<bytes.readUInt16LE(0x1e),miniSize=1<<bytes.readUInt16LE(0x20);
 if(![512,4096].includes(sectorSize)||miniSize!==64)throw unreadable();
 const sectors=Math.floor((bytes.length-sectorSize)/sectorSize)+1;
 const sector=(n:number)=>{const start=(n+1)*sectorSize;if(n<0||start>=bytes.length)throw unreadable();return bytes.subarray(start,Math.min(bytes.length,start+sectorSize));};
 // FAT sector numbers: the first 109 sit in the header, any more in the DIFAT chain.
 const fatSectors:number[]=[];
 for(let i=0;i<109;i++){const n=bytes.readUInt32LE(0x4c+i*4);if(n!==FREE&&n!==END)fatSectors.push(n);}
 let difat=bytes.readUInt32LE(0x44),guard=0;
 while(difat!==END&&difat!==FREE&&guard++<sectors){
  const data=sector(difat),per=sectorSize/4-1;
  for(let i=0;i<per;i++){const n=data.readUInt32LE(i*4);if(n!==FREE&&n!==END)fatSectors.push(n);}
  difat=data.readUInt32LE(per*4);
 }
 if(fatSectors.length>sectors)throw unreadable();
 const fat:number[]=[];
 for(const n of fatSectors){const data=sector(n);for(let i=0;i+4<=data.length;i+=4)fat.push(data.readUInt32LE(i));}
 const chain=(start:number,table:number[],limit:number)=>{
  const list:number[]=[];const seen=new Set<number>();let n=start;
  while(n!==END&&n!==FREE){
   if(seen.has(n)||n>=table.length||list.length>limit)throw unreadable();
   seen.add(n);list.push(n);n=table[n];
  }
  return list;
 };
 const readChain=(start:number,size:number)=>{
  if(size>XLSX_LIMITS.partBytes)throw fail('The spreadsheet is too large to import.',413);
  const parts=chain(start,fat,sectors).map(sector);
  return Buffer.concat(parts).subarray(0,size);
 };
 const directory=readChain(bytes.readUInt32LE(0x30),sectors*sectorSize);
 const entries:{name:string,type:number,start:number,size:number}[]=[];
 for(let off=0;off+128<=directory.length;off+=128){
  const length=Math.min(64,directory.readUInt16LE(off+64));
  entries.push({name:directory.toString('utf16le',off,off+Math.max(0,length-2)),type:directory[off+66],start:directory.readUInt32LE(off+116),size:directory.readUInt32LE(off+120)});
 }
 const root=entries.find(entry=>entry.type===5);
 if(!root)throw unreadable();
 const cutoff=bytes.readUInt32LE(0x38)||4096;
 let mini:{table:number[],data:Buffer}|null=null;
 const miniStreams=()=>{
  if(mini)return mini;
  const table:number[]=[];
  const miniFatStart=bytes.readUInt32LE(0x3c);
  if(miniFatStart!==END&&miniFatStart!==FREE)for(const n of chain(miniFatStart,fat,sectors)){const data=sector(n);for(let i=0;i+4<=data.length;i+=4)table.push(data.readUInt32LE(i));}
  mini={table,data:readChain(root.start,root.size)};
  return mini;
 };
 return (name:string)=>{
  const entry=entries.find(item=>item.type===2&&item.name.toLowerCase()===name.toLowerCase());
  if(!entry)return null;
  if(entry.size>XLSX_LIMITS.partBytes)throw fail('The spreadsheet is too large to import.',413);
  if(entry.size>=cutoff)return readChain(entry.start,entry.size);
  const {table,data}=miniStreams();
  const parts=chain(entry.start,table,table.length).map(n=>data.subarray(n*64,n*64+64));
  return Buffer.concat(parts).subarray(0,entry.size);
 };
}

// ---------- BIFF8 records ----------
type Record={type:number,data:Buffer,continues:Buffer[]};
function recordsFrom(stream:Buffer,offset:number){
 const list:Record[]=[];let pos=offset;
 while(pos+4<=stream.length){
  const type=stream.readUInt16LE(pos),length=stream.readUInt16LE(pos+2);
  const data=stream.subarray(pos+4,pos+4+length);pos+=4+length;
  if(type===0x003c&&list.length){list[list.length-1].continues.push(data);continue;}
  list.push({type,data,continues:[]});
  if(type===0x000a)break;// EOF ends this substream
 }
 return list;
}

// Reads strings that may run on into CONTINUE records. When a string's characters cross into a CONTINUE record, that
// record starts with a fresh option byte saying whether the rest is one or two bytes per character.
class Reader{
 buffer:Buffer;boundaries:number[];pos=0;
 constructor(record:Record){this.buffer=Buffer.concat([record.data,...record.continues]);this.boundaries=[];let at=record.data.length;for(const part of record.continues){this.boundaries.push(at);at+=part.length;}}
 u8(){if(this.pos+1>this.buffer.length)throw unreadable();return this.buffer[this.pos++];}
 u16(){if(this.pos+2>this.buffer.length)throw unreadable();const v=this.buffer.readUInt16LE(this.pos);this.pos+=2;return v;}
 u32(){if(this.pos+4>this.buffer.length)throw unreadable();const v=this.buffer.readUInt32LE(this.pos);this.pos+=4;return v;}
 skip(n:number){this.pos=Math.min(this.buffer.length,this.pos+n);}
 chars(count:number,high:boolean){
  let text='';let wide=high;
  for(let i=0;i<count;i++){
   if(i>0&&this.boundaries.includes(this.pos))wide=(this.u8()&1)===1;
   if(wide){text+=String.fromCharCode(this.u16());}else text+=String.fromCharCode(this.u8());
  }
  return text;
 }
 // XLUnicodeRichExtendedString (shared strings).
 rich(){
  const count=this.u16(),flags=this.u8();
  const runs=flags&0x08?this.u16():0,ext=flags&0x04?this.u32():0;
  const text=this.chars(count,(flags&1)===1);
  this.skip(runs*4+ext);
  return text;
 }
 // XLUnicodeString (LABEL and STRING records).
 plain(){const count=this.u16(),flags=this.u8();return this.chars(count,(flags&1)===1);}
}

function rkValue(rk:number){
 let value:number;
 if(rk&0x02)value=(rk|0)>>2;
 else{const b=Buffer.alloc(8);b.writeUInt32LE(0,0);b.writeUInt32LE(rk&0xfffffffc,4);value=b.readDoubleLE(0);}
 return rk&0x01?value/100:value;
}
const numberText=(value:number)=>Number.isFinite(value)?String(Math.round(value*1e10)/1e10):'';

// Returns [{name, rows}] for each worksheet in workbook order; each row is an array of cell strings ('' when empty).
export function readXls(bytes:Buffer){
 const stream=compoundStreams(bytes);
 const workbook=stream('Workbook');
 if(!workbook){
  if(stream('Book'))throw fail('This spreadsheet is in the old Excel 5 format. Save it as .xlsx (or as Excel 97-2003 .xls) and try again.');
  throw unreadable();
 }
 const globals=recordsFrom(workbook,0);
 const bof=globals[0];
 if(!bof||bof.type!==0x0809||bof.data.length<4||bof.data.readUInt16LE(0)!==0x0600)throw fail('This spreadsheet is in an old Excel format. Save it as .xlsx and try again.');
 if(globals.some(record=>record.type===0x002f))throw fail('This spreadsheet is password protected. Remove the password, save it and try again.');
 const sheets:{name:string,offset:number}[]=[];let shared:string[]=[];
 for(const record of globals){
  if(record.type===0x0085&&record.data.length>=8){
   const kind=record.data[5];if(kind!==0)continue;// worksheets only, not charts or macro sheets
   const reader=new Reader(record);reader.pos=6;const count=reader.u8(),flags=reader.u8();
   sheets.push({name:reader.chars(count,(flags&1)===1),offset:record.data.readUInt32LE(0)});
  }else if(record.type===0x00fc){
   const reader=new Reader(record);reader.u32();const unique=reader.u32();
   const list:string[]=[];
   for(let i=0;i<unique&&reader.pos<reader.buffer.length;i++)list.push(reader.rich());
   shared=list;
  }
 }
 return sheets.map(sheet=>{
  const rows:string[][]=[];
  const put=(row:number,col:number,text:string)=>{
   if(row>=XLSX_LIMITS.rows||col>=XLSX_LIMITS.columns)return;
   while(rows.length<=row)rows.push([]);
   const cells=rows[row];while(cells.length<col)cells.push('');cells[col]=text;
  };
  if(sheet.offset<=0||sheet.offset>=workbook.length)return {name:sheet.name,rows};
  const records=recordsFrom(workbook,sheet.offset);
  for(let i=0;i<records.length;i++){
   const record=records[i],d=record.data;
   if(d.length<6&&record.type!==0x000a)continue;
   switch(record.type){
    case 0x00fd:if(d.length>=10)put(d.readUInt16LE(0),d.readUInt16LE(2),shared[d.readUInt32LE(6)]??'');break;// LABELSST
    case 0x0204:{const reader=new Reader(record);reader.pos=6;put(d.readUInt16LE(0),d.readUInt16LE(2),reader.plain());break;}// LABEL
    case 0x0203:if(d.length>=14)put(d.readUInt16LE(0),d.readUInt16LE(2),numberText(d.readDoubleLE(6)));break;// NUMBER
    case 0x027e:if(d.length>=10)put(d.readUInt16LE(0),d.readUInt16LE(2),numberText(rkValue(d.readUInt32LE(6))));break;// RK
    case 0x00bd:{// MULRK
     const row=d.readUInt16LE(0),first=d.readUInt16LE(2),count=Math.floor((d.length-6)/6);
     for(let n=0;n<count;n++)put(row,first+n,numberText(rkValue(d.readUInt32LE(4+n*6+2))));
     break;
    }
    case 0x0205:if(d.length>=8)put(d.readUInt16LE(0),d.readUInt16LE(2),d[7]?'':d[6]?'TRUE':'FALSE');break;// BOOLERR
    case 0x0006:{// FORMULA: the saved result
     if(d.length<14)break;
     const row=d.readUInt16LE(0),col=d.readUInt16LE(2);
     if(d.readUInt16LE(12)!==0xffff){put(row,col,numberText(d.readDoubleLE(6)));break;}
     const kind=d[6];
     if(kind===0){const next=records[i+1];if(next?.type===0x0207){put(row,col,new Reader(next).plain());i++;}}
     else if(kind===1)put(row,col,d[8]?'TRUE':'FALSE');
     break;
    }
    default:break;
   }
  }
  return {name:sheet.name,rows};
 });
}

// True when the bytes look like an OLE2 compound file (an .xls saved by Excel or LibreOffice).
export const isCompoundFile=(bytes:Buffer)=>bytes.length>=8&&bytes.subarray(0,8).toString('hex')===SIGNATURE;
