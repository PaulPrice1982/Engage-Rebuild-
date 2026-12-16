// Knowledge uploads beyond PDF and Word: spreadsheets (.xlsx and legacy .xls), CSV files and zip files holding several documents.
//
// Spreadsheets and CSV files are made row-aware. Each row becomes one line, "Heading: value; Heading: value", and the
// knowledge chunks are packed from whole lines, so a catalogue row (a gown, its price and its sizes) is never split
// between two chunks. Each sheet of a workbook becomes its own knowledge source titled "<file> – <sheet>".
//
// Zip files are unpacked here, with the same central-directory approach as xlsx-lite.ts, under fixed caps: at most
// 50 files, 20 MB per file and 60 MB in total once unpacked. Zips inside the zip are ignored. Every supported file
// inside becomes its own source.
//
// Example conversations are not facts. A file (or a sheet) that reads like a conversation script, with many
// "Speaker: text" lines or ID / Character / Dialogue columns, is refused with a pointer to Conversation flows,
// where it shapes how the assistant talks instead.
//
// Nothing here logs file content.
import {inflateRawSync} from 'node:zlib';
import {readWorkbook,table} from './xlsx-lite.ts';
import {readXls} from './xls-lite.ts';
import {stripHtml} from './knowledge.ts';

export const CONVERSATION_REFUSAL='This looks like example conversations. Upload it on the Conversation Web page, with Upload example conversations, so it shapes how the assistant talks instead of being treated as facts.';
export const UPLOAD_LIMITS={documentBytes:10*1024*1024,spreadsheetBytes:20*1024*1024,zipBytes:60*1024*1024,zipFiles:50,zipFileBytes:20*1024*1024,zipTotalBytes:60*1024*1024,textChars:400_000};
// Types accepted inside a zip, and on their own.
export const INNER_FILE=/\.(pdf|docx|xlsx|xls|csv|txt|md|markdown|html?)$/i;
export const UPLOAD_FILE=/\.(pdf|docx|xlsx|xls|csv|txt|md|markdown|html?|zip)$/i;

const fail=(message:string,status=400)=>Object.assign(new Error(message),{status});
const cleanCell=(value:any)=>String(value??'').replace(/\s+/g,' ').trim();
export const baseName=(name:string)=>String(name||'').split(/[\\/]/).pop()||'';
export const withoutExtension=(name:string)=>baseName(name).replace(/\.[^.]+$/,'');

// ---- CSV ----

// RFC 4180 style: quoted fields may hold commas, line breaks and doubled quotes. The separator is a comma unless the
// first line has more semicolons or tabs (as some European spreadsheet exports write).
export function parseCsv(input:string):string[][]{
 const text=String(input||'').replace(/^﻿/,'');
 const firstLine=text.split(/\r?\n/,1)[0]||'';
 const outside=firstLine.replace(/"[^"]*"/g,'');
 const counts=[[',',outside.split(',').length],[';',outside.split(';').length],['\t',outside.split('\t').length]] as [string,number][];
 const separator=counts.sort((a,b)=>b[1]-a[1])[0][1]>1?counts[0][0]:',';
 const rows:string[][]=[];let row:string[]=[],field='',quoted=false;
 for(let i=0;i<text.length;i++){
  const ch=text[i];
  if(quoted){
   if(ch==='"'){if(text[i+1]==='"'){field+='"';i++;}else quoted=false;}
   else field+=ch;
   continue;
  }
  if(ch==='"'&&field==='')quoted=true;
  else if(ch===separator){row.push(field);field='';}
  else if(ch==='\n'||ch==='\r'){if(ch==='\r'&&text[i+1]==='\n')i++;row.push(field);rows.push(row);row=[];field='';}
  else field+=ch;
 }
 if(field!==''||row.length){row.push(field);rows.push(row);}
 return rows;
}

// ---- Row-aware text ----

