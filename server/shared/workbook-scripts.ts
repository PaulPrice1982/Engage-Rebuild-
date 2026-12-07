// Conversation scripts kept in a spreadsheet (.xlsx, legacy .xls or .csv), such as a set written with ChatGPT. Two layouts are recognised,
// on any sheet, by their column headings:
//  1. Scripts: one row per turn, with an ID (or Script / Conversation) column, a Character (or Speaker / Role) column
//     and a Dialogue (or Text / Line) column. Rows are grouped by ID into conversations. Scene directions and notes
//     (Character "Scene", "Narrator", "Direction", "Note") are left out.
//  2. Instant replies: one row per common enquiry, with an example statements column (one example per line) and a
//     suggested response column. Each example becomes a short Customer and Consultant exchange, so the examples become
//     the route's phrases and the response is shown as example wording for review. It never becomes approved knowledge.
// Spec v3.2 D2: each script conversation also carries its conversation type, from a "Scenario group", "Type" or
// "Category" column on the scripts sheet or on an index sheet keyed by the same ID, so conversations of one type can
// become one step-by-step journey. kinds says which texts are scripts and which are instant-reply examples.
// Everything then goes through the normal import review: redaction, routes proposed for adoption, figure, promise and
// placeholder checks. Other sheets (indexes, notes) are ignored.
import {readWorkbook,table} from './xlsx-lite.ts';
import {readXls} from './xls-lite.ts';
import {parseCsv} from './knowledge-files.ts';

// The sheets of a spreadsheet file, whatever its format. A CSV file is one sheet named after nothing in particular.
export function spreadsheetSheets(bytes:Buffer,format='xlsx'){
 if(format==='xls')return readXls(bytes);
 if(format==='csv')return [{name:'CSV',rows:parseCsv(bytes.toString('utf8'))}];
 return readWorkbook(bytes);
}

const NOT_SPOKEN=/^(?:scene|narrator|direction|stage|note|notes|context|setting)\b/i;
const clean=(text:string)=>String(text||'').replace(/\s+/g,' ').trim();

const ID=/^(?:id|script|conversation|scenario id)\b/i;
const TYPE=/^(?:scenario group|conversation type|enquiry type|journey|group|type|category)\b/i;
export function workbookConversations(bytes:Buffer,format='xlsx'){
 const sheets=spreadsheetSheets(bytes,format),texts:string[]=[],topics:string[]=[],types:string[]=[],kinds:('script'|'reply')[]=[],report={scripts:0,replies:0,sheets:[] as string[]};
 // Conversation types by ID, from any sheet with an ID column and a type column (such as a scenario index).
 const typeById=new Map<string,string>();
 for(const sheet of sheets)for(const row of table(sheet.rows,{id:ID,type:TYPE})||[])if(row.id&&row.type&&!typeById.has(row.id))typeById.set(row.id,clean(row.type).slice(0,80));
 for(const sheet of sheets){
  const turns=table(sheet.rows,{id:ID,speaker:/^(?:character|speaker|role|who)\b/i,text:/^(?:dialogue|text|line|utterance|message)/i});
  if(turns){
   const groups=new Map<string,string[]>();
   for(const row of turns){
    if(!row.id||!row.text||!row.speaker||NOT_SPOKEN.test(row.speaker))continue;
    const lines=groups.get(row.id)||[];lines.push(clean(row.speaker).replace(/:/g,'')+': '+clean(row.text));groups.set(row.id,lines);
   }
   const before=texts.length;
   for(const [id,lines] of groups)if(lines.length>=2){texts.push(lines.join('\n'));topics.push('');types.push(typeById.get(id)||'');kinds.push('script');}
   if(texts.length>before){report.scripts+=texts.length-before;report.sheets.push(sheet.name);}
   continue;
  }
  const replyColumns={examples:/example|statement|customer (?:says|asks)|visitor (?:says|asks)/i,reply:/response|suggested reply|^answer\b/i};
  // The topic column ("Common enquiry") is optional; without it every example joins the broad step for its intent.
  const replies=table(sheet.rows,{topic:/enquiry|intent|topic|subject/i,...replyColumns})||table(sheet.rows,replyColumns);
  if(replies){
   const before=texts.length;
   for(const row of replies){
    const reply=clean(row.reply);if(!reply)continue;
    // Each row is one named topic, so its examples stay together as one step (see proposeChanges).
    for(const example of String(row.examples||'').split(/\r?\n+/).map(clean).filter(line=>line.length>=3)){texts.push('Customer: '+example+'\nConsultant: '+reply);topics.push(clean(row.topic||'').slice(0,80));types.push('');kinds.push('reply');}
   }
   if(texts.length>before){report.replies+=texts.length-before;report.sheets.push(sheet.name);}
  }
 }
 return {texts,topics,types,kinds,report};
}
