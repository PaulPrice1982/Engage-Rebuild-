// Reading one uploaded file into knowledge drafts. Shared by the upload request (synchronous mode, kept for tools and
// tests) and the background worker (spec v3.1 UP-01), so both read and refuse files by exactly the same rules.
import {knowledgeFromFile,unpackZip,UPLOAD_FILE,UPLOAD_LIMITS,CONVERSATION_REFUSAL} from './knowledge-files.ts';

export const uploadSizeLimit=(name:string)=>/\.zip$/i.test(name)?UPLOAD_LIMITS.zipBytes:/\.(xlsx|xls|csv)$/i.test(name)?UPLOAD_LIMITS.spreadsheetBytes:UPLOAD_LIMITS.documentBytes;
export const uploadSizeLabel=(name:string)=>/\.zip$/i.test(name)?'60 MB':/\.(xlsx|xls|csv)$/i.test(name)?'20 MB':'10 MB';

// The checks that need no parsing: they stay in the request, so a wrong file is refused at once.
export function uploadCheck(file:any){
 if(!(file instanceof File)||!file.size||!UPLOAD_FILE.test(file.name))return 'Upload a PDF, Word, Excel spreadsheet (.xlsx or .xls), CSV, text, HTML or zip file.';
 if(file.size>uploadSizeLimit(file.name))return 'Use a file smaller than '+uploadSizeLabel(file.name)+'. Split larger files before uploading.';
 return '';
}

export async function readUpload(fileName:string,bytes:Buffer,{extract,title=''}:{extract:any,title?:string}){
 let outcome:any={sources:[],refused:[],skipped:[]};
 if(/\.zip$/i.test(fileName)){
  const zip=unpackZip(bytes);
  outcome.skipped.push(...zip.skipped);
  for(const inner of zip.files)outcome=await knowledgeFromFile(inner.name,inner.bytes,{extract,outcome});
 }else outcome=await knowledgeFromFile(fileName,bytes,{extract,title,outcome});
 return outcome;
}

// The message for an upload that produced no source, or '' when at least one source was read.
export function noSourceMessage(fileName:string,outcome:any){
 if(outcome.sources.length)return '';
 const refusal=outcome.refused[0]?.message,reason=outcome.skipped[0]?.reason;
 return refusal?CONVERSATION_REFUSAL
  :/\.zip$/i.test(fileName)?'Nothing in this zip could be added. '+(reason||'Use PDF, Word, spreadsheet, CSV, text or HTML files.')
  :reason||'We could not read any text in that file. If it is a scan or an image, paste the text in instead.';
}

export const sourceFields=(draft:any)=>({title:draft.title.slice(0,160),type:'document',text:draft.text,fileUri:draft.fileUri||'',fileName:draft.fileName,...(draft.chunks?{chunks:draft.chunks}:{})});