// One line per row. The header row is the first row (within the first 30) with at least two filled cells; any title
// rows above it are kept as plain lines. Empty cells are left out of a row's line.
export function rowLines(rows:string[][]):string[]{
 const filled=(row:string[])=>(row||[]).filter(cell=>cleanCell(cell)!=='').length;
 const headerIndex=rows.slice(0,30).findIndex(row=>filled(row)>=2);
 const lines:string[]=[];
 if(headerIndex<0){for(const row of rows){const line=(row||[]).map(cleanCell).filter(Boolean).join('; ');if(line)lines.push(line);}return lines;}
 for(const row of rows.slice(0,headerIndex)){const line=(row||[]).map(cleanCell).filter(Boolean).join(' ');if(line)lines.push(line);}
 const headers=rows[headerIndex].map(cleanCell);
 for(const row of rows.slice(headerIndex+1)){
  const parts=(row||[]).map((cell,index)=>{const value=cleanCell(cell);if(!value)return '';const heading=headers[index]||'';return heading?heading+': '+value:value;}).filter(Boolean);
  if(parts.length)lines.push(parts.join('; '));
 }
 return lines;
}

// Chunks packed from whole lines, so no row is ever split. A single row longer than maxChars stays one chunk.
export function rowChunks(lines:string[],{maxChars=1200,maxChunks=400}:{maxChars?:number,maxChunks?:number}={}):string[]{
 const chunks:string[]=[];let current='';
 for(const raw of lines){
  const line=String(raw||'').trim();if(!line)continue;
  if(current&&current.length+1+line.length>maxChars){chunks.push(current);current='';}
  current=current?current+'\n'+line:line;
 }
 if(current)chunks.push(current);
 if(chunks.length>maxChunks)throw fail('This source has too many sections. Split it into smaller documents.');
 return chunks;
}

// ---- Conversation scripts ----

