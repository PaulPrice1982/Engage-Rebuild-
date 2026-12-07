// v0.7 bridal stream: writes docs/bridal/bridal-instant-replies.xlsx from the instant replies in
// server/content/bridal-preset.json, in the "instant replies" layout the conversation import already reads
// (server/shared/workbook-scripts.ts): one row per common enquiry with its example statements (one per line) and a
// suggested response. Every fact in a response is a [PLACEHOLDER] for the customer to confirm.
//   node scripts/build-bridal-pack.mjs
// The workbook is a plain, valid .xlsx (it opens in Excel and Numbers) so Detent can edit it before uploading.
import {readFileSync,writeFileSync} from 'node:fs';
import {deflateRawSync,crc32} from 'node:zlib';
import {pathToFileURL} from 'node:url';

const root=new URL('../',import.meta.url);
export const PACK_PATH='docs/bridal/bridal-instant-replies.xlsx';
export const HEADINGS=['Common enquiry','Example statements','Suggested response'];

export function replyRows(preset){
 return [HEADINGS,...preset.instant_replies.map(reply=>[reply.topic,reply.examples.join('\n'),reply.response])];
}

function zip(files){
 const locals=[],centrals=[];let offset=0;
 for(const [name,text] of files){
  const data=Buffer.from(text,'utf8'),packed=deflateRawSync(data),nameBytes=Buffer.from(name),crc=crc32(data);
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(20,4);local.writeUInt16LE(0x0800,6);local.writeUInt16LE(8,8);local.writeUInt16LE(0x21,12);
  local.writeUInt32LE(crc,14);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBytes.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(20,4);central.writeUInt16LE(20,6);central.writeUInt16LE(0x0800,8);central.writeUInt16LE(8,10);central.writeUInt16LE(0x21,14);
  central.writeUInt32LE(crc,16);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(nameBytes.length,28);central.writeUInt32LE(offset,42);
  locals.push(local,nameBytes,packed);centrals.push(central,nameBytes);offset+=30+nameBytes.length+packed.length;
 }
 const dir=Buffer.concat(centrals),end=Buffer.alloc(22);
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...locals,dir,end]);
}

const esc=value=>String(value).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const column=index=>String.fromCharCode(65+index);

export function workbook(rows,sheetName='Instant replies'){
 const shared=[],at=new Map();
 const ref=value=>{if(!at.has(value)){at.set(value,shared.length);shared.push(value);}return at.get(value);};
 const sheetRows=rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((value,c)=>'<c r="'+column(c)+(r+1)+'" t="s"'+(r===0?' s="1"':' s="2"')+'><v>'+ref(value)+'</v></c>').join('')+'</row>').join('');
 const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
 const main='http://schemas.openxmlformats.org/spreadsheetml/2006/main',rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 return zip([
  ['[Content_Types].xml',xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'],
  ['_rels/.rels',xml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/officeDocument" Target="xl/workbook.xml"/></Relationships>'],
  ['xl/workbook.xml',xml+'<workbook xmlns="'+main+'" xmlns:r="'+rel+'"><sheets><sheet name="'+esc(sheetName)+'" sheetId="1" r:id="rId1"/></sheets></workbook>'],
  ['xl/_rels/workbook.xml.rels',xml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="'+rel+'/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="'+rel+'/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="'+rel+'/styles" Target="styles.xml"/></Relationships>'],
  ['xl/styles.xml',xml+'<styleSheet xmlns="'+main+'"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf/><xf fontId="1" applyFont="1"/><xf applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf></cellXfs></styleSheet>'],
  ['xl/worksheets/sheet1.xml',xml+'<worksheet xmlns="'+main+'"><cols><col min="1" max="1" width="30" customWidth="1"/><col min="2" max="2" width="50" customWidth="1"/><col min="3" max="3" width="80" customWidth="1"/></cols><sheetData>'+sheetRows+'</sheetData></worksheet>'],
  ['xl/sharedStrings.xml',xml+'<sst xmlns="'+main+'" count="'+shared.length+'" uniqueCount="'+shared.length+'">'+shared.map(value=>'<si><t xml:space="preserve">'+esc(value)+'</t></si>').join('')+'</sst>'],
 ]);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const preset=JSON.parse(readFileSync(new URL('server/content/bridal-preset.json',root),'utf8'));
 writeFileSync(new URL(PACK_PATH,root),workbook(replyRows(preset)));
 console.log('Wrote '+PACK_PATH+' with '+preset.instant_replies.length+' instant replies.');
}
