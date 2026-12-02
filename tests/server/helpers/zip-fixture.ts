// Builds small zip files and .xlsx workbooks in memory, so no customer file is ever stored in the repository.
import {deflateRawSync} from 'node:zlib';

export function zip(files:Record<string,string|Buffer>,{store=false}:{store?:boolean}={}){
 const locals:Buffer[]=[],centrals:Buffer[]=[];let offset=0;
 for(const [name,content] of Object.entries(files)){
  const data=Buffer.isBuffer(content)?content:Buffer.from(content),packed=store?data:deflateRawSync(data),nameBytes=Buffer.from(name),method=store?0:8;
  const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(method,8);local.writeUInt32LE(packed.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(nameBytes.length,26);
  const central=Buffer.alloc(46);central.writeUInt32LE(0x02014b50,0);central.writeUInt16LE(method,10);central.writeUInt32LE(packed.length,20);central.writeUInt32LE(data.length,24);central.writeUInt16LE(nameBytes.length,28);central.writeUInt32LE(offset,42);
  locals.push(local,nameBytes,packed);centrals.push(central,nameBytes);offset+=30+nameBytes.length+packed.length;
 }
 const dir=Buffer.concat(centrals),end=Buffer.alloc(22),count=Object.keys(files).length;
 end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);end.writeUInt32LE(dir.length,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...locals,dir,end]);
}

export function xlsx(sheets:{name:string,rows:string[][]}[]){
 const shared:string[]=[],index=(s:string)=>{let i=shared.indexOf(s);if(i<0){shared.push(s);i=shared.length-1;}return i;};
 const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
 const col=(n:number)=>String.fromCharCode(65+n);
 const files:Record<string,string>={
  'xl/workbook.xml':'<workbook><sheets>'+sheets.map((s,i)=>'<sheet name="'+esc(s.name)+'" sheetId="'+(i+1)+'" r:id="R'+i+'"/>').join('')+'</sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships>'+sheets.map((_s,i)=>'<Relationship Id="R'+i+'" Target="worksheets/sheet'+(i+1)+'.xml"/>').join('')+'</Relationships>',
 };
 sheets.forEach((s,i)=>{files['xl/worksheets/sheet'+(i+1)+'.xml']='<worksheet><sheetData>'+s.rows.map((row,r)=>'<row r="'+(r+1)+'">'+row.map((v,c)=>v===''?'':'<c r="'+col(c)+(r+1)+'" t="s"><v>'+index(v)+'</v></c>').join('')+'</row>').join('')+'</sheetData></worksheet>';});
 files['xl/sharedStrings.xml']='<sst>'+shared.map(s=>'<si><t>'+esc(s)+'</t></si>').join('')+'</sst>';
 return zip(files);
}
