// Conversation scripts kept in a spreadsheet (.xlsx), such as a set written with ChatGPT. Two layouts are recognised,
// on any sheet, by their column headings:
//  1. Scripts: one row per turn, with an ID (or Script / Conversation) column, a Character (or Speaker / Role) column
//     and a Dialogue (or Text / Line) column. Rows are grouped by ID into conversations. Scene directions and notes
//     (Character "Scene", "Narrator", "Direction", "Note") are left out.
//  2. Instant replies: one row per common enquiry, with an example statements column (one example per line) and a
//     suggested response column. Each example becomes a short Customer and Consultant exchange, so the examples become
//     the route's phrases and the response is shown as example wording for review. It never becomes approved knowledge.
// Everything then goes through the normal import review: redaction, routes proposed for adoption, figure, promise and
// placeholder checks. Other sheets (indexes, notes) are ignored.
import {readWorkbook,table} from './xlsx-lite.ts';

const NOT_SPOKEN=/^(?:scene|narrator|direction|stage|note|notes|context|setting)\b/i;
const clean=(text:string)=>String(text||'').replace(/\s+/g,' ').trim();

export function workbookConversations(bytes:Buffer){
 const sheets=readWorkbook(bytes),texts:string[]=[],topics:string[]=[],report={scripts:0,replies:0,sheets:[] as string[]};
 for(const sheet of sheets){
  const turns=table(sheet.rows,{id:/^(?:id|script|conversation|scenario id)\b/i,speaker:/^(?:character|speaker|role|who)\b/i,text:/^(?:dialogue|text|line|utterance|message)/i});
  if(turns){
   const groups=new Map<string,string[]>();
   for(const row of turns){
    if(!row.id||!row.text||!row.speaker||NOT_SPOKEN.test(row.speaker))continue;
    const lines=groups.get(row.id)||[];lines.push(clean(row.speaker).replace(/:/g,'')+': '+clean(row.text));groups.set(row.id,lines);
   }
   const before=texts.length;
   for(const lines of groups.values())if(lines.length>=2){texts.push(lines.join('\n'));topics.push('');}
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
    for(const example of String(row.examples||'').split(/\r?\n+/).map(clean).filter(line=>line.length>=3)){texts.push('Customer: '+example+'\nConsultant: '+reply);topics.push(clean(row.topic||'').slice(0,80));}
   }
   if(texts.length>before){report.replies+=texts.length-before;report.sheets.push(sheet.name);}
  }
 }
 return {texts,topics,report};
}