const SPEAKER_LINE=/^\s*(?:\[[^\]]{0,20}\]\s*)?([A-Za-z][A-Za-z .'’-]{0,28}?)\s*:\s+(\S.*)$/;
// Question-and-answer labels are an FAQ, which is knowledge.
const FAQ_LABEL=/^(?:q|a|question|answer|faq)$/i;
const ROLE_WORD=/\b(?:customer|visitor|client|caller|bride|groom|guest|user|agent|assistant|consultant|advisor|adviser|staff|stylist|receptionist|bot|ai|me|you|mum|mother|seller|buyer|sales)\b/i;

// True when the text reads like a script of turns: many "Speaker: text" lines from a handful of speakers who take
// turns, where the turns are sentences (questions among them, or speakers named as roles) rather than short
// "Heading: value" facts.
export function looksLikeConversationText(text:string){
 const lines=String(text||'').split(/\r?\n/).map(line=>line.trim()).filter(Boolean);
 const turns:{speaker:string,said:string}[]=[];
 for(const line of lines){const match=SPEAKER_LINE.exec(line);if(match&&!FAQ_LABEL.test(match[1].trim()))turns.push({speaker:match[1].trim().toLowerCase(),said:match[2]});}
 if(turns.length<6||turns.length<lines.length*0.4)return false;
 const counts=new Map<string,number>();for(const turn of turns)counts.set(turn.speaker,(counts.get(turn.speaker)||0)+1);
 const ranked=[...counts.entries()].sort((a,b)=>b[1]-a[1]);
 if(ranked.length<2||ranked[1][1]<3)return false;
 const topFour=ranked.slice(0,4).reduce((sum,[,count])=>sum+count,0);
 if(topFour<turns.length*0.85)return false;
 let changes=0;for(let i=1;i<turns.length;i++)if(turns[i].speaker!==turns[i-1].speaker)changes++;
 if(changes<(turns.length-1)*0.5)return false;
 const averageTurn=turns.reduce((sum,turn)=>sum+turn.said.length,0)/turns.length;
 const questions=turns.filter(turn=>turn.said.includes('?')).length;
 const roles=ranked.slice(0,4).some(([speaker])=>ROLE_WORD.test(speaker));
 return averageTurn>=20&&(roles||questions>=turns.length*0.15);
}

// A sheet or CSV laid out as a script: Character (or Speaker / Role) and Dialogue (or Text / Line) columns, as
// Conversation flows imports them; or two columns that read as "Speaker: text" turns.
export function looksLikeConversationRows(rows:string[][]){
 const turns=table(rows,{speaker:/^(?:character|speaker|role|who)\b/i,text:/^(?:dialogue|text|line|utterance|message)/i});
 if(turns&&turns.filter(row=>row.speaker&&row.text).length>=2)return true;
 const asLines=rows.map(row=>(row||[]).map(cleanCell).filter(Boolean)).filter(cells=>cells.length>=2).map(cells=>cells[0]+': '+cells.slice(1).join(' '));
 return looksLikeConversationText(asLines.join('\n'));
}

// ---- Zip ----

export type ZipFile={name:string,bytes:Buffer};
export type ZipReport={files:ZipFile[],skipped:{file:string,reason:string}[]};

// Reads every entry of a zip, applying the caps before anything is inflated. Folders, hidden files and the
// __MACOSX folder are passed over silently; nested zips, unsupported types and oversized files are reported.
export function unpackZip(bytes:Buffer,{limits=UPLOAD_LIMITS,supported=INNER_FILE}:{limits?:typeof UPLOAD_LIMITS,supported?:RegExp}={}):ZipReport{
 let end=-1;
 for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65_557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0)throw fail('The zip file could not be read. Create it again and try once more.');
 const count=bytes.readUInt16LE(end+10),offset=bytes.readUInt32LE(end+16);
 const entries:{name:string,method:number,flags:number,compressed:number,size:number,local:number}[]=[];
 let pointer=offset;
 for(let n=0;n<count;n++){
  if(pointer+46>bytes.length||bytes.readUInt32LE(pointer)!==0x02014b50)throw fail('The zip file could not be read. Create it again and try once more.');
  const flags=bytes.readUInt16LE(pointer+8),method=bytes.readUInt16LE(pointer+10),compressed=bytes.readUInt32LE(pointer+20),size=bytes.readUInt32LE(pointer+24);
  const nameLength=bytes.readUInt16LE(pointer+28),extra=bytes.readUInt16LE(pointer+30),comment=bytes.readUInt16LE(pointer+32),local=bytes.readUInt32LE(pointer+42);
  entries.push({name:bytes.toString('utf8',pointer+46,pointer+46+nameLength),method,flags,compressed,size,local});
  pointer+=46+nameLength+extra+comment;
 }
 const skipped:{file:string,reason:string}[]=[],wanted:typeof entries=[];
 for(const entry of entries){
  const file=baseName(entry.name);
  if(entry.name.endsWith('/')||!file||file.startsWith('.')||/(^|\/)__MACOSX\//.test(entry.name))continue;
  if(/\.zip$/i.test(file)){skipped.push({file,reason:'Zip files inside a zip are not opened.'});continue;}
  if(!supported.test(file)){skipped.push({file,reason:'This type of file is not supported.'});continue;}
  if(entry.flags&1){skipped.push({file,reason:'This file is password protected.'});continue;}
  if(entry.size>limits.zipFileBytes||entry.size===0xFFFFFFFF){skipped.push({file,reason:'This file is larger than 20 MB.'});continue;}
  wanted.push(entry);
 }
 if(wanted.length>limits.zipFiles)throw fail('This zip holds more than '+limits.zipFiles+' files. Split it into smaller zips.',413);
 if(wanted.reduce((sum,entry)=>sum+entry.size,0)>limits.zipTotalBytes)throw fail('The files in this zip add up to more than 60 MB. Split it into smaller zips.',413);
 const files:ZipFile[]=[];let total=0;
 for(const entry of wanted){
  const file=baseName(entry.name);
  if(entry.local+30>bytes.length||bytes.readUInt32LE(entry.local)!==0x04034b50){skipped.push({file,reason:'This file could not be read from the zip.'});continue;}
  const start=entry.local+30+bytes.readUInt16LE(entry.local+26)+bytes.readUInt16LE(entry.local+28);
  const data=bytes.subarray(start,start+entry.compressed);
  let raw:Buffer|null=null;
  // The declared size is a claim; inflation is capped at the per-file limit so a misleading entry cannot grow past it.
  try{raw=entry.method===0?Buffer.from(data):entry.method===8?inflateRawSync(data,{maxOutputLength:Math.max(1,Math.min(limits.zipFileBytes,entry.size||limits.zipFileBytes))}):null;}catch{raw=null;}
  if(!raw){skipped.push({file,reason:'This file could not be read from the zip.'});continue;}
  total+=raw.length;
  if(total>limits.zipTotalBytes)throw fail('The files in this zip add up to more than 60 MB. Split it into smaller zips.',413);
  files.push({name:file,bytes:raw});
 }
 return {files,skipped};
}

// ---- One file to knowledge sources ----

export type KnowledgeDraft={title:string,text:string,chunks?:string[],fileName:string,fileUri?:string};
export type FileOutcome={sources:KnowledgeDraft[],refused:{file:string,message:string}[],skipped:{file:string,reason:string}[]};
// extract reads a PDF or Word file. accept(text) says whether the text may be kept, so a refused file is not stored.
export type Extract=(file:File,options?:{accept?:(text:string)=>boolean})=>Promise<{text:string,file_uri?:string}>;

const decodeText=(bytes:Buffer)=>bytes.toString('utf8').replace(/^﻿/,'');
const sheetTitle=(file:string,sheet:string)=>(withoutExtension(file)+' – '+String(sheet||'Sheet').trim()).slice(0,160);

function tableSource(file:string,title:string,rows:string[][],outcome:FileOutcome,label=file){
 if(looksLikeConversationRows(rows)){outcome.refused.push({file:label,message:CONVERSATION_REFUSAL});return;}
 const lines=rowLines(rows);
 const text=lines.join('\n');
 if(text.length<40){outcome.skipped.push({file:label,reason:'There was no readable text in it.'});return;}
 if(text.length>UPLOAD_LIMITS.textChars){outcome.skipped.push({file:label,reason:'It is too long for one source. Split it into smaller files.'});return;}
 let chunks:string[];
 try{chunks=rowChunks(lines);}catch(error:any){outcome.skipped.push({file:label,reason:error.message});return;}
 outcome.sources.push({title,text,chunks,fileName:file});
}

function textSource(file:string,title:string,text:string,outcome:FileOutcome,fileUri=''){
 const clean=String(text||'').trim();
 if(looksLikeConversationText(clean)){outcome.refused.push({file,message:CONVERSATION_REFUSAL});return;}
 if(clean.length<40){outcome.skipped.push({file,reason:'We could not read any text in it. If it is a scan or an image, paste the text in instead.'});return;}
 if(clean.length>UPLOAD_LIMITS.textChars){outcome.skipped.push({file,reason:'It is too long for one source. Split it into smaller files.'});return;}
 outcome.sources.push({title,text:clean,fileName:file,fileUri});
}

// Turns one uploaded (or unzipped) file into knowledge drafts. title applies to single-source files only; each sheet
// of a workbook is always titled "<file> – <sheet>".
export async function knowledgeFromFile(name:string,bytes:Buffer,{extract,title='',outcome={sources:[],refused:[],skipped:[]}}:{extract:Extract,title?:string,outcome?:FileOutcome}):Promise<FileOutcome>{
 const file=baseName(name).slice(0,180);
 const single=(String(title||'').trim()||file).slice(0,160);
 if(/\.xlsx?$/i.test(file)){
  let sheets:{name:string,rows:string[][]}[];
  try{sheets=/\.xls$/i.test(file)?readXls(bytes):readWorkbook(bytes);}catch(error:any){outcome.skipped.push({file,reason:error?.message||'The spreadsheet could not be read.'});return outcome;}
  const used=sheets.filter(sheet=>sheet.rows.some(row=>row.some(cell=>cleanCell(cell))));
  if(!used.length)outcome.skipped.push({file,reason:'There was no readable text in it.'});
  for(const sheet of used)tableSource(file,sheetTitle(file,sheet.name),sheet.rows,outcome,file+' ('+sheet.name+')');
  return outcome;
 }
 if(/\.csv$/i.test(file)){tableSource(file,single,parseCsv(decodeText(bytes)),outcome);return outcome;}
 if(/\.(txt|md|markdown)$/i.test(file)){textSource(file,single,decodeText(bytes),outcome);return outcome;}
 if(/\.html?$/i.test(file)){textSource(file,single,stripHtml(decodeText(bytes),'').text,outcome);return outcome;}
 if(/\.(pdf|docx)$/i.test(file)){
  const result=await extract(new File([new Uint8Array(bytes)],file),{accept:text=>!looksLikeConversationText(String(text||''))});
  textSource(file,single,String(result?.text||''),outcome,String(result?.file_uri||''));
  return outcome;
 }
 outcome.skipped.push({file,reason:'This type of file is not supported.'});
 return outcome;
}
